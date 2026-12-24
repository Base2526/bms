// Staff limited to some branches may not see or move money and parcels of another branch.
// GraphQL resolvers and AI tools are called for real; REST adapters are checked for the same guard.
// Run: cd apps/web && npm run test:db:suite -- record-branch-scope
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";

import { query } from "../apps/web/lib/db.ts";
import { bmsOrdersResolvers } from "../apps/web/graphql/bmsOrders.ts";
import { bmsPaymentsResolvers } from "../apps/web/graphql/bmsPayments.ts";
import { bmsShippingResolvers } from "../apps/web/graphql/bmsShipping.ts";
import { ALL_TOOLS } from "../apps/web/lib/bms/tools/catalog.ts";
import { withCostingFixture } from "./testing/restaurantCostingFixture.mts";

type Fixture = Parameters<Parameters<typeof withCostingFixture>[0]>[0];
const Q = { ...bmsPaymentsResolvers.Query, ...bmsShippingResolvers.Query } as any;
const M = { ...bmsPaymentsResolvers.Mutation, ...bmsShippingResolvers.Mutation, ...bmsOrdersResolvers.Mutation } as any;
const one = async (sql: string, args: unknown[] = []) => (await query<any>(sql, args)).rows[0];
const tool = (name: string) => ALL_TOOLS.find((item) => item.name === name)!;

async function record(f: Fixture, location: string) {
  const order = (await one(`INSERT INTO bms_orders (tenant_id, location_id, channel, status, total_amount)
    VALUES ($1, $2, 'web', 'SHIPPED', 107) RETURNING id`, [f.tenant, location])).id as string;
  await query(`INSERT INTO bms_order_items (tenant_id, order_id, location_id, product_sku, size, qty, unit_price, receipt_unit_price, line_amount)
    VALUES ($1, $2, $3, 'FAKE-B', 'BASE', 1, 107, 107, 107)`, [f.tenant, order, location]);
  const payment = (await one(`INSERT INTO bms_payments (tenant_id, order_id, method, amount, status)
    VALUES ($1, $2, 'QR', 107, 'PENDING') RETURNING id`, [f.tenant, order])).id as string;
  const shipment = (await one(`INSERT INTO bms_shipments (tenant_id, order_id, carrier, status, tracking_no)
    VALUES ($1, $2, 'OTHER', 'IN_TRANSIT', 'FAKE-1') RETURNING id`, [f.tenant, order])).id as string;
  return { order, payment, shipment };
}

test("payments and parcels of another branch are neither listed nor changed", async () => withCostingFixture(async (f) => {
  await f.product("FAKE-B", 1, 107);
  const mine = await record(f, f.location), theirs = await record(f, f.locations[1]);
  const boss = f.ctx("Administrator") as any;
  const staff = { tenantId: f.tenant, surface: "staff", actor: "FAKE", ctx: boss } as any;
  const ids = (rows: any[]) => rows.map((row) => row.id).sort();
  const everything = async () => [ids(await Q.bmsPayments(null, {}, boss)), ids(await Q.bmsShipments(null, {}, boss))];
  assert.deepEqual(await everything(), [[mine.payment, theirs.payment].sort(), [mine.shipment, theirs.shipment].sort()], "no branch limit");

  await query(`INSERT INTO bms_user_allowed_locations (tenant_id, user_id, location_id) VALUES ($1, $2, $3)`, [f.tenant, f.actor, f.location]);
  assert.deepEqual(await everything(), [[mine.payment], [mine.shipment]]);
  for (const [name, key, own] of [["list_payments", "payments", mine.payment], ["list_shipments", "shipments", mine.shipment]] as const)
    assert.deepEqual(ids(((await tool(name).execute({}, staff)) as any).data[key]), [own], name);

  const before = JSON.stringify(await one(`SELECT array_agg(p.status || s.status || s.tracking_no || o.status ORDER BY o.id) AS all FROM bms_orders o
    JOIN bms_payments p ON p.order_id = o.id JOIN bms_shipments s ON s.order_id = o.id WHERE o.tenant_id = $1`, [f.tenant]));
  const count = () => one(`SELECT (SELECT count(*) FROM bms_payments WHERE tenant_id = $1) || '/' || (SELECT count(*) FROM bms_shipments WHERE tenant_id = $1)
    || '/' || (SELECT count(*) FROM bms_orders WHERE tenant_id = $1) AS n`, [f.tenant]).then((row) => row.n);
  const rows = await count();
  for (const [name, args] of Object.entries({
    bmsSubmitPayment: { orderId: theirs.order, method: "QR" },
    bmsConfirmPayment: { id: theirs.payment, confirmed: true },
    bmsRejectPayment: { id: theirs.payment },
    bmsRefundPayment: { id: theirs.payment },
    bmsVerifyPaymentSlip: { id: theirs.payment },
    bmsCreateShipment: { orderId: theirs.order, carrier: "OTHER" },
    bmsUpdateTracking: { id: theirs.shipment, trackingNo: "FAKE-2" },
    bmsSetShipmentStatus: { id: theirs.shipment, status: "DELIVERED" },
    bmsCancelShipment: { id: theirs.shipment },
    bmsSyncShipmentLive: { id: theirs.shipment },
    bmsBookShipmentLive: { id: theirs.shipment },
  })) await assert.rejects(M[name](null, args, boss), (error: any) => error.extensions?.code === "FORBIDDEN" || assert.fail(`${name}: ${error.message}`), name);
  for (const [name, args] of Object.entries({
    submit_payment: { orderId: theirs.order, method: "QR" },
    verify_payment_slip: { paymentId: theirs.payment },
    create_shipment: { orderId: theirs.order, carrier: "OTHER" },
    update_tracking: { shipmentId: theirs.shipment, trackingNo: "FAKE-2" },
    set_shipment_status: { shipmentId: theirs.shipment, status: "DELIVERED" },
    get_shipment_label: { shipmentId: theirs.shipment },
    reorder: { orderId: theirs.order },
  })) assert.equal(((await tool(name).execute(args, staff)) as any).ok, false, name);
  assert.equal(await Q.bmsPayment(null, { id: theirs.payment }, boss), null);
  assert.equal(await Q.bmsShipment(null, { id: theirs.shipment }, boss), null);
  assert.equal(await Q.bmsShipmentLabel(null, { id: theirs.shipment }, boss), null);
  assert.deepEqual(await Q.bmsShipmentTrackingEvents(null, { shipmentId: theirs.shipment }, boss), []);
  assert.equal(await Q.bmsPayment(null, { id: "not-an-id" }, boss), null);
  assert.equal(JSON.stringify(await one(`SELECT array_agg(p.status || s.status || s.tracking_no || o.status ORDER BY o.id) AS all FROM bms_orders o
    JOIN bms_payments p ON p.order_id = o.id JOIN bms_shipments s ON s.order_id = o.id WHERE o.tenant_id = $1`, [f.tenant])), before);
  assert.equal(await count(), rows);

  assert.equal((await Q.bmsPayment(null, { id: mine.payment }, boss)).id, mine.payment);
  assert.equal(await M.bmsSetShipmentStatus(null, { id: mine.shipment, status: "DELIVERED" }, boss), true);
  assert.equal(await M.bmsRejectPayment(null, { id: mine.payment }, boss), true);
}));

test("a staff order goes to a branch its author may use", async () => withCostingFixture(async (f) => {
  await f.product("FAKE-N", 1, 107);
  await query(`INSERT INTO bms_product_sales_surfaces (tenant_id, product_sku, surface) VALUES ($1, 'FAKE-N', 'ONLINE_ORDER') ON CONFLICT DO NOTHING`, [f.tenant]);
  const other = f.locations[1];
  await query(`INSERT INTO bms_user_allowed_locations (tenant_id, user_id, location_id) VALUES ($1, $2, $3)`, [f.tenant, f.actor, other]);
  const staff = { tenantId: f.tenant, surface: "staff", actor: "FAKE", ctx: f.ctx("Administrator") } as any;
  const items = [{ sku: "FAKE-N", size: "BASE", qty: 1 }];
  const branch = async (id: string) => (await one(`SELECT location_id FROM bms_orders WHERE id = $1`, [id])).location_id;
  const made: any = await tool("create_order").execute({ items }, staff);
  assert.equal(made.data?.status, "CREATED", JSON.stringify(made));
  assert.equal(await branch(made.data.orderId), other);
  assert.equal(((await tool("create_order").execute({ items, locationId: f.location }, staff)) as any).ok, false);
  const again: any = await tool("reorder").execute({ orderId: made.data.orderId }, staff);
  assert.equal(await branch(again.data.orderId), other, "ordering again stays in the branch of the first order");
}));

test("shared records without a branch stay reachable for branch staff", async () => withCostingFixture(async (f) => {
  const { canAccessRecordBranch } = await import("../apps/web/lib/bms/recordBranch.ts");
  await query(`INSERT INTO bms_user_allowed_locations (tenant_id, user_id, location_id) VALUES ($1, $2, $3)`, [f.tenant, f.actor, f.location]);
  assert.equal(await canAccessRecordBranch(f.tenant, f.actor, { paymentId: randomUUID() }), false, "an unknown payment is not a shared one");
  assert.equal(await canAccessRecordBranch(f.tenant, "", { paymentId: randomUUID() }), false, "no user, no access");
}));

test("every REST payment and shipment route checks the branch before the service", () => {
  const read = (path: string) => readFileSync(new URL(`../apps/web/app/api/bms/${path}/route.ts`, import.meta.url), "utf8");
  for (const [path, service] of [["payment/[id]/confirm", "confirmPayment("], ["payment/[id]/reject", "rejectPayment("],
    ["payment/[id]/refund", "refundPayment("], ["payment/[id]/verify", "verifyPaymentSlip("], ["payment", "submitPayment("],
    ["shipment/[id]/status", "setShipmentStatus("], ["shipment/[id]/tracking", "updateTracking("], ["shipment/[id]/label", "getShipmentLabel("],
    ["shipment", "createShipment("]] as const) {
    const source = read(path).split("export const dynamic")[1];
    const guard = source.indexOf("canAccessRecordBranch(auth.tenantId, String(auth.adminId)");
    assert.ok(guard > 0 && guard < source.indexOf(service), path);
  }
  for (const path of ["payment", "shipment"]) assert.match(read(path), /allowedLocationIds: await allowedLocationIdsForUser\(auth\.tenantId, String\(auth\.adminId\)\)/, path);
  assert.match(read("order"), /resolveReportLocationScope\(auth\.tenantId, String\(auth\.adminId\)/);
});
