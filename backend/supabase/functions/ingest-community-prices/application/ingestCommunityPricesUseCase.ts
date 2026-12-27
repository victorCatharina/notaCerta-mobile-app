import {
  ICommunityIngestionRepository,
  IGeocoder,
  ILogger,
} from "../domain/ports.ts";
import {
  computePromoMetrics,
  computeReceiptHashHmac,
  consolidateItemsForCommunity,
  formatCnpj,
  IngestCommunityPricesRequest,
  IngestCommunityPricesResponse,
  IngestDomainError,
  ObservationInsertRecord,
  truncateToHourIso,
} from "../domain/types.ts";
import { NOOP_LOGGER } from "../infrastructure/logger.ts";

const FOURTEEN_DAYS_MS = 14 * 24 * 60 * 60 * 1000;

export interface IngestCommunityPricesCommand {
  userId: string | null;
  payload: IngestCommunityPricesRequest;
}

export class IngestCommunityPricesUseCase {
  constructor(
    private readonly repo: ICommunityIngestionRepository,
    private readonly geocoder: IGeocoder,
    private readonly hashPepper: string,
    private readonly logger: ILogger = NOOP_LOGGER
  ) {}

  async execute(
    command: IngestCommunityPricesCommand
  ): Promise<IngestCommunityPricesResponse> {
    if (!command.userId) {
      throw new IngestDomainError(
        "UNAUTHORIZED",
        401,
        "Autenticação obrigatória para contribuir preços."
      );
    }

    const { payload } = command;
    const accessKeyDigits = (payload.accessKey ?? "").replace(/\D/g, "");
    if (accessKeyDigits.length !== 44) {
      throw new IngestDomainError(
        "INVALID_PAYLOAD",
        400,
        "Chave de acesso NFC-e inválida para ingestão comunitária."
      );
    }

    const cnpjDigits = (payload.cnpj ?? "").replace(/\D/g, "");
    if (cnpjDigits.length !== 14) {
      throw new IngestDomainError(
        "INVALID_PAYLOAD",
        400,
        "CNPJ do estabelecimento inválido."
      );
    }

    if (!Array.isArray(payload.items) || payload.items.length === 0) {
      throw new IngestDomainError(
        "INVALID_PAYLOAD",
        400,
        "A nota precisa conter ao menos um item."
      );
    }

    // 1. Respect LGPD opt-out preference before any hashing or writes
    const shareAllowed = await this.repo.getUserSharePreference(command.userId);
    if (!shareAllowed) {
      this.logger.info("ingestion_skipped_opt_out");
      return {
        status: "opted_out",
        observationsCreated: 0,
        promosDetected: 0,
      };
    }

    // 2. Deduplicate by keyed HMAC-SHA256 hash of accessKey (zero plaintext key stored)
    const receiptHash = await computeReceiptHashHmac(
      this.hashPepper,
      accessKeyDigits
    );
    const alreadyIngested = await this.repo.hasReceiptHash(receiptHash);
    if (alreadyIngested) {
      this.logger.info("ingestion_skipped_duplicate");
      return {
        status: "duplicate_receipt",
        observationsCreated: 0,
        promosDetected: 0,
      };
    }

    // 3. Upsert global community store & geocode once per CNPJ
    const formattedCnpj = formatCnpj(cnpjDigits);
    const cleanStoreName = payload.storeName?.trim() || "Estabelecimento";
    const displayName = cleanStoreName.split(/\s+/).slice(0, 3).join(" ");

    const store = await this.repo.upsertCommunityStore({
      cnpj: formattedCnpj,
      legalName: cleanStoreName,
      displayName,
      address: payload.storeAddress ?? null,
    });

    let storeGeocodeStatus = store.geocodeStatus;
    if (store.geocodeStatus === "pending" && payload.storeAddress?.raw) {
      const coords = await this.geocoder.geocode(payload.storeAddress);
      storeGeocodeStatus = coords ? "ok" : "failed";
      await this.repo.updateStoreGeocode(store.id, coords, storeGeocodeStatus);
    }

    // 4. Consolidate repeated items by weighted-average effective unit price
    const consolidated = consolidateItemsForCommunity(payload.items);
    if (consolidated.length === 0) {
      return {
        status: "ingested",
        observationsCreated: 0,
        promosDetected: 0,
        storeGeocodeStatus,
      };
    }

    // 5. Ensure 2-level catalog rows exist
    const resolvedIds = await this.repo.ensureCatalogProducts(consolidated);

    // 6. Truncate observedAt to the full hour (prevents basket correlation)
    const observedAt = truncateToHourIso(payload.purchasedAt);
    const expiresAt = new Date(
      new Date(observedAt).getTime() + FOURTEEN_DAYS_MS
    ).toISOString();

    const observations: ObservationInsertRecord[] = [];
    let promosDetected = 0;

    for (const item of consolidated) {
      const mapKey = `${item.canonicalKey}::${item.variantKey ?? ""}::${item.unit}`;
      const ids = resolvedIds.get(mapKey);
      if (!ids) continue;

      const median30d = await this.repo.getMedianPrice30d({
        storeId: store.id,
        city: store.city ?? payload.storeAddress?.city ?? null,
        uf: store.uf ?? payload.storeAddress?.uf ?? null,
        canonicalProductId: ids.canonicalProductId,
        productVariantId: ids.productVariantId,
        unit: item.unit,
        referenceTimeIso: observedAt,
      });

      const promo = computePromoMetrics(item.effectiveUnitPrice, median30d);
      if (promo.isPromo) promosDetected += 1;

      observations.push({
        communityStoreId: store.id,
        canonicalProductId: ids.canonicalProductId,
        productVariantId: ids.productVariantId,
        unitPrice: item.effectiveUnitPrice,
        unit: item.unit,
        source: "verified_nfce",
        isPromo: promo.isPromo,
        promoDiscountPct: promo.promoDiscountPct,
        hasLabelPhoto: false,
        observedAt,
        expiresAt,
      });
    }

    const observationsCreated = await this.repo.saveObservationsAtomically({
      receiptHash,
      communityStoreId: store.id,
      contributorUserId: command.userId,
      observations,
    });

    if (observationsCreated === 0 && observations.length > 0) {
      return {
        status: "duplicate_receipt",
        observationsCreated: 0,
        promosDetected: 0,
        storeGeocodeStatus,
      };
    }

    return {
      status: "ingested",
      observationsCreated,
      promosDetected,
      storeGeocodeStatus,
    };
  }
}
