import {
  AvailablePeriod,
  CommunityStoreSummary,
  ContributionImpactDTO,
  DEFAULT_USER_PRIVACY_PREFERENCES,
  extractYearMonthFromIso,
  IngestCommunityPricesRequest,
  IngestCommunityPricesResponse,
  PullUserReceiptsResult,
  RadiusKm,
  Receipt,
  ReceiptItem,
  ShoppingListItem,
  Store,
  UserPrivacyPreferences,
} from "@notacerta/shared";
import { supabase } from "./client";

/**
 * Syncs locally confirmed receipts, deletions, pull-sync bundles, privacy preferences,
 * favorite community stores, and anonymous community price ingestion with Supabase.
 */
export class SupabaseSyncAdapter {
  async syncReceipt(
    userId: string,
    store: Store,
    receipt: Receipt,
    items: ReceiptItem[]
  ): Promise<void> {
    const { data: storeRow, error: storeErr } = await supabase
      .from("stores")
      .upsert(
        {
          user_id: userId,
          cnpj: store.cnpj,
          name: store.name,
          short_name: store.shortName,
        },
        { onConflict: "user_id,cnpj" }
      )
      .select("id")
      .single();

    if (storeErr || !storeRow) {
      throw new Error(storeErr?.message ?? "Erro ao sincronizar estabelecimento.");
    }

    const nowIso = new Date().toISOString();
    const { data: receiptRow, error: recErr } = await supabase
      .from("receipts")
      .upsert(
        {
          user_id: userId,
          store_id: storeRow.id,
          access_key: receipt.accessKey,
          purchased_at: receipt.purchasedAt,
          purchased_year_month: extractYearMonthFromIso(receipt.purchasedAt),
          subtotal_amount: receipt.subtotalAmount,
          discount_amount: receipt.discountAmount,
          total_amount: receipt.totalAmount,
          item_count: receipt.itemCount,
          source: receipt.source,
          extraction_mode: receipt.extractionMode,
          updated_at: receipt.updatedAt || nowIso,
          deleted_at: null,
        },
        { onConflict: "user_id,access_key" }
      )
      .select("id")
      .single();

    if (recErr || !receiptRow) {
      throw new Error(recErr?.message ?? "Erro ao sincronizar nota fiscal.");
    }

    const { error: delErr } = await supabase
      .from("receipt_items")
      .delete()
      .eq("receipt_id", receiptRow.id);
    if (delErr) {
      throw new Error(delErr.message);
    }

    if (items.length > 0) {
      const { error: itemsErr } = await supabase.from("receipt_items").insert(
        items.map((it) => ({
          user_id: userId,
          receipt_id: receiptRow.id,
          raw_name: it.rawName,
          clean_name: it.cleanName,
          normalized_name: it.normalizedName,
          canonical_key: it.canonicalKey,
          canonical_display_name: it.canonicalDisplayName,
          variant_key: it.variantKey ?? null,
          variant_display_name: it.variantDisplayName ?? null,
          brand: it.brand ?? null,
          pack_size: it.packSize ?? null,
          pack_unit: it.packUnit ?? null,
          gtin_ean: it.gtinEan ?? null,
          line_discount: it.lineDiscount ?? 0,
          category: it.category,
          quantity: it.quantity,
          unit: it.unit,
          unit_price: it.unitPrice,
          total_price: it.totalPrice,
          line_index: it.lineIndex,
        }))
      );
      if (itemsErr) throw new Error(itemsErr.message);
    }
  }

  async deleteReceipt(accessKey: string): Promise<void> {
    const { error } = await supabase.rpc("delete_user_receipt", {
      p_access_key: accessKey,
    });
    if (error) {
      throw new Error(error.message);
    }
  }

  async pullReceiptsSince(since: string | null): Promise<PullUserReceiptsResult> {
    const { data, error } = await supabase.rpc("pull_user_receipts_since", {
      p_since: since,
    });
    if (error) {
      throw new Error(error.message);
    }
    const payload = data as PullUserReceiptsResult | null;
    if (!payload) {
      return { serverTime: new Date().toISOString(), receipts: [] };
    }
    return {
      serverTime: payload.serverTime || new Date().toISOString(),
      receipts: Array.isArray(payload.receipts) ? payload.receipts : [],
    };
  }

  async ingestCommunityPrices(
    payload: IngestCommunityPricesRequest
  ): Promise<IngestCommunityPricesResponse> {
    const { data, error } = await supabase.functions.invoke<IngestCommunityPricesResponse>(
      "ingest-community-prices",
      { body: payload }
    );
    if (error) {
      throw new Error(error.message || "Falha ao contribuir preços anonimamente.");
    }
    if (!data) {
      throw new Error("Resposta vazia da ingestão comunitária.");
    }
    return data;
  }

  async getUserPreferences(userId: string): Promise<UserPrivacyPreferences> {
    const { data, error } = await supabase
      .from("profiles")
      .select(
        "share_prices_anonymously, preferred_radius_km, preferred_city, preferred_uf, preferred_neighborhood"
      )
      .eq("id", userId)
      .maybeSingle();

    if (error || !data) {
      return { ...DEFAULT_USER_PRIVACY_PREFERENCES };
    }

    const rawRadius = Number(data.preferred_radius_km);
    const preferredRadiusKm: RadiusKm =
      rawRadius === 3 || rawRadius === 10 ? rawRadius : 5;

    return {
      sharePricesAnonymously: data.share_prices_anonymously !== false,
      preferredRadiusKm,
      preferredCity: data.preferred_city ?? null,
      preferredUf: data.preferred_uf ?? null,
      preferredNeighborhood: data.preferred_neighborhood ?? null,
    };
  }

  async updateUserPreferences(
    userId: string,
    prefs: UserPrivacyPreferences
  ): Promise<void> {
    const { error } = await supabase
      .from("profiles")
      .update({
        share_prices_anonymously: prefs.sharePricesAnonymously,
        preferred_radius_km: prefs.preferredRadiusKm,
        preferred_city: prefs.preferredCity?.trim() || null,
        preferred_uf: prefs.preferredUf?.trim().toUpperCase() || null,
        preferred_neighborhood: prefs.preferredNeighborhood?.trim() || null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", userId);

    if (error) {
      throw new Error(error.message);
    }
  }

  async getMyContributionImpact(): Promise<ContributionImpactDTO> {
    const { data, error } = await supabase.rpc("get_my_contribution_impact");
    if (error) {
      throw new Error(error.message);
    }
    const row = (Array.isArray(data) ? data[0] : data) as
      | {
          nfce_observations_count?: number | string;
          manual_reports_count?: number | string;
          total_confirmations_received?: number | string;
        }
      | null;
    return {
      nfceObservationsCount: Number(row?.nfce_observations_count ?? 0),
      manualReportsCount: Number(row?.manual_reports_count ?? 0),
      totalConfirmationsReceived: Number(row?.total_confirmations_received ?? 0),
    };
  }

  async getFavoriteStores(userId: string): Promise<CommunityStoreSummary[]> {
    const { data, error } = await supabase
      .from("user_favorite_stores")
      .select(
        "community_stores!inner(id, cnpj, display_name, neighborhood, city, uf)"
      )
      .eq("user_id", userId);

    if (error) {
      throw new Error(error.message);
    }

    return ((data ?? []) as Array<{
      community_stores:
        | {
            id: number;
            cnpj: string;
            display_name: string;
            neighborhood: string | null;
            city: string | null;
            uf: string | null;
          }
        | Array<{
            id: number;
            cnpj: string;
            display_name: string;
            neighborhood: string | null;
            city: string | null;
            uf: string | null;
          }>;
    }>)
      .map((row) =>
        Array.isArray(row.community_stores)
          ? row.community_stores[0]
          : row.community_stores
      )
      .filter((s): s is NonNullable<typeof s> => Boolean(s))
      .map((s) => ({
        id: Number(s.id),
        cnpj: s.cnpj,
        displayName: s.display_name,
        neighborhood: s.neighborhood ?? null,
        city: s.city ?? null,
        uf: s.uf ?? null,
      }));
  }

  async searchCommunityStores(query: string): Promise<CommunityStoreSummary[]> {
    const q = query.trim();
    let req = supabase
      .from("community_stores")
      .select("id, cnpj, display_name, neighborhood, city, uf")
      .order("display_name", { ascending: true })
      .limit(15);

    if (q) {
      req = req.or(`display_name.ilike.%${q}%,city.ilike.%${q}%,cnpj.ilike.%${q}%`);
    }

    const { data, error } = await req;
    if (error) {
      throw new Error(error.message);
    }

    return (data ?? []).map((s) => ({
      id: Number(s.id),
      cnpj: s.cnpj,
      displayName: s.display_name,
      neighborhood: s.neighborhood ?? null,
      city: s.city ?? null,
      uf: s.uf ?? null,
    }));
  }

  async addFavoriteStore(userId: string, storeId: number): Promise<void> {
    const { error } = await supabase.from("user_favorite_stores").upsert(
      { user_id: userId, community_store_id: storeId },
      { onConflict: "user_id,community_store_id" }
    );
    if (error) {
      throw new Error(error.message);
    }
  }

  async removeFavoriteStore(userId: string, storeId: number): Promise<void> {
    const { error } = await supabase
      .from("user_favorite_stores")
      .delete()
      .eq("user_id", userId)
      .eq("community_store_id", storeId);
    if (error) {
      throw new Error(error.message);
    }
  }

  async getAvailablePeriods(): Promise<AvailablePeriod[]> {
    const { data, error } = await supabase.rpc("get_available_receipt_periods");
    if (error) {
      throw new Error(error.message);
    }
    const rows = (data ?? []) as Array<{
      year_month: string;
      year: number;
      month: number;
      receipt_count: number;
      total_amount: number | string;
    }>;
    return rows.map((row) => ({
      yearMonth: row.year_month,
      year: Number(row.year),
      month: Number(row.month),
      receiptCount: Number(row.receipt_count),
      totalAmount: Number(row.total_amount),
    }));
  }

  async syncShoppingItem(userId: string, item: ShoppingListItem): Promise<void> {
    const { error } = await supabase.from("shopping_list_items").insert({
      user_id: userId,
      canonical_key: item.canonicalKey,
      label: item.label,
      quantity: item.quantity,
      unit: item.unit,
      checked: item.checked,
    });
    if (error) {
      throw new Error(error.message);
    }
  }
}
