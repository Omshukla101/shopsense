import {
  GeneratedPromo,
  PromoLanguage,
  PromoTone,
  ShopSettings,
  TriageItemResult,
} from '../shared/types.js';
import { buildDeterministicPromo } from '../shared/promo.js';
import { sanitizeText } from '../shared/validation.js';

const LANGUAGE_LABELS: Record<PromoLanguage, string> = {
  en: 'English',
  hi: 'Hindi (Devanagari script)',
  mr: 'Marathi (Devanagari script)',
};

const TONE_LABELS: Record<PromoTone, string> = {
  neighborly: 'Warm, helpful local shopkeeper addressing nearby families',
  urgent: 'Urgent same-day clearance deal encouraging quick pickup',
  vip: 'Exclusive early access for loyal neighborhood regulars',
};

function parseGeminiJson<T>(rawText: string): T | null {
  try {
    const cleaned = rawText
      .trim()
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/, '')
      .trim();
    return JSON.parse(cleaned) as T;
  } catch {
    return null;
  }
}

/**
 * Generates hyperlocal promotional copy using Gemini API when GEMINI_API_KEY
 * is present in environment variables, with automatic deterministic fallback.
 */
export async function generatePromoWithFallback(params: {
  triage: TriageItemResult;
  shop: ShopSettings;
  language: PromoLanguage;
  tone: PromoTone;
  discountPct?: number;
  geminiApiKey?: string;
}): Promise<GeneratedPromo> {
  const baseline = buildDeterministicPromo(
    params.triage,
    params.shop,
    params.language,
    params.tone,
    params.discountPct
  );

  const apiKey = (params.geminiApiKey ?? process.env.GEMINI_API_KEY ?? '').trim();
  if (!apiKey) {
    return baseline;
  }

  try {
    const prompt = `You are a hyperlocal marketing assistant for a neighborhood retail shop named "${sanitizeText(
      params.shop.shopName,
      80
    )}" in "${sanitizeText(params.shop.neighborhood, 80)}".
Create concise promotional copy for:
- Item: ${baseline.itemName}
- Remaining Stock: ${params.triage.item.quantity} ${params.triage.item.unit}
- Regular Price: ${params.shop.currencySymbol}${baseline.originalPrice}
- Deal Price: ${params.shop.currencySymbol}${baseline.dealPrice} (${baseline.discountPct}% off)
${baseline.bundleNote ? `- Bundle pairing: ${baseline.bundleNote}` : ''}
- Pickup Window: ${params.shop.pickupWindow}
- Language: ${LANGUAGE_LABELS[params.language]}
- Tone: ${TONE_LABELS[params.tone]}

Return ONLY a valid JSON object with exact string keys:
{
  "whatsappMessage": "concise WhatsApp broadcast message under 450 chars",
  "signboardHeadline": "short counter signboard headline under 60 chars",
  "signboardSubtext": "one-line price/deal summary under 90 chars",
  "signboardFooter": "shop name + pickup urgency under 80 chars"
}`;

    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(
        apiKey
      )}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(6000),
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { responseMimeType: 'application/json' },
        }),
      }
    );

    if (!response.ok) {
      return baseline;
    }

    const data = (await response.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawText) return baseline;

    const parsed = parseGeminiJson<Partial<GeneratedPromo>>(rawText);
    if (
      !parsed ||
      typeof parsed.whatsappMessage !== 'string' ||
      typeof parsed.signboardHeadline !== 'string' ||
      typeof parsed.signboardSubtext !== 'string' ||
      typeof parsed.signboardFooter !== 'string'
    ) {
      return baseline;
    }

    return {
      ...baseline,
      whatsappMessage: sanitizeText(parsed.whatsappMessage, 700),
      signboardHeadline: sanitizeText(parsed.signboardHeadline, 80),
      signboardSubtext: sanitizeText(parsed.signboardSubtext, 120),
      signboardFooter: sanitizeText(parsed.signboardFooter, 100),
      aiSource: 'gemini',
    };
  } catch {
    return baseline;
  }
}

/**
 * Optionally enriches triage reasoning using Gemini when GEMINI_API_KEY is available,
 * guaranteeing deterministic fallback on missing key, network failure, or invalid JSON.
 */
export async function enrichTriageNotesWithGemini(
  results: TriageItemResult[],
  shop: ShopSettings,
  geminiApiKey?: string
): Promise<{ results: TriageItemResult[]; aiSource: 'gemini' | 'deterministic' }> {
  const apiKey = (geminiApiKey ?? process.env.GEMINI_API_KEY ?? '').trim();
  const actionable = results.filter((r) => r.bucket !== 'healthy').slice(0, 6);
  if (!apiKey || actionable.length === 0) {
    return { results, aiSource: 'deterministic' };
  }

  try {
    const compactPayload = actionable.map((r) => ({
      id: r.item.id,
      name: r.item.name,
      bucket: r.bucket,
      qty: r.item.quantity,
      unit: r.item.unit,
      daysUntilDate: r.daysUntilDate,
      dailySalesRate: r.item.dailySalesRate,
      bundleWith: r.bundleWithItemName || null,
    }));

    const prompt = `For local shop "${sanitizeText(shop.shopName, 60)}", write 1 concise actionable sentence of advice (under 160 chars) for each flagged inventory item. Return ONLY JSON array of {"id": string, "reasoning": string}.\nItems: ${JSON.stringify(
      compactPayload
    )}`;

    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(
        apiKey
      )}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(5000),
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { responseMimeType: 'application/json' },
        }),
      }
    );

    if (!response.ok) return { results, aiSource: 'deterministic' };
    const data = (await response.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawText) return { results, aiSource: 'deterministic' };

    const adviceList = parseGeminiJson<Array<{ id: string; reasoning: string }>>(rawText);
    if (!Array.isArray(adviceList)) return { results, aiSource: 'deterministic' };

    const adviceMap = new Map<string, string>();
    for (const entry of adviceList) {
      if (entry && typeof entry.id === 'string' && typeof entry.reasoning === 'string') {
        adviceMap.set(entry.id, sanitizeText(entry.reasoning, 220));
      }
    }

    const enriched = results.map((r) =>
      adviceMap.has(r.item.id)
        ? { ...r, reasoning: adviceMap.get(r.item.id)! }
        : r
    );
    return { results: enriched, aiSource: 'gemini' };
  } catch {
    return { results, aiSource: 'deterministic' };
  }
}
