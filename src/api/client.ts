import {
  GeneratedPromo,
  InventoryItem,
  InventoryItemInput,
  PromoLanguage,
  PromoTone,
  ShopSettings,
  TriageResponse,
  ValidationErrorDetail,
} from '../../shared/types';

export class ApiError extends Error {
  status: number;
  errors?: ValidationErrorDetail[];
  lineErrors?: Array<{ line: number; raw: string; error: string }>;

  constructor(
    message: string,
    status: number,
    errors?: ValidationErrorDetail[],
    lineErrors?: Array<{ line: number; raw: string; error: string }>
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.errors = errors;
    this.lineErrors = lineErrors;
  }
}

const API_BASE = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/+$/, '');
const DEFAULT_TIMEOUT_MS = 15_000;
const AI_TIMEOUT_MS = 25_000;

interface RequestOptions extends RequestInit {
  timeoutMs?: number;
}

function resolveUrl(url: string): string {
  return url.startsWith('/') ? `${API_BASE}${url}` : url;
}

function createTimedSignal(
  timeoutMs: number,
  externalSignal?: AbortSignal | null
): { signal: AbortSignal; didTimeout: () => boolean; cleanup: () => void } {
  const controller = new AbortController();
  let timedOut = false;

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const onExternalAbort = () => {
    controller.abort();
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    cleanup: () => {
      clearTimeout(timer);
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
    },
  };
}

async function requestJson<T>(url: string, options: RequestOptions = {}): Promise<T> {
  const { timeoutMs = DEFAULT_TIMEOUT_MS, headers: initHeaders, signal: externalSignal, ...rest } =
    options;
  const headers = new Headers(initHeaders);
  if (rest.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const timed = createTimedSignal(timeoutMs, externalSignal);

  try {
    const res = await fetch(resolveUrl(url), {
      ...rest,
      headers,
      signal: timed.signal,
    });

    if (res.status === 204) {
      return undefined as T;
    }

    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    const isJson = contentType.includes('application/json');

    if (!isJson) {
      const message =
        res.status === 404
          ? 'Backend API route not found (404). Make sure the Express backend server is running (e.g. Cloud Run) rather than static-only hosting.'
          : 'Unexpected non-JSON response from API. Ensure the ShopSense backend server is serving /api routes rather than static HTML fallback.';
      throw new ApiError(message, res.status);
    }

    const data = await res.json().catch(() => null);
    if (data === null) {
      throw new ApiError(`Invalid JSON response from server (${res.status}).`, res.status);
    }

    if (!res.ok) {
      throw new ApiError(
        data?.error || `Request failed (${res.status})`,
        res.status,
        data?.errors,
        data?.lineErrors
      );
    }

    return data as T;
  } catch (err) {
    if (err instanceof ApiError) {
      throw err;
    }
    if (timed.didTimeout()) {
      throw new ApiError('Request timed out while waiting for ShopSense server.', 408);
    }
    throw err;
  } finally {
    timed.cleanup();
  }
}

export const apiClient = {
  getHealth(): Promise<{ ok: boolean; geminiConfigured: boolean; itemCount: number }> {
    return requestJson('/api/health');
  },

  getSettings(): Promise<ShopSettings> {
    return requestJson('/api/settings');
  },

  updateSettings(settings: ShopSettings): Promise<ShopSettings> {
    return requestJson('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(settings),
    });
  },

  getTriage(useAi = false): Promise<TriageResponse> {
    return requestJson(`/api/triage?ai=${useAi ? '1' : '0'}`, {
      timeoutMs: useAi ? AI_TIMEOUT_MS : DEFAULT_TIMEOUT_MS,
    });
  },

  createItem(input: InventoryItemInput): Promise<InventoryItem> {
    return requestJson('/api/inventory', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  bulkPaste(rawText: string): Promise<{
    addedCount: number;
    added: InventoryItem[];
    lineErrors: Array<{ line: number; raw: string; error: string }>;
  }> {
    return requestJson('/api/inventory/bulk', {
      method: 'POST',
      body: JSON.stringify({ rawText }),
    });
  },

  updateItem(id: string, patch: Partial<InventoryItemInput>): Promise<InventoryItem> {
    return requestJson(`/api/inventory/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  },

  deleteItem(id: string): Promise<void> {
    return requestJson(`/api/inventory/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  generatePromo(
    payload: {
      itemId: string;
      language: PromoLanguage;
      tone: PromoTone;
      discountPct?: number;
    },
    options?: { signal?: AbortSignal }
  ): Promise<GeneratedPromo> {
    return requestJson('/api/promos/generate', {
      method: 'POST',
      body: JSON.stringify(payload),
      timeoutMs: AI_TIMEOUT_MS,
      signal: options?.signal,
    });
  },

  async exportInventoryCsv(): Promise<{ blob: Blob; filename: string }> {
    const timed = createTimedSignal(DEFAULT_TIMEOUT_MS);
    try {
      const res = await fetch(resolveUrl('/api/inventory/export/csv'), {
        method: 'GET',
        signal: timed.signal,
      });

      const contentType = (res.headers.get('content-type') || '').toLowerCase();

      if (!res.ok) {
        if (contentType.includes('application/json')) {
          const data = await res.json().catch(() => null);
          throw new ApiError(
            data?.error || `CSV export failed (${res.status})`,
            res.status
          );
        }
        throw new ApiError(
          res.status === 404
            ? 'CSV export route not found (404). Make sure the ShopSense backend server is running.'
            : `CSV export failed (${res.status}).`,
          res.status
        );
      }

      if (contentType.includes('text/html')) {
        throw new ApiError(
          'CSV export received HTML instead of CSV data. Ensure the ShopSense backend server is serving /api routes.',
          res.status
        );
      }

      const disposition = res.headers.get('content-disposition') || '';
      const match = /filename="?([a-zA-Z0-9._-]+)"?/i.exec(disposition);
      const today = new Date();
      const localIso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
      const filename = match?.[1] || `shopsense-inventory-${localIso}.csv`;

      const blob = await res.blob();
      return { blob, filename };
    } catch (err) {
      if (err instanceof ApiError) throw err;
      if (timed.didTimeout()) {
        throw new ApiError('CSV export timed out.', 408);
      }
      throw err;
    } finally {
      timed.cleanup();
    }
  },
};
