import {
  IAiEnricher,
  ICacheRepository,
  IHtmlParserRegistry,
  ILogger,
  ISefazFetcher,
  StageTimings,
  UsageLogInput,
} from "../domain/ports.ts";
import {
  MAX_CLIENT_HTML_LENGTH,
  validateSefazHtml,
} from "../domain/sefazHtmlGuard.ts";
import {
  CatalogEntry,
  DraftItemDTO,
  ExtractNfceResponse,
  ExtractionMode,
  extractQrTarget,
  NfceDomainError,
  normalizeProductName,
  ReceiptDraftDTO,
} from "../domain/types.ts";
import { NOOP_LOGGER } from "../infrastructure/logger.ts";

export interface ExtractNfceCommand {
  qrPayload: string;
  forceRefresh?: boolean;
  userId: string | null;
  clientHtml?: string;
  requestId?: string;
}

export class ExtractNfceUseCase {
  constructor(
    private readonly sefazFetcher: ISefazFetcher,
    private readonly parserRegistry: IHtmlParserRegistry,
    private readonly aiEnricher: IAiEnricher,
    private readonly cacheRepo: ICacheRepository,
    private readonly logger: ILogger = NOOP_LOGGER,
  ) {}

  async checkCache(
    qrPayload: string,
    requestId?: string,
  ): Promise<ExtractNfceResponse | null> {
    const target = extractQrTarget(qrPayload);
    if (!target.accessKey) {
      return null;
    }

    const cached = await this.cacheRepo.getReceiptByAccessKey(target.accessKey);
    if (!cached) {
      return null;
    }

    return {
      draft: cached.draft,
      meta: {
        cacheHit: true,
        extractionMode: cached.extractionMode,
        aiItemsEnriched: 0,
        catalogCacheHits: cached.draft.items.length,
        estimatedTokens: 0,
        hasTotalMismatch: this.hasTotalMismatch(cached.draft),
        ...(requestId ? { requestId } : {}),
      },
    };
  }

  private async safeLogUsage(input: UsageLogInput): Promise<void> {
    try {
      await this.cacheRepo.logAiUsage(input);
    } catch (logErr) {
      this.logger.error("usage_log_failed", {
        error: logErr instanceof Error ? logErr.message : String(logErr),
        requestId: input.requestId,
      });
    }
  }

  async execute(command: ExtractNfceCommand): Promise<ExtractNfceResponse> {
    const startedAt = Date.now();
    const stageTimings: StageTimings = {};
    const target = extractQrTarget(command.qrPayload);
    const hasClientHtml =
      typeof command.clientHtml === "string" &&
      command.clientHtml.trim().length > 0;
    let extractionMode: ExtractionMode = "manual";

    try {
      if (!target.qrUrl && !target.accessKey) {
        throw new NfceDomainError(
          "INVALID_QR_PAYLOAD",
          400,
          "Informe uma URL válida da SEFAZ ou a chave de acesso de 44 dígitos.",
        );
      }

      // Tier 0: Global NFC-e Extraction Cache (0 AI tokens, 0 SEFAZ requests)
      if (target.accessKey && !command.forceRefresh) {
        const cacheStart = Date.now();
        const cached = await this.cacheRepo.getReceiptByAccessKey(
          target.accessKey,
        );
        stageTimings.cacheLookupMs = Date.now() - cacheStart;
        if (cached) {
          const totalMismatch = this.hasTotalMismatch(cached.draft);
          await this.safeLogUsage({
            userId: command.userId,
            accessKey: cached.draft.accessKey || target.accessKey,
            extractionMode: cached.extractionMode,
            totalItems: cached.draft.items.length,
            catalogCacheHits: cached.draft.items.length,
            aiItemsSent: 0,
            inputTokens: 0,
            outputTokens: 0,
            latencyMs: Date.now() - startedAt,
            requestId: command.requestId,
            uf: cached.draft.uf || target.ufCode,
            cacheHit: true,
            clientHtmlUsed: false,
            hasTotalMismatch: totalMismatch,
            status: "success",
            stageTimings,
          });
          return {
            draft: cached.draft,
            meta: {
              cacheHit: true,
              extractionMode: cached.extractionMode,
              aiItemsEnriched: 0,
              catalogCacheHits: cached.draft.items.length,
              estimatedTokens: 0,
              hasTotalMismatch: totalMismatch,
              ...(command.requestId ? { requestId: command.requestId } : {}),
            },
          };
        }
      }

      let html: string;
      if (hasClientHtml) {
        if (command.clientHtml!.length > MAX_CLIENT_HTML_LENGTH) {
          throw new NfceDomainError(
            "INVALID_QR_PAYLOAD",
            400,
            "O HTML enviado excede o tamanho máximo permitido.",
          );
        }
        validateSefazHtml(command.clientHtml!);
        html = command.clientHtml!;
      } else {
        if (!target.qrUrl) {
          throw new NfceDomainError(
            "INVALID_QR_PAYLOAD",
            400,
            "Para primeira consulta na SEFAZ é necessário o QR Code completo (URL com ?p=...).",
          );
        }

        // Fetch SEFAZ HTML (short-circuits on CAPTCHA/block before any AI call)
        const fetchStart = Date.now();
        html = await this.sefazFetcher.fetchHtml(target.qrUrl);
        stageTimings.sefazFetchMs = Date.now() - fetchStart;
      }

      // Tier 1: Deterministic HTML Parsing (100% exact quantities, prices, dates)
      const parseStart = Date.now();
      const parsedHtml = this.parserRegistry.parse(
        target.ufCode,
        html,
        target.accessKey,
      );
      stageTimings.htmlParseMs = Date.now() - parseStart;

      let draft: ReceiptDraftDTO;
      let catalogCacheHits = 0;
      let aiItemsEnriched = 0;
      let inputTokens = 0;
      let outputTokens = 0;
      let modelUsed: string | null = null;

      if (parsedHtml && parsedHtml.items.length > 0) {
        // Tier 2: Lookup semantic product catalog cache by normalized raw name
        const uniqueNormalizedMap = new Map<string, string>();
        for (const item of parsedHtml.items) {
          const norm = normalizeProductName(item.rawName);
          if (!uniqueNormalizedMap.has(norm)) {
            uniqueNormalizedMap.set(norm, item.rawName);
          }
        }

        const catalogStart = Date.now();
        const cachedCatalog = await this.cacheRepo.getCatalogEntries(
          Array.from(uniqueNormalizedMap.keys()),
        );
        stageTimings.catalogLookupMs = Date.now() - catalogStart;

        const unseen: Array<{ normalizedRawName: string; rawName: string }> = [];
        for (const [norm, raw] of uniqueNormalizedMap.entries()) {
          if (!cachedCatalog.has(norm)) {
            unseen.push({ normalizedRawName: norm, rawName: raw });
          }
        }

        catalogCacheHits = uniqueNormalizedMap.size - unseen.length;

        // Tier 3: Enrich ONLY unseen unique items in a single compact batch call
        if (unseen.length > 0) {
          const aiStart = Date.now();
          const batchResult = await this.aiEnricher.enrichItemNamesBatch(
            parsedHtml.storeName,
            unseen,
          );
          stageTimings.aiEnrichMs = Date.now() - aiStart;
          inputTokens = batchResult.inputTokens;
          outputTokens = batchResult.outputTokens;
          aiItemsEnriched = unseen.length;
          modelUsed = batchResult.model ?? null;

          const newEntries: CatalogEntry[] = [];
          for (const entry of batchResult.items) {
            cachedCatalog.set(entry.normalizedRawName, entry);
            newEntries.push(entry);
          }
          await this.cacheRepo.upsertCatalogEntries(newEntries);
          extractionMode = "deterministic_ai_batch";
        } else {
          extractionMode = "deterministic_cached";
        }

        const draftItems: DraftItemDTO[] = parsedHtml.items.map((it) => {
          const norm = normalizeProductName(it.rawName);
          const enriched = cachedCatalog.get(norm);
          return {
            rawName: it.rawName,
            cleanName: enriched?.cleanName ?? it.rawName,
            normalizedName: norm,
            canonicalKey: enriched?.canonicalKey ?? norm.replace(/\s+/g, "-"),
            canonicalDisplayName:
              enriched?.canonicalDisplayName ?? enriched?.cleanName ?? it.rawName,
            category: enriched?.category ?? "Outros",
            quantity: it.quantity,
            unit: it.unit,
            unitPrice: it.unitPrice,
            totalPrice: it.totalPrice,
            lineIndex: it.lineIndex,
          };
        });

        draft = {
          accessKey: parsedHtml.accessKey || target.accessKey || "",
          uf: parsedHtml.ufCode,
          storeName: parsedHtml.storeName,
          cnpj: parsedHtml.cnpj,
          purchasedAt: parsedHtml.purchasedAt,
          subtotalAmount: parsedHtml.subtotalAmount,
          discountAmount: parsedHtml.discountAmount,
          paidTotalAmount: parsedHtml.paidTotalAmount,
          items: draftItems,
        };
      } else {
        // Tier 4 Fallback: Full clean-text extraction only if HTML layout changed
        this.logger.warn("html_parser_fallback", {
          uf: target.ufCode,
          hasClientHtml,
        });
        const aiStart = Date.now();
        const fallback = await this.aiEnricher.extractFromCleanTextFallback(
          html,
          target.accessKey,
        );
        stageTimings.aiEnrichMs = Date.now() - aiStart;
        draft = fallback.receipt;
        extractionMode = "ai_fallback";
        aiItemsEnriched = draft.items.length;
        inputTokens = fallback.inputTokens;
        outputTokens = fallback.outputTokens;
        modelUsed = fallback.model ?? null;
      }

      if (
        hasClientHtml &&
        target.accessKey &&
        draft.accessKey &&
        draft.accessKey.length === 44 &&
        target.accessKey !== draft.accessKey
      ) {
        throw new NfceDomainError(
          "INVALID_QR_PAYLOAD",
          400,
          "A chave de acesso da página capturada não corresponde ao QR Code informado.",
        );
      }

      const totalMismatch = this.hasTotalMismatch(draft);
      if (totalMismatch) {
        this.logger.warn("receipt_total_mismatch", {
          uf: draft.uf,
          itemsCount: draft.items.length,
        });
      }

      const canSaveGlobalCache =
        !hasClientHtml ||
        (Boolean(command.userId) &&
          extractionMode !== "ai_fallback" &&
          Boolean(target.accessKey) &&
          draft.accessKey === target.accessKey &&
          !totalMismatch);

      if (canSaveGlobalCache) {
        await this.cacheRepo.saveReceiptCache(draft, extractionMode);
      }

      await this.safeLogUsage({
        userId: command.userId,
        accessKey: draft.accessKey || target.accessKey || "unknown",
        extractionMode,
        totalItems: draft.items.length,
        catalogCacheHits,
        aiItemsSent: aiItemsEnriched,
        inputTokens,
        outputTokens,
        latencyMs: Date.now() - startedAt,
        requestId: command.requestId,
        uf: draft.uf || target.ufCode,
        model: modelUsed,
        cacheHit: false,
        clientHtmlUsed: hasClientHtml,
        hasTotalMismatch: totalMismatch,
        status: "success",
        stageTimings,
      });

      return {
        draft,
        meta: {
          cacheHit: false,
          extractionMode,
          aiItemsEnriched,
          catalogCacheHits,
          estimatedTokens: inputTokens + outputTokens,
          hasTotalMismatch: totalMismatch,
          ...(command.requestId ? { requestId: command.requestId } : {}),
        },
      };
    } catch (err) {
      const errorCode =
        err instanceof NfceDomainError ? err.code : "INTERNAL_ERROR";
      await this.safeLogUsage({
        userId: command.userId,
        accessKey: target.accessKey || "unknown",
        extractionMode,
        totalItems: 0,
        catalogCacheHits: 0,
        aiItemsSent: 0,
        inputTokens: 0,
        outputTokens: 0,
        latencyMs: Date.now() - startedAt,
        requestId: command.requestId,
        uf: target.ufCode,
        cacheHit: false,
        clientHtmlUsed: hasClientHtml,
        hasTotalMismatch: false,
        status: "error",
        errorCode,
        stageTimings,
      });
      throw err;
    }
  }

  private hasTotalMismatch(draft: ReceiptDraftDTO): boolean {
    const itemsSum = draft.items.reduce((acc, it) => acc + it.totalPrice, 0);
    const expectedPaid = Math.max(0, itemsSum - draft.discountAmount);
    return Math.abs(expectedPaid - draft.paidTotalAmount) > 0.05;
  }
}
