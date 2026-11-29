import { describe, expect, it } from 'vitest';
import { evaluateInventoryTriage, getLocalIsoDate } from '../shared/triage.js';
import { buildDeterministicPromo } from '../shared/promo.js';
import { InventoryItem, ShopSettings } from '../shared/types.js';

const REF_DATE = '2026-11-29';

const baseShop: ShopSettings = {
  shopName: 'Sunrise Kirana',
  neighborhood: 'Station Road',
  currencySymbol: '₹',
  pickupWindow: 'Today before 9 PM',
};

function makeItem(overrides: Partial<InventoryItem>): InventoryItem {
  return {
    id: 'id-1',
    name: 'Test Item',
    quantity: 10,
    unitPrice: 100,
    expiryOrRestockDate: '2026-12-20',
    dateType: 'expiry',
    category: 'General',
    unit: 'packs',
    dailySalesRate: 2,
    lowStockThreshold: 5,
    daysUnsold: 0,
    createdAt: '2026-11-29T00:00:00Z',
    updatedAt: '2026-11-29T00:00:00Z',
    ...overrides,
  };
}

describe('AI Stock Triage & Promo Engine', () => {
  it('flags near-expiry items as urgent_clearance with discount recommendation', () => {
    const items = [
      makeItem({
        id: 'exp-1',
        name: 'Fresh Paneer',
        quantity: 20,
        unitPrice: 90,
        expiryOrRestockDate: '2026-11-30', // 1 day left
        dailySalesRate: 4,
      }),
    ];

    const { results, summary } = evaluateInventoryTriage(items, '₹', REF_DATE);
    expect(summary.urgentClearanceCount).toBe(1);
    expect(results[0].bucket).toBe('urgent_clearance');
    expect(results[0].suggestedDiscountPct).toBe(35);
    expect(results[0].promoPrice).toBeLessThan(90);
  });

  it('flags critically low items as restock_alert', () => {
    const items = [
      makeItem({
        id: 'low-1',
        name: 'Daily A2 Milk',
        quantity: 3,
        lowStockThreshold: 8,
        dailySalesRate: 12,
        expiryOrRestockDate: '2026-12-10',
      }),
    ];

    const { results, summary } = evaluateInventoryTriage(items, '₹', REF_DATE);
    expect(summary.restockAlertCount).toBe(1);
    expect(results[0].bucket).toBe('restock_alert');
  });

  it('pairs slow-moving items with the fastest-moving popular item under smart_bundle', () => {
    const items = [
      makeItem({
        id: 'fast-1',
        name: 'Basmati Rice',
        quantity: 25,
        dailySalesRate: 8,
        lowStockThreshold: 5,
        expiryOrRestockDate: '2027-06-01',
      }),
      makeItem({
        id: 'slow-1',
        name: 'Imported Quinoa',
        quantity: 14,
        unitPrice: 300,
        dailySalesRate: 0.1,
        daysUnsold: 28,
        expiryOrRestockDate: '2027-03-01',
      }),
    ];

    const { results, summary } = evaluateInventoryTriage(items, '₹', REF_DATE);
    expect(summary.smartBundleCount).toBe(1);
    const bundleItem = results.find((r) => r.item.id === 'slow-1')!;
    expect(bundleItem.bucket).toBe('smart_bundle');
    expect(bundleItem.bundleWithItemName).toBe('Basmati Rice');
  });

  it('generates ready-to-copy promos in English, Hindi, and Marathi', () => {
    const items = [
      makeItem({
        id: 'exp-2',
        name: 'Artisan Bread',
        quantity: 12,
        unitPrice: 60,
        expiryOrRestockDate: '2026-11-30',
        dailySalesRate: 3,
      }),
    ];
    const { results } = evaluateInventoryTriage(items, '₹', REF_DATE);

    const enPromo = buildDeterministicPromo(results[0], baseShop, 'en', 'urgent');
    const hiPromo = buildDeterministicPromo(results[0], baseShop, 'hi', 'neighborly');
    const mrPromo = buildDeterministicPromo(results[0], baseShop, 'mr', 'vip');

    expect(enPromo.whatsappMessage).toContain('Sunrise Kirana');
    expect(hiPromo.whatsappMessage).toContain('विशेष दाम');
    expect(mrPromo.whatsappMessage).toContain('आजची किंमत');
    expect(mrPromo.signboardHeadline).toContain('सूट');
  });

  it('flags already-expired stock clearly in urgent_clearance', () => {
    const items = [
      makeItem({
        id: 'past-1',
        name: 'Fresh Milk Pouch',
        quantity: 6,
        unitPrice: 35,
        expiryOrRestockDate: '2026-11-27',
        dailySalesRate: 5,
      }),
    ];
    const { results } = evaluateInventoryTriage(items, '₹', REF_DATE);
    expect(results[0].bucket).toBe('urgent_clearance');
    expect(results[0].headline).toContain('Expired 2 days ago');
    expect(results[0].reasoning).toContain('Past expiry date');
  });

  it('skips low-stock restock_alert and clearance items when selecting smart_bundle anchors', () => {
    const items = [
      makeItem({
        id: 'low-fast',
        name: 'FarmFresh A2 Milk',
        quantity: 4,
        lowStockThreshold: 8,
        dailySalesRate: 14,
        dateType: 'restock',
        expiryOrRestockDate: '2026-11-30',
      }),
      makeItem({
        id: 'expiring-fast',
        name: 'Fresh Paneer',
        quantity: 18,
        lowStockThreshold: 5,
        dailySalesRate: 10,
        dateType: 'expiry',
        expiryOrRestockDate: '2026-11-30',
      }),
      makeItem({
        id: 'healthy-fast',
        name: 'Classic Basmati Rice',
        quantity: 22,
        lowStockThreshold: 5,
        dailySalesRate: 3,
        expiryOrRestockDate: '2027-07-27',
      }),
      makeItem({
        id: 'slow-1',
        name: 'Organic Quinoa',
        quantity: 16,
        unitPrice: 320,
        dailySalesRate: 0.15,
        lowStockThreshold: 3,
        daysUnsold: 26,
        expiryOrRestockDate: '2027-03-29',
      }),
    ];

    const { results } = evaluateInventoryTriage(items, '₹', REF_DATE);
    const slowItem = results.find((r) => r.item.id === 'slow-1')!;
    expect(slowItem.bucket).toBe('smart_bundle');
    expect(slowItem.bundleWithItemId).toBe('healthy-fast');
    expect(slowItem.bundleWithItemName).toBe('Classic Basmati Rice');

    // Without any healthy anchor, smart_bundle still succeeds without pairing a low-stock item
    const noHealthy = evaluateInventoryTriage(
      items.filter((i) => i.id !== 'healthy-fast'),
      '₹',
      REF_DATE
    );
    const slowAlone = noHealthy.results.find((r) => r.item.id === 'slow-1')!;
    expect(slowAlone.bucket).toBe('smart_bundle');
    expect(slowAlone.bundleWithItemId).toBeUndefined();
  });

  it('flags restock dates due soon as restock_alert and overstocked items as urgent_clearance', () => {
    const items = [
      makeItem({
        id: 'restock-due',
        name: 'Whole Milk',
        quantity: 15,
        lowStockThreshold: 5,
        dailySalesRate: 2,
        dateType: 'restock',
        expiryOrRestockDate: '2026-12-01', // 2 days away
      }),
      makeItem({
        id: 'overstock-1',
        name: 'Sparkling Water',
        quantity: 60,
        lowStockThreshold: 5,
        dailySalesRate: 1,
        daysUnsold: 2,
        dateType: 'restock',
        expiryOrRestockDate: '2027-02-01',
      }),
    ];

    const { results } = evaluateInventoryTriage(items, '₹', REF_DATE);
    expect(results.find((r) => r.item.id === 'restock-due')?.bucket).toBe('restock_alert');
    const overstock = results.find((r) => r.item.id === 'overstock-1')!;
    expect(overstock.bucket).toBe('urgent_clearance');
    expect(overstock.headline).toContain('Overstocked');
  });

  it('formats local calendar dates cleanly without UTC drift', () => {
    const localMidnight = new Date(2026, 10, 29, 0, 15, 0);
    expect(getLocalIsoDate(0, localMidnight)).toBe('2026-11-29');
    expect(getLocalIsoDate(2, localMidnight)).toBe('2026-12-01');
  });
});
