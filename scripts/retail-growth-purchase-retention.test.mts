import assert from "node:assert/strict";
import test from "node:test";
import { confirmPoSuggestionPreview } from "../apps/web/lib/bms/purchaseSuggestions.ts";
import {
  createRetentionCampaignDraft, dispatchRetentionCampaignRecipient,
  optOutRetentionByToken, recordRetentionMarketingConsent, reconcileUncertainRetentionSends,
  retentionCampaignOutcome,
} from "../apps/web/lib/bms/retentionCampaigns.ts";

// 10.175: real sends also need the tenant on the pilot allowlist. The send fixtures below
// all use this tenant; the "closed flag" case uses another tenant and must stay disabled.
process.env.BMS_RETENTION_SEND_PILOT_TENANTS = "dddddddd-dddd-dddd-dddd-dddddddddddd";

test("PO confirmation requires a human decision before any database access", async () => {
  assert.deepEqual(await confirmPoSuggestionPreview({ tenantId: "tenant", actorId: "actor", previewId: "preview", confirmed: false }),
    { status: "CONFIRMATION_REQUIRED", poId: null });
});

test("an expired PO preview cannot create an order or leave a transaction open", async () => {
  const pool = (globalThis as any).__bmsPostgresPool;
  const oldConnect = pool.connect;
  const oldQuery = pool.query;
  const calls: string[] = [];
  pool.query = async () => ({ rows: [{ scoped: false }], rowCount: 1 });
  pool.connect = async () => ({
    release() {},
    async query(sql: string) {
      calls.push(sql);
      if (sql.includes("FROM bms_purchase_suggestion_previews")) return { rows: [{
        id: "preview-a", location_id: "branch-a", supplier_id: "supplier-a", items: [], evidence_hash: "hash",
        status: "PREVIEW", po_id: null, expires_at: new Date(0),
      }], rowCount: 1 };
      if (sql.includes("AS restricted")) return { rows: [{ restricted: false, allowed: false }], rowCount: 1 };
      return { rows: [], rowCount: 1 };
    },
  });
  try {
    assert.deepEqual(await confirmPoSuggestionPreview({ tenantId: "tenant-a", actorId: "actor-a", previewId: "preview-a", confirmed: true }),
      { status: "EXPIRED", poId: null });
    assert.equal(calls.at(-1), "ROLLBACK");
    assert.equal(calls.some(sql => sql.includes("INSERT INTO bms_purchase_orders")), false);
  } finally { pool.connect = oldConnect; pool.query = oldQuery; }
});

test("PO confirm rechecks the branch inside its transaction before using a preview", async () => {
  const pool = (globalThis as any).__bmsPostgresPool;
  const oldConnect = pool.connect;
  const oldQuery = pool.query;
  const calls: string[] = [];
  pool.query = async () => ({ rows: [{ scoped: false }], rowCount: 1 });
  pool.connect = async () => ({ release() {}, async query(sql: string) {
    calls.push(sql);
    if (sql.includes("FROM bms_purchase_suggestion_previews")) return { rows: [{
      id: "preview-a", location_id: "branch-a", supplier_id: "supplier-a", items: [], evidence_hash: "hash",
      status: "PREVIEW", po_id: null, expires_at: new Date("2030-01-01T00:00:00Z"),
    }], rowCount: 1 };
    if (sql.includes("AS restricted")) return { rows: [{ restricted: false, allowed: false }], rowCount: 1 };
    if (sql.includes("FROM bms_locations")) return { rows: [], rowCount: 0 };
    return { rows: [], rowCount: 1 };
  } });
  try {
    assert.deepEqual(await confirmPoSuggestionPreview({ tenantId: "tenant-a", actorId: "actor-a",
      previewId: "preview-a", confirmed: true }), { status: "STALE", poId: null });
    assert.ok(calls.some(sql => sql.includes("FROM bms_locations") && sql.includes("active") && sql.includes("FOR SHARE")));
    assert.equal(calls.some(sql => sql.includes("INSERT INTO bms_purchase_orders")), false);
    assert.equal(calls.at(-1), "ROLLBACK");
  } finally { pool.connect = oldConnect; pool.query = oldQuery; }
});

test("retention cannot send with the default closed flag, even with a transport", async () => {
  const previous = process.env.BMS_RETENTION_SEND_ENABLED;
  delete process.env.BMS_RETENTION_SEND_ENABLED;
  let calls = 0;
  try {
    const result = await dispatchRetentionCampaignRecipient({ tenantId: "tenant", actorId: "actor",
      recipientId: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", confirmed: true }, async () => {
        calls++; return { delivered: true, providerMessageIds: ["fake"] };
      });
    assert.deepEqual(result, { status: "SEND_DISABLED" });
    assert.equal(calls, 0);
  } finally { if (previous === undefined) delete process.env.BMS_RETENTION_SEND_ENABLED; else process.env.BMS_RETENTION_SEND_ENABLED = previous; }
});

test("marketing consent needs an exact inbound evidence message", async () => {
  const result = await recordRetentionMarketingConsent({
    tenantId: "tenant", actorId: "actor", customerId: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
    conversationId: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb", evidenceMessageId: 0,
    consentVersion: "marketing-v2", confirmed: true,
  });
  assert.deepEqual(result, { status: "INVALID_INPUT" });
});

test("an unrelated inbound message cannot be recorded as marketing opt-in", async () => {
  const pool = (globalThis as any).__bmsPostgresPool;
  const originalConnect = pool.connect;
  const sqlRead: string[] = [];
  pool.connect = async () => ({ release() {}, async query(sql: string) {
    sqlRead.push(sql);
    if (sql.includes("FROM bms_conversations c")) {
      // Only an exact policy prompt and exact customer reply may count as consent.
      const exact = sql.includes("m.body=") && sql.includes("prompt.body=") &&
        sql.includes("c.customer_ref=ci.external_ref") && sql.includes("m.sender='customer'") &&
        sql.includes("prompt.sender LIKE 'staff:%'") && sql.includes("prompt.meta->>'status'");
      return { rows: exact ? [] : [{ evidence: true }], rowCount: exact ? 0 : 1 };
    }
    return { rows: [{ followup_opt_out: false }], rowCount: 1 };
  } });
  try {
    const result = await recordRetentionMarketingConsent({
      tenantId: "dddddddd-dddd-dddd-dddd-dddddddddddd", actorId: "eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee",
      customerId: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
      conversationId: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb", evidenceMessageId: "4294967297",
      consentVersion: "marketing-v2", confirmed: true,
    });
    assert.deepEqual(result, { status: "EVIDENCE_NOT_FOUND" });
    assert.equal(sqlRead.some(sql => sql.includes("INSERT INTO bms_retention_marketing_consents")), false);
  } finally { pool.connect = originalConnect; }
});

test("a verified opt-in stores a v2 conversation and reply reference without message text", async () => {
  const pool = (globalThis as any).__bmsPostgresPool;
  const originalConnect = pool.connect;
  const writes: Array<{ sql: string; args: unknown[] }> = [];
  pool.connect = async () => ({ release() {}, async query(sql: string, args: unknown[] = []) {
    writes.push({ sql, args });
    if (sql.includes("FROM bms_conversations c")) return { rows: [{ found: 1 }], rowCount: 1 };
    if (sql.includes("SELECT followup_opt_out FROM bms_customers")) return { rows: [{ followup_opt_out: false }], rowCount: 1 };
    return { rows: [], rowCount: 1 };
  } });
  try {
    const result = await recordRetentionMarketingConsent({
      tenantId: "dddddddd-dddd-dddd-dddd-dddddddddddd", actorId: "eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee",
      customerId: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
      conversationId: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb", evidenceMessageId: "4294967297",
      consentVersion: "marketing-v2", confirmed: true,
    });
    assert.deepEqual(result, { status: "GRANTED" });
    const insert = writes.find(call => call.sql.includes("INSERT INTO bms_retention_marketing_consents"))!;
    assert.equal(insert.args[2], "v2:bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb:4294967297");
    assert.equal(writes.at(-1)?.sql, "COMMIT");
  } finally { pool.connect = originalConnect; }
});

test("retention rejects unapproved links and wrong-purpose opt-out tokens", async () => {
  assert.deepEqual(await createRetentionCampaignDraft({ tenantId: "tenant", actorId: "actor", title: "Come back",
    messageBody: "Visit https://example.com for a surprise", maxRecipients: 5,
    requestKey: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa" }), { status: "INVALID_INPUT" });
  assert.deepEqual(await optOutRetentionByToken("web-chat-v1.invalid.invalid"), { status: "INVALID_TOKEN" });
  assert.deepEqual(await reconcileUncertainRetentionSends({ tenantId: "tenant", actorId: "actor", confirmed: false }),
    { status: "CONFIRMATION_REQUIRED", count: 0 });
});

test("a LINE provider acceptance is recorded once without claiming delivery", async () => {
  const pool = (globalThis as any).__bmsPostgresPool;
  const originalConnect = pool.connect;
  const oldFlag = process.env.BMS_RETENTION_SEND_ENABLED;
  const oldBase = process.env.NEXT_PUBLIC_BASE_URL;
  process.env.BMS_RETENTION_SEND_ENABLED = "true";
  process.env.NEXT_PUBLIC_BASE_URL = "https://retail.example.invalid";
  let state = "QUEUED";
  let sends = 0;
  const statements: string[] = [];
  pool.connect = async () => ({
    release() {},
    async query(sql: string) {
      statements.push(sql);
      if (sql.includes("SELECT r.id,r.campaign_id")) return { rows: [{ id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
        campaign_id: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb", customer_id: "cccccccc-cccc-cccc-cccc-cccccccccccc",
        status: state, message_body: "Hello, may we help with your next purchase?", campaign_status: "APPROVED", planned_channels: ["LINE"],
        campaign_period: "12/2026", case_period: "12/2026", cohort: "TREATMENT", case_status: "NEW" }], rowCount: 1 };
      if (sql.includes("FROM bms_customers c")) return { rows: [{ customer_id: "cccccccc-cccc-cccc-cccc-cccccccccccc", followup_opt_out: false,
        deleted_at: null, consent_status: "GRANTED", consent_version: "marketing-v2", evidence_ref: "v2:bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb:7", external_ref: "LINE-FIXTURE-1",
        channel_active: true, channel_status: "connected", access_token: "fixture-token" }], rowCount: 1 };
      if (sql.includes("SELECT c.status,c.planned_channels")) return { rows: [{ status: "APPROVED", planned_channels: ["LINE"], cohort: "TREATMENT", case_status: "NEW" }], rowCount: 1 };
      if (sql.includes("SET status='SENDING'")) state = "SENDING";
      if (sql.includes("SET status=$3,suppression_reason=$4,provider_message_id")) state = "SENT_TO_PROVIDER";
      return { rows: [], rowCount: 1 };
    },
  });
  try {
    const args = { tenantId: "dddddddd-dddd-dddd-dddd-dddddddddddd", actorId: "eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee",
      recipientId: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", confirmed: true };
    const transport = async (_tenant: string, channel: string, ref: string, body: string) => {
      sends++;
      assert.equal(channel, "line");
      assert.equal(ref, "LINE-FIXTURE-1");
      assert.match(body, /https:\/\/retail\.example\.invalid\/retention\/opt-out\?t=/);
      return { delivered: true, providerMessageIds: ["provider-accepted-1"] };
    };
    assert.deepEqual(await dispatchRetentionCampaignRecipient(args, transport),
      { status: "SENT_TO_PROVIDER", providerAccepted: true, delivered: false });
    assert.deepEqual(await dispatchRetentionCampaignRecipient(args, transport), { status: "NOT_QUEUED" });
    assert.equal(sends, 1);
    assert.ok(statements.some(sql => sql.includes("retention.campaign_send_attempt")));
    assert.ok(statements.some(sql => sql.includes("retention.campaign_send_outcome")));
    // 10.175: the accepted send is the contact the conversion window counts from.
    assert.ok(statements.some(sql => sql.includes("UPDATE bms_retention_cases SET status='CONTACTED'")));
  } finally {
    pool.connect = originalConnect;
    if (oldFlag === undefined) delete process.env.BMS_RETENTION_SEND_ENABLED; else process.env.BMS_RETENTION_SEND_ENABLED = oldFlag;
    if (oldBase === undefined) delete process.env.NEXT_PUBLIC_BASE_URL; else process.env.NEXT_PUBLIC_BASE_URL = oldBase;
  }
});

test("a timed-out provider attempt stays uncertain and is never sent again", async () => {
  const pool = (globalThis as any).__bmsPostgresPool;
  const originalConnect = pool.connect;
  const oldFlag = process.env.BMS_RETENTION_SEND_ENABLED;
  const oldBase = process.env.NEXT_PUBLIC_BASE_URL;
  process.env.BMS_RETENTION_SEND_ENABLED = "true";
  process.env.NEXT_PUBLIC_BASE_URL = "https://retail.example.invalid";
  let state = "QUEUED";
  let sends = 0;
  pool.connect = async () => ({
    release() {},
    async query(sql: string) {
      if (sql.includes("SELECT r.id,r.campaign_id")) return { rows: [{ id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
        campaign_id: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb", customer_id: "cccccccc-cccc-cccc-cccc-cccccccccccc",
        status: state, message_body: "Come back to our store soon", campaign_status: "APPROVED", planned_channels: ["LINE"],
        campaign_period: "2026-12", case_period: "2026-12", cohort: "TREATMENT", case_status: "NEW" }], rowCount: 1 };
      if (sql.includes("FROM bms_customers c")) return { rows: [{ customer_id: "cccccccc-cccc-cccc-cccc-cccccccccccc", followup_opt_out: false,
        deleted_at: null, consent_status: "GRANTED", consent_version: "marketing-v2", evidence_ref: "v2:bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb:7", external_ref: "LINE-FIXTURE-1",
        channel_active: true, channel_status: "connected", access_token: "fixture-token" }], rowCount: 1 };
      if (sql.includes("SELECT c.status,c.planned_channels")) return { rows: [{ status: "APPROVED", planned_channels: ["LINE"], cohort: "TREATMENT", case_status: "NEW" }], rowCount: 1 };
      if (sql.includes("SET status='SENDING'")) state = "SENDING";
      if (sql.includes("SET status=$3,suppression_reason=$4,provider_message_id")) state = "UNCERTAIN";
      return { rows: [], rowCount: 1 };
    },
  });
  try {
    const args = { tenantId: "dddddddd-dddd-dddd-dddd-dddddddddddd", actorId: "eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee",
      recipientId: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", confirmed: true };
    const transport = async () => { sends++; throw new Error("provider timed out after accepting request"); };
    assert.deepEqual(await dispatchRetentionCampaignRecipient(args, transport),
      { status: "UNCERTAIN", providerAccepted: false, delivered: false });
    assert.deepEqual(await dispatchRetentionCampaignRecipient(args, transport), { status: "NOT_QUEUED" });
    assert.equal(sends, 1);
  } finally {
    pool.connect = originalConnect;
    if (oldFlag === undefined) delete process.env.BMS_RETENTION_SEND_ENABLED; else process.env.BMS_RETENTION_SEND_ENABLED = oldFlag;
    if (oldBase === undefined) delete process.env.NEXT_PUBLIC_BASE_URL; else process.env.NEXT_PUBLIC_BASE_URL = oldBase;
  }
});

test("a watchdog claim during provider I/O cannot create a false sent outcome", async () => {
  const pool = (globalThis as any).__bmsPostgresPool;
  const originalConnect = pool.connect;
  const oldFlag = process.env.BMS_RETENTION_SEND_ENABLED;
  const oldBase = process.env.NEXT_PUBLIC_BASE_URL;
  process.env.BMS_RETENTION_SEND_ENABLED = "true";
  process.env.NEXT_PUBLIC_BASE_URL = "https://retail.example.invalid";
  let state = "QUEUED";
  const events: string[] = [];
  pool.connect = async () => ({ release() {}, async query(sql: string) {
    if (sql.includes("SELECT r.id,r.campaign_id")) return { rows: [{
      id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", campaign_id: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb",
      customer_id: "cccccccc-cccc-cccc-cccc-cccccccccccc", status: state,
      message_body: "Come back to our store soon", campaign_status: "APPROVED", planned_channels: ["LINE"],
      campaign_period: "2026-12", case_period: "2026-12", cohort: "TREATMENT", case_status: "NEW",
    }], rowCount: 1 };
    if (sql.includes("FROM bms_customers c")) return { rows: [{ customer_id: "cccccccc-cccc-cccc-cccc-cccccccccccc", followup_opt_out: false,
      deleted_at: null, consent_status: "GRANTED", consent_version: "marketing-v2",
      evidence_ref: "v2:bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb:7", external_ref: "LINE-FIXTURE-1",
      channel_active: true, channel_status: "connected", access_token: "fixture-token",
    }], rowCount: 1 };
    if (sql.includes("SELECT c.status,c.planned_channels")) return { rows: [{ status: "APPROVED", planned_channels: ["LINE"], cohort: "TREATMENT", case_status: "NEW" }], rowCount: 1 };
    if (sql.includes("SET status='SENDING'")) state = "SENDING";
    if (sql.includes("SET status=$3,suppression_reason=$4,provider_message_id")) return { rows: [], rowCount: 0 };
    if (sql.includes("SELECT status FROM bms_retention_campaign_recipients")) return { rows: [{ status: state }], rowCount: 1 };
    if (sql.includes("INSERT INTO bms_retention_campaign_events")) events.push(sql);
    return { rows: [], rowCount: 1 };
  } });
  try {
    const result = await dispatchRetentionCampaignRecipient({
      tenantId: "dddddddd-dddd-dddd-dddd-dddddddddddd", actorId: "eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee",
      recipientId: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", confirmed: true,
    }, async () => {
      state = "UNCERTAIN"; // watchdog committed while the provider request was in flight
      return { delivered: true, providerMessageIds: ["provider-accepted-late"] };
    });
    assert.deepEqual(result, { status: "UNCERTAIN", providerAccepted: true, delivered: false });
    assert.equal(events.length, 1);
    assert.equal(events.some(sql => sql.includes("'LATE_PROVIDER_OUTCOME'")), true);
  } finally {
    pool.connect = originalConnect;
    if (oldFlag === undefined) delete process.env.BMS_RETENTION_SEND_ENABLED; else process.env.BMS_RETENTION_SEND_ENABLED = oldFlag;
    if (oldBase === undefined) delete process.env.NEXT_PUBLIC_BASE_URL; else process.env.NEXT_PUBLIC_BASE_URL = oldBase;
  }
});

test("opt-out after queue claim suppresses the recipient before any provider call", async () => {
  const pool = (globalThis as any).__bmsPostgresPool;
  const originalConnect = pool.connect;
  const oldFlag = process.env.BMS_RETENTION_SEND_ENABLED;
  process.env.BMS_RETENTION_SEND_ENABLED = "true";
  let eligibilityReads = 0;
  let sends = 0;
  const finalStatuses: string[] = [];
  pool.connect = async () => ({
    release() {},
    async query(sql: string, args: unknown[] = []) {
      if (sql.includes("SELECT r.id,r.campaign_id")) return { rows: [{ id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
        campaign_id: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb", customer_id: "cccccccc-cccc-cccc-cccc-cccccccccccc",
        status: "QUEUED", message_body: "Come back to our store soon", campaign_status: "APPROVED", planned_channels: ["LINE"],
        campaign_period: "2026-12", case_period: "2026-12", cohort: "TREATMENT", case_status: "NEW" }], rowCount: 1 };
      if (sql.includes("FROM bms_customers c")) return { rows: [{ customer_id: "cccccccc-cccc-cccc-cccc-cccccccccccc", followup_opt_out: ++eligibilityReads > 1,
        deleted_at: null, consent_status: "GRANTED", consent_version: "marketing-v2", evidence_ref: "v2:bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb:7", external_ref: "LINE-FIXTURE-1",
        channel_active: true, channel_status: "connected", access_token: "fixture-token" }], rowCount: 1 };
      if (sql.includes("SELECT c.status,c.planned_channels")) return { rows: [{ status: "APPROVED", planned_channels: ["LINE"], cohort: "TREATMENT", case_status: "NEW" }], rowCount: 1 };
      if (sql.includes("SET status=$3,suppression_reason=$4,provider_message_id")) finalStatuses.push(String(args[2]));
      return { rows: [], rowCount: 1 };
    },
  });
  try {
    const response = await dispatchRetentionCampaignRecipient({ tenantId: "dddddddd-dddd-dddd-dddd-dddddddddddd",
      actorId: "eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee", recipientId: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
      confirmed: true }, async () => { sends++; return { delivered: true, providerMessageIds: [] }; });
    assert.deepEqual(response, { status: "SUPPRESSED", providerAccepted: false, delivered: false });
    assert.deepEqual(finalStatuses, ["SUPPRESSED"]);
    assert.equal(eligibilityReads, 2);
    assert.equal(sends, 0);
  } finally {
    pool.connect = originalConnect;
    if (oldFlag === undefined) delete process.env.BMS_RETENTION_SEND_ENABLED; else process.env.BMS_RETENTION_SEND_ENABLED = oldFlag;
  }
});

test("a legacy staff-asserted consent row cannot authorize a provider call even if its version claimed v2", async () => {
  const pool = (globalThis as any).__bmsPostgresPool;
  const originalConnect = pool.connect;
  const oldFlag = process.env.BMS_RETENTION_SEND_ENABLED;
  process.env.BMS_RETENTION_SEND_ENABLED = "true";
  let sends = 0;
  pool.connect = async () => ({ release() {}, async query(sql: string) {
    if (sql.includes("SELECT r.id,r.campaign_id")) return { rows: [{
      id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", campaign_id: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb",
      customer_id: "cccccccc-cccc-cccc-cccc-cccccccccccc", status: "QUEUED",
      message_body: "Return to our shop", campaign_status: "APPROVED", planned_channels: ["LINE"],
      campaign_period: "2026-12", case_period: "2026-12", cohort: "TREATMENT", case_status: "NEW",
    }], rowCount: 1 };
    if (sql.includes("FROM bms_customers c")) return { rows: [{ customer_id: "cccccccc-cccc-cccc-cccc-cccccccccccc", followup_opt_out: false,
      deleted_at: null, consent_status: "GRANTED", consent_version: "marketing-v2", evidence_ref: "7",
      external_ref: "LINE-FIXTURE-1", channel_active: true, channel_status: "connected", access_token: "fixture-token",
    }], rowCount: 1 };
    return { rows: [], rowCount: 1 };
  } });
  try {
    const result = await dispatchRetentionCampaignRecipient({
      tenantId: "dddddddd-dddd-dddd-dddd-dddddddddddd", actorId: "eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee",
      recipientId: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", confirmed: true,
    }, async () => { sends++; return { delivered: true, providerMessageIds: ["fake"] }; });
    assert.equal(result.status, "SUPPRESSED");
    assert.equal(sends, 0);
  } finally {
    pool.connect = originalConnect;
    if (oldFlag === undefined) delete process.env.BMS_RETENTION_SEND_ENABLED;
    else process.env.BMS_RETENTION_SEND_ENABLED = oldFlag;
  }
});

test("campaign cohort net subtracts completed non-POS refunds without counting pending refunds", async () => {
  const pool = (globalThis as any).__bmsPostgresPool;
  const originalConnect = pool.connect;
  const orderId = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
  const sqlReads: string[] = [];
  pool.connect = async () => ({ release() {}, async query(sql: string) {
    sqlReads.push(sql);
    if (sql.includes("SELECT period_key,target_segments FROM bms_retention_campaigns")) return { rows: [{ period_key: "2026-12" }], rowCount: 1 };
    if (sql.includes("FROM bms_retention_cases rc LEFT JOIN bms_orders")) return { rows: [{
      cohort: "TREATMENT", cases: 1, conversions: 1, gross: "100", returned_orders: 0,
      known_pos_refunds: "0", order_ids: [orderId],
    }], rowCount: 1 };
    if (sql.includes("WITH raw_refund_events")) return { rows: [{ order_id: orderId,
      completed_refunds: "30", pos_refunds: "0" }], rowCount: 1 };
    return { rows: [], rowCount: 1 };
  } });
  try {
    const outcome = await retentionCampaignOutcome("dddddddd-dddd-dddd-dddd-dddddddddddd",
      "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb");
    assert.equal(outcome?.cohorts[0].knownCompletedRefunds, 30);
    assert.equal(outcome?.cohorts[0].netAfterKnownCompletedRefunds, 70);
    assert.ok(sqlReads.some(sql => sql.includes("a.status='COMPLETED'") && sql.includes("p.status='REFUNDED'")));
  } finally { pool.connect = originalConnect; }
});
