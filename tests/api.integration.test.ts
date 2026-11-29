import http from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, AppInstance } from '../server/app.js';
import {
  clearGeminiCache,
  enrichTriageNotesWithGemini,
  generatePromoWithFallback,
} from '../server/geminiService.js';
import { evaluateInventoryTriage } from '../shared/triage.js';

describe('ShopSense REST API Integration', () => {
  let instance: AppInstance;
  let server: http.Server;
  let baseUrl: string;

  beforeAll(async () => {
    instance = createApp({
      dbPath: ':memory:',
      seedIfEmpty: false,
      geminiApiKey: '',
    });
    server = instance.app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const addr = server.address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
    instance.db.close();
  });

  beforeEach(() => {
    clearGeminiCache();
  });

  it('reports health status cleanly without exposing secrets', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.geminiConfigured).toBe(false);
    expect(body.itemCount).toBe(0);
  });

  it('enforces server-side validation for negative values and malformed dates', async () => {
    const badRes = await fetch(`${baseUrl}/api/inventory`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Milk',
        quantity: -4,
        unitPrice: -50,
        expiryOrRestockDate: '2026-02-30',
      }),
    });
    expect(badRes.status).toBe(400);
    const badBody = await badRes.json();
    expect(badBody.errors.length).toBeGreaterThanOrEqual(3);
  });

  it('creates, sanitizes, updates, exports CSV safely, and deletes inventory items', async () => {
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    const createRes = await fetch(`${baseUrl}/api/inventory`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: '<script>xss()</script>=SUM(1,1) Fresh Curd',
        quantity: 16,
        unitPrice: 55,
        expiryOrRestockDate: tomorrow,
        dateType: 'expiry',
        dailySalesRate: 3,
        lowStockThreshold: 4,
      }),
    });
    expect(createRes.status).toBe(201);
    const created = await createRes.json();
    expect(created.name).not.toContain('<script>');

    // Update quantity
    const patchRes = await fetch(`${baseUrl}/api/inventory/${created.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ quantity: 14 }),
    });
    expect(patchRes.status).toBe(200);
    const updated = await patchRes.json();
    expect(updated.quantity).toBe(14);

    // Triage check
    const triageRes = await fetch(`${baseUrl}/api/triage?ai=1`);
    expect(triageRes.status).toBe(200);
    const triageBody = await triageRes.json();
    expect(triageBody.summary.urgentClearanceCount).toBe(1);
    expect(triageBody.aiSource).toBe('deterministic'); // Graceful fallback when key absent

    // Promo generation across Marathi & fallback verification
    const promoRes = await fetch(`${baseUrl}/api/promos/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        itemId: created.id,
        language: 'mr',
        tone: 'urgent',
        discountPct: 30,
      }),
    });
    expect(promoRes.status).toBe(200);
    const promoBody = await promoRes.json();
    expect(promoBody.language).toBe('mr');
    expect(promoBody.discountPct).toBe(30);
    expect(promoBody.aiSource).toBe('deterministic');

    // CSV formula-safe export check (leading formula prefix neutralized)
    const formulaCreateRes = await fetch(`${baseUrl}/api/inventory`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: '=SUM(1,1) Dangerous Bread',
        quantity: 5,
        unitPrice: 40,
        expiryOrRestockDate: tomorrow,
      }),
    });
    expect(formulaCreateRes.status).toBe(201);
    const formulaCreated = await formulaCreateRes.json();

    const csvRes = await fetch(`${baseUrl}/api/inventory/export/csv`);
    expect(csvRes.status).toBe(200);
    const csvText = await csvRes.text();
    expect(csvText).toContain('Item Name,Quantity');
    expect(csvText).toContain(`"'=SUM(1,1) Dangerous Bread"`);

    await fetch(`${baseUrl}/api/inventory/${formulaCreated.id}`, {
      method: 'DELETE',
    });

    // Delete item
    const delRes = await fetch(`${baseUrl}/api/inventory/${created.id}`, {
      method: 'DELETE',
    });
    expect(delRes.status).toBe(204);
  });

  it('handles bulk structured text paste with mixed valid and invalid rows', async () => {
    const bulkRes = await fetch(`${baseUrl}/api/inventory/bulk`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        rawText: 'Sourdough Bread, 10, 80, 2026-12-05\nBroken Row, -1, 10, bad-date',
      }),
    });
    expect(bulkRes.status).toBe(201);
    const bulkBody = await bulkRes.json();
    expect(bulkBody.addedCount).toBe(1);
    expect(bulkBody.lineErrors).toHaveLength(1);
  });

  it('validates and persists shop settings updates', async () => {
    const badSettings = await fetch(`${baseUrl}/api/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        shopName: 'A',
        neighborhood: 'B',
        currencySymbol: '₹',
        pickupWindow: 'Today',
      }),
    });
    expect(badSettings.status).toBe(400);

    const okSettings = await fetch(`${baseUrl}/api/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        shopName: '<b>Om Bakery</b>',
        neighborhood: 'FC Road',
        currencySymbol: '₹',
        pickupWindow: 'Today before 8 PM',
      }),
    });
    expect(okSettings.status).toBe(200);
    const saved = await okSettings.json();
    expect(saved.shopName).toBe('Om Bakery');
  });

  it('falls back gracefully when Gemini API returns HTTP 500 and sanitizes live Gemini output', async () => {
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    const { results } = evaluateInventoryTriage(
      [
        {
          id: 'item-gem-1',
          name: 'Butter Croissant',
          quantity: 12,
          unitPrice: 80,
          expiryOrRestockDate: tomorrow,
          dateType: 'expiry',
          category: 'Bakery',
          unit: 'pcs',
          dailySalesRate: 3,
          lowStockThreshold: 4,
          daysUnsold: 0,
          createdAt: '2026-11-29T00:00:00Z',
          updatedAt: '2026-11-29T00:00:00Z',
        },
      ],
      '₹'
    );

    const shop = {
      shopName: 'Om Bakery',
      neighborhood: 'FC Road',
      currencySymbol: '₹',
      pickupWindow: 'Today 8 PM',
    };

    const originalFetch = globalThis.fetch;
    try {
      // Case 1: Gemini fails with HTTP 500 -> automatic deterministic fallback
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 500,
      } as Response);

      const fallbackPromo = await generatePromoWithFallback({
        triage: results[0],
        shop,
        language: 'hi',
        tone: 'urgent',
        geminiApiKey: 'test-key-simulated',
      });
      expect(fallbackPromo.aiSource).toBe('deterministic');
      expect(fallbackPromo.whatsappMessage).toContain('Om Bakery');

      // Case 1b: Blank strings from Gemini fall back to deterministic promo
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      whatsappMessage: '   ',
                      signboardHeadline: '<b></b>',
                      signboardSubtext: 'Valid subtext',
                      signboardFooter: 'Valid footer',
                    }),
                  },
                ],
              },
            },
          ],
        }),
      } as Response);

      const blankPromoFallback = await generatePromoWithFallback({
        triage: results[0],
        shop,
        language: 'en',
        tone: 'neighborly',
        geminiApiKey: 'test-key-simulated',
      });
      expect(blankPromoFallback.aiSource).toBe('deterministic');

      // Case 2: Gemini succeeds -> sends x-goog-api-key header (not URL query), sanitizes & caches
      const promoFetchMock = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      whatsappMessage: '<script>x</script>Fresh Croissants 35% OFF at Om Bakery!',
                      signboardHeadline: '35% OFF Fresh Croissants',
                      signboardSubtext: 'Today ₹52 only',
                      signboardFooter: 'FC Road · Hurry!',
                    }),
                  },
                ],
              },
            },
          ],
        }),
      } as Response);
      globalThis.fetch = promoFetchMock;

      const aiPromo = await generatePromoWithFallback({
        triage: results[0],
        shop,
        language: 'en',
        tone: 'urgent',
        geminiApiKey: 'test-key-simulated',
      });
      expect(aiPromo.aiSource).toBe('gemini');
      expect(aiPromo.whatsappMessage).not.toContain('<script>');
      expect(aiPromo.whatsappMessage).toContain('Fresh Croissants 35% OFF');
      const [promoUrl, promoInit] = promoFetchMock.mock.calls[0];
      expect(String(promoUrl)).not.toContain('key=');
      expect((promoInit.headers as Record<string, string>)['x-goog-api-key']).toBe(
        'test-key-simulated'
      );

      // Repeat identical call hits cache without extra fetch
      const cachedPromo = await generatePromoWithFallback({
        triage: results[0],
        shop,
        language: 'en',
        tone: 'urgent',
        geminiApiKey: 'test-key-simulated',
      });
      expect(cachedPromo.aiSource).toBe('gemini');
      expect(promoFetchMock).toHaveBeenCalledTimes(1);

      // Case 3: Triage enrichment falls back on HTTP 500 & empty advice, caches valid fenced JSON
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 500,
      } as Response);
      const fallbackTriage = await enrichTriageNotesWithGemini(
        results,
        shop,
        'test-key-simulated'
      );
      expect(fallbackTriage.aiSource).toBe('deterministic');

      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          candidates: [{ content: { parts: [{ text: '[]' }] } }],
        }),
      } as Response);
      const emptyAdviceTriage = await enrichTriageNotesWithGemini(
        results,
        shop,
        'test-key-simulated'
      );
      expect(emptyAdviceTriage.aiSource).toBe('deterministic');

      const triageFetchMock = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: '```json\n[{"id":"item-gem-1","reasoning":"<b>Run</b> evening 35% clearance bundle."}]\n```',
                  },
                ],
              },
            },
          ],
        }),
      } as Response);
      globalThis.fetch = triageFetchMock;
      const enrichedTriage = await enrichTriageNotesWithGemini(
        results,
        shop,
        'test-key-simulated'
      );
      expect(enrichedTriage.aiSource).toBe('gemini');
      expect(enrichedTriage.results[0].reasoning).toBe('Run evening 35% clearance bundle.');
      const [triageUrl, triageInit] = triageFetchMock.mock.calls[0];
      expect(String(triageUrl)).not.toContain('key=');
      expect((triageInit.headers as Record<string, string>)['x-goog-api-key']).toBe(
        'test-key-simulated'
      );

      // Repeat call uses cache
      const cachedTriage = await enrichTriageNotesWithGemini(
        results,
        shop,
        'test-key-simulated'
      );
      expect(cachedTriage.aiSource).toBe('gemini');
      expect(triageFetchMock).toHaveBeenCalledTimes(1);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('rejects negative/null PATCH updates, unsupported currency, malformed JSON, bad promo requests, and oversized bulk arrays', async () => {
    const createRes = await fetch(`${baseUrl}/api/inventory`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Filter Coffee',
        quantity: 8,
        unitPrice: 120,
        expiryOrRestockDate: '2026-12-25',
      }),
    });
    expect(createRes.status).toBe(201);
    const created = await createRes.json();

    const badPatch = await fetch(`${baseUrl}/api/inventory/${created.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ quantity: -10 }),
    });
    expect(badPatch.status).toBe(400);

    const nullPatch = await fetch(`${baseUrl}/api/inventory/${created.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ quantity: null }),
    });
    expect(nullPatch.status).toBe(400);

    const badCurrency = await fetch(`${baseUrl}/api/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        shopName: 'Om Bakery',
        neighborhood: 'FC Road',
        currencySymbol: 'BTC',
        pickupWindow: 'Today 8 PM',
      }),
    });
    expect(badCurrency.status).toBe(400);

    const malformedJson = await fetch(`${baseUrl}/api/inventory`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"name": "Broken"',
    });
    expect(malformedJson.status).toBe(400);

    const missingItemIdPromo = await fetch(`${baseUrl}/api/promos/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ language: 'en', tone: 'urgent' }),
    });
    expect(missingItemIdPromo.status).toBe(400);

    const unknownItemPromo = await fetch(`${baseUrl}/api/promos/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ itemId: 'does-not-exist' }),
    });
    expect(unknownItemPromo.status).toBe(404);

    const badDiscountPromo = await fetch(`${baseUrl}/api/promos/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ itemId: created.id, discountPct: 90 }),
    });
    expect(badDiscountPromo.status).toBe(400);

    const arrayBulkRes = await fetch(`${baseUrl}/api/inventory/bulk`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items: [
          { name: 'Masala Chai', quantity: 10, unitPrice: 150, expiryOrRestockDate: '2027-01-10' },
          { name: 'Invalid Item', quantity: -2, unitPrice: 50 },
        ],
      }),
    });
    expect(arrayBulkRes.status).toBe(201);
    const arrayBulkBody = await arrayBulkRes.json();
    expect(arrayBulkBody.addedCount).toBe(1);
    expect(arrayBulkBody.lineErrors).toHaveLength(1);

    const oversizedBulk = await fetch(`${baseUrl}/api/inventory/bulk`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items: Array.from({ length: 501 }, () => ({
          name: 'Test',
          quantity: 1,
          unitPrice: 10,
        })),
      }),
    });
    expect(oversizedBulk.status).toBe(400);

    const unknownApi = await fetch(`${baseUrl}/api/does-not-exist`);
    expect(unknownApi.status).toBe(404);
    const unknownBody = await unknownApi.json();
    expect(unknownBody.error).toBe('API endpoint not found.');
  });

  it('skips Gemini on default /api/triage (without ?ai=1) and enforces rate limits cleanly', async () => {
    const limitedInstance = createApp({
      dbPath: ':memory:',
      seedIfEmpty: true,
      geminiApiKey: 'test-key-simulated',
      rateLimitMax: { aiTriage: 1, promos: 1, bulk: 1 },
    });
    const limitedServer = limitedInstance.app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => limitedServer.once('listening', resolve));
    const addr = limitedServer.address() as { port: number };
    const limitedUrl = `http://127.0.0.1:${addr.port}`;

    const originalFetch = globalThis.fetch;
    try {
      const fetchSpy = vi.fn();
      globalThis.fetch = fetchSpy as unknown as typeof fetch;

      // Default GET /api/triage must NOT trigger Gemini
      const defaultTriage = await originalFetch(`${limitedUrl}/api/triage`);
      expect(defaultTriage.status).toBe(200);
      const defaultBody = await defaultTriage.json();
      expect(defaultBody.aiSource).toBe('deterministic');
      expect(fetchSpy).not.toHaveBeenCalled();

      const itemId = defaultBody.items[0].item.id;
      const firstPromo = await originalFetch(`${limitedUrl}/api/promos/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ itemId, language: 'en', tone: 'urgent' }),
      });
      expect(firstPromo.status).toBe(200);

      const secondPromo = await originalFetch(`${limitedUrl}/api/promos/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ itemId, language: 'en', tone: 'urgent' }),
      });
      expect(secondPromo.status).toBe(429);
      expect(secondPromo.headers.get('retry-after')).toBeTruthy();
    } finally {
      globalThis.fetch = originalFetch;
      await new Promise<void>((resolve, reject) =>
        limitedServer.close((err) => (err ? reject(err) : resolve()))
      );
      limitedInstance.db.close();
    }
  });
});
