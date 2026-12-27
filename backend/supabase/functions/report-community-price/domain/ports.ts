import {
  ManualObservationInsert,
  OcrLabelCandidateDTO,
  ProductLookupRecord,
  RawOcrResult,
  StoreLookupRecord,
  UnitType,
} from "./types.ts";

export interface ILogger {
  info(event: string, data?: Record<string, unknown>): void;
  warn(event: string, data?: Record<string, unknown>): void;
  error(event: string, data?: Record<string, unknown>): void;
}

export interface ILabelOcrEnricher {
  extractFromLabelImage(
    imageBase64: string,
    mimeType: "image/jpeg" | "image/png" | "image/webp"
  ): Promise<RawOcrResult>;
}

export interface IReportRepository {
  getStoreById(storeId: number): Promise<StoreLookupRecord | null>;
  resolveProductByKeys(
    canonicalKey: string,
    variantKey?: string | null
  ): Promise<ProductLookupRecord | null>;
  getRecentReportCounts(userId: string): Promise<{ hourly: number; daily: number }>;
  getMedianPrice30d(params: {
    storeId: number;
    city: string | null;
    uf: string | null;
    canonicalProductId: number;
    productVariantId: number | null;
    unit: UnitType;
  }): Promise<number | null>;
  findCatalogCandidates(
    queryText: string,
    limit?: number
  ): Promise<OcrLabelCandidateDTO[]>;
  insertManualObservation(
    input: ManualObservationInsert
  ): Promise<{ observationId: number; expiresAt: string }>;
}
