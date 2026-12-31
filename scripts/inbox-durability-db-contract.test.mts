/** Inbox message durability against PostgreSQL: interrupted turns, resends, Meta echoes, retries, Sales scope. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import test, { after } from "node:test";
import { loadWithStubs } from "./testing/webhookHarness.mts";
import { beginTenantTx } from "../apps/web/lib/bms/tenant.ts";
import * as keptSaleLines from "../apps/web/lib/bms/keptSaleLines.ts";
import { evidenceForQuality } from "../apps/web/lib/bms/customerAnswerEvidence.ts";

const require = createRequire(new URL("../apps/web/package.json", import.meta.url));
const { Pool } = require("pg");
assert.equal(process.env.POSTGRES_HOST, "127.0.0.1", "this contract only runs on a throwaway local database");
const pool = new Pool({ host: "127.0.0.1", port: Number(process.env.POSTGRES_PORT ?? 5433), database: process.env.POSTGRES_DB,
  user: process.env.POSTGRES_USER, password: process.env.POSTGRES_PASSWORD, max: 6 });
after(() => pool.end());
const db = { query: (sql: string, args?: unknown[]) => pool.query(sql, args), getClient: () => pool.connect() };
const PAGE = "123456789012345";

async function shop() {
  const tenantId = randomUUID();
  await pool.query("INSERT INTO bms_tenants(id,name,slug) VALUES($1,'FAKE inbox shop',$2)", [tenantId, `fake-inbox-${tenantId}`]);
  return tenantId;
}

function load(options: { provider?: Function; media?: Function; channel?: Function } = {}) {
  const incidents: any[] = [], published: any[] = [], sends: any[] = [];
  const inbox = loadWithStubs("apps/web/lib/bms/inbox.ts", {
    "@/lib/db": db, "./tenant": { beginTenantTx },
    "@/lib/pubsub": { pubsub: { publish: async (_topic: string, event: any) => { published.push(event.bmsInboxChanged); } } },
    "../../../../packages/graphql-core/src/bmsInboxSync": { topicBmsInboxChanged: () => "FAKE" },
    "./channels": { getChannel: options.channel ?? (async () => ({ active: true, access_token: "FAKE", external_account_id: PAGE })) },
    "./channelHealth": { recordOutboundSuccess: async () => {}, recordOutboundError: async () => {}, formatOutboundErrorDetail: () => "FAKE" },
    "@/lib/notifications/service": { createNotification: async () => {} },
    "./coupons": { couponCodeFromShareText: () => null, assignCouponToCustomerInTx: async () => null, createCouponWalletToken: () => "FAKE" },
    "./aiQuality": { enqueueAiQualityReview: async () => {} },
    "./customers": { ensureCustomerForIdentity: async () => null },
    "./failureAlert": { reportBmsFailure: async (value: any) => { incidents.push(value); } },
    "./customerAnswerEvidence": { evidenceForQuality },
    "./answerEvidenceStore": { persistAnswerEvidence: async () => ({ status: "OK", reasons: [] }) },
    "./inboxMedia": { safeInboxAttachmentUrl: (url: unknown) => typeof url === "string" && /^https?:\/\//.test(url) ? url : null,
      outboundInboxMediaUrl: options.media ?? (async (_tenant: string, url: string) => url) },
  }, async (...args: any[]) => { sends.push(args); return options.provider ? options.provider(...args) : { ok: true, text: async () => "{}" }; });
  return { inbox, incidents, published, sends };
}

function loadSignals(inbox: any) {
  return loadWithStubs("apps/web/lib/bms/metaInboxSignals.ts", {
    "@/lib/db": db, "./tenant": { beginTenantTx }, "./inbox": inbox,
    "./customers": { resolveOrCreateCustomer: async (client: any, tenantId: string, channel: string, ref: string) => {
      const known = await client.query(`SELECT customer_id FROM bms_customer_identities WHERE tenant_id=$1 AND channel=$2 AND external_ref=$3`, [tenantId, channel, ref]);
      if (known.rows[0]) return known.rows[0].customer_id;
      const made = await client.query("INSERT INTO bms_customers(tenant_id,name) VALUES($1,'FAKE') RETURNING id", [tenantId]);
      await client.query(`INSERT INTO bms_customer_identities(tenant_id,customer_id,channel,external_ref) VALUES($1,$2,$3,$4)`,
        [tenantId, made.rows[0].id, channel, ref]);
      return made.rows[0].id;
    } },
  });
}

/** Modules a read under test never calls. */
const others = (known: Record<string, unknown>) =>
  new Proxy(known, { has: () => true, get: (target, name: string) => target[name] ?? {} }) as Record<string, unknown>;
const messages = async (tenantId: string) => (await pool.query(
  "SELECT id::text,direction,body,sender,meta FROM bms_messages WHERE tenant_id=$1 ORDER BY id", [tenantId])).rows;
const conversation = async (tenantId: string) => (await pool.query(
  "SELECT id,unread,last_message,last_sender_type FROM bms_conversations WHERE tenant_id=$1", [tenantId])).rows[0];
async function chat(tenantId: string, channel: string, ref: string, owner: string | null = null) {
  return (await pool.query(`INSERT INTO bms_conversations(tenant_id,channel,customer_ref,status,assigned_to_user_id)
    VALUES($1,$2,$3,'OPEN',$4) RETURNING id`, [tenantId, channel, ref, owner])).rows[0].id as string;
}

test("a LINE text saved before AI is shown once when the turn finishes", async () => {
  const tenantId = await shop();
  const { inbox, published } = load();
  const turn = await inbox.recordInboundTurn(tenantId, "line", "U-1", "ขอสั่งเสื้อ", "mid-1");
  assert.equal((await conversation(tenantId)).unread, 1);
  assert.deepEqual(await inbox.getRecentAiHistory(tenantId, turn.conversationId), [], "AI history never contains the current message");
  const saved = await inbox.logConversation(tenantId, "line", "U-1", "ขอสั่งเสื้อ", "ได้ค่ะ", undefined, null,
    { type: "text", providerMessageId: "mid-1" }, turn.messageId);
  assert.equal(saved.inboundMessageId, turn.messageId);
  const rows = await messages(tenantId);
  assert.deepEqual(rows.map((row: any) => [row.direction, row.body]), [["IN", "ขอสั่งเสื้อ"], ["OUT", "ได้ค่ะ"]]);
  assert.equal(rows[0].meta.aiTurn.status, "DONE");
  assert.equal((await conversation(tenantId)).unread, 1, "one message counts once as unread");
  assert.equal((await conversation(tenantId)).last_sender_type, "ai");
  assert.equal(published.filter((event) => event.messageSource === "customer").length, 1, "one alert per message");
  assert.deepEqual((await inbox.getRecentAiHistory(tenantId, turn.conversationId)).map((row: any) => row.role), ["user", "assistant"]);
});

test("a turn interrupted by a dead process keeps one message and reaches a person once", async () => {
  const tenantId = await shop();
  const { inbox, incidents } = load();
  const turn = await inbox.recordInboundTurn(tenantId, "line", "U-2", "ขอสั่งเสื้อ", "mid-2");
  // The process died here. LINE redelivers the same event, twice at the same time.
  const [again, twin] = await Promise.all([1, 2].map(() => inbox.recordInboundTurn(tenantId, "line", "U-2", "ขอสั่งเสื้อ", "mid-2")));
  assert.equal(again.messageId, turn.messageId);
  assert.equal(twin.messageId, turn.messageId);
  assert.equal((await messages(tenantId)).length, 1);
  assert.equal(await inbox.flagStuckInboundTurns({ tenantId, messageId: turn.messageId }), 0, "a turn that may still be running is left alone");
  await pool.query("UPDATE bms_messages SET created_at=now()-interval '11 minutes' WHERE tenant_id=$1", [tenantId]);
  await pool.query("UPDATE bms_conversations SET unread=0 WHERE tenant_id=$1", [tenantId]);
  await inbox.flagStuckInboundTurns();
  await inbox.flagStuckInboundTurns({ tenantId, messageId: turn.messageId });
  const mine = incidents.filter((incident) => incident.tenantId === tenantId);
  assert.equal(mine.length, 1);
  assert.equal(mine[0].code, "channel.reply_failed");
  assert.equal(mine[0].conversationId, turn.conversationId);
  assert.equal((await messages(tenantId))[0].meta.aiTurn.status, "STUCK");
  assert.equal((await conversation(tenantId)).unread, 1, "the chat returns to the unread queue");
  assert.equal((await messages(tenantId)).length, 1);
});

test("the default save without an early row still writes both messages", async () => {
  const tenantId = await shop();
  const { inbox } = load();
  await inbox.logConversation(tenantId, "line", "U-3", "hello", "hi", undefined, null, { type: "text", providerMessageId: "mid-3" }, null);
  assert.deepEqual((await messages(tenantId)).map((row: any) => row.direction), ["IN", "OUT"]);
  assert.equal((await inbox.recordInboundTurn(tenantId, "line", "U-3", "hello", "mid-3")).messageId, (await messages(tenantId))[0].id,
    "a redelivery finds the row even when the early save had failed");
  assert.equal((await messages(tenantId)).length, 2);
});

test("one request key sends one staff message; the same key with other content is refused", async () => {
  const tenantId = await shop();
  const id = await chat(tenantId, "line", "U-4");
  const { inbox, sends } = load();
  const send = (text: string, idempotencyKey?: string, attachment: any = null) =>
    inbox.sendStaffMessage(tenantId, id, text, "FAKE staff", attachment, { idempotencyKey });
  const first = await send("สวัสดีค่ะ", "draft-1");
  const replay = await send("สวัสดีค่ะ", "draft-1");
  assert.deepEqual(replay, first);
  await Promise.all([send("พร้อมกัน", "draft-2"), send("พร้อมกัน", "draft-2")]);
  assert.equal((await messages(tenantId)).length, 2);
  assert.equal(sends.length, 2);
  assert.deepEqual(await send("ข้อความอื่น", "draft-1"), { status: "REQUEST_MISMATCH" });
  assert.deepEqual(await send("สวัสดีค่ะ", "draft-1", { url: "https://example.test/a.png" }), { status: "REQUEST_MISMATCH" });
  assert.equal(sends.length, 2);
  await send("สวัสดีค่ะ"); await send("สวัสดีค่ะ");
  assert.equal(sends.length, 4, "an old client without a key keeps the old behaviour");
  assert.equal((await pool.query("SELECT count(*)::int n FROM bms_audit_log WHERE tenant_id=$1 AND action='inbox.reply'", [tenantId])).rows[0].n, 4);
});

test("a replayed key reports the stored outcome, not a fresh success", async () => {
  const tenantId = await shop();
  const id = await chat(tenantId, "line", "U-5");
  const rejected = load({ provider: async () => ({ ok: false, status: 400, text: async () => "" }) });
  const first = await rejected.inbox.sendStaffMessage(tenantId, id, "hi", "FAKE", null, { idempotencyKey: "k" });
  assert.equal(first.deliveryFailed, true);
  assert.deepEqual(await rejected.inbox.sendStaffMessage(tenantId, id, "hi", "FAKE", null, { idempotencyKey: "k" }), first);
  const unknown = load({ provider: async () => { throw new Error("FAKE timeout"); } });
  await unknown.inbox.sendStaffMessage(tenantId, id, "hi", "FAKE", null, { idempotencyKey: "u" });
  assert.equal((await unknown.inbox.sendStaffMessage(tenantId, id, "hi", "FAKE", null, { idempotencyKey: "u" })).uncertain, true);
  assert.equal(unknown.sends.length, 1);
});

test("an error before the provider is contacted is FAILED and can be sent again", async () => {
  const tenantId = await shop();
  const id = await chat(tenantId, "line", "U-6");
  let broken = true;
  const { inbox, sends } = load({ channel: async () => {
    if (broken) throw new Error("FAKE database unavailable");
    return { active: true, access_token: "FAKE", external_account_id: PAGE };
  } });
  const first = await inbox.sendStaffMessage(tenantId, id, "hi", "FAKE");
  assert.equal(first.uncertain, undefined);
  assert.equal(first.deliveryFailed, true);
  assert.equal((await messages(tenantId))[0].meta.status, "FAILED");
  assert.equal((await inbox.retryMessage(tenantId, first.messageId)).delivered, false);
  assert.equal((await messages(tenantId))[0].meta.status, "FAILED", "a retry that never left the server stays retryable");
  assert.equal(sends.length, 0);
  broken = false;
  assert.equal((await inbox.retryMessage(tenantId, first.messageId)).delivered, true);
  assert.equal(sends.length, 1);
  assert.equal((await messages(tenantId))[0].meta.status, "SENT");
});

async function metaShop() {
  const tenantId = await shop();
  const ref = "998877665544";
  await pool.query(`INSERT INTO bms_channel_inbound_jobs(tenant_id,channel,external_event_id,external_account_id,customer_ref,message_text,status,completed_at)
    VALUES($1,'facebook','seed',$2,$3,'hi','SUCCEEDED',now())`, [tenantId, PAGE, ref]);
  return { tenantId, ref };
}

for (const kind of ["staff", "ai"] as const) {
  test(`a Meta echo that arrives before the ${kind} send is recorded leaves one message`, async () => {
    const { tenantId, ref } = await metaShop();
    const mid = `mid-out-${kind}`;
    const id = await chat(tenantId, "facebook", ref);
    let signals: any;
    const loaded = load({ provider: async () => {
      await signals.applyMetaInboxSignals(tenantId, "facebook", [
        { kind: "ECHO", customerRef: ref, providerMessageId: mid, text: "ตอบแล้ว", attachments: [], occurredAt: Date.now() },
        { kind: "DELIVERY", customerRef: ref, providerMessageIds: [mid], occurredAt: Date.now() }]);
      return { ok: true, text: async () => JSON.stringify({ message_id: mid }) };
    } });
    signals = loadSignals(loaded.inbox);
    if (kind === "staff") await loaded.inbox.sendStaffMessage(tenantId, id, "ตอบแล้ว", "FAKE");
    else {
      const saved = await loaded.inbox.logConversation(tenantId, "facebook", ref, "ถาม", "ตอบแล้ว");
      const delivery = await loaded.inbox.deliverToChannelTracked(tenantId, "facebook", ref, "ตอบแล้ว");
      await loaded.inbox.recordAiReplyDelivery(tenantId, saved.outboundMessageId, delivery);
    }
    const out = (await messages(tenantId)).filter((row: any) => row.direction === "OUT");
    assert.equal(out.length, 1);
    assert.equal(out[0].sender, kind === "staff" ? "staff:FAKE" : "ai");
    assert.deepEqual(out[0].meta.providerMessageIds, [mid]);
    assert.equal(out[0].meta.status, "DELIVERED", "a delivery receipt already received is kept");
    assert.ok(out[0].meta.deliveredAt && out[0].meta.echoedAt);
    assert.equal((await conversation(tenantId)).last_sender_type, kind);
    // A late echo of the same message still matches the one row.
    await signals.applyMetaInboxSignals(tenantId, "facebook",
      [{ kind: "ECHO", customerRef: ref, providerMessageId: mid, text: "ตอบแล้ว", attachments: [], occurredAt: Date.now() }]);
    assert.equal((await messages(tenantId)).filter((row: any) => row.direction === "OUT").length, 1);
  });
}

test("an echo written in Business Suite is never merged into another message", async () => {
  const { tenantId, ref } = await metaShop();
  const id = await chat(tenantId, "facebook", ref);
  const loaded = load({ provider: async () => ({ ok: true, text: async () => JSON.stringify({ message_id: "mid-ours" }) }) });
  await loadSignals(loaded.inbox).applyMetaInboxSignals(tenantId, "facebook",
    [{ kind: "ECHO", customerRef: ref, providerMessageId: "mid-theirs", text: "จากมือถือ", attachments: [], occurredAt: Date.now() }]);
  await loaded.inbox.sendStaffMessage(tenantId, id, "จากระบบ", "FAKE");
  assert.deepEqual((await messages(tenantId)).map((row: any) => row.body), ["จากมือถือ", "จากระบบ"]);
});

function loadWorker(inbox: any, options: { channel?: Function; pipeline?: Function; tenantTx?: Function; report?: Function } = {}) {
  const incidents: any[] = [], pipeline: any[] = [];
  const worker = loadWithStubs("apps/web/lib/bms/metaInboundJobs.ts", {
    "@/lib/db": db, "./tenant": { beginTenantTx: options.tenantTx ?? beginTenantTx }, "./inbox": inbox,
    "./channels": { getChannel: options.channel ?? (async () => ({ active: true, access_token: "FAKE", external_account_id: PAGE })) },
    "./facebookAssistantMode": { facebookAssistantMode: () => "shop_commerce" },
    "./facebookProfile": { syncFacebookUserProfile: async () => ({ ok: true, conversationIds: [] }), syncFacebookPageProfile: async () => ({ ok: true }) },
    "./pipeline": { runPipeline: async (text: string) => { pipeline.push(text); return options.pipeline ? options.pipeline(text) : { reply: "ok" }; } },
    "./customerAnswerEvidence": { fallbackEvidenceQuality: () => undefined },
    "./channelHealth": { recordInboundEvent: async () => {} },
    "./failureAlert": { reportBmsFailure: async (value: any) => { incidents.push(value); await options.report?.(value); } },
  });
  return { worker, incidents, pipeline };
}
const metaEvent = (eventId: string, text = "hello", attachments: any[] = []) =>
  ({ eventId, externalAccountId: PAGE, senderId: "998877665544", text, attachments, meta: {} });
const job = async (tenantId: string, eventId: string) => (await pool.query(`SELECT status,attempts,available_at>now()+interval '20 seconds' AS later,
  effects_started_at FROM bms_channel_inbound_jobs WHERE tenant_id=$1 AND external_event_id=$2`, [tenantId, eventId])).rows[0];
const due = (tenantId: string) => pool.query("UPDATE bms_channel_inbound_jobs SET available_at=now() WHERE tenant_id=$1 AND status='FAILED'", [tenantId]);

test("a Meta job that failed before any effect is retried a bounded number of times", async () => {
  const tenantId = await shop();
  let broken = true;
  const loaded = load({ provider: async () => ({ ok: true, text: async () => "{}" }) });
  const { worker, incidents, pipeline } = loadWorker(loaded.inbox, { channel: async () => {
    if (broken) throw new Error("FAKE database unavailable");
    return { active: true, access_token: "FAKE", external_account_id: PAGE };
  } });
  await worker.enqueueMetaInboundEvents(tenantId, "facebook", [metaEvent("retry-1")]);
  assert.deepEqual(await worker.runMetaInboundBatch(5, tenantId), { processed: 0, failed: 1, deadLettered: 0 });
  const failed = await job(tenantId, "retry-1");
  assert.equal(failed.status, "FAILED");
  assert.equal(failed.later, true, "the retry waits instead of spinning");
  assert.equal(incidents.length, 0, "a job that will be retried does not call a person");
  broken = false;
  await due(tenantId);
  assert.deepEqual(await worker.runMetaInboundBatch(5, tenantId), { processed: 1, failed: 0, deadLettered: 0 });
  assert.equal((await job(tenantId, "retry-1")).status, "SUCCEEDED");
  assert.deepEqual(pipeline, ["hello"]);

  broken = true;
  await worker.enqueueMetaInboundEvents(tenantId, "facebook", [metaEvent("retry-2")]);
  for (let attempt = 0; attempt < 8; attempt += 1) { await worker.runMetaInboundBatch(5, tenantId); await due(tenantId); }
  const dead = await job(tenantId, "retry-2");
  assert.equal(dead.status, "DEAD");
  assert.equal(dead.attempts, 5);
  assert.equal(incidents.length, 1, "a person is called once, when retries are used up");
});

test("a Meta job that failed after AI started is never replayed", async () => {
  const tenantId = await shop();
  const loaded = load();
  const { worker, incidents, pipeline } = loadWorker({ ...loaded.inbox, logConversation: async () => null });
  await worker.enqueueMetaInboundEvents(tenantId, "facebook", [metaEvent("effects-1")]);
  assert.deepEqual(await worker.runMetaInboundBatch(5, tenantId), { processed: 0, failed: 0, deadLettered: 1 });
  assert.equal((await job(tenantId, "effects-1")).status, "DEAD");
  await worker.runMetaInboundBatch(5, tenantId);
  assert.equal(pipeline.length, 1);
  assert.ok(incidents.some((incident) => incident.error === "META_INBOUND_REQUIRES_REVIEW"));
});

test("one shop with many waiting Meta jobs or a failing database call never holds back the others", async () => {
  await pool.query("UPDATE bms_channel_inbound_jobs SET status='SUCCEEDED',completed_at=now(),lease_until=NULL WHERE status IN ('PENDING','FAILED','PROCESSING')");
  const [busy, broken, quiet] = [await shop(), await shop(), await shop()];
  const loaded = load({ provider: async () => ({ ok: true, text: async () => "{}" }) });
  const waiting = async (tenantId: string, ids: string[], minutes: number) => {
    for (const id of ids) await enqueue(tenantId, "facebook", [{ ...metaEvent(id), senderId: `99887766550${ids.indexOf(id)}` }]);
    await pool.query("UPDATE bms_channel_inbound_jobs SET available_at=now()-make_interval(mins => $2),created_at=now()-make_interval(mins => $2) WHERE tenant_id=$1", [tenantId, minutes]);
  };
  const { worker: { enqueueMetaInboundEvents: enqueue } } = loadWorker(loaded.inbox);
  await waiting(busy, ["busy-1", "busy-2", "busy-3"], 30);
  await waiting(broken, ["broken-1"], 60);
  await waiting(quiet, ["quiet-1"], 10);
  const done = async (tenantId: string) => Number((await pool.query("SELECT count(*) AS n FROM bms_channel_inbound_jobs WHERE tenant_id=$1 AND status='SUCCEEDED'", [tenantId])).rows[0].n);

  const unreachable = loadWorker(loaded.inbox, { tenantTx: async (client: any, tenantId: string, ...rest: any[]) => {
    if (tenantId === broken) throw new Error("FAKE database error");
    return (beginTenantTx as any)(client, tenantId, ...rest);
  } });
  assert.deepEqual(await unreachable.worker.runMetaInboundBatch(2), { processed: 2, failed: 0, deadLettered: 0 });
  assert.deepEqual([await done(busy), await done(quiet), await done(broken)], [1, 1, 0], "one job per shop in each round");

  // The alert of a job that needs a person fails too: the job is already closed and the next shop still runs.
  await waiting(quiet, ["quiet-2"], 10);
  const silent = loadWorker({ ...loaded.inbox, logConversation: async (tenantId: string, ...rest: any[]) =>
    tenantId === broken ? null : loaded.inbox.logConversation(tenantId, ...rest) }, { report: async () => { throw new Error("FAKE alert error"); } });
  assert.deepEqual(await silent.worker.runMetaInboundBatch(10), { processed: 3, failed: 0, deadLettered: 1 });
  assert.deepEqual([await done(busy), await done(quiet)], [3, 2], "a quota that is left over serves the busy shop");
  assert.equal((await job(broken, "broken-1")).status, "DEAD");
});

test("every image of one Meta message is stored, without unsafe links", async () => {
  const tenantId = await shop();
  const loaded = load();
  const { worker } = loadWorker(loaded.inbox);
  await worker.enqueueMetaInboundEvents(tenantId, "facebook", [metaEvent("images", "", [
    { type: "image", url: "https://example.test/1.jpg" }, { type: "image", url: "javascript:alert(1)" },
    { type: "image", url: "https://example.test/2.jpg" }, { type: "file", url: "https://example.test/a.pdf", title: "a.pdf" }])]);
  assert.equal((await worker.runMetaInboundBatch(5, tenantId)).processed, 1);
  const [row] = await messages(tenantId);
  assert.deepEqual(row.meta.attachments.map((item: any) => [item.url, item.mimeType]), [
    ["https://example.test/1.jpg", "image/jpeg"], ["https://example.test/2.jpg", "image/jpeg"], ["https://example.test/a.pdf", null]]);
  assert.equal(row.meta.attachment.url, "https://example.test/1.jpg", "older readers still find the first image");
});

test("Sales reads customer notes, the customer timeline and follow-up history only in their own chats", async () => {
  const tenantId = await shop();
  const user = async (name: string, role: string) => (await pool.query(
    `INSERT INTO users(name,role,password_hash,tenant_id) VALUES($1,$2,'fixture',$3) RETURNING id::text`, [name, role, tenantId])).rows[0].id;
  const [salesA, salesB, manager] = [await user("A", "Sales"), await user("B", "Sales"), await user("M", "Manager")];
  const customerId = (await pool.query("INSERT INTO bms_customers(tenant_id,name) VALUES($1,'FAKE') RETURNING id", [tenantId])).rows[0].id;
  const chats = { a: await chat(tenantId, "line", "U-A", salesA), b: await chat(tenantId, "facebook", "U-B", salesB) };
  await pool.query("UPDATE bms_conversations SET customer_id=$2 WHERE tenant_id=$1", [tenantId, customerId]);
  await pool.query(`INSERT INTO bms_conversation_notes(tenant_id,conversation_id,author,body) VALUES($1,$2,'A','note A'),($1,$3,'B','note B')`,
    [tenantId, chats.a, chats.b]);
  await pool.query(`INSERT INTO bms_followup_history(tenant_id,conversation_id,outcome,message_body)
    VALUES($1,$2,'SENT','follow A'),($1,$3,'SENT','follow B')`, [tenantId, chats.a, chats.b]);

  const { inbox } = load();
  const service = loadWithStubs("apps/web/lib/bms/customer360.ts", others({ "@/lib/db": db, "./inbox": inbox, "./keptSaleLines": keptSaleLines,
    "./customers": { resolveActiveCustomerId: async (_tenant: string, id: string) => id || null },
    "./coupons": { listCustomerCouponWallet: async () => [] } }));
  const ctx = (id: string, role: string) => ({ admin: { id, role, tenant_id: tenantId } });
  const guard = { requirePermission: async () => {}, getTenantId: (value: any) => value.admin.tenant_id };
  const c360 = loadWithStubs("apps/web/graphql/bmsCustomer360.ts", { "@/lib/db": db, "./branchGuard": { allowedBranches: async () => null }, "@/lib/bms/permissions": guard,
    "@/lib/bms/tenant": guard, "@/lib/bms/customer360": service, "@/lib/bms/inbox": inbox }).bmsCustomer360Resolvers.Query;
  const followups = loadWithStubs("apps/web/graphql/bmsFollowups.ts", others({ "@/lib/db": db,
    "@/lib/bms/permissions": guard, "@/lib/bms/tenant": guard, "@/lib/bms/inbox": inbox })).bmsFollowupsResolvers.Query;

  const notes = async (who: any, conversationId: string) =>
    ((await c360.bmsCustomer360(null, { customerId, conversationId }, who))?.notes ?? []).map((note: any) => note.body).sort();
  const timeline = async (who: any) => (await c360.bmsCustomerTimeline(null, { customerId }, who))
    .filter((entry: any) => /note [AB]/.test(entry.text)).map((entry: any) => entry.text.match(/note [AB]/)[0]).sort();
  const history = async (who: any, conversationId?: string) =>
    (await followups.bmsFollowupHistory(null, { conversationId }, who)).map((row: any) => row.messageBody).sort();

  const [a, b, m] = [ctx(salesA, "Sales"), ctx(salesB, "Sales"), ctx(manager, "Manager")];
  assert.deepEqual(await notes(a, chats.a), ["note A"]);
  assert.deepEqual(await notes(a, chats.b), []);
  assert.deepEqual(await timeline(a), ["note A"]);
  assert.deepEqual(await history(a, chats.b), []);
  assert.deepEqual(await history(a), ["follow A"], "without a conversation id the same rule applies");
  assert.deepEqual(await history(b), ["follow B"]);
  assert.deepEqual(await notes(m, chats.a), ["note A", "note B"]);
  assert.deepEqual(await timeline(m), ["note A", "note B"]);
  assert.deepEqual(await history(m), ["follow A", "follow B"]);
  await pool.query("INSERT INTO bms_conversation_helpers(tenant_id,conversation_id,user_id) VALUES($1,$2,$3)", [tenantId, chats.b, salesA]);
  assert.deepEqual(await notes(a, chats.b), ["note A", "note B"], "a helper sees the chat they help with");
  assert.deepEqual(await history(a), ["follow A", "follow B"]);
});
