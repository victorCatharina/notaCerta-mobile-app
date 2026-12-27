import { CategoryName } from "../domain/categories";
import { Receipt, ReceiptItem, Store, StoreAddress } from "../domain/entities";
import { UnitType } from "../domain/units";

export type RadiusKm = 3 | 5 | 10;

export interface UserPrivacyPreferences {
  sharePricesAnonymously: boolean;
  preferredRadiusKm: RadiusKm;
  preferredCity: string | null;
  preferredUf: string | null;
  preferredNeighborhood: string | null;
}

export const DEFAULT_USER_PRIVACY_PREFERENCES: UserPrivacyPreferences = {
  sharePricesAnonymously: true,
  preferredRadiusKm: 5,
  preferredCity: null,
  preferredUf: null,
  preferredNeighborhood: null,
};

export interface IngestCommunityPricesItemInput {
  canonicalKey: string;
  canonicalDisplayName: string;
  variantKey?: string | null;
  variantDisplayName?: string | null;
  brand?: string | null;
  packSize?: number | null;
  packUnit?: UnitType | null;
  gtinEan?: string | null;
  category: CategoryName;
  quantity: number;
  unit: UnitType;
  unitPrice: number;
  totalPrice: number;
  lineDiscount?: number;
}

export interface IngestCommunityPricesRequest {
  accessKey: string;
  cnpj: string;
  storeName: string;
  storeAddress?: StoreAddress | null;
  purchasedAt: string;
  items: IngestCommunityPricesItemInput[];
}

export interface IngestCommunityPricesResponse {
  status: "ingested" | "opted_out" | "duplicate_receipt";
  observationsCreated: number;
  promosDetected: number;
  storeGeocodeStatus?: "pending" | "ok" | "failed";
}

export interface ContributionImpactDTO {
  nfceObservationsCount: number;
  manualReportsCount: number;
  totalConfirmationsReceived: number;
}

export interface CommunityStoreSummary {
  id: number;
  cnpj: string;
  displayName: string;
  neighborhood: string | null;
  city: string | null;
  uf: string | null;
}

export interface PulledReceiptBundle {
  store: Omit<Store, "id">;
  receipt: Omit<Receipt, "id" | "storeId"> & {
    updatedAt: string;
    deletedAt: string | null;
  };
  items: Array<Omit<ReceiptItem, "id" | "receiptId">>;
}

export interface PullUserReceiptsResult {
  serverTime: string;
  receipts: PulledReceiptBundle[];
}

export type GeoScope = "radius" | "city" | "state";

export interface GeoFilterParams {
  lat?: number | null;
  lng?: number | null;
  radiusKm: number;
  city?: string | null;
  uf?: string | null;
}

export interface NearbyPromotionDTO {
  observationId: number;
  communityStoreId: number;
  storeName: string;
  neighborhood: string | null;
  city: string | null;
  uf: string | null;
  distanceKm: number | null;
  isFavoriteStore: boolean;
  canonicalKey: string;
  canonicalDisplayName: string;
  variantKey: string | null;
  variantDisplayName: string | null;
  category: CategoryName;
  unitPrice: number;
  unit: UnitType;
  promoDiscountPct: number | null;
  source: "verified_nfce" | "community_report";
  observedAt: string;
  expiresAt: string;
  confirmCount: number;
  rejectCount: number;
  scopeApplied: GeoScope;
}

export interface CommunityPriceOfferDTO {
  observationId: number;
  communityStoreId: number;
  storeName: string;
  distanceKm: number | null;
  isFavoriteStore: boolean;
  variantKey: string | null;
  variantDisplayName: string | null;
  unitPrice: number;
  unit: UnitType;
  source: "verified_nfce" | "community_report";
  isPromo: boolean;
  promoDiscountPct: number | null;
  observedAt: string;
  expiresAt: string;
  confirmCount: number;
  rejectCount: number;
  diffFromBest: number;
}

export interface CommunityPriceComparisonDTO {
  level: "canonical" | "variant";
  scopeApplied: GeoScope;
  canonicalKey: string;
  variantKey: string | null;
  displayName: string;
  category: CategoryName;
  unit: UnitType;
  minPrice: number;
  medianPrice: number;
  maxPrice: number;
  savingPercent: number;
  offers: CommunityPriceOfferDTO[];
}

export interface CommunityCatalogVariantDTO {
  variantKey: string;
  displayName: string;
  brand: string | null;
  packSize: number | null;
  packUnit: UnitType | null;
}

export interface CommunityCatalogItemDTO {
  canonicalKey: string;
  displayName: string;
  category: CategoryName;
  defaultUnit: UnitType;
  activeOffersCount: number;
  variants: CommunityCatalogVariantDTO[];
}

export interface CommunityBestOfferDTO {
  canonicalKey: string;
  communityStoreId: number;
  storeName: string;
  distanceKm: number | null;
  isFavoriteStore: boolean;
  unitPrice: number;
  maxUnitPrice: number;
  unit: UnitType;
  isPromo: boolean;
  observedAt: string;
  scopeApplied: GeoScope;
}

export type XrayStatus = "good_deal" | "average" | "expensive" | "no_data";

export interface ReceiptXrayItemDTO {
  canonicalKey: string;
  variantKey: string | null;
  displayName: string;
  paidUnitPrice: number;
  quantity: number;
  unit: UnitType;
  regionMinPrice: number | null;
  regionMedianPrice: number | null;
  bestStoreName: string | null;
  potentialSaving: number;
  status: XrayStatus;
}

export interface ReceiptXrayDTO {
  accessKey: string;
  scopeApplied: GeoScope | "none";
  potentialSavingsTotal: number;
  items: ReceiptXrayItemDTO[];
}

export type VoteType = "still_valid" | "ended" | "wrong_price";

export interface VoteObservationResultDTO {
  observationId: number;
  status: "active" | "expired" | "rejected";
  confirmCount: number;
  rejectCount: number;
  expiresAt: string;
}

export interface NearbyStoreDTO {
  id: number;
  cnpj: string;
  displayName: string;
  neighborhood: string | null;
  city: string | null;
  uf: string | null;
  distanceKm: number | null;
  isFavoriteStore: boolean;
}

export interface OcrLabelRequest {
  mode: "ocr_label";
  imageBase64: string;
  mimeType: "image/jpeg" | "image/png" | "image/webp";
}

export interface OcrLabelCandidateDTO {
  canonicalKey: string;
  canonicalDisplayName: string;
  variantKey: string | null;
  variantDisplayName: string | null;
}

export interface OcrLabelResponse {
  detectedProductName: string | null;
  detectedUnitPrice: number | null;
  detectedUnit: UnitType | null;
  isPromoLabel: boolean;
  matchedCandidates: OcrLabelCandidateDTO[];
}

export interface SubmitCommunityReportRequest {
  mode: "submit";
  communityStoreId: number;
  canonicalKey: string;
  variantKey?: string | null;
  unit: UnitType;
  unitPrice: number;
  isPromo: boolean;
  hasLabelPhoto?: boolean;
  confirmOutlier?: boolean;
}

export interface SubmitCommunityReportResponse {
  observationId: number;
  status: "active";
  expiresAt: string;
}

export type ReportCommunityPriceErrorCode =
  | "OUTLIER_CONFIRMATION_REQUIRED"
  | "RATE_LIMIT_EXCEEDED"
  | "INVALID_STORE"
  | "INVALID_PRODUCT"
  | "UNAUTHORIZED"
  | "OCR_FAILED"
  | "INVALID_PAYLOAD";

export interface CatalogMergeSuggestionInput {
  entityType: "canonical" | "variant";
  sourceKey: string;
  targetKey?: string | null;
  reason: string;
}
