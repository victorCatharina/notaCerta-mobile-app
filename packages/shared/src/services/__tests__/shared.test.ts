import assert from "node:assert/strict";
import test from "node:test";
import {
  CATEGORIES,
  calculateCategoryBreakdown,
  calculateMonthlySummary,
  categorizeItem,
  coerceCategory,
  compareProductPrices,
  COMPRAS_MERCADO_HEADERS,
  computeMod11CheckDigit,
  extractNfceFromQr,
  formatItemsToComprasMercadoRows,
  normalizeUnit,
  optimizeShoppingList,
  parseAccessKey,
  parsePtBrDateTimeToIso,
  SEED_CANONICAL_PRODUCTS,
  SEED_ITEMS,
  SEED_RECEIPTS,
  SEED_SHOPPING_LIST,
  SEED_STORES,
  toComprasMercadoCsv,
} from "../../index";

test("supports all 12 categories from Apps Script prompt with Outros fallback", () => {
  assert.equal(CATEGORIES.length, 12);
  assert.equal(coerceCategory("Farmácia"), "Farmácia");
  assert.equal(coerceCategory("Combustível"), "Combustível");
  assert.equal(coerceCategory("Pet"), "Pet");
  assert.equal(coerceCategory("Alimentação Fora"), "Alimentação Fora");
  assert.equal(coerceCategory("Categoria Inexistente"), "Outros");
});

test("normalizes flexible fiscal receipt units", () => {
  assert.equal(normalizeUnit("LT"), "L");
  assert.equal(normalizeUnit("gr"), "G");
  assert.equal(normalizeUnit("UNID"), "UN");
  assert.equal(normalizeUnit("PCT"), "PCT");
  assert.equal(normalizeUnit("cxa"), "CX");
  assert.equal(normalizeUnit("KG"), "KG");
});

test("parsePtBrDateTimeToIso converts Brazilian timestamps to ISO-8601", () => {
  assert.equal(
    parsePtBrDateTimeToIso("14/11/2026 21:34:00"),
    "2026-11-14T21:34:00-03:00"
  );
});

test("parseAccessKey and extractNfceFromQr work for SEFAZ keys and URLs", () => {
  const base43 = "3526110170781800061665602000037720160207984";
  const validKey = `${base43}${computeMod11CheckDigit(base43)}`;
  const url = `https://www.nfce.fazenda.sp.gov.br/NFCeConsultaPublica/Paginas/ConsultaQRCode.aspx?p=${validKey}|2|1|1|HASH`;
  const extracted = extractNfceFromQr(url);
  assert.ok(extracted);
  assert.equal(extracted.accessKey, validKey);
  assert.equal(extracted.parsedKey.isCheckDigitValid, true);
  assert.equal(parseAccessKey("invalid"), null);
});

test("seedData totals and Cebola comparison match Compras-Mercado", () => {
  const summary = calculateMonthlySummary(SEED_RECEIPTS, SEED_ITEMS);
  assert.equal(summary.totalAmount, 304.8);
  assert.equal(summary.receiptCount, 2);
  assert.equal(summary.itemCount, 42);

  const cats = calculateCategoryBreakdown(SEED_ITEMS);
  assert.equal(cats.length, 7);

  const cebola = compareProductPrices(
    "cebola",
    SEED_ITEMS,
    SEED_RECEIPTS,
    SEED_STORES,
    SEED_CANONICAL_PRODUCTS
  );
  assert.ok(cebola);
  assert.equal(cebola.offers[0]?.unitPrice, 9.0);
  assert.equal(cebola.offers[1]?.unitPrice, 9.9);
  assert.equal(cebola.savingPercent, 9.09);

  const plan = optimizeShoppingList(
    SEED_SHOPPING_LIST,
    SEED_ITEMS,
    SEED_RECEIPTS,
    SEED_STORES,
    SEED_CANONICAL_PRODUCTS
  );
  assert.equal(plan.totalCount, 7);
});

test("categorizeItem covers new categories and sheetsExporter preserves 10 columns", () => {
  assert.equal(categorizeItem("Dipirona 500mg"), "Farmácia");
  assert.equal(categorizeItem("Gasolina Aditivada"), "Combustível");
  assert.equal(categorizeItem("Ração Golden 3kg"), "Pet");

  const rows = formatItemsToComprasMercadoRows(SEED_RECEIPTS, SEED_ITEMS, SEED_STORES);
  assert.equal(rows.length, 43);
  assert.deepEqual(rows[0], [...COMPRAS_MERCADO_HEADERS]);
  assert.ok(toComprasMercadoCsv(SEED_RECEIPTS, SEED_ITEMS, SEED_STORES).includes("Data da compra"));
});
