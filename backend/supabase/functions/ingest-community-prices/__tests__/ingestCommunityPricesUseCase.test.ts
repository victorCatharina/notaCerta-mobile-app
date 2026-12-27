import assert from "node:assert/strict";
import test from "node:test";
import { IngestCommunityPricesUseCase } from "../application/ingestCommunityPricesUseCase.ts";
import {
  ICommunityIngestionRepository,
  IGeocoder,
  ResolvedCatalogIds,
} from "../domain/ports.ts";
import {
  CommunityStoreRecord,
  IngestCommunityPricesRequest,
  ObservationInsertRecord,
} from "../domain/types.ts";

const VALID_KEY = "35261101707818000616656020000377201602079847";
const OTHER_KEY = "35261143259548000406652240000273471840314731";

function createBasePayload(
  overrides?: Partial<IngestCommunityPricesRequest>
): IngestCommunityPricesRequest {
  return {
    accessKey: VALID_KEY,
    cnpj: "01.707.818/0006-16",
    storeName: "VICHESSE SGARIBOLDI SUPERMERCADOS LTDA",
    storeAddress: {
      raw: "RUA DAS FLORES, 123, CENTRO, CAMPINAS, SP",
      street: "RUA DAS FLORES, 123",
      neighborhood: "CENTRO",
      city: "CAMPINAS",
      uf: "SP",
      postalCode: "13010-000",
    },
    purchasedAt: "2026-11-14T21:34:56-03:00",
    items: [
      {
        canonicalKey: "creme-de-leite-200g",
        canonicalDisplayName: "Creme de Leite 200g",
        variantKey: "creme-de-leite-italac-200g",
        variantDisplayName: "Creme de Leite Italac 200g",
        brand: "Italac",
        packSize: 200,
        packUnit: "G",
        category: "Mercado (Mercearia)",
        quantity: 2,
        unit: "UN",
        unitPrice: 3.59,
        totalPrice: 7.18,
        lineDiscount: 0,
      },
      {
        canonicalKey: "creme-de-leite-200g",
        canonicalDisplayName: "Creme de Leite 200g",
        variantKey: "creme-de-leite-italac-200g",
        variantDisplayName: "Creme de Leite Italac 200g",
        brand: "Italac",
        packSize: 200,
        packUnit: "G",
        category: "Mercado (Mercearia)",
        quantity: 1,
        unit: "UN",
        unitPrice: 3.59,
        totalPrice: 3.59,
        lineDiscount: 0.6,
      },
    ],
    ...overrides,
  };
}

function createMockRepo(options?: {
  shareAllowed?: boolean;
  median30d?: number | null;
}): ICommunityIngestionRepository & {
  hashes: Set<string>;
  stores: Map<string, CommunityStoreRecord>;
  observations: ObservationInsertRecord[];
  audits: Array<{ contributorUserId: string; receiptHash: string }>;
} {
  const hashes = new Set<string>();
  const stores = new Map<string, CommunityStoreRecord>();
  const observations: ObservationInsertRecord[] = [];
  const audits: Array<{ contributorUserId: string; receiptHash: string }> = [];
  let nextStoreId = 1;
  let nextProductId = 10;

  return {
    hashes,
    stores,
    observations,
    audits,
    async getUserSharePreference() {
      return options?.shareAllowed ?? true;
    },
    async hasReceiptHash(hash) {
      return hashes.has(hash);
    },
    async upsertCommunityStore(input) {
      const existing = stores.get(input.cnpj);
      if (existing) return existing;
      const created: CommunityStoreRecord = {
        id: nextStoreId++,
        cnpj: input.cnpj,
        displayName: input.displayName,
        city: input.address?.city ?? null,
        uf: input.address?.uf ?? null,
        geocodeStatus: "pending",
      };
      stores.set(input.cnpj, created);
      return created;
    },
    async updateStoreGeocode(storeId, _coords, status) {
      for (const s of stores.values()) {
        if (s.id === storeId) s.geocodeStatus = status;
      }
    },
    async ensureCatalogProducts(items) {
      const out = new Map<string, ResolvedCatalogIds>();
      for (const it of items) {
        const key = `${it.canonicalKey}::${it.variantKey ?? ""}::${it.unit}`;
        out.set(key, {
          canonicalProductId: nextProductId++,
          productVariantId: it.variantKey ? nextProductId++ : null,
        });
      }
      return out;
    },
    async getMedianPrice30d() {
      return options?.median30d ?? null;
    },
    async saveObservationsAtomically(params) {
      if (hashes.has(params.receiptHash)) return 0;
      hashes.add(params.receiptHash);
      observations.push(...params.observations);
      audits.push({
        contributorUserId: params.contributorUserId,
        receiptHash: params.receiptHash,
      });
      return params.observations.length;
    },
  };
}

test("respects LGPD opt-out and stores 0 hashes or observations", async () => {
  const repo = createMockRepo({ shareAllowed: false });
  let geocodeCalls = 0;
  const geocoder: IGeocoder = {
    async geocode() {
      geocodeCalls++;
      return { lat: -22.9, lng: -47.0 };
    },
  };

  const uc = new IngestCommunityPricesUseCase(repo, geocoder, "test-pepper");
  const res = await uc.execute({
    userId: "user-1",
    payload: createBasePayload(),
  });

  assert.equal(res.status, "opted_out");
  assert.equal(res.observationsCreated, 0);
  assert.equal(repo.hashes.size, 0);
  assert.equal(repo.observations.length, 0);
  assert.equal(geocodeCalls, 0);
});

test("deduplicates repeated ingestion of the same NFC-e access key via HMAC hash", async () => {
  const repo = createMockRepo();
  const geocoder: IGeocoder = {
    async geocode() {
      return { lat: -22.9, lng: -47.0 };
    },
  };

  const uc = new IngestCommunityPricesUseCase(repo, geocoder, "test-pepper");
  const first = await uc.execute({
    userId: "user-1",
    payload: createBasePayload(),
  });
  const second = await uc.execute({
    userId: "user-2",
    payload: createBasePayload(),
  });

  assert.equal(first.status, "ingested");
  assert.equal(first.observationsCreated, 1);
  assert.equal(second.status, "duplicate_receipt");
  assert.equal(second.observationsCreated, 0);
  assert.equal(repo.observations.length, 1);
  assert.equal(repo.hashes.size, 1);
  assert.ok(!repo.hashes.has(VALID_KEY));
});

test("consolidates repeated lines, truncates observedAt to hour, sets +14d TTL, and strips receipt identity", async () => {
  const repo = createMockRepo({ median30d: 4.0 });
  const geocoder: IGeocoder = {
    async geocode() {
      return { lat: -22.9, lng: -47.0 };
    },
  };

  const uc = new IngestCommunityPricesUseCase(repo, geocoder, "test-pepper");
  const res = await uc.execute({
    userId: "user-1",
    payload: createBasePayload(),
  });

  assert.equal(res.status, "ingested");
  assert.equal(res.observationsCreated, 1);
  assert.equal(res.promosDetected, 1);

  const obs = repo.observations[0]!;
  assert.equal(obs.unitPrice, 3.39);
  assert.equal(obs.observedAt, "2026-11-15T00:00:00.000Z");
  assert.equal(obs.expiresAt, "2026-11-29T00:00:00.000Z");
  assert.equal(obs.isPromo, true);
  assert.equal(obs.promoDiscountPct, 15.25);
  assert.equal(obs.source, "verified_nfce");
  assert.equal("userId" in obs, false);
  assert.equal("receiptId" in obs, false);
  assert.equal("accessKey" in obs, false);
});

test("does not flag promo when discount is below 15% threshold", async () => {
  const repo = createMockRepo({ median30d: 3.8 });
  const geocoder: IGeocoder = {
    async geocode() {
      return { lat: -22.9, lng: -47.0 };
    },
  };

  const uc = new IngestCommunityPricesUseCase(repo, geocoder, "test-pepper");
  const res = await uc.execute({
    userId: "user-1",
    payload: createBasePayload(),
  });

  assert.equal(res.promosDetected, 0);
  assert.equal(repo.observations[0]?.isPromo, false);
  assert.equal(repo.observations[0]?.promoDiscountPct, null);
});

test("geocodes each CNPJ only once and gracefully handles geocoder failure", async () => {
  const repo = createMockRepo();
  let geocodeCalls = 0;
  const geocoder: IGeocoder = {
    async geocode() {
      geocodeCalls++;
      return { lat: -22.9056, lng: -47.0608 };
    },
  };

  const uc = new IngestCommunityPricesUseCase(repo, geocoder, "test-pepper");
  const r1 = await uc.execute({
    userId: "user-1",
    payload: createBasePayload({ accessKey: VALID_KEY }),
  });
  const r2 = await uc.execute({
    userId: "user-1",
    payload: createBasePayload({ accessKey: OTHER_KEY }),
  });

  assert.equal(r1.storeGeocodeStatus, "ok");
  assert.equal(r2.storeGeocodeStatus, "ok");
  assert.equal(geocodeCalls, 1);

  const repoFail = createMockRepo();
  const failingGeocoder: IGeocoder = {
    async geocode() {
      return null;
    },
  };
  const ucFail = new IngestCommunityPricesUseCase(
    repoFail,
    failingGeocoder,
    "test-pepper"
  );
  const rFail = await ucFail.execute({
    userId: "user-1",
    payload: createBasePayload(),
  });

  assert.equal(rFail.status, "ingested");
  assert.equal(rFail.observationsCreated, 1);
  assert.equal(rFail.storeGeocodeStatus, "failed");
});
