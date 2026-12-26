import {
  AiBatchResult,
  AiFallbackResult,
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
    uniqueItems: Array<{ normalizedRawName: string; rawName: string }>
  ): Promise<AiBatchResult>;
  extractFromCleanTextFallback(
    html: string,
    accessKeyHint?: string | null
  ): Promise<AiFallbackResult>;
}

export interface UsageLogInput {
  userId: string | null;
  accessKey: string;
  extractionMode: ExtractionMode;
  totalItems: number;
  catalogCacheHits: number;
  aiItemsSent: number;
  inputTokens: number;
  outputTokens: number;
  latencyMs: number;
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
  upsertCatalogEntries(entries: CatalogEntry[]): Promise<void>;
  logAiUsage(input: UsageLogInput): Promise<void>;
}
