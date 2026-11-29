import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Settings, Store } from 'lucide-react';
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
  const [loadError, setLoadError] = useState<string | null>(null);
  const [promoTarget, setPromoTarget] = useState<TriageItemResult | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [statusAnnouncement, setStatusAnnouncement] = useState<string | null>(null);

  const announce = (message: string) => {
    setStatusAnnouncement(message);
  };

  useEffect(() => {
    if (!statusAnnouncement) return;
    const timer = setTimeout(() => setStatusAnnouncement(null), 3500);
    return () => clearTimeout(timer);
  }, [statusAnnouncement]);

  const loadAll = useCallback(async (useAi = false) => {
    setLoadError(null);
    try {
      const [health, storeSettings, triage] = await Promise.all([
        apiClient.getHealth(),
        apiClient.getSettings(),
        apiClient.getTriage(useAi),
      ]);
      setGeminiConfigured(health.geminiConfigured);
      setSettings(storeSettings);
      setTriageData(triage);
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : 'Unable to reach ShopSense server.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll(false);
  }, [loadAll]);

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

  const handleSaveSettings = async (updated: ShopSettings) => {
    const saved = await apiClient.updateSettings(updated);
    setSettings(saved);
    await loadAll(false);
    announce('Store profile saved.');
  };

  return (
    <div className="min-h-screen bg-slate-50 text-gray-900">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-xl focus:bg-gray-900 focus:px-4 focus:py-2 focus:text-sm focus:font-bold focus:text-white"
      >
        Skip to main content
      </a>

      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-sm no-print">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-emerald-700 text-white">
              <Store className="h-5 w-5" aria-hidden="true" />
            </span>
            <div>
              <h1 className="text-lg font-extrabold tracking-tight text-gray-900">
                ShopSense
              </h1>
              <p className="text-xs font-medium text-gray-700">
                {settings.shopName} · {settings.neighborhood}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-bold text-gray-900 hover:bg-slate-50"
          >
            <Settings className="h-4 w-4 text-emerald-700" aria-hidden="true" />
            Store Settings
          </button>
        </div>
      </header>

      <main id="main-content" className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6">
        <InventoryInputPanel
          settings={settings}
          onCreateItem={handleCreateItem}
          onBulkImport={handleBulkImport}
        />

        {loadError && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-red-300 bg-red-50 p-4 text-sm font-bold text-red-900"
          >
            <span>{loadError}</span>
            <button
              type="button"
              onClick={() => loadAll(false)}
              className="rounded-xl border border-red-400 bg-white px-3 py-1.5 text-xs font-bold text-red-900 hover:bg-red-100"
            >
              Retry Connection
            </button>
          </div>
        )}

        {loading && !triageData ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm font-semibold text-gray-700">
            Loading shop inventory &amp; running stock triage...
          </div>
        ) : triageData ? (
          <TriageDashboard
            items={triageData.items}
            summary={triageData.summary}
            settings={settings}
            aiSource={triageData.aiSource}
            geminiConfigured={geminiConfigured}
            onRefreshAiTriage={() => loadAll(true)}
            onAdjustQuantity={handleAdjustQuantity}
            onDeleteItem={handleDeleteItem}
            onOpenPromo={(tr) => setPromoTarget(tr)}
          />
        ) : null}
      </main>

      <PromoGeneratorModal
        triage={promoTarget}
        settings={settings}
        onClose={() => setPromoTarget(null)}
      />

      <ShopSettingsModal
        isOpen={settingsOpen}
        settings={settings}
        onClose={() => setSettingsOpen(false)}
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
