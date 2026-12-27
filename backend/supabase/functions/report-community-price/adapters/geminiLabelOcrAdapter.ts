import { GoogleGenAI } from "@google/genai";
import { ILabelOcrEnricher, ILogger } from "../domain/ports.ts";
import {
  normalizeUnit,
  RawOcrResult,
  ReportDomainError,
} from "../domain/types.ts";
import { NOOP_LOGGER } from "../infrastructure/logger.ts";

const OCR_LABEL_SCHEMA = {
  type: "object",
  properties: {
    detectedProductName: { type: "string" },
    detectedUnitPrice: { type: "number" },
    detectedUnit: {
      type: "string",
      enum: ["UN", "KG", "G", "L", "ML", "PCT", "CX", "DZ"],
    },
    isPromoLabel: { type: "boolean" },
  },
  required: ["isPromoLabel"],
};

export class GeminiLabelOcrAdapter implements ILabelOcrEnricher {
  private readonly ai: GoogleGenAI;
  private readonly model = "gemini-3.5-flash-lite";

  constructor(
    apiKey: string,
    private readonly logger: ILogger = NOOP_LOGGER
  ) {
    this.ai = new GoogleGenAI({ apiKey });
  }

  async extractFromLabelImage(
    imageBase64: string,
    mimeType: "image/jpeg" | "image/png" | "image/webp"
  ): Promise<RawOcrResult> {
    const prompt =
      "Leia esta foto de etiqueta de gôndola de supermercado brasileiro e retorne JSON conforme o schema:\n" +
      "- detectedProductName: nome do produto com marca/tamanho se visível.\n" +
      "- detectedUnitPrice: preço unitário (se houver preço promocional/oferta/clube destacado, use-o; ponto decimal).\n" +
      "- detectedUnit: UN, KG, G, L, ML, PCT, CX ou DZ.\n" +
      "- isPromoLabel: true se a etiqueta indicar oferta, promoção, 'de/por' ou desconto.\n" +
      "Não invente dados ilegíveis.";

    const interaction = await this.ai.interactions.create({
      model: this.model,
      store: false,
      input: [
        { type: "text", text: prompt },
        { type: "image", data: imageBase64, mime_type: mimeType },
      ],
      generation_config: { temperature: 0.1 },
      response_format: {
        type: "text",
        mime_type: "application/json",
        schema: OCR_LABEL_SCHEMA,
      },
    });

    const text = interaction.output_text;
    if (!text) {
      throw new ReportDomainError(
        "OCR_FAILED",
        502,
        "Não foi possível ler os dados da etiqueta."
      );
    }

    let parsed: {
      detectedProductName?: string;
      detectedUnitPrice?: number;
      detectedUnit?: string;
      isPromoLabel?: boolean;
    };
    try {
      parsed = JSON.parse(text);
    } catch (err) {
      this.logger.error("ocr_json_parse_failed", {
        error: err instanceof Error ? err.message : String(err),
      });
      throw new ReportDomainError(
        "OCR_FAILED",
        502,
        "A resposta da leitura da etiqueta está inválida."
      );
    }

    const price = Number(parsed.detectedUnitPrice);
    return {
      detectedProductName: parsed.detectedProductName?.trim() || null,
      detectedUnitPrice: Number.isFinite(price) && price > 0 ? price : null,
      detectedUnit: parsed.detectedUnit ? normalizeUnit(parsed.detectedUnit) : null,
      isPromoLabel: Boolean(parsed.isPromoLabel),
    };
  }
}
