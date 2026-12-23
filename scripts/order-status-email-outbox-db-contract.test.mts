// Order status email outbox (10.181) on a real schema. The provider is always a function in this
// file, or a closed port on this machine: nothing here can reach a real mailbox.
// Run: cd apps/web && npm run test:db:suite -- order-status-email
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";

Object.assign(process.env, { MAIL_PROVIDER: "smtp", MAIL_FROM: "shop@example.test", SMTP_HOST: "127.0.0.1",
  SMTP_PORT: "1", SMTP_USER: "FAKE", SMTP_PASS: "FAKE" });

import { getClient, query } from "../apps/web/lib/db.ts";
import {
  deliverOrderStatusEmails, enqueueOrderStatusEmailInTx, listHeldOrderEmails, processOrderStatusEmail, resendOrderStatusEmail, renderOrderStatusEmail, runOrderStatusEmailQueue,
  type OrderEmailKey,
} from "../apps/web/lib/bms/orderNotify.ts";
import { cancelOrder, completeOrder, packOrder, returnOrder } from "../apps/web/lib/bms/orders.ts";
import { beginTenantTx } from "../apps/web/lib/bms/tenant.ts";
import { withAuditFailure, withCostingFixture } from "./testing/restaurantCostingFixture.mts";

type Fixture = Parameters<Parameters<typeof withCostingFixture>[0]>[0];

async function makeOrder(f: Fixture, status = "PAID", email: string | null = `buyer-${randomUUID()}@example.test`) {
  const customer = (await query<{ id: string }>(
    `INSERT INTO bms_customers (tenant_id, name, email) VALUES ($1, 'FAKE buyer', $2) RETURNING id`, [f.tenant, email])).rows[0].id;
  const id = (await query<{ id: string }>(
    `INSERT INTO bms_orders (tenant_id, location_id, customer_id, channel, status, total_amount)
     VALUES ($1, $2, $3, 'web', $4, 107) RETURNING id`, [f.tenant, f.location, customer, status])).rows[0].id;
  return { id, customer };
}
const rows = async (orderId: string) => (await query<any>(
  `SELECT id, status_key, status, attempts, error_code, provider_message_id, finished_at,
          round(extract(epoch FROM next_attempt_at - now()))::int AS wait
     FROM bms_order_status_emails WHERE order_id = $1 ORDER BY created_at`, [orderId])).rows;
const keys = async (orderId: string) => (await rows(orderId)).map((row) => row.status_key);
const due = (orderId: string) => query(
  `UPDATE bms_order_status_emails SET next_attempt_at = now() - interval '1 second' WHERE order_id = $1 AND status = 'PENDING'`, [orderId]);
const orderStatus = async (id: string) => (await query<{ status: string }>(`SELECT status FROM bms_orders WHERE id = $1`, [id])).rows[0].status;

async function enqueue(f: Fixture, orderId: string, ...statuses: OrderEmailKey[]) {
  for (const status of statuses) {
    const client = await getClient();
    try {
      await beginTenantTx(client, f.tenant);
      await enqueueOrderStatusEmailInTx(client, f.tenant, orderId, status);
      await client.query("COMMIT");
    } finally { client.release(); }
  }
}
/** The real renderer reads the shop profile through Redis, which this suite keeps switched off: seconds per message. */
const quickRender = (async (_tenant: string, orderId: string, key: OrderEmailKey) =>
  ({ to: `${orderId}@example.test`, subject: key, html: key, text: key })) as typeof renderOrderStatusEmail;
function provider(answer: (attempt: number, message: any) => Promise<any> | any = () => ({ messageId: "FAKE-id" })) {
  const sent: { to: string; subject: string }[] = [];
  return { sent, delivery: { render: quickRender, send: (async (message: any) => {
    sent.push(message);
    return answer(sent.length, message);
  }) as any } };
}
const fail = (message: string, extra: Record<string, unknown>) => { throw Object.assign(new Error(message), extra); };
/** A trigger that makes one shop's inserts into the outbox fail. */
async function withBrokenOutbox(tenant: string, work: () => Promise<void>) {
  const name = `fake_outbox_${randomUUID().replaceAll("-", "")}`;
  await query(`CREATE FUNCTION ${name}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
    IF NEW.tenant_id::text = TG_ARGV[0] THEN RAISE EXCEPTION 'TEST_OUTBOX_FAILURE'; END IF; RETURN NEW; END $$`);
  await query(`CREATE TRIGGER ${name} BEFORE INSERT ON bms_order_status_emails FOR EACH ROW EXECUTE FUNCTION ${name}('${tenant}')`);
  try { await work(); } finally {
    await query(`DROP TRIGGER ${name} ON bms_order_status_emails`);
    await query(`DROP FUNCTION ${name}()`);
  }
}

test("a message exists only for a status change that committed", async () => withCostingFixture(async (f) => {
  const order = await makeOrder(f);
  await withAuditFailure(f.tenant, "order.pack", async () => {
    await assert.rejects(packOrder(f.tenant, order.id, f.actor), /TEST_COST_AUDIT_FAILURE/);
  });
  assert.equal(await orderStatus(order.id), "PAID");
  assert.deepEqual(await rows(order.id), [], "a rolled back change leaves no message");

  assert.equal(await packOrder(f.tenant, order.id, f.actor), true);
  assert.equal(await packOrder(f.tenant, order.id, f.actor), false, "a repeated click is not a second transition");
  assert.deepEqual(await keys(order.id), ["packing"]);

  // The provider is a closed port: the order moved anyway and the message waits for the next run.
  for (let n = 0; n < 50 && (await rows(order.id))[0].status !== "PENDING"; n += 1) await new Promise((resolve) => setTimeout(resolve, 100));
  for (let n = 0; n < 50 && !(await rows(order.id))[0].attempts; n += 1) await new Promise((resolve) => setTimeout(resolve, 100));
  await deliverOrderStatusEmails(f.tenant, order.id);
  const [waiting] = await rows(order.id);
  assert.equal(waiting.attempts, 1);

  const silent = await makeOrder(f, "PAID", null);
  assert.equal(await packOrder(f.tenant, silent.id, f.actor), true);
  assert.deepEqual(await rows(silent.id), [], "no address, no message");
}));

test("a broken outbox never refuses or undoes an order change", async () => withCostingFixture(async (f) => {
  const packed = await makeOrder(f), cancelled = await makeOrder(f, "PENDING"), done = await makeOrder(f, "SHIPPED");
  await withBrokenOutbox(f.tenant, async () => {
    assert.equal(await packOrder(f.tenant, packed.id, f.actor), true);
    assert.equal(await cancelOrder(f.tenant, cancelled.id, f.actor), true);
    assert.equal(await completeOrder(f.tenant, done.id, f.actor), true);
  });
  assert.deepEqual(await Promise.all([packed, cancelled, done].map((order) => orderStatus(order.id))), ["PACKING", "CANCELLED", "COMPLETED"]);
  assert.equal((await query(`SELECT 1 FROM bms_order_status_emails WHERE tenant_id = $1`, [f.tenant])).rowCount, 0);
  assert.equal((await query(`SELECT 1 FROM bms_audit_log WHERE tenant_id = $1 AND action IN ('order.pack','order.cancel','order.complete')`,
    [f.tenant])).rowCount, 3, "the rest of each transaction is intact");
}));

test("the same status reached again is a new message; queued twice in one change it is one", async () => withCostingFixture(async (f) => {
  const order = await makeOrder(f);
  assert.equal(await packOrder(f.tenant, order.id, f.actor), true);
  await query(`UPDATE bms_orders SET status = 'PAID' WHERE id = $1`, [order.id]);
  assert.equal(await packOrder(f.tenant, order.id, f.actor), true);
  assert.deepEqual(await keys(order.id), ["packing", "packing"]);

  const once = await makeOrder(f);
  const client = await getClient();
  try {
    await beginTenantTx(client, f.tenant);
    await enqueueOrderStatusEmailInTx(client, f.tenant, once.id, "paid");
    await enqueueOrderStatusEmailInTx(client, f.tenant, once.id, "paid");
    await client.query("COMMIT");
  } finally { client.release(); }
  assert.deepEqual(await keys(once.id), ["paid"]);

  const returned = await makeOrder(f, "COMPLETED");
  assert.equal(await returnOrder(f.tenant, returned.id, f.actor), true);
  assert.deepEqual(await keys(returned.id), ["returned"]);
}));

test("a provider that goes silent after taking the message is never asked again", async () => withCostingFixture(async (f) => {
  const order = await makeOrder(f);
  await enqueue(f, order.id, "paid");
  const mail = provider(() => fail("Timeout", { code: "ETIMEDOUT", command: "CONN" }));
  assert.equal(await processOrderStatusEmail(f.tenant, null, mail.delivery), "UNKNOWN");
  await due(order.id);
  assert.equal(await processOrderStatusEmail(f.tenant, null, mail.delivery), null);
  assert.equal(mail.sent.length, 1);
  const [row] = await rows(order.id);
  assert.deepEqual([row.status, row.error_code, row.attempts], ["UNKNOWN", "PROVIDER_RESULT_UNKNOWN", 1]);
}));

test("workers running at the same time send each message once, oldest first", async () => withCostingFixture(async (f) => {
  const order = await makeOrder(f);
  await enqueue(f, order.id, "paid", "packing", "shipped");
  let active = 0, most = 0;
  const mail = provider(async () => {
    most = Math.max(most, ++active);
    await new Promise((resolve) => setTimeout(resolve, 150));
    active -= 1;
    return { messageId: "FAKE-id" };
  });
  const first = await Promise.all(Array.from({ length: 6 }, () => processOrderStatusEmail(f.tenant, order.id, mail.delivery)));
  assert.deepEqual(first.filter(Boolean), ["SENT"], "the others find the order busy and leave");
  while (await processOrderStatusEmail(f.tenant, order.id, mail.delivery)) { /* drain */ }
  assert.deepEqual((await rows(order.id)).map((row) => [row.status_key, row.status, row.attempts, row.provider_message_id]),
    [["paid", "SENT", 1, "FAKE-id"], ["packing", "SENT", 1, "FAKE-id"], ["shipped", "SENT", 1, "FAKE-id"]]);
  assert.equal(mail.sent.length, 3);
  assert.equal(new Set(mail.sent.map((message) => message.subject)).size, 3);
  assert.equal(most, 1, "one order's messages never overtake each other");
}));

test("a busy provider is retried a fixed number of times with growing waits", async () => withCostingFixture(async (f) => {
  const order = await makeOrder(f);
  await enqueue(f, order.id, "paid");
  const mail = provider(() => fail("451 try later", { responseCode: 451 }));
  const waits: number[] = [];
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    assert.equal(await processOrderStatusEmail(f.tenant, null, mail.delivery), "RETRY");
    assert.equal(await processOrderStatusEmail(f.tenant, null, mail.delivery), null, "not before its time");
    waits.push((await rows(order.id))[0].wait);
    await due(order.id);
  }
  [60, 300, 1800, 7200].forEach((wait, index) => assert.ok(Math.abs(waits[index] - wait) <= 5, `${waits[index]} is not ${wait}`));
  assert.equal(await processOrderStatusEmail(f.tenant, null, mail.delivery), "FAILED");
  await due(order.id);
  assert.equal(await processOrderStatusEmail(f.tenant, null, mail.delivery), null);
  const [row] = await rows(order.id);
  assert.deepEqual([row.status, row.error_code, row.attempts, mail.sent.length], ["FAILED", "PROVIDER_BUSY", 5, 5]);
}));

test("a worker that died mid-send leaves an unknown result; a slow one that finishes is recorded as sent", async () => withCostingFixture(async (f) => {
  const lost = await makeOrder(f), slow = await makeOrder(f);
  await enqueue(f, lost.id, "paid");
  await query(`UPDATE bms_order_status_emails SET status = 'SENDING', attempts = 1, started_at = now() - interval '6 minutes' WHERE order_id = $1`, [lost.id]);
  const mail = provider();
  assert.equal(await processOrderStatusEmail(f.tenant, null, mail.delivery), null);
  const [interrupted] = await rows(lost.id);
  assert.deepEqual([interrupted.status, interrupted.error_code, mail.sent.length], ["UNKNOWN", "INTERRUPTED", 0]);

  await enqueue(f, slow.id, "paid");
  const late = provider(async () => {
    await query(`UPDATE bms_order_status_emails SET started_at = now() - interval '6 minutes' WHERE order_id = $1`, [slow.id]);
    assert.equal(await processOrderStatusEmail(f.tenant, null, mail.delivery), null, "another worker must not resend it");
    return { messageId: "FAKE-late" };
  });
  assert.equal(await processOrderStatusEmail(f.tenant, null, late.delivery), "SENT");
  const [row] = await rows(slow.id);
  assert.deepEqual([row.status, row.error_code, row.provider_message_id, mail.sent.length], ["SENT", null, "FAKE-late", 0]);
}));

test("old news, overtaken news and customers without an address are skipped, not sent", async () => withCostingFixture(async (f) => {
  const old = await makeOrder(f), overtaken = await makeOrder(f), gone = await makeOrder(f), moved = await makeOrder(f);
  const mail = provider((attempt) => attempt === 1 ? fail("421 busy", { responseCode: 421 }) : { messageId: "FAKE-id" });
  await enqueue(f, overtaken.id, "paid");
  assert.equal(await processOrderStatusEmail(f.tenant, overtaken.id, mail.delivery), "RETRY");
  await enqueue(f, overtaken.id, "cancelled");
  await due(overtaken.id);
  assert.equal(await processOrderStatusEmail(f.tenant, overtaken.id, mail.delivery), "SKIPPED");
  assert.equal(await processOrderStatusEmail(f.tenant, overtaken.id, mail.delivery), "SENT");

  await enqueue(f, old.id, "paid");
  await query(`UPDATE bms_order_status_emails SET created_at = now() - interval '25 hours' WHERE order_id = $1`, [old.id]);
  await enqueue(f, gone.id, "paid");
  await query(`UPDATE bms_customers SET email = NULL WHERE id = $1`, [gone.customer]);
  await enqueue(f, moved.id, "paid");
  await query(`UPDATE bms_customers SET email = 'new-address@example.test' WHERE id = $1`, [moved.customer]);
  const real = { ...mail.delivery, render: renderOrderStatusEmail };
  for (const order of [old, gone]) assert.equal(await processOrderStatusEmail(f.tenant, order.id, real), "SKIPPED");
  assert.equal(await processOrderStatusEmail(f.tenant, moved.id, real), "SENT");
  assert.equal(mail.sent.at(-1)!.to, "new-address@example.test", "the address is read when sending");
  assert.ok(mail.sent.at(-1)!.subject.includes(moved.id.slice(0, 8).toUpperCase()), "the real template names this order");
  assert.deepEqual((await rows(overtaken.id)).map((row) => [row.status, row.error_code]), [["SKIPPED", "SUPERSEDED"], ["SENT", null]]);
  assert.deepEqual([(await rows(old.id))[0].error_code, (await rows(gone.id))[0].error_code], ["EXPIRED", "NO_RECIPIENT"]);
  assert.equal(mail.sent.length, 3);
}));

test("a message that cannot be prepared waits instead of being lost", async () => withCostingFixture(async (f) => {
  const order = await makeOrder(f);
  await enqueue(f, order.id, "paid");
  const mail = provider();
  assert.equal(await processOrderStatusEmail(f.tenant, null, { ...mail.delivery, render: async () => { throw new Error("template is missing"); } }), "RETRY");
  await due(order.id);
  assert.equal(await processOrderStatusEmail(f.tenant, null, mail.delivery), "SENT");
  assert.equal(mail.sent.length, 1);
}));

test("the queue run works through every shop and one broken shop does not stop the others", async () => withCostingFixture(async (a) => {
  const mine = await makeOrder(a);
  await enqueue(a, mine.id, "paid", "packing");
  const other = (await query<{ id: string }>(`INSERT INTO bms_tenants (name, slug) VALUES ('FAKE outbox other', $1) RETURNING id`,
    [`fake-outbox-${randomUUID()}`])).rows[0].id;
  try {
    const mail = provider();
    const result = await runOrderStatusEmailQueue(async (tenant) => {
      if (tenant === other) throw new Error("TEST_SHOP_FAILURE");
      return tenant === a.tenant ? processOrderStatusEmail(tenant, null, mail.delivery) : null;
    });
    assert.deepEqual([result.sent, result.processed, result.tenantErrors, result.complete], [2, 2, 1, true]);
    assert.deepEqual((await rows(mine.id)).map((row) => row.status), ["SENT", "SENT"]);
  } finally { await query(`DELETE FROM bms_tenants WHERE id = $1`, [other]); }
}));

test("a shop sees and changes only its own messages, and cannot rewrite what happened", async () => withCostingFixture(async (f) => {
  const order = await makeOrder(f);
  await enqueue(f, order.id, "paid");
  const other = (await query<{ id: string }>(`INSERT INTO bms_tenants (name, slug) VALUES ('FAKE outbox other', $1) RETURNING id`,
    [`fake-outbox-${randomUUID()}`])).rows[0].id;
  const asApp = async (tenant: string | null, sql: string, params: unknown[] = []) => {
    const client = await getClient();
    try {
      if (tenant) await beginTenantTx(client, tenant);
      else { await client.query("BEGIN"); await client.query("SET LOCAL ROLE bms_app"); }
      return (await client.query(sql, params)).rowCount;
    } catch (error: any) { return error.code; }
    finally { await client.query("ROLLBACK").catch(() => {}); client.release(); }
  };
  try {
    assert.equal(await asApp(f.tenant, `SELECT 1 FROM bms_order_status_emails`), 1);
    assert.equal(await asApp(other, `SELECT 1 FROM bms_order_status_emails`), 0);
    assert.equal(await asApp(null, `SELECT 1 FROM bms_order_status_emails`), 0);
    assert.equal(await asApp(other, `UPDATE bms_order_status_emails SET status = 'SENT'`), 0);
    const insert = `INSERT INTO bms_order_status_emails (tenant_id, order_id, status_key) VALUES ($1, $2, 'packing')`;
    assert.equal(await asApp(f.tenant, insert, [f.tenant, order.id]), 1, "positive control");
    assert.equal(await asApp(other, insert, [f.tenant, order.id]), "42501");
    assert.equal(await asApp(other, insert, [other, order.id]), "23503", "another shop's order");
    assert.equal(await asApp(f.tenant, `DELETE FROM bms_order_status_emails`), "42501");
    assert.equal(await asApp(f.tenant, `UPDATE bms_order_status_emails SET status_key = 'cancelled'`), "42501");
    const mail = provider();
    assert.equal(await processOrderStatusEmail(other, order.id, mail.delivery), null);
    assert.equal(mail.sent.length, 0);
    // No address and no message text is kept in the queue.
    const stored = JSON.stringify((await query(`SELECT e.* FROM bms_order_status_emails e WHERE order_id = $1`, [order.id])).rows);
    assert.doesNotMatch(stored, /@/);
  } finally { await query(`DELETE FROM bms_tenants WHERE id = $1`, [other]); }
}));

/** One message whose result is unknown, as after a provider timeout. */
async function heldOrder(f: Fixture) {
  const order = await makeOrder(f);
  await enqueue(f, order.id, "paid");
  const mail = provider(() => fail("Timeout", { code: "ETIMEDOUT", command: "CONN" }));
  assert.equal(await processOrderStatusEmail(f.tenant, order.id, mail.delivery), "UNKNOWN");
  return { ...order, email: (await rows(order.id))[0].id as string };
}
const resend = (f: Fixture, held: { id: string; email: string }, expectedAttempts = 1, tenantId = f.tenant) =>
  resendOrderStatusEmail({ tenantId, orderId: held.id, emailId: held.email, expectedAttempts,
    actor: { actor: "FAKE staff", actorUserId: f.actor } });

test("staff can see a held message and send it once more; a repeated click sends nothing", async () => withCostingFixture(async (f) => {
  const held = await heldOrder(f);
  const [listed, ...others] = await listHeldOrderEmails(f.tenant, f.actor);
  assert.deepEqual([listed.id, listed.orderId, listed.statusKey, listed.status, listed.attempts, listed.canResend, others.length],
    [held.email, held.id, "paid", "UNKNOWN", 1, true, 0]);
  assert.doesNotMatch(JSON.stringify(listed), /@/, "no address in the list");

  const clicks = await Promise.all(Array.from({ length: 5 }, () => resend(f, held)));
  assert.deepEqual(clicks.sort(), ["NOT_HELD", "NOT_HELD", "NOT_HELD", "NOT_HELD", "QUEUED"]);
  assert.deepEqual(await listHeldOrderEmails(f.tenant, f.actor), []);
  const audits = (await query<any>(`SELECT target, actor_user_id::text AS actor, meta FROM bms_audit_log
    WHERE tenant_id = $1 AND action = 'order.email.resend'`, [f.tenant])).rows;
  assert.deepEqual(audits.map((row) => [row.target, row.actor, row.meta.previousStatus, row.meta.attempts]), [[held.id, f.actor, "UNKNOWN", 1]]);

  const mail = provider(() => fail("Timeout", { code: "ETIMEDOUT", command: "CONN" }));
  assert.equal(await processOrderStatusEmail(f.tenant, held.id, mail.delivery), "UNKNOWN");
  assert.equal(await resend(f, held, 1), "NOT_HELD", "an old tab shows the first attempt, not this one");
  assert.equal(await resend(f, held, 2), "QUEUED");
  const good = provider();
  assert.equal(await processOrderStatusEmail(f.tenant, held.id, good.delivery), "SENT");
  assert.equal(await resend(f, held, 3), "NOT_HELD", "a delivered message is never sent again");
  assert.deepEqual([mail.sent.length, good.sent.length], [1, 1]);
}));

test("a message that ran out of retries gets one more try, not a new round of retries", async () => withCostingFixture(async (f) => {
  const held = await heldOrder(f);
  await query(`UPDATE bms_order_status_emails SET status = 'FAILED', attempts = 5 WHERE id = $1`, [held.email]);
  assert.equal(await resend(f, held, 5), "QUEUED");
  const mail = provider(() => fail("451 try later", { responseCode: 451 }));
  assert.equal(await processOrderStatusEmail(f.tenant, held.id, mail.delivery), "FAILED");
  await query(`UPDATE bms_order_status_emails SET attempts = 20 WHERE id = $1`, [held.email]);
  assert.equal((await listHeldOrderEmails(f.tenant, f.actor))[0].canResend, false);
  assert.equal(await resend(f, held, 20), "NOT_HELD", "the attempt limit of the table is respected");
}));

test("overtaken and old messages cannot be sent again", async () => withCostingFixture(async (f) => {
  const overtaken = await heldOrder(f), old = await heldOrder(f), ancient = await heldOrder(f);
  await enqueue(f, overtaken.id, "cancelled");
  await query(`UPDATE bms_order_status_emails SET created_at = now() - interval '25 hours' WHERE id = $1`, [old.email]);
  await query(`UPDATE bms_order_status_emails SET created_at = now() - interval '8 days' WHERE id = $1`, [ancient.email]);
  assert.deepEqual((await listHeldOrderEmails(f.tenant, f.actor)).map((row) => [row.id, row.canResend]), [[old.email, false]]);
  assert.equal(await resend(f, overtaken), "SUPERSEDED");
  assert.equal(await resend(f, old), "EXPIRED");
  assert.equal((await query(`SELECT 1 FROM bms_audit_log WHERE tenant_id = $1 AND action = 'order.email.resend'`, [f.tenant])).rowCount, 0);
}));

test("a resend without its audit row does not happen", async () => withCostingFixture(async (f) => {
  const held = await heldOrder(f);
  await withAuditFailure(f.tenant, "order.email.resend", async () => {
    await assert.rejects(resend(f, held), /TEST_COST_AUDIT_FAILURE/);
  });
  assert.equal((await rows(held.id))[0].status, "UNKNOWN");
}));

test("held messages stay inside the shop and the staff member's branches", async () => withCostingFixture(async (f) => {
  const held = await heldOrder(f), elsewhere = await heldOrder(f);
  await query(`UPDATE bms_orders SET location_id = $2 WHERE id = $1`, [elsewhere.id, f.locations[1]]);
  assert.equal((await listHeldOrderEmails(f.tenant, f.approver)).length, 2, "no branch limit, whole shop");
  await query(`INSERT INTO bms_user_allowed_locations (tenant_id, user_id, location_id) VALUES ($1, $2, $3)`, [f.tenant, f.approver, f.locations[1]]);
  assert.deepEqual((await listHeldOrderEmails(f.tenant, f.approver)).map((row) => row.id), [elsewhere.email]);
  const other = (await query<{ id: string }>(`INSERT INTO bms_tenants (name, slug) VALUES ('FAKE outbox other', $1) RETURNING id`,
    [`fake-outbox-${randomUUID()}`])).rows[0].id;
  try {
    assert.deepEqual(await listHeldOrderEmails(other, f.actor), []);
    assert.equal(await resend(f, held, 1, other), "NOT_HELD");
    assert.equal(await resend(f, { id: elsewhere.id, email: held.email }), "NOT_HELD", "the message must belong to the order that was checked");
    assert.equal((await rows(held.id))[0].status, "UNKNOWN");
  } finally { await query(`DELETE FROM bms_tenants WHERE id = $1`, [other]); }
}));

async function declareLost(f: Fixture, orderId: string) {
  await query(`UPDATE bms_order_status_emails SET started_at = now() - interval '6 minutes' WHERE order_id = $1`, [orderId]);
  assert.equal(await processOrderStatusEmail(f.tenant, orderId, provider().delivery), null);
  assert.equal((await rows(orderId))[0].status, "UNKNOWN");
}
/** Attempt 1 is still inside the provider call, was declared lost, and staff asked for a second copy. */
async function resentWhileSending(f: Fixture, meanwhile: (held: { id: string; email: string }) => Promise<void>, answer: any = { messageId: "FAKE-first" }) {
  const order = await makeOrder(f);
  await enqueue(f, order.id, "paid");
  let problem: unknown;
  const first = provider(async () => {
    try {
      await declareLost(f, order.id);
      const held = { id: order.id, email: (await rows(order.id))[0].id as string };
      assert.equal(await resend(f, held), "QUEUED");
      await meanwhile(held);
    } catch (error) { problem = error; }
    return answer;
  });
  assert.equal(await processOrderStatusEmail(f.tenant, order.id, first.delivery), "SENT");
  if (problem) throw problem;
  return order;
}

test("a first copy that turns out delivered cancels the second one still in the queue", async () => withCostingFixture(async (f) => {
  const order = await resentWhileSending(f, async () => {});
  const second = provider();
  assert.equal(await processOrderStatusEmail(f.tenant, order.id, second.delivery), null);
  assert.equal(second.sent.length, 0, "the customer already has it");
  const [row] = await rows(order.id);
  assert.deepEqual([row.status, row.attempts, row.provider_message_id, row.error_code], ["SENT", 1, "FAKE-first", null]);
  assert.ok(row.finished_at);
}));

test("a first copy that turns out delivered stops every try after the second one", async () => withCostingFixture(async (f) => {
  // The second copy is refused or lost while the first is still on its way, or the first reports in between.
  for (const [label, error] of [["busy", { responseCode: 451 }], ["silent", { code: "ETIMEDOUT", command: "CONN" }]] as const) {
    const order = await resentWhileSending(f, async (held) => {
      await processOrderStatusEmail(f.tenant, held.id, provider(() => fail(label, error)).delivery);
    });
    await due(order.id);
    const third = provider();
    assert.equal(await processOrderStatusEmail(f.tenant, order.id, third.delivery), null, label);
    assert.deepEqual([(await rows(order.id))[0].status, third.sent.length], ["SENT", 0], label);
  }
  for (const messageId of ["FAKE-first", null]) {
    let release!: () => void, started!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    const inProvider = new Promise<void>((resolve) => { started = resolve; });
    let second!: Promise<unknown>;
    const order = await resentWhileSending(f, async (item) => {
      second = processOrderStatusEmail(f.tenant, item.id, provider(async () => {
        started(); await held; fail("busy", { responseCode: 451 });
      }).delivery);
      await inProvider;
    }, { messageId });
    assert.equal((await rows(order.id))[0].status, "SENDING", "the second copy is with the provider and cannot be recalled");
    release();
    await second;
    const [row] = await rows(order.id);
    assert.deepEqual([row.status, row.error_code, row.provider_message_id], ["SENT", null, messageId]);
    await due(order.id);
    const third = provider();
    assert.equal(await processOrderStatusEmail(f.tenant, order.id, third.delivery), null);
    assert.equal(third.sent.length, 0);
  }
}));

test("a second worker that dies after the first copy arrived is recorded as sent, not unknown", async () => withCostingFixture(async (f) => {
  const order = await resentWhileSending(f, async (held) => {
    await query(`UPDATE bms_order_status_emails SET status = 'SENDING', attempts = 2, started_at = now() - interval '6 minutes' WHERE id = $1`, [held.email]);
  });
  assert.deepEqual(await listHeldOrderEmails(f.tenant, f.actor), [], "nothing for staff to decide");
  assert.equal(await processOrderStatusEmail(f.tenant, order.id, provider().delivery), null);
  assert.deepEqual([(await rows(order.id))[0].status, (await rows(order.id))[0].error_code], ["SENT", null]);
}));

test("a late failure never overwrites the copy staff asked for", async () => withCostingFixture(async (f) => {
  const order = await makeOrder(f);
  await enqueue(f, order.id, "paid");
  const first = provider(async () => {
    await declareLost(f, order.id);
    assert.equal(await resend(f, { id: order.id, email: (await rows(order.id))[0].id }), "QUEUED");
    fail("Timeout", { code: "ETIMEDOUT", command: "CONN" });
  });
  await processOrderStatusEmail(f.tenant, order.id, first.delivery);
  assert.equal((await rows(order.id))[0].status, "PENDING");
  assert.equal(await processOrderStatusEmail(f.tenant, order.id, provider().delivery), "SENT");
}));

test("without a running cron, staff still see a dead worker's message and one that is overdue", async () => withCostingFixture(async (f) => {
  const dead = await makeOrder(f), live = await makeOrder(f), overdue = await makeOrder(f), waiting = await makeOrder(f);
  for (const order of [dead, live, overdue, waiting]) await enqueue(f, order.id, "paid");
  await query(`UPDATE bms_order_status_emails SET status = 'SENDING', attempts = 1, started_at = now() - interval '6 minutes' WHERE order_id = $1`, [dead.id]);
  await query(`UPDATE bms_order_status_emails SET status = 'SENDING', attempts = 1, started_at = now() - interval '1 minute' WHERE order_id = $1`, [live.id]);
  await query(`UPDATE bms_order_status_emails SET attempts = 1, next_attempt_at = now() - interval '31 minutes' WHERE order_id = $1`, [overdue.id]);
  await query(`UPDATE bms_order_status_emails SET attempts = 1, next_attempt_at = now() + interval '5 minutes' WHERE order_id = $1`, [waiting.id]);
  const listed = await listHeldOrderEmails(f.tenant, f.actor);
  assert.deepEqual(listed.map((row) => [row.orderId, row.status, row.canResend]).sort(),
    [[dead.id, "UNKNOWN", true], [overdue.id, "OVERDUE", true]].sort());
  const email = async (order: { id: string }) => ({ id: order.id, email: (await rows(order.id))[0].id as string });
  assert.equal(await resend(f, await email(live)), "NOT_HELD", "it may still be on its way");
  assert.equal(await resend(f, await email(waiting)), "NOT_HELD", "it will be sent by itself");
  for (const order of [dead, overdue]) {
    const clicks = await Promise.all([1, 2, 3].map(async () => resend(f, await email(order))));
    assert.deepEqual(clicks.sort(), ["NOT_HELD", "NOT_HELD", "QUEUED"]);
    assert.equal(await processOrderStatusEmail(f.tenant, order.id, provider().delivery), "SENT");
  }
  assert.deepEqual(await listHeldOrderEmails(f.tenant, f.actor), []);
}));

test("the list staff poll is answered from an index, however many messages were sent", async () => withCostingFixture(async (f) => {
  const order = await heldOrder(f);
  await query(`WITH sold AS (INSERT INTO bms_orders (tenant_id, location_id, channel, status, total_amount)
      SELECT $1, $2, 'web', 'PAID', 1 FROM generate_series(1, 10000) RETURNING tenant_id, id)
    INSERT INTO bms_order_status_emails (tenant_id, order_id, status_key, status, attempts, created_at)
    SELECT tenant_id, id, unnest(ARRAY['paid','packing']), 'SENT', 1, now() - random() * interval '300 days' FROM sold`, [f.tenant, f.location]);
  await query(`ANALYZE bms_order_status_emails`);
  const statements: [string, unknown[]][] = [];
  const client: any = await getClient();
  const prototype = client.constructor.prototype, original = prototype.query;
  prototype.query = function (...args: any[]) {
    if (/can_resend/.test(String(args[0]?.text ?? args[0]))) statements.push([args[0]?.text ?? args[0], args[1] ?? args[0]?.values]);
    return original.apply(this, args);
  };
  try {
    assert.deepEqual((await listHeldOrderEmails(f.tenant, f.actor)).map((row) => row.id), [order.email]);
  } finally { prototype.query = original; client.release(); }
  assert.equal(statements.length, 1);
  const nodes = (plan: any): any[] => [plan, ...(plan.Plans ?? []).flatMap(nodes)];
  const plan = nodes((await query<any>(`EXPLAIN (FORMAT JSON) ${statements[0][0]}`, statements[0][1])).rows[0]["QUERY PLAN"][0].Plan);
  assert.ok(plan.some((node) => node["Index Name"] === "idx_bms_order_status_emails_unfinished"),
    plan.map((node) => `${node["Node Type"]} ${node["Index Name"] ?? node["Relation Name"] ?? ""}`).join(" > "));
  assert.ok(!plan.some((node) => node["Node Type"] === "Seq Scan" && node["Relation Name"] === "bms_order_status_emails"));
}));

test("running the migration again keeps queued messages", async () => withCostingFixture(async (f) => {
  const order = await makeOrder(f);
  await enqueue(f, order.id, "paid");
  const before = await query(`SELECT * FROM bms_order_status_emails WHERE order_id = $1`, [order.id]);
  const dir = new URL("../db/migrations/", import.meta.url);
  const files = readdirSync(dir).filter((name) => /^10\.18[12]__/.test(name)).sort();
  assert.equal(files.length, 2);
  const client = await getClient();
  try {
    await client.query("BEGIN");
    for (const file of files) await client.query(readFileSync(new URL(file, dir), "utf8"));
    await client.query("COMMIT");
  } finally { await client.query("ROLLBACK").catch(() => {}); client.release(); }
  assert.deepEqual((await query(`SELECT * FROM bms_order_status_emails WHERE order_id = $1`, [order.id])).rows, before.rows);
}));
