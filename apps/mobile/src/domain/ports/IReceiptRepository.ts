import {
  CanonicalProduct,
  CategoryName,
  ProductAlias,
  Receipt,
  ReceiptItem,
  Store,
} from "@notacerta/shared";

export interface ReceiptSnapshot {
  stores: Store[];
  receipts: Receipt[];
  items: ReceiptItem[];
  canonicalProducts: CanonicalProduct[];
  aliases: ProductAlias[];
}

export interface IReceiptRepository {
  init(): Promise<void>;
  getSnapshot(): Promise<ReceiptSnapshot>;
  findReceiptByAccessKey(accessKey: string): Promise<Receipt | null>;
  saveReceiptWithItems(
    store: Store,
    receipt: Receipt,
    items: ReceiptItem[]
  ): Promise<void>;
  updateItemCategory(itemId: string, category: CategoryName): Promise<void>;
}
