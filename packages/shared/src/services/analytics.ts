import { CATEGORIES, CategoryName } from "../domain/categories";
import {
  CanonicalProduct,
  CategoryBreakdown,
  MonthlySummary,
  PriceComparison,
  Receipt,
  ReceiptItem,
  ShoppingListItem,
  Store,
  StorePriceOffer,
} from "../domain/entities";

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function calculateMonthlySummary(
  receipts: Receipt[],
  items: ReceiptItem[]
): MonthlySummary {
  const totalAmount =
    receipts.length > 0 && items.length === 0
      ? round2(receipts.reduce((acc, r) => acc + r.totalAmount, 0))
      : round2(items.reduce((acc, it) => acc + it.totalPrice, 0));
  const receiptCount = receipts.length;
  const itemCount = items.length;
  const averageTicket = receiptCount > 0 ? round2(totalAmount / receiptCount) : 0;
  return { totalAmount, receiptCount, itemCount, averageTicket };
}

export function calculateCategoryBreakdown(items: ReceiptItem[]): CategoryBreakdown[] {
  const grandTotal = items.reduce((acc, it) => acc + it.totalPrice, 0);
  const byCategory = new Map<CategoryName, { total: number; count: number }>();

  for (const cat of CATEGORIES) {
    byCategory.set(cat, { total: 0, count: 0 });
  }
  for (const item of items) {
    const entry = byCategory.get(item.category) ?? { total: 0, count: 0 };
    entry.total += item.totalPrice;
    entry.count += 1;
    byCategory.set(item.category, entry);
  }

  return Array.from(byCategory.entries())
    .map(([category, data]) => ({
      category,
      totalAmount: round2(data.total),
      percentage: grandTotal > 0 ? round2((data.total / grandTotal) * 100) : 0,
      itemCount: data.count,
    }))
    .filter((b) => b.itemCount > 0)
    .sort((a, b) => b.totalAmount - a.totalAmount);
}

export function compareProductPrices(
  canonicalKey: string,
  items: ReceiptItem[],
  receipts: Receipt[],
  stores: Store[],
  canonicalProducts: CanonicalProduct[] = []
): PriceComparison | null {
  const receiptMap = new Map(receipts.map((r) => [r.id, r]));
  const storeMap = new Map(stores.map((s) => [s.id, s]));

  const matching = items.filter((it) => it.canonicalKey === canonicalKey);
  if (matching.length === 0) return null;

  const latestByStore = new Map<string, StorePriceOffer>();
  for (const item of matching) {
    const receipt = receiptMap.get(item.receiptId);
    if (!receipt) continue;
    const store = storeMap.get(receipt.storeId);
    if (!store) continue;

    const existing = latestByStore.get(store.id);
    if (
      !existing ||
      receipt.purchasedAt > existing.purchasedAt ||
      (receipt.purchasedAt === existing.purchasedAt && item.unitPrice < existing.unitPrice)
    ) {
      latestByStore.set(store.id, {
        storeId: store.id,
        storeName: store.name,
        storeShortName: store.shortName,
        rawName: item.cleanName || item.rawName,
        unitPrice: item.unitPrice,
        unit: item.unit,
        purchasedAt: receipt.purchasedAt,
        diffFromBest: 0,
      });
    }
  }

  const offers = Array.from(latestByStore.values()).sort(
    (a, b) => a.unitPrice - b.unitPrice
  );
  if (offers.length === 0) return null;

  const minPrice = offers[0]!.unitPrice;
  const maxPrice = offers[offers.length - 1]!.unitPrice;
  const avgPrice = round2(
    offers.reduce((acc, o) => acc + o.unitPrice, 0) / offers.length
  );
  const savingPercent =
    maxPrice > 0 ? round2(((maxPrice - minPrice) / maxPrice) * 100) : 0;

  for (const offer of offers) {
    offer.diffFromBest = round2(offer.unitPrice - minPrice);
  }

  const canonical = canonicalProducts.find((c) => c.canonicalKey === canonicalKey);
  return {
    canonicalKey,
    displayName:
      canonical?.displayName ?? matching[0]!.canonicalDisplayName ?? matching[0]!.rawName,
    category: canonical?.defaultCategory ?? matching[0]!.category,
    unit: canonical?.defaultUnit ?? matching[0]!.unit,
    minPrice,
    avgPrice,
    maxPrice,
    savingPercent,
    offers,
  };
}

export function findTopSavingOpportunity(
  items: ReceiptItem[],
  receipts: Receipt[],
  stores: Store[],
  canonicalProducts: CanonicalProduct[]
): PriceComparison | null {
  let best: PriceComparison | null = null;
  for (const cp of canonicalProducts) {
    const comp = compareProductPrices(
      cp.canonicalKey,
      items,
      receipts,
      stores,
      canonicalProducts
    );
    if (!comp || comp.offers.length < 2) continue;
    if (!best || comp.savingPercent > best.savingPercent) {
      best = comp;
    }
  }
  return best;
}

export interface OptimizedShoppingGroup {
  storeId: string;
  storeShortName: string;
  subtotal: number;
  items: Array<
    ShoppingListItem & {
      bestUnitPrice: number;
      estimatedTotal: number;
      note: string;
    }
  >;
}

export interface OptimizedShoppingPlan {
  groups: OptimizedShoppingGroup[];
  estimatedTotal: number;
  checkedTotal: number;
  estimatedSavings: number;
  checkedCount: number;
  totalCount: number;
}

export function optimizeShoppingList(
  listItems: ShoppingListItem[],
  allItems: ReceiptItem[],
  receipts: Receipt[],
  stores: Store[],
  canonicalProducts: CanonicalProduct[]
): OptimizedShoppingPlan {
  const groupsMap = new Map<string, OptimizedShoppingGroup>();
  let estimatedTotal = 0;
  let checkedTotal = 0;
  let estimatedSavings = 0;
  let checkedCount = 0;

  for (const li of listItems) {
    const comp = li.canonicalKey
      ? compareProductPrices(
          li.canonicalKey,
          allItems,
          receipts,
          stores,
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
    estimatedSavings = round2(estimatedSavings + Math.max(0, maxTotal - itemTotal));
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
        ? `R$ ${bestUnitPrice.toFixed(2).replace(".", ",")}/${li.unit.toLowerCase()}`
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
