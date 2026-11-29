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
    this.status = status;
    this.errors = errors;
    this.lineErrors = lineErrors;
  }
}

const API_BASE = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/+$/, '');

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const targetUrl = url.startsWith('/') ? `${API_BASE}${url}` : url;
  const res = await fetch(targetUrl, {
    headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) },
    ...init,
  });

  if (res.status === 204) {
    return undefined as T;
  }

  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json')
    ? await res.json().catch(() => ({}))
    : {};
  if (!res.ok) {
    const fallbackMessage =
      res.status === 404 && !contentType.includes('application/json')
        ? 'Backend API route not found (404). Make sure the Express backend server is running (e.g. Cloud Run) rather than static-only hosting.'
        : `Request failed (${res.status})`;
    throw new ApiError(
      data?.error || fallbackMessage,
      res.status,
      data?.errors,
      data?.lineErrors
    );
  }
  return data as T;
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
    return requestJson(`/api/triage${useAi ? '?ai=1' : ''}`);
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

  generatePromo(payload: {
    itemId: string;
    language: PromoLanguage;
    tone: PromoTone;
    discountPct?: number;
  }): Promise<GeneratedPromo> {
    return requestJson('/api/promos/generate', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
};
