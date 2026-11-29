import React, { useState } from 'react';
import {
  AlertTriangle,
  Download,
  Layers,
  Megaphone,
  Minus,
  PackageCheck,
  Plus,
  Search,
  Sparkles,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import {
  ShopSettings,
  TriageBucket,
  TriageItemResult,
  TriageSummary,
} from '../../shared/types';
import { formatCurrency } from '../../shared/triage';

interface TriageDashboardProps {
  items: TriageItemResult[];
  summary: TriageSummary;
  settings: ShopSettings;
  aiSource: 'gemini' | 'deterministic';
  geminiConfigured: boolean;
  onRefreshAiTriage: () => void;
  onAdjustQuantity: (itemId: string, nextQty: number) => Promise<void>;
  onDeleteItem: (itemId: string) => Promise<void>;
  onOpenPromo: (triage: TriageItemResult) => void;
}

const BUCKET_META: Record<
  TriageBucket,
  { label: string; badgeClass: string; borderClass: string }
> = {
  urgent_clearance: {
    label: 'Urgent Clearance',
    badgeClass: 'bg-red-100 text-red-900 border-red-300',
    borderClass: 'border-l-4 border-l-red-700',
  },
  restock_alert: {
    label: 'Restock Alert',
    badgeClass: 'bg-blue-100 text-blue-900 border-blue-300',
    borderClass: 'border-l-4 border-l-blue-700',
  },
  smart_bundle: {
    label: 'Smart Bundling',
    badgeClass: 'bg-amber-100 text-amber-950 border-amber-300',
    borderClass: 'border-l-4 border-l-amber-600',
  },
  healthy: {
    label: 'Healthy Stock',
    badgeClass: 'bg-emerald-100 text-emerald-900 border-emerald-300',
    borderClass: 'border-l-4 border-l-emerald-700',
  },
};

export const TriageDashboard: React.FC<TriageDashboardProps> = ({
  items,
  summary,
  settings,
  aiSource,
  geminiConfigured,
  onRefreshAiTriage,
  onAdjustQuantity,
  onDeleteItem,
  onOpenPromo,
}) => {
  const [filterBucket, setFilterBucket] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const c = settings.currencySymbol;

  const filteredItems = items.filter((entry) => {
    const matchesBucket =
      filterBucket === 'all'
        ? true
        : filterBucket === 'actionable'
          ? entry.bucket !== 'healthy'
          : entry.bucket === filterBucket;
    const q = searchQuery.trim().toLowerCase();
    const matchesSearch =
      !q ||
      entry.item.name.toLowerCase().includes(q) ||
      entry.item.category.toLowerCase().includes(q);
    return matchesBucket && matchesSearch;
  });

  const summaryCards = [
    {
      id: 'urgent_clearance',
      title: 'Urgent Clearance',
      count: summary.urgentClearanceCount,
      subtitle: 'Near expiry or excess stock',
      icon: AlertTriangle,
      activeStyle: 'border-red-700 bg-red-50',
      iconStyle: 'text-red-700 bg-red-100',
    },
    {
      id: 'restock_alert',
      title: 'Restock Alerts',
      count: summary.restockAlertCount,
      subtitle: 'Critically low fast-movers',
      icon: TrendingUp,
      activeStyle: 'border-blue-700 bg-blue-50',
      iconStyle: 'text-blue-700 bg-blue-100',
    },
    {
      id: 'smart_bundle',
      title: 'Smart Bundling',
      count: summary.smartBundleCount,
      subtitle: 'Slow movers paired with top sellers',
      icon: Layers,
      activeStyle: 'border-amber-700 bg-amber-50',
      iconStyle: 'text-amber-800 bg-amber-100',
    },
    {
      id: 'healthy',
      title: 'Healthy Stock',
      count: summary.healthyCount,
      subtitle: `${formatCurrency(summary.totalRecoverableValue, c)} recoverable via promos`,
      icon: PackageCheck,
      activeStyle: 'border-emerald-700 bg-emerald-50',
      iconStyle: 'text-emerald-800 bg-emerald-100',
    },
  ];

  return (
    <section aria-labelledby="triage-heading" className="space-y-4">
      {/* Triage Summary Filter Cards */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {summaryCards.map((card) => {
          const Icon = card.icon;
          const isPressed = filterBucket === card.id;
          return (
            <button
              key={card.id}
              type="button"
              aria-pressed={isPressed}
              onClick={() => setFilterBucket(isPressed ? 'all' : card.id)}
              className={`rounded-2xl border p-4 text-left transition-all ${
                isPressed
                  ? `${card.activeStyle} ring-2 ring-gray-900/15`
                  : 'border-slate-200 bg-white hover:border-slate-300'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-extrabold uppercase tracking-wide text-gray-800">
                  {card.title}
                </span>
                <span
                  className={`flex h-8 w-8 items-center justify-center rounded-xl ${card.iconStyle}`}
                >
                  <Icon className="h-4 w-4" aria-hidden="true" />
                </span>
              </div>
              <p className="font-mono-num mt-2 text-2xl font-extrabold text-gray-900">
                {card.count}
              </p>
              <p className="mt-0.5 text-xs font-medium text-gray-700">
                {card.subtitle}
              </p>
            </button>
          );
        })}
      </div>

      {/* Triage List Container */}
      <div className="rounded-2xl border border-slate-200 bg-white shadow-xs">
        <div className="flex flex-col gap-3 border-b border-slate-100 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2
              id="triage-heading"
              className="text-base font-extrabold text-gray-900"
            >
              AI-Driven Stock Triage ({filteredItems.length} of {summary.totalItems})
            </h2>
            <p className="text-xs text-gray-700">
              At-risk value:{' '}
              <strong className="font-mono-num text-gray-900">
                {formatCurrency(summary.totalAtRiskValue, c)}
              </strong>{' '}
              · Triage engine:{' '}
              <strong className="text-emerald-800">
                {aiSource === 'gemini' ? 'Gemini AI + Rules' : 'Deterministic Engine'}
              </strong>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500"
                aria-hidden="true"
              />
              <label htmlFor="triage-search" className="sr-only">
                Search inventory items
              </label>
              <input
                id="triage-search"
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search item or category..."
                className="w-48 rounded-xl border border-slate-300 bg-slate-50 py-1.5 pl-9 pr-3 text-xs text-gray-900 focus:bg-white sm:w-56"
              />
            </div>

            {geminiConfigured && (
              <button
                type="button"
                onClick={onRefreshAiTriage}
                className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-700 bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-900 hover:bg-emerald-100"
              >
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                Enrich with Gemini AI
              </button>
            )}

            <a
              href="/api/inventory/export/csv"
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-gray-800 hover:bg-slate-50"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              Export CSV
            </a>
          </div>
        </div>

        {/* Filter Pills */}
        <div
          role="group"
          aria-label="Filter inventory triage bucket"
          className="flex flex-wrap gap-1.5 border-b border-slate-100 bg-slate-50/70 px-4 py-2.5"
        >
          {[
            { id: 'all', label: `All Items (${summary.totalItems})` },
            {
              id: 'actionable',
              label: `Action Needed (${
                summary.urgentClearanceCount +
                summary.restockAlertCount +
                summary.smartBundleCount
              })`,
            },
            {
              id: 'urgent_clearance',
              label: `Urgent Clearance (${summary.urgentClearanceCount})`,
            },
            {
              id: 'restock_alert',
              label: `Restock Alerts (${summary.restockAlertCount})`,
            },
            {
              id: 'smart_bundle',
              label: `Smart Bundling (${summary.smartBundleCount})`,
            },
            { id: 'healthy', label: `Healthy (${summary.healthyCount})` },
          ].map((pill) => (
            <button
              key={pill.id}
              type="button"
              aria-pressed={filterBucket === pill.id}
              onClick={() => setFilterBucket(pill.id)}
              className={`rounded-lg px-3 py-1 text-xs font-bold transition-colors ${
                filterBucket === pill.id
                  ? 'bg-gray-900 text-white'
                  : 'bg-white text-gray-800 ring-1 ring-slate-200 hover:bg-slate-100'
              }`}
            >
              {pill.label}
            </button>
          ))}
        </div>

        {/* Item Rows */}
        <div className="divide-y divide-slate-100">
          {filteredItems.length === 0 ? (
            <div className="p-10 text-center">
              <p className="text-sm font-bold text-gray-900">
                No inventory items match this filter.
              </p>
              <p className="mt-1 text-xs text-gray-700">
                Add items using the form above or clear your search filter.
              </p>
            </div>
          ) : (
            filteredItems.map((entry) => {
              const { item } = entry;
              const meta = BUCKET_META[entry.bucket];
              return (
                <article
                  key={item.id}
                  className={`p-4 transition-colors hover:bg-slate-50/60 ${meta.borderClass}`}
                >
                  <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
                    <div className="min-w-0 flex-1 space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-extrabold ${meta.badgeClass}`}
                        >
                          {meta.label}
                        </span>
                        <span className="text-xs font-semibold text-gray-700">
                          {item.category}
                        </span>
                        {item.expiryOrRestockDate && (
                          <span className="font-mono-num rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-gray-800">
                            {item.dateType === 'expiry' ? 'Exp' : 'Restock'}:{' '}
                            {item.expiryOrRestockDate}
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                        <h3 className="text-base font-extrabold text-gray-900">
                          {item.name}
                        </h3>
                        <span className="text-xs font-bold text-gray-700">
                          {entry.headline}
                        </span>
                      </div>

                      <p className="rounded-xl bg-slate-50 px-3 py-2 text-xs leading-relaxed text-gray-800 ring-1 ring-slate-200/80">
                        {entry.reasoning}
                      </p>

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-gray-700">
                        <span>
                          Unit Price:{' '}
                          <strong className="font-mono-num text-gray-900">
                            {formatCurrency(item.unitPrice, c)}
                          </strong>
                        </span>
                        <span>
                          Velocity:{' '}
                          <strong className="font-mono-num text-gray-900">
                            {item.dailySalesRate}/day
                          </strong>
                        </span>
                        {entry.bundleWithItemName && (
                          <span className="font-bold text-amber-900">
                            Suggested Pairing: {entry.bundleWithItemName}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Controls */}
                    <div className="flex flex-wrap items-center gap-2.5 lg:flex-col lg:items-end">
                      <div
                        className="flex items-center gap-1 rounded-xl border border-slate-300 bg-slate-50 p-1"
                        role="group"
                        aria-label={`Adjust quantity for ${item.name}`}
                      >
                        <button
                          type="button"
                          onClick={() =>
                            onAdjustQuantity(item.id, Math.max(0, item.quantity - 1))
                          }
                          aria-label={`Decrease quantity of ${item.name}`}
                          className="flex h-8 w-8 items-center justify-center rounded-lg bg-white text-gray-900 shadow-2xs hover:bg-slate-100"
                        >
                          <Minus className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                        <span className="font-mono-num min-w-[74px] text-center text-xs font-extrabold text-gray-900">
                          {item.quantity} {item.unit}
                        </span>
                        <button
                          type="button"
                          onClick={() => onAdjustQuantity(item.id, item.quantity + 1)}
                          aria-label={`Increase quantity of ${item.name}`}
                          className="flex h-8 w-8 items-center justify-center rounded-lg bg-white text-gray-900 shadow-2xs hover:bg-slate-100"
                        >
                          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>

                      <div className="flex items-center gap-2">
                        {(entry.bucket === 'urgent_clearance' ||
                          entry.bucket === 'smart_bundle' ||
                          entry.bucket === 'healthy') && (
                          <button
                            type="button"
                            onClick={() => onOpenPromo(entry)}
                            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-700 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-800"
                          >
                            <Megaphone className="h-3.5 w-3.5" aria-hidden="true" />
                            Generate Promo
                          </button>
                        )}

                        {entry.bucket === 'restock_alert' && (
                          <button
                            type="button"
                            onClick={() =>
                              onAdjustQuantity(
                                item.id,
                                item.quantity + Math.max(10, Math.ceil(item.dailySalesRate * 5))
                              )
                            }
                            className="inline-flex items-center gap-1.5 rounded-xl bg-blue-700 px-3.5 py-2 text-xs font-bold text-white hover:bg-blue-800"
                          >
                            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                            Log Restock
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => onDeleteItem(item.id)}
                          aria-label={`Delete ${item.name}`}
                          className="rounded-xl border border-slate-300 bg-white p-2 text-gray-700 hover:border-red-300 hover:bg-red-50 hover:text-red-800"
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  </div>
                </article>
              );
            })
          )}
        </div>
      </div>
    </section>
  );
};
