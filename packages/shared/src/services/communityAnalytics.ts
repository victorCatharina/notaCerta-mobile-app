import {
  CommunityBestOfferDTO,
  GeoScope,
  XrayStatus,
} from "../contracts/community";
import {
  CanonicalProduct,
  Receipt,
  ReceiptItem,
  ShoppingListItem,
  Store,
} from "../domain/entities";
import {
  compareProductPrices,
  OptimizedShoppingGroup,
  OptimizedShoppingPlan,
} from "./analytics";

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function classifyXrayPrice(
  paidUnitPrice: number,
  regionMedianPrice: number | null | undefined
): XrayStatus {
  if (
    !Number.isFinite(paidUnitPrice) ||
    paidUnitPrice <= 0 ||
    regionMedianPrice == null ||
    !Number.isFinite(regionMedianPrice) ||
    regionMedianPrice <= 0
  ) {
    return "no_data";
  }

  if (paidUnitPrice <= regionMedianPrice * 0.95) {
    return "good_deal";
  }
  if (paidUnitPrice <= regionMedianPrice * 1.08) {
    return "average";
  }
  return "expensive";
}

export function formatGeoScopeNotice(
  scopeApplied: GeoScope | "none",
  requestedRadiusKm: number,
  city?: string | null,
  uf?: string | null
): string | null {
  if (scopeApplied === "radius") return null;
  if (scopeApplied === "city") {
    const cityLabel = city?.trim() ? `de ${city.trim()}` : "da sua cidade";
    return `Poucos registros em ${requestedRadiusKm} km — exibindo preços ${cityLabel}.`;
  }
  if (scopeApplied === "state") {
    const ufLabel = uf?.trim() ? `de ${uf.trim().toUpperCase()}` : "da região";
    return `Poucos registros perto de você — exibindo preços ${ufLabel}.`;
  }
  return "Ainda não há registros comunitários equivalentes para esta compra.";
}

export function formatRelativeAgePtBr(
  isoDate: string,
  nowMs: number = Date.now()
): string {
  const parsedMs = new Date(isoDate).getTime();
  if (Number.isNaN(parsedMs)) return "";

  const diffMin = Math.max(0, Math.floor((nowMs - parsedMs) / 60_000));
  if (diffMin < 5) return "agora há pouco";
  if (diffMin < 60) return `há ${diffMin} min`;

  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `há ${diffHours}h`;
  if (diffHours < 48) return "ontem";

  const diffDays = Math.floor(diffHours / 24);
  return `há ${diffDays} dias`;
}

export function formatDistanceKm(distanceKm: number | null | undefined): string | null {
  if (distanceKm == null || !Number.isFinite(distanceKm) || distanceKm < 0) {
    return null;
  }
  if (distanceKm < 1) {
    return `${Math.round(distanceKm * 1000)} m`;
  }
  return `${distanceKm.toFixed(1).replace(".", ",")} km`;
}

export function optimizeShoppingListWithCommunity(
  listItems: ShoppingListItem[],
  communityOffers: CommunityBestOfferDTO[],
  fallbackItems: ReceiptItem[],
  fallbackReceipts: Receipt[],
  fallbackStores: Store[],
  canonicalProducts: CanonicalProduct[]
): OptimizedShoppingPlan {
  const offerByKey = new Map(
    communityOffers.map((o) => [o.canonicalKey, o])
  );
  const groupsMap = new Map<string, OptimizedShoppingGroup>();
  let estimatedTotal = 0;
  let checkedTotal = 0;
  let estimatedSavings = 0;
  let checkedCount = 0;

  for (const li of listItems) {
    const community = li.canonicalKey
      ? offerByKey.get(li.canonicalKey)
      : undefined;

    if (community) {
      const storeId = `community-${community.communityStoreId}`;
      const storeShortName = community.storeName;
      const bestUnitPrice = community.unitPrice;
      const itemTotal = round2(bestUnitPrice * li.quantity);
      const maxTotal = round2(
        Math.max(community.maxUnitPrice, bestUnitPrice) * li.quantity
      );

      estimatedTotal = round2(estimatedTotal + itemTotal);
      estimatedSavings = round2(
        estimatedSavings + Math.max(0, maxTotal - itemTotal)
      );
      if (li.checked) {
        checkedCount += 1;
        checkedTotal = round2(checkedTotal + itemTotal);
      }

      const distLabel = formatDistanceKm(community.distanceKm);
      const noteParts = [
        `R$ ${bestUnitPrice.toFixed(2).replace(".", ",")}/${li.unit.toLowerCase()}`,
        "Comunidade",
      ];
      if (community.isPromo) noteParts.push("Promoção");
      if (distLabel) noteParts.push(distLabel);

      const group = groupsMap.get(storeId) ?? {
        storeId,
        storeShortName,
        subtotal: 0,
        items: [],
      };
      group.subtotal = round2(group.subtotal + itemTotal);
      group.items.push({
        ...li,
        bestUnitPrice,
        estimatedTotal: itemTotal,
        note: noteParts.join(" · "),
      });
      groupsMap.set(storeId, group);
      continue;
    }

    const comp = li.canonicalKey
      ? compareProductPrices(
          li.canonicalKey,
          fallbackItems,
          fallbackReceipts,
          fallbackStores,
          canonicalProducts
        )
      : null;

    const bestOffer = comp?.offers[0];
    const storeId = bestOffer?.storeId ?? "unassigned";
    const storeShortName = bestOffer?.storeShortName ?? "Sem histórico ainda";
    const bestUnitPrice = bestOffer?.unitPrice ?? 0;
    const itemTotal = round2(bestUnitPrice * li.quantity);
    const maxTotal = round2((comp?.maxPrice ?? bestUnitPrice) * li.quantity);

    estimatedTotal = round2(estimatedTotal + itemTotal);
    estimatedSavings = round2(
      estimatedSavings + Math.max(0, maxTotal - itemTotal)
    );
    if (li.checked) {
      checkedCount += 1;
      checkedTotal = round2(checkedTotal + itemTotal);
    }

    const group = groupsMap.get(storeId) ?? {
      storeId,
      storeShortName,
      subtotal: 0,
      items: [],
    };
    group.subtotal = round2(group.subtotal + itemTotal);
    group.items.push({
      ...li,
      bestUnitPrice,
      estimatedTotal: itemTotal,
      note: bestOffer
        ? `R$ ${bestUnitPrice.toFixed(2).replace(".", ",")}/${li.unit.toLowerCase()} · Meu histórico`
        : "Preço não registrado",
    });
    groupsMap.set(storeId, group);
  }

  return {
    groups: Array.from(groupsMap.values()).sort((a, b) => b.subtotal - a.subtotal),
    estimatedTotal,
    checkedTotal,
    estimatedSavings,
    checkedCount,
    totalCount: listItems.length,
  };
}

/**
 * Flags manually reported unit prices that deviate sharply from the 30-day
 * regional/store median (> 3x or < 0.25x by default).
 */
export function checkPriceOutlier(
  unitPrice: number,
  median30d: number | null | undefined,
  maxMultiplier = 3,
  minMultiplier = 0.25
): { isOutlier: boolean; reason: "too_high" | "too_low" | null; ratio: number | null } {
  if (
    !Number.isFinite(unitPrice) ||
    unitPrice <= 0 ||
    median30d == null ||
    !Number.isFinite(median30d) ||
    median30d <= 0
  ) {
    return { isOutlier: false, reason: null, ratio: null };
  }

  const ratio = round2(unitPrice / median30d);
  if (unitPrice > median30d * maxMultiplier) {
    return { isOutlier: true, reason: "too_high", ratio };
  }
  if (unitPrice < median30d * minMultiplier) {
    return { isOutlier: true, reason: "too_low", ratio };
  }
  return { isOutlier: false, reason: null, ratio };
}
