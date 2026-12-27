import {
  AvailablePeriod,
  CanonicalProduct,
  CategoryName,
  PaginatedReceiptItemsResult,
  PaginatedReceiptsResult,
  PeriodDashboardData,
  PeriodExportData,
  PeriodFilter,
  ProductAlias,
  PulledReceiptBundle,
  Receipt,
  ReceiptItem,
  ReceiptPageQuery,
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
  getAvailablePeriods(): Promise<AvailablePeriod[]>;
  getDashboardByPeriod(
    period: PeriodFilter,
    recentLimit?: number
  ): Promise<PeriodDashboardData>;
  getReceiptsPage(query: ReceiptPageQuery): Promise<PaginatedReceiptsResult>;
  getReceiptItemsPage(
    query: ReceiptPageQuery
  ): Promise<PaginatedReceiptItemsResult>;
  getExportDataByPeriod(period: PeriodFilter): Promise<PeriodExportData>;
  findReceiptByAccessKey(accessKey: string): Promise<Receipt | null>;
  saveReceiptWithItems(
    store: Store,
    receipt: Receipt,
    items: ReceiptItem[]
  ): Promise<void>;
  deleteReceiptById(receiptId: string): Promise<Receipt | null>;
  applyPulledReceipts(
    bundles: PulledReceiptBundle[]
  ): Promise<{ applied: number; deleted: number }>;
  updateItemCategory(itemId: string, category: CategoryName): Promise<void>;
}

export interface IMetadataRepository {
  init(): Promise<void>;
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
}
