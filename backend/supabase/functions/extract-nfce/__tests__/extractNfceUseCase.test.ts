import assert from "node:assert/strict";
import test from "node:test";
import { SefazHttpFetcher } from "../adapters/sefazHttpFetcher.ts";
import { SefazParserRegistry, SefazSpHtmlParser } from "../adapters/sefazSpHtmlParser.ts";
import { ExtractNfceUseCase } from "../application/extractNfceUseCase.ts";
import { IAiEnricher, ICacheRepository, ISefazFetcher, UsageLogInput } from "../domain/ports.ts";
import {
  CatalogCandidate,
  CatalogEntry,
  ExtractionMode,
  NfceDomainError,
  ReceiptDraftDTO,
} from "../domain/types.ts";

const SAMPLE_KEY = "35261101707818000616656020000377201602079847";
const SAMPLE_QR = `https://www.nfce.fazenda.sp.gov.br/NFCeConsultaPublica/Paginas/ConsultaQRCode.aspx?p=${SAMPLE_KEY}|2|1|1|HASH`;

const SAMPLE_SEFAZ_HTML = `
<html><body>
  <div class="txtTopo">VICHESSE SGARIBOLDI SUPERMERCADOS LTDA</div>
  <div>CNPJ: 01.707.818/0006-16</div>
  <div>Emissão: 14/11/2026 21:34:00</div>
  <div class="chave">${SAMPLE_KEY}</div>
  <table id="tabResult">
    <tr>
      <td><span class="txtTit">Cebola Nacional KG</span>
          <span class="Rqtd">Qtde.: 0,090</span>
          <span class="RUN">UN: KG</span>
          <span class="RvlUnit">Vl. Unit.: 9,00</span></td>
      <td><span class="valor">0,81</span></td>
    </tr>
    <tr>
      <td><span class="txtTit">Refrigerante H2OH Citrus 1,5 L</span>
          <span class="Rqtd">Qtde.: 1</span>
          <span class="RUN">UN: UN</span>
          <span class="RvlUnit">Vl. Unit.: 8,19</span></td>
      <td><span class="valor">8,19</span></td>
    </tr>
  </table>
  <div id="totalNota">
    <div id="linhaTotal"><label>Valor a pagar R$:</label><span class="totalNumb">9,00</span></div>
  </div>
</body></html>
`;

function createMockCacheRepo(options?: {
  failUsageLog?: boolean;
  candidates?: CatalogCandidate[];
}): ICacheRepository & {
  receipts: Map<string, { draft: ReceiptDraftDTO; extractionMode: ExtractionMode }>;
  catalog: Map<string, CatalogEntry>;
  gtinCatalog: Map<string, CatalogEntry>;
  usageLogs: UsageLogInput[];
} {
  const receipts = new Map<string, { draft: ReceiptDraftDTO; extractionMode: ExtractionMode }>();
  const catalog = new Map<string, CatalogEntry>();
  const gtinCatalog = new Map<string, CatalogEntry>();
  const usageLogs: UsageLogInput[] = [];
  return {
    receipts,
    catalog,
    gtinCatalog,
    usageLogs,
    async getReceiptByAccessKey(key) {
      return receipts.get(key) ?? null;
    },
    async saveReceiptCache(draft, mode) {
      receipts.set(draft.accessKey, { draft, extractionMode: mode });
    },
    async getCatalogEntries(names) {
      const out = new Map<string, CatalogEntry>();
      for (const n of names) {
        const hit = catalog.get(n);
        if (hit) out.set(n, hit);
      }
      return out;
    },
    async getCatalogEntriesByGtin(gtins) {
      const out = new Map<string, CatalogEntry>();
      for (const g of gtins) {
        const hit = gtinCatalog.get(g);
        if (hit) out.set(g, hit);
      }
      return out;
    },
    async findCatalogCandidates() {
      return options?.candidates ?? [];
    },
    async upsertCatalogEntries(entries) {
      for (const e of entries) {
        catalog.set(e.normalizedRawName, e);
        if (e.gtinEan) gtinCatalog.set(e.gtinEan, e);
      }
    },
    async logAiUsage(input) {
      if (options?.failUsageLog) {
        throw new Error("Simulated telemetry DB failure");
      }
      usageLogs.push(input);
    },
  };
}

test("Tier 0: returns cached receipt with 0 SEFAZ fetches and 0 AI calls", async () => {
  const cache = createMockCacheRepo();
  cache.receipts.set(SAMPLE_KEY, {
    extractionMode: "deterministic_cached",
    draft: {
      accessKey: SAMPLE_KEY,
      uf: "35",
      storeName: "VICHESSE",
      cnpj: "01.707.818/0006-16",
      purchasedAt: "2026-11-14T21:34:00-03:00",
      subtotalAmount: 9.0,
      discountAmount: 0,
      paidTotalAmount: 9.0,
      items: [],
    },
  });

  let sefazCalls = 0;
  let aiCalls = 0;
  const fetcher: ISefazFetcher = {
    async fetchHtml() {
      sefazCalls++;
      return "";
    },
  };
  const ai: IAiEnricher = {
    async enrichItemNamesBatch() {
      aiCalls++;
      return { items: [], inputTokens: 0, outputTokens: 0 };
    },
    async extractFromCleanTextFallback() {
      aiCalls++;
      throw new Error("Should not run");
    },
  };

  const uc = new ExtractNfceUseCase(
    fetcher,
    new SefazParserRegistry().register(new SefazSpHtmlParser()),
    ai,
    cache
  );
  const res = await uc.execute({ qrPayload: SAMPLE_QR, userId: "u1" });
  assert.equal(res.meta.cacheHit, true);
  assert.equal(sefazCalls, 0);
  assert.equal(aiCalls, 0);
});

test("Tier 1 + Tier 2: deterministic HTML parser + 100% catalog cache hit uses 0 AI tokens", async () => {
  const cache = createMockCacheRepo();
  cache.catalog.set("cebola nacional kg", {
    normalizedRawName: "cebola nacional kg",
    cleanName: "Cebola Nacional",
    canonicalKey: "cebola",
    canonicalDisplayName: "Cebola",
    category: "Hortifruti",
  });
  cache.catalog.set("refrigerante h2oh citrus 1 5 l", {
    normalizedRawName: "refrigerante h2oh citrus 1 5 l",
    cleanName: "Refrigerante H2OH Citrus 1,5L",
    canonicalKey: "refrigerante-h2oh-citrus-1-5l",
    canonicalDisplayName: "Refrigerante H2OH Citrus 1,5L",
    category: "Bebidas",
  });

  let aiCalls = 0;
  const fetcher: ISefazFetcher = { async fetchHtml() { return SAMPLE_SEFAZ_HTML; } };
  const ai: IAiEnricher = {
    async enrichItemNamesBatch() {
      aiCalls++;
      return { items: [], inputTokens: 0, outputTokens: 0 };
    },
    async extractFromCleanTextFallback() {
      aiCalls++;
      throw new Error("Should not run");
    },
  };

  const uc = new ExtractNfceUseCase(
    fetcher,
    new SefazParserRegistry().register(new SefazSpHtmlParser()),
    ai,
    cache
  );
  const res = await uc.execute({ qrPayload: SAMPLE_QR, userId: "u1" });
  assert.equal(res.meta.cacheHit, false);
  assert.equal(res.meta.extractionMode, "deterministic_cached");
  assert.equal(res.meta.catalogCacheHits, 2);
  assert.equal(res.meta.aiItemsEnriched, 0);
  assert.equal(res.meta.hasTotalMismatch, false);
  assert.equal(aiCalls, 0);
  assert.equal(res.draft.items[0]?.category, "Hortifruti");
});

test("Tier 3: sends ONLY unseen items to Gemini batch and populates catalog cache", async () => {
  const cache = createMockCacheRepo();
  cache.catalog.set("cebola nacional kg", {
    normalizedRawName: "cebola nacional kg",
    cleanName: "Cebola Nacional",
    canonicalKey: "cebola",
    canonicalDisplayName: "Cebola",
    category: "Hortifruti",
  });

  let sentToAi: string[] = [];
  const fetcher: ISefazFetcher = { async fetchHtml() { return SAMPLE_SEFAZ_HTML; } };
  const ai: IAiEnricher = {
    async enrichItemNamesBatch(_store, uniqueItems) {
      sentToAi = uniqueItems.map((u) => u.rawName);
      return {
        items: uniqueItems.map((u) => ({
          normalizedRawName: u.normalizedRawName,
          cleanName: "Refrigerante H2OH Citrus 1,5L",
          canonicalKey: "h2oh-citrus-1-5l",
          canonicalDisplayName: "H2OH Citrus 1,5L",
          category: "Bebidas",
        })),
        inputTokens: 80,
        outputTokens: 35,
      };
    },
    async extractFromCleanTextFallback() {
      throw new Error("Should not run");
    },
  };

  const uc = new ExtractNfceUseCase(
    fetcher,
    new SefazParserRegistry().register(new SefazSpHtmlParser()),
    ai,
    cache
  );
  const res = await uc.execute({ qrPayload: SAMPLE_QR, userId: "u1" });
  assert.deepEqual(sentToAi, ["Refrigerante H2OH Citrus 1,5 L"]);
  assert.equal(res.meta.extractionMode, "deterministic_ai_batch");
  assert.equal(res.meta.catalogCacheHits, 1);
  assert.equal(res.meta.aiItemsEnriched, 1);
  assert.equal(res.meta.estimatedTokens, 115);
  assert.ok(cache.catalog.has("refrigerante h2oh citrus 1 5 l"));
});

test("Short-circuits on SEFAZ_CAPTCHA_REQUIRED without calling Gemini", async () => {
  const cache = createMockCacheRepo();
  let aiCalls = 0;
  const fetcher: ISefazFetcher = {
    async fetchHtml() {
      throw new NfceDomainError("SEFAZ_CAPTCHA_REQUIRED", 422, "CAPTCHA");
    },
  };
  const ai: IAiEnricher = {
    async enrichItemNamesBatch() {
      aiCalls++;
      return { items: [], inputTokens: 0, outputTokens: 0 };
    },
    async extractFromCleanTextFallback() {
      aiCalls++;
      throw new Error("Should not run");
    },
  };

  const uc = new ExtractNfceUseCase(
    fetcher,
    new SefazParserRegistry().register(new SefazSpHtmlParser()),
    ai,
    cache
  );
  await assert.rejects(
    () => uc.execute({ qrPayload: SAMPLE_QR, userId: "u1" }),
    (err: unknown) => err instanceof NfceDomainError && err.code === "SEFAZ_CAPTCHA_REQUIRED"
  );
  assert.equal(aiCalls, 0);
});

test("checkCache returns cached receipt on hit and null on miss", async () => {
  const cache = createMockCacheRepo();
  const fetcher: ISefazFetcher = {
    async fetchHtml() {
      throw new Error("Should not fetch SEFAZ during checkCache");
    },
  };
  const ai: IAiEnricher = {
    async enrichItemNamesBatch() {
      throw new Error("Should not run");
    },
    async extractFromCleanTextFallback() {
      throw new Error("Should not run");
    },
  };

  const uc = new ExtractNfceUseCase(
    fetcher,
    new SefazParserRegistry().register(new SefazSpHtmlParser()),
    ai,
    cache
  );

  const miss = await uc.checkCache(SAMPLE_QR);
  assert.equal(miss, null);

  cache.receipts.set(SAMPLE_KEY, {
    extractionMode: "deterministic_cached",
    draft: {
      accessKey: SAMPLE_KEY,
      uf: "35",
      storeName: "VICHESSE",
      cnpj: "01.707.818/0006-16",
      purchasedAt: "2026-11-14T21:34:00-03:00",
      subtotalAmount: 9.0,
      discountAmount: 0,
      paidTotalAmount: 9.0,
      items: [],
    },
  });

  const hit = await uc.checkCache(SAMPLE_QR);
  assert.ok(hit);
  assert.equal(hit.meta.cacheHit, true);
  assert.equal(hit.draft.accessKey, SAMPLE_KEY);
});

test("clientHtml succeeds via Tier 1 parser with 0 SEFAZ fetches and saves global cache", async () => {
  const cache = createMockCacheRepo();
  cache.catalog.set("cebola nacional kg", {
    normalizedRawName: "cebola nacional kg",
    cleanName: "Cebola Nacional",
    canonicalKey: "cebola",
    canonicalDisplayName: "Cebola",
    category: "Hortifruti",
  });
  cache.catalog.set("refrigerante h2oh citrus 1 5 l", {
    normalizedRawName: "refrigerante h2oh citrus 1 5 l",
    cleanName: "Refrigerante H2OH Citrus 1,5L",
    canonicalKey: "h2oh-citrus-1-5l",
    canonicalDisplayName: "H2OH Citrus 1,5L",
    category: "Bebidas",
  });

  let sefazCalls = 0;
  const fetcher: ISefazFetcher = {
    async fetchHtml() {
      sefazCalls++;
      return "";
    },
  };
  const ai: IAiEnricher = {
    async enrichItemNamesBatch() {
      throw new Error("Should not run");
    },
    async extractFromCleanTextFallback() {
      throw new Error("Should not run");
    },
  };

  const uc = new ExtractNfceUseCase(
    fetcher,
    new SefazParserRegistry().register(new SefazSpHtmlParser()),
    ai,
    cache
  );

  const res = await uc.execute({
    qrPayload: SAMPLE_QR,
    userId: "u1",
    clientHtml: SAMPLE_SEFAZ_HTML,
  });

  assert.equal(sefazCalls, 0);
  assert.equal(res.meta.extractionMode, "deterministic_cached");
  assert.equal(res.draft.items.length, 2);
  assert.ok(cache.receipts.has(SAMPLE_KEY));
});

test("clientHtml containing HTTP 200 soft-block throws SEFAZ_BLOCKED with 0 Gemini calls", async () => {
  const cache = createMockCacheRepo();
  let aiCalls = 0;
  const fetcher: ISefazFetcher = {
    async fetchHtml() {
      throw new Error("Should not run");
    },
  };
  const ai: IAiEnricher = {
    async enrichItemNamesBatch() {
      aiCalls++;
      return { items: [], inputTokens: 0, outputTokens: 0 };
    },
    async extractFromCleanTextFallback() {
      aiCalls++;
      throw new Error("Should not run");
    },
  };

  const uc = new ExtractNfceUseCase(
    fetcher,
    new SefazParserRegistry().register(new SefazSpHtmlParser()),
    ai,
    cache
  );

  const blockedHtml =
    "<html><body><h1>The requested URL was rejected</h1><p>Please consult with your administrator. Your support ID is 12345.</p></body></html>";

  await assert.rejects(
    () =>
      uc.execute({
        qrPayload: SAMPLE_QR,
        userId: "u1",
        clientHtml: blockedHtml,
      }),
    (err: unknown) => err instanceof NfceDomainError && err.code === "SEFAZ_BLOCKED"
  );
  assert.equal(aiCalls, 0);
});

test("clientHtml with mismatched accessKey throws INVALID_QR_PAYLOAD and skips global cache", async () => {
  const cache = createMockCacheRepo();
  const otherKey = "35261143259548000406652240000273471840314731";
  const mismatchedHtml = SAMPLE_SEFAZ_HTML.replace(SAMPLE_KEY, otherKey);

  const fetcher: ISefazFetcher = {
    async fetchHtml() {
      throw new Error("Should not run");
    },
  };
  const ai: IAiEnricher = {
    async enrichItemNamesBatch() {
      return { items: [], inputTokens: 0, outputTokens: 0 };
    },
    async extractFromCleanTextFallback() {
      throw new Error("Should not run");
    },
  };

  const uc = new ExtractNfceUseCase(
    fetcher,
    new SefazParserRegistry().register(new SefazSpHtmlParser()),
    ai,
    cache
  );

  await assert.rejects(
    () =>
      uc.execute({
        qrPayload: SAMPLE_QR,
        userId: "u1",
        clientHtml: mismatchedHtml,
      }),
    (err: unknown) =>
      err instanceof NfceDomainError && err.code === "INVALID_QR_PAYLOAD"
  );
  assert.equal(cache.receipts.size, 0);
});

test("clientHtml exceeding MAX_CLIENT_HTML_LENGTH throws INVALID_QR_PAYLOAD before parsing", async () => {
  const cache = createMockCacheRepo();
  const fetcher: ISefazFetcher = {
    async fetchHtml() {
      throw new Error("Should not run");
    },
  };
  const ai: IAiEnricher = {
    async enrichItemNamesBatch() {
      throw new Error("Should not run");
    },
    async extractFromCleanTextFallback() {
      throw new Error("Should not run");
    },
  };

  const uc = new ExtractNfceUseCase(
    fetcher,
    new SefazParserRegistry().register(new SefazSpHtmlParser()),
    ai,
    cache
  );

  const oversizedHtml = "<html>" + "a".repeat(600_005) + "</html>";

  await assert.rejects(
    () =>
      uc.execute({
        qrPayload: SAMPLE_QR,
        userId: "u1",
        clientHtml: oversizedHtml,
      }),
    (err: unknown) =>
      err instanceof NfceDomainError && err.code === "INVALID_QR_PAYLOAD"
  );
});

test("Telemetry: logs Tier 0 cache hit with requestId, status success, and cacheHit true", async () => {
  const cache = createMockCacheRepo();
  cache.receipts.set(SAMPLE_KEY, {
    extractionMode: "deterministic_cached",
    draft: {
      accessKey: SAMPLE_KEY,
      uf: "35",
      storeName: "VICHESSE",
      cnpj: "01.707.818/0006-16",
      purchasedAt: "2026-11-14T21:34:00-03:00",
      subtotalAmount: 9.0,
      discountAmount: 0,
      paidTotalAmount: 9.0,
      items: [],
    },
  });

  const uc = new ExtractNfceUseCase(
    { async fetchHtml() { return ""; } },
    new SefazParserRegistry().register(new SefazSpHtmlParser()),
    {
      async enrichItemNamesBatch() { return { items: [], inputTokens: 0, outputTokens: 0 }; },
      async extractFromCleanTextFallback() { throw new Error("Should not run"); },
    },
    cache
  );

  const res = await uc.execute({
    qrPayload: SAMPLE_QR,
    userId: "u1",
    requestId: "req-cache-1",
  });

  assert.equal(res.meta.requestId, "req-cache-1");
  assert.equal(cache.usageLogs.length, 1);
  assert.equal(cache.usageLogs[0]?.requestId, "req-cache-1");
  assert.equal(cache.usageLogs[0]?.cacheHit, true);
  assert.equal(cache.usageLogs[0]?.status, "success");
  assert.equal(cache.usageLogs[0]?.uf, "35");
  assert.equal(typeof cache.usageLogs[0]?.stageTimings?.cacheLookupMs, "number");
});

test("Telemetry: logs Tier 3 extraction with model, stageTimings, and survives logAiUsage failure", async () => {
  const cache = createMockCacheRepo();
  const uc = new ExtractNfceUseCase(
    { async fetchHtml() { return SAMPLE_SEFAZ_HTML; } },
    new SefazParserRegistry().register(new SefazSpHtmlParser()),
    {
      async enrichItemNamesBatch(_store, uniqueItems) {
        return {
          items: uniqueItems.map((u) => ({
            normalizedRawName: u.normalizedRawName,
            cleanName: u.rawName,
            canonicalKey: u.normalizedRawName.replace(/\s+/g, "-"),
            canonicalDisplayName: u.rawName,
            category: "Mercado (Mercearia)",
          })),
          inputTokens: 50,
          outputTokens: 20,
          model: "gemini-3.5-flash-lite",
        };
      },
      async extractFromCleanTextFallback() { throw new Error("Should not run"); },
    },
    cache
  );

  const res = await uc.execute({
    qrPayload: SAMPLE_QR,
    userId: "u1",
    requestId: "req-tier3-1",
  });

  assert.equal(res.meta.requestId, "req-tier3-1");
  assert.equal(cache.usageLogs.length, 1);
  assert.equal(cache.usageLogs[0]?.model, "gemini-3.5-flash-lite");
  assert.equal(cache.usageLogs[0]?.status, "success");
  assert.equal(cache.usageLogs[0]?.cacheHit, false);
  assert.equal(typeof cache.usageLogs[0]?.stageTimings?.sefazFetchMs, "number");
  assert.equal(typeof cache.usageLogs[0]?.stageTimings?.htmlParseMs, "number");
  assert.equal(typeof cache.usageLogs[0]?.stageTimings?.aiEnrichMs, "number");

  // Resilient even when logAiUsage throws
  const failingCache = createMockCacheRepo({ failUsageLog: true });
  const ucResilient = new ExtractNfceUseCase(
    { async fetchHtml() { return SAMPLE_SEFAZ_HTML; } },
    new SefazParserRegistry().register(new SefazSpHtmlParser()),
    {
      async enrichItemNamesBatch(_store, uniqueItems) {
        return {
          items: uniqueItems.map((u) => ({
            normalizedRawName: u.normalizedRawName,
            cleanName: u.rawName,
            canonicalKey: u.normalizedRawName.replace(/\s+/g, "-"),
            canonicalDisplayName: u.rawName,
            category: "Outros",
          })),
          inputTokens: 10,
          outputTokens: 5,
          model: "gemini-3.5-flash-lite",
        };
      },
      async extractFromCleanTextFallback() { throw new Error("Should not run"); },
    },
    failingCache
  );

  const resilientRes = await ucResilient.execute({
    qrPayload: SAMPLE_QR,
    userId: "u1",
    requestId: "req-resilient-1",
  });
  assert.equal(resilientRes.draft.items.length, 2);
});

test("Telemetry: logs error status and errorCode when SEFAZ fails", async () => {
  const cache = createMockCacheRepo();
  const uc = new ExtractNfceUseCase(
    {
      async fetchHtml() {
        throw new NfceDomainError("SEFAZ_BLOCKED", 403, "Blocked");
      },
    },
    new SefazParserRegistry().register(new SefazSpHtmlParser()),
    {
      async enrichItemNamesBatch() { return { items: [], inputTokens: 0, outputTokens: 0 }; },
      async extractFromCleanTextFallback() { throw new Error("Should not run"); },
    },
    cache
  );

  await assert.rejects(
    () =>
      uc.execute({
        qrPayload: SAMPLE_QR,
        userId: "u1",
        requestId: "req-err-1",
      }),
    (err: unknown) => err instanceof NfceDomainError && err.code === "SEFAZ_BLOCKED"
  );

  assert.equal(cache.usageLogs.length, 1);
  assert.equal(cache.usageLogs[0]?.requestId, "req-err-1");
  assert.equal(cache.usageLogs[0]?.status, "error");
  assert.equal(cache.usageLogs[0]?.errorCode, "SEFAZ_BLOCKED");
  assert.equal(cache.usageLogs[0]?.uf, "35");
});

test("SefazHttpFetcher fails fast with SEFAZ_BLOCKED on HTTP 403 and 429 without retrying", async () => {
  const originalFetch = globalThis.fetch;
  try {
    for (const status of [403, 429]) {
      let calls = 0;
      globalThis.fetch = async () => {
        calls++;
        return new Response("Forbidden", { status });
      };

      const fetcher = new SefazHttpFetcher(3);
      await assert.rejects(
        () => fetcher.fetchHtml(SAMPLE_QR),
        (err: unknown) =>
          err instanceof NfceDomainError &&
          err.code === "SEFAZ_BLOCKED" &&
          err.statusCode === 422
      );
      assert.equal(calls, 1, `Expected 1 fetch call for HTTP ${status}`);
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("SefazSpHtmlParser extracts valid GTIN-13, ignores SKU/scale barcode, extracts storeAddress and lineDiscount", () => {
  const richHtml = `
<html><body>
  <div class="txtCenter">
    <div class="txtTopo">SUPERMERCADO EXEMPLO LTDA</div>
    <div class="text">CNPJ: 01.707.818/0006-16</div>
    <div class="text">RUA DAS FLORES, 123, CENTRO, CAMPINAS, SP</div>
  </div>
  <div>Emissão: 14/11/2026 21:34:00</div>
  <div class="chave">${SAMPLE_KEY}</div>
  <table id="tabResult">
    <tr>
      <td><span class="txtTit">Leite Longa Vida Piracanjuba Integral 1L</span>
          <span class="RCod">(Código: 7891000100103)</span>
          <span class="Rqtd">Qtde.: 2</span>
          <span class="RUN">UN: UN</span>
          <span class="RvlUnit">Vl. Unit.: 5,69</span>
          <span class="RvlDesc">Desconto: 0,40</span></td>
      <td><span class="valor">11,38</span></td>
    </tr>
    <tr>
      <td><span class="txtTit">Pao Frances KG</span>
          <span class="RCod">(Código: 00412)</span>
          <span class="Rqtd">Qtde.: 0,300</span>
          <span class="RUN">UN: KG</span>
          <span class="RvlUnit">Vl. Unit.: 17,50</span></td>
      <td><span class="valor">5,25</span></td>
    </tr>
    <tr>
      <td><span class="txtTit">Carne Bovina KG</span>
          <span class="RCod">(Código: 2012345008977)</span>
          <span class="Rqtd">Qtde.: 0,500</span>
          <span class="RUN">UN: KG</span>
          <span class="RvlUnit">Vl. Unit.: 49,90</span></td>
      <td><span class="valor">24,95</span></td>
    </tr>
  </table>
  <div id="totalNota">
    <div id="linhaTotal"><label>Valor a pagar R$:</label><span class="totalNumb">41,18</span></div>
  </div>
</body></html>
`;

  const parser = new SefazSpHtmlParser();
  const parsed = parser.parse(richHtml, SAMPLE_KEY);
  assert.ok(parsed);
  assert.equal(parsed.storeAddress?.raw, "RUA DAS FLORES, 123, CENTRO, CAMPINAS, SP");
  assert.equal(parsed.storeAddress?.city, "CAMPINAS");
  assert.equal(parsed.storeAddress?.uf, "SP");
  assert.equal(parsed.storeAddress?.neighborhood, "CENTRO");
  assert.equal(parsed.items.length, 3);
  assert.equal(parsed.items[0]?.gtinEan, "7891000100103");
  assert.equal(parsed.items[0]?.lineDiscount, 0.4);
  assert.equal(parsed.items[1]?.gtinEan, null);
  assert.equal(parsed.items[1]?.lineDiscount, 0);
  assert.equal(parsed.items[2]?.gtinEan, null);
});

test("Tier 2 Step 1: exact GTIN hit resolves unseen raw name with 0 Gemini calls", async () => {
  const gtinHtml = `
<html><body>
  <div class="txtTopo">OUTRO MERCADO LTDA</div>
  <div>CNPJ: 43.259.548/0004-06</div>
  <div>Emissão: 15/11/2026 16:07:18</div>
  <div class="chave">${SAMPLE_KEY}</div>
  <table id="tabResult">
    <tr>
      <td><span class="txtTit">LT LV PIRAC INT 1L PROMO</span>
          <span class="RCod">(Código: 7891000100103)</span>
          <span class="Rqtd">Qtde.: 1</span>
          <span class="RUN">UN: UN</span>
          <span class="RvlUnit">Vl. Unit.: 5,49</span></td>
      <td><span class="valor">5,49</span></td>
    </tr>
  </table>
  <div id="totalNota">
    <div id="linhaTotal"><label>Valor a pagar R$:</label><span class="totalNumb">5,49</span></div>
  </div>
</body></html>
`;

  const cache = createMockCacheRepo();
  cache.gtinCatalog.set("7891000100103", {
    normalizedRawName: "leite longa vida piracanjuba integral 1l",
    cleanName: "Leite Longa Vida Piracanjuba Integral 1L",
    canonicalKey: "leite-longa-vida-1l",
    canonicalDisplayName: "Leite Longa Vida 1L",
    variantKey: "leite-longa-vida-piracanjuba-integral-1l",
    variantDisplayName: "Leite Longa Vida Piracanjuba Integral 1L",
    brand: "Piracanjuba",
    packSize: 1,
    packUnit: "L",
    gtinEan: "7891000100103",
    category: "Mercado (Mercearia)",
  });

  let aiCalls = 0;
  const uc = new ExtractNfceUseCase(
    { async fetchHtml() { return gtinHtml; } },
    new SefazParserRegistry().register(new SefazSpHtmlParser()),
    {
      async enrichItemNamesBatch() {
        aiCalls++;
        return { items: [], inputTokens: 0, outputTokens: 0 };
      },
      async extractFromCleanTextFallback() {
        aiCalls++;
        throw new Error("Should not run");
      },
    },
    cache
  );

  const res = await uc.execute({ qrPayload: SAMPLE_QR, userId: "u1" });
  assert.equal(aiCalls, 0);
  assert.equal(res.meta.extractionMode, "deterministic_cached");
  assert.equal(res.meta.gtinCacheHits, 1);
  assert.equal(res.meta.aiItemsEnriched, 0);
  assert.equal(res.draft.items[0]?.canonicalKey, "leite-longa-vida-1l");
  assert.equal(
    res.draft.items[0]?.variantKey,
    "leite-longa-vida-piracanjuba-integral-1l"
  );
  assert.equal(res.draft.items[0]?.brand, "Piracanjuba");
  assert.equal(res.draft.items[0]?.gtinEan, "7891000100103");
});

test("Tier 3 Step 3: sends pg_trgm candidates to Gemini and persists 2-level metadata with GTIN", async () => {
  const unseenGtinHtml = `
<html><body>
  <div class="txtTopo">SUPERMERCADO TESTE LTDA</div>
  <div>CNPJ: 43.259.548/0004-06</div>
  <div>Emissão: 16/11/2026 10:00:00</div>
  <div class="chave">${SAMPLE_KEY}</div>
  <table id="tabResult">
    <tr>
      <td><span class="txtTit">LEITE UHT PIRACANJUBA INT 1L</span>
          <span class="RCod">(Código: 7894900011517)</span>
          <span class="Rqtd">Qtde.: 1</span>
          <span class="RUN">UN: UN</span>
          <span class="RvlUnit">Vl. Unit.: 5,29</span></td>
      <td><span class="valor">5,29</span></td>
    </tr>
  </table>
  <div id="totalNota">
    <div id="linhaTotal"><label>Valor a pagar R$:</label><span class="totalNumb">5,29</span></div>
  </div>
</body></html>
`;

  const candidates: CatalogCandidate[] = [
    {
      entityType: "canonical",
      canonicalKey: "leite-longa-vida-1l",
      canonicalDisplayName: "Leite Longa Vida 1L",
      category: "Mercado (Mercearia)",
      similarityScore: 0.62,
    },
  ];
  const cache = createMockCacheRepo({ candidates });

  let receivedCandidates: CatalogCandidate[] = [];
  const uc = new ExtractNfceUseCase(
    { async fetchHtml() { return unseenGtinHtml; } },
    new SefazParserRegistry().register(new SefazSpHtmlParser()),
    {
      async enrichItemNamesBatch(_store, uniqueItems, cand) {
        receivedCandidates = cand ?? [];
        return {
          items: uniqueItems.map((u) => ({
            normalizedRawName: u.normalizedRawName,
            cleanName: "Leite UHT Piracanjuba Integral 1L",
            canonicalKey: "leite-longa-vida-1l",
            canonicalDisplayName: "Leite Longa Vida 1L",
            variantKey: "leite-uht-piracanjuba-integral-1l",
            variantDisplayName: "Leite UHT Piracanjuba Integral 1L",
            brand: "Piracanjuba",
            packSize: 1,
            packUnit: "L",
            category: "Mercado (Mercearia)",
          })),
          inputTokens: 90,
          outputTokens: 40,
          model: "gemini-3.5-flash-lite",
        };
      },
      async extractFromCleanTextFallback() {
        throw new Error("Should not run");
      },
    },
    cache
  );

  const res = await uc.execute({ qrPayload: SAMPLE_QR, userId: "u1" });
  assert.equal(receivedCandidates.length, 1);
  assert.equal(receivedCandidates[0]?.canonicalKey, "leite-longa-vida-1l");
  assert.equal(res.meta.trgmCandidatesUsed, 1);
  assert.equal(res.meta.gtinCacheHits, 0);
  assert.equal(res.draft.items[0]?.canonicalKey, "leite-longa-vida-1l");
  assert.equal(res.draft.items[0]?.variantKey, "leite-uht-piracanjuba-integral-1l");
  assert.equal(res.draft.items[0]?.brand, "Piracanjuba");
  assert.equal(res.draft.items[0]?.packSize, 1);
  assert.equal(res.draft.items[0]?.packUnit, "L");
  assert.equal(res.draft.items[0]?.gtinEan, "7894900011517");
  assert.ok(cache.gtinCatalog.has("7894900011517"));
  assert.equal(cache.usageLogs[0]?.trgmCandidatesUsed, 1);
});
