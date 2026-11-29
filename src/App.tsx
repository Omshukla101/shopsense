import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, Settings, Store, X } from 'lucide-react';
import {
  InventoryItemInput,
  ShopSettings,
  TriageItemResult,
  TriageResponse,
} from '../shared/types';
import { apiClient } from './api/client';
import { InventoryInputPanel } from './components/InventoryInputPanel';
import { PromoGeneratorModal } from './components/PromoGeneratorModal';
import { ShopSettingsModal } from './components/ShopSettingsModal';
import { TriageDashboard } from './components/TriageDashboard';

const INITIAL_SETTINGS: ShopSettings = {
  shopName: 'FreshBasket Neighborhood Store',
  neighborhood: 'MG Road & 4th Cross',
  currencySymbol: '₹',
  pickupWindow: 'Today before 9:00 PM',
};

export function App() {
  const [settings, setSettings] = useState<ShopSettings>(INITIAL_SETTINGS);
  const [triageData, setTriageData] = useState<TriageResponse | null>(null);
  const [geminiConfigured, setGeminiConfigured] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshingAi, setRefreshingAi] = useState(false);
  const [exportingCsv, setExportingCsv] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [promoTarget, setPromoTarget] = useState<TriageItemResult | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [statusAnnouncement, setStatusAnnouncement] = useState<string | null>(null);
  const loadSeqRef = useRef(0);

  const announce = useCallback((message: string) => {
    setStatusAnnouncement(message);
  }, []);

  useEffect(() => {
    if (!statusAnnouncement) return;
    const timer = setTimeout(() => setStatusAnnouncement(null), 3500);
    return () => clearTimeout(timer);
  }, [statusAnnouncement]);

  const loadAll = useCallback(async (useAi = false): Promise<TriageResponse | null> => {
    const seq = ++loadSeqRef.current;
    setLoadError(null);
    if (useAi) setRefreshingAi(true);

    try {
      const [health, storeSettings, triage] = await Promise.all([
        apiClient.getHealth(),
        apiClient.getSettings(),
        apiClient.getTriage(useAi),
      ]);
      if (seq !== loadSeqRef.current) return null;
      setGeminiConfigured(health.geminiConfigured);
      setSettings(storeSettings);
      setTriageData(triage);
      return triage;
    } catch (err) {
      if (seq === loadSeqRef.current) {
        setLoadError(
          err instanceof Error ? err.message : 'Unable to reach ShopSense server.'
        );
      }
      return null;
    } finally {
      if (seq === loadSeqRef.current) {
        setLoading(false);
        setRefreshingAi(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadAll(false);
  }, [loadAll]);

  const handleRefreshAiTriage = useCallback(async () => {
    const triage = await loadAll(true);
    if (!triage) return;
    announce(
      triage.aiSource === 'gemini'
        ? 'Stock triage enriched with Gemini AI.'
        : 'Gemini unavailable or rate-limited; showing deterministic triage.'
    );
  }, [loadAll, announce]);

  const handleCreateItem = async (input: InventoryItemInput) => {
    const created = await apiClient.createItem(input);
    await loadAll(false);
    announce(`Added "${created.name}" to inventory triage.`);
  };

  const handleBulkImport = async (rawText: string) => {
    const result = await apiClient.bulkPaste(rawText);
    await loadAll(false);
    announce(`Imported ${result.addedCount} item(s) into inventory.`);
    return {
      addedCount: result.addedCount,
      lineErrors: result.lineErrors,
    };
  };

  const handleAdjustQuantity = async (itemId: string, nextQty: number) => {
    setLoadError(null);
    try {
      await apiClient.updateItem(itemId, { quantity: nextQty });
      await loadAll(false);
      announce('Inventory quantity updated.');
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : 'Unable to update inventory quantity.'
      );
    }
  };

  const handleUpdateItem = async (
    itemId: string,
    patch: Partial<InventoryItemInput>
  ) => {
    setLoadError(null);
    const updated = await apiClient.updateItem(itemId, patch);
    await loadAll(false);
    announce(`Updated "${updated.name}".`);
  };

  const handleDeleteItem = async (itemId: string) => {
    setLoadError(null);
    try {
      await apiClient.deleteItem(itemId);
      await loadAll(false);
      announce('Inventory item removed.');
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : 'Unable to remove inventory item.'
      );
    }
  };

  const handleExportCsv = async () => {
    setLoadError(null);
    setExportingCsv(true);
    try {
      const { blob, filename } = await apiClient.exportInventoryCsv();
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = objectUrl;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
      announce(`Exported ${filename}.`);
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : 'Unable to export inventory CSV.'
      );
    } finally {
      setExportingCsv(false);
    }
  };

  const handleSaveSettings = async (updated: ShopSettings) => {
    const saved = await apiClient.updateSettings(updated);
    setSettings(saved);
    await loadAll(false);
    announce('Store profile saved.');
  };

  const handleClosePromo = useCallback(() => setPromoTarget(null), []);
  const handleCloseSettings = useCallback(() => setSettingsOpen(false), []);

  return (
    <div className="min-h-screen bg-slate-50 text-gray-900">
      <a
        href="#main-content"
        className="focus-on-dark sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-xl focus:bg-gray-900 focus:px-4 focus:py-2 focus:text-sm focus:font-bold focus:text-white no-print"
      >
        Skip to main content
      </a>

      <header className="sticky top-0 z-30 border-b border-slate-300 bg-white/95 backdrop-blur-sm no-print">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-emerald-700 text-white">
              <Store className="h-5 w-5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h1 className="text-lg font-extrabold tracking-tight text-gray-900">
                ShopSense
              </h1>
              <p className="truncate text-xs font-medium text-gray-700">
                {settings.shopName} · {settings.neighborhood}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-slate-500 bg-white px-3.5 py-2 text-xs font-bold text-gray-900 hover:bg-slate-100"
          >
            <Settings className="h-4 w-4 text-emerald-700" aria-hidden="true" />
            Store Settings
          </button>
        </div>
      </header>

      <main
        id="main-content"
        tabIndex={-1}
        className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6 no-print"
      >
        <InventoryInputPanel
          settings={settings}
          onCreateItem={handleCreateItem}
          onBulkImport={handleBulkImport}
        />

        {loadError && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-red-400 bg-red-50 p-4 text-sm font-bold text-red-900"
          >
            <span className="flex-1">{loadError}</span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setLoading(true);
                  void loadAll(false);
                }}
                className="min-h-11 rounded-xl border border-red-500 bg-white px-3.5 py-2 text-xs font-bold text-red-900 hover:bg-red-100"
              >
                Retry Connection
              </button>
              <button
                type="button"
                onClick={() => setLoadError(null)}
                aria-label="Dismiss error banner"
                className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-xl border border-red-400 bg-white text-red-900 hover:bg-red-100"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}

        {loading && !triageData ? (
          <div className="rounded-2xl border border-slate-300 bg-white p-10 text-center text-sm font-semibold text-gray-700">
            Loading shop inventory &amp; running stock triage...
          </div>
        ) : triageData ? (
          <TriageDashboard
            items={triageData.items}
            summary={triageData.summary}
            settings={settings}
            aiSource={triageData.aiSource}
            geminiConfigured={geminiConfigured}
            isRefreshingAi={refreshingAi}
            isExportingCsv={exportingCsv}
            onRefreshAiTriage={handleRefreshAiTriage}
            onExportCsv={handleExportCsv}
            onAdjustQuantity={handleAdjustQuantity}
            onUpdateItem={handleUpdateItem}
            onDeleteItem={handleDeleteItem}
            onOpenPromo={(tr) => setPromoTarget(tr)}
          />
        ) : null}
      </main>

      <PromoGeneratorModal
        triage={promoTarget}
        settings={settings}
        onClose={handleClosePromo}
      />

      <ShopSettingsModal
        isOpen={settingsOpen}
        settings={settings}
        onClose={handleCloseSettings}
        onSave={handleSaveSettings}
      />

      <div aria-live="polite" className="sr-only">
        {statusAnnouncement}
      </div>

      {statusAnnouncement && (
        <div className="fixed bottom-5 right-5 z-50 flex items-center gap-2 rounded-2xl bg-gray-900 px-4 py-3 text-xs font-bold text-white shadow-lg no-print">
          <CheckCircle2 className="h-4 w-4 text-emerald-400" aria-hidden="true" />
          {statusAnnouncement}
        </div>
      )}
    </div>
  );
}

export default App;
