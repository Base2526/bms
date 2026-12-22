// =============================================================
// Tenant writes that used to run outside RLS (POS + backend recheck 2026-12-07, K2b).
// -------------------------------------------------------------
// * Expense documents wrote through lib/db.runInTransaction, i.e. as the pool login role with no
//   `bms.tenant_id`, so the tenant policies admitted any tenant. They now use
//   runInTenantTransaction (SET LOCAL ROLE bms_app + tenant GUC). expense-documents-db-contract
//   and restaurant-costing-db-contract prove bms_app holds the grants they need.
// * The e-Tax queue updated bms_etax_submissions by id alone after the claim transaction.
//   Every later statement now also filters tenant_id.
// =============================================================
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (rel: string) => readFileSync(new URL(`../apps/web/${rel}`, import.meta.url), "utf8")
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .split(/\r?\n/)
  .map((line) => line.replace(/^\s*\/\/.*$/, ""))
  .join("\n");

test("expense documents write inside a tenant-scoped transaction", () => {
  const src = read("lib/bms/expenseDocuments.ts");
  assert.equal(/\brunInTransaction\(/.test(src), false, "runInTransaction bypasses RLS");
  const calls = src.match(/runInTenantTransaction\(tenantId, actorUserId,/g) ?? [];
  assert.equal(calls.length, 2, "create and void both run under the tenant transaction");
});

test("runInTenantTransaction opens the transaction through beginTenantTx", () => {
  const src = read("lib/bms/tenantTx.ts");
  assert.match(src, /await beginTenantTx\(client, tenantId, \{ editorId, revisionId \}\)/);
  assert.match(src, /await client\.query\("COMMIT"\)/);
  assert.match(src, /client\.release\(\)/);
});

test("every e-Tax queue statement after the claim also filters tenant_id", () => {
  const src = read("lib/bms/etax/queue.ts");
  const start = src.indexOf("export async function processEtaxQueue");
  const end = src.indexOf("export async function listEtaxSubmissions");
  assert.ok(start >= 0 && end > start, "processEtaxQueue anchors not found");
  const body = src.slice(start, end);
  const byId = body.match(/WHERE id = \$1[^`]*`/g) ?? [];
  assert.ok(byId.length >= 10, `expected the queue's id-keyed statements, found ${byId.length}`);
  for (const clause of byId) assert.match(clause, /AND tenant_id = \$\d+/, clause);
});
