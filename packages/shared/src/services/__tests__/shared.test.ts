import assert from "node:assert/strict";
import test from "node:test";
import {
  CATEGORIES,
  calculateCategoryBreakdown,
  calculateMonthlySummary,
  categorizeItem,
  classifySefazHtml,
  coerceCategory,
  compareProductPrices,
  COMPRAS_MERCADO_HEADERS,
  computeMod11CheckDigit,
  createRequestId,
  extractNfceFromQr,
  formatItemsToComprasMercadoRows,
  maskAccessKey,
  normalizeSefazUrl,
  normalizeUnit,
  optimizeShoppingList,
  parseAccessKey,
  parsePtBrDateTimeToIso,
  sanitizeSefazUrl,
  scrubSensitiveText,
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

test("telemetry helpers mask fiscal keys, strip SEFAZ query params, scrub secrets, and create request IDs", () => {
  const key = "35261101707818000616656020000377201602079847";
  assert.equal(maskAccessKey(key), "35***9847");
  assert.equal(maskAccessKey("12345678"), "12***78");
  assert.equal(maskAccessKey("123"), "unknown");
  assert.equal(maskAccessKey(null), "unknown");

  assert.equal(
    sanitizeSefazUrl(
      `https://www.nfce.fazenda.sp.gov.br/NFCeConsultaPublica/Paginas/ConsultaQRCode.aspx?p=${key}|2|1|1|HASH`
    ),
    "https://www.nfce.fazenda.sp.gov.br/NFCeConsultaPublica/Paginas/ConsultaQRCode.aspx"
  );
  assert.equal(sanitizeSefazUrl("not-a-url"), "invalid-url");

  const dirty = `Err for user@example.com key=${key} Bearer abc.def-123 jwt=eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig url=https://a.gov.br/q?p=SECRET|2&chNFe=12345`;
  const clean = scrubSensitiveText(dirty);
  assert.ok(!clean.includes("user@example.com"));
  assert.ok(!clean.includes(key));
  assert.ok(!clean.includes("abc.def-123"));
  assert.ok(!clean.includes("eyJhbGciOiJIUzI1NiJ9"));
  assert.ok(!clean.includes("SECRET|2"));
  assert.ok(clean.includes("[EMAIL_REDACTED]"));
  assert.ok(clean.includes("35***9847"));
  assert.ok(clean.includes("Bearer [REDACTED]"));
  assert.ok(clean.includes("[JWT_REDACTED]"));
  assert.ok(clean.includes("?p=[REDACTED]"));
  assert.ok(clean.includes("&chNFe=[REDACTED]"));

  const id1 = createRequestId();
  const id2 = createRequestId();
  assert.match(id1, /^nc_[a-z0-9]+_[a-z0-9]+$/);
  assert.notEqual(id1, id2);
});

test("normalizeSefazUrl trims whitespace and encodes pipes as %7C", () => {
  assert.equal(
    normalizeSefazUrl("  https://www.nfce.fazenda.sp.gov.br/q?p=123|2|1|1|HASH  "),
    "https://www.nfce.fazenda.sp.gov.br/q?p=123%7C2%7C1%7C1%7CHASH"
  );
});

test("classifySefazHtml detects receipt, captcha, not_found, blocked, and incomplete", () => {
  const tabResultHtml = `
    <html><body>
      <table id="tabResult">
        <tr><td><span class="txtTit">Cebola</span><span class="valor">5,00</span></td></tr>
      </table>
      <div>Valor a pagar R$ 5,00</div>
    </body></html>
  `;
  assert.equal(classifySefazHtml(tabResultHtml), "receipt");

  const genericReceiptHtml = `
    <html><body>
      <div>SUPERMERCADO EXEMPLO LTDA CNPJ: 01.707.818/0006-16</div>
      <div>${"Item exemplo de compra no supermercado com descrição longa. ".repeat(6)}</div>
      <div>Qtd. total de itens: 10 Valor a pagar R$: 150,00</div>
      <div>Chave de acesso: 3526 1101 7078 1800 0616 6560 2000 0377 2016 0207 9847</div>
    </body></html>
  `;
  assert.equal(classifySefazHtml(genericReceiptHtml), "receipt");

  const captchaHtml = `
    <html><body>
      <div class="g-recaptcha" data-sitekey="abc"></div>
      <p>Verificação de segurança necessária para consultar a nota fiscal.</p>
    </body></html>
  `;
  assert.equal(classifySefazHtml(captchaHtml), "captcha");

  const notFoundHtml = `
    <html><body>
      <div><h1>Atenção</h1><p>Nota fiscal não encontrada na base de dados da SEFAZ.</p></div>
    </body></html>
  `;
  assert.equal(classifySefazHtml(notFoundHtml), "not_found");

  const f5BlockedHtml = `
    <html><body>
      <h1>The requested URL was rejected</h1>
      <p>Please consult with your administrator. Your support ID is 1234567890.</p>
    </body></html>
  `;
  assert.equal(classifySefazHtml(f5BlockedHtml), "blocked");

  const deniedBlockedHtml = `
    <html><body>
      <h2>Acesso negado</h2>
      <p>Sua consulta foi bloqueada temporariamente por excesso de requisições.</p>
    </body></html>
  `;
  assert.equal(classifySefazHtml(deniedBlockedHtml), "blocked");

  assert.equal(classifySefazHtml(""), "incomplete");
  assert.equal(classifySefazHtml("<html><body>carregando...</body></html>"), "incomplete");
  assert.equal(
    classifySefazHtml(
      "<html><body><div id='app'>Aguarde, redirecionando para a consulta pública da NFC-e...</div></body></html>"
    ),
    "incomplete"
  );
});
