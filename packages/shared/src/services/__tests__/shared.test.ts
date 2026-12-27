import assert from "node:assert/strict";
import test from "node:test";
import {
  buildPendingExtractionId,
  CATEGORIES,
  calculateCategoryBreakdown,
  calculateMonthlySummary,
  categorizeItem,
  classifySefazHtml,
  coerceCategory,
  compareProductPrices,
  COMPRAS_MERCADO_HEADERS,
  computeAvailablePeriodsFromReceipts,
  computeMod11CheckDigit,
  createRequestId,
  deduplicatePendingExtractions,
  extractNfceFromQr,
  extractYearMonthFromIso,
  formatItemsToComprasMercadoRows,
  formatPeriodLongLabel,
  formatPeriodPillLabel,
  groupPeriodsByYear,
  isValidYearMonth,
  maskAccessKey,
  normalizeSefazUrl,
  normalizeUnit,
  optimizeShoppingList,
  parseAccessKey,
  parsePtBrDateTimeToIso,
  parseYearMonth,
  type PendingExtraction,
  type Receipt,
  reconcileSelectedPeriod,
  resolveDefaultPeriod,
  resolveNextPeriodAfterSave,
  resolvePendingStatusFromErrorCode,
  sanitizeSefazUrl,
  scrubSensitiveText,
  SEED_CANONICAL_PRODUCTS,
  SEED_ITEMS,
  SEED_RECEIPTS,
  SEED_SHOPPING_LIST,
  SEED_STORES,
  toComprasMercadoCsv,
  upsertPendingExtractionInList,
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

test("upsertPendingExtractionInList keeps one entry per qrPayload and preserves latest attempt", () => {
  const first: PendingExtraction = {
    id: "pend-1",
    qrPayload: "https://example.com/nfce?p=abc",
    accessKey: null,
    status: "pending",
    lastError: "Timeout",
    capturedAt: "2026-12-27T10:00:00.000Z",
  };
  const retry: PendingExtraction = {
    id: "pend-2",
    qrPayload: "  https://example.com/nfce?p=abc  ",
    accessKey: null,
    status: "failed",
    lastError: "SEFAZ bloqueou",
    capturedAt: "2026-12-27T10:05:00.000Z",
  };

  const afterFirst = upsertPendingExtractionInList([], first);
  const afterRetry = upsertPendingExtractionInList(afterFirst, retry);

  assert.equal(afterRetry.length, 1);
  assert.equal(afterRetry[0]?.id, "pend-2");
  assert.equal(afterRetry[0]?.qrPayload, "https://example.com/nfce?p=abc");
  assert.equal(afterRetry[0]?.status, "failed");
  assert.equal(afterRetry[0]?.lastError, "SEFAZ bloqueou");
  assert.equal(afterRetry[0]?.capturedAt, "2026-12-27T10:05:00.000Z");
});

test("upsertPendingExtractionInList deduplicates across QR URL and raw accessKey", () => {
  const accessKey = "35261201707818000616656020000388901602079843";
  const fromUrl: PendingExtraction = {
    id: `pend-${accessKey}`,
    qrPayload: `https://www.nfce.fazenda.sp.gov.br/consulta?p=${accessKey}|2|1|1|DEMO`,
    accessKey,
    status: "pending",
    lastError: "Sem internet",
    capturedAt: "2026-12-27T10:00:00.000Z",
  };
  const fromKeyOnly: PendingExtraction = {
    id: "pend-retry-key",
    qrPayload: accessKey,
    accessKey,
    status: "captcha_required",
    lastError: "CAPTCHA exigido",
    capturedAt: "2026-12-27T10:10:00.000Z",
  };

  const result = upsertPendingExtractionInList([fromUrl], fromKeyOnly);

  assert.equal(result.length, 1);
  assert.equal(result[0]?.status, "captcha_required");
  assert.equal(result[0]?.lastError, "CAPTCHA exigido");
  assert.equal(result[0]?.qrPayload, accessKey);
});

test("upsertPendingExtractionInList keeps distinct receipts sorted newest-first", () => {
  const older: PendingExtraction = {
    id: "pend-a",
    qrPayload: "payload-a",
    accessKey: "11111111111111111111111111111111111111111111",
    status: "pending",
    lastError: "Erro A",
    capturedAt: "2026-12-27T09:00:00.000Z",
  };
  const newer: PendingExtraction = {
    id: "pend-b",
    qrPayload: "payload-b",
    accessKey: "22222222222222222222222222222222222222222222",
    status: "failed",
    lastError: "Erro B",
    capturedAt: "2026-12-27T11:00:00.000Z",
  };

  const result = upsertPendingExtractionInList([older], newer);

  assert.equal(result.length, 2);
  assert.equal(result[0]?.id, "pend-b");
  assert.equal(result[1]?.id, "pend-a");
});

test("deduplicatePendingExtractions collapses pre-existing duplicates keeping latest attempt", () => {
  const key = "35261201707818000616656020000388901602079843";
  const entries: PendingExtraction[] = [
    {
      id: "pend-3",
      qrPayload: key,
      accessKey: key,
      status: "failed",
      lastError: "Bloqueado",
      capturedAt: "2026-12-27T12:00:00.000Z",
    },
    {
      id: "pend-1",
      qrPayload: `https://sefaz.example/?p=${key}`,
      accessKey: key,
      status: "pending",
      lastError: "Timeout 1",
      capturedAt: "2026-12-27T10:00:00.000Z",
    },
    {
      id: "pend-other",
      qrPayload: "other-payload",
      accessKey: null,
      status: "pending",
      lastError: "Sem sinal",
      capturedAt: "2026-12-27T11:00:00.000Z",
    },
    {
      id: "pend-2",
      qrPayload: `https://sefaz.example/?p=${key}`,
      accessKey: key,
      status: "captcha_required",
      lastError: "CAPTCHA",
      capturedAt: "2026-12-27T11:30:00.000Z",
    },
  ];

  const deduped = deduplicatePendingExtractions(entries);

  assert.equal(deduped.length, 2);
  assert.equal(deduped[0]?.id, "pend-3");
  assert.equal(deduped[0]?.status, "failed");
  assert.equal(deduped[0]?.lastError, "Bloqueado");
  assert.equal(deduped[1]?.id, "pend-other");
});

test("resolvePendingStatusFromErrorCode maps error codes to expected queue statuses", () => {
  assert.equal(resolvePendingStatusFromErrorCode("NETWORK_ERROR"), "pending");
  assert.equal(resolvePendingStatusFromErrorCode("SEFAZ_UNAVAILABLE"), "pending");
  assert.equal(resolvePendingStatusFromErrorCode("CLIENT_CANCELLED"), "pending");
  assert.equal(
    resolvePendingStatusFromErrorCode("SEFAZ_CAPTCHA_REQUIRED"),
    "captcha_required"
  );
  assert.equal(resolvePendingStatusFromErrorCode("SEFAZ_BLOCKED"), "failed");
  assert.equal(resolvePendingStatusFromErrorCode("SEFAZ_NOT_FOUND"), "failed");
  assert.equal(resolvePendingStatusFromErrorCode("UNKNOWN_ERROR"), "failed");
});

test("buildPendingExtractionId uses accessKey deterministically and preserves existingId otherwise", () => {
  const key = "35261201707818000616656020000388901602079843";
  assert.equal(
    buildPendingExtractionId(`  ${key}  `, "pend-old"),
    `pend-${key}`
  );
  assert.equal(buildPendingExtractionId(null, "pend-existing"), "pend-existing");
  assert.equal(buildPendingExtractionId("   ", "pend-existing"), "pend-existing");
  assert.match(buildPendingExtractionId(null), /^pend-\d+$/);
});

test("period helpers extract year-month safely preserving explicit offsets and UTC local date", () => {
  assert.equal(isValidYearMonth("2026-11"), true);
  assert.equal(isValidYearMonth("2026-00"), false);
  assert.equal(isValidYearMonth("2026-13"), false);
  assert.equal(isValidYearMonth("26-11"), false);
  assert.deepEqual(parseYearMonth("2026-11"), { year: 2026, month: 11 });
  assert.equal(parseYearMonth("invalid"), null);

  assert.equal(extractYearMonthFromIso("2026-11-30T23:45:00-03:00"), "2026-11");
  assert.equal(extractYearMonthFromIso("2026-11-14"), "2026-11");

  const utcIso = "2026-08-15T12:00:00.000Z";
  const localDate = new Date(utcIso);
  const expectedUtcLocal = `${localDate.getFullYear()}-${String(localDate.getMonth() + 1).padStart(2, "0")}`;
  assert.equal(extractYearMonthFromIso(utcIso), expectedUtcLocal);
});

test("period formatting, grouping, computation and selection rules", () => {
  assert.equal(formatPeriodPillLabel("all"), "Todos");
  assert.equal(formatPeriodPillLabel("2026-11"), "Nov 2026");
  assert.equal(formatPeriodLongLabel("all"), "Todos os períodos");
  assert.equal(formatPeriodLongLabel("2026-11"), "Novembro de 2026");

  const seedPeriods = computeAvailablePeriodsFromReceipts(SEED_RECEIPTS);
  assert.deepEqual(seedPeriods, [
    {
      yearMonth: "2026-11",
      year: 2026,
      month: 11,
      receiptCount: 2,
      totalAmount: 304.8,
    },
  ]);

  const extraReceipts: Receipt[] = [
    ...SEED_RECEIPTS,
    {
      id: "rec-2025-12",
      accessKey: "35251200000000000000000000000000000000000001",
      storeId: "store-vichesse",
      purchasedAt: "2025-12-20T10:00:00-03:00",
      subtotalAmount: 50,
      discountAmount: 0,
      totalAmount: 50,
      itemCount: 1,
      source: "manual",
      extractionMode: "manual",
    },
    {
      id: "rec-2026-01",
      accessKey: "35260100000000000000000000000000000000000002",
      storeId: "store-vichesse",
      purchasedAt: "2026-01-05T10:00:00-03:00",
      subtotalAmount: 80.2,
      discountAmount: 0,
      totalAmount: 80.2,
      itemCount: 2,
      source: "manual",
      extractionMode: "manual",
    },
  ];

  const periods = computeAvailablePeriodsFromReceipts(extraReceipts);
  assert.equal(periods[0]?.yearMonth, "2026-11");
  assert.equal(periods[1]?.yearMonth, "2026-01");
  assert.equal(periods[2]?.yearMonth, "2025-12");

  const grouped = groupPeriodsByYear(periods);
  assert.equal(grouped.length, 2);
  assert.equal(grouped[0]?.year, 2026);
  assert.equal(grouped[0]?.receiptCount, 3);
  assert.equal(grouped[0]?.totalAmount, 385);
  assert.deepEqual(
    grouped[0]?.periods.map((p) => p.month),
    [11, 1]
  );
  assert.equal(grouped[1]?.year, 2025);
  assert.equal(grouped[1]?.totalAmount, 50);

  assert.equal(resolveDefaultPeriod(periods), "2026-11");
  assert.equal(resolveDefaultPeriod([]), "all");
  assert.equal(resolveNextPeriodAfterSave("all", "2026-12"), "all");
  assert.equal(resolveNextPeriodAfterSave("2026-11", "2026-11"), "2026-11");
  assert.equal(resolveNextPeriodAfterSave("2026-11", "2026-12"), "2026-12");
  assert.equal(reconcileSelectedPeriod("all", periods), "all");
  assert.equal(reconcileSelectedPeriod("2026-01", periods), "2026-01");
  assert.equal(reconcileSelectedPeriod("2024-03", periods), "2026-11");
  assert.equal(reconcileSelectedPeriod("2024-03", []), "all");
});
