import {
  CatalogMergeSuggestionInput,
  CategoryName,
  CommunityBestOfferDTO,
  CommunityCatalogItemDTO,
  CommunityPriceComparisonDTO,
  GeoFilterParams,
  NearbyPromotionDTO,
  NearbyStoreDTO,
  OcrLabelRequest,
  OcrLabelResponse,
  ReceiptXrayDTO,
  ReportCommunityPriceErrorCode,
  SubmitCommunityReportRequest,
  SubmitCommunityReportResponse,
  VoteObservationResultDTO,
  VoteType,
} from "@notacerta/shared";
import { supabase } from "./client";

export class ReportPriceGatewayError extends Error {
  constructor(
    public readonly code: ReportCommunityPriceErrorCode,
    message: string,
    public readonly medianPrice?: number | null
  ) {
    super(message);
    this.name = "ReportPriceGatewayError";
  }
}

async function parseReportInvokeError(error: unknown): Promise<ReportPriceGatewayError> {
  const errObj = error as { message?: string; context?: unknown } | null;
  const ctx = errObj?.context as
    | {
        clone?: () => { json: () => Promise<unknown> };
        json?: () => Promise<unknown>;
      }
    | undefined;
  if (ctx && (typeof ctx.clone === "function" || typeof ctx.json === "function")) {
    try {
      const payload = (
        typeof ctx.clone === "function"
          ? await ctx.clone().json()
          : await ctx.json!()
      ) as {
        code?: ReportCommunityPriceErrorCode;
        error?: string;
        medianPrice?: number;
      } | null;
      if (payload?.code && payload.error) {
        return new ReportPriceGatewayError(
          payload.code,
          payload.error,
          typeof payload.medianPrice === "number" ? payload.medianPrice : null
        );
      }
    } catch {
      // fall through
    }
  }
  return new ReportPriceGatewayError(
    "INVALID_PAYLOAD",
    errObj?.message || "Falha ao enviar reporte de preço."
  );
}

/**
 * Read-only gateway for Phase 3 community radar, 2-level comparison, catalog,
 * shopping list best offers, and receipt X-Ray RPCs.
 */
export class SupabaseCommunityGateway {
  async getNearbyPromotions(
    geo: GeoFilterParams,
    options?: {
      category?: CategoryName | null;
      limit?: number;
      offset?: number;
    }
  ): Promise<NearbyPromotionDTO[]> {
    const { data, error } = await supabase.rpc("get_nearby_promotions", {
      p_lat: geo.lat ?? null,
      p_lng: geo.lng ?? null,
      p_radius_km: geo.radiusKm,
      p_city: geo.city ?? null,
      p_uf: geo.uf ?? null,
      p_category: options?.category ?? null,
      p_limit: options?.limit ?? 20,
      p_offset: options?.offset ?? 0,
    });
    if (error) {
      throw new Error(error.message);
    }
    return Array.isArray(data) ? (data as NearbyPromotionDTO[]) : [];
  }

  async compareCommunityPrices(
    canonicalKey: string,
    geo: GeoFilterParams,
    options?: {
      variantKey?: string | null;
      level?: "canonical" | "variant";
    }
  ): Promise<CommunityPriceComparisonDTO | null> {
    const { data, error } = await supabase.rpc("compare_community_prices", {
      p_canonical_key: canonicalKey,
      p_variant_key: options?.variantKey ?? null,
      p_level: options?.level ?? "canonical",
      p_lat: geo.lat ?? null,
      p_lng: geo.lng ?? null,
      p_radius_km: geo.radiusKm,
      p_city: geo.city ?? null,
      p_uf: geo.uf ?? null,
    });
    if (error) {
      throw new Error(error.message);
    }
    return (data as CommunityPriceComparisonDTO | null) ?? null;
  }

  async getCommunityCatalog(
    search?: string,
    limit = 30
  ): Promise<CommunityCatalogItemDTO[]> {
    const { data, error } = await supabase.rpc("get_community_catalog", {
      p_search: search?.trim() || null,
      p_limit: limit,
    });
    if (error) {
      throw new Error(error.message);
    }
    return Array.isArray(data) ? (data as CommunityCatalogItemDTO[]) : [];
  }

  async getCommunityBestOffersBatch(
    canonicalKeys: string[],
    geo: GeoFilterParams
  ): Promise<CommunityBestOfferDTO[]> {
    if (canonicalKeys.length === 0) return [];
    const { data, error } = await supabase.rpc(
      "get_community_best_offers_batch",
      {
        p_canonical_keys: canonicalKeys,
        p_lat: geo.lat ?? null,
        p_lng: geo.lng ?? null,
        p_radius_km: geo.radiusKm,
        p_city: geo.city ?? null,
        p_uf: geo.uf ?? null,
      }
    );
    if (error) {
      throw new Error(error.message);
    }
    return Array.isArray(data) ? (data as CommunityBestOfferDTO[]) : [];
  }

  async getReceiptXray(
    accessKey: string,
    geo: GeoFilterParams
  ): Promise<ReceiptXrayDTO | null> {
    const { data, error } = await supabase.rpc("get_receipt_xray", {
      p_access_key: accessKey,
      p_lat: geo.lat ?? null,
      p_lng: geo.lng ?? null,
      p_radius_km: geo.radiusKm,
      p_city: geo.city ?? null,
      p_uf: geo.uf ?? null,
    });
    if (error) {
      throw new Error(error.message);
    }
    return (data as ReceiptXrayDTO | null) ?? null;
  }

  async getNearbyStores(
    geo: GeoFilterParams,
    search?: string,
    limit = 15
  ): Promise<NearbyStoreDTO[]> {
    const { data, error } = await supabase.rpc("get_nearby_stores", {
      p_lat: geo.lat ?? null,
      p_lng: geo.lng ?? null,
      p_radius_km: geo.radiusKm,
      p_search: search?.trim() || null,
      p_limit: limit,
    });
    if (error) {
      throw new Error(error.message);
    }
    return Array.isArray(data) ? (data as NearbyStoreDTO[]) : [];
  }

  async ocrPriceLabel(payload: OcrLabelRequest): Promise<OcrLabelResponse> {
    const { data, error } = await supabase.functions.invoke<OcrLabelResponse>(
      "report-community-price",
      { body: payload }
    );
    if (error) {
      throw await parseReportInvokeError(error);
    }
    if (!data) {
      throw new ReportPriceGatewayError("OCR_FAILED", "Resposta vazia do OCR.");
    }
    return data;
  }

  async submitCommunityPriceReport(
    payload: SubmitCommunityReportRequest
  ): Promise<SubmitCommunityReportResponse> {
    const { data, error } =
      await supabase.functions.invoke<SubmitCommunityReportResponse>(
        "report-community-price",
        { body: payload }
      );
    if (error) {
      throw await parseReportInvokeError(error);
    }
    if (!data) {
      throw new ReportPriceGatewayError(
        "INVALID_PAYLOAD",
        "Resposta vazia ao publicar preço."
      );
    }
    return data;
  }

  async votePriceObservation(
    observationId: number,
    voteType: VoteType
  ): Promise<VoteObservationResultDTO> {
    const { data, error } = await supabase.rpc("vote_price_observation", {
      p_observation_id: observationId,
      p_vote_type: voteType,
    });
    if (error) {
      throw new Error(error.message);
    }
    return data as VoteObservationResultDTO;
  }

  async suggestCatalogMerge(input: CatalogMergeSuggestionInput): Promise<number> {
    const { data, error } = await supabase.rpc("suggest_catalog_merge", {
      p_entity_type: input.entityType,
      p_source_key: input.sourceKey,
      p_target_key: input.targetKey ?? null,
      p_reason: input.reason,
    });
    if (error) {
      throw new Error(error.message);
    }
    return Number(data);
  }
}
