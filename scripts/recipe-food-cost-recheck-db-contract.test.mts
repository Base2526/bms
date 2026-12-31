/**
 * Defects found while rechecking the recipe path end to end (2026-12-31). Each test failed on 385994ab1.
 * Stock counts, tables whose menu is switched off, uneven returns, and reports that lose one side of a refund.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { query } from "../apps/web/lib/db.ts";
import { enqueueKitchenTicketsInTx } from "../apps/web/lib/bms/kitchen.ts";
import { upsertStoreCapability } from "../apps/web/lib/bms/storeCapabilities.ts";
import { confirmInventoryValue, inventoryValuation } from "../apps/web/lib/bms/inventoryValuation.ts";
import { getNetProfitReport } from "../apps/web/lib/bms/netProfit.ts";
import { getCustomerProducts } from "../apps/web/lib/bms/customer360.ts";
import { cancelOrder, createOrder, OrderCancelRefusedError, shipOrder } from "../apps/web/lib/bms/orders.ts";
import { cancelRestaurantOrderLines, partiallyReturnPosSale, recordPosSale } from "../apps/web/lib/bms/pos.ts";
import { upsertProductModifier, upsertProductRecipe } from "../apps/web/lib/bms/productRecipes.ts";
import { createPurchaseOrder, receivePurchaseOrder } from "../apps/web/lib/bms/purchase.ts";
import { computeSalesSummary } from "../apps/web/lib/bms/reportDigest.ts";
import { getManagementReport, getProfitSummary, getSalesSummary, getTopSellingProducts } from "../apps/web/lib/bms/reports.ts";
import { getRestaurantMenuActual } from "../apps/web/lib/bms/restaurantMenuActual.ts";
import { addRestaurantCheckItem, cancelRestaurantCheck, getRestaurantCheck, openRestaurantCheck, sendRestaurantKitchenRound, settleRestaurantCheck } from "../apps/web/lib/bms/restaurantPos.ts";
import { previewPricePublication } from "../apps/web/lib/bms/restaurantPricePublishing.ts";
import { applyStockCount, createStockCount, recordCountItem } from "../apps/web/lib/bms/stockCounts.ts";
import { withCostingFixture } from "./testing/restaurantCostingFixture.mts";

type F = Parameters<Parameters<typeof withCostingFixture>[0]>[0];
const enable = async (f: F, ...names: string[]) => { for (const name of names) await query("INSERT INTO bms_store_capabilities(tenant_id,capability,enabled) VALUES($1,$2,TRUE)", [f.tenant, name]); };
const recipe = (f: F, productSku: string, outputQty: number, items: Record<string, number>, patch: Record<string, unknown> = {}) =>
  upsertProductRecipe(f.tenant, { productSku, size: "BASE", outputQty, active: true, directItems: Object.entries(items).map(([sku, qty]) => ({ sku, size: "BASE", qty })), ...patch } as any, f.actor);
const setStock = (f: F, sku: string, qty: number) => query("UPDATE bms_inventory SET current_stock=$3 WHERE tenant_id=$1 AND product_sku=$2", [f.tenant, sku, qty]);
const stockOf = async (f: F, sku: string) => (await query("SELECT current_stock,reserved_stock FROM bms_inventory WHERE tenant_id=$1 AND location_id=$2 AND product_sku=$3 AND size='BASE'", [f.tenant, f.location, sku])).rows[0] as { current_stock: number; reserved_stock: number };
const valueOf = async (f: F, sku: string) => (await inventoryValuation(f.tenant, f.actor, f.location)).rows.find((row: any) => row.sku === sku)!;
const confirmValue = async (f: F, sku: string, value: string) => { const row = await valueOf(f, sku);
  await confirmInventoryValue(f.tenant, f.actor, { locationId: f.location, sku, size: "BASE", qty: row.qty, version: row.version, value, evidence: "FAKE receipt", requestId: randomUUID(), confirmed: true }); };
const receive = async (f: F, sku: string, qty: number, unitCost: number) => {
  const po = await createPurchaseOrder({ tenantId: f.tenant, items: [{ sku, size: "BASE", qty, unitCost }] });
  if (po.status !== "CREATED") throw new Error(JSON.stringify(po));
  assert.equal((await receivePurchaseOrder(f.tenant, po.poId, [{ sku, size: "BASE", qty }], f.actor, f.actor, { locationId: f.location })).status, "RECEIVED");
};
const trySale = async (f: F, sku: string, qty: number, amount: number, modifierCodes: string[] = []) => { const reg = await f.register();
  return recordPosSale({ tenantId: f.tenant, deviceId: reg.device, shiftId: reg.shift, cashierUserId: f.actor, idempotencyKey: randomUUID(),
    lines: [{ sku, size: "BASE", packQty: qty, modifierCodes }], payments: [{ method: "CASH", amount, cashTendered: amount }] } as any); };
const sell = async (f: F, sku: string, qty: number, amount: number, modifierCodes: string[] = []) => { const sold = await trySale(f, sku, qty, amount, modifierCodes);
  if (sold.status !== "SOLD" || typeof sold.orderId !== "string") throw new Error(JSON.stringify(sold)); return sold.orderId; };
const giveBack = async (f: F, orderId: string, qty: number) => { const reg = await f.register();
  const item = (await query("SELECT id FROM bms_order_items WHERE tenant_id=$1 AND order_id=$2", [f.tenant, orderId])).rows[0];
  return partiallyReturnPosSale({ tenantId: f.tenant, deviceId: reg.device, shiftId: reg.shift, orderId, actorUserId: f.actor, approvedByUserId: f.approver,
    note: "[CUSTOMER_CHANGE] FAKE", idempotencyKey: randomUUID(), lines: [{ orderItemId: Number(item.id), packQty: qty }] }); };
const costOf = async (f: F, orderId: string) => (await query("SELECT cost_amount_snapshot::text AS cost,line_amount::text AS amount FROM bms_order_items WHERE tenant_id=$1 AND order_id=$2", [f.tenant, orderId])).rows[0];
const month = (f: F) => ({ from: `${f.month}-01`, to: new Date(Date.UTC(+f.month.slice(0, 4), +f.month.slice(5), 0)).toISOString().slice(0, 10) });
const bill = async (f: F, lines: Array<{ sku: string; packQty: number; modifierCodes?: string[] }>, amount: number, key = randomUUID() as string, branch = f.location) => { const reg = await f.register(branch);
  return recordPosSale({ tenantId: f.tenant, deviceId: reg.device, shiftId: reg.shift, cashierUserId: f.actor, idempotencyKey: key, lines: lines.map((line) => ({ size: "BASE", ...line })), payments: [{ method: "CASH", amount, cashTendered: amount }] } as any) as any; };

const recipeMenus = async (f: F) => { await f.product("SOUP", null, 50); await recipe(f, "SOUP", 1, { ING: 2 }); await f.product("RICE", null, 60); await recipe(f, "RICE", 1, { ING: 3 });
  for (const sku of ["SOUP", "RICE"]) await query("INSERT INTO bms_product_sales_surfaces(tenant_id,product_sku,surface) VALUES($1,$2,'ONLINE_ORDER') ON CONFLICT DO NOTHING", [f.tenant, sku]); };
const count = async (f: F, sku: string, countedQty: number) => {
  const made: any = await createStockCount({ tenantId: f.tenant, locationId: f.location, createdBy: f.actor, idempotencyKey: randomUUID() }); assert.ok(made.countId, JSON.stringify(made));
  const item: any = await recordCountItem({ tenantId: f.tenant, countId: made.countId, sku, size: "BASE", countedQty, actorUserId: f.actor, idempotencyKey: randomUUID() }); assert.equal(item.status, "OK", JSON.stringify(item));
  return { item, at: { tenantId: f.tenant, countId: made.countId, actorUserId: f.actor }, apply: () => applyStockCount({ tenantId: f.tenant, countId: made.countId, actorUserId: f.actor, idempotencyKey: randomUUID() }) as Promise<any> }; };
const table = async (f: F) => {
  await query("UPDATE bms_store_profile SET business_archetype='restaurant' WHERE tenant_id=$1", [f.tenant]);
  const reg = await f.register(), at = { tenantId: f.tenant, locationId: f.location, deviceId: reg.device, shiftId: reg.shift, actorUserId: f.actor };
  const check = (await openRestaurantCheck({ ...at, tableId: null, serviceMode: "TAKEAWAY", guestCount: 1 } as any))!;
  const add = (sku: string, packQty = 1, modifierCodes: string[] = [], packCode = "BASE") => addRestaurantCheckItem({ ...at, checkId: check.id, sku, size: "BASE", packQty, modifierCodes, packCode } as any);
  const send = () => sendRestaurantKitchenRound({ ...at, checkId: check.id }) as Promise<any>;
  const pay = async () => { const due = (await getRestaurantCheck(f.tenant, check.id))!.amountDue; return settleRestaurantCheck({ ...at, checkId: check.id, payments: [{ method: "CASH", amount: due, cashTendered: due }] }) as Promise<any>; };
  const cancel = () => cancelRestaurantCheck({ ...at, checkId: check.id, approvedByUserId: f.approver, reason: "CUSTOMER_LEFT", note: "FAKE" } as any);
  const due = async () => Number((await getRestaurantCheck(f.tenant, check.id))!.amountDue);
  return { add, send, pay, cancel, due };
};
/** An online order that was paid, then ended; the rows are the ones payments.ts and orders.ts leave behind. */
const webOrder = async (f: F, sku: string, end: "CANCELLED" | "RETURNED", refunded: boolean) => {
  await query("INSERT INTO bms_product_sales_surfaces(tenant_id,product_sku,surface) VALUES($1,$2,'ONLINE_ORDER') ON CONFLICT DO NOTHING", [f.tenant, sku]);
  const made: any = await createOrder({ tenantId: f.tenant, channel: "web", customerRef: "FAKE", items: [{ sku, size: "BASE", qty: 1 }], locationId: f.location } as any); assert.equal(made.status, "CREATED", JSON.stringify(made));
  await query("UPDATE bms_orders SET status=$3,paid_at=now(),returned_at=CASE WHEN $3='RETURNED' THEN now() END WHERE tenant_id=$1 AND id=$2", [f.tenant, made.orderId, end]);
  await query(`INSERT INTO bms_payments(tenant_id,order_id,amount,method,status,refunded_at) SELECT tenant_id,id,total_amount,'BANK_TRANSFER',$3,CASE WHEN $3='REFUNDED' THEN now() END FROM bms_orders WHERE tenant_id=$1 AND id=$2`, [f.tenant, made.orderId, refunded ? "REFUNDED" : "CONFIRMED"]);
};
const profit = async (f: F) => { const { from, to } = month(f), got = await getProfitSummary(f.tenant, from, to); return [got.revenue, got.cost, got.profit]; };

test("two counts of the same shelf adjust it once", async () => withCostingFixture(async (f) => {
  await f.product("ING"); await setStock(f, "ING", 10);
  const first = await count(f, "ING", 8), second = await count(f, "ING", 8);
  assert.equal((await first.apply()).status, "APPLIED"); assert.equal((await stockOf(f, "ING")).current_stock, 8);
  const again = await second.apply(); assert.equal(again.status, "INVALID", JSON.stringify(again)); assert.match(again.reason, /ING.*นับสินค้านี้ใหม่/);
  assert.equal((await stockOf(f, "ING")).current_stock, 8);
  // Counting that one item again rescues the sheet; correcting a typo keeps the figure the shelf was compared with.
  await recordCountItem({ ...second.at, sku: "ING", size: "BASE", countedQty: 8 } as any); assert.equal((await second.apply()).status, "APPLIED"); assert.equal((await stockOf(f, "ING")).current_stock, 8);
  const typo = await count(f, "ING", 80); await setStock(f, "ING", 5); const fixed: any = await recordCountItem({ ...typo.at, sku: "ING", size: "BASE", countedQty: 8 } as any); assert.equal(fixed.variance, 0, "3 were sold after the shelf was counted");
  await setStock(f, "ING", 8);
  const fresh = await count(f, "ING", 7); assert.equal((await fresh.apply()).status, "APPLIED"); assert.equal((await stockOf(f, "ING")).current_stock, 7);
}));

test("counting while a table has not paid says how much the kitchen already holds", async () => withCostingFixture(async (f) => {
  await enable(f, "RECIPE"); await f.product("ING"); await setStock(f, "ING", 10); await f.product("MENU", null, 50); await recipe(f, "MENU", 1, { ING: 2 });
  const bill = await table(f); await bill.add("MENU"); assert.equal((await bill.send()).status, "SENT");
  const shelf = await count(f, "ING", 8), again = async (countedQty: number) => (await recordCountItem({ ...shelf.at, sku: "ING", size: "BASE", countedQty } as any) as any).openTableQty;
  assert.equal(shelf.item.openTableQty, 2); assert.equal(await again(10), 0, "the advice was followed; it must not ask for 12"); assert.equal(await again(10), 0, "saving the same figure again is not new advice"); assert.equal(await again(9), 2, "the screen asks whether 9 includes the 2");
  // Following the advice (8 on the shelf + 2 cooked) leaves the shelf figure right after payment.
  const counted = await count(f, "ING", 10); assert.equal(counted.item.variance, 0); await counted.apply();
  assert.equal((await bill.pay()).status, "SOLD"); assert.equal((await stockOf(f, "ING")).current_stock, 8);
  assert.equal((await count(f, "ING", 8)).item.openTableQty, 0);
}));

test("correcting a count compares with the moment the line was written, not with the tables open now", async () => withCostingFixture(async (f) => {
  await enable(f, "RECIPE"); await f.product("ING"); await setStock(f, "ING", 100); await f.product("MENU", null, 50); await recipe(f, "MENU", 1, { ING: 5 });
  const cook = async () => { const bill = await table(f); await bill.add("MENU"); assert.equal((await bill.send()).status, "SENT"); return bill; };
  const save = async (sheet: any, countedQty: number) => await recordCountItem({ ...sheet.at, sku: "ING", size: "BASE", countedQty } as any) as any;
  // Nothing was cooking when the shelf was counted as 100 and typed as 10.
  const typo = await count(f, "ING", 10), later = await cook(); assert.deepEqual([(await save(typo, 100)).variance, (await save(typo, 100)).openTableQty, (await save(typo, 90)).openTableQty], [0, 0, 0]); await later.pay();
  // 5 were cooked when the line was written; the table paid before the correction.
  const cooking = await cook(), sheet = await count(f, "ING", 95); assert.equal(sheet.item.openTableQty, 0, "stock says 95 and 95 were found, so nothing needs explaining");
  const short = await count(f, "ING", 90); assert.equal(short.item.openTableQty, 5); await cooking.pay();
  assert.deepEqual([(await save(short, 90)).openTableQty, (await save(short, 95)).variance], [5, 0]); await short.apply(); assert.equal((await stockOf(f, "ING")).current_stock, 90);
  // Another sheet moved the stock: the person is told the comparison started again.
  const first = await count(f, "ING", 59), other = await count(f, "ING", 85); assert.equal(first.item.restartedAfterCount, null); await other.apply();
  const again = await save(first, 85); assert.match(again.restartedAfterCount, /^CNT-/); assert.equal(again.variance, 0);
}));

test("food already sent can be added to and paid after its menu, option or pack is switched off", async () => withCostingFixture(async (f) => {
  await enable(f, "RECIPE", "MODIFIER"); await f.product("ING", 1); await f.product("MENU", null, 50); await f.product("TEA", 1, 20); await recipe(f, "MENU", 1, { ING: 2 });
  const option = { productSku: "MENU", size: "BASE", code: "BIG", name: "พิเศษ", priceDelta: 10, items: [{ sku: "ING", size: "BASE", qtyDelta: 1 }] };
  const saved = await upsertProductModifier(f.tenant, option as any, f.actor);
  await f.product("ROLL", 2, 15); await query("INSERT INTO bms_product_packs(tenant_id,product_sku,size,pack_code,unit_name,base_qty,price,active) VALUES($1,'ROLL','BASE','TRAY','ถาด',4,50,TRUE)", [f.tenant]);
  const bill = await table(f); await bill.add("MENU", 1, ["BIG"]); await bill.add("ROLL", 2, [], "TRAY"); assert.equal((await bill.send()).status, "SENT");
  await query("UPDATE bms_product_modifiers SET active=FALSE WHERE tenant_id=$1 AND id=$2", [f.tenant, saved.id]); await query("UPDATE bms_products SET active=FALSE WHERE tenant_id=$1 AND sku='MENU'", [f.tenant]);
  await query("DELETE FROM bms_product_packs WHERE tenant_id=$1 AND pack_code='TRAY'", [f.tenant]);
  await bill.add("TEA"); const round = await bill.send(); assert.equal(round.status, "SENT", JSON.stringify(round));
  await query("UPDATE bms_product_sales_surfaces SET enabled=FALSE WHERE tenant_id=$1 AND product_sku='MENU'", [f.tenant]);
  await assert.rejects(bill.add("MENU"), /ไม่พบเมนู/);
  const paid = await bill.pay(); assert.equal(paid.status, "SOLD", JSON.stringify(paid)); assert.equal(paid.total, 180, "60 with its option + 2 trays of 50 + 20");
  assert.deepEqual([await stockOf(f, "ING"), await stockOf(f, "ROLL")], [{ current_stock: 997, reserved_stock: 0 }, { current_stock: 992, reserved_stock: 0 }]);
}));

test("food sent before midnight can be paid after its ingredient lot expired", async () => withCostingFixture(async (f) => {
  await enable(f, "RECIPE"); await f.product("FISH", 1); await f.product("DISH", null, 100); await f.product("TEA", 1, 20); await setStock(f, "FISH", 5); await recipe(f, "DISH", 1, { FISH: 3 });
  const today = "(now() AT TIME ZONE 'Asia/Bangkok')::date";
  await query(`INSERT INTO bms_inventory_lots(tenant_id,location_id,product_sku,size,lot_no,expiry_date,qty) VALUES($1,$2,'FISH','BASE','L1',${today},5)`, [f.tenant, f.location]);
  const bill = await table(f); await bill.add("DISH"); assert.equal((await bill.send()).status, "SENT");
  // Midnight passes: move the lot and the kitchen ticket one day back together.
  await query("UPDATE bms_inventory_lots SET expiry_date=expiry_date-1 WHERE tenant_id=$1", [f.tenant]); await query("UPDATE bms_restaurant_check_items SET sent_at=sent_at-interval '1 day' WHERE tenant_id=$1", [f.tenant]);
  await bill.add("TEA"); const round = await bill.send(); assert.equal(round.status, "SENT", JSON.stringify(round));
  const paid = await bill.pay(); assert.equal(paid.status, "SOLD", JSON.stringify(paid));
  assert.equal(Number((await query("SELECT qty FROM bms_inventory_lots WHERE tenant_id=$1", [f.tenant])).rows[0].qty), 2);
  // A new table still may not be served from the expired lot.
  const late = await table(f); await late.add("DISH"); assert.equal((await late.send()).status, "INSUFFICIENT");
}));

test("a second kitchen round never counts an expired lot as food for the first one", async () => withCostingFixture(async (f) => {
  await enable(f, "RECIPE"); await f.product("FISH", 1); await f.product("DISH", null, 100); await setStock(f, "FISH", 10); await recipe(f, "DISH", 1, { FISH: 5 });
  const lot = (no: string, days: number) => query(`INSERT INTO bms_inventory_lots(tenant_id,location_id,product_sku,size,lot_no,expiry_date,qty) VALUES($1,$2,'FISH','BASE',$3,(now() AT TIME ZONE 'Asia/Bangkok')::date+$4::int,5)`, [f.tenant, f.location, no, days]);
  await lot("OLD", -1); await lot("NEW", 3);
  // Both rounds today: only the new lot may feed them, so there is one dish and not two.
  const bill = await table(f); await bill.add("DISH"); assert.equal((await bill.send()).status, "SENT"); await bill.add("DISH");
  const second = await bill.send(); assert.equal(second.status, "INSUFFICIENT", JSON.stringify(second)); assert.equal((await stockOf(f, "FISH")).reserved_stock, 5);
  // Had the first dish been cooked yesterday, the old lot was still good for it and the new one is free for today.
  await query("UPDATE bms_restaurant_check_items SET sent_at=sent_at-interval '1 day' WHERE tenant_id=$1 AND status='SENT'", [f.tenant]);
  assert.equal((await bill.send()).status, "SENT"); const paid = await bill.pay(); assert.equal(paid.status, "SOLD", JSON.stringify(paid));
  assert.equal((await stockOf(f, "FISH")).current_stock, 0);
}));

test("food cooked yesterday for another table does not use up today's fresh lot", async () => withCostingFixture(async (f) => {
  await enable(f, "RECIPE"); await f.product("FISH", 1); await f.product("DISH", null, 100); await setStock(f, "FISH", 10); await recipe(f, "DISH", 1, { FISH: 10 });
  const lot = (no: string, days: number) => query(`INSERT INTO bms_inventory_lots(tenant_id,location_id,product_sku,size,lot_no,expiry_date,qty) VALUES($1,$2,'FISH','BASE',$3,(now() AT TIME ZONE 'Asia/Bangkok')::date+$4::int,10)`, [f.tenant, f.location, no, days]);
  await lot("OLD", 0); const first = await table(f); await first.add("DISH"); assert.equal((await first.send()).status, "SENT");
  await query("UPDATE bms_inventory_lots SET expiry_date=expiry_date-1 WHERE tenant_id=$1", [f.tenant]); await query("UPDATE bms_restaurant_check_items SET sent_at=sent_at-interval '1 day' WHERE tenant_id=$1", [f.tenant]);
  await setStock(f, "FISH", 20); await lot("NEW", 3);
  const second = await table(f); await second.add("DISH"); const sent = await second.send(); assert.equal(sent.status, "SENT", JSON.stringify(sent));
  const third = await table(f); await third.add("DISH"); assert.equal((await third.send()).status, "INSUFFICIENT", "the fresh lot is spoken for now");
  assert.equal((await second.pay()).status, "SOLD"); assert.equal((await first.pay()).status, "SOLD"); assert.deepEqual(await stockOf(f, "FISH"), { current_stock: 0, reserved_stock: 0 });
}));

test("a pack sent to the kitchen keeps its size price after the dish is switched off", async () => withCostingFixture(async (f) => {
  await enable(f, "RECIPE"); await f.product("ING", 1); await f.product("ROLL", null, 50); await f.product("TEA", 1, 20); await recipe(f, "ROLL", 1, { ING: 1 });
  await query("INSERT INTO bms_product_packs(tenant_id,product_sku,size,pack_code,unit_name,base_qty,price,is_base) VALUES($1,'ROLL','BASE','BASE','FAKE',1,80,TRUE),($1,'ROLL','BASE','TRAY','FAKE',2,NULL,FALSE)", [f.tenant]);
  const bill = await table(f); await bill.add("ROLL", 1, [], "TRAY"); assert.equal((await bill.send()).status, "SENT"); const before = await bill.due();
  await query("UPDATE bms_products SET active=FALSE WHERE tenant_id=$1 AND sku='ROLL'", [f.tenant]);
  await bill.add("TEA"); assert.equal((await bill.send()).status, "SENT"); assert.deepEqual([before, await bill.due()], [160, 180]);
}));

test("returning part of a batch that cannot be split is refused with the quantity that works", async () => withCostingFixture(async (f) => {
  await enable(f, "RECIPE"); await f.product("EGG", 5); await f.product("SOUP", null, 60); await recipe(f, "SOUP", 2, { EGG: 3 });
  const order = await sell(f, "SOUP", 4, 240), refused: any = await giveBack(f, order, 1);
  assert.equal(refused.status, "STOCK_REVIEW_REQUIRED"); assert.match(refused.reason, /SOUP.*ครั้งละ 2/); assert.equal((await stockOf(f, "EGG")).current_stock, 994);
  assert.equal((await giveBack(f, order, 2)).status, "PARTIAL_RETURNED"); assert.equal((await stockOf(f, "EGG")).current_stock, 997);
}));

test("six tables sending kitchen rounds that share ingredients all finish", async () => withCostingFixture(async (f) => {
  await enable(f, "RECIPE"); for (const sku of ["ING-RICE", "ING-egg"]) await f.product(sku, 1); await f.product("M1", null, 10); await f.product("M2", null, 10); await f.product("BOTH", null, 10);
  await recipe(f, "M1", 1, { "ING-RICE": 1 }); await recipe(f, "M2", 1, { "ING-egg": 1 }); await recipe(f, "BOTH", 1, { "ING-RICE": 1, "ING-egg": 1 });
  const tables = await Promise.all(Array.from({ length: 6 }, () => table(f))); for (const [i, bill] of tables.entries()) { await bill.add(i % 2 ? "M1" : "M2"); assert.equal((await bill.send()).status, "SENT"); }
  for (let round = 0; round < 4; round++) { for (const [i, bill] of tables.entries()) await bill.add(i % 2 ? "M2" : "BOTH");
    const sent = await Promise.allSettled(tables.map((bill) => bill.send())); assert.deepEqual(sent.map((row) => row.status === "fulfilled" ? row.value.status : (row.reason as any).code), Array(6).fill("SENT")); }
  for (const bill of tables) assert.equal((await bill.pay()).status, "SOLD");
  assert.deepEqual([await stockOf(f, "ING-RICE"), await stockOf(f, "ING-egg")], [{ current_stock: 985, reserved_stock: 0 }, { current_stock: 973, reserved_stock: 0 }]);
}));

test("cancelling tables while the kitchen takes other rounds never fails or leaves stock held", async () => withCostingFixture(async (f) => {
  await enable(f, "RECIPE"); const names = ["ING-RICE", "ING-egg", "ING-Oil"]; for (const sku of names) await f.product(sku, 1);
  for (const [i, sku] of ["M1", "M2", "M3"].entries()) { await f.product(sku, null, 10); await recipe(f, sku, 1, { [names[i]]: 1, [names[(i + 1) % 3]]: 1 }); }
  for (let round = 0; round < 5; round++) {
    const tables = await Promise.all(Array.from({ length: 6 }, () => table(f))); for (const [i, bill] of tables.entries()) { await bill.add(["M1", "M2", "M3"][i % 3]); await bill.send(); await bill.add(["M3", "M1", "M2"][i % 3]); }
    const done = await Promise.allSettled(tables.map((bill, i) => i % 2 ? bill.cancel() : bill.send())); assert.deepEqual(done.filter((row) => row.status === "rejected").map((row: any) => row.reason?.code ?? row.reason?.message), []);
    for (const [i, bill] of tables.entries()) if (!(i % 2)) await bill.cancel();
  }
  for (const sku of names) assert.deepEqual(await stockOf(f, sku), { current_stock: 1000, reserved_stock: 0 });
}));

test("a cancelled or returned web order leaves neither revenue, cost nor profit behind", async () => withCostingFixture(async (f) => {
  await f.product("ITEM", 200, 500); await webOrder(f, "ITEM", "CANCELLED", true); assert.deepEqual(await profit(f), [0, 0, 0]);
  await webOrder(f, "ITEM", "RETURNED", false); assert.deepEqual(await profit(f), [500, 200, 300], "money not refunded yet, so both sides stay");
  await query("UPDATE bms_payments SET status='REFUNDED',refunded_at=now() WHERE tenant_id=$1", [f.tenant]); assert.deepEqual(await profit(f), [0, 0, 0]);
}));

test("best sellers count what customers kept, and a return without a receipt is mentioned", async () => withCostingFixture(async (f) => {
  await f.product("ITEM", 40, 100); const bill = await sell(f, "ITEM", 10, 1000); await giveBack(f, bill, 9); const { from, to } = month(f);
  const customer = (await query("INSERT INTO bms_customers(tenant_id,name) VALUES($1,'FAKE') RETURNING id", [f.tenant])).rows[0].id; await query("UPDATE bms_orders SET customer_id=$2 WHERE tenant_id=$1", [f.tenant, customer]);
  assert.deepEqual((await getCustomerProducts(f.tenant, customer)).topPurchased.map((row: any) => [row.sku, row.qty]), [["ITEM", 1]], "the customer page tells the same story");
  assert.deepEqual((await getTopSellingProducts(f.tenant, from, to)).map((row) => [row.sku, row.qty, row.revenue]), [["ITEM", 1, 100]]);
  assert.deepEqual(await profit(f), [100, 40, 60]); assert.doesNotMatch((await getProfitSummary(f.tenant, from, to)).disclaimer, /ไม่มีใบเสร็จ/);
  const reg = await f.register(); await query(`INSERT INTO bms_pos_blind_returns(tenant_id,location_id,device_id,shift_id,returned_by,approved_by,reason,refund_amount,idempotency_key) VALUES($1,$2,$3,$4,$5,$6,'FAKE',30,'FAKE-blind')`, [f.tenant, f.location, reg.device, reg.shift, f.actor, f.approver]);
  try { assert.match((await getProfitSummary(f.tenant, from, to)).disclaimer, /ไม่มีใบเสร็จ 30\.00 บาท/); } finally { await query("DELETE FROM bms_pos_blind_returns WHERE tenant_id=$1", [f.tenant]); }
}));

test("one uncatalogued item does not take the menu report away", async () => withCostingFixture(async (f) => {
  await enable(f, "RECIPE"); await f.product("ING", 1); await f.product("MENU", null, 107); await recipe(f, "MENU", 1, { ING: 2 }); await confirmValue(f, "ING", "1000"); await sell(f, "MENU", 1, 107);
  const reg = await f.register(), open: any = await recordPosSale({ tenantId: f.tenant, deviceId: reg.device, shiftId: reg.shift, cashierUserId: f.actor, idempotencyKey: randomUUID(), lines: [],
    openItems: [{ label: "FAKE ของชั่วคราว", qty: 1, unitAmount: 50, vatCategory: "V" }], payments: [{ method: "CASH", amount: 50, cashTendered: 50 }] } as any);
  assert.equal(open.status, "SOLD", JSON.stringify(open));
  const report = await getRestaurantMenuActual(f.tenant, f.actor, month(f));
  assert.ok(report.issues.includes("OPEN_ITEMS_EXCLUDED")); assert.deepEqual(report.rows.map((row: any) => row.sku), ["MENU"]); assert.equal(report.complete, true); assert.equal(report.rows[0].classification, "STAR");
}));

test("many recorded losses do not hide net profit when every one has a value", async () => withCostingFixture(async (f) => {
  await f.product("ING", 1); await confirmValue(f, "ING", "1000");
  // The rows a count or write-off leaves, 1,001 times, each with its value entry.
  await query(`WITH moved AS (INSERT INTO bms_stock_movements(tenant_id,location_id,product_sku,size,type,qty,actor) SELECT $1,$2,'ING','BASE','WASTAGE',1,'FAKE' FROM generate_series(1,1001) RETURNING id)
    INSERT INTO bms_inventory_value_entries(tenant_id,movement_id,location_id,product_sku,size,kind,qty,amount) SELECT $1,id,$2,'ING','BASE','WASTAGE',1,1 FROM moved`, [f.tenant, f.location]);
  const report = await getNetProfitReport(f.tenant, f.actor, f.month, true); assert.equal(report.totals.netCost, "1001.00"); assert.equal(report.totals.netProfit, "-1001.00");
}));

test("a simulated price of zero cannot be put on sale, and a shop without VAT may publish an unlabelled menu", async () => withCostingFixture(async (f) => {
  await enable(f, "RECIPE"); await query("UPDATE bms_store_profile SET vat_registered=FALSE WHERE tenant_id=$1", [f.tenant]); await f.product("ING", 1); await f.product("MENU", null, 50); await query("UPDATE bms_products SET vat_category='UNKNOWN' WHERE tenant_id=$1 AND sku='MENU'", [f.tenant]);
  const zero = { quantity: 0, rate: 0, source: "FAKE" }, saved = await recipe(f, "MENU", 1, { ING: 2 }, { costAssumptions: { labor: zero, electricity: zero, gas: zero } });
  const input = (price: number) => ({ plan: { recipeId: saved.id, assumptionSource: "FAKE", dailyFixedCost: 0, dailyTargetProfit: 0, scenarios: [{ label: "x", price, vatMode: "NONE", vatPercent: 0, gpPercent: 0, gpBasis: "NET_REVENUE", extraUnitCost: 0, expectedDailyUnits: 1, targetMarginPercent: null }] }, scenarioIndex: 0, mode: "BASE", quantity: 1 }) as any;
  assert.equal((await previewPricePublication(f.tenant, f.actor, input(60))).status, "READY");
  await assert.rejects(previewPricePublication(f.tenant, f.actor, input(0)), /PRICE_PUBLISH_PRICE_REQUIRED/);
}));

test("the scheduled summary and sales by branch are net of refunds, like the page beside them", async () => withCostingFixture(async (f) => {
  await f.product("ITEM", 1, 500); await setStock(f, "ITEM", 10); const { from, to } = month(f);
  const half = await sell(f, "ITEM", 2, 1000); assert.match((await giveBack(f, half, 1)).status, /RETURNED$/);
  const gone = await sell(f, "ITEM", 1, 500); assert.match((await giveBack(f, gone, 1)).status, /RETURNED$/);
  // Paid today, opened long ago: both the summary and the page date a bill by its payment.
  await query("UPDATE bms_orders SET paid_at=now(),created_at=now()-interval '60 days' WHERE tenant_id=$1 AND id=$2", [f.tenant, half]);
  const page = await getSalesSummary(f.tenant, from, to); assert.deepEqual([page.revenue, page.refundTotal, page.netRevenue], [1500, 1000, 500]);
  const start = new Date(`${from}T00:00:00+07:00`), end = new Date(new Date(`${to}T00:00:00+07:00`).getTime() + 86_400_000);
  const digest = await computeSalesSummary(f.tenant, start, end);
  assert.deepEqual([digest.revenue, digest.refundTotal, digest.orderCount], [500, 1000, page.orderCount]);
  assert.deepEqual(digest.topProducts.map((row) => [row.sku, row.qty, row.revenue]), [["ITEM", 1, 500]]);
  const report = await getManagementReport(f.tenant, from, to);
  assert.equal(report.branches.find((row: any) => row.locationId === f.location)!.revenue, 500);
  assert.equal(report.branches.reduce((sum: number, row: any) => sum + row.revenue, 0), page.netRevenue);
}));

test("a branch closed later keeps its sales in the report, and a refunded cancellation leaves no warning", async () => withCostingFixture(async (f) => {
  await f.product("ITEM", 1, 100); await setStock(f, "ITEM", 10); const { from, to } = month(f);
  await sell(f, "ITEM", 1, 100); await query("UPDATE bms_locations SET active=FALSE WHERE tenant_id=$1 AND id=$2", [f.tenant, f.location]);
  let report = await getManagementReport(f.tenant, from, to);
  assert.deepEqual(report.branches.filter((row: any) => row.revenue).map((row: any) => [row.locationId, row.orders, row.revenue]), [[f.location, 1, 100]]);
  assert.equal(report.branches.reduce((sum: number, row: any) => sum + row.revenue, 0), report.comparison.currentNetRevenue);
  await query("UPDATE bms_locations SET active=TRUE WHERE tenant_id=$1 AND id=$2", [f.tenant, f.location]);
  const difference = report.reconciliation.paymentDifference; assert.equal(difference, 0, JSON.stringify(report.reconciliation));
  await webOrder(f, "ITEM", "CANCELLED", true); report = await getManagementReport(f.tenant, from, to);
  assert.deepEqual([report.reconciliation.paymentDifference, report.reconciliation.netOrderAmount], [0, 100]);
  await webOrder(f, "ITEM", "CANCELLED", false); report = await getManagementReport(f.tenant, from, to);
  assert.equal(report.reconciliation.paymentDifference, 100, "money kept for a cancelled order still needs attention");
}));

test("an online order with one dish cancelled ships or cancels only what is left", async () => withCostingFixture(async (f) => {
  await enable(f, "RECIPE"); await f.product("ING"); await setStock(f, "ING", 0); await receive(f, "ING", 100, 10); await recipeMenus(f);
  const order = async (qty = 1) => { const made: any = await createOrder({ tenantId: f.tenant, channel: "web", customerRef: "FAKE", locationId: f.location, items: [{ sku: "SOUP", size: "BASE", qty }, { sku: "RICE", size: "BASE", qty: 1 }] } as any);
    assert.equal(made.status, "CREATED", JSON.stringify(made)); await query("UPDATE bms_orders SET status='PACKING',paid_at=now(),fulfillment_type='PICKUP' WHERE tenant_id=$1 AND id=$2", [f.tenant, made.orderId]);
    await query("INSERT INTO bms_payments(tenant_id,order_id,amount,method,status) SELECT tenant_id,id,total_amount,'QR','CONFIRMED' FROM bms_orders WHERE tenant_id=$1 AND id=$2", [f.tenant, made.orderId]); return made.orderId as string; };
  const drop = async (id: string, packQty = 1, sku = "SOUP") => { const item = (await query("SELECT id FROM bms_order_items WHERE tenant_id=$1 AND order_id=$2 AND product_sku=$3", [f.tenant, id, sku])).rows[0];
    const got: any = await cancelRestaurantOrderLines({ tenantId: f.tenant, locationId: f.location, orderId: id, actorUserId: f.actor, idempotencyKey: randomUUID(), lines: [{ orderItemId: item.id, packQty, cause: "MERCHANT_OUT_OF_STOCK" as any }] }); assert.equal(got.status, "PARTIAL_RETURNED", JSON.stringify(got)); };
  const ing = () => stockOf(f, "ING");
  // Soup uses 2 and rice 3: without the soup 3 are left to ship.
  const alone = await order(); await drop(alone); assert.deepEqual(await ing(), { current_stock: 100, reserved_stock: 3 });
  assert.equal(await shipOrder(f.tenant, alone, f.actor), true); assert.deepEqual(await ing(), { current_stock: 97, reserved_stock: 0 });
  // Another order's reservation must not be taken, and a dish cancelled in part keeps the rest.
  const other = await order(), part = await order(3); await drop(part, 2); assert.deepEqual(await ing(), { current_stock: 97, reserved_stock: 10 });
  assert.equal(await shipOrder(f.tenant, part, f.actor), true); assert.deepEqual(await ing(), { current_stock: 92, reserved_stock: 5 });
  // A dish cancelled before the order is accepted is not cooked.
  await upsertStoreCapability(f.tenant, { capability: "KITCHEN_WORKFLOW", enabled: true } as any);
  await drop(other); await enqueueKitchenTicketsInTx({ query } as any, f.tenant, other);
  assert.deepEqual((await query("SELECT oi.product_sku FROM bms_kitchen_tickets k JOIN bms_order_items oi ON oi.tenant_id=k.tenant_id AND oi.id=k.order_item_id WHERE k.tenant_id=$1 AND k.order_id=$2", [f.tenant, other])).rows, [{ product_sku: "RICE" }]);
  // Cancelling the whole order would strand the rest of the customer's money: the payment can no longer be refunded in one piece.
  await assert.rejects(cancelOrder(f.tenant, other, f.actor), OrderCancelRefusedError); assert.deepEqual(await ing(), { current_stock: 92, reserved_stock: 3 });
  await drop(other, 1, "RICE"); assert.deepEqual(await ing(), { current_stock: 92, reserved_stock: 0 });
  assert.equal((await query("SELECT status FROM bms_orders WHERE tenant_id=$1 AND id=$2", [f.tenant, other])).rows[0].status, "RETURNED");
  const value = await valueOf(f, "ING"); assert.deepEqual([Number(value.qty), Number(value.value)], [92, 920], "the ledger moved the same quantity");
  // Every dish that was sent has its cost, and the cancelled ones ask for none.
  const report: any = await getRestaurantMenuActual(f.tenant, f.actor, month(f));
  assert.deepEqual(report.costGaps, []);
  assert.equal(report.rows.find((row: any) => row.sku === "SOUP").cost, "20.00");
}));

test("a refund paid before the order was cancelled leaves net sales at zero", async () => withCostingFixture(async (f) => {
  await f.product("ITEM", 1, 100); await setStock(f, "ITEM", 10); const { from, to } = month(f);
  const orderId = await sell(f, "ITEM", 3, 300); await giveBack(f, orderId, 1);
  await query("UPDATE bms_orders SET status='CANCELLED' WHERE tenant_id=$1 AND id=$2", [f.tenant, orderId]);
  const got = await getSalesSummary(f.tenant, from, to); assert.deepEqual([got.revenue, got.refundTotal, got.netRevenue], [0, 0, 0]);
  assert.deepEqual(await profit(f), [0, 0, 0], "profit reads the same refunds");
}));
