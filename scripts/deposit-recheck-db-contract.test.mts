// Deposits on a real schema: the shift that holds the cash, which bills may take one, how one is
// closed, the 10.185 backfill, and what the expiry job gives back.
// Run: cd apps/web && npm run test:db:suite -- deposit-recheck
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";

import { getClient, query } from "../apps/web/lib/db.ts";
import { refreshActions } from "../apps/web/lib/bms/actionCenter.ts";
import { addToDeposit, closeDeposit, getDepositByOrder, listDepositCandidateOrders, takeDeposit } from "../apps/web/lib/bms/deposits.ts";
import { cancelOrderInTx, createOrder, releaseExpiredOrders } from "../apps/web/lib/bms/orders.ts";
import { confirmPayment, listPayments, refundPayment, submitPayment, submitPaymentOnce } from "../apps/web/lib/bms/payments.ts";
import { closePosShift, drawerExpectedInTx, openPosShift, settleDepositSale } from "../apps/web/lib/bms/pos.ts";
import { getManagementReport } from "../apps/web/lib/bms/reports.ts";
import { openRestaurantCheckInTx } from "../apps/web/lib/bms/restaurantPos.ts";
import { beginTenantTx } from "../apps/web/lib/bms/tenant.ts";
import { withCostingFixture } from "./testing/restaurantCostingFixture.mts";

type Fixture = Parameters<Parameters<typeof withCostingFixture>[0]>[0];
const one = async <T = any>(sql: string, params: unknown[]) => (await query<any>(sql, params)).rows[0] as T;
const payments = async (order: string) => Number((await one(`SELECT count(*) AS n FROM bms_payments WHERE order_id = $1`, [order])).n);

async function order(f: Fixture, sku: string, extra: Record<string, unknown> = {}) {
  const result: any = await createOrder({ tenantId: f.tenant, channel: "web", locationId: f.location,
    items: [{ sku, size: "BASE", qty: 1 }], ...extra } as any);
  assert.equal(result.status, "CREATED", JSON.stringify(result));
  return result.orderId as string;
}
async function setup(f: Fixture, sku = "FAKE-D", price = 1000) {
  await f.product(sku, 1, price);
  await query(`INSERT INTO bms_product_sales_surfaces (tenant_id, product_sku, surface) VALUES ($1, $2, 'ONLINE_ORDER') ON CONFLICT DO NOTHING`, [f.tenant, sku]);
  const reg = await f.register();
  const take = (orderId: string, extra: Record<string, unknown> = {}) => takeDeposit({ tenantId: f.tenant, orderId, amount: 300, method: "CASH",
    deviceId: reg.device, shiftId: reg.shift, expectedLocationId: f.location, createdBy: f.actor, idempotencyKey: randomUUID(), ...extra } as any);
  const add = (orderId: string, extra: Record<string, unknown> = {}) => addToDeposit({ tenantId: f.tenant, orderId, amount: 100, method: "CASH",
    actorUserId: f.actor, locationId: f.location, shiftId: reg.shift, idempotencyKey: randomUUID(), ...extra } as any);
  const settle = (orderId: string, shiftId: string, amount: number) => settleDepositSale({ tenantId: f.tenant, deviceId: reg.device, shiftId,
    cashierUserId: f.actor, orderId, payments: [{ method: "CASH", amount, cashTendered: amount }], serialLines: [] } as any);
  const nextShift = async () => {
    const closed: any = await closePosShift({ tenantId: f.tenant, shiftId: reg.shift, countedCash: 0, closedBy: f.actor } as any);
    assert.equal(closed.status, "CLOSED", JSON.stringify(closed));
    const opened: any = await openPosShift({ tenantId: f.tenant, deviceId: reg.device, openedBy: f.actor, openingFloat: 0 });
    assert.equal(opened.status, "OPENED");
    return opened.shift.id as string;
  };
  return { ...reg, take, add, settle, nextShift };
}
async function drawer(f: Fixture, shift: string) {
  const client = await getClient();
  try { await beginTenantTx(client, f.tenant); return await drawerExpectedInTx(client, f.tenant, shift, 0); }
  finally { await client.query("ROLLBACK"); client.release(); }
}
const reserved = async (f: Fixture, sku: string) => Number((await one(
  `SELECT reserved_stock FROM bms_inventory WHERE tenant_id = $1 AND location_id = $2 AND product_sku = $3`, [f.tenant, f.location, sku])).reserved_stock);
/** Waits until `count` sessions of this database wait for a lock. */
async function waiting(count: number) {
  for (let i = 0; i < 200; i += 1) {
    const n = Number((await one(`SELECT count(*) AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`, [])).n);
    if (n >= count) return;
    await new Promise((done) => setTimeout(done, 25));
  }
  assert.fail(`expected ${count} sessions waiting for a lock`);
}

test("every way to pay that the deposit forms offer is accepted, first time and later", async () => withCostingFixture(async (f) => {
  const s = await setup(f);
  const page = readFileSync(new URL("../apps/web/app/(pos)/pos/page.tsx", import.meta.url), "utf8");
  for (const setter of ["setCartDepositMethod", "setDepositMethod"]) {
    const select = page.match(new RegExp(`onChange=\\{\\(e\\) => ${setter}\\(e\\.target\\.value\\)\\}>([\\s\\S]*?)</select>`));
    const offered = [...(select?.[1] ?? "").matchAll(/<option value="([A-Z_]+)"/g)].map((match) => match[1]);
    assert.ok(offered.length >= 5, `${setter} options were not found`);
    for (const method of offered) {
      const orderId = await order(f, "FAKE-D");
      assert.equal((await s.take(orderId, { method })).status, "TAKEN", `take ${method}`);
      assert.equal((await s.add(orderId, { method })).status, "TAKEN", `add ${method}`);
    }
  }
}));

test("a deposit never lands in a shift that is already closed, and a repeated request still answers", async () => withCostingFixture(async (f) => {
  const s = await setup(f);
  const [first, late] = [await order(f, "FAKE-D"), await order(f, "FAKE-D")];
  const [takeKey, addKey] = [randomUUID(), randomUUID()];
  assert.equal((await s.take(first, { idempotencyKey: takeKey })).status, "TAKEN");
  assert.equal((await s.add(first, { idempotencyKey: addKey })).status, "TAKEN");
  await s.nextShift();
  assert.equal((await s.take(late)).status, "INVALID", "take into a closed shift");
  assert.equal((await s.add(first)).status, "INVALID", "add into a closed shift");
  assert.deepEqual([await payments(late), await payments(first)], [0, 2]);
  assert.equal((await s.take(first, { idempotencyKey: takeKey })).status, "TAKEN", "replayed take");
  assert.equal((await s.add(first, { idempotencyKey: addKey })).status, "TAKEN", "replayed add");
  assert.equal(await payments(first), 2);
}));

test("adding to a deposit while it is being collected never deadlocks or takes money twice", async () => withCostingFixture(async (f) => {
  const s = await setup(f);
  const orderId = await order(f, "FAKE-D");
  assert.equal((await s.take(orderId)).status, "TAKEN");
  // Hold the order row so the top-up stops half-way, then let the settlement queue behind it.
  const gate = await getClient();
  try {
    await beginTenantTx(gate, f.tenant);
    await gate.query(`SELECT 1 FROM bms_orders WHERE id = $1 FOR UPDATE`, [orderId]);
    const added = s.add(orderId); added.catch(() => undefined);
    await waiting(1);
    const settled = s.settle(orderId, s.shift, 700); settled.catch(() => undefined);
    await waiting(2);
    await gate.query("COMMIT");
    assert.equal((await added).status, "TAKEN");
    assert.notEqual((await settled as any).status, "SOLD", "the balance changed under the settlement");
  } finally { gate.release(); }
  const paid = Number((await one(`SELECT sum(amount) AS s FROM bms_payments WHERE order_id = $1 AND status = 'CONFIRMED'`, [orderId])).s);
  assert.equal(paid, 400);
  assert.equal((await s.settle(orderId, s.shift, 600) as any).status, "SOLD");
}));

test("a settlement or top-up whose answer was lost gets the same answer again", async () => withCostingFixture(async (f) => {
  const s = await setup(f);
  const [orderId, addKey] = [await order(f, "FAKE-D"), randomUUID()];
  await s.take(orderId);
  assert.equal((await s.add(orderId, { idempotencyKey: addKey })).status, "TAKEN");
  const first: any = await s.settle(orderId, s.shift, 600);
  assert.equal(first.status, "SOLD", JSON.stringify(first));
  const again: any = await s.settle(orderId, s.shift, 600);
  assert.deepEqual([again.status, again.orderId, again.docNo, again.replayed], ["SOLD", orderId, first.docNo, true]);
  assert.equal((await s.settle(orderId, s.shift, 500) as any).status, "DEPOSIT_NOT_FOUND", "another amount is another request");
  assert.equal((await s.add(orderId, { idempotencyKey: addKey })).status, "TAKEN");
  assert.equal((await s.add(orderId)).status, "INVALID");
  assert.equal(await payments(orderId), 3);
}));

test("the 10.185 backfill also covers deposits on orders that never had a shift", async () => withCostingFixture(async (f) => {
  const s = await setup(f);
  const orderId = await order(f, "FAKE-D");
  assert.equal((await s.take(orderId)).status, "TAKEN");
  assert.equal((await one(`SELECT pos_shift_id FROM bms_orders WHERE id = $1`, [orderId])).pos_shift_id, null);
  await query(`UPDATE bms_payments SET received_shift_id = NULL WHERE order_id = $1`, [orderId]); // as the older build wrote it
  const sql = readFileSync(new URL("../db/migrations/10.185__bms_deposit_shift_web_orders.sql", import.meta.url), "utf8");
  await query(sql); await query(sql);
  assert.equal((await one(`SELECT received_shift_id FROM bms_payments WHERE order_id = $1`, [orderId])).received_shift_id, s.shift);
  const today = await s.nextShift();
  assert.equal((await s.settle(orderId, today, 700) as any).status, "SOLD");
  assert.equal(await drawer(f, today), 700, "yesterday's deposit stays in yesterday's drawer");
}));

test("a table's running bill takes no deposit", async () => withCostingFixture(async (f) => {
  const s = await setup(f);
  const orderId = await order(f, "FAKE-D");
  const client = await getClient();
  try {
    await beginTenantTx(client, f.tenant);
    const check = await openRestaurantCheckInTx(client, { tenantId: f.tenant, shiftId: s.shift, deviceId: s.device, locationId: f.location,
      serviceMode: "TAKEAWAY", tableId: null, guestCount: 1, actorUserId: f.actor } as any);
    await client.query(`UPDATE bms_orders SET restaurant_check_id = $2 WHERE id = $1`, [orderId, check]);
    await client.query("COMMIT");
  } catch (error) { await client.query("ROLLBACK"); throw error; } finally { client.release(); }
  assert.ok(!(await listDepositCandidateOrders(f.tenant, f.location)).some((row) => row.orderId === orderId), "not offered");
  assert.equal((await s.take(orderId)).status, "ORDER_NOT_ELIGIBLE");
  assert.equal(await payments(orderId), 0);
}));

test("an open deposit whose order was already cancelled can still be closed, once, without touching stock", async () => withCostingFixture(async (f) => {
  const s = await setup(f);
  const orderId = await order(f, "FAKE-D");
  assert.equal((await s.take(orderId)).status, "TAKEN");
  const client = await getClient();
  try { await beginTenantTx(client, f.tenant); assert.equal(await cancelOrderInTx(client, f.tenant, orderId), true); await client.query("COMMIT"); }
  finally { client.release(); }
  const other = await order(f, "FAKE-D");
  assert.equal(await reserved(f, "FAKE-D"), 1);
  const close = () => closeDeposit({ tenantId: f.tenant, orderId, outcome: "CANCELLED", reason: "FAKE", actorUserId: f.actor, locationId: f.location });
  assert.deepEqual(await close(), { status: "CANCELLED", refundable: 300, refundableCash: 300 });
  assert.deepEqual(await close(), { status: "CANCELLED", refundable: 300, refundableCash: 300 });
  assert.equal((await getDepositByOrder(f.tenant, orderId))?.status, "CANCELLED");
  assert.equal(await reserved(f, "FAKE-D"), 1, "the other order keeps its goods");
  assert.equal((await one(`SELECT status FROM bms_orders WHERE id = $1`, [other])).status, "PENDING");
}));

for (const status of ["PAID", "SHIPPED"]) test(`closing a deposit left open on a ${status} order keeps the order and returns only the deposit`, async () => withCostingFixture(async (f) => {
  const s = await setup(f);
  const orderId = await order(f, "FAKE-D");
  assert.equal((await s.take(orderId)).status, "TAKEN");
  // Refused since 10.183; older builds confirmed a full payment over an open deposit.
  await query(`INSERT INTO bms_payments (tenant_id, order_id, method, amount, status, confirmed_at) VALUES ($1, $2, 'CASH', 1000, 'CONFIRMED', now())`, [f.tenant, orderId]);
  await query(`UPDATE bms_orders SET status = $3, paid_at = now() WHERE tenant_id = $1 AND id = $2`, [f.tenant, orderId, status]);
  const held = await reserved(f, "FAKE-D");
  const close = () => closeDeposit({ tenantId: f.tenant, orderId, outcome: "CANCELLED", reason: "FAKE", actorUserId: f.actor,
    locationId: f.location, register: { deviceId: s.device, shiftId: s.shift } });
  const expected = { status: "CANCELLED", refundable: 300, refundableCash: 0, cashOutRecorded: 300 };
  assert.deepEqual(await close(), expected);
  assert.deepEqual(await close(), expected, "a repeat answers the same");
  assert.equal((await getDepositByOrder(f.tenant, orderId))?.status, "CANCELLED");
  assert.equal((await one(`SELECT status FROM bms_orders WHERE id = $1`, [orderId])).status, status);
  assert.equal(await reserved(f, "FAKE-D"), held, "goods the customer paid for stay reserved");
  assert.deepEqual((await query<any>(`SELECT amount::float AS amount, refunded_amount::float AS refunded FROM bms_payments WHERE order_id = $1 ORDER BY amount`, [orderId])).rows,
    [{ amount: 300, refunded: 300 }, { amount: 1000, refunded: 0 }]);
  assert.equal(Number((await one(`SELECT count(*) AS n FROM bms_order_status_emails WHERE order_id = $1 AND status_key = 'cancelled'`, [orderId])).n), 0);
}));

test("a deposit from before payments had a key is still returned in full", async () => withCostingFixture(async (f) => {
  const s = await setup(f);
  const orderId = await order(f, "FAKE-D");
  assert.equal((await s.take(orderId)).status, "TAKEN");
  await query(`UPDATE bms_payments SET idempotency_key = NULL WHERE order_id = $1`, [orderId]);
  assert.deepEqual(await closeDeposit({ tenantId: f.tenant, orderId, outcome: "CANCELLED", reason: "FAKE", actorUserId: f.actor,
    locationId: f.location, register: { deviceId: s.device, shiftId: s.shift } }), { status: "CANCELLED", refundable: 300, refundableCash: 0, cashOutRecorded: 300 });
  assert.equal(Number((await one(`SELECT refunded_amount AS n FROM bms_payments WHERE order_id = $1`, [orderId])).n), 300);
}));

test("closing a deposit says how much of it was cash", async () => withCostingFixture(async (f) => {
  const s = await setup(f);
  const orderId = await order(f, "FAKE-D");
  await s.take(orderId); await s.add(orderId, { method: "QR" });
  assert.deepEqual(await closeDeposit({ tenantId: f.tenant, orderId, outcome: "CANCELLED", reason: "FAKE", actorUserId: f.actor, locationId: f.location }),
    { status: "CANCELLED", refundable: 400, refundableCash: 300 });
  assert.equal(await drawer(f, s.shift), 300, "without a register nothing leaves a drawer");
}));

test("a deposit returned at the register takes its cash out of that drawer once", async () => withCostingFixture(async (f) => {
  const s = await setup(f);
  const orderId = await order(f, "FAKE-D");
  await s.take(orderId); await s.add(orderId, { method: "QR" });
  const close = (id: string, extra: Record<string, unknown> = {}) => closeDeposit({ tenantId: f.tenant, orderId: id, outcome: "CANCELLED", reason: "FAKE",
    actorUserId: f.actor, locationId: f.location, register: { deviceId: s.device, shiftId: s.shift }, ...extra } as any);
  const expected = { status: "CANCELLED", refundable: 400, refundableCash: 0, cashOutRecorded: 300 };
  assert.deepEqual(await close(orderId), expected);
  assert.deepEqual(await close(orderId), expected, "a repeat answers the same");
  assert.equal(await drawer(f, s.shift), 0);
  const moved = (await query<any>(`SELECT direction, amount::float AS amount, actor_user_id, approved_by FROM bms_pos_cash_movements WHERE tenant_id = $1`, [f.tenant])).rows;
  assert.deepEqual(moved, [{ direction: "OUT", amount: 300, actor_user_id: f.actor, approved_by: f.actor }]);
  assert.equal(Number((await one(`SELECT count(*) AS n FROM bms_audit_log WHERE tenant_id = $1 AND action = 'pos.cash.movement'`, [f.tenant])).n), 1);

  const elsewhere = await order(f, "FAKE-D");
  await s.take(elsewhere);
  assert.deepEqual(await close(elsewhere, { cashRefundFrom: "OTHER" }), { status: "CANCELLED", refundable: 300, refundableCash: 300 });
  const kept = await order(f, "FAKE-D");
  await s.take(kept);
  assert.deepEqual(await close(kept, { outcome: "FORFEITED" }), { status: "FORFEITED", forfeited: 300 });
  assert.equal(await drawer(f, s.shift), 600, "money returned another way or kept stays in the drawer");
}));

test("cash the back office already refunded does not leave the drawer again", async () => withCostingFixture(async (f) => {
  const s = await setup(f);
  const orderId = await order(f, "FAKE-D");
  await s.take(orderId); await s.add(orderId);
  // Refused since 2026-12-25; a shop may still hold rows that an older build refunded this way.
  await query(`UPDATE bms_payments SET status = 'REFUNDED', refunded_amount = amount, refunded_at = now()
    WHERE tenant_id = $1 AND order_id = $2 AND amount = 300`, [f.tenant, orderId]);
  const closed: any = await closeDeposit({ tenantId: f.tenant, orderId, outcome: "CANCELLED", reason: "FAKE", actorUserId: f.actor,
    locationId: f.location, register: { deviceId: s.device, shiftId: s.shift } });
  assert.deepEqual([closed.status, closed.cashOutRecorded, closed.refundableCash], ["CANCELLED", 100, 0]);
}));

const depositPayments = async (f: Fixture, orderId: string) => (await query<any>(`SELECT id, method, status, amount::float AS amount,
    refunded_amount::float AS refunded FROM bms_payments WHERE tenant_id = $1 AND order_id = $2 ORDER BY created_at, id`, [f.tenant, orderId])).rows;

test("the back office cannot refund a deposit that is still open, and the bill can still be collected", async () => withCostingFixture(async (f) => {
  const s = await setup(f);
  const orderId = await order(f, "FAKE-D");
  await s.take(orderId); await s.add(orderId, { method: "QR" });
  for (const row of await depositPayments(f, orderId))
    await assert.rejects(refundPayment(f.tenant, row.id, f.actor), /มัดจำ.*POS/, row.method);
  assert.deepEqual((await depositPayments(f, orderId)).map((row) => [row.status, row.refunded]), [["CONFIRMED", 0], ["CONFIRMED", 0]]);
  const sold: any = await s.settle(orderId, s.shift, 600);
  assert.equal(sold.status, "SOLD", JSON.stringify(sold));
}));

test("a refund pressed while the deposit is being collected waits for it and never deadlocks", async () => withCostingFixture(async (f) => {
  const s = await setup(f);
  const orderId = await order(f, "FAKE-D");
  await s.take(orderId);
  const [payment] = await depositPayments(f, orderId);
  // Hold the order so the settlement stops with the deposit locked, then let the refund queue behind it.
  const gate = await getClient();
  try {
    await beginTenantTx(gate, f.tenant);
    await gate.query(`SELECT 1 FROM bms_orders WHERE id = $1 FOR UPDATE`, [orderId]);
    const settled = s.settle(orderId, s.shift, 700); settled.catch(() => undefined);
    await waiting(1);
    const refunded = refundPayment(f.tenant, payment.id, f.actor).then(() => "", (error: any) => `${error.code ?? ""} ${error.message}`);
    await waiting(2);
    await gate.query("COMMIT");
    const sold: any = await settled;
    assert.equal(sold.status, "SOLD", JSON.stringify(sold));
    assert.doesNotMatch(await refunded, /40P01|deadlock/);
  } finally { gate.release(); }
}));

test("deposit cash paid back from the drawer cannot be refunded again, a transfer still can, and reports agree", async () => withCostingFixture(async (f) => {
  const s = await setup(f);
  const orderId = await order(f, "FAKE-D");
  await s.take(orderId); await s.add(orderId, { method: "QR" });
  const close = () => closeDeposit({ tenantId: f.tenant, orderId, outcome: "CANCELLED", reason: "FAKE", actorUserId: f.actor,
    locationId: f.location, register: { deviceId: s.device, shiftId: s.shift } });
  const answer = await close();
  const [cash, transfer] = await depositPayments(f, orderId);
  assert.deepEqual([cash.method, cash.status, cash.refunded], ["CASH", "CONFIRMED", 300]);
  assert.deepEqual([transfer.method, transfer.refunded], ["QR", 0]);
  assert.equal(await refundPayment(f.tenant, cash.id, f.actor), false, "this cash already left the drawer");
  assert.equal(await refundPayment(f.tenant, transfer.id, f.actor), true, "nobody has returned the transfer yet");
  assert.equal(await refundPayment(f.tenant, transfer.id, f.actor), false);
  assert.deepEqual(await close(), answer, "a repeat answers the same");
  assert.equal(await drawer(f, s.shift), 0);
  const shown = (await listPayments(f.tenant, { orderId })).find((row: any) => row.id === cash.id) as any;
  assert.equal(Number(shown.completed_refund_amount), 300, "the payment page hides its refund button for this row");
  assert.equal((await getManagementReport(f.tenant)).payments.refundedAmount, 400);
}));

test("deposit cash returned outside the drawer is refunded in the back office once", async () => withCostingFixture(async (f) => {
  const s = await setup(f);
  const orderId = await order(f, "FAKE-D");
  await s.take(orderId);
  await closeDeposit({ tenantId: f.tenant, orderId, outcome: "CANCELLED", reason: "FAKE", actorUserId: f.actor, locationId: f.location,
    register: { deviceId: s.device, shiftId: s.shift }, cashRefundFrom: "OTHER" });
  const [cash] = await depositPayments(f, orderId);
  assert.equal(cash.refunded, 0);
  assert.equal(await refundPayment(f.tenant, cash.id, f.actor), true);
  assert.equal(await refundPayment(f.tenant, cash.id, f.actor), false);
}));

test("an open deposit is not reported as a payment conflict, a real conflict still is", async () => withCostingFixture(async (f) => {
  const s = await setup(f);
  const flagged = async () => {
    await refreshActions(f.tenant);
    return (await query<any>(`SELECT (evidence->>'count')::int AS n FROM bms_actions WHERE tenant_id = $1 AND action_key LIKE '%:payment:order-conflict'
      AND status IN ('NEW','ACCEPTED')`, [f.tenant])).rows.map((row) => row.n);
  };
  try {
    await s.take(await order(f, "FAKE-D"));
    assert.deepEqual(await flagged(), []);
    const broken = await order(f, "FAKE-D");
    await query(`INSERT INTO bms_payments (tenant_id, order_id, method, amount, status, confirmed_at) VALUES ($1, $2, 'QR', 1000, 'CONFIRMED', now())`, [f.tenant, broken]);
    assert.deepEqual(await flagged(), [1]);
  } finally {
    for (const table of ["bms_action_events", "bms_action_source_items", "bms_actions"]) await query(`DELETE FROM ${table} WHERE tenant_id = $1`, [f.tenant]);
  }
}));

test("a deposit is not returned from a drawer that is short or a shift that closed", async () => withCostingFixture(async (f) => {
  const s = await setup(f);
  const orderId = await order(f, "FAKE-D");
  await s.take(orderId);
  const today = await s.nextShift();
  const close = (shiftId: string) => closeDeposit({ tenantId: f.tenant, orderId, outcome: "CANCELLED", reason: "FAKE",
    actorUserId: f.actor, locationId: f.location, register: { deviceId: s.device, shiftId } } as any);
  for (const shift of [today, s.shift]) assert.equal((await close(shift)).status, "INVALID");
  assert.equal((await getDepositByOrder(f.tenant, orderId))?.status, "OPEN");
  assert.equal(await reserved(f, "FAKE-D"), 1, "nothing was released either");
  const other = await order(f, "FAKE-D");
  assert.equal((await s.take(other, { shiftId: today })).status, "TAKEN");
  assert.equal((await close(today)).status, "CANCELLED");
  assert.equal(await drawer(f, today), 0, "the cash leaves the drawer that paid it back");
}));

test("a full slip is refused while the register holds a deposit, and older ones are never confirmed", async () => withCostingFixture(async (f) => {
  const s = await setup(f);
  const orderId = await order(f, "FAKE-D");
  const slip = { tenantId: f.tenant, orderId, method: "BANK_TRANSFER" as const, actor: "FAKE" };
  assert.equal((await s.take(orderId)).status, "TAKEN");
  assert.equal((await submitPayment(slip)).status, "DEPOSIT_OPEN");
  assert.equal((await submitPaymentOnce({ ...slip, actor: "customer:checkout" })).status, "DEPOSIT_OPEN", "the customer is told, not answered with the deposit");
  assert.equal(await payments(orderId), 1);
  const old = (await one(`INSERT INTO bms_payments (tenant_id, order_id, method, amount) VALUES ($1, $2, 'BANK_TRANSFER', 1000) RETURNING id`, [f.tenant, orderId])).id;
  assert.equal((await confirmPayment(f.tenant, old, f.actor)).status, "DEPOSIT_OPEN");
  assert.equal((await one(`SELECT status FROM bms_orders WHERE id = $1`, [orderId])).status, "PENDING");
  assert.equal((await one(`SELECT status FROM bms_payments WHERE id = $1`, [old])).status, "PENDING");
}));

async function member(f: Fixture, points: number) {
  await query(`INSERT INTO bms_loyalty_settings (tenant_id, enabled) VALUES ($1, TRUE) ON CONFLICT (tenant_id) DO UPDATE SET enabled = TRUE`, [f.tenant]);
  await query(`UPDATE bms_loyalty_settings SET redeem_min_points = 1, redeem_points_per_unit = 1 WHERE tenant_id = $1`, [f.tenant]);
  const id = (await one(`INSERT INTO bms_customers (tenant_id, name, member_no, member_since, points_balance)
    VALUES ($1, 'FAKE member', $2, now(), $3) RETURNING id`, [f.tenant, `FAKE-${randomUUID().slice(0, 8)}`, points])).id as string;
  await query(`INSERT INTO bms_loyalty_ledger (tenant_id, customer_id, kind, points) VALUES ($1, $2, 'ADJUST', $3)`, [f.tenant, id, points]);
  return id;
}
const balance = async (id: string) => Number((await one(`SELECT points_balance FROM bms_customers WHERE id = $1`, [id])).points_balance);
const forgetPoints = (f: Fixture) => query(`DELETE FROM bms_loyalty_ledger WHERE tenant_id = $1`, [f.tenant]);

test("an unpaid order that expires gives its points back exactly once", async () => withCostingFixture(async (f) => {
  await setup(f);
  const buyer = await member(f, 500);
  const orderId = await order(f, "FAKE-D", { customerId: buyer, pointsToRedeem: 50 });
  assert.equal(await balance(buyer), 450);
  await query(`UPDATE bms_orders SET created_at = now() - interval '2 hours' WHERE tenant_id = $1`, [f.tenant]);
  const both = await Promise.all([releaseExpiredOrders(30, f.tenant), releaseExpiredOrders(30, f.tenant)]);
  assert.deepEqual(both.flatMap((run) => run.orderIds), [orderId]);
  assert.deepEqual(both.flatMap((run) => run.failed), []);
  assert.equal(await balance(buyer), 500);
  await releaseExpiredOrders(30, f.tenant);
  assert.equal(await balance(buyer), 500);
  assert.equal(await reserved(f, "FAKE-D"), 0);
  await forgetPoints(f);
}));

test("the expiry job and a sale to the same member never deadlock", async () => withCostingFixture(async (f) => {
  const s = await setup(f);
  const buyer = await member(f, 500);
  const expired = await order(f, "FAKE-D", { customerId: buyer, pointsToRedeem: 50 });
  await query(`UPDATE bms_orders SET created_at = now() - interval '2 hours' WHERE id = $1`, [expired]);
  const bought = await order(f, "FAKE-D", { customerId: buyer });
  assert.equal((await s.take(bought)).status, "TAKEN");
  // Hold the shared stock row so both transactions queue behind it in a known order.
  const gate = await getClient();
  try {
    await beginTenantTx(gate, f.tenant);
    await gate.query(`SELECT 1 FROM bms_inventory WHERE tenant_id = $1 AND location_id = $2 AND product_sku = 'FAKE-D' FOR UPDATE`, [f.tenant, f.location]);
    const expiry = releaseExpiredOrders(30, f.tenant);
    await waiting(1);
    const sale = s.settle(bought, s.shift, 700);
    await waiting(2);
    await gate.query("COMMIT");
    const [released, sold] = await Promise.all([expiry, sale]);
    assert.deepEqual(released.failed, []);
    assert.equal((sold as any).status, "SOLD", JSON.stringify(sold));
  } finally { gate.release(); }
  await forgetPoints(f);
}));
