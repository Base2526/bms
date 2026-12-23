import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { getClient, query } from "../apps/web/lib/db.ts";
import { beginTenantTx } from "../apps/web/lib/bms/tenant.ts";
import { claimReportEmailAttempt, resolveReportEmailAttempt } from "../apps/web/lib/bms/reportEmailAttempt.ts";
import { startAiRequest, finishAiRequest } from "../apps/web/lib/bms/aiRequestHistory.ts";
import { assertCostingTestDatabase } from "./testing/restaurantCostingFixture.mts";

test("report email claims are tenant-scoped, one attempt per file/recipient and fail closed after uncertainty", async () => {
  await assertCostingTestDatabase();
  const tenantA = randomUUID();
  const tenantB = randomUUID();
  const to = "Accountant@Example.invalid";
  const actorId = randomUUID();
  for (const tenant of [tenantA, tenantB]) {
    await query("INSERT INTO bms_tenants(id,name,slug) VALUES ($1,'FAKE email claim test',$2)",
      [tenant, `fake-email-claim-${tenant}`]);
  }
  try {
    await query(`INSERT INTO users(id,tenant_id,name,email,password_hash,role)
      VALUES($1,$2,'FAKE history actor',$3,'FAKE-NOT-A-LOGIN','Administrator')`,
      [actorId,tenantA,`fake-history-${actorId}@example.invalid`]);
    const historyId = await startAiRequest({ tenantId: tenantA, actorUserId: actorId,
      surface: "staff", feature: "staff_assistant", message: "send file" });
    await finishAiRequest({ tenantId: tenantA, id: historyId, surface: "staff", reply: "file ready",
      status: "SUCCESS", proposalPending: true, proposalFileId: 103 });
    const actorCtx = { admin: { id: actorId } };
    // History is best effort: a request id with no row in this shop must not stop a confirmed e-mail,
    // and it can never touch or be recorded against another shop's request.
    assert.equal(await claimReportEmailAttempt(tenantB,103,to,actorCtx,historyId), "NEW");
    assert.equal(await claimReportEmailAttempt(tenantA,105,to,actorCtx,randomUUID()), "NEW");
    assert.equal((await query("SELECT proposal_state FROM bms_ai_request_history WHERE id=$1",[historyId])).rows[0].proposal_state,"PENDING");
    assert.ok((await query("SELECT request_id FROM bms_audit_log WHERE action='report.email.claim' AND tenant_id=ANY($1::uuid[])",[[tenantA,tenantB]]))
      .rows.every((row: any) => row.request_id === null));
    await resolveReportEmailAttempt({ tenantId: tenantA, fileId: 105, to, status: "SENT",
      reportType: "VAT_SALES", format: "XLSX", ctx: actorCtx, historyRequestId: randomUUID() });
    await assert.rejects(claimReportEmailAttempt(tenantA,104,to,actorCtx,historyId), /ไม่พบคำขอ AI/);
    assert.equal(await claimReportEmailAttempt(tenantA,103,to,actorCtx,historyId),"NEW");
    assert.equal((await query("SELECT proposal_state FROM bms_ai_request_history WHERE id=$1",[historyId])).rows[0].proposal_state,"CONFIRMED");
    await resolveReportEmailAttempt({ tenantId: tenantA, fileId: 103, to, status: "SENT",
      reportType: "VAT_SALES", format: "XLSX", ctx: actorCtx, historyRequestId: historyId });
    assert.equal((await query("SELECT proposal_state FROM bms_ai_request_history WHERE id=$1",[historyId])).rows[0].proposal_state,"SENT");
    const linkedAudit = (await query("SELECT request_id,meta FROM bms_audit_log WHERE tenant_id=$1 AND target='103' ORDER BY created_at",[tenantA])).rows;
    assert.ok(linkedAudit.every((row: any) => row.request_id === historyId));
    assert.ok(linkedAudit.every((row: any) => !JSON.stringify(row.meta).includes(to)));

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
      await query("DELETE FROM bms_ai_request_history WHERE tenant_id=$1", [tenant]);
      await query("DELETE FROM bms_report_email_attempts WHERE tenant_id=$1", [tenant]);
      await query("DELETE FROM bms_audit_log WHERE tenant_id=$1", [tenant]);
      await query("DELETE FROM users WHERE tenant_id=$1 AND id=$2", [tenant,actorId]);
      await query("DELETE FROM bms_tenants WHERE id=$1", [tenant]);
    }
  }
});
