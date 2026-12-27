import {
  AiBatchResult,
  AiFallbackResult,
  CatalogCandidate,
  CatalogEntry,
  ExtractionMode,
  ParsedHtmlReceipt,
  ReceiptDraftDTO,
} from "./types.ts";

export interface ISefazFetcher {
  fetchHtml(url: string): Promise<string>;
}

export interface IHtmlReceiptParser {
  readonly supportedUfs: readonly string[];
  parse(html: string, accessKeyHint?: string | null): ParsedHtmlReceipt | null;
}

export interface IHtmlParserRegistry {
  parse(ufCode: string | null, html: string, accessKeyHint?: string | null): ParsedHtmlReceipt | null;
}

export interface IAiEnricher {
  enrichItemNamesBatch(
    storeName: string,
    uniqueItems: Array<{ normalizedRawName: string; rawName: string }>,
    candidates?: CatalogCandidate[]
  ): Promise<AiBatchResult>;
  extractFromCleanTextFallback(
    html: string,
    accessKeyHint?: string | null
  ): Promise<AiFallbackResult>;
}

export interface ILogger {
  info(event: string, data?: Record<string, unknown>): void;
  warn(event: string, data?: Record<string, unknown>): void;
  error(event: string, data?: Record<string, unknown>): void;
}

export interface StageTimings {
  cacheLookupMs?: number;
  sefazFetchMs?: number;
  htmlParseMs?: number;
  catalogLookupMs?: number;
  aiEnrichMs?: number;
}

export interface UsageLogInput {
  userId: string | null;
  accessKey: string;
  extractionMode: ExtractionMode;
  totalItems: number;
  catalogCacheHits: number;
  gtinCacheHits?: number;
  trgmCandidatesUsed?: number;
  aiItemsSent: number;
  inputTokens: number;
  outputTokens: number;
  latencyMs: number;
  requestId?: string;
  uf?: string | null;
  model?: string | null;
  cacheHit?: boolean;
  clientHtmlUsed?: boolean;
  hasTotalMismatch?: boolean;
  status?: "success" | "error";
  errorCode?: string | null;
  stageTimings?: StageTimings;
}

export interface ICacheRepository {
  getReceiptByAccessKey(accessKey: string): Promise<{
    draft: ReceiptDraftDTO;
    extractionMode: ExtractionMode;
  } | null>;
  saveReceiptCache(
    draft: ReceiptDraftDTO,
    extractionMode: ExtractionMode
  ): Promise<void>;
  getCatalogEntries(
    normalizedNames: string[]
  ): Promise<Map<string, CatalogEntry>>;
  getCatalogEntriesByGtin?(
    gtins: string[]
  ): Promise<Map<string, CatalogEntry>>;
  findCatalogCandidates?(
    normalizedNames: string[],
    limit?: number
  ): Promise<CatalogCandidate[]>;
  upsertCatalogEntries(entries: CatalogEntry[]): Promise<void>;
  logAiUsage(input: UsageLogInput): Promise<void>;
}
