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
  updateItemCategory(itemId: string, category: CategoryName): Promise<void>;
}
