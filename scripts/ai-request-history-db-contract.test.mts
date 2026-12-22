// Local throwaway DB only. Writes synthetic tenants and removes them after the contract.
import assert from "node:assert/strict";
import test from "node:test";
import { query, getClient } from "../apps/web/lib/db";
import { startAiRequest, finishAiRequest, listAiRequestHistory, getAiRequestHistory,
  listLegacyAiUsageEvents } from "../apps/web/lib/bms/aiRequestHistory";

test("AI request history binds redacted text, usage, ledger and audit by tenant/request", async t => {
  assert.equal(process.env.POSTGRES_DB, "bms_realtime_test", "isolated test database required");
  assert.equal(process.env.POSTGRES_PORT, "5433", "isolated test port required");
  const tenants: string[] = [];
  t.after(async () => { for (const id of tenants) await query("DELETE FROM bms_tenants WHERE id=$1", [id]); });
  for (let n = 0; n < 2; n++) {
    const row = await query("INSERT INTO bms_tenants(name,slug) VALUES($1,$2) RETURNING id",
      ["FAKE AI history test", `fake-ai-history-${crypto.randomUUID()}`]);
    tenants.push(row.rows[0].id);
  }
  const [tenantA, tenantB] = tenants;
  const id = await startAiRequest({ tenantId: tenantA, surface: "staff", feature: "staff_assistant",
    message: "ส่งรายงานให้ owner@example.com" });
  await finishAiRequest({ tenantId: tenantA, id, surface: "staff", reply: "สร้างไฟล์แล้ว",
    status: "SUCCESS", trace: [{ tool: "generate_report", ok: true }] });
  const historyRow = (await query("SELECT request_text,request_capture,tool_trace FROM bms_ai_request_history WHERE id=$1", [id])).rows[0];
  assert.ok(historyRow);
  assert.equal(historyRow.request_capture, "REDACTED");
  assert.doesNotMatch(historyRow.request_text, /owner@/);
  assert.deepEqual(historyRow.tool_trace, [{ tool: "generate_report", outcome: "OK" }]);

  const eventId = (await query(`INSERT INTO bms_ai_usage_events
    (tenant_id,year_month,source,surface,feature,provider,model,status,billable_credits,
      provider_calls,unpriced_provider_calls,input_tokens,output_tokens,actual_cost_usd,meta)
    VALUES($1,'2099-01','shared','staff','staff_assistant','fake-test-provider','fake-priced','completed',1,
      2,0,100,50,0.012345,jsonb_build_object('request_id',$2::text)) RETURNING id`, [tenantA,id])).rows[0].id;
  await query(`INSERT INTO bms_ai_credit_ledger
    (tenant_id,year_month,entry_type,amount,reference_type,reference_id)
    VALUES($1,'2099-01','consume',-1,'ai_usage_event',$2)`, [tenantA,eventId]);
  await query(`INSERT INTO bms_ai_usage_events
    (tenant_id,year_month,source,surface,feature,provider,model,status,billable_credits,
      provider_calls,unpriced_provider_calls,input_tokens,output_tokens,actual_cost_usd,meta)
    VALUES($1,'2099-01','shared','staff','staff_assistant','fake-test-provider','fake-retry','completed',0,
      1,0,25,10,0.003000,jsonb_build_object('request_id',$2::text))`, [tenantA,id]);
  await query(`INSERT INTO bms_audit_log(tenant_id,actor,action,target,request_id,meta)
    VALUES($1,'FAKE test','ai.tool_call','generate_report',$2,'{}'::jsonb)`, [tenantA,id]);

  const item = await getAiRequestHistory(tenantA,id);
  assert.equal(item?.points,1);
  assert.equal(item?.providerCalls,3);
  assert.equal(item?.inputTokens,125);
  assert.equal(item?.costUsd,0.015345);
  assert.equal(item?.creditLedger?.length,1);
  assert.equal(item?.toolAndBusinessAudits?.length,1);
  assert.equal(await getAiRequestHistory(tenantB,id),null);
  assert.equal((await listAiRequestHistory(tenantB)).length,0);

  const unpricedId = await startAiRequest({ tenantId: tenantA, surface: "staff",
    feature: "staff_assistant", message: "ทดสอบต้นทุนไม่ทราบ" });
  await finishAiRequest({ tenantId: tenantA, id: unpricedId, surface: "staff", reply: "ตอบแล้ว", status: "FALLBACK" });
  await query(`INSERT INTO bms_ai_usage_events
    (tenant_id,year_month,source,surface,feature,provider,model,status,billable_credits,
      provider_calls,unpriced_provider_calls,actual_cost_usd,meta)
    VALUES($1,'2099-01','byok','staff','staff_assistant','fake-test-provider','fake-unpriced','fallback',0,
      1,1,NULL,jsonb_build_object('request_id',$2::text))`, [tenantA,unpricedId]);
  const unpriced = await getAiRequestHistory(tenantA,unpricedId);
  assert.equal(unpriced?.points,0);
  assert.equal(unpriced?.providerCalls,1);
  assert.equal(unpriced?.unpricedCalls,1);
  assert.equal(unpriced?.costUsd,null);

  await query(`INSERT INTO bms_ai_usage_events
    (tenant_id,year_month,source,surface,feature,provider,model,status,billable_credits,provider_calls,meta)
    VALUES($1,'2099-01','shared','staff','staff_assistant','fake-test-provider','legacy','completed',1,1,'{}'::jsonb)`, [tenantA]);
  const legacy = await listLegacyAiUsageEvents(tenantA);
  assert.equal(legacy.length,1);
  assert.equal(legacy[0].requestText,"ไม่มีข้อมูลย้อนหลัง");
  assert.equal(legacy[0].costUsd,null);

  const failedId = await startAiRequest({ tenantId: tenantA, surface: "staff",
    feature: "staff_assistant", message: "test provider failure" });
  await query(`INSERT INTO bms_ai_usage_events
    (tenant_id,year_month,source,surface,feature,provider,status,provider_calls,meta)
    VALUES($1,'2099-01','shared','staff','staff_assistant','fake-test-provider','failed',1,
      jsonb_build_object('request_id',$2::text))`,[tenantA,failedId]);
  await finishAiRequest({ tenantId: tenantA, id: failedId, surface: "staff",
    reply: "ขัดข้อง", status: "SUCCESS" });
  const failed = await getAiRequestHistory(tenantA,failedId);
  assert.equal(failed?.status,"PROVIDER_FAILED");
  assert.equal(failed?.inputTokens,null,"unknown provider tokens must not be shown as zero");

  const client = await getClient();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL ROLE bms_app");
    await client.query("SELECT set_config('bms.tenant_id',$1,true)", [tenantB]);
    const hidden = await client.query("SELECT id FROM bms_ai_request_history WHERE id=$1", [id]);
    assert.equal(hidden.rowCount,0,"forced RLS must hide tenant A from tenant B");
    await client.query("ROLLBACK");
  } finally { client.release(); }
});
