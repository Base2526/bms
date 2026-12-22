// Proves the readiness check on a real database: complete = green, and each kind of missing
// object turns it red with the migration to run. The .sql file and the .mts tool must agree.
// Run: cd apps/web && npm run test:db:suite -- schema-readiness-db
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { getClient } from "../apps/web/lib/db.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WEB = path.join(ROOT, "apps/web");
const sql = readFileSync(path.join(ROOT, "db/checks/schema-readiness.sql"), "utf8");

/** Runs one change, reads the verdict through the committed SQL file, then rolls everything back. */
async function missingAfter(change: string): Promise<string[]> {
  const client = await getClient();
  try {
    await client.query("BEGIN");
    if (change) await client.query(change);
    await client.query(sql);
    const result = await client.query("SELECT DISTINCT migration FROM bms_schema_readiness WHERE NOT ok ORDER BY 1");
    return result.rows.map((row: { migration: string }) => row.migration);
  } finally {
    await client.query("ROLLBACK");
    client.release();
  }
}
const RESTOCK = "10.176__bms_inventory_restock_rls_fail_closed.sql";
const AVAILABILITY = "10.118__bms_inbox_self_availability.sql";

test("a database with every migration is ready", async () => {
  assert.deepEqual(await missingAfter(""), []);
});

test("the older policy with the same name is reported, on USING and on WITH CHECK", async () => {
  const open = "(tenant_id = COALESCE(NULLIF(current_setting('bms.tenant_id', true), '')::uuid, tenant_id))";
  const closed = "(tenant_id = NULLIF(current_setting('bms.tenant_id', true), '')::uuid)";
  for (const [using, check] of [[open, open], [open, closed], [closed, open]]) {
    assert.deepEqual(await missingAfter(
      `ALTER POLICY bms_stock_transfers_tenant_isolation ON bms_stock_transfers USING ${using} WITH CHECK ${check}`,
    ), [RESTOCK]);
  }
  assert.deepEqual(await missingAfter("DROP POLICY bms_restock_deliveries_tenant_isolation ON bms_restock_deliveries"), [RESTOCK]);
});

test("a missing function, another signature and a lost grant are all reported", async () => {
  const name = "bms_set_own_inbox_availability(uuid, uuid, boolean)";
  assert.deepEqual(await missingAfter(`DROP FUNCTION ${name}`), [AVAILABILITY]);
  assert.deepEqual(await missingAfter(`REVOKE EXECUTE ON FUNCTION ${name} FROM bms_app`), [AVAILABILITY]);
  assert.deepEqual(await missingAfter(
    `DROP FUNCTION ${name}; CREATE FUNCTION bms_set_own_inbox_availability(uuid, uuid) RETURNS boolean LANGUAGE sql AS 'SELECT true'`,
  ), [AVAILABILITY]);
});

test("the command-line tool gives the same verdict as the SQL file", async () => {
  const run = () => {
    try {
      return { code: 0, text: execFileSync(process.execPath, [path.join(WEB, "node_modules/tsx/dist/cli.mjs"),
        "../../scripts/check-schema-readiness.mts"], { cwd: WEB, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }) };
    } catch (error: any) { return { code: error.status, text: String(error.stdout) }; }
  };
  assert.equal(run().code, 0);
  const client = await getClient();
  try {
    await client.query("REVOKE EXECUTE ON FUNCTION bms_set_own_inbox_availability(uuid, uuid, boolean) FROM bms_app");
    const red = run();
    assert.equal(red.code, 1);
    assert.ok(red.text.includes(`❌ ${AVAILABILITY}`), red.text.slice(-800));
  } finally {
    await client.query("GRANT EXECUTE ON FUNCTION bms_set_own_inbox_availability(uuid, uuid, boolean) TO bms_app");
    client.release();
  }
});
