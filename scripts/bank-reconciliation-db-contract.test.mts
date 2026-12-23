// Matching one bank line to one payment on real PostgreSQL. The source-only contract could not see that
// a DATE read through pg becomes a JavaScript Date, which broke every candidate search and every match.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { getClient, query } from "../apps/web/lib/db.ts";
import { confirmReconciliationLink, listCandidates, listStaleBankEntryIds, listStatementEntries } from "../apps/web/lib/bms/bankReconciliation.ts";
import { withCostingFixture } from "./testing/restaurantCostingFixture.mts";

const one = async (sql: string, args: unknown[]) => (await query(sql, args)).rows[0];

test("a bank line finds its payment, matches once, and is stale only after the payment changes", () => withCostingFixture(async f => {
  const flag = process.env.BMS_BANK_RECONCILIATION_ENABLED;
  process.env.BMS_BANK_RECONCILIATION_ENABLED = "true";
  try {
    await f.product("FAKE-BANK", 10);
    const { orderId } = await f.sale("FAKE-BANK", 1);
    await query("DELETE FROM bms_payments WHERE tenant_id=$1 AND order_id=$2", [f.tenant, orderId]);
    const payment = (await one(`INSERT INTO bms_payments(tenant_id,order_id,amount,method,status,slip_ref,created_at)
      VALUES($1,$2,107,'BANK_TRANSFER','CONFIRMED','FAKE-REF','2026-03-01T18:30:00Z') RETURNING id`, [f.tenant, orderId])).id;
    const account = (await one(`INSERT INTO bms_bank_accounts(tenant_id,bank_code,display_name,account_last4,account_fingerprint)
      VALUES($1,'FAKE','FAKE bank','0000',$2) RETURNING id`, [f.tenant, "a".repeat(64)])).id;
    const statement = (await one(`INSERT INTO bms_bank_statement_imports(tenant_id,bank_account_id,file_sha256,original_filename,period_start,period_end,row_count,status,idempotency_key,request_hash,committed_at)
      VALUES($1,$2,$3,'FAKE.csv','2026-03-01','2026-03-31',1,'COMMITTED',$4,$3,now()) RETURNING id`, [f.tenant, account, "b".repeat(64), randomUUID()])).id;
    const entry = (await one(`INSERT INTO bms_bank_statement_entries(tenant_id,import_id,bank_account_id,line_no,posted_on,direction,amount,row_fingerprint)
      VALUES($1,$2,$3,1,'2026-03-02','IN',107,$4) RETURNING id`, [f.tenant, statement, account, "c".repeat(64)])).id;

    const found = await listCandidates(f.tenant, entry);
    assert.equal(found.length, 1);
    // 18:30 UTC on 1 March is already 2 March in Bangkok.
    assert.deepEqual([found[0].sourceKey, found[0].sourceDate, found[0].ruleCode], [`PAYMENT:${payment}`, "2026-03-02", "EXACT_AMOUNT_DATE"]);
    await confirmReconciliationLink(f.tenant, f.actor, { entryId: entry, sourceKey: found[0].sourceKey, matchedAmount: "107.00", sourceFingerprint: found[0].sourceFingerprint });
    const rows = await listStatementEntries(f.tenant, { accountId: account, month: "2026-03-01" }) as any[];
    assert.deepEqual([rows[0].postedOn, rows[0].status], ["2026-03-02", "MATCHED"], "a fresh match is not stale");
    assert.deepEqual(await listStaleBankEntryIds(f.tenant, account, "2026-03-01"), []);
    await query("UPDATE bms_payments SET slip_ref='FAKE-OTHER' WHERE tenant_id=$1 AND id=$2", [f.tenant, payment]);
    assert.deepEqual(await listStaleBankEntryIds(f.tenant, account, "2026-03-01"), [entry]);
  } finally {
    if (flag === undefined) delete process.env.BMS_BANK_RECONCILIATION_ENABLED; else process.env.BMS_BANK_RECONCILIATION_ENABLED = flag;
    const c = await getClient();
    try {
      await c.query("BEGIN"); await c.query("SET LOCAL session_replication_role=replica");
      for (const table of ["bms_bank_reconciliation_links", "bms_bank_statement_entries", "bms_bank_statement_imports", "bms_bank_accounts"])
        await c.query(`DELETE FROM ${table} WHERE tenant_id=$1`, [f.tenant]);
      await c.query("COMMIT");
    } finally { c.release(); }
  }
}));
