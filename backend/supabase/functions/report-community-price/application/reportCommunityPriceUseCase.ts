import {
  ILabelOcrEnricher,
  ILogger,
  IReportRepository,
} from "../domain/ports.ts";
import {
  checkPriceOutlier,
  computePromoDiscountPct,
  normalizeUnit,
  OcrLabelRequest,
  OcrLabelResponse,
  ReportDomainError,
  SubmitCommunityReportRequest,
  SubmitCommunityReportResponse,
} from "../domain/types.ts";
import { NOOP_LOGGER } from "../infrastructure/logger.ts";

const MAX_IMAGE_BASE64_LENGTH = 4_500_000;
const HOURLY_REPORT_LIMIT = 15;
const DAILY_REPORT_LIMIT = 40;
const TTL_48H_MS = 48 * 60 * 60 * 1000;
const TTL_72H_MS = 72 * 60 * 60 * 1000;

export class ReportCommunityPriceUseCase {
  constructor(
    private readonly repo: IReportRepository,
    private readonly labelOcr: ILabelOcrEnricher,
    private readonly logger: ILogger = NOOP_LOGGER
  ) {}

  async executeOcr(command: {
    userId: string | null;
    payload: OcrLabelRequest;
  }): Promise<OcrLabelResponse> {
    if (!command.userId) {
      throw new ReportDomainError(
        "UNAUTHORIZED",
        401,
        "Autenticação obrigatória para ler etiquetas."
      );
    }

    const base64 = (command.payload.imageBase64 ?? "").trim();
    if (!base64 || base64.length > MAX_IMAGE_BASE64_LENGTH) {
      throw new ReportDomainError(
        "INVALID_PAYLOAD",
        400,
        "Imagem da etiqueta ausente ou acima do tamanho permitido."
      );
    }

    const rawOcr = await this.labelOcr.extractFromLabelImage(
      base64,
      command.payload.mimeType
    );

    const matchedCandidates = rawOcr.detectedProductName
      ? await this.repo.findCatalogCandidates(rawOcr.detectedProductName, 6)
      : [];

    return {
      ...rawOcr,
      matchedCandidates,
    };
  }

  async executeSubmit(command: {
    userId: string | null;
    payload: SubmitCommunityReportRequest;
  }): Promise<SubmitCommunityReportResponse> {
    if (!command.userId) {
      throw new ReportDomainError(
        "UNAUTHORIZED",
        401,
        "Autenticação obrigatória para reportar preços."
      );
    }

    const { payload } = command;
    const unitPrice = Number(payload.unitPrice);
    if (!Number.isFinite(unitPrice) || unitPrice <= 0) {
      throw new ReportDomainError(
        "INVALID_PAYLOAD",
        400,
        "Informe um preço unitário válido maior que zero."
      );
    }

    if (!payload.communityStoreId || !Number.isFinite(payload.communityStoreId)) {
      throw new ReportDomainError(
        "INVALID_STORE",
        400,
        "Selecione um estabelecimento válido."
      );
    }

    const canonicalKey = (payload.canonicalKey ?? "").trim();
    if (!canonicalKey) {
      throw new ReportDomainError(
        "INVALID_PRODUCT",
        400,
        "Selecione um produto do catálogo."
      );
    }

    // 1. Rate-limit check (15/hour, 40/day)
    const counts = await this.repo.getRecentReportCounts(command.userId);
    if (
      counts.hourly >= HOURLY_REPORT_LIMIT ||
      counts.daily >= DAILY_REPORT_LIMIT
    ) {
      this.logger.warn("manual_report_rate_limited", counts);
      throw new ReportDomainError(
        "RATE_LIMIT_EXCEEDED",
        429,
        "Limite de reportes temporariamente atingido. Tente novamente mais tarde."
      );
    }

    // 2. Verify store and product exist
    const store = await this.repo.getStoreById(payload.communityStoreId);
    if (!store) {
      throw new ReportDomainError(
        "INVALID_STORE",
        404,
        "Estabelecimento não encontrado."
      );
    }

    const product = await this.repo.resolveProductByKeys(
      canonicalKey,
      payload.variantKey
    );
    if (!product) {
      throw new ReportDomainError(
        "INVALID_PRODUCT",
        404,
        "Produto não encontrado no catálogo."
      );
    }

    // 3. Outlier check (>3x or <0.25x of 30d median)
    const unit = normalizeUnit(payload.unit);
    const median30d = await this.repo.getMedianPrice30d({
      storeId: store.id,
      city: store.city,
      uf: store.uf,
      canonicalProductId: product.canonicalProductId,
      productVariantId: product.productVariantId,
      unit,
    });

    const outlier = checkPriceOutlier(unitPrice, median30d);
    if (
      outlier.isOutlier &&
      !payload.confirmOutlier &&
      !payload.hasLabelPhoto
    ) {
      throw new ReportDomainError(
        "OUTLIER_CONFIRMATION_REQUIRED",
        422,
        `Preço muito distante da mediana recente (R$ ${median30d!.toFixed(2).replace(".", ",")}). Confirme o valor ou anexe foto da etiqueta.`,
        { medianPrice: median30d, ratio: outlier.ratio, reason: outlier.reason }
      );
    }

    // 4. TTL: 72h with label photo, 48h without photo
    const nowMs = Date.now();
    const observedAt = new Date(nowMs).toISOString();
    const ttlMs = payload.hasLabelPhoto ? TTL_72H_MS : TTL_48H_MS;
    const expiresAt = new Date(nowMs + ttlMs).toISOString();

    const promoDiscountPct = payload.isPromo
      ? computePromoDiscountPct(unitPrice, median30d)
      : null;

    const inserted = await this.repo.insertManualObservation({
      communityStoreId: store.id,
      canonicalProductId: product.canonicalProductId,
      productVariantId: product.productVariantId,
      unitPrice: Math.round((unitPrice + Number.EPSILON) * 100) / 100,
      unit,
      isPromo: Boolean(payload.isPromo),
      promoDiscountPct,
      hasLabelPhoto: Boolean(payload.hasLabelPhoto),
      observedAt,
      expiresAt,
      contributorUserId: command.userId,
    });

    return {
      observationId: inserted.observationId,
      status: "active",
      expiresAt: inserted.expiresAt,
    };
  }
}
