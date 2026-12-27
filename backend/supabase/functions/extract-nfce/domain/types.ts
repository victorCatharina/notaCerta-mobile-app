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

export type ExtractionMode =
  | "deterministic_cached"
  | "deterministic_ai_batch"
  | "ai_fallback"
  | "manual";

export type ExtractNfceErrorCode =
  | "INVALID_QR_PAYLOAD"
  | "SEFAZ_CAPTCHA_REQUIRED"
  | "SEFAZ_BLOCKED"
  | "SEFAZ_UNAVAILABLE"
  | "SEFAZ_NOT_FOUND"
  | "AI_EXTRACTION_FAILED"
  | "UNAUTHORIZED";

export class NfceDomainError extends Error {
  constructor(
    public readonly code: ExtractNfceErrorCode,
    public readonly statusCode: number,
    message: string
  ) {
    super(message);
    this.name = "NfceDomainError";
  }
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

export function parsePtBrNumber(raw: string | number | null | undefined): number {
  if (typeof raw === "number") {
    return Number.isFinite(raw) ? raw : 0;
  }
  if (!raw) return 0;
  const cleaned = String(raw)
    .replace(/R\$/gi, "")
    .replace(/\s+/g, "")
    .replace(/\.(?=\d{3}(?:,|$))/g, "")
    .replace(",", ".");
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function parsePtBrDateTimeToIso(raw: string | null | undefined): string {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return new Date().toISOString();
  // Already ISO
  if (/^\d{4}-\d{2}-\d{2}T/.test(trimmed)) {
    const d = new Date(trimmed);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  const match = trimmed.match(
    /^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2})(?::(\d{2}))?)?/
  );
  if (match) {
    const [, dd, mm, yyyy, hh = "12", min = "00", ss = "00"] = match;
    return `${yyyy}-${mm}-${dd}T${hh}:${min}:${ss}-03:00`;
  }
  const fallback = new Date(trimmed);
  return Number.isNaN(fallback.getTime())
    ? new Date().toISOString()
    : fallback.toISOString();
}

export function formatCnpj(digits14: string): string {
  const clean = digits14.replace(/\D/g, "").padStart(14, "0").slice(0, 14);
  return `${clean.slice(0, 2)}.${clean.slice(2, 5)}.${clean.slice(5, 8)}/${clean.slice(8, 12)}-${clean.slice(12, 14)}`;
}

export interface ParsedAccessKey {
  accessKey: string;
  ufCode: string;
  cnpj: string;
  model: string;
}

export function parseAccessKey(raw: string): ParsedAccessKey | null {
  const digits = raw.replace(/\D/g, "");
  if (digits.length !== 44) return null;
  return {
    accessKey: digits,
    ufCode: digits.slice(0, 2),
    cnpj: formatCnpj(digits.slice(6, 20)),
    model: digits.slice(20, 22),
  };
}

export function extractQrTarget(qrPayload: string): {
  accessKey: string | null;
  qrUrl: string | null;
  ufCode: string | null;
} {
  const trimmed = qrPayload.trim();
  if (!trimmed) {
    return { accessKey: null, qrUrl: null, ufCode: null };
  }
  const isUrl = /^https?:\/\//i.test(trimmed);
  let accessKey: string | null = null;
  if (isUrl) {
    const pMatch = trimmed.match(/[?&]p=([^&]+)/i);
    if (pMatch?.[1]) {
      const first = decodeURIComponent(pMatch[1]).split("|")[0] ?? "";
      const digits = first.replace(/\D/g, "");
      if (digits.length === 44) accessKey = digits;
    }
    if (!accessKey) {
      const chMatch = trimmed.match(/[?&]chNFe=(\d{44})/i);
      if (chMatch?.[1]) accessKey = chMatch[1];
    }
  }
  if (!accessKey) {
    const m = trimmed.replace(/\s+/g, "").match(/\d{44}/);
    if (m?.[0]) accessKey = m[0];
  }
  return {
    accessKey,
    qrUrl: isUrl ? trimmed : null,
    ufCode: accessKey ? accessKey.slice(0, 2) : null,
  };
}

const VALID_GTIN_LENGTHS = new Set([8, 13, 14]);

export function normalizeGtin(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const digits = String(raw).replace(/\D/g, "");
  if (!VALID_GTIN_LENGTHS.has(digits.length)) return null;
  if (/^0+$/.test(digits)) return null;
  if (/^2\d{12}$/.test(digits)) return null;

  const checkDigit = Number(digits[digits.length - 1]);
  let sum = 0;
  let weight = 3;
  for (let i = digits.length - 2; i >= 0; i--) {
    sum += Number(digits[i]) * weight;
    weight = weight === 3 ? 1 : 3;
  }
  const expectedCheck = (10 - (sum % 10)) % 10;
  if (checkDigit !== expectedCheck) return null;

  return digits;
}

export function isValidGtin(raw: string | null | undefined): boolean {
  return normalizeGtin(raw) !== null;
}

export interface StoreAddressDTO {
  raw: string;
  street?: string | null;
  neighborhood?: string | null;
  city?: string | null;
  uf?: string | null;
  postalCode?: string | null;
}

export interface CatalogCandidate {
  entityType: "canonical" | "variant";
  canonicalKey: string;
  canonicalDisplayName: string;
  variantKey?: string | null;
  variantDisplayName?: string | null;
  category: CategoryName;
  brand?: string | null;
  packSize?: number | null;
  packUnit?: UnitType | null;
  similarityScore?: number;
}

export interface RawParsedItem {
  rawName: string;
  quantity: number;
  unit: UnitType;
  unitPrice: number;
  totalPrice: number;
  lineIndex: number;
  gtinEan?: string | null;
  lineDiscount?: number;
}

export interface ParsedHtmlReceipt {
  accessKey: string;
  ufCode: string;
  storeName: string;
  cnpj: string;
  storeAddress?: StoreAddressDTO | null;
  purchasedAt: string;
  subtotalAmount: number;
  discountAmount: number;
  paidTotalAmount: number;
  items: RawParsedItem[];
}

export interface CatalogEntry {
  normalizedRawName: string;
  cleanName: string;
  canonicalKey: string;
  canonicalDisplayName: string;
  variantKey?: string | null;
  variantDisplayName?: string | null;
  brand?: string | null;
  packSize?: number | null;
  packUnit?: UnitType | null;
  gtinEan?: string | null;
  category: CategoryName;
}

export interface DraftItemDTO {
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

export interface ReceiptDraftDTO {
  accessKey: string;
  uf: string;
  storeName: string;
  cnpj: string;
  storeAddress?: StoreAddressDTO | null;
  purchasedAt: string;
  subtotalAmount: number;
  discountAmount: number;
  paidTotalAmount: number;
  items: DraftItemDTO[];
}

export interface ExtractNfceResponse {
  draft: ReceiptDraftDTO;
  meta: {
    cacheHit: boolean;
    extractionMode: ExtractionMode;
    aiItemsEnriched: number;
    catalogCacheHits: number;
    gtinCacheHits?: number;
    trgmCandidatesUsed?: number;
    estimatedTokens: number;
    hasTotalMismatch: boolean;
    requestId?: string;
  };
}

export interface AiBatchResult {
  items: CatalogEntry[];
  inputTokens: number;
  outputTokens: number;
  model?: string;
}

export interface AiFallbackResult {
  receipt: ReceiptDraftDTO;
  inputTokens: number;
  outputTokens: number;
  model?: string;
}
