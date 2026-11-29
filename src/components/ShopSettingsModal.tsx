import React, { useEffect, useRef, useState } from 'react';
import { Save, Store, X } from 'lucide-react';
import { ShopSettings } from '../../shared/types';
import { sanitizeText } from '../../shared/validation';
import { ApiError } from '../api/client';
import { useDialogFocus } from '../hooks/useDialogFocus';

interface ShopSettingsModalProps {
  isOpen: boolean;
  settings: ShopSettings;
  onClose: () => void;
  onSave: (updated: ShopSettings) => Promise<void>;
}

const ALLOWED_CURRENCIES = new Set(['₹', '$', '€', '£']);

export const ShopSettingsModal: React.FC<ShopSettingsModalProps> = ({
  isOpen,
  settings,
  onClose,
  onSave,
}) => {
  const [form, setForm] = useState<ShopSettings>(settings);
  const [saving, setSaving] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);

  useDialogFocus(isOpen, dialogRef, onClose);

  useEffect(() => {
    if (isOpen) {
      setForm(settings);
      setFieldErrors({});
      setError(null);
    }
  }, [isOpen, settings]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFieldErrors({});
    setError(null);

    const shopName = sanitizeText(form.shopName, 80);
    const neighborhood = sanitizeText(form.neighborhood, 80);
    const pickupWindow = sanitizeText(form.pickupWindow, 60);
    const currencySymbol = ALLOWED_CURRENCIES.has(form.currencySymbol)
      ? form.currencySymbol
      : '₹';

    const nextFieldErrors: Record<string, string> = {};
    if (shopName.length < 2) {
      nextFieldErrors.shopName = 'Shop name must be at least 2 safe characters.';
    }
    if (neighborhood.length < 2) {
      nextFieldErrors.neighborhood =
        'Neighborhood / street must be at least 2 safe characters.';
    }
    if (pickupWindow.length < 2) {
      nextFieldErrors.pickupWindow =
        'Pickup window must be at least 2 safe characters.';
    }
    if (!ALLOWED_CURRENCIES.has(form.currencySymbol)) {
      nextFieldErrors.currencySymbol = 'Select a supported currency symbol.';
    }

    if (Object.keys(nextFieldErrors).length > 0) {
      setFieldErrors(nextFieldErrors);
      return;
    }

    setSaving(true);
    try {
      await onSave({
        shopName,
        neighborhood,
        currencySymbol,
        pickupWindow,
      });
      onClose();
    } catch (err) {
      if (err instanceof ApiError && err.errors?.length) {
        setError(err.errors.map((detail) => detail.message).join(' '));
      } else {
        setError(err instanceof Error ? err.message : 'Unable to save settings.');
      }
    } finally {
      setSaving(false);
    }
  };

  const inputClass =
    'mt-1 w-full rounded-xl border border-slate-500 bg-white px-3 py-2 text-sm text-gray-900 placeholder:text-gray-600';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-dialog-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="no-print fixed inset-0 z-50 flex items-center justify-center bg-gray-950/60 p-4 backdrop-blur-xs"
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="w-full max-w-md rounded-3xl border border-slate-400 bg-white shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div className="flex items-center gap-2">
            <Store className="h-5 w-5 text-emerald-700" aria-hidden="true" />
            <h2
              id="settings-dialog-title"
              className="text-base font-extrabold text-gray-900"
            >
              Store Details
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close store settings"
            className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-xl border border-slate-400 text-gray-800 hover:bg-slate-100"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} noValidate className="space-y-4 p-6">
          {error && (
            <p
              role="alert"
              className="rounded-xl border border-red-400 bg-red-50 px-3 py-2 text-xs font-bold text-red-900"
            >
              {error}
            </p>
          )}
          <div>
            <label htmlFor="shop-name" className="block text-xs font-bold text-gray-900">
              Shop Name <span className="text-red-700">*</span>
            </label>
            <input
              id="shop-name"
              type="text"
              required
              maxLength={80}
              value={form.shopName}
              onChange={(e) => setForm({ ...form, shopName: e.target.value })}
              placeholder="e.g. FreshBasket Neighborhood Store"
              aria-invalid={Boolean(fieldErrors.shopName)}
              aria-describedby={fieldErrors.shopName ? 'shop-name-error' : undefined}
              className={inputClass}
            />
            {fieldErrors.shopName && (
              <p id="shop-name-error" role="alert" className="mt-1 text-xs font-semibold text-red-800">
                {fieldErrors.shopName}
              </p>
            )}
          </div>
          <div>
            <label
              htmlFor="shop-neighborhood"
              className="block text-xs font-bold text-gray-900"
            >
              Neighborhood / Street <span className="text-red-700">*</span>
            </label>
            <input
              id="shop-neighborhood"
              type="text"
              required
              maxLength={80}
              value={form.neighborhood}
              onChange={(e) => setForm({ ...form, neighborhood: e.target.value })}
              placeholder="e.g. MG Road & 4th Cross"
              aria-invalid={Boolean(fieldErrors.neighborhood)}
              aria-describedby={
                fieldErrors.neighborhood ? 'shop-neighborhood-error' : undefined
              }
              className={inputClass}
            />
            {fieldErrors.neighborhood && (
              <p
                id="shop-neighborhood-error"
                role="alert"
                className="mt-1 text-xs font-semibold text-red-800"
              >
                {fieldErrors.neighborhood}
              </p>
            )}
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor="shop-currency"
                className="block text-xs font-bold text-gray-900"
              >
                Currency
              </label>
              <select
                id="shop-currency"
                value={form.currencySymbol}
                onChange={(e) =>
                  setForm({ ...form, currencySymbol: e.target.value })
                }
                aria-invalid={Boolean(fieldErrors.currencySymbol)}
                aria-describedby={
                  fieldErrors.currencySymbol ? 'shop-currency-error' : undefined
                }
                className={inputClass}
              >
                <option value="₹">INR (₹)</option>
                <option value="$">USD ($)</option>
                <option value="€">EUR (€)</option>
                <option value="£">GBP (£)</option>
              </select>
              {fieldErrors.currencySymbol && (
                <p
                  id="shop-currency-error"
                  role="alert"
                  className="mt-1 text-xs font-semibold text-red-800"
                >
                  {fieldErrors.currencySymbol}
                </p>
              )}
            </div>
            <div>
              <label
                htmlFor="shop-pickup"
                className="block text-xs font-bold text-gray-900"
              >
                Pickup Window <span className="text-red-700">*</span>
              </label>
              <input
                id="shop-pickup"
                type="text"
                required
                maxLength={60}
                value={form.pickupWindow}
                onChange={(e) =>
                  setForm({ ...form, pickupWindow: e.target.value })
                }
                placeholder="e.g. Today before 9:00 PM"
                aria-invalid={Boolean(fieldErrors.pickupWindow)}
                aria-describedby={
                  fieldErrors.pickupWindow ? 'shop-pickup-error' : undefined
                }
                className={inputClass}
              />
              {fieldErrors.pickupWindow && (
                <p
                  id="shop-pickup-error"
                  role="alert"
                  className="mt-1 text-xs font-semibold text-red-800"
                >
                  {fieldErrors.pickupWindow}
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="min-h-11 rounded-xl border border-slate-500 bg-white px-4 py-2 text-xs font-bold text-gray-900 hover:bg-slate-100"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-emerald-700 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <Save className="h-3.5 w-3.5" aria-hidden="true" />
              {saving ? 'Saving...' : 'Save Store Profile'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
