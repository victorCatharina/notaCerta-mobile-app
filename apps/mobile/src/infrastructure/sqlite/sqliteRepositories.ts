import { Platform } from "react-native";
import * as SQLite from "expo-sqlite";
import {
  AvailablePeriod,
  calculateCategoryBreakdown,
  calculateMonthlySummary,
  CanonicalProduct,
  CategoryName,
  computeAvailablePeriodsFromReceipts,
  ExtractionMode,
  extractYearMonthFromIso,
  isValidYearMonth,
  matchesPendingExtraction,
  normalizeAccessKey,
  PaginatedReceiptItemsResult,
  PaginatedReceiptsResult,
  parseYearMonth,
  PendingExtraction,
  PeriodDashboardData,
  PeriodExportData,
  PeriodFilter,
  ProductAlias,
  PulledReceiptBundle,
  Receipt,
  ReceiptItem,
  ReceiptPageQuery,
  SEED_CANONICAL_PRODUCTS,
  SEED_ITEMS,
  SEED_PRODUCT_ALIASES,
  SEED_RECEIPTS,
  SEED_SHOPPING_LIST,
  SEED_STORES,
  ShoppingListItem,
  Store,
  UnitType,
  upsertPendingExtractionInList,
} from "@notacerta/shared";
import { IOfflineQueueRepository } from "../../domain/ports/IOfflineQueueRepository";
import {
  IMetadataRepository,
  IReceiptRepository,
  ReceiptSnapshot,
} from "../../domain/ports/IReceiptRepository";
import { IShoppingListRepository } from "../../domain/ports/IShoppingListRepository";
import {
  ISyncQueueRepository,
  PendingCloudSyncItem,
} from "../../domain/ports/ISyncQueueRepository";
import { telemetry } from "../telemetry/telemetryService";
import { SQLITE_PERIOD_INDEXES_DDL, SQLITE_SCHEMA_DDL } from "./schema";

let sharedDbPromise: Promise<SQLite.SQLiteDatabase> | null = null;
let transactionQueue: Promise<void> = Promise.resolve();

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

async function ensurePeriodSchema(db: SQLite.SQLiteDatabase): Promise<void> {
  const columns = await db.getAllAsync<{ name: string }>(
    "PRAGMA table_info(receipts)"
  );
  const hasYearMonthColumn = columns.some(
    (col) => col.name === "purchased_year_month"
  );
  if (!hasYearMonthColumn) {
    await db.execAsync(
      "ALTER TABLE receipts ADD COLUMN purchased_year_month TEXT NOT NULL DEFAULT ''"
    );
  }

  await db.execAsync(SQLITE_PERIOD_INDEXES_DDL);

  const missingRows = await db.getAllAsync<{
    id: string;
    purchased_at: string;
  }>(
    "SELECT id, purchased_at FROM receipts WHERE purchased_year_month = '' OR purchased_year_month IS NULL"
  );
  for (const row of missingRows) {
    const yearMonth = extractYearMonthFromIso(row.purchased_at);
    await db.runAsync(
      "UPDATE receipts SET purchased_year_month = ? WHERE id = ?",
      [yearMonth, row.id]
    );
  }

  const counts = await db.getFirstAsync<{
    receipt_count: number;
    summary_count: number;
  }>(
    "SELECT (SELECT COUNT(*) FROM receipts) as receipt_count, (SELECT COUNT(*) FROM receipt_period_summaries) as summary_count"
  );
  const shouldRebuild =
    (missingRows.length > 0 || (counts?.summary_count ?? 0) === 0) &&
    (counts?.receipt_count ?? 0) > 0;

  if (shouldRebuild) {
    const now = new Date().toISOString();
    const groups = await db.getAllAsync<{
      year_month: string;
      receipt_count: number;
      total_amount: number;
    }>(
      `SELECT purchased_year_month as year_month, COUNT(*) as receipt_count, ROUND(SUM(total_amount), 2) as total_amount
       FROM receipts
       WHERE purchased_year_month <> ''
       GROUP BY purchased_year_month`
    );
    await db.runAsync("DELETE FROM receipt_period_summaries");
    for (const group of groups) {
      const parsed = parseYearMonth(group.year_month);
      if (!parsed) continue;
      await db.runAsync(
        `INSERT INTO receipt_period_summaries (year_month, year, month, receipt_count, total_amount, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [
          group.year_month,
          parsed.year,
          parsed.month,
          group.receipt_count,
          round2(group.total_amount),
          now,
        ]
      );
    }
  }
}

async function upsertReceiptPeriodSummary(
  db: SQLite.SQLiteDatabase,
  yearMonth: string,
  totalAmount: number,
  updatedAt: string
): Promise<void> {
  const parsed = parseYearMonth(yearMonth);
  if (!parsed) return;
  await db.runAsync(
    `INSERT INTO receipt_period_summaries (year_month, year, month, receipt_count, total_amount, updated_at)
     VALUES (?, ?, ?, 1, ?, ?)
     ON CONFLICT(year_month) DO UPDATE SET
       receipt_count = receipt_count + 1,
       total_amount = ROUND(total_amount + excluded.total_amount, 2),
       updated_at = excluded.updated_at`,
    [yearMonth, parsed.year, parsed.month, round2(totalAmount), updatedAt]
  );
}

async function ensureV3Schema(db: SQLite.SQLiteDatabase): Promise<void> {
  const receiptCols = await db.getAllAsync<{ name: string }>(
    "PRAGMA table_info(receipts)"
  );
  const receiptColSet = new Set(receiptCols.map((c) => c.name));
  if (!receiptColSet.has("updated_at")) {
    await db.execAsync(
      "ALTER TABLE receipts ADD COLUMN updated_at TEXT NOT NULL DEFAULT ''"
    );
  }
  if (!receiptColSet.has("deleted_at")) {
    await db.execAsync("ALTER TABLE receipts ADD COLUMN deleted_at TEXT");
  }

  const itemCols = await db.getAllAsync<{ name: string }>(
    "PRAGMA table_info(receipt_items)"
  );
  const itemColSet = new Set(itemCols.map((c) => c.name));
  const itemAlterStatements: Array<[string, string]> = [
    ["variant_key", "ALTER TABLE receipt_items ADD COLUMN variant_key TEXT"],
    [
      "variant_display_name",
      "ALTER TABLE receipt_items ADD COLUMN variant_display_name TEXT",
    ],
    ["brand", "ALTER TABLE receipt_items ADD COLUMN brand TEXT"],
    ["pack_size", "ALTER TABLE receipt_items ADD COLUMN pack_size REAL"],
    ["pack_unit", "ALTER TABLE receipt_items ADD COLUMN pack_unit TEXT"],
    ["gtin_ean", "ALTER TABLE receipt_items ADD COLUMN gtin_ean TEXT"],
    [
      "line_discount",
      "ALTER TABLE receipt_items ADD COLUMN line_discount REAL NOT NULL DEFAULT 0",
    ],
  ];
  for (const [col, sql] of itemAlterStatements) {
    if (!itemColSet.has(col)) {
      await db.execAsync(sql);
    }
  }

  await db.execAsync(`
    CREATE TABLE IF NOT EXISTS app_metadata (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
}

async function getSqliteDb(): Promise<SQLite.SQLiteDatabase> {
  if (!sharedDbPromise) {
    sharedDbPromise = (async () => {
      try {
        const db = await SQLite.openDatabaseAsync("notacerta_v2.db");
        await db.execAsync(SQLITE_SCHEMA_DDL);
        await ensurePeriodSchema(db);
        await ensureV3Schema(db);
        return db;
      } catch (err) {
        sharedDbPromise = null;
        telemetry.captureException(err, {
          area: "sqlite",
          eventName: "sqlite_error",
          extra: { op: "openDatabase" },
        });
        throw err;
      }
    })();
  }
  return sharedDbPromise;
}

async function runInTransaction<T>(
  task: (db: SQLite.SQLiteDatabase) => Promise<T>
): Promise<T> {
  const db = await getSqliteDb();
  const next = transactionQueue.then(async () => {
    let result!: T;
    try {
      await db.withTransactionAsync(async () => {
        result = await task(db);
      });
    } catch (err) {
      telemetry.captureException(err, {
        area: "sqlite",
        eventName: "sqlite_error",
        extra: { op: "transaction" },
      });
      throw err;
    }
    return result;
  });
  transactionQueue = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

// -----------------------------------------------------------------------------
// In-Memory Implementations (Web & Fast Unit Tests â€” Liskov Substitutable)
// -----------------------------------------------------------------------------
export class MemoryReceiptRepository implements IReceiptRepository {
  private stores = [...SEED_STORES];
  private receipts = [...SEED_RECEIPTS];
  private items = [...SEED_ITEMS];
  private canonicalProducts = [...SEED_CANONICAL_PRODUCTS];
  private aliases = [...SEED_PRODUCT_ALIASES];

  async init(): Promise<void> {}

  async getSnapshot(): Promise<ReceiptSnapshot> {
    return {
      stores: [...this.stores],
      receipts: [...this.receipts].sort((a, b) =>
        b.purchasedAt.localeCompare(a.purchasedAt)
      ),
      items: [...this.items],
      canonicalProducts: [...this.canonicalProducts],
      aliases: [...this.aliases],
    };
  }

  private getSortedReceiptsByPeriod(period: PeriodFilter): Receipt[] {
    const sorted = [...this.receipts].sort((a, b) =>
      b.purchasedAt.localeCompare(a.purchasedAt)
    );
    if (period === "all" || !isValidYearMonth(period)) return sorted;
    return sorted.filter((r) => extractYearMonthFromIso(r.purchasedAt) === period);
  }

  async getAvailablePeriods(): Promise<AvailablePeriod[]> {
    return computeAvailablePeriodsFromReceipts(this.receipts);
  }

  async getDashboardByPeriod(
    period: PeriodFilter,
    recentLimit = 4
  ): Promise<PeriodDashboardData> {
    const periodReceipts = this.getSortedReceiptsByPeriod(period);
    const receiptIds = new Set(periodReceipts.map((r) => r.id));
    const periodItems = this.items.filter((it) => receiptIds.has(it.receiptId));
    return {
      summary: calculateMonthlySummary(periodReceipts, periodItems),
      categories: calculateCategoryBreakdown(periodItems),
      recentReceipts: periodReceipts.slice(0, recentLimit),
    };
  }

  async getReceiptsPage(
    query: ReceiptPageQuery
  ): Promise<PaginatedReceiptsResult> {
    const periodReceipts = this.getSortedReceiptsByPeriod(query.period);
    const storeMap = new Map(this.stores.map((s) => [s.id, s]));
    const receiptMap = new Map(periodReceipts.map((r) => [r.id, r]));
    const q = (query.query ?? "").trim().toLowerCase();
    const category = query.category ?? "Todas";

    const matchingItems = this.items.filter((it) => {
      const rec = receiptMap.get(it.receiptId);
      if (!rec) return false;
      if (category !== "Todas" && it.category !== category) return false;
      if (!q) return true;
      const st = storeMap.get(rec.storeId);
      return (
        (it.cleanName || it.rawName).toLowerCase().includes(q) ||
        it.rawName.toLowerCase().includes(q) ||
        (st?.name.toLowerCase().includes(q) ?? false) ||
        (st?.cnpj.includes(q) ?? false)
      );
    });

    const filteredReceipts =
      q || category !== "Todas"
        ? periodReceipts.filter((r) =>
            matchingItems.some((it) => it.receiptId === r.id)
          )
        : periodReceipts;

    const totalCount = filteredReceipts.length;
    const pageReceipts = filteredReceipts.slice(
      query.offset,
      query.offset + query.limit
    );
    const pageReceiptIds = new Set(pageReceipts.map((r) => r.id));
    const pageItems = matchingItems.filter((it) =>
      pageReceiptIds.has(it.receiptId)
    );

    return {
      receipts: pageReceipts,
      items: pageItems,
      totalCount,
      hasMore: query.offset + pageReceipts.length < totalCount,
    };
  }

  async getReceiptItemsPage(
    query: ReceiptPageQuery
  ): Promise<PaginatedReceiptItemsResult> {
    const periodReceipts = this.getSortedReceiptsByPeriod(query.period);
    const storeMap = new Map(this.stores.map((s) => [s.id, s]));
    const receiptMap = new Map(periodReceipts.map((r) => [r.id, r]));
    const receiptOrder = new Map(periodReceipts.map((r, idx) => [r.id, idx]));
    const q = (query.query ?? "").trim().toLowerCase();
    const category = query.category ?? "Todas";

    const matchingItems = this.items
      .filter((it) => {
        const rec = receiptMap.get(it.receiptId);
        if (!rec) return false;
        if (category !== "Todas" && it.category !== category) return false;
        if (!q) return true;
        const st = storeMap.get(rec.storeId);
        return (
          (it.cleanName || it.rawName).toLowerCase().includes(q) ||
          it.rawName.toLowerCase().includes(q) ||
          (st?.name.toLowerCase().includes(q) ?? false) ||
          (st?.cnpj.includes(q) ?? false)
        );
      })
      .sort((a, b) => {
        const orderA = receiptOrder.get(a.receiptId) ?? 0;
        const orderB = receiptOrder.get(b.receiptId) ?? 0;
        if (orderA !== orderB) return orderA - orderB;
        return a.lineIndex - b.lineIndex;
      });

    const totalCount = matchingItems.length;
    const pageItems = matchingItems.slice(
      query.offset,
      query.offset + query.limit
    );
    const pageReceiptIds = new Set(pageItems.map((it) => it.receiptId));
    const pageReceipts = periodReceipts.filter((r) => pageReceiptIds.has(r.id));

    return {
      items: pageItems,
      receipts: pageReceipts,
      totalCount,
      hasMore: query.offset + pageItems.length < totalCount,
    };
  }

  async getExportDataByPeriod(period: PeriodFilter): Promise<PeriodExportData> {
    const periodReceipts = this.getSortedReceiptsByPeriod(period);
    const receiptIds = new Set(periodReceipts.map((r) => r.id));
    return {
      receipts: periodReceipts,
      items: this.items.filter((it) => receiptIds.has(it.receiptId)),
      stores: [...this.stores],
    };
  }

  async findReceiptByAccessKey(accessKey: string): Promise<Receipt | null> {
    return this.receipts.find((r) => r.accessKey === accessKey) ?? null;
  }

  async saveReceiptWithItems(
    store: Store,
    receipt: Receipt,
    items: ReceiptItem[]
  ): Promise<void> {
    if (!this.stores.some((s) => s.cnpj === store.cnpj)) {
      this.stores.push(store);
    }
    if (!this.receipts.some((r) => r.accessKey === receipt.accessKey)) {
      this.receipts.push(receipt);
      this.items.push(...items);
    }
  }

  async updateItemCategory(itemId: string, category: CategoryName): Promise<void> {
    this.items = this.items.map((it) =>
      it.id === itemId ? { ...it, category } : it
    );
  }

  async deleteReceiptById(receiptId: string): Promise<Receipt | null> {
    const existing = this.receipts.find((r) => r.id === receiptId) ?? null;
    if (!existing) return null;
    this.receipts = this.receipts.filter((r) => r.id !== receiptId);
    this.items = this.items.filter((it) => it.receiptId !== receiptId);
    return existing;
  }

  async applyPulledReceipts(
    bundles: PulledReceiptBundle[]
  ): Promise<{ applied: number; deleted: number }> {
    let applied = 0;
    let deleted = 0;
    for (const bundle of bundles) {
      const existing = this.receipts.find(
        (r) => r.accessKey === bundle.receipt.accessKey
      );
      if (bundle.receipt.deletedAt) {
        if (existing) {
          this.receipts = this.receipts.filter((r) => r.id !== existing.id);
          this.items = this.items.filter((it) => it.receiptId !== existing.id);
          deleted += 1;
        }
        continue;
      }

      if (
        existing?.updatedAt &&
        bundle.receipt.updatedAt &&
        existing.updatedAt > bundle.receipt.updatedAt
      ) {
        continue;
      }

      let store = this.stores.find((s) => s.cnpj === bundle.store.cnpj);
      if (!store) {
        store = {
          id: `store-${bundle.store.cnpj.replace(/\D/g, "") || Date.now()}`,
          ...bundle.store,
        };
        this.stores.push(store);
      }

      const receiptId =
        existing?.id ?? `rec-${bundle.receipt.accessKey.slice(-12)}`;
      const nextReceipt: Receipt = {
        id: receiptId,
        storeId: store.id,
        ...bundle.receipt,
      };
      this.receipts = [
        ...this.receipts.filter((r) => r.id !== receiptId),
        nextReceipt,
      ];
      this.items = [
        ...this.items.filter((it) => it.receiptId !== receiptId),
        ...bundle.items.map((it, idx) => ({
          id: `item-${receiptId}-${it.lineIndex || idx + 1}`,
          receiptId,
          ...it,
        })),
      ];
      applied += 1;
    }
    return { applied, deleted };
  }
}

export class MemoryShoppingListRepository implements IShoppingListRepository {
  private items = [...SEED_SHOPPING_LIST];
  async init(): Promise<void> {}
  async getAll(): Promise<ShoppingListItem[]> {
    return [...this.items];
  }
  async add(item: ShoppingListItem): Promise<void> {
    this.items.push(item);
  }
  async toggle(itemId: string, checked: boolean): Promise<void> {
    this.items = this.items.map((i) =>
      i.id === itemId ? { ...i, checked } : i
    );
  }
  async remove(itemId: string): Promise<void> {
    this.items = this.items.filter((i) => i.id !== itemId);
  }
}

export class MemoryOfflineQueueRepository implements IOfflineQueueRepository {
  private queue: PendingExtraction[] = [];
  async init(): Promise<void> {}
  async getAll(): Promise<PendingExtraction[]> {
    return [...this.queue].sort((a, b) =>
      b.capturedAt.localeCompare(a.capturedAt)
    );
  }
  async findMatch(
    accessKey: string | null,
    qrPayload: string
  ): Promise<PendingExtraction | null> {
    const sorted = await this.getAll();
    return (
      sorted.find((item) =>
        matchesPendingExtraction(item, { accessKey, qrPayload })
      ) ?? null
    );
  }
  async enqueue(entry: PendingExtraction): Promise<void> {
    this.queue = upsertPendingExtractionInList(this.queue, entry);
  }
  async updateStatus(
    id: string,
    status: PendingExtraction["status"],
    lastError: string | null,
    capturedAt?: string
  ): Promise<void> {
    this.queue = this.queue.map((q) =>
      q.id === id
        ? { ...q, status, lastError, capturedAt: capturedAt ?? q.capturedAt }
        : q
    );
  }
  async remove(id: string): Promise<void> {
    this.queue = this.queue.filter((q) => q.id !== id);
  }
  async removeByMatch(
    accessKey: string | null,
    qrPayload?: string
  ): Promise<void> {
    if (!normalizeAccessKey(accessKey) && !qrPayload?.trim()) {
      return;
    }
    this.queue = this.queue.filter(
      (q) => !matchesPendingExtraction(q, { accessKey, qrPayload })
    );
  }
  async clear(): Promise<void> {
    this.queue = [];
  }
}

// -----------------------------------------------------------------------------
// SQLite Implementations (Native Android / iOS)
// -----------------------------------------------------------------------------
export class SqliteReceiptRepository implements IReceiptRepository {
  async init(): Promise<void> {
    await runInTransaction(async (db) => {
      const existing = await db.getFirstAsync<{ count: number }>(
        "SELECT COUNT(*) as count FROM receipts"
      );
      if (existing && existing.count > 0) return;

      const now = new Date().toISOString();
      for (const s of SEED_STORES) {
        await db.runAsync(
          "INSERT OR IGNORE INTO stores (id, cnpj, name, short_name, created_at) VALUES (?, ?, ?, ?, ?)",
          [s.id, s.cnpj, s.name, s.shortName, now]
        );
      }
      for (const cp of SEED_CANONICAL_PRODUCTS) {
        await db.runAsync(
          "INSERT OR IGNORE INTO canonical_products (canonical_key, display_name, default_category, default_unit) VALUES (?, ?, ?, ?)",
          [cp.canonicalKey, cp.displayName, cp.defaultCategory, cp.defaultUnit]
        );
      }
      for (const al of SEED_PRODUCT_ALIASES) {
        await db.runAsync(
          "INSERT OR IGNORE INTO product_aliases (id, normalized_raw_name, canonical_key, canonical_display_name, store_cnpj) VALUES (?, ?, ?, ?, ?)",
          [al.id, al.normalizedRawName, al.canonicalKey, al.canonicalDisplayName ?? null, al.storeCnpj ?? null]
        );
      }
      for (const r of SEED_RECEIPTS) {
        const yearMonth = extractYearMonthFromIso(r.purchasedAt);
        await db.runAsync(
          "INSERT OR IGNORE INTO receipts (id, access_key, store_id, purchased_at, purchased_year_month, subtotal_amount, discount_amount, total_amount, item_count, source, extraction_mode, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
          [
            r.id, r.accessKey, r.storeId, r.purchasedAt, yearMonth, r.subtotalAmount,
            r.discountAmount, r.totalAmount, r.itemCount, r.source, r.extractionMode, now,
          ]
        );
        await upsertReceiptPeriodSummary(db, yearMonth, r.totalAmount, now);
      }
      for (const it of SEED_ITEMS) {
        await db.runAsync(
          "INSERT OR IGNORE INTO receipt_items (id, receipt_id, raw_name, clean_name, normalized_name, canonical_key, canonical_display_name, category, quantity, unit, unit_price, total_price, line_index) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
          [
            it.id, it.receiptId, it.rawName, it.cleanName, it.normalizedName,
            it.canonicalKey, it.canonicalDisplayName, it.category, it.quantity,
            it.unit, it.unitPrice, it.totalPrice, it.lineIndex,
          ]
        );
      }
    });
  }

  async getSnapshot(): Promise<ReceiptSnapshot> {
    const db = await getSqliteDb();
    const storeRows = await db.getAllAsync<{
      id: string; cnpj: string; name: string; short_name: string;
    }>("SELECT id, cnpj, name, short_name FROM stores");

    const receiptRows = await db.getAllAsync<{
      id: string; access_key: string; store_id: string; purchased_at: string;
      subtotal_amount: number; discount_amount: number; total_amount: number;
      item_count: number; source: Receipt["source"]; extraction_mode: ExtractionMode;
    }>(
      "SELECT id, access_key, store_id, purchased_at, subtotal_amount, discount_amount, total_amount, item_count, source, extraction_mode FROM receipts ORDER BY purchased_at DESC"
    );

    const itemRows = await db.getAllAsync<{
      id: string; receipt_id: string; raw_name: string; clean_name: string;
      normalized_name: string; canonical_key: string; canonical_display_name: string;
      variant_key: string | null; variant_display_name: string | null;
      brand: string | null; pack_size: number | null; pack_unit: UnitType | null;
      gtin_ean: string | null; line_discount: number;
      category: CategoryName; quantity: number; unit: UnitType;
      unit_price: number; total_price: number; line_index: number;
    }>(
      "SELECT id, receipt_id, raw_name, clean_name, normalized_name, canonical_key, canonical_display_name, variant_key, variant_display_name, brand, pack_size, pack_unit, gtin_ean, line_discount, category, quantity, unit, unit_price, total_price, line_index FROM receipt_items ORDER BY line_index ASC"
    );

    const cpRows = await db.getAllAsync<{
      canonical_key: string; display_name: string; default_category: CategoryName; default_unit: UnitType;
    }>("SELECT canonical_key, display_name, default_category, default_unit FROM canonical_products");

    const aliasRows = await db.getAllAsync<{
      id: string; normalized_raw_name: string; canonical_key: string;
      canonical_display_name: string | null; store_cnpj: string | null;
    }>("SELECT id, normalized_raw_name, canonical_key, canonical_display_name, store_cnpj FROM product_aliases");

    return {
      stores: storeRows.map((r) => ({ id: r.id, cnpj: r.cnpj, name: r.name, shortName: r.short_name })),
      receipts: receiptRows.map((r) => ({
        id: r.id, accessKey: r.access_key, storeId: r.store_id, purchasedAt: r.purchased_at,
        subtotalAmount: r.subtotal_amount, discountAmount: r.discount_amount,
        totalAmount: r.total_amount, itemCount: r.item_count,
        source: r.source, extractionMode: r.extraction_mode,
      })),
      items: itemRows.map((r) => ({
        id: r.id, receiptId: r.receipt_id, rawName: r.raw_name, cleanName: r.clean_name,
        normalizedName: r.normalized_name, canonicalKey: r.canonical_key,
        canonicalDisplayName: r.canonical_display_name,
        variantKey: r.variant_key ?? null,
        variantDisplayName: r.variant_display_name ?? null,
        brand: r.brand ?? null,
        packSize: r.pack_size ?? null,
        packUnit: r.pack_unit ?? null,
        gtinEan: r.gtin_ean ?? null,
        lineDiscount: r.line_discount ?? 0,
        category: r.category,
        quantity: r.quantity, unit: r.unit, unitPrice: r.unit_price,
        totalPrice: r.total_price, lineIndex: r.line_index,
      })),
      canonicalProducts: cpRows.map((r) => ({
        canonicalKey: r.canonical_key, displayName: r.display_name,
        defaultCategory: r.default_category, defaultUnit: r.default_unit,
      })),
      aliases: aliasRows.map((r) => ({
        id: r.id, normalizedRawName: r.normalized_raw_name, canonicalKey: r.canonical_key,
        canonicalDisplayName: r.canonical_display_name ?? undefined,
        storeCnpj: r.store_cnpj ?? undefined,
      })),
    };
  }

  async getAvailablePeriods(): Promise<AvailablePeriod[]> {
    const db = await getSqliteDb();
    const rows = await db.getAllAsync<{
      year_month: string;
      year: number;
      month: number;
      receipt_count: number;
      total_amount: number;
    }>(
      `SELECT year_month, year, month, receipt_count, total_amount
       FROM receipt_period_summaries
       WHERE receipt_count > 0
       ORDER BY year DESC, month DESC`
    );
    return rows.map((r) => ({
      yearMonth: r.year_month,
      year: r.year,
      month: r.month,
      receiptCount: r.receipt_count,
      totalAmount: round2(r.total_amount),
    }));
  }

  async getDashboardByPeriod(
    period: PeriodFilter,
    recentLimit = 4
  ): Promise<PeriodDashboardData> {
    const db = await getSqliteDb();
    const useFilter = period !== "all" && isValidYearMonth(period);
    const params: (string | number)[] = useFilter ? [period] : [];
    const receiptWhere = useFilter ? "WHERE purchased_year_month = ?" : "";
    const joinedWhere = useFilter ? "WHERE r.purchased_year_month = ?" : "";

    const receiptAgg = await db.getFirstAsync<{
      receipt_count: number;
      receipts_total: number;
    }>(
      `SELECT COUNT(*) as receipt_count, COALESCE(SUM(total_amount), 0) as receipts_total
       FROM receipts ${receiptWhere}`,
      params
    );

    const categoryRows = await db.getAllAsync<{
      category: CategoryName;
      item_count: number;
      total_amount: number;
    }>(
      `SELECT ri.category as category, COUNT(*) as item_count, ROUND(SUM(ri.total_price), 2) as total_amount
       FROM receipt_items ri
       INNER JOIN receipts r ON r.id = ri.receipt_id
       ${joinedWhere}
       GROUP BY ri.category
       ORDER BY total_amount DESC`,
      params
    );

    const itemCount = categoryRows.reduce((acc, row) => acc + row.item_count, 0);
    const grandTotal = round2(
      categoryRows.reduce((acc, row) => acc + row.total_amount, 0)
    );
    const receiptCount = receiptAgg?.receipt_count ?? 0;
    const totalAmount =
      receiptCount > 0 && itemCount === 0
        ? round2(receiptAgg?.receipts_total ?? 0)
        : grandTotal;
    const averageTicket =
      receiptCount > 0 ? round2(totalAmount / receiptCount) : 0;

    const categories = categoryRows
      .filter((row) => row.item_count > 0)
      .map((row) => ({
        category: row.category,
        totalAmount: round2(row.total_amount),
        percentage:
          grandTotal > 0 ? round2((row.total_amount / grandTotal) * 100) : 0,
        itemCount: row.item_count,
      }));

    const recentRows = await db.getAllAsync<{
      id: string;
      access_key: string;
      store_id: string;
      purchased_at: string;
      subtotal_amount: number;
      discount_amount: number;
      total_amount: number;
      item_count: number;
      source: Receipt["source"];
      extraction_mode: ExtractionMode;
    }>(
      `SELECT id, access_key, store_id, purchased_at, subtotal_amount, discount_amount, total_amount, item_count, source, extraction_mode
       FROM receipts ${receiptWhere}
       ORDER BY purchased_at DESC
       LIMIT ?`,
      [...params, recentLimit]
    );

    return {
      summary: { totalAmount, receiptCount, itemCount, averageTicket },
      categories,
      recentReceipts: recentRows.map((r) => ({
        id: r.id,
        accessKey: r.access_key,
        storeId: r.store_id,
        purchasedAt: r.purchased_at,
        subtotalAmount: r.subtotal_amount,
        discountAmount: r.discount_amount,
        totalAmount: r.total_amount,
        itemCount: r.item_count,
        source: r.source,
        extractionMode: r.extraction_mode,
      })),
    };
  }

  async getReceiptsPage(
    query: ReceiptPageQuery
  ): Promise<PaginatedReceiptsResult> {
    const db = await getSqliteDb();
    const conditions: string[] = [];
    const params: (string | number)[] = [];

    if (query.period !== "all" && isValidYearMonth(query.period)) {
      conditions.push("r.purchased_year_month = ?");
      params.push(query.period);
    }

    const q = (query.query ?? "").trim().toLowerCase();
    const hasCategory = Boolean(query.category && query.category !== "Todas");

    if (hasCategory || q) {
      const existsConditions: string[] = ["ri.receipt_id = r.id"];
      if (hasCategory && query.category) {
        existsConditions.push("ri.category = ?");
        params.push(query.category);
      }
      if (q) {
        const pattern = `%${q}%`;
        existsConditions.push(
          "(LOWER(ri.clean_name) LIKE ? OR LOWER(ri.raw_name) LIKE ? OR LOWER(s.name) LIKE ? OR s.cnpj LIKE ?)"
        );
        params.push(pattern, pattern, pattern, `%${(query.query ?? "").trim()}%`);
      }
      conditions.push(
        `EXISTS (SELECT 1 FROM receipt_items ri WHERE ${existsConditions.join(" AND ")})`
      );
    }

    const whereClause =
      conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

    const countRow = await db.getFirstAsync<{ total: number }>(
      `SELECT COUNT(*) as total
       FROM receipts r
       LEFT JOIN stores s ON s.id = r.store_id
       ${whereClause}`,
      params
    );
    const totalCount = countRow?.total ?? 0;

    const receiptRows = await db.getAllAsync<{
      id: string;
      access_key: string;
      store_id: string;
      purchased_at: string;
      subtotal_amount: number;
      discount_amount: number;
      total_amount: number;
      item_count: number;
      source: Receipt["source"];
      extraction_mode: ExtractionMode;
    }>(
      `SELECT r.id, r.access_key, r.store_id, r.purchased_at, r.subtotal_amount, r.discount_amount, r.total_amount, r.item_count, r.source, r.extraction_mode
       FROM receipts r
       LEFT JOIN stores s ON s.id = r.store_id
       ${whereClause}
       ORDER BY r.purchased_at DESC
       LIMIT ? OFFSET ?`,
      [...params, query.limit, query.offset]
    );

    const receipts: Receipt[] = receiptRows.map((r) => ({
      id: r.id,
      accessKey: r.access_key,
      storeId: r.store_id,
      purchasedAt: r.purchased_at,
      subtotalAmount: r.subtotal_amount,
      discountAmount: r.discount_amount,
      totalAmount: r.total_amount,
      itemCount: r.item_count,
      source: r.source,
      extractionMode: r.extraction_mode,
    }));

    let items: ReceiptItem[] = [];
    if (receipts.length > 0) {
      const placeholders = receipts.map(() => "?").join(", ");
      const itemParams: (string | number)[] = receipts.map((r) => r.id);
      const itemConditions = [`receipt_id IN (${placeholders})`];
      if (hasCategory && query.category) {
        itemConditions.push("category = ?");
        itemParams.push(query.category);
      }

      const itemRows = await db.getAllAsync<{
        id: string;
        receipt_id: string;
        raw_name: string;
        clean_name: string;
        normalized_name: string;
        canonical_key: string;
        canonical_display_name: string;
        variant_key: string | null;
        variant_display_name: string | null;
        brand: string | null;
        pack_size: number | null;
        pack_unit: UnitType | null;
        gtin_ean: string | null;
        line_discount: number;
        category: CategoryName;
        quantity: number;
        unit: UnitType;
        unit_price: number;
        total_price: number;
        line_index: number;
      }>(
        `SELECT id, receipt_id, raw_name, clean_name, normalized_name, canonical_key, canonical_display_name, variant_key, variant_display_name, brand, pack_size, pack_unit, gtin_ean, line_discount, category, quantity, unit, unit_price, total_price, line_index
         FROM receipt_items
         WHERE ${itemConditions.join(" AND ")}
         ORDER BY line_index ASC`,
        itemParams
      );
      items = itemRows.map((r) => ({
        id: r.id,
        receiptId: r.receipt_id,
        rawName: r.raw_name,
        cleanName: r.clean_name,
        normalizedName: r.normalized_name,
        canonicalKey: r.canonical_key,
        canonicalDisplayName: r.canonical_display_name,
        variantKey: r.variant_key ?? null,
        variantDisplayName: r.variant_display_name ?? null,
        brand: r.brand ?? null,
        packSize: r.pack_size ?? null,
        packUnit: r.pack_unit ?? null,
        gtinEan: r.gtin_ean ?? null,
        lineDiscount: r.line_discount ?? 0,
        category: r.category,
        quantity: r.quantity,
        unit: r.unit,
        unitPrice: r.unit_price,
        totalPrice: r.total_price,
        lineIndex: r.line_index,
      }));
    }

    return {
      receipts,
      items,
      totalCount,
      hasMore: query.offset + receipts.length < totalCount,
    };
  }

  async getReceiptItemsPage(
    query: ReceiptPageQuery
  ): Promise<PaginatedReceiptItemsResult> {
    const db = await getSqliteDb();
    const conditions: string[] = [];
    const params: (string | number)[] = [];

    if (query.period !== "all" && isValidYearMonth(query.period)) {
      conditions.push("r.purchased_year_month = ?");
      params.push(query.period);
    }

    if (query.category && query.category !== "Todas") {
      conditions.push("ri.category = ?");
      params.push(query.category);
    }

    const rawQ = (query.query ?? "").trim();
    if (rawQ) {
      const lowerPattern = `%${rawQ.toLowerCase()}%`;
      conditions.push(
        "(LOWER(ri.clean_name) LIKE ? OR LOWER(ri.raw_name) LIKE ? OR LOWER(s.name) LIKE ? OR s.cnpj LIKE ?)"
      );
      params.push(lowerPattern, lowerPattern, lowerPattern, `%${rawQ}%`);
    }

    const whereClause =
      conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

    const countRow = await db.getFirstAsync<{ total: number }>(
      `SELECT COUNT(*) as total
       FROM receipt_items ri
       INNER JOIN receipts r ON r.id = ri.receipt_id
       LEFT JOIN stores s ON s.id = r.store_id
       ${whereClause}`,
      params
    );
    const totalCount = countRow?.total ?? 0;

    const rows = await db.getAllAsync<{
      id: string;
      receipt_id: string;
      raw_name: string;
      clean_name: string;
      normalized_name: string;
      canonical_key: string;
      canonical_display_name: string;
      variant_key: string | null;
      variant_display_name: string | null;
      brand: string | null;
      pack_size: number | null;
      pack_unit: UnitType | null;
      gtin_ean: string | null;
      line_discount: number;
      category: CategoryName;
      quantity: number;
      unit: UnitType;
      unit_price: number;
      total_price: number;
      line_index: number;
    }>(
      `SELECT ri.id, ri.receipt_id, ri.raw_name, ri.clean_name, ri.normalized_name, ri.canonical_key, ri.canonical_display_name, ri.variant_key, ri.variant_display_name, ri.brand, ri.pack_size, ri.pack_unit, ri.gtin_ean, ri.line_discount, ri.category, ri.quantity, ri.unit, ri.unit_price, ri.total_price, ri.line_index
       FROM receipt_items ri
       INNER JOIN receipts r ON r.id = ri.receipt_id
       LEFT JOIN stores s ON s.id = r.store_id
       ${whereClause}
       ORDER BY r.purchased_at DESC, ri.line_index ASC
       LIMIT ? OFFSET ?`,
      [...params, query.limit, query.offset]
    );

    const items: ReceiptItem[] = rows.map((r) => ({
      id: r.id,
      receiptId: r.receipt_id,
      rawName: r.raw_name,
      cleanName: r.clean_name,
      normalizedName: r.normalized_name,
      canonicalKey: r.canonical_key,
      canonicalDisplayName: r.canonical_display_name,
      variantKey: r.variant_key ?? null,
      variantDisplayName: r.variant_display_name ?? null,
      brand: r.brand ?? null,
      packSize: r.pack_size ?? null,
      packUnit: r.pack_unit ?? null,
      gtinEan: r.gtin_ean ?? null,
      lineDiscount: r.line_discount ?? 0,
      category: r.category,
      quantity: r.quantity,
      unit: r.unit,
      unitPrice: r.unit_price,
      totalPrice: r.total_price,
      lineIndex: r.line_index,
    }));

    let receipts: Receipt[] = [];
    const distinctIds = Array.from(new Set(items.map((it) => it.receiptId)));
    if (distinctIds.length > 0) {
      const placeholders = distinctIds.map(() => "?").join(", ");
      const receiptRows = await db.getAllAsync<{
        id: string;
        access_key: string;
        store_id: string;
        purchased_at: string;
        subtotal_amount: number;
        discount_amount: number;
        total_amount: number;
        item_count: number;
        source: Receipt["source"];
        extraction_mode: ExtractionMode;
      }>(
        `SELECT id, access_key, store_id, purchased_at, subtotal_amount, discount_amount, total_amount, item_count, source, extraction_mode
         FROM receipts
         WHERE id IN (${placeholders})`,
        distinctIds
      );
      receipts = receiptRows.map((r) => ({
        id: r.id,
        accessKey: r.access_key,
        storeId: r.store_id,
        purchasedAt: r.purchased_at,
        subtotalAmount: r.subtotal_amount,
        discountAmount: r.discount_amount,
        totalAmount: r.total_amount,
        itemCount: r.item_count,
        source: r.source,
        extractionMode: r.extraction_mode,
      }));
    }

    return {
      items,
      receipts,
      totalCount,
      hasMore: query.offset + items.length < totalCount,
    };
  }

  async getExportDataByPeriod(period: PeriodFilter): Promise<PeriodExportData> {
    const db = await getSqliteDb();
    const useFilter = period !== "all" && isValidYearMonth(period);
    const params: (string | number)[] = useFilter ? [period] : [];
    const receiptWhere = useFilter ? "WHERE purchased_year_month = ?" : "";
    const itemWhere = useFilter ? "WHERE r.purchased_year_month = ?" : "";

    const [storeRows, receiptRows, itemRows] = await Promise.all([
      db.getAllAsync<{
        id: string;
        cnpj: string;
        name: string;
        short_name: string;
      }>("SELECT id, cnpj, name, short_name FROM stores"),
      db.getAllAsync<{
        id: string;
        access_key: string;
        store_id: string;
        purchased_at: string;
        subtotal_amount: number;
        discount_amount: number;
        total_amount: number;
        item_count: number;
        source: Receipt["source"];
        extraction_mode: ExtractionMode;
      }>(
        `SELECT id, access_key, store_id, purchased_at, subtotal_amount, discount_amount, total_amount, item_count, source, extraction_mode
         FROM receipts ${receiptWhere}
         ORDER BY purchased_at DESC`,
        params
      ),
      db.getAllAsync<{
        id: string;
        receipt_id: string;
        raw_name: string;
        clean_name: string;
        normalized_name: string;
        canonical_key: string;
        canonical_display_name: string;
        variant_key: string | null;
        variant_display_name: string | null;
        brand: string | null;
        pack_size: number | null;
        pack_unit: UnitType | null;
        gtin_ean: string | null;
        line_discount: number;
        category: CategoryName;
        quantity: number;
        unit: UnitType;
        unit_price: number;
        total_price: number;
        line_index: number;
      }>(
        `SELECT ri.id, ri.receipt_id, ri.raw_name, ri.clean_name, ri.normalized_name, ri.canonical_key, ri.canonical_display_name, ri.variant_key, ri.variant_display_name, ri.brand, ri.pack_size, ri.pack_unit, ri.gtin_ean, ri.line_discount, ri.category, ri.quantity, ri.unit, ri.unit_price, ri.total_price, ri.line_index
         FROM receipt_items ri
         INNER JOIN receipts r ON r.id = ri.receipt_id
         ${itemWhere}
         ORDER BY r.purchased_at DESC, ri.line_index ASC`,
        params
      ),
    ]);

    return {
      stores: storeRows.map((r) => ({
        id: r.id,
        cnpj: r.cnpj,
        name: r.name,
        shortName: r.short_name,
      })),
      receipts: receiptRows.map((r) => ({
        id: r.id,
        accessKey: r.access_key,
        storeId: r.store_id,
        purchasedAt: r.purchased_at,
        subtotalAmount: r.subtotal_amount,
        discountAmount: r.discount_amount,
        totalAmount: r.total_amount,
        itemCount: r.item_count,
        source: r.source,
        extractionMode: r.extraction_mode,
      })),
      items: itemRows.map((r) => ({
        id: r.id,
        receiptId: r.receipt_id,
        rawName: r.raw_name,
        cleanName: r.clean_name,
        normalizedName: r.normalized_name,
        canonicalKey: r.canonical_key,
        canonicalDisplayName: r.canonical_display_name,
        variantKey: r.variant_key ?? null,
        variantDisplayName: r.variant_display_name ?? null,
        brand: r.brand ?? null,
        packSize: r.pack_size ?? null,
        packUnit: r.pack_unit ?? null,
        gtinEan: r.gtin_ean ?? null,
        lineDiscount: r.line_discount ?? 0,
        category: r.category,
        quantity: r.quantity,
        unit: r.unit,
        unitPrice: r.unit_price,
        totalPrice: r.total_price,
        lineIndex: r.line_index,
      })),
    };
  }

  async findReceiptByAccessKey(accessKey: string): Promise<Receipt | null> {
    const db = await getSqliteDb();
    const row = await db.getFirstAsync<{
      id: string; access_key: string; store_id: string; purchased_at: string;
      subtotal_amount: number; discount_amount: number; total_amount: number;
      item_count: number; source: Receipt["source"]; extraction_mode: ExtractionMode;
    }>(
      "SELECT id, access_key, store_id, purchased_at, subtotal_amount, discount_amount, total_amount, item_count, source, extraction_mode FROM receipts WHERE access_key = ?",
      [accessKey]
    );
    if (!row) return null;
    return {
      id: row.id, accessKey: row.access_key, storeId: row.store_id,
      purchasedAt: row.purchased_at, subtotalAmount: row.subtotal_amount,
      discountAmount: row.discount_amount, totalAmount: row.total_amount,
      itemCount: row.item_count, source: row.source, extractionMode: row.extraction_mode,
    };
  }

  async saveReceiptWithItems(
    store: Store,
    receipt: Receipt,
    items: ReceiptItem[]
  ): Promise<void> {
    const now = new Date().toISOString();
    const yearMonth = extractYearMonthFromIso(receipt.purchasedAt);
    await runInTransaction(async (db) => {
      await db.runAsync(
        "INSERT OR IGNORE INTO stores (id, cnpj, name, short_name, created_at) VALUES (?, ?, ?, ?, ?)",
        [store.id, store.cnpj, store.name, store.shortName, now]
      );
      await db.runAsync(
        "INSERT INTO receipts (id, access_key, store_id, purchased_at, purchased_year_month, subtotal_amount, discount_amount, total_amount, item_count, source, extraction_mode, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [
          receipt.id, receipt.accessKey, receipt.storeId, receipt.purchasedAt, yearMonth,
          receipt.subtotalAmount, receipt.discountAmount, receipt.totalAmount,
          receipt.itemCount, receipt.source, receipt.extractionMode, now,
          receipt.updatedAt || now,
        ]
      );
      await upsertReceiptPeriodSummary(db, yearMonth, receipt.totalAmount, now);
      for (const it of items) {
        await db.runAsync(
          "INSERT INTO receipt_items (id, receipt_id, raw_name, clean_name, normalized_name, canonical_key, canonical_display_name, variant_key, variant_display_name, brand, pack_size, pack_unit, gtin_ean, line_discount, category, quantity, unit, unit_price, total_price, line_index) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
          [
            it.id, it.receiptId, it.rawName, it.cleanName, it.normalizedName,
            it.canonicalKey, it.canonicalDisplayName,
            it.variantKey ?? null, it.variantDisplayName ?? null,
            it.brand ?? null, it.packSize ?? null, it.packUnit ?? null,
            it.gtinEan ?? null, it.lineDiscount ?? 0,
            it.category, it.quantity, it.unit, it.unitPrice, it.totalPrice, it.lineIndex,
          ]
        );
      }
    });
  }

  async updateItemCategory(itemId: string, category: CategoryName): Promise<void> {
    const db = await getSqliteDb();
    await db.runAsync("UPDATE receipt_items SET category = ? WHERE id = ?", [
      category,
      itemId,
    ]);
  }

  async deleteReceiptById(receiptId: string): Promise<Receipt | null> {
    return runInTransaction(async (db) => {
      const row = await db.getFirstAsync<{
        id: string;
        access_key: string;
        store_id: string;
        purchased_at: string;
        purchased_year_month: string;
        subtotal_amount: number;
        discount_amount: number;
        total_amount: number;
        item_count: number;
        source: Receipt["source"];
        extraction_mode: ExtractionMode;
      }>(
        "SELECT id, access_key, store_id, purchased_at, purchased_year_month, subtotal_amount, discount_amount, total_amount, item_count, source, extraction_mode FROM receipts WHERE id = ?",
        [receiptId]
      );
      if (!row) return null;

      await db.runAsync("DELETE FROM receipt_items WHERE receipt_id = ?", [
        receiptId,
      ]);
      await db.runAsync("DELETE FROM receipts WHERE id = ?", [receiptId]);

      const ym =
        row.purchased_year_month || extractYearMonthFromIso(row.purchased_at);
      await db.runAsync(
        `UPDATE receipt_period_summaries
         SET receipt_count = MAX(receipt_count - 1, 0),
             total_amount = ROUND(total_amount - ?, 2),
             updated_at = ?
         WHERE year_month = ?`,
        [round2(row.total_amount), new Date().toISOString(), ym]
      );
      await db.runAsync(
        "DELETE FROM receipt_period_summaries WHERE year_month = ? AND receipt_count <= 0",
        [ym]
      );

      return {
        id: row.id,
        accessKey: row.access_key,
        storeId: row.store_id,
        purchasedAt: row.purchased_at,
        subtotalAmount: row.subtotal_amount,
        discountAmount: row.discount_amount,
        totalAmount: row.total_amount,
        itemCount: row.item_count,
        source: row.source,
        extractionMode: row.extraction_mode,
      };
    });
  }

  async applyPulledReceipts(
    bundles: PulledReceiptBundle[]
  ): Promise<{ applied: number; deleted: number }> {
    if (bundles.length === 0) return { applied: 0, deleted: 0 };

    return runInTransaction(async (db) => {
      let applied = 0;
      let deleted = 0;
      let dirtySummaries = false;
      const now = new Date().toISOString();

      for (const bundle of bundles) {
        const existing = await db.getFirstAsync<{
          id: string;
          updated_at: string;
        }>(
          "SELECT id, updated_at FROM receipts WHERE access_key = ?",
          [bundle.receipt.accessKey]
        );

        if (bundle.receipt.deletedAt) {
          if (existing) {
            await db.runAsync("DELETE FROM receipt_items WHERE receipt_id = ?", [
              existing.id,
            ]);
            await db.runAsync("DELETE FROM receipts WHERE id = ?", [
              existing.id,
            ]);
            deleted += 1;
            dirtySummaries = true;
          }
          continue;
        }

        if (
          existing?.updated_at &&
          bundle.receipt.updatedAt &&
          existing.updated_at > bundle.receipt.updatedAt
        ) {
          continue;
        }

        let storeRow = await db.getFirstAsync<{ id: string }>(
          "SELECT id FROM stores WHERE cnpj = ?",
          [bundle.store.cnpj]
        );
        if (!storeRow) {
          const newStoreId = `store-${bundle.store.cnpj.replace(/\D/g, "") || Date.now()}`;
          await db.runAsync(
            "INSERT OR IGNORE INTO stores (id, cnpj, name, short_name, created_at) VALUES (?, ?, ?, ?, ?)",
            [
              newStoreId,
              bundle.store.cnpj,
              bundle.store.name,
              bundle.store.shortName,
              now,
            ]
          );
          storeRow = { id: newStoreId };
        }

        const receiptId =
          existing?.id ?? `rec-${bundle.receipt.accessKey.slice(-12)}`;
        const yearMonth = extractYearMonthFromIso(bundle.receipt.purchasedAt);

        if (existing) {
          await db.runAsync("DELETE FROM receipt_items WHERE receipt_id = ?", [
            receiptId,
          ]);
          await db.runAsync(
            `UPDATE receipts
             SET store_id = ?, purchased_at = ?, purchased_year_month = ?,
                 subtotal_amount = ?, discount_amount = ?, total_amount = ?,
                 item_count = ?, source = ?, extraction_mode = ?,
                 updated_at = ?, deleted_at = NULL
             WHERE id = ?`,
            [
              storeRow.id,
              bundle.receipt.purchasedAt,
              yearMonth,
              bundle.receipt.subtotalAmount,
              bundle.receipt.discountAmount,
              bundle.receipt.totalAmount,
              bundle.receipt.itemCount,
              bundle.receipt.source,
              bundle.receipt.extractionMode,
              bundle.receipt.updatedAt || now,
              receiptId,
            ]
          );
        } else {
          await db.runAsync(
            `INSERT INTO receipts (
               id, access_key, store_id, purchased_at, purchased_year_month,
               subtotal_amount, discount_amount, total_amount, item_count,
               source, extraction_mode, created_at, updated_at, deleted_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
            [
              receiptId,
              bundle.receipt.accessKey,
              storeRow.id,
              bundle.receipt.purchasedAt,
              yearMonth,
              bundle.receipt.subtotalAmount,
              bundle.receipt.discountAmount,
              bundle.receipt.totalAmount,
              bundle.receipt.itemCount,
              bundle.receipt.source,
              bundle.receipt.extractionMode,
              now,
              bundle.receipt.updatedAt || now,
            ]
          );
        }

        for (let idx = 0; idx < bundle.items.length; idx++) {
          const it = bundle.items[idx]!;
          const lineIdx = it.lineIndex || idx + 1;
          await db.runAsync(
            `INSERT INTO receipt_items (
               id, receipt_id, raw_name, clean_name, normalized_name,
               canonical_key, canonical_display_name, variant_key,
               variant_display_name, brand, pack_size, pack_unit, gtin_ean,
               line_discount, category, quantity, unit, unit_price, total_price, line_index
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              `item-${receiptId}-${lineIdx}`,
              receiptId,
              it.rawName,
              it.cleanName,
              it.normalizedName,
              it.canonicalKey,
              it.canonicalDisplayName,
              it.variantKey ?? null,
              it.variantDisplayName ?? null,
              it.brand ?? null,
              it.packSize ?? null,
              it.packUnit ?? null,
              it.gtinEan ?? null,
              it.lineDiscount ?? 0,
              it.category,
              it.quantity,
              it.unit,
              it.unitPrice,
              it.totalPrice,
              lineIdx,
            ]
          );
        }

        applied += 1;
        dirtySummaries = true;
      }

      if (dirtySummaries) {
        const groups = await db.getAllAsync<{
          year_month: string;
          receipt_count: number;
          total_amount: number;
        }>(
          `SELECT purchased_year_month as year_month, COUNT(*) as receipt_count, ROUND(SUM(total_amount), 2) as total_amount
           FROM receipts
           WHERE purchased_year_month <> ''
           GROUP BY purchased_year_month`
        );
        await db.runAsync("DELETE FROM receipt_period_summaries");
        for (const group of groups) {
          const parsed = parseYearMonth(group.year_month);
          if (!parsed) continue;
          await db.runAsync(
            `INSERT INTO receipt_period_summaries (year_month, year, month, receipt_count, total_amount, updated_at)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [
              group.year_month,
              parsed.year,
              parsed.month,
              group.receipt_count,
              round2(group.total_amount),
              now,
            ]
          );
        }
      }

      return { applied, deleted };
    });
  }
}

export class SqliteShoppingListRepository implements IShoppingListRepository {
  async init(): Promise<void> {
    await runInTransaction(async (db) => {
      const existing = await db.getFirstAsync<{ count: number }>(
        "SELECT COUNT(*) as count FROM shopping_list_items"
      );
      if (existing && existing.count > 0) return;

      for (const li of SEED_SHOPPING_LIST) {
        await db.runAsync(
          "INSERT OR IGNORE INTO shopping_list_items (id, canonical_key, label, quantity, unit, checked, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
          [li.id, li.canonicalKey, li.label, li.quantity, li.unit, li.checked ? 1 : 0, li.createdAt]
        );
      }
    });
  }

  async getAll(): Promise<ShoppingListItem[]> {
    const db = await getSqliteDb();
    const rows = await db.getAllAsync<{
      id: string; canonical_key: string | null; label: string;
      quantity: number; unit: UnitType; checked: number; created_at: string;
    }>("SELECT id, canonical_key, label, quantity, unit, checked, created_at FROM shopping_list_items ORDER BY created_at ASC");

    return rows.map((r) => ({
      id: r.id, canonicalKey: r.canonical_key, label: r.label,
      quantity: r.quantity, unit: r.unit, checked: Boolean(r.checked), createdAt: r.created_at,
    }));
  }

  async add(item: ShoppingListItem): Promise<void> {
    const db = await getSqliteDb();
    await db.runAsync(
      "INSERT INTO shopping_list_items (id, canonical_key, label, quantity, unit, checked, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      [item.id, item.canonicalKey, item.label, item.quantity, item.unit, item.checked ? 1 : 0, item.createdAt]
    );
  }

  async toggle(itemId: string, checked: boolean): Promise<void> {
    const db = await getSqliteDb();
    await db.runAsync("UPDATE shopping_list_items SET checked = ? WHERE id = ?", [
      checked ? 1 : 0,
      itemId,
    ]);
  }

  async remove(itemId: string): Promise<void> {
    const db = await getSqliteDb();
    await db.runAsync("DELETE FROM shopping_list_items WHERE id = ?", [itemId]);
  }
}

export class SqliteOfflineQueueRepository implements IOfflineQueueRepository {
  async init(): Promise<void> {
    await runInTransaction(async (db) => {
      await db.runAsync(
        `DELETE FROM pending_extractions
         WHERE rowid IN (
           SELECT rowid FROM (
             SELECT rowid,
                    ROW_NUMBER() OVER (
                      PARTITION BY COALESCE(NULLIF(TRIM(access_key), ''), TRIM(qr_payload))
                      ORDER BY captured_at DESC, rowid DESC
                    ) AS rn
             FROM pending_extractions
           )
           WHERE rn > 1
         )`
      );
    });
  }

  async getAll(): Promise<PendingExtraction[]> {
    const db = await getSqliteDb();
    const rows = await db.getAllAsync<{
      id: string; qr_payload: string; access_key: string | null;
      status: PendingExtraction["status"]; last_error: string | null; captured_at: string;
    }>("SELECT id, qr_payload, access_key, status, last_error, captured_at FROM pending_extractions ORDER BY captured_at DESC");

    return rows.map((r) => ({
      id: r.id, qrPayload: r.qr_payload, accessKey: r.access_key,
      status: r.status, lastError: r.last_error, capturedAt: r.captured_at,
    }));
  }

  async findMatch(
    accessKey: string | null,
    qrPayload: string
  ): Promise<PendingExtraction | null> {
    const normalizedAccessKey = normalizeAccessKey(accessKey);
    const normalizedPayload = qrPayload.trim();
    if (!normalizedAccessKey && !normalizedPayload) {
      return null;
    }

    const db = await getSqliteDb();
    let row: {
      id: string; qr_payload: string; access_key: string | null;
      status: PendingExtraction["status"]; last_error: string | null; captured_at: string;
    } | null = null;

    if (normalizedAccessKey && normalizedPayload) {
      row = await db.getFirstAsync(
        "SELECT id, qr_payload, access_key, status, last_error, captured_at FROM pending_extractions WHERE access_key = ? OR TRIM(qr_payload) = ? ORDER BY captured_at DESC LIMIT 1",
        [normalizedAccessKey, normalizedPayload]
      );
    } else if (normalizedAccessKey) {
      row = await db.getFirstAsync(
        "SELECT id, qr_payload, access_key, status, last_error, captured_at FROM pending_extractions WHERE access_key = ? ORDER BY captured_at DESC LIMIT 1",
        [normalizedAccessKey]
      );
    } else {
      row = await db.getFirstAsync(
        "SELECT id, qr_payload, access_key, status, last_error, captured_at FROM pending_extractions WHERE TRIM(qr_payload) = ? ORDER BY captured_at DESC LIMIT 1",
        [normalizedPayload]
      );
    }

    if (!row) return null;
    return {
      id: row.id, qrPayload: row.qr_payload, accessKey: row.access_key,
      status: row.status, lastError: row.last_error, capturedAt: row.captured_at,
    };
  }

  async enqueue(entry: PendingExtraction): Promise<void> {
    const qrPayload = entry.qrPayload.trim();
    const accessKey = normalizeAccessKey(entry.accessKey);
    await runInTransaction(async (db) => {
      if (accessKey) {
        await db.runAsync(
          "DELETE FROM pending_extractions WHERE id = ? OR access_key = ? OR TRIM(qr_payload) = ?",
          [entry.id, accessKey, qrPayload]
        );
      } else {
        await db.runAsync(
          "DELETE FROM pending_extractions WHERE id = ? OR TRIM(qr_payload) = ?",
          [entry.id, qrPayload]
        );
      }
      await db.runAsync(
        "INSERT INTO pending_extractions (id, qr_payload, access_key, status, last_error, captured_at) VALUES (?, ?, ?, ?, ?, ?)",
        [entry.id, qrPayload, accessKey, entry.status, entry.lastError, entry.capturedAt]
      );
    });
  }

  async updateStatus(
    id: string,
    status: PendingExtraction["status"],
    lastError: string | null,
    capturedAt?: string
  ): Promise<void> {
    const db = await getSqliteDb();
    if (capturedAt) {
      await db.runAsync(
        "UPDATE pending_extractions SET status = ?, last_error = ?, captured_at = ? WHERE id = ?",
        [status, lastError, capturedAt, id]
      );
    } else {
      await db.runAsync(
        "UPDATE pending_extractions SET status = ?, last_error = ? WHERE id = ?",
        [status, lastError, id]
      );
    }
  }

  async remove(id: string): Promise<void> {
    const db = await getSqliteDb();
    await db.runAsync("DELETE FROM pending_extractions WHERE id = ?", [id]);
  }

  async removeByMatch(
    accessKey: string | null,
    qrPayload?: string
  ): Promise<void> {
    const normalizedAccessKey = normalizeAccessKey(accessKey);
    const normalizedPayload = qrPayload?.trim() ?? "";
    if (!normalizedAccessKey && !normalizedPayload) {
      return;
    }

    const db = await getSqliteDb();
    if (normalizedAccessKey && normalizedPayload) {
      await db.runAsync(
        "DELETE FROM pending_extractions WHERE access_key = ? OR TRIM(qr_payload) = ?",
        [normalizedAccessKey, normalizedPayload]
      );
    } else if (normalizedAccessKey) {
      await db.runAsync(
        "DELETE FROM pending_extractions WHERE access_key = ?",
        [normalizedAccessKey]
      );
    } else {
      await db.runAsync(
        "DELETE FROM pending_extractions WHERE TRIM(qr_payload) = ?",
        [normalizedPayload]
      );
    }
  }

  async clear(): Promise<void> {
    const db = await getSqliteDb();
    await db.runAsync("DELETE FROM pending_extractions");
  }
}

export class MemorySyncQueueRepository implements ISyncQueueRepository {
  private items: PendingCloudSyncItem[] = [];
  async init(): Promise<void> {}
  async getAll(): Promise<PendingCloudSyncItem[]> {
    return [...this.items];
  }
  async upsert(item: PendingCloudSyncItem): Promise<void> {
    const idx = this.items.findIndex((i) => i.id === item.id);
    if (idx >= 0) {
      this.items[idx] = item;
    } else {
      this.items.push(item);
    }
  }
  async markFailed(id: string, lastError: string): Promise<void> {
    this.items = this.items.map((i) =>
      i.id === id
        ? {
            ...i,
            retryCount: i.retryCount + 1,
            lastError,
            updatedAt: new Date().toISOString(),
          }
        : i
    );
  }
  async remove(id: string): Promise<void> {
    this.items = this.items.filter((i) => i.id !== id);
  }
}

export class SqliteSyncQueueRepository implements ISyncQueueRepository {
  async init(): Promise<void> {
    await getSqliteDb();
  }

  async getAll(): Promise<PendingCloudSyncItem[]> {
    const db = await getSqliteDb();
    const rows = await db.getAllAsync<{
      id: string;
      entity_type: PendingCloudSyncItem["entityType"];
      entity_id: string;
      payload_json: string;
      retry_count: number;
      last_error: string | null;
      updated_at: string;
    }>(
      "SELECT id, entity_type, entity_id, payload_json, retry_count, last_error, updated_at FROM pending_cloud_sync ORDER BY updated_at ASC"
    );

    return rows.map((r) => ({
      id: r.id,
      entityType: r.entity_type,
      entityId: r.entity_id,
      payloadJson: r.payload_json,
      retryCount: r.retry_count,
      lastError: r.last_error,
      updatedAt: r.updated_at,
    }));
  }

  async upsert(item: PendingCloudSyncItem): Promise<void> {
    const db = await getSqliteDb();
    await db.runAsync(
      `INSERT INTO pending_cloud_sync (id, entity_type, entity_id, payload_json, retry_count, last_error, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         payload_json = excluded.payload_json,
         retry_count = excluded.retry_count,
         last_error = excluded.last_error,
         updated_at = excluded.updated_at`,
      [
        item.id,
        item.entityType,
        item.entityId,
        item.payloadJson,
        item.retryCount,
        item.lastError,
        item.updatedAt,
      ]
    );
  }

  async markFailed(id: string, lastError: string): Promise<void> {
    const db = await getSqliteDb();
    await db.runAsync(
      "UPDATE pending_cloud_sync SET retry_count = retry_count + 1, last_error = ?, updated_at = ? WHERE id = ?",
      [lastError, new Date().toISOString(), id]
    );
  }

  async remove(id: string): Promise<void> {
    const db = await getSqliteDb();
    await db.runAsync("DELETE FROM pending_cloud_sync WHERE id = ?", [id]);
  }
}

export class MemoryMetadataRepository implements IMetadataRepository {
  private map = new Map<string, string>();
  async init(): Promise<void> {}
  async get(key: string): Promise<string | null> {
    return this.map.get(key) ?? null;
  }
  async set(key: string, value: string): Promise<void> {
    this.map.set(key, value);
  }
}

export class SqliteMetadataRepository implements IMetadataRepository {
  async init(): Promise<void> {
    await getSqliteDb();
  }
  async get(key: string): Promise<string | null> {
    const db = await getSqliteDb();
    const row = await db.getFirstAsync<{ value: string }>(
      "SELECT value FROM app_metadata WHERE key = ?",
      [key]
    );
    return row?.value ?? null;
  }
  async set(key: string, value: string): Promise<void> {
    const db = await getSqliteDb();
    await db.runAsync(
      `INSERT INTO app_metadata (key, value, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET
         value = excluded.value,
         updated_at = excluded.updated_at`,
      [key, value, new Date().toISOString()]
    );
  }
}

export function createRepositories(): {
  receiptRepo: IReceiptRepository;
  shoppingListRepo: IShoppingListRepository;
  offlineQueueRepo: IOfflineQueueRepository;
  syncQueueRepo: ISyncQueueRepository;
  metadataRepo: IMetadataRepository;
} {
  if (Platform.OS === "web") {
    return {
      receiptRepo: new MemoryReceiptRepository(),
      shoppingListRepo: new MemoryShoppingListRepository(),
      offlineQueueRepo: new MemoryOfflineQueueRepository(),
      syncQueueRepo: new MemorySyncQueueRepository(),
      metadataRepo: new MemoryMetadataRepository(),
    };
  }
  return {
    receiptRepo: new SqliteReceiptRepository(),
    shoppingListRepo: new SqliteShoppingListRepository(),
    offlineQueueRepo: new SqliteOfflineQueueRepository(),
    syncQueueRepo: new SqliteSyncQueueRepository(),
    metadataRepo: new SqliteMetadataRepository(),
  };
}
