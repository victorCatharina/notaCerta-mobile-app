import { CategoryName } from "../domain/categories";
import {
  CanonicalProduct,
  ProductAlias,
  Receipt,
  ReceiptItem,
  ShoppingListItem,
  Store,
} from "../domain/entities";
import { UnitType } from "../domain/units";
import { normalizeProductName } from "./categorizer";

export const SEED_STORES: Store[] = [
  {
    id: "store-vichesse",
    cnpj: "01.707.818/0006-16",
    name: "VICHESSE SGARIBOLDI SUPERMERCADOS LTDA",
    shortName: "Vichesse Sgariboldi",
  },
  {
    id: "store-cavicchiolli",
    cnpj: "43.259.548/0004-06",
    name: "Supermercados Cavicchiolli Ltda.",
    shortName: "Cavicchiolli",
  },
];

export const SEED_RECEIPTS: Receipt[] = [
  {
    id: "rec-vichesse-20261114",
    accessKey: "35261101707818000616656020000377201602079847",
    storeId: "store-vichesse",
    purchasedAt: "2026-11-14T21:34:00-03:00",
    subtotalAmount: 107.98,
    discountAmount: 0,
    totalAmount: 107.98,
    itemCount: 16,
    source: "seed",
    extractionMode: "manual",
  },
  {
    id: "rec-cavicchiolli-20261115",
    accessKey: "35261143259548000406652240000273471840314731",
    storeId: "store-cavicchiolli",
    purchasedAt: "2026-11-15T16:07:18-03:00",
    subtotalAmount: 196.82,
    discountAmount: 0,
    totalAmount: 196.82,
    itemCount: 26,
    source: "seed",
    extractionMode: "manual",
  },
];

export const SEED_CANONICAL_PRODUCTS: CanonicalProduct[] = [
  { canonicalKey: "cebola", displayName: "Cebola", defaultCategory: "Hortifruti", defaultUnit: "KG" },
  { canonicalKey: "leite-longa-vida-1l", displayName: "Leite Longa Vida 1L", defaultCategory: "Mercado (Mercearia)", defaultUnit: "UN" },
  { canonicalKey: "peito-frango-fatiado", displayName: "Peito de Frango Fatiado", defaultCategory: "Açougue & Frios", defaultUnit: "KG" },
  { canonicalKey: "ovos-brancos-12un", displayName: "Ovos Brancos 12 UN", defaultCategory: "Mercado (Mercearia)", defaultUnit: "UN" },
  { canonicalKey: "detergente-ype-500ml", displayName: "Detergente Ypê 500ml", defaultCategory: "Limpeza & Casa", defaultUnit: "UN" },
  { canonicalKey: "creme-de-leite-italac-200g", displayName: "Creme de Leite Italac 200g", defaultCategory: "Mercado (Mercearia)", defaultUnit: "UN" },
  { canonicalKey: "iogurte-natural-nestle-170g", displayName: "Iogurte Natural Nestlé 170g", defaultCategory: "Açougue & Frios", defaultUnit: "UN" },
];

const RAW_ALIAS_ENTRIES: Array<[string, string, string]> = [
  ["Cebola Nacional KG", "cebola", "Cebola"],
  ["Cebola Granel", "cebola", "Cebola"],
  ["Leite Longa Vida Piracanjuba Integral 1L", "leite-longa-vida-1l", "Leite Longa Vida 1L"],
  ["Leite Longa Vida Italac Desnatado 1L", "leite-longa-vida-1l", "Leite Longa Vida 1L"],
  ["Peito de Frango Fatiado KG", "peito-frango-fatiado", "Peito de Frango Fatiado"],
  ["Ovos Bregantin Branco Grande 12 Unidades", "ovos-brancos-12un", "Ovos Brancos 12 UN"],
  ["Detergente Líquido Ypê Neutro 500 ml", "detergente-ype-500ml", "Detergente Ypê 500ml"],
  ["Detergente Líquido Ypê Coco 500 ml", "detergente-ype-500ml", "Detergente Ypê 500ml"],
  ["Creme de Leite Italac TP 200g", "creme-de-leite-italac-200g", "Creme de Leite Italac 200g"],
  ["Iogurte Integral Nestlé Natural 170g", "iogurte-natural-nestle-170g", "Iogurte Natural Nestlé 170g"],
];

export const SEED_PRODUCT_ALIASES: ProductAlias[] = RAW_ALIAS_ENTRIES.map(
  ([raw, canonicalKey, canonicalDisplayName], idx) => ({
    id: `alias-${idx + 1}`,
    normalizedRawName: normalizeProductName(raw),
    canonicalKey,
    canonicalDisplayName,
  })
);

const ALIAS_LOOKUP = new Map<string, { key: string; display: string }>(
  SEED_PRODUCT_ALIASES.map((a) => [
    a.normalizedRawName,
    { key: a.canonicalKey, display: a.canonicalDisplayName ?? a.canonicalKey },
  ])
);

function buildItem(
  idx: number,
  receiptId: string,
  rawName: string,
  category: CategoryName,
  quantity: number,
  unit: UnitType,
  unitPrice: number,
  totalPrice: number
): ReceiptItem {
  const normalizedName = normalizeProductName(rawName);
  const alias = ALIAS_LOOKUP.get(normalizedName);
  return {
    id: `item-${idx}`,
    receiptId,
    rawName,
    cleanName: rawName,
    normalizedName,
    canonicalKey: alias?.key ?? normalizedName.replace(/\s+/g, "-"),
    canonicalDisplayName: alias?.display ?? rawName,
    category,
    quantity,
    unit,
    unitPrice,
    totalPrice,
    lineIndex: idx,
  };
}

export const SEED_ITEMS: ReceiptItem[] = [
  buildItem(1, "rec-vichesse-20261114", "Refrigerante H2OH Citrus 1,5 L", "Bebidas", 1, "UN", 8.19, 8.19),
  buildItem(2, "rec-vichesse-20261114", "Detergente Líquido Ypê Neutro 500 ml", "Limpeza & Casa", 1, "UN", 2.58, 2.58),
  buildItem(3, "rec-vichesse-20261114", "Detergente Líquido Ypê Coco 500 ml", "Limpeza & Casa", 1, "UN", 2.58, 2.58),
  buildItem(4, "rec-vichesse-20261114", "Ovos Bregantin Branco Grande 12 Unidades", "Mercado (Mercearia)", 1, "UN", 6.48, 6.48),
  buildItem(5, "rec-vichesse-20261114", "Ovos Bregantin Branco Grande 12 Unidades", "Mercado (Mercearia)", 1, "UN", 6.48, 6.48),
  buildItem(6, "rec-vichesse-20261114", "Cebola Nacional KG", "Hortifruti", 0.09, "KG", 9.0, 0.81),
  buildItem(7, "rec-vichesse-20261114", "Coração de Frango Resfriado KG", "Açougue & Frios", 0.388, "KG", 53.89, 20.91),
  buildItem(8, "rec-vichesse-20261114", "Peito de Frango Fatiado KG", "Açougue & Frios", 0.3, "KG", 29.9, 8.97),
  buildItem(9, "rec-vichesse-20261114", "Peito de Frango Fatiado KG", "Açougue & Frios", 0.298, "KG", 29.9, 8.91),
  buildItem(10, "rec-vichesse-20261114", "Margarina Doriana Com Sal 500G", "Açougue & Frios", 1, "UN", 6.99, 6.99),
  buildItem(11, "rec-vichesse-20261114", "Tomate Italiano KG", "Hortifruti", 0.6, "KG", 17.98, 10.79),
  buildItem(12, "rec-vichesse-20261114", "Batata Extra KG", "Hortifruti", 1.125, "KG", 7.99, 8.99),
  buildItem(13, "rec-vichesse-20261114", "Vagem KG", "Hortifruti", 0.295, "KG", 12.98, 3.83),
  buildItem(14, "rec-vichesse-20261114", "Macarrão Nissin Instantâneo Lámen Mônica Tomate 85G", "Mercado (Mercearia)", 1, "UN", 3.49, 3.49),
  buildItem(15, "rec-vichesse-20261114", "Macarrão Nissin Instantâneo Lámen Mônica Tomate 85G", "Mercado (Mercearia)", 1, "UN", 3.49, 3.49),
  buildItem(16, "rec-vichesse-20261114", "Macarrão Nissin Instantâneo Talharim Frango 100G", "Mercado (Mercearia)", 1, "UN", 4.49, 4.49),
  buildItem(17, "rec-cavicchiolli-20261115", "Cebola Granel", "Hortifruti", 0.758, "KG", 9.9, 7.5),
  buildItem(18, "rec-cavicchiolli-20261115", "Limão Taiti", "Hortifruti", 0.354, "KG", 15.8, 5.59),
  buildItem(19, "rec-cavicchiolli-20261115", "Alho Granel", "Hortifruti", 0.098, "KG", 29.8, 2.92),
  buildItem(20, "rec-cavicchiolli-20261115", "Abacate", "Hortifruti", 1.691, "KG", 4.99, 8.44),
  buildItem(21, "rec-cavicchiolli-20261115", "Amido de Milho Kisabor 500g", "Mercado (Mercearia)", 1, "UN", 9.49, 9.49),
  buildItem(22, "rec-cavicchiolli-20261115", "Leite Condensado Piracanjuba Semi Desnatado TP 395g", "Mercado (Mercearia)", 1, "UN", 6.95, 6.95),
  buildItem(23, "rec-cavicchiolli-20261115", "Leite Condensado Piracanjuba Semi Desnatado TP 395g", "Mercado (Mercearia)", 1, "UN", 6.95, 6.95),
  buildItem(24, "rec-cavicchiolli-20261115", "Achocolatado em Pó Nesquik Morango Lata 380g", "Mercado (Mercearia)", 1, "UN", 18.99, 18.99),
  buildItem(25, "rec-cavicchiolli-20261115", "Leite Longa Vida Piracanjuba Integral 1L", "Mercado (Mercearia)", 1, "UN", 5.69, 5.69),
  buildItem(26, "rec-cavicchiolli-20261115", "Leite Longa Vida Italac Desnatado 1L", "Mercado (Mercearia)", 1, "UN", 3.99, 3.99),
  buildItem(27, "rec-cavicchiolli-20261115", "Iogurte Integral Nestlé Natural 170g", "Açougue & Frios", 1, "UN", 4.69, 4.69),
  buildItem(28, "rec-cavicchiolli-20261115", "Mostarda Fugini Original Sachet 180g", "Mercado (Mercearia)", 1, "UN", 4.59, 4.59),
  buildItem(29, "rec-cavicchiolli-20261115", "Creme de Leite Italac TP 200g", "Mercado (Mercearia)", 1, "UN", 3.59, 3.59),
  buildItem(30, "rec-cavicchiolli-20261115", "Creme de Leite Italac TP 200g", "Mercado (Mercearia)", 1, "UN", 3.59, 3.59),
  buildItem(31, "rec-cavicchiolli-20261115", "Creme de Ricota President Light 200g", "Açougue & Frios", 1, "UN", 8.69, 8.69),
  buildItem(32, "rec-cavicchiolli-20261115", "Iogurte Integral Nestlé Natural 170g", "Açougue & Frios", 1, "UN", 4.69, 4.69),
  buildItem(33, "rec-cavicchiolli-20261115", "Shampoo 375ml Condicionador 170ml Elseve Glycol Gloss", "Higiene Pessoal", 1, "UN", 39.9, 39.9),
  buildItem(34, "rec-cavicchiolli-20261115", "Queijo Prato Monte Castelo Fatiado/Granel KG", "Açougue & Frios", 0.11, "KG", 49.9, 5.49),
  buildItem(35, "rec-cavicchiolli-20261115", "Molho Tarê Sakura 180ml", "Mercado (Mercearia)", 1, "UN", 11.49, 11.49),
  buildItem(36, "rec-cavicchiolli-20261115", "Polpa de Maracujá De Marchi 100g", "Hortifruti", 1, "UN", 5.29, 5.29),
  buildItem(37, "rec-cavicchiolli-20261115", "Polpa de Morango Polpanorte 100g", "Hortifruti", 1, "UN", 3.39, 3.39),
  buildItem(38, "rec-cavicchiolli-20261115", "Polpa de Morango Polpanorte 100g", "Hortifruti", 1, "UN", 3.39, 3.39),
  buildItem(39, "rec-cavicchiolli-20261115", "Polpa de Maracujá De Marchi 100g", "Hortifruti", 1, "UN", 5.29, 5.29),
  buildItem(40, "rec-cavicchiolli-20261115", "Mini Baguete com Queijo Especial KG", "Padaria & Lanches", 0.134, "KG", 42.9, 5.75),
  buildItem(41, "rec-cavicchiolli-20261115", "Mini Baguete com Gergelim KG", "Padaria & Lanches", 0.142, "KG", 29.9, 4.25),
  buildItem(42, "rec-cavicchiolli-20261115", "Pão Francês KG", "Padaria & Lanches", 0.348, "KG", 17.9, 6.23),
];

export const SEED_SHOPPING_LIST: ShoppingListItem[] = [
  { id: "sl-1", canonicalKey: "cebola", label: "Cebola", quantity: 1, unit: "KG", checked: false, createdAt: "2026-11-16T09:00:00-03:00" },
  { id: "sl-2", canonicalKey: "peito-frango-fatiado", label: "Peito de Frango Fatiado", quantity: 0.6, unit: "KG", checked: false, createdAt: "2026-11-16T09:01:00-03:00" },
  { id: "sl-3", canonicalKey: "detergente-ype-500ml", label: "Detergente Ypê Neutro", quantity: 2, unit: "UN", checked: true, createdAt: "2026-11-16T09:02:00-03:00" },
  { id: "sl-4", canonicalKey: "ovos-brancos-12un", label: "Ovos Brancos 12 UN", quantity: 1, unit: "UN", checked: false, createdAt: "2026-11-16T09:03:00-03:00" },
  { id: "sl-5", canonicalKey: "leite-longa-vida-1l", label: "Leite Longa Vida 1L", quantity: 2, unit: "UN", checked: false, createdAt: "2026-11-16T09:04:00-03:00" },
  { id: "sl-6", canonicalKey: "creme-de-leite-italac-200g", label: "Creme de Leite Italac 200g", quantity: 2, unit: "UN", checked: false, createdAt: "2026-11-16T09:05:00-03:00" },
  { id: "sl-7", canonicalKey: "iogurte-natural-nestle-170g", label: "Iogurte Natural Nestlé 170g", quantity: 2, unit: "UN", checked: false, createdAt: "2026-11-16T09:06:00-03:00" },
];
