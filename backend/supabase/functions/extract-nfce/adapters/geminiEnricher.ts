import { GoogleGenAI } from "@google/genai";
import { IAiEnricher, ILogger } from "../domain/ports.ts";
import { NOOP_LOGGER } from "../infrastructure/logger.ts";
import {
  AiBatchResult,
  AiFallbackResult,
  CATEGORIES,
  CatalogEntry,
  coerceCategory,
  formatCnpj,
  NfceDomainError,
  normalizeProductName,
  normalizeUnit,
  parsePtBrDateTimeToIso,
} from "../domain/types.ts";

const BATCH_ENRICH_SCHEMA = {
  type: "object",
  properties: {
    items: {
      type: "array",
      items: {
        type: "object",
        properties: {
          i: { type: "integer" },
          cleanName: { type: "string" },
          canonicalKey: { type: "string" },
          canonicalDisplayName: { type: "string" },
          category: { type: "string", enum: [...CATEGORIES] },
        },
        required: ["i", "cleanName", "canonicalKey", "canonicalDisplayName", "category"],
      },
    },
  },
  required: ["items"],
};

const FULL_FALLBACK_SCHEMA = {
  type: "object",
  properties: {
    estabelecimento: { type: "string" },
    cnpj: { type: "string" },
    dataEmissao: { type: "string" },
    chaveAcesso: { type: "string" },
    desconto: { type: "number" },
    valorTotalPago: { type: "number" },
    itens: {
      type: "array",
      items: {
        type: "object",
        properties: {
          rawName: { type: "string" },
          cleanName: { type: "string" },
          canonicalKey: { type: "string" },
          canonicalDisplayName: { type: "string" },
          category: { type: "string", enum: [...CATEGORIES] },
          quantidade: { type: "number" },
          unidade: { type: "string" },
          valorUnitario: { type: "number" },
          valorTotal: { type: "number" },
        },
        required: [
          "rawName",
          "cleanName",
          "canonicalKey",
          "canonicalDisplayName",
          "category",
          "quantidade",
          "unidade",
          "valorUnitario",
          "valorTotal",
        ],
      },
    },
  },
  required: ["estabelecimento", "cnpj", "dataEmissao", "chaveAcesso", "itens"],
};

export function cleanHtmlForAi(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s{2,}/g, " ")
    .trim();
}

export class GeminiEnricher implements IAiEnricher {
  private readonly ai: GoogleGenAI;
  private readonly model = "gemini-3.5-flash-lite";

  constructor(
    apiKey: string,
    private readonly logger: ILogger = NOOP_LOGGER
  ) {
    this.ai = new GoogleGenAI({ apiKey });
  }

  async enrichItemNamesBatch(
    storeName: string,
    uniqueItems: Array<{ normalizedRawName: string; rawName: string }>
  ): Promise<AiBatchResult> {
    if (uniqueItems.length === 0) {
      return { items: [], inputTokens: 0, outputTokens: 0, model: this.model };
    }

    const compactList = uniqueItems.map((it, idx) => ({
      i: idx,
      raw: it.rawName,
    }));

    const prompt =
      `Estabelecimento: "${storeName}".\n` +
      `Para cada item da lista JSON abaixo (vinda de cupom fiscal brasileiro), retorne:\n` +
      `- cleanName: nome legível em português expandindo abreviações óbvias.\n` +
      `- canonicalKey: slug kebab-case genérico para comparar preços do mesmo produto entre mercados (ex: "cebola", "leite-longa-vida-1l", "peito-frango-fatiado", "detergente-ype-500ml").\n` +
      `- canonicalDisplayName: nome curto e claro do produto canônico (ex: "Cebola", "Leite Longa Vida 1L").\n` +
      `- category: uma das 12 categorias permitidas pelo schema.\n` +
      `Itens:\n${JSON.stringify(compactList)}`;

    const interaction = await this.ai.interactions.create({
      model: this.model,
      input: prompt,
      store: false,
      generation_config: { temperature: 0.1 },
      response_format: {
        type: "text",
        mime_type: "application/json",
        schema: BATCH_ENRICH_SCHEMA,
      },
    });

    const text = interaction.output_text;
    if (!text) {
      throw new NfceDomainError(
        "AI_EXTRACTION_FAILED",
        502,
        "O modelo Gemini não retornou resposta JSON."
      );
    }

    let parsed: {
      items?: Array<{
        i: number;
        cleanName: string;
        canonicalKey: string;
        canonicalDisplayName: string;
        category: string;
      }>;
    };
    try {
      parsed = JSON.parse(text);
    } catch (parseErr) {
      this.logger.error("gemini_json_parse_failed", {
        stage: "batch_enrich",
        model: this.model,
        error: parseErr instanceof Error ? parseErr.message : String(parseErr),
      });
      throw new NfceDomainError(
        "AI_EXTRACTION_FAILED",
        502,
        "A resposta JSON do modelo Gemini está inválida."
      );
    }

    const byIndex = new Map<number, CatalogEntry>();
    for (const row of parsed.items ?? []) {
      const source = uniqueItems[row.i];
      if (!source) continue;
      byIndex.set(row.i, {
        normalizedRawName: source.normalizedRawName,
        cleanName: row.cleanName?.trim() || source.rawName,
        canonicalKey:
          normalizeProductName(row.canonicalKey || "").replace(/\s+/g, "-") ||
          source.normalizedRawName.replace(/\s+/g, "-"),
        canonicalDisplayName:
          row.canonicalDisplayName?.trim() || row.cleanName?.trim() || source.rawName,
        category: coerceCategory(row.category),
      });
    }

    let missingCount = 0;
    const items = uniqueItems.map((src, idx) => {
      const hit = byIndex.get(idx);
      if (hit) return hit;
      missingCount++;
      return {
        normalizedRawName: src.normalizedRawName,
        cleanName: src.rawName,
        canonicalKey: src.normalizedRawName.replace(/\s+/g, "-"),
        canonicalDisplayName: src.rawName,
        category: "Outros" as const,
      };
    });

    if (missingCount > 0) {
      this.logger.warn("gemini_batch_partial_miss", {
        model: this.model,
        missingCount,
        totalItems: uniqueItems.length,
      });
    }

    const usage = (interaction as unknown as {
      usage?: { total_input_tokens?: number; total_output_tokens?: number };
    }).usage;

    return {
      items,
      inputTokens: usage?.total_input_tokens ?? 0,
      outputTokens: usage?.total_output_tokens ?? 0,
      model: this.model,
    };
  }

  async extractFromCleanTextFallback(
    html: string,
    accessKeyHint?: string | null
  ): Promise<AiFallbackResult> {
    const cleanText = cleanHtmlForAi(html).slice(0, 28000);
    const prompt =
      "Analise o texto de uma NFC-e brasileira e extraia os dados estruturados conforme o JSON Schema.\n" +
      "Use ponto decimal, dataEmissao em DD/MM/AAAA HH:MM:SS e canonicalKey em kebab-case.\n" +
      `Texto da NFC-e:\n${cleanText}`;

    const interaction = await this.ai.interactions.create({
      model: this.model,
      input: prompt,
      store: false,
      generation_config: { temperature: 0.1 },
      response_format: {
        type: "text",
        mime_type: "application/json",
        schema: FULL_FALLBACK_SCHEMA,
      },
    });

    const text = interaction.output_text;
    if (!text) {
      throw new NfceDomainError(
        "AI_EXTRACTION_FAILED",
        502,
        "A IA não conseguiu estruturar os itens da nota fiscal."
      );
    }

    let data: {
      estabelecimento: string;
      cnpj: string;
      dataEmissao: string;
      chaveAcesso: string;
      desconto?: number;
      valorTotalPago?: number;
      itens: Array<{
        rawName: string;
        cleanName: string;
        canonicalKey: string;
        canonicalDisplayName: string;
        category: string;
        quantidade: number;
        unidade: string;
        valorUnitario: number;
        valorTotal: number;
      }>;
    };
    try {
      data = JSON.parse(text);
    } catch (parseErr) {
      this.logger.error("gemini_json_parse_failed", {
        stage: "fallback_extract",
        model: this.model,
        error: parseErr instanceof Error ? parseErr.message : String(parseErr),
      });
      throw new NfceDomainError(
        "AI_EXTRACTION_FAILED",
        502,
        "A resposta JSON de fallback do modelo Gemini está inválida."
      );
    }

    if (!data.itens || data.itens.length === 0) {
      throw new NfceDomainError(
        "AI_EXTRACTION_FAILED",
        422,
        "Nenhum item foi encontrado na nota fiscal."
      );
    }

    const digitsKey = (data.chaveAcesso || accessKeyHint || "").replace(/\D/g, "");
    const accessKey = digitsKey.length === 44 ? digitsKey : accessKeyHint ?? "";
    const items = data.itens.map((it, idx) => {
      const normalizedName = normalizeProductName(it.rawName || it.cleanName);
      return {
        rawName: it.rawName || it.cleanName,
        cleanName: it.cleanName || it.rawName,
        normalizedName,
        canonicalKey:
          normalizeProductName(it.canonicalKey || "").replace(/\s+/g, "-") ||
          normalizedName.replace(/\s+/g, "-"),
        canonicalDisplayName: it.canonicalDisplayName || it.cleanName,
        category: coerceCategory(it.category),
        quantity: Number(it.quantidade) || 1,
        unit: normalizeUnit(it.unidade),
        unitPrice: Number(it.valorUnitario) || 0,
        totalPrice: Number(it.valorTotal) || 0,
        lineIndex: idx + 1,
      };
    });

    const subtotalAmount =
      Math.round(
        (items.reduce((acc, it) => acc + it.totalPrice, 0) + Number.EPSILON) *
          100
      ) / 100;
    const discountAmount = Number(data.desconto) || 0;
    const paidTotalAmount =
      Number(data.valorTotalPago) > 0
        ? Number(data.valorTotalPago)
        : Math.max(0, Math.round((subtotalAmount - discountAmount) * 100) / 100);

    const usage = (interaction as unknown as {
      usage?: { total_input_tokens?: number; total_output_tokens?: number };
    }).usage;

    return {
      receipt: {
        accessKey,
        uf: accessKey.slice(0, 2) || "35",
        storeName: data.estabelecimento || "Estabelecimento não identificado",
        cnpj: formatCnpj(data.cnpj || accessKey.slice(6, 20)),
        purchasedAt: parsePtBrDateTimeToIso(data.dataEmissao),
        subtotalAmount,
        discountAmount,
        paidTotalAmount,
        items,
      },
      inputTokens: usage?.total_input_tokens ?? 0,
      outputTokens: usage?.total_output_tokens ?? 0,
      model: this.model,
    };
  }
}
