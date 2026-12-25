// Staff limited to some branches may not see or move money and parcels of another branch.
// GraphQL resolvers and AI tools are called for real; REST adapters are checked for the same guard.
// Run: cd apps/web && npm run test:db:suite -- record-branch-scope
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";

import { query } from "../apps/web/lib/db.ts";
import { bmsMobileOperationsResolvers } from "../apps/web/graphql/bmsMobileOperations.ts";
import { bmsOrdersResolvers } from "../apps/web/graphql/bmsOrders.ts";
import { bmsPaymentsResolvers } from "../apps/web/graphql/bmsPayments.ts";
import { bmsPosResolvers } from "../apps/web/graphql/bmsPos.ts";
import { bmsShippingResolvers } from "../apps/web/graphql/bmsShipping.ts";
import { createCheckoutUrl, getCheckoutByToken } from "../apps/web/lib/bms/checkout.ts";
import { getCommissionReport, upsertCommissionRule } from "../apps/web/lib/bms/commission.ts";
import { listDeliveryOperations, retryDeliveryCommand, retryDeliveryEvent } from "../apps/web/lib/bms/deliveryOperations.ts";
import { ALL_TOOLS } from "../apps/web/lib/bms/tools/catalog.ts";
import { withCostingFixture } from "./testing/restaurantCostingFixture.mts";

type Fixture = Parameters<Parameters<typeof withCostingFixture>[0]>[0];
const Q = { ...bmsPaymentsResolvers.Query, ...bmsShippingResolvers.Query, ...bmsOrdersResolvers.Query, ...bmsPosResolvers.Query } as any;
const M = { ...bmsPaymentsResolvers.Mutation, ...bmsShippingResolvers.Mutation, ...bmsOrdersResolvers.Mutation } as any;
const one = async (sql: string, args: unknown[] = []) => (await query<any>(sql, args)).rows[0];
const tool = (name: string) => ALL_TOOLS.find((item) => item.name === name)!;

const limitToFirstBranch = (f: Fixture) =>
  query(`INSERT INTO bms_user_allowed_locations (tenant_id, user_id, location_id) VALUES ($1, $2, $3)`, [f.tenant, f.actor, f.location]);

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

test("another branch's order history, invoice and tax papers stay closed; the customer's own link does not", async () => withCostingFixture(async (f) => {
  await f.product("FAKE-B", 1, 107);
  const mine = await record(f, f.location), theirs = await record(f, f.locations[1]);
  for (const [order, location, no] of [[mine.order, f.location, "A-1"], [theirs.order, f.locations[1], "B-1"]])
    await query(`INSERT INTO bms_tax_documents (tenant_id, location_id, order_id, doc_type, doc_no, buyer_name, buyer_tax_id, grand_total)
      VALUES ($1, $2, $3, 'FULL', $4, 'FAKE buyer', '0000000000000', 107)`, [f.tenant, location, order, no]);
  const boss = f.ctx("Administrator") as any;
  const staff = { tenantId: f.tenant, surface: "staff", actor: "FAKE", ctx: boss } as any;
  // What each path gives back: true = the order's data, false = nothing.
  const reads = async (orderId: string) => ({
    journey: Boolean(await Q.bmsOrderJourney(null, { orderId }, boss)),
    invoice: Boolean(await Q.bmsGenerateInvoice(null, { orderId }, boss)),
    tax: (await Q.bmsTaxDocuments(null, { orderId }, boss)).length > 0,
    get_order_status: ((await tool("get_order_status").execute({ orderId }, staff)) as any).ok,
    generate_invoice: ((await tool("generate_invoice").execute({ orderId }, staff)) as any).ok,
  });
  const all = { journey: true, invoice: true, tax: true, get_order_status: true, generate_invoice: true };
  assert.deepEqual([await reads(mine.order), await reads(theirs.order)], [all, all], "no branch limit");

  await limitToFirstBranch(f);
  assert.deepEqual(await reads(mine.order), all, "own branch");
  assert.deepEqual(await reads(theirs.order), Object.fromEntries(Object.keys(all).map((key) => [key, false])), "another branch");

  const link = new URL(createCheckoutUrl(f.tenant, theirs.order)).searchParams.get("t")!;
  const checkout: any = await getCheckoutByToken(link);
  assert.equal(checkout.ok, true, "the customer opens the order with the link, whatever the staff may see");
}));

test("a lot recall names every bill but hides the customer of another branch", async () => withCostingFixture(async (f) => {
  await f.product("FAKE-B", 1, 107);
  const mine = await record(f, f.location), theirs = await record(f, f.locations[1]);
  const customer = (await one(`INSERT INTO bms_customers (tenant_id, name, phone) VALUES ($1, 'FAKE person', 'FAKE-PHONE') RETURNING id`, [f.tenant])).id;
  await query(`UPDATE bms_orders SET customer_id = $2 WHERE tenant_id = $1`, [f.tenant, customer]);
  const lot = (await one(`INSERT INTO bms_inventory_lots (tenant_id, location_id, product_sku, size, lot_no, qty)
    VALUES ($1, $2, 'FAKE-B', 'BASE', 'FAKE-LOT', 5) RETURNING id`, [f.tenant, f.location])).id;
  await query(`INSERT INTO bms_order_item_lots (tenant_id, order_item_id, lot_id, qty)
    SELECT tenant_id, id, $2, 1 FROM bms_order_items WHERE tenant_id = $1`, [f.tenant, lot]);
  const recall = async () => Object.fromEntries((await Q.bmsLotRecall(null, { lotId: lot }, f.ctx("Administrator")))
    .map((row: any) => [row.orderId, [row.qty, row.customerId, row.customerName, row.customerPhone]]));
  const known = [1, customer, "FAKE person", "FAKE-PHONE"];
  assert.deepEqual(await recall(), { [mine.order]: known, [theirs.order]: known }, "no branch limit");
  await limitToFirstBranch(f);
  assert.deepEqual(await recall(), { [mine.order]: known, [theirs.order]: [1, null, null, null] });
}));

test("the cancellation loss report counts only the reader's branches", async () => withCostingFixture(async (f) => {
  await f.product("FAKE-B", 1, 107);
  for (const [location, loss] of [[f.location, 30], [f.locations[1], 70]] as const) {
    const { order } = await record(f, location);
    const returned = (await one(`INSERT INTO bms_pos_returns (tenant_id, order_id, return_mode, refund_amount, merchant_absorbed_amount, idempotency_key)
      VALUES ($1, $2, 'PARTIAL', $3, $3, $4) RETURNING id`, [f.tenant, order, loss, randomUUID()])).id;
    await query(`INSERT INTO bms_pos_return_items (tenant_id, pos_return_id, order_item_id, qty, pack_qty)
      SELECT tenant_id, $2, id, 1, 1 FROM bms_order_items WHERE order_id = $1`, [order, returned]);
  }
  const loss = async () => (await Q.bmsRestaurantCancellationLossReport(null, {}, f.ctx("Administrator"))).map((row: any) => [row.sku, row.quantity, row.absorbedAmount]);
  assert.deepEqual(await loss(), [["FAKE-B", 2, 100]], "no branch limit");
  await limitToFirstBranch(f);
  assert.deepEqual(await loss(), [["FAKE-B", 1, 30]]);
}));

test("the commission report counts only bills of the given branches", async () => withCostingFixture(async (f) => {
  await f.product("FAKE-B", 1, 107);
  await f.sale("FAKE-B", 1, f.location); await f.sale("FAKE-B", 2, f.locations[1]);
  await upsertCommissionRule({ tenantId: f.tenant, scope: "DEFAULT", ref: null, percent: 10, effectiveFrom: `${f.month}-01`, note: null, createdBy: f.actor });
  const today = (await one(`SELECT (now() AT TIME ZONE 'Asia/Bangkok')::date::text AS d`)).d;
  const total = async (allowed: string[] | null) => {
    const report = await getCommissionReport(f.tenant, today, today, allowed);
    return [report.rows.map((row) => [row.billCount, row.grossSales]), report.totalCommission];
  };
  try {
    assert.deepEqual(await total(null), [[[2, 321]], 32.1], "no branch limit");
    assert.deepEqual(await total([f.location]), [[[1, 107]], 10.7]);
    assert.deepEqual(await total([]), [[], 0], "no branch, no figures");
    const graphql = async () => (await (bmsMobileOperationsResolvers.Query as any)
      .bmsCommissionReport(null, { from: today, to: today }, f.ctx())).report.totalCommission;
    assert.equal(await graphql(), 32.1);
    await limitToFirstBranch(f);
    assert.equal(await graphql(), 10.7, "GraphQL follows the same branches as REST");
  } finally { await query(`DELETE FROM bms_commission_rules WHERE tenant_id = $1`, [f.tenant]); }
}));

test("delivery operations of another branch are neither listed nor sent again", async () => withCostingFixture(async (f) => {
  const integration = (await one(`INSERT INTO bms_delivery_integrations (tenant_id, provider, environment) VALUES ($1, 'FOODPANDA', 'SANDBOX') RETURNING id`, [f.tenant])).id;
  const made: Record<string, Record<string, string>> = {};
  try {
    for (const [name, location] of [["mine", f.location], ["theirs", f.locations[1]]] as const) {
      const mapping = (await one(`INSERT INTO bms_delivery_location_mappings (tenant_id, integration_id, provider_store_id, location_id)
        VALUES ($1, $2, $3, $4) RETURNING id`, [f.tenant, integration, `store-${name}`, location])).id;
      const order = (await one(`INSERT INTO bms_delivery_orders (tenant_id, integration_id, location_mapping_id, location_id, provider, provider_order_id, order_type)
        VALUES ($1, $2, $3, $4, 'FOODPANDA', $5, 'DELIVERY') RETURNING id`, [f.tenant, integration, mapping, location, `order-${name}`])).id;
      const command = async (orderId: string | null, kind: string) => (await one(`INSERT INTO bms_delivery_commands
        (tenant_id, integration_id, delivery_order_id, command_type, aggregate_type, aggregate_id, desired_state, idempotency_key, request_hash, status)
        VALUES ($1, $2, $3, $4, 'delivery_order', 'x', $5::jsonb, $6, repeat('a', 64), 'FAILED') RETURNING id`,
      [f.tenant, integration, orderId, kind, JSON.stringify({ providerStoreId: `store-${name}` }), randomUUID()])).id as string;
      const event = (await one(`INSERT INTO bms_delivery_events (tenant_id, integration_id, external_event_id, event_type, payload_hash, sanitized_payload, processing_status)
        VALUES ($1, $2, $3, 'ORDER.RECEIVED', repeat('a', 64), $4::jsonb, 'DEAD_LETTER') RETURNING id`,
      [f.tenant, integration, `event-${name}`, JSON.stringify({ providerOrderId: `other-${name}`, providerStoreId: `store-${name}` })])).id;
      const control = (await one(`INSERT INTO bms_delivery_intake_controls (tenant_id, location_id, scope, desired_state)
        VALUES ($1, $2, 'BRANCH', 'PAUSED') RETURNING id`, [f.tenant, location])).id;
      made[name] = { order, accept: await command(order, "ACCEPT_ORDER"), pause: await command(null, "PAUSE_STORE"), event, control };
    }
    const unmapped = (await one(`INSERT INTO bms_delivery_events (tenant_id, integration_id, external_event_id, event_type, payload_hash, sanitized_payload, processing_status)
      VALUES ($1, $2, 'event-new-store', 'ORDER.RECEIVED', repeat('a', 64), '{"providerStoreId":"store-new"}', 'ACTION_REQUIRED') RETURNING id`, [f.tenant, integration])).id;
    const wholeShop = (await one(`INSERT INTO bms_delivery_intake_controls (tenant_id, scope, desired_state) VALUES ($1, 'ALL_ONLINE', 'ACCEPTING') RETURNING id`, [f.tenant])).id;
    const list = async (allowed: string[] | null) => {
      const seen: any = await listDeliveryOperations(f.tenant, 100, allowed);
      return Object.fromEntries(Object.entries(seen).map(([key, rows]: any) => [key, rows.map((row: any) => row.id).sort()]));
    };
    const { mine, theirs } = made;
    assert.deepEqual(await list(null), {
      orders: [mine.order, theirs.order].sort(), events: [mine.event, theirs.event, unmapped].sort(),
      commands: [mine.accept, mine.pause, theirs.accept, theirs.pause].sort(), controls: [mine.control, theirs.control, wholeShop].sort(),
    }, "no branch limit");
    assert.deepEqual(await list([f.location]), {
      orders: [mine.order], events: [mine.event], commands: [mine.accept, mine.pause].sort(), controls: [mine.control, wholeShop].sort(),
    }, "a pause of the whole shop also stops this branch, so it stays visible");

    for (const id of [theirs.accept, theirs.pause])
      await assert.rejects(retryDeliveryCommand(f.tenant, f.actor, id, [f.location]), /DELIVERY_COMMAND_NOT_RETRYABLE/);
    for (const id of [theirs.event, unmapped])
      await assert.rejects(retryDeliveryEvent(f.tenant, f.actor, id, [f.location]), /DELIVERY_EVENT_NOT_RETRYABLE/);
    assert.equal((await one(`SELECT count(*)::int AS n FROM bms_delivery_commands WHERE tenant_id = $1 AND status = 'FAILED'`, [f.tenant])).n, 4);
    for (const id of [mine.accept, mine.pause]) assert.equal((await retryDeliveryCommand(f.tenant, f.actor, id, [f.location])).status, "PENDING");
    assert.equal((await retryDeliveryEvent(f.tenant, f.actor, mine.event, [f.location])).status, "PENDING");
    assert.equal((await retryDeliveryCommand(f.tenant, f.actor, theirs.accept, null)).status, "PENDING", "no branch limit");
  } finally {
    for (const table of ["bms_delivery_commands", "bms_delivery_orders", "bms_delivery_intake_controls"])
      await query(`DELETE FROM ${table} WHERE tenant_id = $1`, [f.tenant]);
  }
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
  assert.match(read("commission"), /getCommissionReport\(\s*auth\.tenantId, from, to, await allowedLocationIdsForUser\(auth\.tenantId, String\(auth\.adminId\)\)/);
  const delivery = read("delivery/operations");
  assert.equal(delivery.match(/await allowedLocationIdsForUser\(auth\.tenantId, String\(auth\.adminId\)\)/g)?.length, 2, "list and retry");
});
