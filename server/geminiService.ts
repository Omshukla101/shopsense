import { createHash } from 'node:crypto';
import {
  GeneratedPromo,
  PromoLanguage,
  PromoTone,
  ShopSettings,
  TriageItemResult,
} from '../shared/types.js';
import { buildDeterministicPromo } from '../shared/promo.js';
import { sanitizeText } from '../shared/validation.js';

const GEMINI_API_URL =
  'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent';
const GEMINI_CACHE_TTL_MS = 5 * 60 * 1000;
const GEMINI_CACHE_MAX_ENTRIES = 100;

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const promoCache = new Map<string, CacheEntry<GeneratedPromo>>();
const triageCache = new Map<string, CacheEntry<Map<string, string>>>();

export function clearGeminiCache(): void {
  promoCache.clear();
  triageCache.clear();
}

function hashKeyParts(parts: unknown[]): string {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}

function getCached<T>(cache: Map<string, CacheEntry<T>>, key: string): T | null {
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    cache.delete(key);
    return null;
  }
  return entry.value;
}

function setCached<T>(cache: Map<string, CacheEntry<T>>, key: string, value: T): void {
  const now = Date.now();
  if (cache.size >= GEMINI_CACHE_MAX_ENTRIES) {
    for (const [k, entry] of cache.entries()) {
      if (now > entry.expiresAt) {
        cache.delete(k);
      }
    }
    if (cache.size >= GEMINI_CACHE_MAX_ENTRIES) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey !== undefined) {
        cache.delete(oldestKey);
      }
    }
  }
  cache.set(key, { value, expiresAt: now + GEMINI_CACHE_TTL_MS });
}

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

async function callGeminiJson<T>(
  apiKey: string,
  prompt: string,
  timeoutMs: number
): Promise<T | null> {
  const response = await fetch(GEMINI_API_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey,
    },
    signal: AbortSignal.timeout(timeoutMs),
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { responseMimeType: 'application/json' },
    }),
  });

  if (!response.ok) {
    return null;
  }

  const data = (await response.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!rawText) return null;

  return parseGeminiJson<T>(rawText);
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

  const safeShopName = sanitizeText(params.shop.shopName, 80);
  const safeNeighborhood = sanitizeText(params.shop.neighborhood, 80);
  const safePickupWindow = sanitizeText(params.shop.pickupWindow, 60);
  const safeItemName = sanitizeText(baseline.itemName, 100);
  const safeUnit = sanitizeText(params.triage.item.unit, 20);
  const safeBundleNote = baseline.bundleNote
    ? sanitizeText(baseline.bundleNote, 120)
    : '';
  const safeCurrency = sanitizeText(params.shop.currencySymbol, 4) || '₹';

  const cacheKey = hashKeyParts([
    'promo',
    apiKey,
    baseline.itemId,
    safeItemName,
    params.triage.item.quantity,
    baseline.originalPrice,
    baseline.dealPrice,
    baseline.discountPct,
    safeUnit,
    safeBundleNote,
    safeShopName,
    safeNeighborhood,
    safePickupWindow,
    safeCurrency,
    params.language,
    params.tone,
  ]);
  const cached = getCached(promoCache, cacheKey);
  if (cached) {
    return { ...cached };
  }

  try {
    const prompt = `You are a hyperlocal marketing assistant for a neighborhood retail shop named "${safeShopName}" in "${safeNeighborhood}".
Create concise promotional copy for:
- Item: ${safeItemName}
- Remaining Stock: ${params.triage.item.quantity} ${safeUnit}
- Regular Price: ${safeCurrency}${baseline.originalPrice}
- Deal Price: ${safeCurrency}${baseline.dealPrice} (${baseline.discountPct}% off)
${safeBundleNote ? `- Bundle pairing: ${safeBundleNote}` : ''}
- Pickup Window: ${safePickupWindow}
- Language: ${LANGUAGE_LABELS[params.language]}
- Tone: ${TONE_LABELS[params.tone]}

Return ONLY a valid JSON object with exact string keys:
{
  "whatsappMessage": "concise WhatsApp broadcast message under 450 chars",
  "signboardHeadline": "short counter signboard headline under 60 chars",
  "signboardSubtext": "one-line price/deal summary under 90 chars",
  "signboardFooter": "shop name + pickup urgency under 80 chars"
}`;

    const parsed = await callGeminiJson<Partial<GeneratedPromo>>(apiKey, prompt, 6000);
    if (
      !parsed ||
      typeof parsed.whatsappMessage !== 'string' ||
      typeof parsed.signboardHeadline !== 'string' ||
      typeof parsed.signboardSubtext !== 'string' ||
      typeof parsed.signboardFooter !== 'string'
    ) {
      return baseline;
    }

    const whatsappMessage = sanitizeText(parsed.whatsappMessage, 700);
    const signboardHeadline = sanitizeText(parsed.signboardHeadline, 80);
    const signboardSubtext = sanitizeText(parsed.signboardSubtext, 120);
    const signboardFooter = sanitizeText(parsed.signboardFooter, 100);

    if (
      !whatsappMessage ||
      !signboardHeadline ||
      !signboardSubtext ||
      !signboardFooter
    ) {
      return baseline;
    }

    const generated: GeneratedPromo = {
      ...baseline,
      whatsappMessage,
      signboardHeadline,
      signboardSubtext,
      signboardFooter,
      aiSource: 'gemini',
    };
    setCached(promoCache, cacheKey, generated);
    return { ...generated };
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

  const safeShopName = sanitizeText(shop.shopName, 60);
  const compactPayload = actionable.map((r) => ({
    id: r.item.id,
    name: sanitizeText(r.item.name, 100),
    bucket: r.bucket,
    qty: r.item.quantity,
    unit: sanitizeText(r.item.unit, 20),
    daysUntilDate: r.daysUntilDate,
    dailySalesRate: r.item.dailySalesRate,
    bundleWith: r.bundleWithItemName ? sanitizeText(r.bundleWithItemName, 100) : null,
  }));

  const cacheKey = hashKeyParts(['triage', apiKey, safeShopName, compactPayload]);
  const cachedAdvice = getCached(triageCache, cacheKey);
  if (cachedAdvice && cachedAdvice.size > 0) {
    const enrichedFromCache = results.map((r) =>
      cachedAdvice.has(r.item.id)
        ? { ...r, reasoning: cachedAdvice.get(r.item.id)! }
        : r
    );
    return { results: enrichedFromCache, aiSource: 'gemini' };
  }

  try {
    const prompt = `For local shop "${safeShopName}", write 1 concise actionable sentence of advice (under 160 chars) for each flagged inventory item. Return ONLY JSON array of {"id": string, "reasoning": string}.\nItems: ${JSON.stringify(
      compactPayload
    )}`;

    const adviceList = await callGeminiJson<Array<{ id: string; reasoning: string }>>(
      apiKey,
      prompt,
      5000
    );
    if (!Array.isArray(adviceList)) {
      return { results, aiSource: 'deterministic' };
    }

    const actionableIds = new Set(actionable.map((r) => r.item.id));
    const adviceMap = new Map<string, string>();
    for (const entry of adviceList) {
      if (
        entry &&
        typeof entry.id === 'string' &&
        actionableIds.has(entry.id) &&
        typeof entry.reasoning === 'string'
      ) {
        const cleanReasoning = sanitizeText(entry.reasoning, 220);
        if (cleanReasoning) {
          adviceMap.set(entry.id, cleanReasoning);
        }
      }
    }

    if (adviceMap.size === 0) {
      return { results, aiSource: 'deterministic' };
    }

    setCached(triageCache, cacheKey, adviceMap);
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
