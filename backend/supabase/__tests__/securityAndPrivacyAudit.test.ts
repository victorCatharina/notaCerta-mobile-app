import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const ROOT = path.resolve(process.cwd());
const MIGRATIONS_DIR = path.join(ROOT, "backend", "supabase", "migrations");

function readMigration(filename: string): string {
  return fs.readFileSync(path.join(MIGRATIONS_DIR, filename), "utf8");
}

function readAllV3Migrations(): string {
  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.startsWith("20261228") && f.endsWith(".sql"))
    .sort();
  return files.map(readMigration).join("\n");
}

function extractCreateTableBlock(sql: string, qualifiedTable: string): string {
  const escaped = qualifiedTable.replace(".", "\\.");
  const re = new RegExp(
    `create\\s+table\\s+if\\s+not\\s+exists\\s+${escaped}\\s*\\(([\\s\\S]*?)\\);`,
    "i"
  );
  const match = sql.match(re);
  assert.ok(match, `Table definition not found for ${qualifiedTable}`);
  return match[1]!;
}

test("LGPD: public.price_observations has zero user_id, receipt_id, or access_key columns", () => {
  const foundationSql = readMigration("20261228000001_v3_community_foundation.sql");
  const allV3Sql = readAllV3Migrations();
  const block = extractCreateTableBlock(foundationSql, "public.price_observations").toLowerCase();

  assert.equal(/\buser_id\b/.test(block), false);
  assert.equal(/\breceipt_id\b/.test(block), false);
  assert.equal(/\baccess_key\b/.test(block), false);
  assert.equal(
    /alter\s+table\s+public\.price_observations\s+add\s+column[\s\S]*?\b(user_id|receipt_id|access_key)\b/i.test(
      allV3Sql
    ),
    false
  );
});

test("RLS: every table introduced in v3 migrations enables Row-Level Security", () => {
  const foundationSql = readMigration("20261228000001_v3_community_foundation.sql").toLowerCase();
  const tables = [
    "public.community_stores",
    "public.user_favorite_stores",
    "public.canonical_products",
    "public.product_variants",
    "public.price_observations",
    "public.price_observation_votes",
    "public.catalog_merge_suggestions",
    "private.ingested_receipt_hashes",
    "private.price_observation_audit",
  ];

  for (const tbl of tables) {
    const pattern = new RegExp(
      `alter\\s+table\\s+${tbl.replace(".", "\\.")}\\s+enable\\s+row\\s+level\\s+security`,
      "i"
    );
    assert.ok(pattern.test(foundationSql), `Missing RLS enable on ${tbl}`);
  }
});

test("Grants: anon has zero privileges on v3 public tables and authenticated cannot write price_observations directly", () => {
  const foundationSql = readMigration("20261228000001_v3_community_foundation.sql").toLowerCase();

  assert.ok(
    /revoke\s+all\s+on[\s\S]*?public\.price_observations[\s\S]*?from\s+anon/i.test(
      foundationSql
    ),
    "Expected anon revoke on v3 community tables"
  );

  // Extract grant statements targeting authenticated
  const writeGrantOnObs =
    /grant\s+[^;]*\b(insert|update|delete)\b[^;]*on\s+[^;]*public\.price_observations\b[^;]*to\s+authenticated/i;
  assert.equal(
    writeGrantOnObs.test(foundationSql),
    false,
    "authenticated must not have direct write grants on public.price_observations"
  );
});

test("Functions: every v3 SECURITY DEFINER sets search_path = '' and suggest_catalog_merge is SECURITY INVOKER", () => {
  const allV3Sql = readAllV3Migrations();
  const functionBlocks = allV3Sql.split(/create\s+or\s+replace\s+function\s+/i).slice(1);

  for (const rawBlock of functionBlocks) {
    const header = rawBlock.split("$$")[0] ?? "";
    const fnName = header.split("(")[0]?.trim() ?? "unknown";
    if (/security\s+definer/i.test(header)) {
      assert.ok(
        /set\s+search_path\s*=\s*''/i.test(header),
        `SECURITY DEFINER function ${fnName} must set search_path = ''`
      );
    }
  }

  const hardeningSql = readMigration("20261228000005_v3_phase5_hardening_and_observability.sql");
  assert.ok(
    /create\s+or\s+replace\s+function\s+public\.suggest_catalog_merge[\s\S]*?security\s+invoker/i.test(
      hardeningSql
    ),
    "suggest_catalog_merge should be hardened to SECURITY INVOKER"
  );
});

test("Edge Functions: anonymous price_observations inserts never include user_id, receipt_id, or access_key", () => {
  const files = [
    path.join(
      ROOT,
      "backend",
      "supabase",
      "functions",
      "ingest-community-prices",
      "adapters",
      "supabaseCommunityRepository.ts"
    ),
    path.join(
      ROOT,
      "backend",
      "supabase",
      "functions",
      "report-community-price",
      "adapters",
      "supabaseReportRepository.ts"
    ),
  ];

  for (const filePath of files) {
    const src = fs.readFileSync(filePath, "utf8");
    const insertMatches = src.match(/\.from\("price_observations"\)\s*\.insert\([\s\S]*?\)\s*\.select\(/g);
    assert.ok(insertMatches && insertMatches.length > 0, `No insert found in ${filePath}`);
    for (const snippet of insertMatches) {
      assert.equal(/\b(user_id|receipt_id|access_key)\b/.test(snippet), false, `PII/receipt key leak in ${filePath}`);
    }
  }
});
