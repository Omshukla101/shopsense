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
import { apiClient } from '../api/client';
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
  const [promo, setPromo] = useState<GeneratedPromo | null>(null);
  const [editableMessage, setEditableMessage] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedWhatsApp, setCopiedWhatsApp] = useState(false);
  const [copiedSign, setCopiedSign] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);

  useDialogFocus(Boolean(triage), dialogRef, onClose);

  useEffect(() => {
    if (triage) {
      setDiscountPct(Math.max(10, triage.suggestedDiscountPct || 20));
      setLanguage('en');
      setTone(triage.bucket === 'urgent_clearance' ? 'urgent' : 'neighborly');
    }
  }, [triage]);

  useEffect(() => {
    if (!triage) return;
    let cancelled = false;
    setLoading(true);
    setError(null);

    apiClient
      .generatePromo({
        itemId: triage.item.id,
        language,
        tone,
        discountPct,
      })
      .then((res) => {
        if (!cancelled) {
          setPromo(res);
          setEditableMessage(res.whatsappMessage);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to generate promo.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [triage, language, tone, discountPct]);

  if (!triage) return null;

  const copyTextSafe = async (text: string, onDone: () => void) => {
    try {
      await navigator.clipboard.writeText(text);
      onDone();
    } catch {
      setError('Clipboard permission denied. Select and copy the text manually.');
    }
  };

  const copyWhatsApp = () => {
    void copyTextSafe(editableMessage, () => {
      setCopiedWhatsApp(true);
      setTimeout(() => setCopiedWhatsApp(false), 1800);
    });
  };

  const copySignboard = () => {
    if (!promo) return;
    const signText = `${promo.signboardHeadline}\n${promo.signboardSubtext}\n${promo.signboardFooter}`;
    void copyTextSafe(signText, () => {
      setCopiedSign(true);
      setTimeout(() => setCopiedSign(false), 1800);
    });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="promo-dialog-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-gray-950/65 p-4 backdrop-blur-xs"
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="max-h-[92vh] w-full max-w-4xl overflow-y-auto rounded-3xl border border-slate-200 bg-white shadow-2xl"
      >
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-100 bg-white px-6 py-4 no-print">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-700 text-white">
              <Sparkles className="h-4 w-4" aria-hidden="true" />
            </span>
            <div>
              <h2 id="promo-dialog-title" className="text-base font-extrabold text-gray-900">
                Hyperlocal Promo Generator — {triage.item.name}
              </h2>
              <p className="text-xs text-gray-700">
                Tailored for WhatsApp Broadcasts &amp; In-Store Counter Signboards
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close promo generator"
            className="rounded-xl p-2 text-gray-700 hover:bg-slate-100"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="grid grid-cols-1 gap-6 p-6 lg:grid-cols-12">
          {/* Left: Controls + WhatsApp Broadcast */}
          <div className="space-y-4 lg:col-span-7 no-print">
            {/* Language & Tone */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <span className="block text-xs font-bold text-gray-900">Language</span>
                <div role="group" aria-label="Select promo language" className="mt-1.5 flex flex-wrap gap-1.5">
                  {LANGUAGES.map((l) => (
                    <button
                      key={l.id}
                      type="button"
                      aria-pressed={language === l.id}
                      onClick={() => setLanguage(l.id)}
                      className={`rounded-lg px-2.5 py-1.5 text-xs font-bold ${
                        language === l.id
                          ? 'bg-gray-900 text-white'
                          : 'bg-slate-100 text-gray-800 hover:bg-slate-200'
                      }`}
                    >
                      {l.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <span className="block text-xs font-bold text-gray-900">Promotional Tone</span>
                <div role="group" aria-label="Select promo tone" className="mt-1.5 flex flex-wrap gap-1.5">
                  {TONES.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      aria-pressed={tone === t.id}
                      onClick={() => setTone(t.id)}
                      className={`rounded-lg px-2.5 py-1.5 text-xs font-bold ${
                        tone === t.id
                          ? 'bg-emerald-700 text-white'
                          : 'bg-slate-100 text-gray-800 hover:bg-slate-200'
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Discount Slider */}
            <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3.5">
              <div className="flex items-center justify-between">
                <label htmlFor="discount-slider" className="text-xs font-bold text-gray-900">
                  Offer Discount
                </label>
                <span className="font-mono-num rounded-lg bg-emerald-700 px-2.5 py-0.5 text-xs font-bold text-white">
                  {discountPct}% OFF
                  {promo ? ` (${formatCurrency(promo.dealPrice, settings.currencySymbol)})` : ''}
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
                className="mt-2 w-full accent-emerald-700"
              />
            </div>

            {error && (
              <div role="alert" className="rounded-xl bg-red-50 p-3 text-xs font-bold text-red-900">
                {error}
              </div>
            )}

            {/* WhatsApp Message */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label htmlFor="whatsapp-copy" className="text-xs font-bold text-gray-900">
                  WhatsApp Broadcast Message
                </label>
                {promo && (
                  <span className="text-[11px] font-semibold text-gray-700">
                    Source: {promo.aiSource === 'gemini' ? 'Gemini AI' : 'ShopSense Engine'}
                  </span>
                )}
              </div>
              <textarea
                id="whatsapp-copy"
                rows={7}
                value={loading ? 'Generating tailored local copy...' : editableMessage}
                onChange={(e) => setEditableMessage(e.target.value)}
                className="w-full rounded-2xl border border-slate-300 bg-emerald-50/40 p-3.5 text-xs leading-relaxed text-gray-900"
              />
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={copyWhatsApp}
                  disabled={!editableMessage}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-gray-900 px-4 py-2 text-xs font-bold text-white hover:bg-gray-800"
                >
                  {copiedWhatsApp ? (
                    <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  {copiedWhatsApp ? 'Copied!' : 'Copy WhatsApp Message'}
                </button>
                <a
                  href={`https://wa.me/?text=${encodeURIComponent(editableMessage)}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-700 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-800"
                >
                  <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
                  Open in WhatsApp
                  <ExternalLink className="h-3 w-3" aria-hidden="true" />
                </a>
              </div>
            </div>
          </div>

          {/* Right: Printable In-Store Counter Signboard */}
          <div className="space-y-3 lg:col-span-5">
            <div className="flex items-center justify-between no-print">
              <span className="text-xs font-bold uppercase tracking-wide text-gray-800">
                In-Store Counter Signboard
              </span>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={copySignboard}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-bold text-gray-800 hover:bg-slate-50"
                >
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  {copiedSign ? 'Copied' : 'Copy Text'}
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1 rounded-lg bg-gray-900 px-2.5 py-1 text-xs font-bold text-white hover:bg-gray-800"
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
              <div className="mt-5 border-t border-amber-300 pt-3 text-xs font-bold text-gray-800">
                {promo?.signboardFooter || settings.pickupWindow}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
