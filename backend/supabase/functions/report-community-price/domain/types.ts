export type UnitType = "UN" | "KG" | "G" | "L" | "ML" | "PCT" | "CX" | "DZ";

export type ReportCommunityPriceErrorCode =
  | "OUTLIER_CONFIRMATION_REQUIRED"
  | "RATE_LIMIT_EXCEEDED"
  | "INVALID_STORE"
  | "INVALID_PRODUCT"
  | "UNAUTHORIZED"
  | "OCR_FAILED"
  | "INVALID_PAYLOAD";

export class ReportDomainError extends Error {
  constructor(
    public readonly code: ReportCommunityPriceErrorCode,
    public readonly statusCode: number,
    message: string,
    public readonly details?: Record<string, unknown>
  ) {
    super(message);
    this.name = "ReportDomainError";
  }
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

export interface RawOcrResult {
  detectedProductName: string | null;
  detectedUnitPrice: number | null;
  detectedUnit: UnitType | null;
  isPromoLabel: boolean;
}

export interface StoreLookupRecord {
  id: number;
  city: string | null;
  uf: string | null;
}

export interface ProductLookupRecord {
  canonicalProductId: number;
  productVariantId: number | null;
}

export interface ManualObservationInsert {
  communityStoreId: number;
  canonicalProductId: number;
  productVariantId: number | null;
  unitPrice: number;
  unit: UnitType;
  isPromo: boolean;
  promoDiscountPct: number | null;
  hasLabelPhoto: boolean;
  observedAt: string;
  expiresAt: string;
  contributorUserId: string;
}

export function normalizeUnit(raw: string | null | undefined): UnitType {
  const clean = (raw ?? "")
    .toUpperCase()
    .replace(/[^A-Z]/g, "")
    .trim();
  if (clean === "KG" || clean === "KILO" || clean === "QUILO") return "KG";
  if (clean === "G" || clean === "GR" || clean === "GRAMA") return "G";
  if (clean === "L" || clean === "LT" || clean === "LITRO") return "L";
  if (clean === "ML") return "ML";
  if (clean === "PCT" || clean === "PT" || clean === "PC") return "PCT";
  if (clean === "CX" || clean === "CXA" || clean === "CAIXA") return "CX";
  if (clean === "DZ" || clean === "DUZIA") return "DZ";
  return "UN";
}

export function normalizeProductName(rawName: string): string {
  return rawName
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function checkPriceOutlier(
  unitPrice: number,
  median30d: number | null | undefined,
  maxMultiplier = 3,
  minMultiplier = 0.25
): { isOutlier: boolean; reason: "too_high" | "too_low" | null; ratio: number | null } {
  if (
    !Number.isFinite(unitPrice) ||
    unitPrice <= 0 ||
    median30d == null ||
    !Number.isFinite(median30d) ||
    median30d <= 0
  ) {
    return { isOutlier: false, reason: null, ratio: null };
  }

  const ratio = round2(unitPrice / median30d);
  if (unitPrice > median30d * maxMultiplier) {
    return { isOutlier: true, reason: "too_high", ratio };
  }
  if (unitPrice < median30d * minMultiplier) {
    return { isOutlier: true, reason: "too_low", ratio };
  }
  return { isOutlier: false, reason: null, ratio };
}

export function computePromoDiscountPct(
  unitPrice: number,
  median30d: number | null | undefined
): number | null {
  if (
    !Number.isFinite(unitPrice) ||
    unitPrice <= 0 ||
    median30d == null ||
    !Number.isFinite(median30d) ||
    median30d <= 0 ||
    unitPrice >= median30d
  ) {
    return null;
  }
  return round2(((median30d - unitPrice) / median30d) * 100);
}
