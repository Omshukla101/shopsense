import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  MessageCircle,
  Printer,
  Sparkles,
  X,
} from 'lucide-react';
import {
  GeneratedPromo,
  PromoLanguage,
  PromoTone,
  ShopSettings,
  TriageItemResult,
} from '../../shared/types';
import { formatCurrency } from '../../shared/triage';
import { ApiError, apiClient } from '../api/client';
import { useDialogFocus } from '../hooks/useDialogFocus';

interface PromoGeneratorModalProps {
  triage: TriageItemResult | null;
  settings: ShopSettings;
  onClose: () => void;
}

const LANGUAGES: Array<{ id: PromoLanguage; label: string }> = [
  { id: 'en', label: 'English' },
  { id: 'hi', label: 'हिन्दी (Hindi)' },
  { id: 'mr', label: 'मराठी (Marathi)' },
];

const TONES: Array<{ id: PromoTone; label: string }> = [
  { id: 'neighborly', label: 'Friendly Neighborly' },
  { id: 'urgent', label: 'Urgent Clearance' },
  { id: 'vip', label: 'Regulars / VIP' },
];

export const PromoGeneratorModal: React.FC<PromoGeneratorModalProps> = ({
  triage,
  settings,
  onClose,
}) => {
  const [language, setLanguage] = useState<PromoLanguage>('en');
  const [tone, setTone] = useState<PromoTone>('neighborly');
  const [discountPct, setDiscountPct] = useState<number>(20);
  const [debouncedDiscountPct, setDebouncedDiscountPct] = useState<number>(20);
  const [promo, setPromo] = useState<GeneratedPromo | null>(null);
  const [editableMessage, setEditableMessage] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedWhatsApp, setCopiedWhatsApp] = useState(false);
  const [copiedSign, setCopiedSign] = useState(false);
  const [copyAnnouncement, setCopyAnnouncement] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const whatsappTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const signTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useDialogFocus(Boolean(triage), dialogRef, onClose);

  useEffect(() => {
    return () => {
      if (whatsappTimerRef.current) clearTimeout(whatsappTimerRef.current);
      if (signTimerRef.current) clearTimeout(signTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (triage) {
      const initialDiscount = Math.max(10, triage.suggestedDiscountPct || 20);
      setPromo(null);
      setEditableMessage('');
      setError(null);
      setCopiedWhatsApp(false);
      setCopiedSign(false);
      setCopyAnnouncement(null);
      setDiscountPct(initialDiscount);
      setDebouncedDiscountPct(initialDiscount);
      setLanguage('en');
      setTone(triage.bucket === 'urgent_clearance' ? 'urgent' : 'neighborly');
    }
  }, [triage]);

  useEffect(() => {
    if (!triage || discountPct === debouncedDiscountPct) return;
    const timer = setTimeout(() => {
      setDebouncedDiscountPct(discountPct);
    }, 250);
    return () => clearTimeout(timer);
  }, [triage, discountPct, debouncedDiscountPct]);

  const triageItemId = triage?.item.id ?? null;

  useEffect(() => {
    if (!triageItemId) return;
    const controller = new AbortController();
    setLoading(true);
    setError(null);

    apiClient
      .generatePromo(
        {
          itemId: triageItemId,
          language,
          tone,
          discountPct: debouncedDiscountPct,
        },
        { signal: controller.signal }
      )
      .then((res) => {
        if (!controller.signal.aborted) {
          setPromo(res);
          setEditableMessage(res.whatsappMessage);
        }
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        if (err instanceof DOMException && err.name === 'AbortError') return;
        const msg =
          err instanceof ApiError || err instanceof Error
            ? err.message
            : 'Failed to generate promo.';
        setError(msg);
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });

    return () => {
      controller.abort();
    };
  }, [triageItemId, language, tone, debouncedDiscountPct]);

  if (!triage) return null;

  const copyTextSafe = async (
    text: string,
    label: string,
    onDone: () => void
  ) => {
    try {
      await navigator.clipboard.writeText(text);
      onDone();
      setCopyAnnouncement(`${label} copied to clipboard.`);
    } catch {
      setError('Clipboard permission denied. Select and copy the text manually.');
    }
  };

  const copyWhatsApp = () => {
    if (!editableMessage.trim() || loading) return;
    void copyTextSafe(editableMessage, 'WhatsApp message', () => {
      setCopiedWhatsApp(true);
      if (whatsappTimerRef.current) clearTimeout(whatsappTimerRef.current);
      whatsappTimerRef.current = setTimeout(() => setCopiedWhatsApp(false), 1800);
    });
  };

  const copySignboard = () => {
    if (!promo) return;
    const signText = `${promo.signboardHeadline}\n${promo.signboardSubtext}\n${promo.signboardFooter}`;
    void copyTextSafe(signText, 'Counter signboard text', () => {
      setCopiedSign(true);
      if (signTimerRef.current) clearTimeout(signTimerRef.current);
      signTimerRef.current = setTimeout(() => setCopiedSign(false), 1800);
    });
  };

  const hasWhatsAppMessage = Boolean(editableMessage.trim()) && !loading;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="promo-dialog-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="print-modal-root fixed inset-0 z-50 flex items-center justify-center bg-gray-950/65 p-4 backdrop-blur-xs"
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="print-modal-card max-h-[92vh] w-full max-w-4xl overflow-y-auto rounded-3xl border border-slate-400 bg-white shadow-2xl"
      >
        <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-slate-200 bg-white px-6 py-4 no-print">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-700 text-white">
              <Sparkles className="h-4 w-4" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h2
                id="promo-dialog-title"
                className="truncate text-base font-extrabold text-gray-900"
              >
                Hyperlocal Promo Generator — {triage.item.name}
              </h2>
              <p className="text-xs font-medium text-gray-700">
                Tailored for WhatsApp Broadcasts &amp; In-Store Counter Signboards
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close promo generator"
            className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-xl border border-slate-400 text-gray-800 hover:bg-slate-100"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="print-modal-grid grid grid-cols-1 gap-6 p-6 lg:grid-cols-12">
          {/* Left: Controls + WhatsApp Broadcast */}
          <div className="space-y-4 lg:col-span-7 no-print">
            {/* Language & Tone */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <span className="block text-xs font-bold text-gray-900">Language</span>
                <div
                  role="group"
                  aria-label="Select promo language"
                  className="mt-1.5 flex flex-wrap gap-1.5"
                >
                  {LANGUAGES.map((l) => (
                    <button
                      key={l.id}
                      type="button"
                      aria-pressed={language === l.id}
                      onClick={() => setLanguage(l.id)}
                      className={`min-h-11 rounded-lg px-3 py-2 text-xs font-bold ${
                        language === l.id
                          ? 'focus-on-dark bg-gray-900 text-white'
                          : 'border border-slate-500 bg-slate-100 text-gray-900 hover:bg-slate-200'
                      }`}
                    >
                      {l.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <span className="block text-xs font-bold text-gray-900">
                  Promotional Tone
                </span>
                <div
                  role="group"
                  aria-label="Select promo tone"
                  className="mt-1.5 flex flex-wrap gap-1.5"
                >
                  {TONES.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      aria-pressed={tone === t.id}
                      onClick={() => setTone(t.id)}
                      className={`min-h-11 rounded-lg px-3 py-2 text-xs font-bold ${
                        tone === t.id
                          ? 'bg-emerald-700 text-white'
                          : 'border border-slate-500 bg-slate-100 text-gray-900 hover:bg-slate-200'
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Discount Slider */}
            <div className="rounded-2xl border border-slate-400 bg-slate-50 p-3.5">
              <div className="flex items-center justify-between">
                <label
                  htmlFor="discount-slider"
                  className="text-xs font-bold text-gray-900"
                >
                  Offer Discount
                </label>
                <span className="font-mono-num rounded-lg bg-emerald-700 px-2.5 py-0.5 text-xs font-bold text-white">
                  {discountPct}% OFF
                  {promo
                    ? ` (${formatCurrency(promo.dealPrice, settings.currencySymbol)})`
                    : ''}
                </span>
              </div>
              <input
                id="discount-slider"
                type="range"
                min={5}
                max={70}
                step={5}
                value={discountPct}
                onChange={(e) => setDiscountPct(Number(e.target.value))}
                className="mt-2 h-6 w-full cursor-pointer accent-emerald-700"
              />
            </div>

            {error && (
              <div
                role="alert"
                className="rounded-xl border border-red-400 bg-red-50 p-3 text-xs font-bold text-red-900"
              >
                {error}
              </div>
            )}

            {/* WhatsApp Message */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="whatsapp-copy"
                  className="text-xs font-bold text-gray-900"
                >
                  WhatsApp Broadcast Message
                </label>
                <span className="text-[11px] font-semibold text-gray-700">
                  {loading
                    ? 'Generating tailored local copy...'
                    : promo
                      ? `Source: ${promo.aiSource === 'gemini' ? 'Gemini AI' : 'ShopSense Engine'}`
                      : ''}
                </span>
              </div>
              <textarea
                id="whatsapp-copy"
                rows={7}
                value={editableMessage}
                readOnly={loading}
                aria-busy={loading}
                placeholder={
                  loading
                    ? 'Generating tailored local copy...'
                    : 'Your localized WhatsApp promotion will appear here...'
                }
                onChange={(e) => setEditableMessage(e.target.value)}
                className="w-full rounded-2xl border border-slate-500 bg-emerald-50/40 p-3.5 text-xs leading-relaxed text-gray-900 placeholder:text-gray-600"
              />
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={copyWhatsApp}
                  disabled={!hasWhatsAppMessage}
                  className="focus-on-dark inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-gray-900 px-4 py-2 text-xs font-bold text-white hover:bg-gray-800 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {copiedWhatsApp ? (
                    <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  {copiedWhatsApp ? 'Copied!' : 'Copy WhatsApp Message'}
                </button>
                {hasWhatsAppMessage ? (
                  <a
                    href={`https://wa.me/?text=${encodeURIComponent(editableMessage)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-emerald-700 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-800"
                  >
                    <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
                    Open in WhatsApp
                    <ExternalLink className="h-3 w-3" aria-hidden="true" />
                  </a>
                ) : (
                  <button
                    type="button"
                    disabled
                    className="inline-flex min-h-11 cursor-not-allowed items-center gap-1.5 rounded-xl bg-emerald-700 px-4 py-2 text-xs font-bold text-white opacity-50"
                  >
                    <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
                    Open in WhatsApp
                    <ExternalLink className="h-3 w-3" aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Right: Printable In-Store Counter Signboard */}
          <div className="space-y-3 lg:col-span-5">
            <div className="flex flex-wrap items-center justify-between gap-2 no-print">
              <span className="text-xs font-bold uppercase tracking-wide text-gray-800">
                In-Store Counter Signboard
              </span>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={copySignboard}
                  disabled={!promo}
                  className="inline-flex min-h-11 items-center gap-1 rounded-lg border border-slate-500 bg-white px-3 py-2 text-xs font-bold text-gray-900 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  {copiedSign ? 'Copied' : 'Copy Text'}
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  disabled={!promo}
                  className="focus-on-dark inline-flex min-h-11 items-center gap-1 rounded-lg bg-gray-900 px-3 py-2 text-xs font-bold text-white hover:bg-gray-800 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                  Print Sign
                </button>
              </div>
            </div>

            <div className="print-signboard overflow-hidden rounded-3xl border-2 border-gray-900 bg-amber-50 p-6 text-gray-900 shadow-sm">
              <p className="text-xs font-extrabold uppercase tracking-widest text-emerald-900">
                {settings.shopName} · {settings.neighborhood}
              </p>
              <div className="mt-4 rounded-2xl bg-red-700 px-4 py-2 text-center text-white">
                <p className="font-mono-num text-2xl font-extrabold">
                  {promo ? `${promo.discountPct}% OFF TODAY` : '...'}
                </p>
              </div>
              <h3 className="mt-4 text-xl font-extrabold leading-snug text-gray-900">
                {promo?.signboardHeadline || triage.item.name}
              </h3>
              <p className="mt-2 text-sm font-bold text-gray-800">
                {promo?.signboardSubtext || ''}
              </p>
              <div className="mt-5 border-t border-amber-400 pt-3 text-xs font-bold text-gray-800">
                {promo?.signboardFooter || settings.pickupWindow}
              </div>
            </div>
          </div>
        </div>

        <span aria-live="polite" className="sr-only">
          {copyAnnouncement}
        </span>
      </div>
    </div>
  );
};
