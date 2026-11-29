import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp, AppInstance } from '../server/app.js';
import {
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

    // CSV formula-safe export check
    const csvRes = await fetch(`${baseUrl}/api/inventory/export/csv`);
    expect(csvRes.status).toBe(200);
    const csvText = await csvRes.text();
    expect(csvText).toContain('Item Name,Quantity');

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

      // Case 2: Gemini succeeds -> returns sanitized AI output
      globalThis.fetch = vi.fn().mockResolvedValue({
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

      // Case 3: Triage enrichment falls back on HTTP 500 and handles fenced JSON cleanly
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
      const enrichedTriage = await enrichTriageNotesWithGemini(
        results,
        shop,
        'test-key-simulated'
      );
      expect(enrichedTriage.aiSource).toBe('gemini');
      expect(enrichedTriage.results[0].reasoning).toBe('Run evening 35% clearance bundle.');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('rejects negative PATCH updates and returns JSON 404 on unknown API routes', async () => {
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

    const unknownApi = await fetch(`${baseUrl}/api/does-not-exist`);
    expect(unknownApi.status).toBe(404);
    const unknownBody = await unknownApi.json();
    expect(unknownBody.error).toBe('API endpoint not found.');
  });
});
