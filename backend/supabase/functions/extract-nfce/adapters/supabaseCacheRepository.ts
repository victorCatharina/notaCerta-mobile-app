import { createClient, SupabaseClient } from "@supabase/supabase-js";
import { ICacheRepository, ILogger, UsageLogInput } from "../domain/ports.ts";
import {
  CatalogCandidate,
  CatalogEntry,
  coerceCategory,
  DraftItemDTO,
  ExtractionMode,
  normalizeProductName,
  normalizeUnit,
  ReceiptDraftDTO,
} from "../domain/types.ts";
import { NOOP_LOGGER } from "../infrastructure/logger.ts";

export class SupabaseCacheRepository implements ICacheRepository {
  private readonly client: SupabaseClient;
  private readonly publicClient: SupabaseClient;

  constructor(
    supabaseUrl: string,
    serviceRoleKey: string,
    private readonly logger: ILogger = NOOP_LOGGER
  ) {
    this.client = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      db: { schema: "private" },
    });
    this.publicClient = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      db: { schema: "public" },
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
        "normalized_raw_name, clean_name, canonical_key, canonical_display_name, variant_key, variant_display_name, brand, pack_size, pack_unit, gtin_ean, category"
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
        variantKey: row.variant_key ?? null,
        variantDisplayName: row.variant_display_name ?? null,
        brand: row.brand ?? null,
        packSize: row.pack_size != null ? Number(row.pack_size) : null,
        packUnit: row.pack_unit ? normalizeUnit(row.pack_unit) : null,
        gtinEan: row.gtin_ean ?? null,
        category: coerceCategory(row.category),
      });
    }
    return result;
  }

  async getCatalogEntriesByGtin(
    gtins: string[]
  ): Promise<Map<string, CatalogEntry>> {
    const result = new Map<string, CatalogEntry>();
    if (gtins.length === 0) return result;

    const { data, error } = await this.publicClient
      .from("product_variants")
      .select(
        "gtin_ean, variant_key, display_name, brand, pack_size, pack_unit, canonical_products!inner(canonical_key, display_name, category)"
      )
      .in("gtin_ean", gtins);

    if (error) {
      this.logger.error("cache_repo_error", {
        operation: "getCatalogEntriesByGtin",
        dbCode: error.code,
        dbMessage: error.message,
      });
      return result;
    }

    for (const row of (data ?? []) as Array<{
      gtin_ean: string;
      variant_key: string;
      display_name: string;
      brand: string | null;
      pack_size: number | string | null;
      pack_unit: string | null;
      canonical_products:
        | { canonical_key: string; display_name: string; category: string }
        | Array<{ canonical_key: string; display_name: string; category: string }>;
    }>) {
      const cp = Array.isArray(row.canonical_products)
        ? row.canonical_products[0]
        : row.canonical_products;
      if (!cp || !row.gtin_ean) continue;
      result.set(row.gtin_ean, {
        normalizedRawName: normalizeProductName(row.display_name),
        cleanName: row.display_name,
        canonicalKey: cp.canonical_key,
        canonicalDisplayName: cp.display_name,
        variantKey: row.variant_key,
        variantDisplayName: row.display_name,
        brand: row.brand ?? null,
        packSize: row.pack_size != null ? Number(row.pack_size) : null,
        packUnit: row.pack_unit ? normalizeUnit(row.pack_unit) : null,
        gtinEan: row.gtin_ean,
        category: coerceCategory(cp.category),
      });
    }

    return result;
  }

  async findCatalogCandidates(
    normalizedNames: string[],
    limit = 8
  ): Promise<CatalogCandidate[]> {
    if (normalizedNames.length === 0) return [];
    const { data, error } = await this.client.rpc("find_catalog_candidates", {
      p_queries: normalizedNames,
      p_limit: limit,
    });

    if (error) {
      this.logger.error("cache_repo_error", {
        operation: "findCatalogCandidates",
        dbCode: error.code,
        dbMessage: error.message,
      });
      return [];
    }

    return ((data ?? []) as Array<{
      entity_type: "canonical" | "variant";
      canonical_key: string;
      canonical_display_name: string;
      variant_key: string | null;
      variant_display_name: string | null;
      category: string;
      brand: string | null;
      pack_size: number | string | null;
      pack_unit: string | null;
      similarity_score: number;
    }>).map((row) => ({
      entityType: row.entity_type,
      canonicalKey: row.canonical_key,
      canonicalDisplayName: row.canonical_display_name,
      variantKey: row.variant_key ?? null,
      variantDisplayName: row.variant_display_name ?? null,
      category: coerceCategory(row.category),
      brand: row.brand ?? null,
      packSize: row.pack_size != null ? Number(row.pack_size) : null,
      packUnit: row.pack_unit ? normalizeUnit(row.pack_unit) : null,
      similarityScore: Number(row.similarity_score) || 0,
    }));
  }

  async upsertCatalogEntries(entries: CatalogEntry[]): Promise<void> {
    if (entries.length === 0) return;

    const nowIso = new Date().toISOString();
    const canonicalIdByKey = new Map<string, number>();
    const variantIdByKey = new Map<string, number>();

    // Step 1: Upsert Level 1 canonical_products
    const uniqueCanonicals = new Map<string, CatalogEntry>();
    for (const e of entries) {
      if (!uniqueCanonicals.has(e.canonicalKey)) {
        uniqueCanonicals.set(e.canonicalKey, e);
      }
    }

    if (uniqueCanonicals.size > 0) {
      const { data: canonicalRows, error: canonicalErr } = await this.publicClient
        .from("canonical_products")
        .upsert(
          Array.from(uniqueCanonicals.values()).map((e) => ({
            canonical_key: e.canonicalKey,
            display_name: e.canonicalDisplayName,
            category: e.category,
            default_unit: e.packUnit ?? "UN",
            normalized_search: normalizeProductName(e.canonicalDisplayName),
            updated_at: nowIso,
          })),
          { onConflict: "canonical_key" }
        )
        .select("id, canonical_key");

      if (canonicalErr) {
        this.logger.error("cache_repo_error", {
          operation: "upsertCatalogEntries_canonical",
          dbCode: canonicalErr.code,
          dbMessage: canonicalErr.message,
        });
      } else {
        for (const row of canonicalRows ?? []) {
          canonicalIdByKey.set(row.canonical_key, Number(row.id));
        }
      }
    }

    // Step 2: Upsert Level 2 product_variants (only when variantKey is present)
    const uniqueVariants = new Map<string, CatalogEntry>();
    for (const e of entries) {
      if (e.variantKey && canonicalIdByKey.has(e.canonicalKey)) {
        if (!uniqueVariants.has(e.variantKey)) {
          uniqueVariants.set(e.variantKey, e);
        }
      }
    }

    if (uniqueVariants.size > 0) {
      const { data: variantRows, error: variantErr } = await this.publicClient
        .from("product_variants")
        .upsert(
          Array.from(uniqueVariants.values()).map((e) => ({
            canonical_product_id: canonicalIdByKey.get(e.canonicalKey)!,
            variant_key: e.variantKey!,
            display_name: e.variantDisplayName ?? e.cleanName,
            brand: e.brand ?? null,
            pack_size: e.packSize ?? null,
            pack_unit: e.packUnit ?? null,
            ...(e.gtinEan ? { gtin_ean: e.gtinEan } : {}),
            normalized_search: normalizeProductName(
              e.variantDisplayName ?? e.cleanName
            ),
            updated_at: nowIso,
          })),
          { onConflict: "variant_key" }
        )
        .select("id, variant_key");

      if (variantErr) {
        this.logger.error("cache_repo_error", {
          operation: "upsertCatalogEntries_variant",
          dbCode: variantErr.code,
          dbMessage: variantErr.message,
        });
      } else {
        for (const row of variantRows ?? []) {
          variantIdByKey.set(row.variant_key, Number(row.id));
        }
      }
    }

    // Step 3: Upsert private.product_catalog_cache with 2-level metadata
    const { error } = await this.client.from("product_catalog_cache").upsert(
      entries.map((e) => ({
        normalized_raw_name: e.normalizedRawName,
        clean_name: e.cleanName,
        canonical_key: e.canonicalKey,
        canonical_display_name: e.canonicalDisplayName,
        canonical_product_id: canonicalIdByKey.get(e.canonicalKey) ?? null,
        product_variant_id: e.variantKey
          ? variantIdByKey.get(e.variantKey) ?? null
          : null,
        variant_key: e.variantKey ?? null,
        variant_display_name: e.variantDisplayName ?? null,
        brand: e.brand ?? null,
        pack_size: e.packSize ?? null,
        pack_unit: e.packUnit ?? null,
        gtin_ean: e.gtinEan ?? null,
        category: e.category,
        updated_at: nowIso,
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
      gtin_cache_hits: input.gtinCacheHits ?? 0,
      trgm_candidates_used: input.trgmCandidatesUsed ?? 0,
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
