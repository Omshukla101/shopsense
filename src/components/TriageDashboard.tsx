import React, { useState } from 'react';
import {
  AlertTriangle,
  Check,
  Download,
  Layers,
  Loader2,
  Megaphone,
  Minus,
  PackageCheck,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Trash2,
  TrendingUp,
  X,
} from 'lucide-react';
import {
  DateType,
  InventoryItem,
  InventoryItemInput,
  ShopSettings,
  TriageBucket,
  TriageItemResult,
  TriageSummary,
  ValidationErrorDetail,
} from '../../shared/types';
import { formatCurrency } from '../../shared/triage';
import { validateInventoryItemInput } from '../../shared/validation';

interface TriageDashboardProps {
  items: TriageItemResult[];
  summary: TriageSummary;
  settings: ShopSettings;
  aiSource: 'gemini' | 'deterministic';
  geminiConfigured: boolean;
  isRefreshingAi: boolean;
  isExportingCsv: boolean;
  onRefreshAiTriage: () => void;
  onExportCsv: () => void;
  onAdjustQuantity: (itemId: string, nextQty: number) => Promise<void>;
  onUpdateItem: (itemId: string, patch: Partial<InventoryItemInput>) => Promise<void>;
  onDeleteItem: (itemId: string) => Promise<void>;
  onOpenPromo: (triage: TriageItemResult) => void;
}

interface EditDraft {
  name: string;
  unitPrice: string;
  dateType: DateType;
  expiryOrRestockDate: string;
  dailySalesRate: string;
  lowStockThreshold: string;
  daysUnsold: string;
  category: string;
  unit: string;
}

const BUCKET_META: Record<
  TriageBucket,
  { label: string; badgeClass: string; borderClass: string }
> = {
  urgent_clearance: {
    label: 'Urgent Clearance',
    badgeClass: 'bg-red-100 text-red-900 border-red-400',
    borderClass: 'border-l-4 border-l-red-700',
  },
  restock_alert: {
    label: 'Restock Alert',
    badgeClass: 'bg-blue-100 text-blue-900 border-blue-400',
    borderClass: 'border-l-4 border-l-blue-700',
  },
  smart_bundle: {
    label: 'Smart Bundling',
    badgeClass: 'bg-amber-100 text-amber-950 border-amber-400',
    borderClass: 'border-l-4 border-l-amber-600',
  },
  healthy: {
    label: 'Healthy Stock',
    badgeClass: 'bg-emerald-100 text-emerald-900 border-emerald-400',
    borderClass: 'border-l-4 border-l-emerald-700',
  },
};

function computeRestockAddQty(item: InventoryItem): number {
  const targetQty = Math.max(
    item.lowStockThreshold * 3,
    Math.ceil(item.dailySalesRate * 7)
  );
  return Math.max(5, Math.ceil(targetQty - item.quantity));
}

function buildEditDraft(item: InventoryItem): EditDraft {
  return {
    name: item.name,
    unitPrice: String(item.unitPrice),
    dateType: item.dateType,
    expiryOrRestockDate: item.expiryOrRestockDate || '',
    dailySalesRate: String(item.dailySalesRate),
    lowStockThreshold: String(item.lowStockThreshold),
    daysUnsold: String(item.daysUnsold),
    category: item.category,
    unit: item.unit,
  };
}

export const TriageDashboard: React.FC<TriageDashboardProps> = ({
  items,
  summary,
  settings,
  aiSource,
  geminiConfigured,
  isRefreshingAi,
  isExportingCsv,
  onRefreshAiTriage,
  onExportCsv,
  onAdjustQuantity,
  onUpdateItem,
  onDeleteItem,
  onOpenPromo,
}) => {
  const [filterBucket, setFilterBucket] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [busyItemIds, setBusyItemIds] = useState<Record<string, boolean>>({});
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<EditDraft | null>(null);
  const [editErrors, setEditErrors] = useState<Record<string, string>>({});
  const [editSubmitError, setEditSubmitError] = useState<string | null>(null);

  const c = settings.currencySymbol;

  const setItemBusy = (itemId: string, busy: boolean) => {
    setBusyItemIds((prev) => {
      if (busy) return { ...prev, [itemId]: true };
      const next = { ...prev };
      delete next[itemId];
      return next;
    });
  };

  const runItemAction = async (itemId: string, fn: () => Promise<void>) => {
    if (busyItemIds[itemId]) return;
    setItemBusy(itemId, true);
    try {
      await fn();
    } finally {
      setItemBusy(itemId, false);
    }
  };

  const startEditing = (item: InventoryItem) => {
    setConfirmDeleteId(null);
    setEditingId(item.id);
    setEditDraft(buildEditDraft(item));
    setEditErrors({});
    setEditSubmitError(null);
  };

  const cancelEditing = () => {
    setEditingId(null);
    setEditDraft(null);
    setEditErrors({});
    setEditSubmitError(null);
  };

  const handleSaveEdit = async (e: React.FormEvent, item: InventoryItem) => {
    e.preventDefault();
    if (!editDraft || busyItemIds[item.id]) return;
    setEditErrors({});
    setEditSubmitError(null);

    const check = validateInventoryItemInput({
      name: editDraft.name,
      quantity: item.quantity,
      unitPrice: editDraft.unitPrice,
      dateType: editDraft.dateType,
      expiryOrRestockDate: editDraft.expiryOrRestockDate,
      dailySalesRate: editDraft.dailySalesRate,
      lowStockThreshold: editDraft.lowStockThreshold,
      daysUnsold: editDraft.daysUnsold,
      category: editDraft.category,
      unit: editDraft.unit,
    });

    if (!check.ok) {
      const next: Record<string, string> = {};
      for (const err of check.errors as ValidationErrorDetail[]) {
        next[err.field] = err.message;
      }
      setEditErrors(next);
      return;
    }

    setItemBusy(item.id, true);
    try {
      await onUpdateItem(item.id, {
        name: check.value.name,
        unitPrice: check.value.unitPrice,
        dateType: check.value.dateType,
        expiryOrRestockDate: check.value.expiryOrRestockDate,
        dailySalesRate: check.value.dailySalesRate,
        lowStockThreshold: check.value.lowStockThreshold,
        daysUnsold: check.value.daysUnsold,
        category: check.value.category,
        unit: check.value.unit,
      });
      cancelEditing();
    } catch (err) {
      setEditSubmitError(
        err instanceof Error ? err.message : 'Unable to save item changes.'
      );
    } finally {
      setItemBusy(item.id, false);
    }
  };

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
      subtitle:
        summary.totalAtRiskValue > 0
          ? `${formatCurrency(summary.totalAtRiskValue, c)} value at risk`
          : 'Near expiry or excess stock',
      icon: AlertTriangle,
      activeStyle: 'border-red-700 bg-red-50',
      iconStyle: 'text-red-800 bg-red-100',
    },
    {
      id: 'restock_alert',
      title: 'Restock Alerts',
      count: summary.restockAlertCount,
      subtitle: 'Critically low fast-movers',
      icon: TrendingUp,
      activeStyle: 'border-blue-700 bg-blue-50',
      iconStyle: 'text-blue-800 bg-blue-100',
    },
    {
      id: 'smart_bundle',
      title: 'Smart Bundling',
      count: summary.smartBundleCount,
      subtitle:
        summary.totalRecoverableValue > 0
          ? `${formatCurrency(summary.totalRecoverableValue, c)} recoverable via promos`
          : 'Slow movers paired with top sellers',
      icon: Layers,
      activeStyle: 'border-amber-700 bg-amber-50',
      iconStyle: 'text-amber-900 bg-amber-100',
    },
    {
      id: 'healthy',
      title: 'Healthy Stock',
      count: summary.healthyCount,
      subtitle: 'Balanced velocity & safe stock cover',
      icon: PackageCheck,
      activeStyle: 'border-emerald-700 bg-emerald-50',
      iconStyle: 'text-emerald-800 bg-emerald-100',
    },
  ];

  const editInputClass =
    'mt-1 w-full rounded-lg border border-slate-500 bg-white px-2.5 py-1.5 text-xs text-gray-900 placeholder:text-gray-600';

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
              className={`min-h-11 rounded-2xl border p-4 text-left transition-all ${
                isPressed
                  ? `${card.activeStyle} ring-2 ring-gray-900/20`
                  : 'border-slate-300 bg-white hover:border-slate-500'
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
      <div className="rounded-2xl border border-slate-300 bg-white shadow-xs">
        <div className="flex flex-col gap-3 border-b border-slate-200 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2
              id="triage-heading"
              className="text-base font-extrabold text-gray-900"
            >
              AI-Driven Stock Triage ({filteredItems.length} of {summary.totalItems})
            </h2>
            <p className="text-xs font-medium text-gray-700">
              At-risk value:{' '}
              <strong className="font-mono-num text-gray-900">
                {formatCurrency(summary.totalAtRiskValue, c)}
              </strong>{' '}
              · Promo recovery:{' '}
              <strong className="font-mono-num text-gray-900">
                {formatCurrency(summary.totalRecoverableValue, c)}
              </strong>{' '}
              · Triage engine:{' '}
              <strong className="text-emerald-800">
                {aiSource === 'gemini'
                  ? 'Gemini AI + Rules'
                  : geminiConfigured
                    ? 'Deterministic Rules (AI ready)'
                    : 'Deterministic Engine'}
              </strong>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-600"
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
                className="min-h-11 w-48 rounded-xl border border-slate-500 bg-slate-50 py-2 pl-9 pr-3 text-xs text-gray-900 placeholder:text-gray-600 focus:bg-white sm:w-56"
              />
            </div>

            {geminiConfigured && (
              <button
                type="button"
                disabled={isRefreshingAi}
                aria-busy={isRefreshingAi}
                onClick={onRefreshAiTriage}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-emerald-700 bg-emerald-50 px-3.5 py-2 text-xs font-bold text-emerald-900 hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {isRefreshingAi ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                {isRefreshingAi ? 'Enriching...' : 'Enrich with Gemini AI'}
              </button>
            )}

            <button
              type="button"
              disabled={isExportingCsv}
              aria-busy={isExportingCsv}
              onClick={onExportCsv}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-slate-500 bg-white px-3.5 py-2 text-xs font-bold text-gray-900 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isExportingCsv ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              {isExportingCsv ? 'Exporting...' : 'Export CSV'}
            </button>
          </div>
        </div>

        <p aria-live="polite" className="sr-only">
          Showing {filteredItems.length} of {summary.totalItems} inventory items.
        </p>

        {/* Filter Pills */}
        <div
          role="group"
          aria-label="Filter inventory triage bucket"
          className="flex flex-wrap gap-1.5 border-b border-slate-200 bg-slate-50/70 px-4 py-2.5"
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
              className={`min-h-11 rounded-lg px-3 py-2 text-xs font-bold transition-colors ${
                filterBucket === pill.id
                  ? 'focus-on-dark bg-gray-900 text-white'
                  : 'border border-slate-500 bg-white text-gray-900 hover:bg-slate-100'
              }`}
            >
              {pill.label}
            </button>
          ))}
        </div>

        {/* Item Rows */}
        <div className="divide-y divide-slate-200">
          {filteredItems.length === 0 ? (
            <div className="p-10 text-center">
              <p className="text-sm font-bold text-gray-900">
                No inventory items match this filter.
              </p>
              <p className="mt-1 text-xs font-medium text-gray-700">
                Add items using the form above or clear your search filter.
              </p>
            </div>
          ) : (
            filteredItems.map((entry) => {
              const { item } = entry;
              const meta = BUCKET_META[entry.bucket];
              const isBusy = Boolean(busyItemIds[item.id]);
              const isConfirmingDelete = confirmDeleteId === item.id;
              const isEditing = editingId === item.id && editDraft !== null;
              const reorderQty = computeRestockAddQty(item);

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
                          <span className="font-mono-num rounded-md border border-slate-300 bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-gray-800">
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

                      <p className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs leading-relaxed text-gray-800">
                        {entry.reasoning}
                      </p>

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-medium text-gray-700">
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
                        className="flex items-center gap-1 rounded-xl border border-slate-500 bg-slate-50 p-1"
                        role="group"
                        aria-label={`Adjust quantity for ${item.name}`}
                      >
                        <button
                          type="button"
                          disabled={isBusy || item.quantity <= 0}
                          onClick={() =>
                            void runItemAction(item.id, () =>
                              onAdjustQuantity(item.id, Math.max(0, item.quantity - 1))
                            )
                          }
                          aria-label={`Decrease quantity of ${item.name}`}
                          className="flex min-h-11 min-w-11 items-center justify-center rounded-lg border border-slate-400 bg-white text-gray-900 shadow-2xs hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          <Minus className="h-4 w-4" aria-hidden="true" />
                        </button>
                        <span className="font-mono-num min-w-[78px] px-1 text-center text-xs font-extrabold text-gray-900">
                          {item.quantity} {item.unit}
                        </span>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() =>
                            void runItemAction(item.id, () =>
                              onAdjustQuantity(item.id, item.quantity + 1)
                            )
                          }
                          aria-label={`Increase quantity of ${item.name}`}
                          className="flex min-h-11 min-w-11 items-center justify-center rounded-lg border border-slate-400 bg-white text-gray-900 shadow-2xs hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          <Plus className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {(entry.bucket === 'urgent_clearance' ||
                          entry.bucket === 'smart_bundle' ||
                          entry.bucket === 'healthy') && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => onOpenPromo(entry)}
                            className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-emerald-700 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-60"
                          >
                            <Megaphone className="h-3.5 w-3.5" aria-hidden="true" />
                            Generate Promo
                          </button>
                        )}

                        {entry.bucket === 'restock_alert' && (
                          <button
                            type="button"
                            disabled={isBusy}
                            aria-label={`Log restock of ${reorderQty} ${item.unit} for ${item.name}`}
                            onClick={() =>
                              void runItemAction(item.id, () =>
                                onAdjustQuantity(item.id, item.quantity + reorderQty)
                              )
                            }
                            className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-blue-700 px-3.5 py-2 text-xs font-bold text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-60"
                          >
                            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                            Restock +{reorderQty}
                          </button>
                        )}

                        <button
                          type="button"
                          disabled={isBusy}
                          aria-expanded={isEditing}
                          aria-label={`Edit details for ${item.name}`}
                          onClick={() =>
                            isEditing ? cancelEditing() : startEditing(item)
                          }
                          className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-xl border border-slate-500 bg-white p-2 text-gray-800 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          <Pencil className="h-4 w-4" aria-hidden="true" />
                        </button>

                        {!isConfirmingDelete ? (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              cancelEditing();
                              setConfirmDeleteId(item.id);
                            }}
                            aria-label={`Delete ${item.name}`}
                            className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-xl border border-slate-500 bg-white p-2 text-gray-800 hover:border-red-600 hover:bg-red-50 hover:text-red-800 disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            <Trash2 className="h-4 w-4" aria-hidden="true" />
                          </button>
                        ) : (
                          <div
                            role="group"
                            aria-label={`Confirm deletion of ${item.name}`}
                            className="flex items-center gap-1.5"
                          >
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                void runItemAction(item.id, async () => {
                                  await onDeleteItem(item.id);
                                  setConfirmDeleteId(null);
                                })
                              }
                              className="inline-flex min-h-11 items-center gap-1 rounded-xl bg-red-700 px-3 py-2 text-xs font-bold text-white hover:bg-red-800 disabled:cursor-not-allowed disabled:opacity-60"
                            >
                              <Check className="h-3.5 w-3.5" aria-hidden="true" />
                              Confirm
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => setConfirmDeleteId(null)}
                              className="inline-flex min-h-11 items-center gap-1 rounded-xl border border-slate-500 bg-white px-3 py-2 text-xs font-bold text-gray-900 hover:bg-slate-100"
                            >
                              <X className="h-3.5 w-3.5" aria-hidden="true" />
                              Cancel
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Inline Quick-Edit Form */}
                  {isEditing && editDraft && (
                    <form
                      onSubmit={(e) => void handleSaveEdit(e, item)}
                      noValidate
                      aria-label={`Edit ${item.name}`}
                      className="mt-4 rounded-2xl border border-slate-400 bg-slate-50 p-4"
                    >
                      {editSubmitError && (
                        <p
                          role="alert"
                          className="mb-3 rounded-xl border border-red-400 bg-red-50 px-3 py-2 text-xs font-semibold text-red-900"
                        >
                          {editSubmitError}
                        </p>
                      )}
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                        <div className="sm:col-span-2">
                          <label
                            htmlFor={`edit-name-${item.id}`}
                            className="block text-xs font-bold text-gray-900"
                          >
                            Item Name
                          </label>
                          <input
                            id={`edit-name-${item.id}`}
                            type="text"
                            maxLength={100}
                            value={editDraft.name}
                            onChange={(e) =>
                              setEditDraft({ ...editDraft, name: e.target.value })
                            }
                            aria-invalid={Boolean(editErrors.name)}
                            className={editInputClass}
                          />
                          {editErrors.name && (
                            <p role="alert" className="mt-1 text-xs font-semibold text-red-800">
                              {editErrors.name}
                            </p>
                          )}
                        </div>

                        <div>
                          <label
                            htmlFor={`edit-price-${item.id}`}
                            className="block text-xs font-bold text-gray-900"
                          >
                            Unit Price ({c})
                          </label>
                          <input
                            id={`edit-price-${item.id}`}
                            type="number"
                            min={0.01}
                            max={1000000}
                            step="any"
                            value={editDraft.unitPrice}
                            onChange={(e) =>
                              setEditDraft({ ...editDraft, unitPrice: e.target.value })
                            }
                            aria-invalid={Boolean(editErrors.unitPrice)}
                            className={`font-mono-num ${editInputClass}`}
                          />
                          {editErrors.unitPrice && (
                            <p role="alert" className="mt-1 text-xs font-semibold text-red-800">
                              {editErrors.unitPrice}
                            </p>
                          )}
                        </div>

                        <div>
                          <label
                            htmlFor={`edit-sales-${item.id}`}
                            className="block text-xs font-bold text-gray-900"
                          >
                            Daily Sales Rate
                          </label>
                          <input
                            id={`edit-sales-${item.id}`}
                            type="number"
                            min={0}
                            max={100000}
                            step="any"
                            value={editDraft.dailySalesRate}
                            onChange={(e) =>
                              setEditDraft({
                                ...editDraft,
                                dailySalesRate: e.target.value,
                              })
                            }
                            aria-invalid={Boolean(editErrors.dailySalesRate)}
                            className={`font-mono-num ${editInputClass}`}
                          />
                          {editErrors.dailySalesRate && (
                            <p role="alert" className="mt-1 text-xs font-semibold text-red-800">
                              {editErrors.dailySalesRate}
                            </p>
                          )}
                        </div>

                        <div>
                          <label
                            htmlFor={`edit-datetype-${item.id}`}
                            className="block text-xs font-bold text-gray-900"
                          >
                            Date Type
                          </label>
                          <select
                            id={`edit-datetype-${item.id}`}
                            value={editDraft.dateType}
                            onChange={(e) =>
                              setEditDraft({
                                ...editDraft,
                                dateType: e.target.value as DateType,
                              })
                            }
                            className={editInputClass}
                          >
                            <option value="expiry">Expiry Date</option>
                            <option value="restock">Next Restock Date</option>
                          </select>
                        </div>

                        <div>
                          <label
                            htmlFor={`edit-date-${item.id}`}
                            className="block text-xs font-bold text-gray-900"
                          >
                            Date (YYYY-MM-DD)
                          </label>
                          <input
                            id={`edit-date-${item.id}`}
                            type="text"
                            maxLength={10}
                            value={editDraft.expiryOrRestockDate}
                            onChange={(e) =>
                              setEditDraft({
                                ...editDraft,
                                expiryOrRestockDate: e.target.value,
                              })
                            }
                            placeholder="YYYY-MM-DD"
                            aria-invalid={Boolean(editErrors.expiryOrRestockDate)}
                            className={`font-mono-num ${editInputClass}`}
                          />
                          {editErrors.expiryOrRestockDate && (
                            <p role="alert" className="mt-1 text-xs font-semibold text-red-800">
                              {editErrors.expiryOrRestockDate}
                            </p>
                          )}
                        </div>

                        <div>
                          <label
                            htmlFor={`edit-threshold-${item.id}`}
                            className="block text-xs font-bold text-gray-900"
                          >
                            Low-Stock Threshold
                          </label>
                          <input
                            id={`edit-threshold-${item.id}`}
                            type="number"
                            min={0}
                            max={100000}
                            step="any"
                            value={editDraft.lowStockThreshold}
                            onChange={(e) =>
                              setEditDraft({
                                ...editDraft,
                                lowStockThreshold: e.target.value,
                              })
                            }
                            aria-invalid={Boolean(editErrors.lowStockThreshold)}
                            className={`font-mono-num ${editInputClass}`}
                          />
                          {editErrors.lowStockThreshold && (
                            <p role="alert" className="mt-1 text-xs font-semibold text-red-800">
                              {editErrors.lowStockThreshold}
                            </p>
                          )}
                        </div>

                        <div>
                          <label
                            htmlFor={`edit-category-${item.id}`}
                            className="block text-xs font-bold text-gray-900"
                          >
                            Category
                          </label>
                          <input
                            id={`edit-category-${item.id}`}
                            type="text"
                            maxLength={50}
                            value={editDraft.category}
                            onChange={(e) =>
                              setEditDraft({ ...editDraft, category: e.target.value })
                            }
                            className={editInputClass}
                          />
                        </div>
                      </div>

                      <div className="mt-3 flex flex-wrap justify-end gap-2">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={cancelEditing}
                          className="min-h-11 rounded-xl border border-slate-500 bg-white px-4 py-2 text-xs font-bold text-gray-900 hover:bg-slate-100"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          disabled={isBusy}
                          className="min-h-11 rounded-xl bg-emerald-700 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-60"
                        >
                          {isBusy ? 'Saving...' : 'Save Item'}
                        </button>
                      </div>
                    </form>
                  )}
                </article>
              );
            })
          )}
        </div>
      </div>
    </section>
  );
};
