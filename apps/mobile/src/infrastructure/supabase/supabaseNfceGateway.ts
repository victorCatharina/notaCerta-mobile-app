import {
  categorizeItem,
  ExtractNfceCacheMissResponse,
  ExtractNfceErrorCode,
  ExtractNfceErrorResponse,
  ExtractNfceResponse,
  extractNfceFromQr,
  normalizeProductName,
} from "@notacerta/shared";
import { INfceExtractorGateway } from "../../domain/ports/INfceExtractorGateway";
import { telemetry } from "../telemetry/telemetryService";
import { supabase } from "./client";

export class NfceGatewayError extends Error {
  constructor(
    public readonly code:
      | ExtractNfceErrorCode
      | "NETWORK_ERROR"
      | "CLIENT_CANCELLED",
    message: string,
    public readonly requestId?: string
  ) {
    super(message);
    this.name = "NfceGatewayError";
  }
}

async function parseFunctionInvokeError(
  error: unknown,
  fallbackRequestId?: string
): Promise<NfceGatewayError> {
  const errObj = error as { message?: string; context?: unknown } | null;
  const ctx = errObj?.context as
    | {
        status?: number;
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
      ) as Partial<ExtractNfceErrorResponse> | null;
      if (payload?.code && payload.error) {
        const reqId = payload.requestId ?? fallbackRequestId;
        if ((ctx.status ?? 0) >= 500 || payload.code === "AI_EXTRACTION_FAILED") {
          telemetry.captureException(new Error(payload.error), {
            area: "nfce_gateway",
            requestId: reqId,
            errorCode: payload.code,
            extra: { httpStatus: ctx.status ?? null },
          });
        }
        return new NfceGatewayError(payload.code, payload.error, reqId);
      }
    } catch (parseErr) {
      telemetry.captureException(parseErr, {
        area: "nfce_gateway",
        severity: "warn",
        requestId: fallbackRequestId,
        extra: { op: "parseFunctionInvokeError", httpStatus: ctx.status ?? null },
      });
    }
  }

  const msg = errObj?.message || "Falha na comunicação com o servidor.";
  if (/network|fetch|timeout|failed/i.test(msg)) {
    return new NfceGatewayError("NETWORK_ERROR", msg, fallbackRequestId);
  }
  telemetry.captureException(new Error(msg), {
    area: "nfce_gateway",
    requestId: fallbackRequestId,
    errorCode: "SEFAZ_UNAVAILABLE",
  });
  return new NfceGatewayError("SEFAZ_UNAVAILABLE", msg, fallbackRequestId);
}

export class SupabaseNfceGateway implements INfceExtractorGateway {
  async checkCache(
    qrPayload: string,
    requestId?: string
  ): Promise<ExtractNfceResponse | null> {
    const { data, error } = await supabase.functions.invoke<
      ExtractNfceResponse | ExtractNfceCacheMissResponse | ExtractNfceErrorResponse
    >("extract-nfce", {
      body: { qrPayload, cacheOnly: true },
      headers: requestId ? { "x-request-id": requestId } : undefined,
    });

    if (error) {
      throw await parseFunctionInvokeError(error, requestId);
    }

    if (!data) {
      return null;
    }

    if ("code" in data) {
      throw new NfceGatewayError(
        data.code,
        data.error,
        data.requestId ?? requestId
      );
    }

    if ("cacheHit" in data && data.cacheHit === false) {
      return null;
    }

    return data as ExtractNfceResponse;
  }

  async extract(
    qrPayload: string,
    forceRefresh = false,
    clientHtml?: string,
    requestId?: string
  ): Promise<ExtractNfceResponse> {
    const { data, error } = await supabase.functions.invoke<
      ExtractNfceResponse | ExtractNfceErrorResponse
    >("extract-nfce", {
      body: {
        qrPayload,
        forceRefresh,
        ...(clientHtml ? { clientHtml } : {}),
      },
      headers: requestId ? { "x-request-id": requestId } : undefined,
    });

    if (error) {
      throw await parseFunctionInvokeError(error, requestId);
    }

    if (!data) {
      throw new NfceGatewayError(
        "AI_EXTRACTION_FAILED",
        "Resposta vazia da Edge Function extract-nfce.",
        requestId
      );
    }

    if ("code" in data) {
      throw new NfceGatewayError(
        data.code,
        data.error,
        data.requestId ?? requestId
      );
    }

    return data;
  }
}

/**
 * Offline/Demo gateway used when user clicks "Explorar em Modo Demo" without signing in.
 */
export class DemoOfflineNfceGateway implements INfceExtractorGateway {
  async extract(qrPayload: string): Promise<ExtractNfceResponse> {
    const extracted = extractNfceFromQr(qrPayload);
    if (!extracted) {
      throw new NfceGatewayError(
        "INVALID_QR_PAYLOAD",
        "QR Code ou chave de acesso de 44 dígitos inválida."
      );
    }

    const demoItemsRaw = [
      { raw: "Cebola Nacional KG", qty: 0.85, unit: "KG" as const, unitPrice: 8.79, total: 7.47 },
      { raw: "Leite Longa Vida Italac Desnatado 1L", qty: 2, unit: "UN" as const, unitPrice: 4.19, total: 8.38 },
      { raw: "Dipirona Sodica 500mg 10 Comp", qty: 1, unit: "CX" as const, unitPrice: 6.5, total: 6.5 },
      { raw: "Detergente Líquido Ypê Neutro 500 ml", qty: 1, unit: "UN" as const, unitPrice: 2.49, total: 2.49 },
      { raw: "Pão Francês KG", qty: 0.3, unit: "KG" as const, unitPrice: 17.5, total: 5.25 },
    ];

    const items = demoItemsRaw.map((d, idx) => {
      const norm = normalizeProductName(d.raw);
      return {
        rawName: d.raw,
        cleanName: d.raw,
        normalizedName: norm,
        canonicalKey: norm.replace(/\s+/g, "-"),
        canonicalDisplayName: d.raw,
        category: categorizeItem(d.raw),
        quantity: d.qty,
        unit: d.unit,
        unitPrice: d.unitPrice,
        totalPrice: d.total,
        lineIndex: idx + 1,
      };
    });

    const subtotal = Math.round(items.reduce((a, b) => a + b.totalPrice, 0) * 100) / 100;

    return {
      draft: {
        accessKey: extracted.accessKey,
        uf: extracted.parsedKey.uf,
        storeName: `Supermercado Demo (${extracted.parsedKey.uf})`,
        cnpj: extracted.parsedKey.cnpj,
        purchasedAt: new Date().toISOString(),
        subtotalAmount: subtotal,
        discountAmount: 0,
        paidTotalAmount: subtotal,
        items,
      },
      meta: {
        cacheHit: false,
        extractionMode: "manual",
        aiItemsEnriched: 0,
        catalogCacheHits: items.length,
        estimatedTokens: 0,
        hasTotalMismatch: false,
      },
    };
  }
}
