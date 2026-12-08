import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { getClient, query } from "../apps/web/lib/db.ts";
import { beginTenantTx } from "../apps/web/lib/bms/tenant.ts";
import { claimReportEmailAttempt, resolveReportEmailAttempt } from "../apps/web/lib/bms/reportEmailAttempt.ts";
import { assertCostingTestDatabase } from "./testing/restaurantCostingFixture.mts";

test("report email claims are tenant-scoped, one attempt per file/recipient and fail closed after uncertainty", async () => {
  await assertCostingTestDatabase();
  const tenantA = randomUUID();
  const tenantB = randomUUID();
  const to = "Accountant@Example.invalid";
  for (const tenant of [tenantA, tenantB]) {
    await query("INSERT INTO bms_tenants(id,name,slug) VALUES ($1,'FAKE email claim test',$2)",
      [tenant, `fake-email-claim-${tenant}`]);
  }
  try {
    assert.equal(await claimReportEmailAttempt(tenantA, 101, to, {}), "NEW");
    assert.equal(await claimReportEmailAttempt(tenantA, 101, to.toLowerCase(), {}), "CLAIMED");
    const concurrent = await Promise.all([
      claimReportEmailAttempt(tenantA, 102, to, {}),
      claimReportEmailAttempt(tenantA, 102, to, {}),
    ]);
    assert.deepEqual(concurrent.sort(), ["CLAIMED", "NEW"]);

    await resolveReportEmailAttempt({ tenantId: tenantA, fileId: 101, to, status: "SENT",
      reportType: "VAT_SALES", format: "XLSX", ctx: {} });
    assert.equal(await claimReportEmailAttempt(tenantA, 101, to, {}), "SENT");
    await resolveReportEmailAttempt({ tenantId: tenantA, fileId: 102, to, status: "UNKNOWN",
      reportType: "VAT_SALES", format: "XLSX", ctx: {} });
    assert.equal(await claimReportEmailAttempt(tenantA, 102, to, {}), "UNKNOWN");
    assert.equal(await claimReportEmailAttempt(tenantA, 101, "other@example.invalid", {}), "NEW");
    assert.equal(await claimReportEmailAttempt(tenantB, 101, to, {}), "NEW");

    const client = await getClient();
    try {
      await beginTenantTx(client, tenantB);
      const hidden = await client.query("SELECT count(*)::int AS n FROM bms_report_email_attempts WHERE tenant_id=$1", [tenantA]);
      assert.equal(hidden.rows[0].n, 0, "RLS hides another tenant's attempts");
      await client.query("COMMIT");
    } finally {
      await client.query("ROLLBACK").catch(() => {});
      client.release();
    }
    const audit = await query<{ action: string }>(
      "SELECT action FROM bms_audit_log WHERE tenant_id=$1 AND target='101'", [tenantA]);
    assert.ok(audit.rows.some((row) => row.action === "report.email.claim"));
    assert.ok(audit.rows.some((row) => row.action === "report.email"));
  } finally {
    for (const tenant of [tenantA, tenantB]) {
      await query("DELETE FROM bms_report_email_attempts WHERE tenant_id=$1", [tenant]);
      await query("DELETE FROM bms_audit_log WHERE tenant_id=$1", [tenant]);
      await query("DELETE FROM bms_tenants WHERE id=$1", [tenant]);
    }
  }
});
