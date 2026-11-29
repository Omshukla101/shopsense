export type DateType = 'expiry' | 'restock';

export type TriageBucket =
  | 'urgent_clearance'
  | 'restock_alert'
  | 'smart_bundle'
  | 'healthy';

export type PromoTone = 'neighborly' | 'urgent' | 'vip';
export type PromoLanguage = 'en' | 'hi' | 'mr';

export interface ShopSettings {
  shopName: string;
  neighborhood: string;
  currencySymbol: string;
  pickupWindow: string;
}

export interface InventoryItemInput {
  name: string;
  quantity: number;
  unitPrice: number;
  expiryOrRestockDate: string | null; // YYYY-MM-DD
  dateType: DateType;
  category: string;
  unit: string;
  dailySalesRate: number;
  lowStockThreshold: number;
  daysUnsold: number;
}

export interface InventoryItem extends InventoryItemInput {
  id: string;
  createdAt: string;
  updatedAt: string;
}

export interface ValidationErrorDetail {
  field: string;
  message: string;
}

export interface TriageItemResult {
  item: InventoryItem;
  bucket: TriageBucket;
  urgencyScore: number; // 0-100
  daysUntilDate: number | null;
  daysOfCover: number | null;
  suggestedDiscountPct: number;
  promoPrice: number;
  bundleWithItemId?: string;
  bundleWithItemName?: string;
  bundleReason?: string;
  estimatedRecoveryValue: number;
  atRiskValue: number;
  headline: string;
  reasoning: string;
}

export interface TriageSummary {
  totalItems: number;
  urgentClearanceCount: number;
  restockAlertCount: number;
  smartBundleCount: number;
  healthyCount: number;
  totalAtRiskValue: number;
  totalRecoverableValue: number;
}

export interface TriageResponse {
  items: TriageItemResult[];
  summary: TriageSummary;
  aiSource: 'gemini' | 'deterministic';
  evaluatedAt: string;
}

export interface GeneratedPromo {
  itemId: string;
  itemName: string;
  language: PromoLanguage;
  tone: PromoTone;
  discountPct: number;
  originalPrice: number;
  dealPrice: number;
  bundleNote?: string;
  whatsappMessage: string;
  signboardHeadline: string;
  signboardSubtext: string;
  signboardFooter: string;
  aiSource: 'gemini' | 'deterministic';
}
