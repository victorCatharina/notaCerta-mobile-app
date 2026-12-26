import { createClient, SupabaseClient } from "@supabase/supabase-js";
import { ICacheRepository, UsageLogInput } from "../domain/ports.ts";
import {
  CatalogEntry,
  coerceCategory,
  DraftItemDTO,
  ExtractionMode,
  ReceiptDraftDTO,
} from "../domain/types.ts";

export class SupabaseCacheRepository implements ICacheRepository {
  private readonly client: SupabaseClient;

  constructor(supabaseUrl: string, serviceRoleKey: string) {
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

    if (error || !data) return null;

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
    await this.client.from("nfce_extraction_cache").upsert(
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

    if (error || !data) return result;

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
    await this.client.from("product_catalog_cache").upsert(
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
  }

  async logAiUsage(input: UsageLogInput): Promise<void> {
    await this.client.from("ai_usage_logs").insert({
      user_id: input.userId,
      access_key: input.accessKey,
      extraction_mode: input.extractionMode,
      total_items: input.totalItems,
      catalog_cache_hits: input.catalogCacheHits,
      ai_items_sent: input.aiItemsSent,
      input_tokens: input.inputTokens,
      output_tokens: input.outputTokens,
      latency_ms: input.latencyMs,
    });
  }
}
