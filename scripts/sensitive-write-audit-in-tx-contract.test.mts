// =============================================================
// Price/value writes audit inside their own transaction (POS + backend recheck 2026-12-07, K2a).
// -------------------------------------------------------------
// Pack price changes, AI point adjustments, loyalty point expiry and VAT settings used to call the
// best-effort `audit()` after COMMIT, so a failed audit insert left an unaudited price/value change.
// Each service now writes `insertAuditInTx` on the same client before COMMIT, and the resolvers
// no longer write a second, post-commit row for the same action.
// =============================================================
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (rel: string) => readFileSync(new URL(`../apps/web/${rel}`, import.meta.url), "utf8")
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .split(/\r?\n/)
  .map((line) => line.replace(/^\s*\/\/.*$/, ""))
  .join("\n");

function fnBody(src: string, signature: string): string {
  const start = src.indexOf(signature);
  assert.ok(start >= 0, `anchor not found: ${signature}`);
  const next = src.indexOf("\nexport ", start + signature.length);
  return src.slice(start, next < 0 ? undefined : next);
}

function assertAuditBeforeCommit(body: string, action: string) {
  const auditAt = body.indexOf(`action: "${action}"`);
  assert.ok(auditAt >= 0, `${action} is not written in the service`);
  const insertAt = body.lastIndexOf("insertAuditInTx(client", auditAt);
  assert.ok(insertAt >= 0, `${action} is not written through insertAuditInTx on the tx client`);
  const commitAt = body.indexOf(`client.query("COMMIT")`, auditAt);
  assert.ok(commitAt > auditAt, `${action} must be written before COMMIT`);
}

test("product pack upsert/delete audit inside the pack transaction", () => {
  const src = read("lib/bms/productPacks.ts");
  assertAuditBeforeCommit(fnBody(src, "export async function upsertProductPack("), "product.pack.upsert");
  assertAuditBeforeCommit(fnBody(src, "export async function deleteProductPack("), "product.pack.delete");
});

test("AI point adjustment audits with its ledger row", () => {
  const body = fnBody(read("lib/bms/aiUsage.ts"), "export async function adjustAiCredits(");
  const auditAt = body.indexOf(`action: "ai.adjust_credits"`);
  assert.ok(auditAt >= 0, "ai.adjust_credits is not written in the service");
  assert.ok(body.lastIndexOf("insertAuditInTx(client", auditAt) >= 0);
  assert.match(body, /return transaction\(tenantId, async \(client\)/, "the work runs in the tenant transaction helper");
  const ledgerAt = body.indexOf("INSERT INTO bms_ai_credit_ledger");
  assert.ok(ledgerAt >= 0 && ledgerAt < auditAt, "audit follows the ledger insert in the same callback");
});

test("loyalty expiry audits each customer's EXPIRE ledger row before COMMIT", () => {
  const body = fnBody(read("lib/bms/membership.ts"), "export async function expireLoyaltyPoints(");
  assertAuditBeforeCommit(body, "loyalty.expire");
  assert.match(body, /actorKind: actor \? "STAFF" : "SYSTEM"/, "cron runs are audited as SYSTEM");
});

test("VAT settings audit before/after inside the settings transaction", () => {
  const body = fnBody(read("lib/bms/taxDocuments.ts"), "export async function updateVatSettings(");
  assertAuditBeforeCommit(body, "tax.setting.update");
  assert.match(body, /await beginTenantTx\(client, tenantId\)/);
  assert.match(body, /FOR UPDATE/);
  assert.equal(/\bawait query\(\s*`INSERT INTO bms_store_profile/.test(body), false, "pool write bypasses the tx");
});

test("resolvers pass the session actor and drop the post-commit duplicate", () => {
  const cases: Array<[string, string[]]> = [
    ["graphql/bmsPos.ts", ["tax.setting.update", "product.pack.upsert", "product.pack.delete"]],
    ["graphql/bmsAiConfig.ts", ["ai.adjust_credits"]],
    ["graphql/bmsMembership.ts", ["loyalty.expire"]],
  ];
  for (const [file, actions] of cases) {
    const src = read(file);
    for (const action of actions) {
      assert.equal(src.includes(`audit(ctx, "${action}"`), false, `${file} still writes ${action} after commit`);
    }
  }
  const pos = read("graphql/bmsPos.ts");
  assert.match(pos, /upsertProductPack\(getTenantId\(ctx\), args\.input, auditActorFromCtx\(ctx\)\)/);
  assert.match(pos, /deleteProductPack\(getTenantId\(ctx\), args\.id, auditActorFromCtx\(ctx\)\)/);
  assert.match(pos, /updateVatSettings\(tenantId, args\.input, auditActorFromCtx\(ctx\)\)/);
  assert.match(read("graphql/bmsAiConfig.ts"), /adjustAiCredits\(getTenantId\(ctx\), args\.amount, args\.note \?\? null, auditActorFromCtx\(ctx\)\)/);
  assert.match(read("graphql/bmsMembership.ts"), /expireLoyaltyPoints\(getTenantId\(ctx\), auditActorFromCtx\(ctx\)\)/);
});
