import { createClient, SupabaseClient } from "@supabase/supabase-js";
import { ICacheRepository, ILogger, UsageLogInput } from "../domain/ports.ts";
import {
  CatalogEntry,
  coerceCategory,
  DraftItemDTO,
  ExtractionMode,
  ReceiptDraftDTO,
} from "../domain/types.ts";
import { NOOP_LOGGER } from "../infrastructure/logger.ts";

export class SupabaseCacheRepository implements ICacheRepository {
  private readonly client: SupabaseClient;

  constructor(
    supabaseUrl: string,
    serviceRoleKey: string,
    private readonly logger: ILogger = NOOP_LOGGER
  ) {
    this.client = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      db: { schema: "private" },
    });
  }

  async getReceiptByAccessKey(accessKey: string): Promise<{
    draft: ReceiptDraftDTO;
    extractionMode: ExtractionMode;
  } | null> {
    const { data, error } = await this.client
      .from("nfce_extraction_cache")
      .select(
        "access_key, uf, cnpj, store_name, purchased_at, subtotal_amount, discount_amount, paid_total_amount, raw_items, extraction_mode"
      )
      .eq("access_key", accessKey)
      .maybeSingle();

    if (error) {
      this.logger.error("cache_repo_error", {
        operation: "getReceiptByAccessKey",
        dbCode: error.code,
        dbMessage: error.message,
      });
      return null;
    }

    if (!data) return null;

    return {
      draft: {
        accessKey: data.access_key,
        uf: data.uf,
        storeName: data.store_name,
        cnpj: data.cnpj,
        purchasedAt: data.purchased_at,
        subtotalAmount: Number(data.subtotal_amount),
        discountAmount: Number(data.discount_amount),
        paidTotalAmount: Number(data.paid_total_amount),
        items: (data.raw_items as DraftItemDTO[]) ?? [],
      },
      extractionMode: data.extraction_mode as ExtractionMode,
    };
  }

  async saveReceiptCache(
    draft: ReceiptDraftDTO,
    extractionMode: ExtractionMode
  ): Promise<void> {
    if (!draft.accessKey || draft.accessKey.length !== 44) return;
    const { error } = await this.client.from("nfce_extraction_cache").upsert(
      {
        access_key: draft.accessKey,
        uf: draft.uf,
        cnpj: draft.cnpj,
        store_name: draft.storeName,
        purchased_at: draft.purchasedAt,
        subtotal_amount: draft.subtotalAmount,
        discount_amount: draft.discountAmount,
        paid_total_amount: draft.paidTotalAmount,
        raw_items: draft.items,
        extraction_mode: extractionMode,
      },
      { onConflict: "access_key" }
    );
    if (error) {
      this.logger.error("cache_repo_error", {
        operation: "saveReceiptCache",
        dbCode: error.code,
        dbMessage: error.message,
      });
    }
  }

  async getCatalogEntries(
    normalizedNames: string[]
  ): Promise<Map<string, CatalogEntry>> {
    const result = new Map<string, CatalogEntry>();
    if (normalizedNames.length === 0) return result;

    const { data, error } = await this.client
      .from("product_catalog_cache")
      .select(
        "normalized_raw_name, clean_name, canonical_key, canonical_display_name, category"
      )
      .in("normalized_raw_name", normalizedNames);

    if (error) {
      this.logger.error("cache_repo_error", {
        operation: "getCatalogEntries",
        dbCode: error.code,
        dbMessage: error.message,
      });
      return result;
    }

    if (!data) return result;

    for (const row of data) {
      result.set(row.normalized_raw_name, {
        normalizedRawName: row.normalized_raw_name,
        cleanName: row.clean_name,
        canonicalKey: row.canonical_key,
        canonicalDisplayName: row.canonical_display_name,
        category: coerceCategory(row.category),
      });
    }
    return result;
  }

  async upsertCatalogEntries(entries: CatalogEntry[]): Promise<void> {
    if (entries.length === 0) return;
    const { error } = await this.client.from("product_catalog_cache").upsert(
      entries.map((e) => ({
        normalized_raw_name: e.normalizedRawName,
        clean_name: e.cleanName,
        canonical_key: e.canonicalKey,
        canonical_display_name: e.canonicalDisplayName,
        category: e.category,
        updated_at: new Date().toISOString(),
      })),
      { onConflict: "normalized_raw_name" }
    );
    if (error) {
      this.logger.error("cache_repo_error", {
        operation: "upsertCatalogEntries",
        dbCode: error.code,
        dbMessage: error.message,
      });
    }
  }

  async logAiUsage(input: UsageLogInput): Promise<void> {
    const { error } = await this.client.from("ai_usage_logs").insert({
      user_id: input.userId,
      access_key: input.accessKey,
      extraction_mode: input.extractionMode,
      total_items: input.totalItems,
      catalog_cache_hits: input.catalogCacheHits,
      ai_items_sent: input.aiItemsSent,
      input_tokens: input.inputTokens,
      output_tokens: input.outputTokens,
      latency_ms: input.latencyMs,
      request_id: input.requestId ?? null,
      uf: input.uf ?? null,
      model: input.model ?? null,
      cache_hit: input.cacheHit ?? false,
      client_html_used: input.clientHtmlUsed ?? false,
      has_total_mismatch: input.hasTotalMismatch ?? false,
      status: input.status ?? "success",
      error_code: input.errorCode ?? null,
      stage_timings: input.stageTimings ?? null,
    });
    if (error) {
      this.logger.error("cache_repo_error", {
        operation: "logAiUsage",
        dbCode: error.code,
        dbMessage: error.message,
      });
    }
  }
}
