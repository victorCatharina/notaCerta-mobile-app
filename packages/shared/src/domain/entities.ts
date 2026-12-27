import { CategoryName } from "./categories";
import { UnitType } from "./units";

export type ExtractionMode =
  | "deterministic_cached"
  | "deterministic_ai_batch"
  | "ai_fallback"
  | "manual";

export interface Store {
  id: string;
  cnpj: string;
  name: string;
  shortName: string;
}

export interface StoreAddress {
  raw: string;
  street?: string | null;
  neighborhood?: string | null;
  city?: string | null;
  uf?: string | null;
  postalCode?: string | null;
}

export interface ProductVariant {
  variantKey: string;
  canonicalKey: string;
  displayName: string;
  brand?: string | null;
  flavorOrType?: string | null;
  packSize?: number | null;
  packUnit?: UnitType | null;
  gtinEan?: string | null;
}

export interface Receipt {
  id: string;
  accessKey: string;
  storeId: string;
  purchasedAt: string;
  subtotalAmount: number;
  discountAmount: number;
  totalAmount: number;
  itemCount: number;
  source: "seed" | "qrcode" | "manual";
  extractionMode: ExtractionMode;
  updatedAt?: string;
  deletedAt?: string | null;
}

export interface ReceiptItem {
  id: string;
  receiptId: string;
  rawName: string;
  cleanName: string;
  normalizedName: string;
  canonicalKey: string;
  canonicalDisplayName: string;
  variantKey?: string | null;
  variantDisplayName?: string | null;
  brand?: string | null;
  packSize?: number | null;
  packUnit?: UnitType | null;
  gtinEan?: string | null;
  lineDiscount?: number;
  category: CategoryName;
  quantity: number;
  unit: UnitType;
  unitPrice: number;
  totalPrice: number;
  lineIndex: number;
}

export interface CanonicalProduct {
  canonicalKey: string;
  displayName: string;
  defaultCategory: CategoryName;
  defaultUnit: UnitType;
}

export interface ProductAlias {
  id: string;
  normalizedRawName: string;
  canonicalKey: string;
  canonicalDisplayName?: string;
  storeCnpj?: string;
}

export interface ShoppingListItem {
  id: string;
  canonicalKey: string | null;
  label: string;
  quantity: number;
  unit: UnitType;
  checked: boolean;
  createdAt: string;
}

export interface DraftItem {
  rawName: string;
  cleanName: string;
  normalizedName: string;
  canonicalKey: string;
  canonicalDisplayName: string;
  variantKey?: string | null;
  variantDisplayName?: string | null;
  brand?: string | null;
  packSize?: number | null;
  packUnit?: UnitType | null;
  gtinEan?: string | null;
  lineDiscount?: number;
  category: CategoryName;
  quantity: number;
  unit: UnitType;
  unitPrice: number;
  totalPrice: number;
  lineIndex: number;
}

export interface ReceiptDraft {
  accessKey: string;
  uf: string;
  storeName: string;
  cnpj: string;
  storeAddress?: StoreAddress | null;
  purchasedAt: string;
  subtotalAmount: number;
  discountAmount: number;
  paidTotalAmount: number;
  source: "qrcode" | "manual";
  items: DraftItem[];
}

export interface PendingExtraction {
  id: string;
  qrPayload: string;
  accessKey: string | null;
  status: "pending" | "failed" | "captcha_required";
  lastError: string | null;
  capturedAt: string;
}

export interface MonthlySummary {
  totalAmount: number;
  receiptCount: number;
  itemCount: number;
  averageTicket: number;
}

export type PeriodFilter = "all" | string;

export interface AvailablePeriod {
  yearMonth: string;
  year: number;
  month: number;
  receiptCount: number;
  totalAmount: number;
}

export interface PeriodDashboardData {
  summary: MonthlySummary;
  categories: CategoryBreakdown[];
  recentReceipts: Receipt[];
}

export interface ReceiptPageQuery {
  period: PeriodFilter;
  query?: string;
  category?: CategoryName | "Todas";
  limit: number;
  offset: number;
}

export interface PaginatedReceiptsResult {
  receipts: Receipt[];
  items: ReceiptItem[];
  totalCount: number;
  hasMore: boolean;
}

export interface PaginatedReceiptItemsResult {
  items: ReceiptItem[];
  receipts: Receipt[];
  totalCount: number;
  hasMore: boolean;
}

export interface PeriodExportData {
  receipts: Receipt[];
  items: ReceiptItem[];
  stores: Store[];
}

export interface CategoryBreakdown {
  category: CategoryName;
  totalAmount: number;
  percentage: number;
  itemCount: number;
}

export interface StorePriceOffer {
  storeId: string;
  storeName: string;
  storeShortName: string;
  rawName: string;
  unitPrice: number;
  unit: UnitType;
  purchasedAt: string;
  diffFromBest: number;
}

export interface PriceComparison {
  canonicalKey: string;
  displayName: string;
  category: CategoryName;
  unit: UnitType;
  minPrice: number;
  avgPrice: number;
  maxPrice: number;
  savingPercent: number;
  offers: StorePriceOffer[];
}

export interface ParsedAccessKey {
  accessKey: string;
  ufCode: string;
  uf: string;
  yearMonth: string;
  cnpj: string;
  model: string;
  series: string;
  number: string;
  emissionType: string;
  checkDigit: string;
  isCheckDigitValid: boolean;
}

export interface ExtractedQrPayload {
  accessKey: string;
  qrUrl: string | null;
  parsedKey: ParsedAccessKey;
}
