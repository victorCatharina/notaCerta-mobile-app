import { ExtractionMode, ReceiptDraft } from "../domain/entities";

export type ExtractNfceErrorCode =
  | "INVALID_QR_PAYLOAD"
  | "SEFAZ_CAPTCHA_REQUIRED"
  | "SEFAZ_BLOCKED"
  | "SEFAZ_UNAVAILABLE"
  | "SEFAZ_NOT_FOUND"
  | "AI_EXTRACTION_FAILED"
  | "UNAUTHORIZED";

export interface ExtractNfceRequest {
  qrPayload: string;
  forceRefresh?: boolean;
  cacheOnly?: boolean;
  clientHtml?: string;
}

export interface ExtractNfceCacheMissResponse {
  cacheHit: false;
}

export interface ExtractNfceMeta {
  cacheHit: boolean;
  extractionMode: ExtractionMode;
  aiItemsEnriched: number;
  catalogCacheHits: number;
  gtinCacheHits?: number;
  trgmCandidatesUsed?: number;
  estimatedTokens: number;
  hasTotalMismatch: boolean;
  requestId?: string;
}

export interface ExtractNfceResponse {
  draft: Omit<ReceiptDraft, "source">;
  meta: ExtractNfceMeta;
}

export interface ExtractNfceErrorResponse {
  code: ExtractNfceErrorCode;
  error: string;
  requestId?: string;
}
