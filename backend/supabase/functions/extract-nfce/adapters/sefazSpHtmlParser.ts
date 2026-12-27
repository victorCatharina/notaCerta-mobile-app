import * as cheerio from "cheerio";
import { IHtmlParserRegistry, IHtmlReceiptParser } from "../domain/ports.ts";
import {
  formatCnpj,
  normalizeGtin,
  normalizeUnit,
  ParsedHtmlReceipt,
  parsePtBrDateTimeToIso,
  parsePtBrNumber,
  RawParsedItem,
  StoreAddressDTO,
} from "../domain/types.ts";

const ADDRESS_HINT_REGEX =
  /(?:CEP\s*:?\s*\d{5}-?\d{3}|\b\d{5}-\d{3}\b|\b(?:R\.|RUA|AV\.|AVENIDA|AL\.|ALAMEDA|ROD\.|RODOVIA|ESTR\.|ESTRADA|PÇA|PRACA|TRAV\.|TRAVESSA)\b)/i;

function parseStoreAddress(raw: string): StoreAddressDTO {
  const cleaned = raw.replace(/\s+/g, " ").trim();
  const cepMatch = cleaned.match(/\b(\d{5})-?(\d{3})\b/);
  const postalCode = cepMatch ? `${cepMatch[1]}-${cepMatch[2]}` : null;

  const parts = cleaned
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);

  const street =
    parts.length >= 2 ? `${parts[0]}, ${parts[1]}` : parts[0] ?? null;

  let neighborhood: string | null = null;
  let city: string | null = null;
  let uf: string | null = null;

  // Common SEFAZ-SP layout: "RUA EXEMPLO, 123, BAIRRO, CIDADE, SP"
  if (parts.length >= 4) {
    const lastPart = parts[parts.length - 1] ?? "";
    const ufMatch = lastPart.match(/\b([A-Z]{2})\b/);
    if (ufMatch?.[1]) {
      uf = ufMatch[1];
      const cityCandidate =
        lastPart.replace(/\b[A-Z]{2}\b/, "").replace(/[-/\s]+/g, " ").trim() ||
        parts[parts.length - 2] ||
        null;
      city = cityCandidate;
      if (parts.length >= 5) {
        neighborhood = parts[parts.length - 3] ?? null;
      } else if (cityCandidate && lastPart.replace(/\b[A-Z]{2}\b/, "").trim()) {
        neighborhood = parts[parts.length - 2] ?? null;
      }
    }
  } else {
    const ufSuffix = cleaned.match(/[-/\s,]+([A-Z]{2})(?:\s|$)/);
    if (ufSuffix?.[1]) {
      uf = ufSuffix[1];
    }
  }

  return {
    raw: cleaned,
    street,
    neighborhood,
    city,
    uf,
    postalCode,
  };
}

function extractStoreAddress($: cheerio.CheerioAPI): StoreAddressDTO | null {
  const candidates: string[] = [];
  $(".txtCenter .text, #conteudo .text, div.text").each((_, el) => {
    const $el = $(el);
    if ($el.closest("#tabResult").length > 0) return;
    const text = $el.text().replace(/\s+/g, " ").trim();
    if (!text || text.length < 8) return;
    if (/CNPJ\s*:/i.test(text) || /Emiss[aã]o\s*:/i.test(text)) return;
    candidates.push(text);
  });

  const matched =
    candidates.find((c) => ADDRESS_HINT_REGEX.test(c)) ??
    candidates.find((c) => c.includes(",") && /\b[A-Z]{2}\b/.test(c)) ??
    null;

  return matched ? parseStoreAddress(matched) : null;
}

function extractLineDiscount(
  $row: cheerio.Cheerio<any>,
  totalPrice: number
): number {
  const descText =
    $row.find(".RvlDesc, .txtDesc").first().text().replace(/\s+/g, " ").trim() ||
    $row.text().match(/Desconto(?:\s+no\s+item)?\s*:?\s*R?\$?\s*([\d.,]+)/i)?.[1] ||
    "";

  if (!descText) return 0;
  const cleaned = descText.replace(/Desconto(?:\s+no\s+item)?\s*:?/i, "");
  const parsed = parsePtBrNumber(cleaned);
  if (parsed <= 0) return 0;
  return Math.min(parsed, totalPrice);
}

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
    const storeAddress = extractStoreAddress($);

    const items: RawParsedItem[] = [];
    $("#tabResult tr").each((index, row) => {
      const $row = $(row);
      const rawName = $row.find(".txtTit").first().text().replace(/\s+/g, " ").trim();
      if (!rawName) return;

      const codText = $row.find(".RCod").first().text();
      const gtinEan = normalizeGtin(
        codText.replace(/\(?\s*C[oó]d\.?(?:igo)?\s*:?/i, "")
      );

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

      const lineDiscount = extractLineDiscount($row, totalPrice);

      items.push({
        rawName,
        quantity,
        unit,
        unitPrice: unitPrice > 0 ? unitPrice : Math.round((totalPrice / quantity + Number.EPSILON) * 100) / 100,
        totalPrice,
        lineIndex: index + 1,
        gtinEan,
        lineDiscount,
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
      storeAddress,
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
