// Money, stock and customer messages around one order, on a real schema: returns and their credit
// notes, deposits across shifts, store credit, unpaid-order expiry, shipping fee and shipment status.
// Run: cd apps/web && npm run test:db:suite -- order-money-recheck
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { getClient, query } from "../apps/web/lib/db.ts";
import { addToDeposit, getDepositByOrder, takeDeposit } from "../apps/web/lib/bms/deposits.ts";
import { cancelOrder, createOrder, recalculateOrderShipping, releaseExpiredOrders, reorderFromOrder } from "../apps/web/lib/bms/orders.ts";
import { submitPayment } from "../apps/web/lib/bms/payments.ts";
import {
  blindReturnPosSale, cancelRestaurantOrderLines, closePosShift, drawerExpectedInTx, getPosShiftReport, openPosShift, partiallyReturnPosSale,
  recordPosSale, returnPosSale, settleDepositSale, upsertPosDevice, voidPosSale,
} from "../apps/web/lib/bms/pos.ts";
import { acceptIncomingRestaurantOrder } from "../apps/web/lib/bms/restaurantOrdering.ts";
import { cancelShipment, setShipmentStatus } from "../apps/web/lib/bms/shipping.ts";
import { findStoreCredit, issueStoreCredit } from "../apps/web/lib/bms/storeCredit.ts";
import { beginTenantTx } from "../apps/web/lib/bms/tenant.ts";
import { withAuditFailure, withCostingFixture } from "./testing/restaurantCostingFixture.mts";

type Fixture = Parameters<Parameters<typeof withCostingFixture>[0]>[0];
const one = async <T = any>(sql: string, params: unknown[]) => (await query<any>(sql, params)).rows[0] as T;
const emails = async (order: string) => (await query<{ status_key: string }>(
  `SELECT status_key FROM bms_order_status_emails WHERE order_id = $1 ORDER BY created_at`, [order])).rows.map((row) => row.status_key);
const customer = async (f: Fixture) => (await one(`INSERT INTO bms_customers (tenant_id, name, email)
  VALUES ($1, 'FAKE buyer', $2) RETURNING id`, [f.tenant, `${randomUUID()}@example.test`])).id as string;
const online = (f: Fixture, sku: string) => query(`INSERT INTO bms_product_sales_surfaces (tenant_id, product_sku, surface)
  VALUES ($1, $2, 'ONLINE_ORDER') ON CONFLICT DO NOTHING`, [f.tenant, sku]);
async function webOrder(f: Fixture, sku: string, extra: Record<string, unknown> = {}) {
  const result: any = await createOrder({ tenantId: f.tenant, channel: "web", locationId: f.location,
    items: [{ sku, size: "BASE", qty: 1 }], ...extra } as any);
  assert.equal(result.status, "CREATED", JSON.stringify(result));
  return result.orderId as string;
}

async function sell(f: Fixture, lines: { sku: string; packQty: number }[], paid: number, extra: Record<string, unknown> = {}) {
  const reg = await f.register();
  const result: any = await recordPosSale({ tenantId: f.tenant, deviceId: reg.device, shiftId: reg.shift, cashierUserId: f.actor,
    idempotencyKey: randomUUID(), lines: lines.map((line) => ({ size: "BASE", ...line })),
    payments: [{ method: "CASH", amount: paid, cashTendered: paid }], ...extra } as any);
  assert.equal(result.status, "SOLD", JSON.stringify(result));
  return { orderId: result.orderId as string, ...reg };
}
const giveBack = (f: Fixture, sold: { orderId: string; device: string; shift: string }) => ({ tenantId: f.tenant, deviceId: sold.device,
  shiftId: sold.shift, orderId: sold.orderId, actorUserId: f.actor, approvedByUserId: f.approver, note: "[CUSTOMER_CHANGE] FAKE", idempotencyKey: randomUUID() });
const items = async (orderId: string) => (await query<{ id: string; product_sku: string }>(
  `SELECT id, product_sku FROM bms_order_items WHERE order_id = $1 ORDER BY id`, [orderId])).rows;

/** After everything came back, the credit notes together must equal the original document, bucket by bucket. */
async function assertFullyCredited(orderId: string, notes: number) {
  const { rows } = await query<any>(`SELECT doc_type, count(*)::int AS n, sum(grand_total) AS total, sum(taxable_amount) AS taxable,
      sum(exempt_amount) AS exempt, sum(vat_amount) AS vat, sum(rounding_amount) AS rounding, min(taxable_amount + exempt_amount) AS least
    FROM bms_tax_documents WHERE order_id = $1 AND cancelled_at IS NULL GROUP BY doc_type`, [orderId]);
  const pick = (type: string) => rows.find((row) => row.doc_type === type) ?? {};
  const sums = (row: any) => [row.total, row.taxable, row.exempt, row.vat, row.rounding].map(Number);
  assert.equal(pick("CREDIT_NOTE").n, notes, JSON.stringify(rows));
  assert.deepEqual(sums(pick("CREDIT_NOTE")), sums(pick("ABBREVIATED")));
  assert.ok(Number(pick("CREDIT_NOTE").least) >= 0);
}

for (const [label, rounding, sold, paid] of [
  ["one at a time", "NONE", [["FAKE-V", 35.7, "V", 5]], 178.5],
  ["cash rounded up", "1.00", [["FAKE-V", 106.8, "V", 1]], 107],
  ["cash rounded down", "1.00", [["FAKE-V", 107.2, "V", 1]], 107],
  ["taxed and exempt goods with a bill discount", "NONE", [["FAKE-V", 33.33, "V", 3], ["FAKE-N", 11.11, "N", 3]], 123.32],
  ["rounded bill returned piece by piece", "1.00", [["FAKE-V", 33.4, "V", 2], ["FAKE-N", 11.3, "N", 2]], 89],
] as [string, string, [string, number, string, number][], number][]) {
  test(`every return gets its credit note: ${label}`, async () => withCostingFixture(async (f) => {
    await query(`UPDATE bms_store_profile SET cash_rounding = $2 WHERE tenant_id = $1`, [f.tenant, rounding]);
    for (const [sku, price, vat] of sold) {
      await f.product(sku, 1, price);
      await query(`UPDATE bms_products SET vat_category = $3 WHERE tenant_id = $1 AND sku = $2`, [f.tenant, sku, vat]);
    }
    const discounted = label.includes("discount");
    const bill = await sell(f, sold.map(([sku, , , packQty]) => ({ sku, packQty })), paid, discounted
      ? { manualDiscount: 10, discountApprovedBy: f.approver, discountReason: "FAKE" } : {});
    let notes = 0;
    const lines = await items(bill.orderId);
    for (const [index, line] of lines.entries()) for (let n = 0; n < sold[index][3]; n += 1) {
      const result: any = await partiallyReturnPosSale({ ...giveBack(f, bill), lines: [{ orderItemId: line.id, packQty: 1 }] });
      assert.ok(["PARTIAL_RETURNED", "RETURNED"].includes(result.status), JSON.stringify(result));
      assert.ok(result.creditNoteNo, `return ${notes + 1} has no credit note`);
      notes += 1;
    }
    await assertFullyCredited(bill.orderId, notes);
  }));
}

test("a deposit accepts only money the shop can hold, and a real pickup date", async () => withCostingFixture(async (f) => {
  await f.product("FAKE-D", 1, 1000);
  const reg = await f.register();
  const orderId = await webOrder(f, "FAKE-D", { channel: "pos" });
  const base = { tenantId: f.tenant, orderId, amount: 100, deviceId: reg.device, shiftId: reg.shift, createdBy: f.actor };
  for (const method of ["CREDIT", "STORE_CREDIT", "BARTER", ""]) {
    assert.equal((await takeDeposit({ ...base, method, idempotencyKey: randomUUID() })).status, "INVALID", method);
  }
  assert.equal((await takeDeposit({ ...base, method: "CASH", dueAt: "someday", idempotencyKey: randomUUID() })).status, "INVALID");
  assert.equal((await takeDeposit({ ...base, method: "CASH", idempotencyKey: randomUUID() })).status, "TAKEN");
  assert.equal((await addToDeposit({ tenantId: f.tenant, orderId, amount: 100, method: "CREDIT", actorUserId: f.actor,
    shiftId: reg.shift, idempotencyKey: randomUUID() })).status, "INVALID");
}));

test("an order that holds a deposit is closed at the register, not cancelled from the back office", async () => withCostingFixture(async (f) => {
  await f.product("FAKE-D", 1, 1000);
  const reg = await f.register();
  const orderId = await webOrder(f, "FAKE-D", { channel: "pos" });
  assert.equal((await takeDeposit({ tenantId: f.tenant, orderId, amount: 100, method: "CASH", deviceId: reg.device, shiftId: reg.shift,
    createdBy: f.actor, idempotencyKey: randomUUID() })).status, "TAKEN");
  await assert.rejects(cancelOrder(f.tenant, orderId, f.actor), /มัดจำ/);
  assert.equal((await one(`SELECT status FROM bms_orders WHERE id = $1`, [orderId])).status, "PENDING");

  // Older data can still hold an open deposit on a cancelled order: it takes no more money.
  await query(`UPDATE bms_orders SET status = 'CANCELLED' WHERE id = $1`, [orderId]);
  assert.equal((await addToDeposit({ tenantId: f.tenant, orderId, amount: 50, method: "CASH", actorUserId: f.actor, shiftId: reg.shift,
    idempotencyKey: randomUUID() })).status, "INVALID");
  assert.equal((await getDepositByOrder(f.tenant, orderId))?.depositPaid, 100);
}));

test("deposit cash belongs to the shift that received it", async () => withCostingFixture(async (f) => {
  await f.product("FAKE-D", 1, 1000);
  const reg = await f.register();
  const expected = async (shift: string) => {
    const client = await getClient();
    try { await beginTenantTx(client, f.tenant); return await drawerExpectedInTx(client, f.tenant, shift, 0); }
    finally { await client.query("ROLLBACK"); client.release(); }
  };
  const orderId = await webOrder(f, "FAKE-D", { channel: "pos" });
  const pay = { tenantId: f.tenant, orderId, method: "CASH" };
  assert.equal((await takeDeposit({ ...pay, amount: 300, deviceId: reg.device, shiftId: reg.shift, createdBy: f.actor,
    idempotencyKey: randomUUID() })).status, "TAKEN");
  assert.equal(await expected(reg.shift), 300, "the drawer holds the deposit from the moment it is taken");
  const closed: any = await closePosShift({ tenantId: f.tenant, shiftId: reg.shift, countedCash: 10300, closedBy: f.actor } as any);
  assert.equal(closed.status, "CLOSED", JSON.stringify(closed));

  const next: any = await openPosShift({ tenantId: f.tenant, deviceId: reg.device, openedBy: f.actor, openingFloat: 0 });
  assert.equal(next.status, "OPENED");
  assert.equal((await addToDeposit({ ...pay, amount: 200, actorUserId: f.actor, shiftId: next.shift.id, idempotencyKey: randomUUID() })).status, "TAKEN");
  assert.equal(await expected(next.shift.id), 200);
  const settled: any = await settleDepositSale({ tenantId: f.tenant, deviceId: reg.device, shiftId: next.shift.id, cashierUserId: f.actor,
    orderId, payments: [{ method: "CASH", amount: 500, cashTendered: 500 }], serialLines: [] } as any);
  assert.equal(settled.status, "SOLD", JSON.stringify(settled));
  assert.equal(await expected(reg.shift), 300, "collecting the balance never rewrites a closed shift");
  assert.equal(await expected(next.shift.id), 700, "only the money taken in this shift is in this drawer");
  const cash = async (shift: string) => ((await getPosShiftReport(f.tenant, shift)) as any).byMethod.find((row: any) => row.method === "CASH")?.amount;
  assert.deepEqual([await cash(reg.shift), await cash(next.shift.id)].map(Number), [300, 700]);

  // A void erases the bill from its shift. Cash another shift handed over cannot be erased.
  const refused: any = await voidPosSale({ tenantId: f.tenant, deviceId: reg.device, shiftId: next.shift.id, orderId, actorUserId: f.actor,
    approvedByUserId: f.approver, reason: "FAKE", idempotencyKey: randomUUID() });
  assert.equal(refused.status, "NOT_VOIDABLE", JSON.stringify(refused));
}));

test("a mixed payment returns to the card only what the return took from the card", async () => withCostingFixture(async (f) => {
  await f.product("FAKE-C", 1, 100);
  const issued: any = await issueStoreCredit({ tenantId: f.tenant, amount: 100, issuedBy: f.actor, note: "FAKE", idempotencyKey: randomUUID() });
  const code = issued.credit.code;
  const bill = await sell(f, [{ sku: "FAKE-C", packQty: 2 }], 0, { payments: [
    { method: "STORE_CREDIT", amount: 100, ref: code }, { method: "CASH", amount: 100, cashTendered: 100 }] });
  const [line] = await items(bill.orderId);
  const back = (method: string) => partiallyReturnPosSale({ ...giveBack(f, bill), preferredRefundMethod: method as any,
    lines: [{ orderItemId: line.id, packQty: 1 }] });
  assert.equal(((await back("CASH")) as any).status, "PARTIAL_RETURNED");
  assert.equal((await findStoreCredit(f.tenant, code))!.balance, 0, "the customer got cash, not credit as well");
  await back("STORE_CREDIT");
  assert.equal((await findStoreCredit(f.tenant, code))!.balance, 100);
  await query(`DELETE FROM bms_store_credit_ledger WHERE tenant_id = $1`, [f.tenant]);
  await query(`DELETE FROM bms_store_credits WHERE tenant_id = $1`, [f.tenant]);
}));

test("a shift opens only with a real amount in the drawer", async () => withCostingFixture(async (f) => {
  const reg = await f.register();
  await closePosShift({ tenantId: f.tenant, shiftId: reg.shift, countedCash: 10000, closedBy: f.actor } as any);
  for (const openingFloat of [Number("1,000"), -5, Infinity]) {
    const result: any = await openPosShift({ tenantId: f.tenant, deviceId: reg.device, openedBy: f.actor, openingFloat });
    assert.equal(result.status, "INVALID_FLOAT", String(openingFloat));
  }
}));

test("opening a shift twice at once answers already open instead of an error", async () => withCostingFixture(async (f) => {
  for (let round = 0; round < 3; round += 1) {
    const device = (await upsertPosDevice(f.tenant, { locationId: f.location, code: `FAKE-TWICE-${round}`, active: true })).id;
    const open = () => openPosShift({ tenantId: f.tenant, deviceId: device, openedBy: f.actor, openingFloat: 500 });
    const both: any[] = await Promise.all([open(), open(), open()]);
    assert.deepEqual(both.map((result) => result.status).sort(), ["ALREADY_OPEN", "ALREADY_OPEN", "OPENED"]);
    assert.equal(new Set(both.map((result) => result.shift.id)).size, 1);
    assert.equal(Number((await one(`SELECT count(*) AS n FROM bms_audit_log WHERE tenant_id = $1 AND action = 'pos.shift.open' AND target = $2`,
      [f.tenant, both[0].shift.id])).n), 1);
  }
}));

test("a sale the database refuses never shows the database's words", async () => withCostingFixture(async (f) => {
  await f.product("FAKE-E", 1, 107);
  const reg = await f.register();
  const result: any = await recordPosSale({ tenantId: f.tenant, deviceId: reg.device, shiftId: reg.shift, cashierUserId: f.actor,
    idempotencyKey: randomUUID(), lines: [{ sku: "FAKE-E", size: "BASE", packQty: 1 }],
    payments: [{ method: "QR", amount: 107, ref: "FAKE\u0000ref" }] } as any);
  assert.equal(result.status, "PAYMENT_FAILED", JSON.stringify(result));
  assert.doesNotMatch(result.reason, /invalid byte|encoding|syntax/i);
}));

test("a return without a receipt refuses goods whose stock is counted another way", async () => withCostingFixture(async (f) => {
  const reg = await f.register();
  for (const [sku, change] of [
    ["FAKE-SET", `UPDATE bms_products SET is_bundle = TRUE WHERE tenant_id = $1 AND sku = $2`],
    ["FAKE-SERIAL", `UPDATE bms_products SET serial_tracked = TRUE WHERE tenant_id = $1 AND sku = $2`],
    ["FAKE-MENU", `INSERT INTO bms_product_stock_policies (tenant_id, product_sku, stock_policy) VALUES ($1, $2, 'RECIPE')
      ON CONFLICT (tenant_id, product_sku) DO UPDATE SET stock_policy = 'RECIPE'`],
  ]) {
    await f.product(sku, 1, 100);
    await query(change, [f.tenant, sku]);
    const result = await blindReturnPosSale({ tenantId: f.tenant, deviceId: reg.device, shiftId: reg.shift, actorUserId: f.actor,
      approvedByUserId: f.approver, reason: "FAKE", lines: [{ sku, size: "BASE", qty: 1, unitRefund: 1 }], idempotencyKey: randomUUID() });
    assert.equal(result.status, "INVALID", sku);
    assert.equal(Number((await one(`SELECT current_stock FROM bms_inventory WHERE tenant_id = $1 AND location_id = $2 AND product_sku = $3`,
      [f.tenant, f.location, sku])).current_stock), 1000);
  }
}));

test("the expiry job leaves an order whose slip waits for review, and tells the customer about the rest", async () => withCostingFixture(async (f) => {
  await f.product("FAKE-X", 1, 107); await online(f, "FAKE-X");
  const waiting = await webOrder(f, "FAKE-X", { customerId: await customer(f) });
  const rejected = await webOrder(f, "FAKE-X", { customerId: await customer(f) });
  // Store credit leaves the card only with a confirmed payment, and such an order never expires by itself.
  const credited = await webOrder(f, "FAKE-X", { customerId: await customer(f) });
  await query(`INSERT INTO bms_payments (tenant_id, order_id, method, amount, status) VALUES ($1, $2, 'STORE_CREDIT', 50, 'CONFIRMED')`, [f.tenant, credited]);
  for (const orderId of [waiting, rejected]) {
    assert.equal((await submitPayment({ tenantId: f.tenant, orderId, method: "BANK_TRANSFER", actor: "FAKE" } as any)).status, "SUBMITTED");
  }
  await query(`UPDATE bms_payments SET status = 'REJECTED' WHERE order_id = $1`, [rejected]);
  await query(`UPDATE bms_orders SET created_at = now() - interval '2 hours' WHERE tenant_id = $1`, [f.tenant]);
  assert.deepEqual(await releaseExpiredOrders(30, f.tenant), { released: 1, orderIds: [rejected], failed: [] });
  for (const id of [waiting, credited]) assert.equal((await one(`SELECT status FROM bms_orders WHERE id = $1`, [id])).status, "PENDING");
  assert.deepEqual([await emails(waiting), await emails(rejected)], [[], ["cancelled"]]);
}));

test("a new delivery address never adds a fee to a pickup order or changes an agreed quote", async () => withCostingFixture(async (f) => {
  await f.product("FAKE-S", 1, 107); await online(f, "FAKE-S");
  await query(`UPDATE bms_store_profile SET shipping_flat_rate = 50 WHERE tenant_id = $1`, [f.tenant]);
  const buyer = await customer(f);
  const [pickup, quoted, normal] = [await webOrder(f, "FAKE-S", { customerId: buyer }), await webOrder(f, "FAKE-S", { customerId: buyer }),
    await webOrder(f, "FAKE-S", { customerId: buyer })];
  await query(`UPDATE bms_orders SET shipping_fee = 0, shipping_fee_source = 'none' WHERE tenant_id = $1`, [f.tenant]);
  await query(`UPDATE bms_orders SET retail_fulfillment_type = 'PICKUP', shipping_fee_source = 'pickup-marker' WHERE id = $1`, [pickup]);
  await query(`UPDATE bms_orders SET shipping_fee = 777, shipping_fee_source = 'quote' WHERE id = $1`, [quoted]);
  await query(`UPDATE bms_orders SET shipping_fee = 1, shipping_fee_source = 'stale-marker' WHERE id = $1`, [normal]);
  await recalculateOrderShipping(f.tenant, buyer);
  const fee = (id: string) => one(`SELECT shipping_fee::float AS fee, shipping_fee_source AS source FROM bms_orders WHERE id = $1`, [id]);
  assert.deepEqual(await fee(pickup), { fee: 0, source: "pickup-marker" });
  assert.deepEqual(await fee(quoted), { fee: 777, source: "quote" });
  assert.notEqual((await fee(normal)).source, "stale-marker", "an ordinary delivery is still priced again");
}));

test("a finished shipment never reopens, and every change is audited with it", async () => withCostingFixture(async (f) => {
  await f.product("FAKE-P", 1, 107); await online(f, "FAKE-P");
  const orderId = await webOrder(f, "FAKE-P", { customerId: await customer(f) });
  await query(`UPDATE bms_orders SET status = 'SHIPPED' WHERE id = $1`, [orderId]);
  const shipment = async (status: string) => (await one(`INSERT INTO bms_shipments (tenant_id, order_id, carrier, status)
    VALUES ($1, $2, 'OTHER', $3) RETURNING id`, [f.tenant, orderId, status])).id as string;
  const status = async (id: string) => (await one(`SELECT status FROM bms_shipments WHERE id = $1`, [id])).status;
  const cancelled = await shipment("CANCELLED");
  assert.equal(await setShipmentStatus(f.tenant, cancelled, "DELIVERED", f.actor), false);
  assert.equal(await status(cancelled), "CANCELLED");
  assert.equal((await one(`SELECT status FROM bms_orders WHERE id = $1`, [orderId])).status, "SHIPPED", "a cancelled parcel completes nothing");
  await query(`DELETE FROM bms_shipments WHERE id = $1`, [cancelled]);

  const parcel = await shipment("SHIPPED");
  await withAuditFailure(f.tenant, "shipping.set_status", async () => {
    await assert.rejects(setShipmentStatus(f.tenant, parcel, "DELIVERED", f.actor), /TEST_COST_AUDIT_FAILURE/);
  });
  assert.equal(await status(parcel), "SHIPPED", "no audit, no change");
  assert.equal(await setShipmentStatus(f.tenant, parcel, "DELIVERED", f.actor), true);
  const audit = (await query(`SELECT actor, meta FROM bms_audit_log WHERE tenant_id = $1 AND action = 'shipping.set_status' AND target = $2`,
    [f.tenant, parcel])).rows;
  assert.deepEqual(audit, [{ actor: f.actor, meta: { from: "SHIPPED", status: "DELIVERED", orderCompleted: true } }]);
  assert.equal(await cancelShipment(f.tenant, parcel, f.actor), false, "a delivered parcel is returned, not cancelled");
  assert.equal(await setShipmentStatus(f.tenant, parcel, "RETURNED", f.actor), true);
  assert.equal(await setShipmentStatus(f.tenant, parcel, "IN_TRANSIT", f.actor), false);
  await query(`DELETE FROM bms_shipments WHERE tenant_id = $1`, [f.tenant]);
}));

test("ordering again repeats the pack that was bought", async () => withCostingFixture(async (f) => {
  await f.product("FAKE-R", 1, 10); await online(f, "FAKE-R");
  await query(`INSERT INTO bms_product_packs (tenant_id, product_sku, pack_code, unit_name, base_qty, price)
    VALUES ($1, 'FAKE-R', 'BOX', 'FAKE box', 12, 100)`, [f.tenant]);
  const first = await webOrder(f, "FAKE-R", { items: [{ sku: "FAKE-R", size: "BASE", qty: 24, packCode: "BOX", packQty: 2 }] });
  const again: any = await reorderFromOrder(f.tenant, first, f.actor);
  assert.equal(again.status, "CREATED", JSON.stringify(again));
  const lines = (id: string) => query(`SELECT qty, pack_code, pack_qty, line_amount FROM bms_order_items WHERE order_id = $1`, [id]).then((r) => r.rows);
  assert.deepEqual(await lines(again.orderId), await lines(first));
}));

test("customers hear about an online restaurant order that is accepted or fully cancelled", async () => withCostingFixture(async (f) => {
  await query(`UPDATE bms_store_profile SET business_archetype = 'restaurant' WHERE tenant_id = $1`, [f.tenant]);
  await f.product("FAKE-FOOD", 1, 107); await online(f, "FAKE-FOOD");
  const make = async () => {
    const id = (await one(`INSERT INTO bms_orders (tenant_id, location_id, customer_id, channel, status, total_amount, fulfillment_type)
      VALUES ($1, $2, $3, 'web', 'PAID', 107, 'DELIVERY') RETURNING id`, [f.tenant, f.location, await customer(f)])).id as string;
    await query(`INSERT INTO bms_order_items (tenant_id, order_id, location_id, product_sku, size, qty, pack_qty, unit_price, line_amount, receipt_unit_price, vat_category)
      VALUES ($1, $2, $3, 'FAKE-FOOD', 'BASE', 1, 1, 107, 107, 107, 'V')`, [f.tenant, id, f.location]);
    await query(`INSERT INTO bms_payments (tenant_id, order_id, method, amount, status) VALUES ($1, $2, 'QR', 107, 'CONFIRMED')`, [f.tenant, id]);
    await query(`UPDATE bms_inventory SET reserved_stock = reserved_stock + 1 WHERE tenant_id = $1 AND location_id = $2`, [f.tenant, f.location]);
    return id;
  };
  const accepted = await make();
  assert.equal((await acceptIncomingRestaurantOrder({ tenantId: f.tenant, locationId: f.location, orderId: accepted, actorUserId: f.actor } as any)).status, "ACCEPTED");
  assert.deepEqual(await emails(accepted), ["packing"]);

  const dropped = await make();
  const result: any = await cancelRestaurantOrderLines({ tenantId: f.tenant, locationId: f.location, orderId: dropped, actorUserId: f.actor,
    lines: (await items(dropped)).map((line) => ({ orderItemId: line.id, packQty: 1, cause: "MERCHANT_OUT_OF_STOCK" as any })), idempotencyKey: randomUUID() });
  assert.equal(result.status, "PARTIAL_RETURNED", JSON.stringify(result));
  assert.equal((await one(`SELECT status FROM bms_orders WHERE id = $1`, [dropped])).status, "RETURNED");
  assert.deepEqual(await emails(dropped), ["cancelled"]);
}));

test("voiding a bill says how much money the customer is still owed, also on a retry", async () => withCostingFixture(async (f) => {
  await f.product("FAKE-Q", 1, 100);
  const erase = async (payments: unknown[]) => {
    const bill = await sell(f, [{ sku: "FAKE-Q", packQty: 1 }], 0, { payments });
    const request = { tenantId: f.tenant, deviceId: bill.device, shiftId: bill.shift, orderId: bill.orderId, actorUserId: f.actor,
      approvedByUserId: f.approver, reason: "FAKE", idempotencyKey: randomUUID() };
    const first: any = await voidPosSale(request);
    assert.deepEqual(await voidPosSale(request), first, "a retry must not report a different amount");
    return first;
  };
  const qr = await erase([{ method: "QR", amount: 100, ref: "FAKE" }]);
  assert.deepEqual([qr.status, qr.refundAmount, qr.settlementStatus, qr.pendingRefundAmount], ["VOIDED", 100, "PENDING", 100]);
  const cash = await erase([{ method: "CASH", amount: 100, cashTendered: 100 }]);
  assert.deepEqual([cash.status, cash.refundAmount, cash.settlementStatus, cash.pendingRefundAmount], ["VOIDED", 100, "COMPLETED", 0]);
  const mixed = await erase([{ method: "CASH", amount: 40, cashTendered: 40 }, { method: "QR", amount: 60, ref: "FAKE" }]);
  assert.deepEqual([mixed.refundAmount, mixed.settlementStatus, mixed.pendingRefundAmount], [100, "PENDING", 60]);
}));
