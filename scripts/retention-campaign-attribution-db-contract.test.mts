// Marketing campaign extension (10.175) on a disposable restored database: purchase-history
// filter, pilot gate, CONTACTED on provider acceptance, guarded coupon issuance, attribution.
// Run: POSTGRES_DB=<..._test_...> node scripts/run-contract-tests.mjs db retention-campaign-attribution-db-contract
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { getClient, query } from "../apps/web/lib/db.ts";
import {
  approveRetentionCampaign, createRetentionCampaignDraft, dispatchRetentionCampaignRecipient, listRetentionCampaignRecipients,
  previewRetentionCampaignAudience, retentionCampaignAttribution,
} from "../apps/web/lib/bms/retentionCampaigns.ts";

async function cleanup(tenant: string) {
  const client = await getClient();
  try {
    await client.query("BEGIN");
    for (const table of ["bms_retention_campaign_events", "bms_retention_campaign_recipients", "bms_retention_campaigns",
      "bms_retention_marketing_consents", "bms_retention_cases", "bms_customer_coupon_wallet", "bms_coupons", "bms_conversations", "bms_customer_identities",
      "bms_tenant_channels", "bms_customers", "bms_audit_log", "users"])
      await client.query(`DELETE FROM ${table} WHERE tenant_id=$1`, [tenant]);
    await client.query("DELETE FROM bms_tenants WHERE id=$1", [tenant]);
    await client.query("COMMIT");
  } catch (error) { await client.query("ROLLBACK"); throw error; }
  finally { client.release(); }
}

test("campaign filter, pilot gate, contact marking, one-time coupon issuance and attribution", async () => {
  assert.ok(["localhost", "127.0.0.1", "::1"].includes(process.env.POSTGRES_HOST ?? ""));
  assert.match(process.env.POSTGRES_DB ?? "", /(?:^|_)(?:test|fixture|qa)(?:_|$)/);
  const sql = readFileSync(new URL("../db/migrations/10.175__bms_campaign_audience_attribution.sql", import.meta.url), "utf8");
  { const c = await getClient(); try { await c.query(sql); await c.query(sql); } finally { c.release(); } }
  const tenant = randomUUID();
  const env = { flag: process.env.BMS_RETENTION_SEND_ENABLED, pilots: process.env.BMS_RETENTION_SEND_PILOT_TENANTS, base: process.env.NEXT_PUBLIC_BASE_URL };
  try {
    await query("INSERT INTO bms_tenants(id,name,slug,plan) VALUES ($1,'FAKE campaign',$2,'business')", [tenant, `fake-campaign-${tenant}`]);
    const actor = (await query(`INSERT INTO users(name,username,email,role,role_id,tenant_id,password_hash,fake_test)
      SELECT $2,$2,$2,'Administrator',id,$1,'x',TRUE FROM roles WHERE name='Administrator' ORDER BY id LIMIT 1 RETURNING id`,
      [tenant, `fake-campaign-${tenant}@example.invalid`])).rows[0].id as string;
    await query(`INSERT INTO bms_tenant_channels(tenant_id,channel,access_token,active,status) VALUES ($1,'line','FAKE-token',TRUE,'connected')`, [tenant]);
    const coupon = (await query(`INSERT INTO bms_coupons(tenant_id,code,type,value,active) VALUES ($1,'FAKECOMEBACK','PERCENT',10,TRUE) RETURNING id`, [tenant])).rows[0].id as string;
    const period = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok", year: "numeric", month: "2-digit" }).format(new Date());
    // frequency/monetary/recency per customer; the md5-based cohort is forced to TREATMENT here.
    const people = [["heavy", 6, 5000, 10], ["light", 1, 200, 40], ["heldCoupon", 5, 4000, 20]] as const;
    const ids: Record<string, string> = {};
    for (const [label, frequency, monetary, recency] of people) {
      const id = (await query(`INSERT INTO bms_customers(tenant_id,name) VALUES ($1,$2) RETURNING id`, [tenant, `FAKE ${label}`])).rows[0].id as string;
      ids[label] = id;
      await query(`INSERT INTO bms_customer_identities(tenant_id,customer_id,channel,external_ref) VALUES ($1,$2,'line',$3)`, [tenant, id, `U-fake-${label}-${tenant}`]);
      // Consent is recorded from a real chat, and the message may go only to that chat's LINE account.
      const chat = (await query(`INSERT INTO bms_conversations(tenant_id,customer_id,channel,customer_ref) VALUES ($1,$2,'line',$3) RETURNING id`,
        [tenant, id, `U-fake-${label}-${tenant}`])).rows[0].id as string;
      await query(`INSERT INTO bms_retention_marketing_consents(tenant_id,customer_id,channel,purpose,status,evidence_ref,consent_version)
        VALUES ($1,$2,'line','MARKETING','GRANTED',$3,'marketing-v2')`, [tenant, id, `v2:${chat}:1`]);
      await query(`INSERT INTO bms_retention_cases(tenant_id,customer_id,period_key,cohort,rfm_segment,recency_days,frequency,monetary,risk_score,
          recommended_message_th,recommended_message_en,recommended_offer,recommendation_reason_th,recommendation_reason_en)
        VALUES ($1,$2,$3,'TREATMENT','LOYAL',$4,$5,$6,50,'FAKE','FAKE','PERSONAL_SERVICE_NO_DISCOUNT','FAKE','FAKE')`,
        [tenant, id, period, recency, frequency, monetary]);
    }
    await query(`INSERT INTO bms_customer_coupon_wallet(tenant_id,customer_id,coupon_id,source,state,redeemed_at) VALUES ($1,$2,$3,'MANUAL_CHAT','REDEEMED',now())`,
      [tenant, ids.heldCoupon, coupon]);

    // Purchase-history filter narrows the audience; it never adds anyone.
    const all = await previewRetentionCampaignAudience(tenant, 100, null, null, null);
    assert.equal(all.treatmentCount, 3);
    const filtered = await previewRetentionCampaignAudience(tenant, 100, null, null,
      { minFrequency: 3, minSpend: "1000.00", maxRecencyDays: 30, maxFrequency: null, maxSpend: null, minRecencyDays: null, purchasedSkus: [], purchasedWithinDays: null });
    assert.deepEqual(filtered.decisions.map((d: any) => d.customerId).sort(), [ids.heavy, ids.heldCoupon].sort());
    const bySku = await previewRetentionCampaignAudience(tenant, 100, null, null,
      { ...filtered.audienceFilter, minFrequency: null, minSpend: null, maxRecencyDays: null, purchasedSkus: ["FAKE-NEVER-SOLD"], purchasedWithinDays: 30 });
    assert.equal(bySku.treatmentCount, 0);

    assert.equal((await createRetentionCampaignDraft({ tenantId: tenant, actorId: actor, title: "FAKE comeback", messageBody: "We saved a seat for you this week.",
      maxRecipients: 10, requestKey: randomUUID(), issueLinkedCoupon: true })).status, "INVALID_INPUT");
    const draft = await createRetentionCampaignDraft({ tenantId: tenant, actorId: actor, title: "FAKE comeback", messageBody: "We saved a seat for you this week.",
      maxRecipients: 10, requestKey: randomUUID(), linkedCouponId: coupon, issueLinkedCoupon: true,
      audienceFilter: { minFrequency: 3 } });
    assert.equal(draft.status, "DRAFT");
    const campaignId = (draft as any).campaignId;
    const stored = (await query(`SELECT audience_filter,issue_linked_coupon FROM bms_retention_campaigns WHERE id=$1`, [campaignId])).rows[0];
    assert.equal(stored.issue_linked_coupon, true);
    assert.equal(stored.audience_filter.minFrequency, 3);
    assert.equal((await approveRetentionCampaign({ tenantId: tenant, actorId: actor, campaignId, expectedVersion: 1, confirmed: true })).status, "APPROVED");
    const recipients = await listRetentionCampaignRecipients(tenant, campaignId);
    assert.equal(recipients.length, 2);

    // Pilot gate: the global flag alone sends nothing.
    process.env.BMS_RETENTION_SEND_ENABLED = "true";
    process.env.NEXT_PUBLIC_BASE_URL = "https://fake.example.invalid";
    process.env.BMS_RETENTION_SEND_PILOT_TENANTS = "";
    let calls = 0;
    const transport = async () => { calls++; return { delivered: true, providerMessageIds: [`fake-${calls}`] }; };
    assert.equal((await dispatchRetentionCampaignRecipient({ tenantId: tenant, actorId: actor, recipientId: recipients[0].id, confirmed: true }, transport)).status, "SEND_DISABLED");
    assert.equal(calls, 0);
    process.env.BMS_RETENTION_SEND_PILOT_TENANTS = `00000000-0000-4000-8000-000000000000, ${tenant}`;
    for (const r of recipients) {
      assert.equal((await dispatchRetentionCampaignRecipient({ tenantId: tenant, actorId: actor, recipientId: r.id, confirmed: true }, transport)).status, "SENT_TO_PROVIDER");
    }
    assert.equal(calls, 2);

    const after = await listRetentionCampaignRecipients(tenant, campaignId);
    const byCustomer = Object.fromEntries(after.map((r: any) => [r.customer_id, r.coupon_issue_status]));
    assert.equal(byCustomer[ids.heavy], "ISSUED");
    assert.equal(byCustomer[ids.heldCoupon], "ALREADY_IN_WALLET");
    const wallet = (await query(`SELECT customer_id,state FROM bms_customer_coupon_wallet WHERE tenant_id=$1 AND coupon_id=$2 ORDER BY state`, [tenant, coupon])).rows;
    assert.deepEqual(wallet.map(w => w.state).sort(), ["ASSIGNED", "REDEEMED"]);
    const contacted = (await query(`SELECT count(*)::int n FROM bms_retention_cases WHERE tenant_id=$1 AND status='CONTACTED' AND contacted_at IS NOT NULL`, [tenant])).rows[0].n;
    assert.equal(contacted, 2);

    const attribution = await retentionCampaignAttribution(tenant, campaignId);
    assert.equal(attribution?.sent, 2);
    assert.equal(attribution?.buyers, 0);
    assert.equal(attribution?.conversionRate, 0);
    assert.deepEqual(attribution?.couponIssues.map((c: any) => c.status).sort(), ["ALREADY_IN_WALLET", "ISSUED"]);
    assert.equal(attribution?.linkedCouponRedemptions, 0);
    assert.equal(await retentionCampaignAttribution(tenant, "not-a-uuid"), null);
  } finally {
    for (const [key, value] of [["BMS_RETENTION_SEND_ENABLED", env.flag], ["BMS_RETENTION_SEND_PILOT_TENANTS", env.pilots], ["NEXT_PUBLIC_BASE_URL", env.base]] as const)
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    await cleanup(tenant);
  }
});
