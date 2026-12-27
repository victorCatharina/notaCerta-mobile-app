import { createClient, SupabaseClient } from "@supabase/supabase-js";
import {
  ICommunityIngestionRepository,
  ILogger,
  MedianLookupParams,
  ResolvedCatalogIds,
  SaveObservationsParams,
  UpsertCommunityStoreInput,
} from "../domain/ports.ts";
import {
  CommunityStoreRecord,
  ConsolidatedObservation,
  GeocodedCoordinates,
  normalizeProductName,
} from "../domain/types.ts";
import { NOOP_LOGGER } from "../infrastructure/logger.ts";

export class SupabaseCommunityRepository implements ICommunityIngestionRepository {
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

  async getUserSharePreference(userId: string): Promise<boolean> {
    const { data, error } = await this.publicClient
      .from("profiles")
      .select("share_prices_anonymously")
      .eq("id", userId)
      .maybeSingle();

    if (error) {
      this.logger.warn("get_share_pref_failed", {
        dbCode: error.code,
        dbMessage: error.message,
      });
      // Default to true only when profile row exists with default; safe fail-closed on unexpected read error
      return false;
    }

    if (!data) return true;
    return data.share_prices_anonymously !== false;
  }

  async hasReceiptHash(receiptHash: string): Promise<boolean> {
    const { data, error } = await this.privateClient
      .from("ingested_receipt_hashes")
      .select("receipt_hash")
      .eq("receipt_hash", receiptHash)
      .maybeSingle();

    if (error) {
      this.logger.error("has_receipt_hash_failed", {
        dbCode: error.code,
        dbMessage: error.message,
      });
      throw new Error(error.message);
    }

    return Boolean(data);
  }

  async upsertCommunityStore(
    input: UpsertCommunityStoreInput
  ): Promise<CommunityStoreRecord> {
    const { data: existing, error: selectErr } = await this.publicClient
      .from("community_stores")
      .select("id, cnpj, display_name, city, uf, geocode_status")
      .eq("cnpj", input.cnpj)
      .maybeSingle();

    if (selectErr) {
      this.logger.error("upsert_store_select_failed", {
        dbCode: selectErr.code,
        dbMessage: selectErr.message,
      });
      throw new Error(selectErr.message);
    }

    if (existing) {
      return {
        id: Number(existing.id),
        cnpj: existing.cnpj,
        displayName: existing.display_name,
        city: existing.city ?? null,
        uf: existing.uf ?? null,
        geocodeStatus: existing.geocode_status as CommunityStoreRecord["geocodeStatus"],
      };
    }

    const { data: inserted, error: insertErr } = await this.publicClient
      .from("community_stores")
      .insert({
        cnpj: input.cnpj,
        legal_name: input.legalName,
        display_name: input.displayName,
        address_raw: input.address?.raw ?? null,
        street: input.address?.street ?? null,
        neighborhood: input.address?.neighborhood ?? null,
        city: input.address?.city ?? null,
        uf: input.address?.uf ?? null,
        postal_code: input.address?.postalCode ?? null,
        geocode_status: "pending",
      })
      .select("id, cnpj, display_name, city, uf, geocode_status")
      .single();

    if (insertErr || !inserted) {
      // Handle race condition where another request inserted the same CNPJ
      const { data: raced } = await this.publicClient
        .from("community_stores")
        .select("id, cnpj, display_name, city, uf, geocode_status")
        .eq("cnpj", input.cnpj)
        .maybeSingle();
      if (raced) {
        return {
          id: Number(raced.id),
          cnpj: raced.cnpj,
          displayName: raced.display_name,
          city: raced.city ?? null,
          uf: raced.uf ?? null,
          geocodeStatus: raced.geocode_status as CommunityStoreRecord["geocodeStatus"],
        };
      }
      throw new Error(insertErr?.message ?? "Failed to upsert community store.");
    }

    return {
      id: Number(inserted.id),
      cnpj: inserted.cnpj,
      displayName: inserted.display_name,
      city: inserted.city ?? null,
      uf: inserted.uf ?? null,
      geocodeStatus: inserted.geocode_status as CommunityStoreRecord["geocodeStatus"],
    };
  }

  async updateStoreGeocode(
    storeId: number,
    coords: GeocodedCoordinates | null,
    status: "ok" | "failed"
  ): Promise<void> {
    const { error } = await this.privateClient.rpc(
      "set_community_store_geocode",
      {
        p_store_id: storeId,
        p_lat: coords?.lat ?? null,
        p_lng: coords?.lng ?? null,
        p_status: status,
      }
    );
    if (error) {
      this.logger.warn("set_store_geocode_failed", {
        storeId,
        dbCode: error.code,
        dbMessage: error.message,
      });
    }
  }

  async ensureCatalogProducts(
    items: ConsolidatedObservation[]
  ): Promise<Map<string, ResolvedCatalogIds>> {
    const result = new Map<string, ResolvedCatalogIds>();
    if (items.length === 0) return result;

    const nowIso = new Date().toISOString();

    const uniqueCanonicals = new Map<string, ConsolidatedObservation>();
    for (const item of items) {
      if (!uniqueCanonicals.has(item.canonicalKey)) {
        uniqueCanonicals.set(item.canonicalKey, item);
      }
    }

    const canonicalIdByKey = new Map<string, number>();
    const { data: canonicalRows, error: canonicalErr } = await this.publicClient
      .from("canonical_products")
      .upsert(
        Array.from(uniqueCanonicals.values()).map((it) => ({
          canonical_key: it.canonicalKey,
          display_name: it.canonicalDisplayName,
          category: it.category,
          default_unit: it.unit,
          normalized_search: normalizeProductName(it.canonicalDisplayName),
          updated_at: nowIso,
        })),
        { onConflict: "canonical_key" }
      )
      .select("id, canonical_key");

    if (canonicalErr) {
      throw new Error(canonicalErr.message);
    }

    for (const row of canonicalRows ?? []) {
      canonicalIdByKey.set(row.canonical_key, Number(row.id));
    }

    const variantIdByKey = new Map<string, number>();
    const uniqueVariants = new Map<string, ConsolidatedObservation>();
    for (const item of items) {
      if (item.variantKey && canonicalIdByKey.has(item.canonicalKey)) {
        if (!uniqueVariants.has(item.variantKey)) {
          uniqueVariants.set(item.variantKey, item);
        }
      }
    }

    if (uniqueVariants.size > 0) {
      // Avoid unique gtin_ean collisions against pre-existing variants
      const gtins = Array.from(uniqueVariants.values())
        .map((v) => v.gtinEan)
        .filter((g): g is string => Boolean(g));
      const takenGtins = new Map<string, string>();
      if (gtins.length > 0) {
        const { data: existingGtins } = await this.publicClient
          .from("product_variants")
          .select("gtin_ean, variant_key")
          .in("gtin_ean", gtins);
        for (const row of existingGtins ?? []) {
          if (row.gtin_ean) {
            takenGtins.set(row.gtin_ean, row.variant_key);
          }
        }
      }

      const { data: variantRows, error: variantErr } = await this.publicClient
        .from("product_variants")
        .upsert(
          Array.from(uniqueVariants.values()).map((it) => {
            const owner = it.gtinEan ? takenGtins.get(it.gtinEan) : undefined;
            const allowGtin =
              Boolean(it.gtinEan) && (!owner || owner === it.variantKey);
            return {
              canonical_product_id: canonicalIdByKey.get(it.canonicalKey)!,
              variant_key: it.variantKey!,
              display_name: it.variantDisplayName ?? it.canonicalDisplayName,
              brand: it.brand,
              pack_size: it.packSize,
              pack_unit: it.packUnit,
              ...(allowGtin ? { gtin_ean: it.gtinEan } : {}),
              normalized_search: normalizeProductName(
                it.variantDisplayName ?? it.canonicalDisplayName
              ),
              updated_at: nowIso,
            };
          }),
          { onConflict: "variant_key" }
        )
        .select("id, variant_key");

      if (variantErr) {
        this.logger.warn("ensure_catalog_variants_failed", {
          dbCode: variantErr.code,
          dbMessage: variantErr.message,
        });
      } else {
        for (const row of variantRows ?? []) {
          variantIdByKey.set(row.variant_key, Number(row.id));
        }
      }
    }

    for (const item of items) {
      const canonicalProductId = canonicalIdByKey.get(item.canonicalKey);
      if (!canonicalProductId) continue;
      const productVariantId = item.variantKey
        ? variantIdByKey.get(item.variantKey) ?? null
        : null;
      const mapKey = `${item.canonicalKey}::${item.variantKey ?? ""}::${item.unit}`;
      result.set(mapKey, { canonicalProductId, productVariantId });
    }

    return result;
  }

  async getMedianPrice30d(params: MedianLookupParams): Promise<number | null> {
    const { data, error } = await this.privateClient.rpc(
      "get_product_median_30d",
      {
        p_store_id: params.storeId,
        p_city: params.city,
        p_uf: params.uf,
        p_canonical_product_id: params.canonicalProductId,
        p_product_variant_id: params.productVariantId,
        p_unit: params.unit,
        p_reference_time: params.referenceTimeIso,
      }
    );

    if (error) {
      this.logger.warn("get_median_30d_failed", {
        dbCode: error.code,
        dbMessage: error.message,
      });
      return null;
    }

    if (data == null) return null;
    const num = Number(data);
    return Number.isFinite(num) && num > 0 ? num : null;
  }

  async saveObservationsAtomically(
    params: SaveObservationsParams
  ): Promise<number> {
    const { error: hashErr } = await this.privateClient
      .from("ingested_receipt_hashes")
      .insert({
        receipt_hash: params.receiptHash,
        community_store_id: params.communityStoreId,
      });

    if (hashErr) {
      if (hashErr.code === "23505") {
        return 0;
      }
      throw new Error(hashErr.message);
    }

    if (params.observations.length === 0) {
      return 0;
    }

    const { data: insertedRows, error: obsErr } = await this.publicClient
      .from("price_observations")
      .insert(
        params.observations.map((o) => ({
          community_store_id: o.communityStoreId,
          canonical_product_id: o.canonicalProductId,
          product_variant_id: o.productVariantId,
          unit_price: o.unitPrice,
          unit: o.unit,
          source: o.source,
          is_promo: o.isPromo,
          promo_discount_pct: o.promoDiscountPct,
          has_label_photo: o.hasLabelPhoto,
          observed_at: o.observedAt,
          expires_at: o.expiresAt,
          status: "active",
        }))
      )
      .select("id");

    if (obsErr || !insertedRows) {
      await this.privateClient
        .from("ingested_receipt_hashes")
        .delete()
        .eq("receipt_hash", params.receiptHash);
      throw new Error(obsErr?.message ?? "Failed to insert price observations.");
    }

    const { error: auditErr } = await this.privateClient
      .from("price_observation_audit")
      .insert(
        insertedRows.map((row) => ({
          observation_id: Number(row.id),
          contributor_user_id: params.contributorUserId,
          source: "verified_nfce",
        }))
      );

    if (auditErr) {
      this.logger.warn("price_observation_audit_insert_failed", {
        dbCode: auditErr.code,
        dbMessage: auditErr.message,
      });
    }

    return insertedRows.length;
  }
}
