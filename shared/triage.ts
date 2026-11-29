import {
  InventoryItem,
  TriageBucket,
  TriageItemResult,
  TriageSummary,
} from './types.js';

export function getLocalIsoDate(
  offsetDays = 0,
  baseDate: Date = new Date()
): string {
  const d = new Date(
    baseDate.getFullYear(),
    baseDate.getMonth(),
    baseDate.getDate() + offsetDays
  );
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function getTodayIsoDate(): string {
  return getLocalIsoDate(0);
}

export function diffDaysBetweenIso(fromIso: string, toIso: string): number {
  const from = Date.parse(`${fromIso}T00:00:00Z`);
  const to = Date.parse(`${toIso}T00:00:00Z`);
  return Math.round((to - from) / 86_400_000);
}

export function formatCurrency(amount: number, currencySymbol: string): string {
  if (currencySymbol === '₹') {
    return `${currencySymbol}${Math.round(amount).toLocaleString('en-IN')}`;
  }
  return `${currencySymbol}${amount.toFixed(amount % 1 === 0 ? 0 : 2)}`;
}

function roundDealPrice(price: number, currencySymbol: string): number {
  if (currencySymbol === '₹') {
    return Math.max(1, Math.round(price));
  }
  return Math.max(0.5, Math.round(price * 100) / 100);
}

interface ItemSignals {
  daysUntilDate: number | null;
  daysOfCover: number;
  isNearExpiry: boolean;
  isExcessiveStock: boolean;
  isLowStock: boolean;
  isSlowMover: boolean;
}

function computeItemSignals(
  item: InventoryItem,
  referenceDateIso: string
): ItemSignals {
  const daysUntilDate = item.expiryOrRestockDate
    ? diffDaysBetweenIso(referenceDateIso, item.expiryOrRestockDate)
    : null;
  const safeRate = Math.max(item.dailySalesRate, 0.05);
  const daysOfCover =
    item.quantity > 0 ? Math.round((item.quantity / safeRate) * 10) / 10 : 0;

  // Out of stock or critically low fast-mover -> Restock Alert (unless already expired/expiring <= 4d with qty > 0)
  const isNearExpiry =
    item.dateType === 'expiry' &&
    daysUntilDate !== null &&
    item.quantity > 0 &&
    (daysUntilDate <= 4 ||
      (daysUntilDate <= 14 && daysOfCover > Math.max(1, daysUntilDate) * 1.15));

  const isExcessiveStock =
    item.quantity > 0 &&
    item.lowStockThreshold > 0 &&
    item.quantity >= item.lowStockThreshold * 6 &&
    item.daysUnsold < 14 &&
    (daysOfCover >= 25 ||
      (item.dateType === 'expiry' && daysUntilDate !== null && daysUntilDate <= 21));

  const isLowStock =
    item.quantity <= item.lowStockThreshold ||
    (item.dailySalesRate >= 2 && daysOfCover <= 2.5) ||
    (item.dateType === 'restock' && daysUntilDate !== null && daysUntilDate <= 2);

  const isSlowMover =
    item.quantity >= 4 &&
    (item.daysUnsold >= 14 || (item.dailySalesRate <= 0.4 && daysOfCover >= 20));

  return {
    daysUntilDate,
    daysOfCover,
    isNearExpiry,
    isExcessiveStock,
    isLowStock,
    isSlowMover,
  };
}

/**
 * Evaluates a store's inventory list into the four triage buckets:
 * Urgent Clearance, Restock Alerts, Smart Bundling, and Healthy.
 */
export function evaluateInventoryTriage(
  items: InventoryItem[],
  currencySymbol = '₹',
  referenceDateIso: string = getTodayIsoDate()
): { results: TriageItemResult[]; summary: TriageSummary } {
  const entries = items.map((item) => ({
    item,
    signals: computeItemSignals(item, referenceDateIso),
  }));

  // Only healthy, well-stocked, high-velocity items qualify as bundle anchors
  const popularAnchors = entries
    .filter(
      ({ item, signals }) =>
        item.quantity > 0 &&
        item.quantity > item.lowStockThreshold &&
        item.dailySalesRate >= 2 &&
        !signals.isNearExpiry &&
        !signals.isExcessiveStock &&
        !signals.isLowStock &&
        !signals.isSlowMover
    )
    .sort((a, b) => b.item.dailySalesRate - a.item.dailySalesRate);
  const topAnchor = popularAnchors[0]?.item;

  const results: TriageItemResult[] = entries.map(({ item, signals }) => {
    const {
      daysUntilDate,
      daysOfCover,
      isNearExpiry,
      isExcessiveStock,
      isLowStock,
      isSlowMover,
    } = signals;

    if (isNearExpiry || isExcessiveStock) {
      const daysLeft = daysUntilDate ?? 7;
      const expectedNormalSales = Math.max(0, Math.floor(item.dailySalesRate * Math.max(0, daysLeft)));
      const excessUnits = isNearExpiry
        ? Math.max(1, item.quantity - expectedNormalSales)
        : Math.max(1, Math.round(item.quantity * 0.5));

      const discountPct =
        daysLeft <= 1 ? 35 : daysLeft <= 3 ? 25 : 20;
      const promoPrice = roundDealPrice(
        item.unitPrice * (1 - discountPct / 100),
        currencySymbol
      );
      const atRiskValue = Math.round(excessUnits * item.unitPrice * 100) / 100;
      const estimatedRecoveryValue =
        Math.round(excessUnits * promoPrice * 0.85 * 100) / 100;
      const urgencyScore =
        daysLeft <= 0
          ? 99
          : Math.min(97, Math.max(68, Math.round(95 - daysLeft * 3)));

      const headline =
        daysUntilDate !== null && item.dateType === 'expiry'
          ? daysLeft < 0
            ? `Expired ${Math.abs(daysLeft)} day${Math.abs(daysLeft) === 1 ? '' : 's'} ago · ${item.quantity} ${item.unit} left`
            : daysLeft === 0
              ? `Expires today · ${item.quantity} ${item.unit} left`
              : `Expires in ${daysLeft} day${daysLeft === 1 ? '' : 's'} · ${excessUnits} ${item.unit} at risk`
          : `Overstocked (${item.quantity} ${item.unit} · ${daysOfCover}d cover)`;

      const reasoning =
        isNearExpiry && daysUntilDate !== null
          ? daysLeft < 0
            ? `Past expiry date by ${Math.abs(daysLeft)} day(s). Inspect stock immediately, remove spoiled units, or clear remaining safe stock.`
            : `Selling ${item.dailySalesRate}/day leaves ~${excessUnits} ${item.unit} unsold before expiry. Offer ${discountPct}% off (${formatCurrency(promoPrice, currencySymbol)}) locally to recover ~${formatCurrency(estimatedRecoveryValue, currencySymbol)}.`
          : `Stock covers ~${daysOfCover} days, tying up shelf space. Run a ${discountPct}% clearance drop to accelerate cash turnover.`;

      return {
        item,
        bucket: 'urgent_clearance',
        urgencyScore,
        daysUntilDate,
        daysOfCover,
        suggestedDiscountPct: discountPct,
        promoPrice,
        estimatedRecoveryValue,
        atRiskValue,
        headline,
        reasoning,
      };
    }

    if (isLowStock) {
      const missedDailyValue =
        Math.round(Math.max(item.dailySalesRate, 1) * item.unitPrice * 100) / 100;
      const targetQty = Math.max(
        item.lowStockThreshold * 3,
        Math.ceil(item.dailySalesRate * 7)
      );
      const reorderQty = Math.max(5, Math.ceil(targetQty - item.quantity));
      const urgencyScore =
        item.quantity === 0
          ? 98
          : Math.min(94, Math.max(70, Math.round(92 - (item.quantity / Math.max(1, item.lowStockThreshold)) * 18)));

      return {
        item,
        bucket: 'restock_alert',
        urgencyScore,
        daysUntilDate,
        daysOfCover,
        suggestedDiscountPct: 0,
        promoPrice: item.unitPrice,
        estimatedRecoveryValue: 0,
        atRiskValue: missedDailyValue,
        headline:
          item.quantity === 0
            ? `Out of stock · Reorder ${reorderQty} ${item.unit}`
            : `Critically low (${item.quantity} ${item.unit} left, threshold ${item.lowStockThreshold})`,
        reasoning: `At ${item.dailySalesRate}/day sales velocity, remaining stock covers ~${daysOfCover} days. Replenish ${reorderQty} ${item.unit} immediately to protect ${formatCurrency(missedDailyValue, currencySymbol)}/day revenue.`,
      };
    }

    if (isSlowMover) {
      const discountPct = item.daysUnsold >= 25 ? 25 : 20;
      const promoPrice = roundDealPrice(
        item.unitPrice * (1 - discountPct / 100),
        currencySymbol
      );
      const anchor = topAnchor && topAnchor.id !== item.id ? topAnchor : undefined;
      const atRiskValue = Math.round(item.quantity * item.unitPrice * 100) / 100;
      const estimatedRecoveryValue =
        Math.round(item.quantity * promoPrice * 0.7 * 100) / 100;

      return {
        item,
        bucket: 'smart_bundle',
        urgencyScore: Math.min(82, Math.round(55 + item.daysUnsold * 0.7)),
        daysUntilDate,
        daysOfCover,
        suggestedDiscountPct: discountPct,
        promoPrice,
        bundleWithItemId: anchor?.id,
        bundleWithItemName: anchor?.name,
        bundleReason: anchor
          ? `Pair with fast-moving "${anchor.name}" (${anchor.dailySalesRate}/day) at ${discountPct}% off ${item.name}.`
          : `Offer a ${discountPct}% neighborhood combo discount to clear slow-moving units.`,
        estimatedRecoveryValue,
        atRiskValue,
        headline: `Slow mover (${item.daysUnsold > 0 ? `${item.daysUnsold}d unsold` : `${daysOfCover}d cover`})`,
        reasoning: anchor
          ? `${item.quantity} ${item.unit} sitting idle. Bundle with high-demand "${anchor.name}" at ${formatCurrency(promoPrice, currencySymbol)} (${discountPct}% off) to unlock ${formatCurrency(estimatedRecoveryValue, currencySymbol)}.`
          : `${item.quantity} ${item.unit} moving slowly. Run a ${discountPct}% local bundle deal to free up shelf cash.`,
      };
    }

    // 4. Healthy
    return {
      item,
      bucket: 'healthy',
      urgencyScore: 15,
      daysUntilDate,
      daysOfCover,
      suggestedDiscountPct: 0,
      promoPrice: item.unitPrice,
      estimatedRecoveryValue: 0,
      atRiskValue: 0,
      headline: `Healthy (${item.quantity} ${item.unit} · ${daysOfCover}d cover)`,
      reasoning: `Stock levels and daily velocity (${item.dailySalesRate}/day) are well balanced.`,
    };
  });

  const rank: Record<TriageBucket, number> = {
    urgent_clearance: 0,
    restock_alert: 1,
    smart_bundle: 2,
    healthy: 3,
  };

  results.sort((a, b) => {
    if (rank[a.bucket] !== rank[b.bucket]) {
      return rank[a.bucket] - rank[b.bucket];
    }
    return b.urgencyScore - a.urgencyScore;
  });

  const summary: TriageSummary = {
    totalItems: results.length,
    urgentClearanceCount: results.filter((r) => r.bucket === 'urgent_clearance').length,
    restockAlertCount: results.filter((r) => r.bucket === 'restock_alert').length,
    smartBundleCount: results.filter((r) => r.bucket === 'smart_bundle').length,
    healthyCount: results.filter((r) => r.bucket === 'healthy').length,
    totalAtRiskValue: Math.round(
      results.reduce((acc, r) => acc + r.atRiskValue, 0) * 100
    ) / 100,
    totalRecoverableValue: Math.round(
      results.reduce((acc, r) => acc + r.estimatedRecoveryValue, 0) * 100
    ) / 100,
  };

  return { results, summary };
}
