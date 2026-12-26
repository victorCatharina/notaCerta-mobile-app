import * as cheerio from "cheerio";
import { IHtmlParserRegistry, IHtmlReceiptParser } from "../domain/ports.ts";
import {
  formatCnpj,
  normalizeUnit,
  ParsedHtmlReceipt,
  parsePtBrDateTimeToIso,
  parsePtBrNumber,
  RawParsedItem,
} from "../domain/types.ts";

/**
 * Deterministic HTML parser for SEFAZ-SP and SVRS-compatible NFC-e pages.
 * Extracts quantities, units, unit prices, totals, CNPJ, date and access key with 0 AI tokens.
 */
export class SefazSpHtmlParser implements IHtmlReceiptParser {
  readonly supportedUfs = ["35", "*"] as const;

  parse(html: string, accessKeyHint?: string | null): ParsedHtmlReceipt | null {
    const $ = cheerio.load(html);
    const bodyText = $("body").text().replace(/\s+/g, " ").trim();

    const storeName =
      $(".txtTopo").first().text().replace(/\s+/g, " ").trim() ||
      $("div#u20").first().text().replace(/\s+/g, " ").trim() ||
      "Estabelecimento não identificado";

    const cnpjMatch = bodyText.match(/CNPJ:\s*(\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2})/i);
    const cnpj = cnpjMatch?.[1]
      ? formatCnpj(cnpjMatch[1])
      : accessKeyHint && accessKeyHint.length === 44
        ? formatCnpj(accessKeyHint.slice(6, 20))
        : "";

    const keyMatch =
      $(".chave").first().text().replace(/\D/g, "") ||
      bodyText.match(/(\d{4}\s*){11}/)?.[0]?.replace(/\D/g, "") ||
      accessKeyHint ||
      "";
    const accessKey = keyMatch.length === 44 ? keyMatch : accessKeyHint ?? "";

    const emissionMatch = bodyText.match(
      /Emiss[aã]o:\s*(\d{2}\/\d{2}\/\d{4}(?:\s+\d{2}:\d{2}(?::\d{2})?)?)/i
    );
    const purchasedAt = parsePtBrDateTimeToIso(emissionMatch?.[1]);

    const items: RawParsedItem[] = [];
    $("#tabResult tr").each((index, row) => {
      const $row = $(row);
      const rawName = $row.find(".txtTit").first().text().replace(/\s+/g, " ").trim();
      if (!rawName) return;

      const qtdText = $row.find(".Rqtd").text();
      const unText = $row.find(".RUN").text();
      const vlUnitText = $row.find(".RvlUnit").text();
      const vlTotalText = $row.find(".valor").first().text();

      const quantity = parsePtBrNumber(qtdText.replace(/Qtde\.?:/i, "")) || 1;
      const unit = normalizeUnit(unText.replace(/UN:?/i, ""));
      const unitPrice = parsePtBrNumber(vlUnitText.replace(/Vl\.?\s*Unit\.?:/i, ""));
      const totalPrice =
        parsePtBrNumber(vlTotalText) ||
        Math.round((quantity * unitPrice + Number.EPSILON) * 100) / 100;

      if (totalPrice <= 0 && unitPrice <= 0) return;

      items.push({
        rawName,
        quantity,
        unit,
        unitPrice: unitPrice > 0 ? unitPrice : Math.round((totalPrice / quantity + Number.EPSILON) * 100) / 100,
        totalPrice,
        lineIndex: index + 1,
      });
    });

    if (items.length === 0) {
      return null;
    }

    const subtotalAmount =
      Math.round(
        (items.reduce((acc, it) => acc + it.totalPrice, 0) + Number.EPSILON) *
          100
      ) / 100;

    let discountAmount = 0;
    let paidTotalAmount = subtotalAmount;

    $("#totalNota #linhaTotal").each((_, el) => {
      const label = $(el).find("label").text().toLowerCase();
      const valText = $(el).find(".totalNumb").text();
      const num = parsePtBrNumber(valText);
      if (label.includes("desconto")) {
        discountAmount = num;
      } else if (label.includes("valor a pagar") || label.includes("valor pago")) {
        if (num > 0) paidTotalAmount = num;
      }
    });

    const ufCode = accessKey.length === 44 ? accessKey.slice(0, 2) : "35";

    return {
      accessKey,
      ufCode,
      storeName,
      cnpj,
      purchasedAt,
      subtotalAmount,
      discountAmount,
      paidTotalAmount,
      items,
    };
  }
}

export class SefazParserRegistry implements IHtmlParserRegistry {
  private readonly parsersByUf = new Map<string, IHtmlReceiptParser>();
  private fallbackParser: IHtmlReceiptParser | null = null;

  register(parser: IHtmlReceiptParser): this {
    for (const uf of parser.supportedUfs) {
      if (uf === "*") {
        this.fallbackParser = parser;
      } else {
        this.parsersByUf.set(uf, parser);
      }
    }
    return this;
  }

  parse(
    ufCode: string | null,
    html: string,
    accessKeyHint?: string | null
  ): ParsedHtmlReceipt | null {
    const preferred = ufCode ? this.parsersByUf.get(ufCode) : undefined;
    if (preferred) {
      const parsed = preferred.parse(html, accessKeyHint);
      if (parsed) return parsed;
    }
    if (this.fallbackParser && this.fallbackParser !== preferred) {
      return this.fallbackParser.parse(html, accessKeyHint);
    }
    return null;
  }
}
