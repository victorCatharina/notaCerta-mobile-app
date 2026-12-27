import { UnitType } from "../domain/units";

export interface ConsolidatableItemInput {
  canonicalKey: string;
  variantKey?: string | null;
  unit: UnitType;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
  lineDiscount?: number;
}

export interface ConsolidatedObservation {
  canonicalKey: string;
  variantKey: string | null;
  unit: UnitType;
  totalQuantity: number;
  effectiveTotal: number;
  effectiveUnitPrice: number;
  sourceLinesCount: number;
}

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function round3(value: number): number {
  return Math.round((value + Number.EPSILON) * 1000) / 1000;
}

/**
 * Consolidates repeated receipt lines into a single weighted-average unit price
 * observation per (canonicalKey, variantKey, unit). Only explicit line discounts
 * reduce the effective price; global receipt-level discounts are never prorated.
 */
export function consolidateItemsForCommunity(
  items: ConsolidatableItemInput[]
): ConsolidatedObservation[] {
  const buckets = new Map<
    string,
    {
      canonicalKey: string;
      variantKey: string | null;
      unit: UnitType;
      totalQuantity: number;
      effectiveTotal: number;
      sourceLinesCount: number;
    }
  >();

  for (const item of items) {
    const canonicalKey = (item.canonicalKey ?? "").trim();
    if (!canonicalKey) continue;
    if (!Number.isFinite(item.quantity) || item.quantity <= 0) continue;
    if (!Number.isFinite(item.totalPrice) || item.totalPrice <= 0) continue;

    const variantKey = item.variantKey?.trim() || null;
    const bucketKey = `${canonicalKey}::${variantKey ?? ""}::${item.unit}`;

    const rawDiscount = item.lineDiscount ?? 0;
    const lineDiscount =
      Number.isFinite(rawDiscount) && rawDiscount > 0 ? rawDiscount : 0;
    const effectiveLineTotal = Math.max(0, item.totalPrice - lineDiscount);
    if (effectiveLineTotal <= 0) continue;

    const existing = buckets.get(bucketKey);
    if (existing) {
      existing.totalQuantity += item.quantity;
      existing.effectiveTotal += effectiveLineTotal;
      existing.sourceLinesCount += 1;
    } else {
      buckets.set(bucketKey, {
        canonicalKey,
        variantKey,
        unit: item.unit,
        totalQuantity: item.quantity,
        effectiveTotal: effectiveLineTotal,
        sourceLinesCount: 1,
      });
    }
  }

  return Array.from(buckets.values())
    .map((b) => ({
      canonicalKey: b.canonicalKey,
      variantKey: b.variantKey,
      unit: b.unit,
      totalQuantity: round3(b.totalQuantity),
      effectiveTotal: round2(b.effectiveTotal),
      effectiveUnitPrice: round2(b.effectiveTotal / b.totalQuantity),
      sourceLinesCount: b.sourceLinesCount,
    }))
    .filter((o) => o.effectiveUnitPrice > 0);
}

/**
 * Truncates an ISO-8601 timestamp to the full UTC hour so community NFC-e
 * observations cannot be correlated back to an individual receipt basket.
 */
export function truncateToHourIso(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) {
    const fallback = new Date();
    fallback.setUTCMinutes(0, 0, 0);
    return fallback.toISOString();
  }
  parsed.setUTCMinutes(0, 0, 0);
  return parsed.toISOString();
}

/**
 * Computes whether a unit price qualifies as an automatic promotion against
 * the trailing 30-day median (default threshold: >= 15% below median).
 */
export function computePromoMetrics(
  unitPrice: number,
  median30d: number | null | undefined,
  threshold = 0.15
): { isPromo: boolean; promoDiscountPct: number | null } {
  if (
    !Number.isFinite(unitPrice) ||
    unitPrice <= 0 ||
    median30d == null ||
    !Number.isFinite(median30d) ||
    median30d <= 0
  ) {
    return { isPromo: false, promoDiscountPct: null };
  }

  const ratio = (median30d - unitPrice) / median30d;
  if (ratio + 1e-9 >= threshold) {
    return {
      isPromo: true,
      promoDiscountPct: round2(ratio * 100),
    };
  }
  return { isPromo: false, promoDiscountPct: null };
}
