export const CATEGORIES = [
  "Mercado (Mercearia)",
  "Açougue & Frios",
  "Hortifruti",
  "Padaria & Lanches",
  "Bebidas",
  "Limpeza & Casa",
  "Higiene Pessoal",
  "Farmácia",
  "Combustível",
  "Pet",
  "Alimentação Fora",
  "Outros",
] as const;

export type CategoryName = (typeof CATEGORIES)[number];
export type UnitType = "UN" | "KG" | "G" | "L" | "ML" | "PCT" | "CX" | "DZ";

export class IngestDomainError extends Error {
  constructor(
    public readonly code:
      | "UNAUTHORIZED"
      | "INVALID_PAYLOAD"
      | "INGESTION_FAILED",
    public readonly statusCode: number,
    message: string
  ) {
    super(message);
    this.name = "IngestDomainError";
  }
}

export interface StoreAddressDTO {
  raw: string;
  street?: string | null;
  neighborhood?: string | null;
  city?: string | null;
  uf?: string | null;
  postalCode?: string | null;
}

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
  storeAddress?: StoreAddressDTO | null;
  purchasedAt: string;
  items: IngestCommunityPricesItemInput[];
}

export interface IngestCommunityPricesResponse {
  status: "ingested" | "opted_out" | "duplicate_receipt";
  observationsCreated: number;
  promosDetected: number;
  storeGeocodeStatus?: "pending" | "ok" | "failed";
}

export interface GeocodedCoordinates {
  lat: number;
  lng: number;
}

export interface CommunityStoreRecord {
  id: number;
  cnpj: string;
  displayName: string;
  city: string | null;
  uf: string | null;
  geocodeStatus: "pending" | "ok" | "failed";
}

export interface ConsolidatedObservation {
  canonicalKey: string;
  canonicalDisplayName: string;
  variantKey: string | null;
  variantDisplayName: string | null;
  brand: string | null;
  packSize: number | null;
  packUnit: UnitType | null;
  gtinEan: string | null;
  category: CategoryName;
  unit: UnitType;
  totalQuantity: number;
  effectiveTotal: number;
  effectiveUnitPrice: number;
  sourceLinesCount: number;
}

export interface ObservationInsertRecord {
  communityStoreId: number;
  canonicalProductId: number;
  productVariantId: number | null;
  unitPrice: number;
  unit: UnitType;
  source: "verified_nfce";
  isPromo: boolean;
  promoDiscountPct: number | null;
  hasLabelPhoto: boolean;
  observedAt: string;
  expiresAt: string;
}

const CATEGORY_SET = new Set<string>(CATEGORIES);

export function coerceCategory(raw: string | null | undefined): CategoryName {
  if (raw && CATEGORY_SET.has(raw)) {
    return raw as CategoryName;
  }
  return "Outros";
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

export function formatCnpj(raw: string): string {
  const clean = raw.replace(/\D/g, "");
  if (clean.length !== 14) return raw.trim();
  return `${clean.slice(0, 2)}.${clean.slice(2, 5)}.${clean.slice(5, 8)}/${clean.slice(8, 12)}-${clean.slice(12, 14)}`;
}

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function round3(value: number): number {
  return Math.round((value + Number.EPSILON) * 1000) / 1000;
}

export function consolidateItemsForCommunity(
  items: IngestCommunityPricesItemInput[]
): ConsolidatedObservation[] {
  const buckets = new Map<
    string,
    {
      canonicalKey: string;
      canonicalDisplayName: string;
      variantKey: string | null;
      variantDisplayName: string | null;
      brand: string | null;
      packSize: number | null;
      packUnit: UnitType | null;
      gtinEan: string | null;
      category: CategoryName;
      unit: UnitType;
      totalQuantity: number;
      effectiveTotal: number;
      sourceLinesCount: number;
    }
  >();

  for (const item of items) {
    const canonicalKey = (item.canonicalKey ?? "").trim();
    if (!canonicalKey) continue;
    if (!Number.isFinite(item.quantity) || item.quantity <= 0) continue;
    if (!Number.isFinite(item.totalPrice) || item.totalPrice <= 0) continue;

    const unit = normalizeUnit(item.unit);
    const variantKey = item.variantKey?.trim() || null;
    const bucketKey = `${canonicalKey}::${variantKey ?? ""}::${unit}`;

    const rawDiscount = item.lineDiscount ?? 0;
    const lineDiscount =
      Number.isFinite(rawDiscount) && rawDiscount > 0 ? rawDiscount : 0;
    const effectiveLineTotal = Math.max(0, item.totalPrice - lineDiscount);
    if (effectiveLineTotal <= 0) continue;

    const existing = buckets.get(bucketKey);
    if (existing) {
      existing.totalQuantity += item.quantity;
      existing.effectiveTotal += effectiveLineTotal;
      existing.sourceLinesCount += 1;
      if (!existing.gtinEan && item.gtinEan) {
        existing.gtinEan = item.gtinEan;
      }
    } else {
      buckets.set(bucketKey, {
        canonicalKey,
        canonicalDisplayName:
          item.canonicalDisplayName?.trim() || canonicalKey,
        variantKey,
        variantDisplayName: item.variantDisplayName?.trim() || null,
        brand: item.brand?.trim() || null,
        packSize:
          item.packSize != null && Number.isFinite(item.packSize) && item.packSize > 0
            ? item.packSize
            : null,
        packUnit: item.packUnit ? normalizeUnit(item.packUnit) : null,
        gtinEan: item.gtinEan?.trim() || null,
        category: coerceCategory(item.category),
        unit,
        totalQuantity: item.quantity,
        effectiveTotal: effectiveLineTotal,
        sourceLinesCount: 1,
      });
    }
  }

  return Array.from(buckets.values())
    .map((b) => ({
      canonicalKey: b.canonicalKey,
      canonicalDisplayName: b.canonicalDisplayName,
      variantKey: b.variantKey,
      variantDisplayName: b.variantDisplayName,
      brand: b.brand,
      packSize: b.packSize,
      packUnit: b.packUnit,
      gtinEan: b.gtinEan,
      category: b.category,
      unit: b.unit,
      totalQuantity: round3(b.totalQuantity),
      effectiveTotal: round2(b.effectiveTotal),
      effectiveUnitPrice: round2(b.effectiveTotal / b.totalQuantity),
      sourceLinesCount: b.sourceLinesCount,
    }))
    .filter((o) => o.effectiveUnitPrice > 0);
}

export function truncateToHourIso(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) {
    const fallback = new Date();
    fallback.setUTCMinutes(0, 0, 0);
    return fallback.toISOString();
  }
  parsed.setUTCMinutes(0, 0, 0);
  return parsed.toISOString();
}

export function computePromoMetrics(
  unitPrice: number,
  median30d: number | null | undefined,
  threshold = 0.15
): { isPromo: boolean; promoDiscountPct: number | null } {
  if (
    !Number.isFinite(unitPrice) ||
    unitPrice <= 0 ||
    median30d == null ||
    !Number.isFinite(median30d) ||
    median30d <= 0
  ) {
    return { isPromo: false, promoDiscountPct: null };
  }

  const ratio = (median30d - unitPrice) / median30d;
  if (ratio + 1e-9 >= threshold) {
    return { isPromo: true, promoDiscountPct: round2(ratio * 100) };
  }
  return { isPromo: false, promoDiscountPct: null };
}

export async function computeReceiptHashHmac(
  pepper: string,
  accessKey: string
): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(pepper),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(accessKey.replace(/\D/g, ""))
  );
  return Array.from(new Uint8Array(signature))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}
