import React, { useRef, useState } from 'react';
import {
  AlertCircle,
  ClipboardPaste,
  PlusCircle,
  ShieldCheck,
} from 'lucide-react';
import {
  DateType,
  InventoryItemInput,
  ShopSettings,
  ValidationErrorDetail,
} from '../../shared/types';
import {
  parseStructuredTextPaste,
  validateInventoryItemInput,
} from '../../shared/validation';
import { ApiError } from '../api/client';

interface InventoryInputPanelProps {
  settings: ShopSettings;
  onCreateItem: (input: InventoryItemInput) => Promise<void>;
  onBulkImport: (rawText: string) => Promise<{
    addedCount: number;
    lineErrors: Array<{ line: number; raw: string; error: string }>;
  }>;
}

function getLocalIsoDate(offsetDays = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export const InventoryInputPanel: React.FC<InventoryInputPanelProps> = ({
  settings,
  onCreateItem,
  onBulkImport,
}) => {
  const [mode, setMode] = useState<'form' | 'paste'>('form');
  const formTabRef = useRef<HTMLButtonElement>(null);
  const pasteTabRef = useRef<HTMLButtonElement>(null);

  // Single item form state
  const [name, setName] = useState('');
  const [quantity, setQuantity] = useState('12');
  const [unitPrice, setUnitPrice] = useState('85');
  const [dateType, setDateType] = useState<DateType>('expiry');
  const [expiryOrRestockDate, setExpiryOrRestockDate] = useState(() =>
    getLocalIsoDate(2)
  );
  const [dailySalesRate, setDailySalesRate] = useState('3');
  const [lowStockThreshold, setLowStockThreshold] = useState('5');
  const [daysUnsold, setDaysUnsold] = useState('0');
  const [category, setCategory] = useState('Dairy & Fresh');
  const [unit, setUnit] = useState('packs');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Structured paste state
  const [pasteText, setPasteText] = useState('');
  const [pasteErrors, setPasteErrors] = useState<
    Array<{ line: number; raw: string; error: string }>
  >([]);
  const [pasteNotice, setPasteNotice] = useState<string | null>(null);

  const activateTab = (nextMode: 'form' | 'paste', moveFocus = false) => {
    setMode(nextMode);
    if (moveFocus) {
      requestAnimationFrame(() => {
        if (nextMode === 'form') {
          formTabRef.current?.focus();
        } else {
          pasteTabRef.current?.focus();
        }
      });
    }
  };

  const handleTabKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      activateTab(mode === 'form' ? 'paste' : 'form', true);
    } else if (e.key === 'Home') {
      e.preventDefault();
      activateTab('form', true);
    } else if (e.key === 'End') {
      e.preventDefault();
      activateTab('paste', true);
    }
  };

  const mapErrors = (errors: ValidationErrorDetail[]) => {
    const next: Record<string, string> = {};
    for (const err of errors) {
      next[err.field] = err.message;
    }
    setFieldErrors(next);
  };

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFieldErrors({});
    setSubmitError(null);

    const payload = {
      name,
      quantity,
      unitPrice,
      dateType,
      expiryOrRestockDate,
      dailySalesRate,
      lowStockThreshold,
      daysUnsold,
      category,
      unit,
    };

    const check = validateInventoryItemInput(payload);
    if (!check.ok) {
      mapErrors(check.errors);
      return;
    }

    setIsSubmitting(true);
    try {
      await onCreateItem(check.value);
      setName('');
      setDaysUnsold('0');
    } catch (err) {
      if (err instanceof ApiError && err.errors) {
        mapErrors(err.errors);
      } else {
        setSubmitError(
          err instanceof Error ? err.message : 'Unable to save inventory item.'
        );
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handlePasteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasteErrors([]);
    setPasteNotice(null);

    if (!pasteText.trim()) {
      setPasteErrors([
        {
          line: 1,
          raw: '',
          error:
            'Paste at least one line: Item Name, Quantity, Unit Price, YYYY-MM-DD',
        },
      ]);
      return;
    }

    const preview = parseStructuredTextPaste(pasteText);
    if (preview.items.length === 0) {
      setPasteErrors(
        preview.errors.length > 0
          ? preview.errors
          : [
              {
                line: 1,
                raw: '',
                error:
                  'No data rows found. Paste at least one item row (Item Name, Quantity, Unit Price, YYYY-MM-DD).',
              },
            ]
      );
      return;
    }

    setIsSubmitting(true);
    try {
      const result = await onBulkImport(pasteText);
      setPasteErrors(result.lineErrors);

      if (result.lineErrors.length === 0) {
        setPasteText('');
        setPasteNotice(`Imported ${result.addedCount} validated item(s).`);
      } else {
        const failedLines = result.lineErrors
          .map((item) => item.raw)
          .filter(Boolean)
          .join('\n');
        if (result.addedCount > 0 && failedLines) {
          setPasteText(failedLines);
        }
        setPasteNotice(
          `Imported ${result.addedCount} valid row(s). ${result.lineErrors.length} failed row(s) remain below — fix and re-submit without duplicating imported rows.`
        );
      }
    } catch (err) {
      if (err instanceof ApiError && err.lineErrors) {
        setPasteErrors(err.lineErrors);
      } else {
        setPasteErrors([
          {
            line: 0,
            raw: '',
            error: err instanceof Error ? err.message : 'Bulk import failed.',
          },
        ]);
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const loadSampleFormat = () => {
    const tomorrow = getLocalIsoDate(1);
    const nextMonth = getLocalIsoDate(45);
    setPasteText(
      `Fresh Coriander Bunches, 20, 25, ${tomorrow}, 6, Produce\nWhole Grain Crackers, 15, 140, ${nextMonth}, 0.2, Snacks`
    );
    setPasteErrors([]);
    setPasteNotice(null);
  };

  const inputBorderClass =
    'mt-1 w-full rounded-xl border border-slate-500 bg-white px-3 py-2 text-sm text-gray-900 placeholder:text-gray-600';

  return (
    <section
      aria-labelledby="inventory-input-heading"
      className="rounded-2xl border border-slate-300 bg-white p-5 shadow-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
        <div>
          <h2
            id="inventory-input-heading"
            className="text-base font-extrabold text-gray-900"
          >
            Daily Inventory Entry
          </h2>
          <p className="mt-0.5 flex items-center gap-1.5 text-xs font-medium text-gray-700">
            <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-700" aria-hidden="true" />
            Client &amp; server validated against negative values, invalid dates, and unsafe input
          </p>
        </div>

        <div
          role="tablist"
          aria-label="Inventory entry mode"
          onKeyDown={handleTabKeyDown}
          className="flex flex-wrap gap-1.5 rounded-xl border border-slate-300 bg-slate-100 p-1"
        >
          <button
            ref={formTabRef}
            id="tab-single-form"
            type="button"
            role="tab"
            tabIndex={mode === 'form' ? 0 : -1}
            aria-selected={mode === 'form'}
            aria-controls="panel-single-form"
            onClick={() => activateTab('form')}
            className={`inline-flex min-h-11 items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition-colors ${
              mode === 'form'
                ? 'bg-white text-gray-900 shadow-xs'
                : 'text-gray-800 hover:bg-slate-200/70 hover:text-gray-900'
            }`}
          >
            <PlusCircle className="h-3.5 w-3.5" aria-hidden="true" />
            Single Item Form
          </button>
          <button
            ref={pasteTabRef}
            id="tab-structured-paste"
            type="button"
            role="tab"
            tabIndex={mode === 'paste' ? 0 : -1}
            aria-selected={mode === 'paste'}
            aria-controls="panel-structured-paste"
            onClick={() => activateTab('paste')}
            className={`inline-flex min-h-11 items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition-colors ${
              mode === 'paste'
                ? 'bg-white text-gray-900 shadow-xs'
                : 'text-gray-800 hover:bg-slate-200/70 hover:text-gray-900'
            }`}
          >
            <ClipboardPaste className="h-3.5 w-3.5" aria-hidden="true" />
            Structured Text Paste
          </button>
        </div>
      </div>

      <form
        id="panel-single-form"
        role="tabpanel"
        aria-labelledby="tab-single-form"
        hidden={mode !== 'form'}
        onSubmit={handleFormSubmit}
        noValidate
        className="mt-4 space-y-4"
      >
        {submitError && (
          <div
            role="alert"
            className="flex items-center gap-2 rounded-xl border border-red-400 bg-red-50 px-3 py-2 text-xs font-semibold text-red-900"
          >
            <AlertCircle className="h-4 w-4 shrink-0 text-red-700" aria-hidden="true" />
            {submitError}
          </div>
        )}

        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
          {/* Item Name */}
          <div className="sm:col-span-2">
            <label
              htmlFor="item-name"
              className="block text-xs font-bold text-gray-900"
            >
              Item Name <span className="text-red-700">*</span>
            </label>
            <input
              id="item-name"
              name="name"
              type="text"
              required
              maxLength={100}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Fresh Paneer (200g)"
              aria-invalid={Boolean(fieldErrors.name)}
              aria-describedby={fieldErrors.name ? 'item-name-error' : undefined}
              className={inputBorderClass}
            />
            {fieldErrors.name && (
              <p id="item-name-error" role="alert" className="mt-1 text-xs font-semibold text-red-800">
                {fieldErrors.name}
              </p>
            )}
          </div>

          {/* Quantity */}
          <div>
            <label
              htmlFor="item-qty"
              className="block text-xs font-bold text-gray-900"
            >
              Quantity <span className="text-red-700">*</span>
            </label>
            <input
              id="item-qty"
              name="quantity"
              type="number"
              min={0}
              max={1000000}
              step="any"
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
              aria-invalid={Boolean(fieldErrors.quantity)}
              aria-describedby={fieldErrors.quantity ? 'item-qty-error' : undefined}
              className={`font-mono-num ${inputBorderClass}`}
            />
            {fieldErrors.quantity && (
              <p id="item-qty-error" role="alert" className="mt-1 text-xs font-semibold text-red-800">
                {fieldErrors.quantity}
              </p>
            )}
          </div>

          {/* Unit Price */}
          <div>
            <label
              htmlFor="item-price"
              className="block text-xs font-bold text-gray-900"
            >
              Unit Price ({settings.currencySymbol}) <span className="text-red-700">*</span>
            </label>
            <input
              id="item-price"
              name="unitPrice"
              type="number"
              min={0.01}
              max={1000000}
              step="any"
              value={unitPrice}
              onChange={(e) => setUnitPrice(e.target.value)}
              aria-invalid={Boolean(fieldErrors.unitPrice)}
              aria-describedby={fieldErrors.unitPrice ? 'item-price-error' : undefined}
              className={`font-mono-num ${inputBorderClass}`}
            />
            {fieldErrors.unitPrice && (
              <p id="item-price-error" role="alert" className="mt-1 text-xs font-semibold text-red-800">
                {fieldErrors.unitPrice}
              </p>
            )}
          </div>

          {/* Date Type */}
          <div>
            <label
              htmlFor="item-date-type"
              className="block text-xs font-bold text-gray-900"
            >
              Date Type
            </label>
            <select
              id="item-date-type"
              value={dateType}
              onChange={(e) => setDateType(e.target.value as DateType)}
              className={inputBorderClass}
            >
              <option value="expiry">Expiry Date</option>
              <option value="restock">Next Restock Date</option>
            </select>
          </div>

          {/* Expiry or Restock Date */}
          <div>
            <label
              htmlFor="item-date"
              className="block text-xs font-bold text-gray-900"
            >
              {dateType === 'expiry' ? 'Expiry Date' : 'Restock Date'} (YYYY-MM-DD)
            </label>
            <input
              id="item-date"
              name="expiryOrRestockDate"
              type="text"
              maxLength={10}
              value={expiryOrRestockDate}
              onChange={(e) => setExpiryOrRestockDate(e.target.value)}
              placeholder="YYYY-MM-DD"
              aria-invalid={Boolean(fieldErrors.expiryOrRestockDate)}
              aria-describedby={
                fieldErrors.expiryOrRestockDate ? 'item-date-error' : undefined
              }
              className={`font-mono-num ${inputBorderClass}`}
            />
            {fieldErrors.expiryOrRestockDate && (
              <p id="item-date-error" role="alert" className="mt-1 text-xs font-semibold text-red-800">
                {fieldErrors.expiryOrRestockDate}
              </p>
            )}
          </div>

          {/* Daily Sales Rate */}
          <div>
            <label
              htmlFor="item-sales"
              className="block text-xs font-bold text-gray-900"
            >
              Avg. Daily Sales
            </label>
            <input
              id="item-sales"
              type="number"
              min={0}
              max={100000}
              step="any"
              value={dailySalesRate}
              onChange={(e) => setDailySalesRate(e.target.value)}
              aria-invalid={Boolean(fieldErrors.dailySalesRate)}
              aria-describedby={
                fieldErrors.dailySalesRate ? 'item-sales-error' : undefined
              }
              className={`font-mono-num ${inputBorderClass}`}
            />
            {fieldErrors.dailySalesRate && (
              <p id="item-sales-error" role="alert" className="mt-1 text-xs font-semibold text-red-800">
                {fieldErrors.dailySalesRate}
              </p>
            )}
          </div>

          {/* Low Stock Threshold */}
          <div>
            <label
              htmlFor="item-threshold"
              className="block text-xs font-bold text-gray-900"
            >
              Low-Stock Threshold
            </label>
            <input
              id="item-threshold"
              type="number"
              min={0}
              max={100000}
              step="any"
              value={lowStockThreshold}
              onChange={(e) => setLowStockThreshold(e.target.value)}
              aria-invalid={Boolean(fieldErrors.lowStockThreshold)}
              aria-describedby={
                fieldErrors.lowStockThreshold ? 'item-threshold-error' : undefined
              }
              className={`font-mono-num ${inputBorderClass}`}
            />
            {fieldErrors.lowStockThreshold && (
              <p id="item-threshold-error" role="alert" className="mt-1 text-xs font-semibold text-red-800">
                {fieldErrors.lowStockThreshold}
              </p>
            )}
          </div>

          {/* Category */}
          <div>
            <label
              htmlFor="item-category"
              className="block text-xs font-bold text-gray-900"
            >
              Category
            </label>
            <input
              id="item-category"
              type="text"
              maxLength={50}
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              placeholder="Dairy & Fresh"
              className={inputBorderClass}
            />
          </div>

          {/* Unit */}
          <div>
            <label
              htmlFor="item-unit"
              className="block text-xs font-bold text-gray-900"
            >
              Unit Label
            </label>
            <input
              id="item-unit"
              type="text"
              maxLength={20}
              value={unit}
              onChange={(e) => setUnit(e.target.value)}
              placeholder="packs / pcs / kg"
              className={inputBorderClass}
            />
          </div>

          {/* Days Unsold */}
          <div>
            <label
              htmlFor="item-unsold"
              className="block text-xs font-bold text-gray-900"
            >
              Days Since Last Sale
            </label>
            <input
              id="item-unsold"
              type="number"
              min={0}
              max={3650}
              value={daysUnsold}
              onChange={(e) => setDaysUnsold(e.target.value)}
              aria-invalid={Boolean(fieldErrors.daysUnsold)}
              aria-describedby={
                fieldErrors.daysUnsold ? 'item-unsold-error' : undefined
              }
              className={`font-mono-num ${inputBorderClass}`}
            />
            {fieldErrors.daysUnsold && (
              <p id="item-unsold-error" role="alert" className="mt-1 text-xs font-semibold text-red-800">
                {fieldErrors.daysUnsold}
              </p>
            )}
          </div>

          <div className="flex items-end">
            <button
              type="submit"
              disabled={isSubmitting}
              className="min-h-11 w-full rounded-xl bg-emerald-700 px-4 py-2.5 text-sm font-bold text-white shadow-xs transition-colors hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isSubmitting ? 'Saving...' : 'Add & Run Triage'}
            </button>
          </div>
        </div>
      </form>

      <form
        id="panel-structured-paste"
        role="tabpanel"
        aria-labelledby="tab-structured-paste"
        hidden={mode !== 'paste'}
        onSubmit={handlePasteSubmit}
        noValidate
        className="mt-4 space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label
            htmlFor="structured-paste"
            className="text-xs font-bold text-gray-900"
          >
            Paste rows (`Item Name, Quantity, Unit Price, Expiry Date YYYY-MM-DD [, Daily Sales] [, Category]`)
          </label>
          <button
            type="button"
            onClick={loadSampleFormat}
            className="min-h-11 rounded-lg border border-slate-500 bg-slate-50 px-3 py-2 text-xs font-bold text-gray-900 hover:bg-slate-100"
          >
            Insert Format Example
          </button>
        </div>

        <textarea
          id="structured-paste"
          rows={4}
          value={pasteText}
          onChange={(e) => setPasteText(e.target.value)}
          placeholder="Fresh Sourdough Loaf, 10, 80, 2026-12-01, 3, Bakery"
          aria-invalid={pasteErrors.length > 0}
          aria-describedby={
            pasteErrors.length > 0 ? 'structured-paste-errors' : 'structured-paste-help'
          }
          className="font-mono-num w-full rounded-xl border border-slate-500 bg-slate-50 p-3 text-xs text-gray-900 placeholder:text-gray-600 focus:bg-white"
        />

        <p id="structured-paste-help" className="text-xs font-medium text-gray-700">
          Supports comma, pipe, tab, or semicolon separated rows (or exported ShopSense CSV rows).
        </p>

        {pasteNotice && (
          <p
            role="status"
            className="rounded-xl border border-emerald-400 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-900"
          >
            {pasteNotice}
          </p>
        )}

        {pasteErrors.length > 0 && (
          <div
            id="structured-paste-errors"
            role="alert"
            className="space-y-1 rounded-xl border border-red-400 bg-red-50 p-3 text-xs text-red-900"
          >
            <p className="font-bold">Validation errors detected:</p>
            {pasteErrors.map((err, i) => (
              <p key={i}>
                {err.line > 0 ? `Line ${err.line}: ` : ''}
                {err.error}
              </p>
            ))}
          </div>
        )}

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={isSubmitting}
            className="min-h-11 rounded-xl bg-emerald-700 px-5 py-2.5 text-xs font-bold text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isSubmitting ? 'Importing...' : 'Validate & Import Rows'}
          </button>
        </div>
      </form>
    </section>
  );
};
