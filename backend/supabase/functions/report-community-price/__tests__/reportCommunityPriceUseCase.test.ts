import assert from "node:assert/strict";
import test from "node:test";
import { ReportCommunityPriceUseCase } from "../application/reportCommunityPriceUseCase.ts";
import { ILabelOcrEnricher, IReportRepository } from "../domain/ports.ts";
import { ManualObservationInsert, ReportDomainError } from "../domain/types.ts";

function createMockRepo(options?: {
  hourly?: number;
  daily?: number;
  median30d?: number | null;
}): IReportRepository & { inserted: ManualObservationInsert[] } {
  const inserted: ManualObservationInsert[] = [];
  let nextId = 100;
  return {
    inserted,
    async getStoreById(storeId) {
      if (storeId !== 1) return null;
      return { id: 1, city: "Campinas", uf: "SP" };
    },
    async resolveProductByKeys(canonicalKey, variantKey) {
      if (canonicalKey !== "cebola" && canonicalKey !== "leite-longa-vida-1l") {
        return null;
      }
      return {
        canonicalProductId: canonicalKey === "cebola" ? 10 : 20,
        productVariantId: variantKey ? 200 : null,
      };
    },
    async getRecentReportCounts() {
      return {
        hourly: options?.hourly ?? 0,
        daily: options?.daily ?? 0,
      };
    },
    async getMedianPrice30d() {
      return options?.median30d ?? null;
    },
    async findCatalogCandidates() {
      return [
        {
          canonicalKey: "leite-longa-vida-1l",
          canonicalDisplayName: "Leite Longa Vida 1L",
          variantKey: "leite-longa-vida-piracanjuba-integral-1l",
          variantDisplayName: "Leite Longa Vida Piracanjuba Integral 1L",
        },
      ];
    },
    async insertManualObservation(input) {
      inserted.push(input);
      return { observationId: nextId++, expiresAt: input.expiresAt };
    },
  };
}

const mockOcr: ILabelOcrEnricher = {
  async extractFromLabelImage() {
    return {
      detectedProductName: "Leite Piracanjuba Integral 1L",
      detectedUnitPrice: 4.99,
      detectedUnit: "UN",
      isPromoLabel: true,
    };
  },
};

test("sets 48h TTL without label photo and 72h TTL with label photo", async () => {
  const repo = createMockRepo({ median30d: 9.0 });
  const uc = new ReportCommunityPriceUseCase(repo, mockOcr);

  const withoutPhoto = await uc.executeSubmit({
    userId: "user-1",
    payload: {
      mode: "submit",
      communityStoreId: 1,
      canonicalKey: "cebola",
      unit: "KG",
      unitPrice: 7.5,
      isPromo: true,
      hasLabelPhoto: false,
    },
  });
  const obs48 = repo.inserted[0]!;
  const diffHours48 =
    (new Date(obs48.expiresAt).getTime() - new Date(obs48.observedAt).getTime()) /
    3_600_000;
  assert.equal(Math.round(diffHours48), 48);
  assert.equal(withoutPhoto.status, "active");
  assert.equal(obs48.promoDiscountPct, 16.67);

  await uc.executeSubmit({
    userId: "user-1",
    payload: {
      mode: "submit",
      communityStoreId: 1,
      canonicalKey: "cebola",
      unit: "KG",
      unitPrice: 7.5,
      isPromo: true,
      hasLabelPhoto: true,
    },
  });
  const obs72 = repo.inserted[1]!;
  const diffHours72 =
    (new Date(obs72.expiresAt).getTime() - new Date(obs72.observedAt).getTime()) /
    3_600_000;
  assert.equal(Math.round(diffHours72), 72);
});

test("rejects >3x and <0.25x outliers unless confirmOutlier or hasLabelPhoto is set", async () => {
  const repo = createMockRepo({ median30d: 10.0 });
  const uc = new ReportCommunityPriceUseCase(repo, mockOcr);

  await assert.rejects(
    () =>
      uc.executeSubmit({
        userId: "user-1",
        payload: {
          mode: "submit",
          communityStoreId: 1,
          canonicalKey: "cebola",
          unit: "KG",
          unitPrice: 35.0,
          isPromo: false,
        },
      }),
    (err: unknown) =>
      err instanceof ReportDomainError &&
      err.code === "OUTLIER_CONFIRMATION_REQUIRED" &&
      err.statusCode === 422 &&
      err.details?.medianPrice === 10.0
  );

  await assert.rejects(
    () =>
      uc.executeSubmit({
        userId: "user-1",
        payload: {
          mode: "submit",
          communityStoreId: 1,
          canonicalKey: "cebola",
          unit: "KG",
          unitPrice: 2.0,
          isPromo: true,
        },
      }),
    (err: unknown) =>
      err instanceof ReportDomainError &&
      err.code === "OUTLIER_CONFIRMATION_REQUIRED"
  );

  const confirmed = await uc.executeSubmit({
    userId: "user-1",
    payload: {
      mode: "submit",
      communityStoreId: 1,
      canonicalKey: "cebola",
      unit: "KG",
      unitPrice: 35.0,
      isPromo: false,
      confirmOutlier: true,
    },
  });
  assert.equal(confirmed.status, "active");

  const withPhoto = await uc.executeSubmit({
    userId: "user-1",
    payload: {
      mode: "submit",
      communityStoreId: 1,
      canonicalKey: "cebola",
      unit: "KG",
      unitPrice: 2.0,
      isPromo: true,
      hasLabelPhoto: true,
    },
  });
  assert.equal(withPhoto.status, "active");
});

test("enforces hourly and daily rate limits with HTTP 429", async () => {
  const hourlyRepo = createMockRepo({ hourly: 15 });
  const ucHourly = new ReportCommunityPriceUseCase(hourlyRepo, mockOcr);
  await assert.rejects(
    () =>
      ucHourly.executeSubmit({
        userId: "user-1",
        payload: {
          mode: "submit",
          communityStoreId: 1,
          canonicalKey: "cebola",
          unit: "KG",
          unitPrice: 9.0,
          isPromo: false,
        },
      }),
    (err: unknown) =>
      err instanceof ReportDomainError &&
      err.code === "RATE_LIMIT_EXCEEDED" &&
      err.statusCode === 429
  );

  const dailyRepo = createMockRepo({ daily: 40 });
  const ucDaily = new ReportCommunityPriceUseCase(dailyRepo, mockOcr);
  await assert.rejects(
    () =>
      ucDaily.executeSubmit({
        userId: "user-1",
        payload: {
          mode: "submit",
          communityStoreId: 1,
          canonicalKey: "cebola",
          unit: "KG",
          unitPrice: 9.0,
          isPromo: false,
        },
      }),
    (err: unknown) =>
      err instanceof ReportDomainError &&
      err.code === "RATE_LIMIT_EXCEEDED" &&
      err.statusCode === 429
  );
});

test("ocr_label returns extracted fields and matched catalog candidates", async () => {
  const repo = createMockRepo();
  const uc = new ReportCommunityPriceUseCase(repo, mockOcr);
  const res = await uc.executeOcr({
    userId: "user-1",
    payload: {
      mode: "ocr_label",
      imageBase64: "dGVzdA==",
      mimeType: "image/jpeg",
    },
  });

  assert.equal(res.detectedProductName, "Leite Piracanjuba Integral 1L");
  assert.equal(res.detectedUnitPrice, 4.99);
  assert.equal(res.detectedUnit, "UN");
  assert.equal(res.isPromoLabel, true);
  assert.equal(res.matchedCandidates.length, 1);
  assert.equal(
    res.matchedCandidates[0]?.canonicalKey,
    "leite-longa-vida-1l"
  );
});
