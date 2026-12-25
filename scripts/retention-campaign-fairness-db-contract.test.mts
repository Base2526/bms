// =============================================================
// Campaign consent, audience and results after merges and overlaps
// -------------------------------------------------------------
// Found 2026-12-23 (full-system recheck, F9-1 to F9-4). No message is ever sent: the transport is a stub.
//
// Run: cd apps/web && npm run test:db:suite -- retention-campaign-fairness
// =============================================================
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { getClient, query } from "../apps/web/lib/db.ts";
import { mergeCustomers } from "../apps/web/lib/bms/customers.ts";
import { signCustomerToken } from "../apps/web/lib/bms/customerSecurityToken.ts";
import { RETENTION_MARKETING_CONSENT_POLICY } from "../apps/web/lib/bms/retentionConsentPolicy.ts";
import {
  approveRetentionCampaign, cancelRetentionCampaignDraft, createRetentionCampaignDraft, dispatchRetentionCampaignBatch,
  dispatchRetentionCampaignRecipient, listRetentionCampaignRecipients, pauseRetentionCampaign,
  optOutRetentionByToken, previewRetentionCampaignAudience, retentionCampaignAttribution,
} from "../apps/web/lib/bms/retentionCampaigns.ts";
import { fakeCustomerMergeReview } from "./testing/customerMerge.mts";

const PERIOD = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok", year: "numeric", month: "2-digit" }).format(new Date());

async function withShop(run: (shop: Awaited<ReturnType<typeof makeShop>>) => Promise<void>) {
  const shop = await makeShop();
  const env = { ...process.env };
  try { await run(shop); }
  finally {
    for (const name of ["BMS_RETENTION_SEND_ENABLED", "BMS_RETENTION_SEND_PILOT_TENANTS", "NEXT_PUBLIC_BASE_URL"])
      if (env[name] === undefined) delete process.env[name]; else process.env[name] = env[name];
    const client = await getClient();
    try {
      await client.query("BEGIN");
      for (const table of ["bms_retention_campaign_events", "bms_retention_campaign_recipients", "bms_retention_campaigns",
        "bms_retention_marketing_consents", "bms_retention_cases", "bms_orders", "bms_messages", "bms_conversations",
        "bms_customer_identities", "bms_coupons", "bms_tenant_channels", "bms_customer_ai_summary", "bms_customers", "bms_locations", "bms_audit_log", "users"])
        await client.query(`DELETE FROM ${table} WHERE tenant_id=$1`, [shop.tenant]);
      await client.query("DELETE FROM bms_tenants WHERE id=$1", [shop.tenant]);
      await client.query("COMMIT");
    } catch (error) { await client.query("ROLLBACK"); throw error; }
    finally { client.release(); }
  }
}

async function makeShop() {
  const tenant = randomUUID();
  await query("INSERT INTO bms_tenants(id,name,slug,plan) VALUES ($1,'FAKE fairness',$2,'business')", [tenant, `fake-fair-${tenant}`]);
  const actor = (await query(`INSERT INTO users(name,username,email,role,role_id,tenant_id,password_hash,fake_test)
    SELECT $2,$2,$2,'Administrator',id,$1,'x',TRUE FROM roles WHERE name='Administrator' ORDER BY id LIMIT 1 RETURNING id`,
    [tenant, `fake-fair-${tenant}@example.invalid`])).rows[0].id as string;
  await query("INSERT INTO bms_tenant_channels(tenant_id,channel,access_token,active,status) VALUES ($1,'line','FAKE-token',TRUE,'connected')", [tenant]);
  const identity = async (customer: string, ref: string) => {
    await query("INSERT INTO bms_customer_identities(tenant_id,customer_id,channel,external_ref) VALUES ($1,$2,'line',$3)", [tenant, customer, ref]);
    return (await query("INSERT INTO bms_conversations(tenant_id,customer_id,channel,customer_ref) VALUES ($1,$2,'line',$3) RETURNING id",
      [tenant, customer, ref])).rows[0].id as string;
  };
  const customer = async (label: string, options: { risk?: number; frequency?: number; cohort?: string; consent?: boolean; period?: string } = {}) => {
    const id = (await query("INSERT INTO bms_customers(tenant_id,name) VALUES ($1,$2) RETURNING id", [tenant, `FAKE ${label}`])).rows[0].id as string;
    const chat = await identity(id, `U-${label}-${tenant}`);
    if (options.consent !== false) await query(`INSERT INTO bms_retention_marketing_consents(tenant_id,customer_id,channel,purpose,status,evidence_ref,consent_version)
      VALUES ($1,$2,'line','MARKETING','GRANTED',$3,$4)`, [tenant, id, `v2:${chat}:1`, RETENTION_MARKETING_CONSENT_POLICY.version]);
    if (options.period !== "") await query(`INSERT INTO bms_retention_cases(tenant_id,customer_id,period_key,cohort,rfm_segment,recency_days,frequency,monetary,risk_score,
        recommended_message_th,recommended_message_en,recommended_offer,recommendation_reason_th,recommendation_reason_en)
      VALUES ($1,$2,$3,$4,'LOYAL',10,$5,1000,$6,'FAKE','FAKE','PERSONAL_SERVICE_NO_DISCOUNT','FAKE','FAKE')`,
      [tenant, id, options.period ?? PERIOD, options.cohort ?? "TREATMENT", options.frequency ?? 5, options.risk ?? 50]);
    return id;
  };
  const sentTo: string[] = [];
  const draft = async (extra: object = {}) => {
    const made = await createRetentionCampaignDraft({ tenantId: tenant, actorId: actor, title: "FAKE fairness",
      messageBody: "We saved a seat for you this week.", maxRecipients: 10, requestKey: randomUUID(), ...extra }) as any;
    assert.equal(made.status, "DRAFT", JSON.stringify(made));
    return made.campaignId as string;
  };
  const send = async (campaignId: string) => {
    process.env.BMS_RETENTION_SEND_ENABLED = "true";
    process.env.BMS_RETENTION_SEND_PILOT_TENANTS = tenant;
    process.env.NEXT_PUBLIC_BASE_URL = "https://fake.example.invalid";
    await approveRetentionCampaign({ tenantId: tenant, actorId: actor, campaignId, expectedVersion: 1, confirmed: true });
    for (const row of await listRetentionCampaignRecipients(tenant, campaignId)) {
      const result = await dispatchRetentionCampaignRecipient({ tenantId: tenant, actorId: actor, recipientId: row.id, confirmed: true },
        (async (_tenant: string, _channel: string, ref: string) => { sentTo.push(ref); return { delivered: true, providerMessageIds: ["fake"] }; }) as any);
      assert.equal(result.status, "SENT_TO_PROVIDER", JSON.stringify(result));
    }
  };
  const merge = async (keep: string, source: string) =>
    mergeCustomers(tenant, keep, source, await fakeCustomerMergeReview(tenant, keep, source, actor));
  return { tenant, actor, customer, identity, draft, send, merge, sentTo };
}

test("an old opt-out link stops messages after the customer was merged, twice", () => withShop(async (shop) => {
  const old = await shop.customer("old"), middle = await shop.customer("middle", { period: "" }), kept = await shop.customer("kept", { period: "" });
  const token = signCustomerToken("retention-optout-v1", { tenantId: shop.tenant, customerId: old, channel: "line", exp: Math.floor(Date.now() / 1000) + 999 });
  await shop.merge(middle, old);
  await shop.merge(kept, middle);
  assert.equal((await optOutRetentionByToken(token)).status, "REVOKED");
  const row = (await query(`SELECT followup_opt_out,(SELECT status FROM bms_retention_marketing_consents k WHERE k.tenant_id=c.tenant_id AND k.customer_id=c.id) consent
    FROM bms_customers c WHERE tenant_id=$1 AND id=$2`, [shop.tenant, kept])).rows[0];
  assert.deepEqual(row, { followup_opt_out: true, consent: "REVOKED" });
}));

test("the message goes to the LINE account that consented, not to a newer linked account", () => withShop(async (shop) => {
  const customer = await shop.customer("consenting");
  await shop.identity(customer, `U-newer-${shop.tenant}`);
  await shop.send(await shop.draft());
  assert.deepEqual(shop.sentTo, [`U-consenting-${shop.tenant}`]);
  await query("DELETE FROM bms_customer_identities WHERE tenant_id=$1 AND external_ref=$2", [shop.tenant, `U-consenting-${shop.tenant}`]);
  await query("DELETE FROM bms_retention_campaign_recipients WHERE tenant_id=$1", [shop.tenant]);
  await query("UPDATE bms_retention_cases SET status='NEW' WHERE tenant_id=$1", [shop.tenant]);
  const after = await previewRetentionCampaignAudience(shop.tenant, 10);
  assert.deepEqual(after.decisions.map((row: any) => row.reason), ["NO_VERIFIED_LINE_IDENTITY"]);
}));

test("customers without consent take no place in the limit or in the month", () => withShop(async (shop) => {
  const silent = [];
  for (let i = 0; i < 3; i++) silent.push(await shop.customer(`silent${i}`, { risk: 90, consent: false }));
  const willing = await shop.customer("willing", { risk: 10 });
  const audience = await previewRetentionCampaignAudience(shop.tenant, 1);
  assert.deepEqual([audience.eligibleCount, audience.suppressedCount, audience.treatmentCount], [1, 3, 4]);
  assert.deepEqual(audience.decisions.filter((row: any) => row.eligible).map((row: any) => row.customerId), [willing]);
  const campaign = await shop.draft({ maxRecipients: 1 });
  assert.deepEqual((await listRetentionCampaignRecipients(shop.tenant, campaign)).map((row: any) => row.customer_id), [willing]);
  // One of them consents later in the same month.
  const chat = (await query("SELECT id FROM bms_conversations WHERE tenant_id=$1 AND customer_id=$2", [shop.tenant, silent[0]])).rows[0].id;
  await query(`INSERT INTO bms_retention_marketing_consents(tenant_id,customer_id,channel,purpose,status,evidence_ref,consent_version)
    VALUES ($1,$2,'line','MARKETING','GRANTED',$3,$4)`, [shop.tenant, silent[0], `v2:${chat}:1`, RETENTION_MARKETING_CONSENT_POLICY.version]);
  const later = await previewRetentionCampaignAudience(shop.tenant, 10);
  assert.deepEqual(later.decisions.filter((row: any) => row.eligible).map((row: any) => row.customerId), [silent[0]]);
}));

test("a purchase counts for one campaign, survives a merge, and the control group matches the audience", () => withShop(async (shop) => {
  const buyer = await shop.customer("buyer", { frequency: 5 });
  await shop.customer("holdMatch", { cohort: "HOLDOUT", frequency: 6 });
  await shop.customer("holdOther", { cohort: "HOLDOUT", frequency: 1 });
  const first = await shop.draft({ audienceFilter: { minFrequency: 3 } });
  await shop.send(first);
  await query("UPDATE bms_retention_campaign_recipients SET sent_at=now()-interval '20 days',period_key='2000-01' WHERE tenant_id=$1", [shop.tenant]);
  await query("UPDATE bms_retention_cases SET status='NEW' WHERE tenant_id=$1 AND cohort='TREATMENT'", [shop.tenant]);
  const second = await shop.draft({ audienceFilter: { minFrequency: 3 } });
  await shop.send(second);
  await query("UPDATE bms_retention_campaign_recipients SET sent_at=now()-interval '5 days' WHERE tenant_id=$1 AND campaign_id=$2", [shop.tenant, second]);
  const location = (await query("INSERT INTO bms_locations(tenant_id,name,code) VALUES ($1,'FAKE','FAIR') RETURNING id", [shop.tenant])).rows[0].id;
  for (const [days, total] of [[10, 100], [1, 30]]) await query(`INSERT INTO bms_orders(tenant_id,status,channel,customer_id,total_amount,created_at,location_id)
    VALUES ($1,'COMPLETED','line',$2,$3,now()-($4::int*interval '1 day'),$5)`, [shop.tenant, buyer, total, days, location]);
  const kept = await shop.customer("keptBuyer", { period: "", consent: false });
  await shop.merge(kept, buyer);
  const results = [await retentionCampaignAttribution(shop.tenant, first), await retentionCampaignAttribution(shop.tenant, second)];
  assert.deepEqual(results.map((row) => [row!.orders, row!.gross]), [[1, 100], [1, 30]]);
  assert.deepEqual(results.map((row) => row!.holdout?.cases), [1, 1]);
}));

test("a customer merged with a control-group or already contacted record gets no campaign message", () => withShop(async (shop) => {
  const reached: string[] = [];
  for (const [label, options, invitedStays] of [["control", { cohort: "HOLDOUT" }, true], ["control-kept", { cohort: "HOLDOUT" }, false], ["plain", null, true]] as const) {
    const invited = await shop.customer(`invited-${label}`);
    const campaign = await shop.draft();
    const duplicate = await shop.customer(`dup-${label}`, { consent: false, ...(options ?? { period: "" }) });
    process.env.BMS_RETENTION_SEND_ENABLED = "true"; process.env.BMS_RETENTION_SEND_PILOT_TENANTS = shop.tenant; process.env.NEXT_PUBLIC_BASE_URL = "https://fake.example.invalid";
    await approveRetentionCampaign({ tenantId: shop.tenant, actorId: shop.actor, campaignId: campaign, expectedVersion: 1, confirmed: true });
    await (invitedStays ? shop.merge(invited, duplicate) : shop.merge(duplicate, invited));
    for (const row of await listRetentionCampaignRecipients(shop.tenant, campaign)) {
      const result = await dispatchRetentionCampaignRecipient({ tenantId: shop.tenant, actorId: shop.actor, recipientId: row.id, confirmed: true },
        (async () => { reached.push(label); return { delivered: true, providerMessageIds: ["fake"] }; }) as any);
      assert.equal(result.status, label !== "plain" ? "SUPPRESSED" : "SENT_TO_PROVIDER", JSON.stringify(result));
    }
  }
  assert.deepEqual(reached, ["plain"]);
}));

test("a cancelled draft gives its customers back, keeps its record, and an approved campaign cannot be cancelled", () => withShop(async (shop) => {
  const customer = await shop.customer("planned");
  const first = await shop.draft();
  assert.deepEqual((await previewRetentionCampaignAudience(shop.tenant, 10)).decisions.map((row: any) => row.reason), ["ALREADY_CAMPAIGNED"]);
  const cancel = (campaignId: string) => cancelRetentionCampaignDraft({ tenantId: shop.tenant, actorId: shop.actor, campaignId, confirmed: true });
  assert.deepEqual(await Promise.all([cancel(first), cancel(first)]).then((rows) => rows.map((row) => row.status).sort()), ["CANCELLED", "INVALID_STATE"]);
  assert.equal((await approveRetentionCampaign({ tenantId: shop.tenant, actorId: shop.actor, campaignId: first, expectedVersion: 2, confirmed: true })).status, "STALE");
  assert.deepEqual((await listRetentionCampaignRecipients(shop.tenant, first)).map((row: any) => [row.customer_id, row.status]), [[customer, "CANCELLED"]]);
  assert.equal((await query("SELECT 1 FROM bms_retention_campaign_events WHERE tenant_id=$1 AND campaign_id=$2 AND event_type='CANCELLED'", [shop.tenant, first])).rowCount, 1);
  assert.equal((await query("SELECT 1 FROM bms_audit_log WHERE tenant_id=$1 AND action='retention.campaign_cancel' AND target=$2", [shop.tenant, first])).rowCount, 1);
  const second = await shop.draft();
  await assert.rejects(query(`INSERT INTO bms_retention_campaign_recipients(tenant_id,campaign_id,case_id,customer_id,period_key)
    SELECT tenant_id,$2,case_id,customer_id,period_key FROM bms_retention_campaign_recipients WHERE tenant_id=$1 AND campaign_id=$3`,
    [shop.tenant, first, second]), /duplicate key/, "one live place per month still holds");
  await shop.send(second);
  assert.equal(shop.sentTo.length, 1);
  assert.equal((await cancel(second)).status, "INVALID_STATE");
}));

test("a cancelled place does not stop the live one from following a merged customer", () => withShop(async (shop) => {
  const kept = await shop.customer("kept"), source = await shop.customer("source");
  const cancelled = await shop.draft();
  await cancelRetentionCampaignDraft({ tenantId: shop.tenant, actorId: shop.actor, campaignId: cancelled, confirmed: true });
  await query("DELETE FROM bms_retention_marketing_consents WHERE tenant_id=$1 AND customer_id=$2", [shop.tenant, kept]);
  const live = await shop.draft();
  await shop.merge(kept, source);
  assert.deepEqual((await listRetentionCampaignRecipients(shop.tenant, live)).map((row: any) => row.customer_id), [kept]);
  assert.deepEqual((await listRetentionCampaignRecipients(shop.tenant, cancelled)).map((row: any) => row.customer_id), [kept, kept]);
}));

type Shop = Awaited<ReturnType<typeof makeShop>>;
const lineStatus = (shop: Shop, status: string, active = true) =>
  query("UPDATE bms_tenant_channels SET status=$2,active=$3 WHERE tenant_id=$1 AND channel='line'", [shop.tenant, status, active]);
const places = async (shop: Shop, campaignId: string) => (await query(`SELECT status,suppression_reason AS reason
  FROM bms_retention_campaign_recipients WHERE tenant_id=$1 AND campaign_id=$2 ORDER BY id`, [shop.tenant, campaignId])).rows;
const approve = (shop: Shop, campaignId: string) =>
  approveRetentionCampaign({ tenantId: shop.tenant, actorId: shop.actor, campaignId, expectedVersion: 1, confirmed: true });
function allowSending(shop: Shop) {
  process.env.BMS_RETENTION_SEND_ENABLED = "true";
  process.env.BMS_RETENTION_SEND_PILOT_TENANTS = shop.tenant;
  process.env.NEXT_PUBLIC_BASE_URL = "https://fake.example.invalid";
}
async function dispatchOne(shop: Shop, campaignId: string) {
  const [row] = await listRetentionCampaignRecipients(shop.tenant, campaignId);
  return dispatchRetentionCampaignRecipient({ tenantId: shop.tenant, actorId: shop.actor, recipientId: row.id, confirmed: true },
    (async (_tenant: string, _channel: string, ref: string) => { shop.sentTo.push(ref); return { delivered: true, providerMessageIds: ["fake"] }; }) as any);
}

test("a channel that is quiet or failed once still sends; only one that cannot send stops the campaign", () => withShop(async (shop) => {
  await shop.customer("steady");
  for (const status of ["no_events", "webhook_failed", "rate_limited", "send_failed"]) {
    await lineStatus(shop, status);
    assert.equal((await previewRetentionCampaignAudience(shop.tenant, 10)).eligibleCount, 1, status);
  }
  for (const [status, active] of [["token_expired", true], ["connected", false]] as const) {
    await lineStatus(shop, status, active);
    assert.deepEqual((await previewRetentionCampaignAudience(shop.tenant, 10)).decisions.map((row: any) => row.reason), ["CHANNEL_UNAVAILABLE"]);
  }
}));

test("approving while the shop's LINE cannot send keeps the draft and every place in it", () => withShop(async (shop) => {
  await shop.customer("one"); const leaving = await shop.customer("two");
  const campaign = await shop.draft();
  await query("UPDATE bms_customers SET followup_opt_out=TRUE WHERE tenant_id=$1 AND id=$2", [shop.tenant, leaving]);
  await lineStatus(shop, "token_expired");
  assert.equal((await approve(shop, campaign)).status, "CHANNEL_UNAVAILABLE");
  assert.deepEqual((await places(shop, campaign)).map((row) => row.status), ["ELIGIBLE", "ELIGIBLE"]);
  await lineStatus(shop, "connected");
  assert.deepEqual(await approve(shop, campaign), { status: "APPROVED", queued: 1 });
  assert.deepEqual((await places(shop, campaign)).map((row) => row.reason).sort(), ["OPTED_OUT", null].sort(), "the customer's own reason still removes them");
}));

test("a shop problem before the send leaves the customer waiting, and one message goes out once it is fixed", () => withShop(async (shop) => {
  await shop.customer("patient");
  const coupon = (await query(`INSERT INTO bms_coupons(tenant_id,code,type,value,active) VALUES ($1,'FAKE-FAIR','PERCENT',5,TRUE) RETURNING id`, [shop.tenant])).rows[0].id as string;
  const campaign = await shop.draft({ linkedCouponId: coupon });
  allowSending(shop);
  assert.equal((await approve(shop, campaign)).status, "APPROVED");
  const waits = async (reason: string) => {
    assert.equal((await dispatchOne(shop, campaign)).status, reason);
    assert.deepEqual(await places(shop, campaign), [{ status: "QUEUED", reason: null }], reason);
    const batch = await dispatchRetentionCampaignBatch({ tenantId: shop.tenant, actorId: shop.actor, campaignId: campaign, confirmed: true, limit: 10 });
    assert.equal(batch.status, reason, "a batch says why nothing was sent");
  };
  await lineStatus(shop, "token_expired");
  await waits("CHANNEL_UNAVAILABLE");
  await lineStatus(shop, "connected");
  await query("UPDATE bms_coupons SET starts_at=now()+interval '1 day' WHERE id=$1", [coupon]);
  await waits("PLANNING_REFERENCE_UNAVAILABLE");
  await query("UPDATE bms_coupons SET starts_at=NULL WHERE id=$1", [coupon]);
  // The opt-out link needs a public HTTPS address: found only after the send was claimed.
  process.env.NEXT_PUBLIC_BASE_URL = "http://fake.example.invalid";
  await waits("PUBLIC_URL_UNAVAILABLE");
  assert.deepEqual(shop.sentTo, []);
  process.env.NEXT_PUBLIC_BASE_URL = "https://fake.example.invalid";
  assert.equal((await dispatchOne(shop, campaign)).status, "SENT_TO_PROVIDER");
  assert.equal((await dispatchOne(shop, campaign)).status, "NOT_QUEUED");
  assert.equal(shop.sentTo.length, 1);
}));

test("a shop problem that appears after the claim gives the claim back without calling the provider", () => withShop(async (shop) => {
  const customer = await shop.customer("claimed");
  const campaign = await shop.draft();
  allowSending(shop);
  await approve(shop, campaign);
  const key = JSON.stringify([shop.tenant, customer]);
  // The final check waits on this lock, so each change lands between the claim and that check.
  const during = async (change: () => Promise<unknown>) => {
    const gate = await getClient();
    try {
      await gate.query("SELECT pg_advisory_lock(hashtextextended($1, 932))", [key]);
      const sending = dispatchOne(shop, campaign); sending.catch(() => undefined);
      for (let i = 0; (await places(shop, campaign))[0].status !== "SENDING"; i++) {
        assert.ok(i < 200, "the send was never claimed");
        await new Promise((done) => setTimeout(done, 25));
      }
      await change();
      await gate.query("SELECT pg_advisory_unlock(hashtextextended($1, 932))", [key]);
      return await sending;
    } finally { gate.release(); }
  };
  const window = (start: string, end: string) => query(`UPDATE bms_retention_campaigns SET scheduled_start_at=${start},scheduled_end_at=${end}
    WHERE tenant_id=$1 AND id=$2`, [shop.tenant, campaign]);
  assert.equal((await during(() => lineStatus(shop, "token_expired"))).status, "CHANNEL_UNAVAILABLE");
  assert.deepEqual(await places(shop, campaign), [{ status: "QUEUED", reason: null }]);
  await lineStatus(shop, "connected");
  assert.equal((await during(() => window("now()+interval '1 hour'", "now()+interval '2 hours'"))).status, "OUTSIDE_SCHEDULE");
  await window("NULL", "NULL");
  assert.equal((await during(() => pauseRetentionCampaign({ tenantId: shop.tenant, actorId: shop.actor, campaignId: campaign, confirmed: true }))).status, "CAMPAIGN_PAUSED");
  const row = (await query("SELECT status,suppression_reason,attempted_at FROM bms_retention_campaign_recipients WHERE tenant_id=$1", [shop.tenant])).rows[0];
  assert.deepEqual(row, { status: "QUEUED", suppression_reason: null, attempted_at: null });
  await query("UPDATE bms_retention_campaigns SET status='APPROVED' WHERE tenant_id=$1 AND id=$2", [shop.tenant, campaign]);
  const optedOut = await during(() => query("UPDATE bms_customers SET followup_opt_out=TRUE WHERE tenant_id=$1 AND id=$2", [shop.tenant, customer]));
  assert.equal(optedOut.status, "SUPPRESSED");
  assert.deepEqual(await places(shop, campaign), [{ status: "SUPPRESSED", reason: "OPTED_OUT" }]);
  assert.deepEqual(shop.sentTo, []);
}));
