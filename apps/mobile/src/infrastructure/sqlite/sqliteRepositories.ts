import { Platform } from "react-native";
import * as SQLite from "expo-sqlite";
import {
  CanonicalProduct,
  CategoryName,
  ExtractionMode,
  matchesPendingExtraction,
  normalizeAccessKey,
  PendingExtraction,
  ProductAlias,
  Receipt,
  ReceiptItem,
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
  IReceiptRepository,
  ReceiptSnapshot,
} from "../../domain/ports/IReceiptRepository";
import { IShoppingListRepository } from "../../domain/ports/IShoppingListRepository";
import {
  ISyncQueueRepository,
  PendingCloudSyncItem,
} from "../../domain/ports/ISyncQueueRepository";
import { telemetry } from "../telemetry/telemetryService";
import { SQLITE_SCHEMA_DDL } from "./schema";

let sharedDbPromise: Promise<SQLite.SQLiteDatabase> | null = null;
let transactionQueue: Promise<void> = Promise.resolve();

async function getSqliteDb(): Promise<SQLite.SQLiteDatabase> {
  if (!sharedDbPromise) {
    sharedDbPromise = (async () => {
      try {
        const db = await SQLite.openDatabaseAsync("notacerta_v2.db");
        await db.execAsync(SQLITE_SCHEMA_DDL);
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
// In-Memory Implementations (Web & Fast Unit Tests — Liskov Substitutable)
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
        await db.runAsync(
          "INSERT OR IGNORE INTO receipts (id, access_key, store_id, purchased_at, subtotal_amount, discount_amount, total_amount, item_count, source, extraction_mode, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
          [
            r.id, r.accessKey, r.storeId, r.purchasedAt, r.subtotalAmount,
            r.discountAmount, r.totalAmount, r.itemCount, r.source, r.extractionMode, now,
          ]
        );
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
      category: CategoryName; quantity: number; unit: UnitType;
      unit_price: number; total_price: number; line_index: number;
    }>(
      "SELECT id, receipt_id, raw_name, clean_name, normalized_name, canonical_key, canonical_display_name, category, quantity, unit, unit_price, total_price, line_index FROM receipt_items ORDER BY line_index ASC"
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
        canonicalDisplayName: r.canonical_display_name, category: r.category,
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
    await runInTransaction(async (db) => {
      await db.runAsync(
        "INSERT OR IGNORE INTO stores (id, cnpj, name, short_name, created_at) VALUES (?, ?, ?, ?, ?)",
        [store.id, store.cnpj, store.name, store.shortName, now]
      );
      await db.runAsync(
        "INSERT INTO receipts (id, access_key, store_id, purchased_at, subtotal_amount, discount_amount, total_amount, item_count, source, extraction_mode, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [
          receipt.id, receipt.accessKey, receipt.storeId, receipt.purchasedAt,
          receipt.subtotalAmount, receipt.discountAmount, receipt.totalAmount,
          receipt.itemCount, receipt.source, receipt.extractionMode, now,
        ]
      );
      for (const it of items) {
        await db.runAsync(
          "INSERT INTO receipt_items (id, receipt_id, raw_name, clean_name, normalized_name, canonical_key, canonical_display_name, category, quantity, unit, unit_price, total_price, line_index) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
          [
            it.id, it.receiptId, it.rawName, it.cleanName, it.normalizedName,
            it.canonicalKey, it.canonicalDisplayName, it.category, it.quantity,
            it.unit, it.unitPrice, it.totalPrice, it.lineIndex,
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

export function createRepositories(): {
  receiptRepo: IReceiptRepository;
  shoppingListRepo: IShoppingListRepository;
  offlineQueueRepo: IOfflineQueueRepository;
  syncQueueRepo: ISyncQueueRepository;
} {
  if (Platform.OS === "web") {
    return {
      receiptRepo: new MemoryReceiptRepository(),
      shoppingListRepo: new MemoryShoppingListRepository(),
      offlineQueueRepo: new MemoryOfflineQueueRepository(),
      syncQueueRepo: new MemorySyncQueueRepository(),
    };
  }
  return {
    receiptRepo: new SqliteReceiptRepository(),
    shoppingListRepo: new SqliteShoppingListRepository(),
    offlineQueueRepo: new SqliteOfflineQueueRepository(),
    syncQueueRepo: new SqliteSyncQueueRepository(),
  };
}
