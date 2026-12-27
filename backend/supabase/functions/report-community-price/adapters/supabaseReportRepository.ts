import { createClient, SupabaseClient } from "@supabase/supabase-js";
import { ILogger, IReportRepository } from "../domain/ports.ts";
import {
  ManualObservationInsert,
  normalizeProductName,
  OcrLabelCandidateDTO,
  ProductLookupRecord,
  StoreLookupRecord,
  UnitType,
} from "../domain/types.ts";
import { NOOP_LOGGER } from "../infrastructure/logger.ts";

export class SupabaseReportRepository implements IReportRepository {
  private readonly privateClient: SupabaseClient<any, any, any>;
  private readonly publicClient: SupabaseClient<any, any, any>;

  constructor(
    supabaseUrl: string,
    serviceRoleKey: string,
    private readonly logger: ILogger = NOOP_LOGGER
  ) {
    this.privateClient = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      db: { schema: "private" },
    });
    this.publicClient = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      db: { schema: "public" },
    });
  }

  async getStoreById(storeId: number): Promise<StoreLookupRecord | null> {
    const { data, error } = await this.publicClient
      .from("community_stores")
      .select("id, city, uf")
      .eq("id", storeId)
      .maybeSingle();

    if (error || !data) return null;
    return {
      id: Number(data.id),
      city: data.city ?? null,
      uf: data.uf ?? null,
    };
  }

  async resolveProductByKeys(
    canonicalKey: string,
    variantKey?: string | null
  ): Promise<ProductLookupRecord | null> {
    const { data: cp, error: cpErr } = await this.publicClient
      .from("canonical_products")
      .select("id")
      .eq("canonical_key", canonicalKey.trim())
      .maybeSingle();

    if (cpErr || !cp) return null;
    const canonicalProductId = Number(cp.id);

    let productVariantId: number | null = null;
    if (variantKey && variantKey.trim()) {
      const { data: pv } = await this.publicClient
        .from("product_variants")
        .select("id")
        .eq("canonical_product_id", canonicalProductId)
        .eq("variant_key", variantKey.trim())
        .maybeSingle();
      if (pv) productVariantId = Number(pv.id);
    }

    return { canonicalProductId, productVariantId };
  }

  async getRecentReportCounts(
    userId: string
  ): Promise<{ hourly: number; daily: number }> {
    const [hourlyRes, dailyRes] = await Promise.all([
      this.privateClient.rpc("count_user_manual_reports", {
        p_user_id: userId,
        p_window_hours: 1,
      }),
      this.privateClient.rpc("count_user_manual_reports", {
        p_user_id: userId,
        p_window_hours: 24,
      }),
    ]);

    return {
      hourly: Number(hourlyRes.data ?? 0),
      daily: Number(dailyRes.data ?? 0),
    };
  }

  async getMedianPrice30d(params: {
    storeId: number;
    city: string | null;
    uf: string | null;
    canonicalProductId: number;
    productVariantId: number | null;
    unit: UnitType;
  }): Promise<number | null> {
    const { data, error } = await this.privateClient.rpc(
      "get_product_median_30d",
      {
        p_store_id: params.storeId,
        p_city: params.city,
        p_uf: params.uf,
        p_canonical_product_id: params.canonicalProductId,
        p_product_variant_id: params.productVariantId,
        p_unit: params.unit,
        p_reference_time: new Date().toISOString(),
      }
    );

    if (error || data == null) return null;
    const num = Number(data);
    return Number.isFinite(num) && num > 0 ? num : null;
  }

  async findCatalogCandidates(
    queryText: string,
    limit = 6
  ): Promise<OcrLabelCandidateDTO[]> {
    const normalized = normalizeProductName(queryText);
    if (!normalized) return [];

    const { data, error } = await this.privateClient.rpc(
      "find_catalog_candidates",
      {
        p_queries: [normalized],
        p_limit: limit,
      }
    );

    if (error) {
      this.logger.warn("find_candidates_failed", {
        dbCode: error.code,
        dbMessage: error.message,
      });
      return [];
    }

    return ((data ?? []) as Array<{
      canonical_key: string;
      canonical_display_name: string;
      variant_key: string | null;
      variant_display_name: string | null;
    }>).map((row) => ({
      canonicalKey: row.canonical_key,
      canonicalDisplayName: row.canonical_display_name,
      variantKey: row.variant_key ?? null,
      variantDisplayName: row.variant_display_name ?? null,
    }));
  }

  async insertManualObservation(
    input: ManualObservationInsert
  ): Promise<{ observationId: number; expiresAt: string }> {
    const { data, error } = await this.publicClient
      .from("price_observations")
      .insert({
        community_store_id: input.communityStoreId,
        canonical_product_id: input.canonicalProductId,
        product_variant_id: input.productVariantId,
        unit_price: input.unitPrice,
        unit: input.unit,
        source: "community_report",
        is_promo: input.isPromo,
        promo_discount_pct: input.promoDiscountPct,
        has_label_photo: input.hasLabelPhoto,
        observed_at: input.observedAt,
        expires_at: input.expiresAt,
        status: "active",
      })
      .select("id, expires_at")
      .single();

    if (error || !data) {
      throw new Error(error?.message ?? "Falha ao registrar reporte.");
    }

    const observationId = Number(data.id);
    const { error: auditErr } = await this.privateClient
      .from("price_observation_audit")
      .insert({
        observation_id: observationId,
        contributor_user_id: input.contributorUserId,
        source: "community_report",
      });

    if (auditErr) {
      this.logger.warn("manual_report_audit_failed", {
        dbCode: auditErr.code,
        dbMessage: auditErr.message,
      });
    }

    return {
      observationId,
      expiresAt: data.expires_at,
    };
  }
}
