export const SQLITE_SCHEMA_DDL = `
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS stores (
  id TEXT PRIMARY KEY,
  cnpj TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  short_name TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS receipts (
  id TEXT PRIMARY KEY,
  access_key TEXT NOT NULL UNIQUE,
  store_id TEXT NOT NULL,
  purchased_at TEXT NOT NULL,
  purchased_year_month TEXT NOT NULL DEFAULT '',
  subtotal_amount REAL NOT NULL DEFAULT 0,
  discount_amount REAL NOT NULL DEFAULT 0,
  total_amount REAL NOT NULL,
  item_count INTEGER NOT NULL,
  source TEXT NOT NULL,
  extraction_mode TEXT NOT NULL DEFAULT 'manual',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT '',
  deleted_at TEXT,
  FOREIGN KEY (store_id) REFERENCES stores(id)
);

CREATE TABLE IF NOT EXISTS receipt_period_summaries (
  year_month TEXT PRIMARY KEY,
  year INTEGER NOT NULL,
  month INTEGER NOT NULL,
  receipt_count INTEGER NOT NULL DEFAULT 0,
  total_amount REAL NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS canonical_products (
  canonical_key TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  default_category TEXT NOT NULL,
  default_unit TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS product_aliases (
  id TEXT PRIMARY KEY,
  normalized_raw_name TEXT NOT NULL,
  canonical_key TEXT NOT NULL,
  canonical_display_name TEXT,
  store_cnpj TEXT
);

CREATE TABLE IF NOT EXISTS receipt_items (
  id TEXT PRIMARY KEY,
  receipt_id TEXT NOT NULL,
  raw_name TEXT NOT NULL,
  clean_name TEXT NOT NULL,
  normalized_name TEXT NOT NULL,
  canonical_key TEXT NOT NULL,
  canonical_display_name TEXT NOT NULL,
  variant_key TEXT,
  variant_display_name TEXT,
  brand TEXT,
  pack_size REAL,
  pack_unit TEXT,
  gtin_ean TEXT,
  line_discount REAL NOT NULL DEFAULT 0,
  category TEXT NOT NULL,
  quantity REAL NOT NULL,
  unit TEXT NOT NULL,
  unit_price REAL NOT NULL,
  total_price REAL NOT NULL,
  line_index INTEGER NOT NULL,
  FOREIGN KEY (receipt_id) REFERENCES receipts(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS shopping_list_items (
  id TEXT PRIMARY KEY,
  canonical_key TEXT,
  label TEXT NOT NULL,
  quantity REAL NOT NULL,
  unit TEXT NOT NULL,
  checked INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS pending_extractions (
  id TEXT PRIMARY KEY,
  qr_payload TEXT NOT NULL,
  access_key TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  last_error TEXT,
  captured_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS pending_cloud_sync (
  id TEXT PRIMARY KEY,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  retry_count INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS app_metadata (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_receipts_access_key ON receipts(access_key);
CREATE INDEX IF NOT EXISTS idx_receipts_purchased_at ON receipts(purchased_at DESC);
CREATE INDEX IF NOT EXISTS idx_receipt_period_summaries_ym ON receipt_period_summaries(year DESC, month DESC);
CREATE INDEX IF NOT EXISTS idx_items_receipt ON receipt_items(receipt_id);
CREATE INDEX IF NOT EXISTS idx_items_receipt_category ON receipt_items(receipt_id, category);
CREATE INDEX IF NOT EXISTS idx_items_canonical ON receipt_items(canonical_key);
CREATE INDEX IF NOT EXISTS idx_pending_extractions_access_key ON pending_extractions(access_key);
CREATE INDEX IF NOT EXISTS idx_pending_cloud_sync_updated ON pending_cloud_sync(updated_at);
`;

export const SQLITE_PERIOD_INDEXES_DDL = `
CREATE INDEX IF NOT EXISTS idx_receipts_ym_purchased_at ON receipts(purchased_year_month, purchased_at DESC);
`;
