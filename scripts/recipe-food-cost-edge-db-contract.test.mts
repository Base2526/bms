/** Harder recipe-sale cases on real PostgreSQL: shortages, races, lots, gifts, two branches, retries and menu groups. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { query } from "../apps/web/lib/db.ts";
import { confirmInventoryValue, inventoryValuation } from "../apps/web/lib/bms/inventoryValuation.ts";
import { partiallyReturnPosSale, recordPosSale } from "../apps/web/lib/bms/pos.ts";
import { upsertProductPromotion } from "../apps/web/lib/bms/productPromotions.ts";
import { upsertProductModifier, upsertProductRecipe } from "../apps/web/lib/bms/productRecipes.ts";
import { createPurchaseOrder, receivePurchaseOrder } from "../apps/web/lib/bms/purchase.ts";
import { getRecipeCostEstimate } from "../apps/web/lib/bms/recipeCostEstimates.ts";
import { getRecipeFoodCost } from "../apps/web/lib/bms/recipeFoodCost.ts";
import { getRestaurantMenuActual } from "../apps/web/lib/bms/restaurantMenuActual.ts";
import { getNetProfitReport } from "../apps/web/lib/bms/netProfit.ts";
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

test("a pot of 20 bowls sold 1, 2, 3, 19, 20 and 21 at a time takes exact ingredients", async () => withCostingFixture(async (f) => {
  await enable(f, "RECIPE"); await f.product("PORK", 0.15); await f.product("EGG", 4.5); await f.product("SOUP", null, 59); await setStock(f, "PORK", 10_000);
  await recipe(f, "SOUP", 20, { PORK: 1500, EGG: 40 }); let bowls = 0;
  for (const qty of [1, 2, 3, 19, 20, 21]) { bowls += qty; const order = await sell(f, "SOUP", qty, qty * 59);
    // 75 g × 0.15 + 2 eggs × 4.50 = 20.25 a bowl.
    assert.equal((await costOf(f, order)).cost, (qty * 20.25).toFixed(2));
    assert.equal((await stockOf(f, "PORK")).current_stock, 10_000 - bowls * 75); assert.equal((await stockOf(f, "EGG")).current_stock, 1000 - bowls * 2); }
}));

test("the last portion sells once, whether by one bill, two dishes or two bills at the same moment", async () => withCostingFixture(async (f) => {
  await enable(f, "RECIPE"); await f.product("EGG", 5); await f.product("FRIED", null, 50); await f.product("BOILED", null, 40);
  await recipe(f, "FRIED", 1, { EGG: 2 }); await recipe(f, "BOILED", 1, { EGG: 1 });
  await setStock(f, "EGG", 2); const short = await bill(f, [{ sku: "FRIED", packQty: 1 }, { sku: "BOILED", packQty: 1 }], 90);
  assert.notEqual(short.status, "SOLD"); assert.deepEqual(await stockOf(f, "EGG"), { current_stock: 2, reserved_stock: 0 });
  const both = await Promise.all([bill(f, [{ sku: "FRIED", packQty: 1 }], 50), bill(f, [{ sku: "BOILED", packQty: 2 }], 80)]);
  assert.equal(both.filter((sale) => sale.status === "SOLD").length, 1, JSON.stringify(both)); assert.deepEqual(await stockOf(f, "EGG"), { current_stock: 0, reserved_stock: 0 });
  await receive(f, "EGG", 3, 5); const last = await bill(f, [{ sku: "FRIED", packQty: 1 }, { sku: "BOILED", packQty: 1 }], 90); assert.equal(last.status, "SOLD", JSON.stringify(last)); assert.equal((await stockOf(f, "EGG")).current_stock, 0);
}));

test("the same bill sent twice, together or later, deducts once", async () => withCostingFixture(async (f) => {
  await enable(f, "RECIPE"); await f.product("ING", 5); await f.product("MENU", null, 50); await recipe(f, "MENU", 1, { ING: 3 }); await confirmValue(f, "ING", "5000");
  const key = randomUUID(), sent = await Promise.all([bill(f, [{ sku: "MENU", packQty: 2 }], 100, key), bill(f, [{ sku: "MENU", packQty: 2 }], 100, key)]);
  const later = await bill(f, [{ sku: "MENU", packQty: 2 }], 100, key);
  const ids = new Set([...sent, later].filter((sale) => sale.status === "SOLD").map((sale) => sale.orderId)); assert.equal(ids.size, 1); assert.equal(later.status, "SOLD");
  assert.deepEqual(await stockOf(f, "ING"), { current_stock: 994, reserved_stock: 0 }); assert.equal(Number((await valueOf(f, "ING")).value), 4970);
  const other = await bill(f, [{ sku: "MENU", packQty: 1 }], 50, key); assert.notEqual(other.status, "SOLD", "a different bill may not reuse the key"); assert.equal((await stockOf(f, "ING")).current_stock, 994);
}));

test("dated ingredients leave earliest expiry first and return to the lots they came from", async () => withCostingFixture(async (f) => {
  await enable(f, "RECIPE"); await f.product("FISH", 1); await f.product("DISH", null, 100); await setStock(f, "FISH", 10); await recipe(f, "DISH", 1, { FISH: 3 });
  await query(`INSERT INTO bms_inventory_lots(tenant_id,location_id,product_sku,size,lot_no,expiry_date,qty) VALUES($1,$2,'FISH','BASE','LATE',current_date+20,6),($1,$2,'FISH','BASE','SOON',current_date+2,4)`, [f.tenant, f.location]);
  const lots = async () => Object.fromEntries((await query("SELECT lot_no,qty FROM bms_inventory_lots WHERE tenant_id=$1 AND location_id=$2", [f.tenant, f.location])).rows.map((row: any) => [row.lot_no, Number(row.qty)]));
  const order = await sell(f, "DISH", 2, 200); assert.deepEqual(await lots(), { LATE: 4, SOON: 0 }); assert.equal((await stockOf(f, "FISH")).current_stock, 4);
  await giveBack(f, order, 1); await giveBack(f, order, 1);
  assert.deepEqual(await lots(), { LATE: 6, SOON: 4 }); assert.equal((await stockOf(f, "FISH")).current_stock, 10);
}));

test("a free portion still costs its ingredients, in the menu report and in net profit", async () => withCostingFixture(async (f) => {
  await enable(f, "RECIPE"); await f.product("ING", 10); await f.product("MAIN", null, 107); await recipe(f, "MAIN", 1, { ING: 2 }); await confirmValue(f, "ING", "10000");
  await upsertProductPromotion({ tenantId: f.tenant, productSku: "MAIN", kind: "BUY_X_GET_Y", buyQty: 1, getQty: 1, actorUserId: f.actor, locationId: f.location });
  const sold = await bill(f, [{ sku: "MAIN", packQty: 2 }], 107); assert.equal(sold.status, "SOLD", JSON.stringify(sold));
  assert.equal((await stockOf(f, "ING")).current_stock, 996);
  const report = await getRestaurantMenuActual(f.tenant, f.actor, month(f)); assert.equal(report.complete, true);
  // Two plates went out for 107 with VAT = 100 of revenue, and took 40 of ingredients.
  assert.equal(report.totalContribution, "60.00"); assert.equal(report.rows.find((row: any) => row.sku === "MAIN")!.cost, "40.00");
  assert.equal((await getNetProfitReport(f.tenant, f.actor, f.month, true)).totals.netCost, "40.00");
  // A menu made from a recipe cannot be the free side of a cross-product gift; the shop is told so when saving.
  await f.product("GIFT", null, 50); await recipe(f, "GIFT", 1, { ING: 1 });
  await assert.rejects(upsertProductPromotion({ tenantId: f.tenant, productSku: "MAIN", kind: "BUY_A_GET_B", buyQty: 1, getQty: 1, buySize: "BASE", giftSku: "GIFT", giftSize: "BASE", actorUserId: f.actor, locationId: f.location }), /สินค้าสต็อกปกติ/);
}));

test("two branches with different costs keep their own averages, profit and food cost", async () => withCostingFixture(async (f) => {
  await enable(f, "RECIPE"); await f.product("ING", 3); await f.product("MENU", null, 107); const saved = await recipe(f, "MENU", 1, { ING: 10 }), [a, b] = f.locations;
  for (const [location, value] of [[a, "2000"], [b, "5000"]] as const) { const row = (await inventoryValuation(f.tenant, f.actor, location)).rows.find((item: any) => item.sku === "ING")!;
    await confirmInventoryValue(f.tenant, f.actor, { locationId: location, sku: "ING", size: "BASE", qty: row.qty, version: row.version, value, evidence: "FAKE", requestId: randomUUID(), confirmed: true }); }
  assert.equal((await bill(f, [{ sku: "MENU", packQty: 1 }], 107, undefined, a)).status, "SOLD"); assert.equal((await bill(f, [{ sku: "MENU", packQty: 2 }], 214, undefined, b)).status, "SOLD");
  const cost = async (locationId?: string) => (await getRestaurantMenuActual(f.tenant, f.actor, { ...month(f), ...(locationId ? { locationId } : {}) })).rows.find((row: any) => row.sku === "MENU")!.cost;
  assert.deepEqual([await cost(a), await cost(b), await cost()], ["20.00", "100.00", "120.00"]);
  for (const [selection, unit, percent] of [[{ costBasis: "CATALOG" }, 30, 30], [{ costBasis: "WEIGHTED_AVERAGE", locationId: a }, 20, 20], [{ costBasis: "WEIGHTED_AVERAGE", locationId: b }, 50, 50]] as any[]) {
    const estimate = (await getRecipeCostEstimate(f.tenant, saved.id, undefined, selection, f.actor))!; assert.equal(estimate.foodUnitCost, unit);
    assert.equal((await getRecipeFoodCost(f.tenant, estimate)).foodCostPercent, percent); }
}));

test("six dishes are grouped the way the 70 % rule groups them on paper", async () => withCostingFixture(async (f) => {
  await enable(f, "RECIPE"); await query("UPDATE bms_store_profile SET vat_registered=FALSE WHERE tenant_id=$1", [f.tenant]); await f.product("ING", 1); await confirmValue(f, "ING", "1000");
  // Units 1..: 100 sold over 6 dishes, so "popular" starts at 100/6 × 70 % = 11.67. Average contribution = 2,030 / 100 = 20.30.
  const dishes: Array<[string, number, number, number, string]> = [["A", 40, 30, 5, "STAR"], ["B", 28, 15, 5, "PLOWHORSE"], ["C", 12, 15, 5, "PLOWHORSE"], ["D", 11, 50, 5, "PUZZLE"], ["E", 9, 20, 5, "DOG"], ["F", 0, 20, 5, "NO_SALES"]];
  for (const [sku, units, price, cost] of dishes) { await f.product(sku, null, price); await recipe(f, sku, 1, { ING: cost }); if (units) await sell(f, sku, units, units * price); }
  const contribution = dishes.reduce((sum, [, units, price, cost]) => sum + units * (price - cost), 0), report = await getRestaurantMenuActual(f.tenant, f.actor, month(f));
  assert.equal(report.totalContribution, contribution.toFixed(2)); assert.equal(contribution, 2_030);
  assert.deepEqual(report.rows.map((row: any) => [row.sku, row.classification]), dishes.map((row) => [row[0], row[4]]));
}));

test("an option adds its price and its own ingredients to the same plate", async () => withCostingFixture(async (f) => {
  await enable(f, "RECIPE", "MODIFIER"); await f.product("RICE", 1); await f.product("EGG", 5); await f.product("MENU", null, 100); await recipe(f, "MENU", 1, { RICE: 10 }); await confirmValue(f, "RICE", "1000"); await confirmValue(f, "EGG", "6000");
  await upsertProductModifier(f.tenant, { productSku: "MENU", size: "BASE", code: "EGG", name: "ไข่", priceDelta: 15, items: [{ sku: "EGG", size: "BASE", qtyDelta: 1 }] } as any, f.actor);
  await upsertProductModifier(f.tenant, { productSku: "MENU", size: "BASE", code: "HALF", name: "ข้าวครึ่ง", priceDelta: 0, items: [{ sku: "RICE", size: "BASE", qtyDelta: -5 }] } as any, f.actor);
  const order = await sell(f, "MENU", 2, 230, ["EGG", "HALF"]);
  assert.deepEqual(await costOf(f, order), { cost: "20.00", amount: "230.00" }); assert.equal((await stockOf(f, "RICE")).current_stock, 990); assert.equal((await stockOf(f, "EGG")).current_stock, 998);
  assert.equal((await getRestaurantMenuActual(f.tenant, f.actor, month(f))).rows.find((row: any) => row.sku === "MENU")!.cost, "22.00"); // 10 + 2 × 6
}));

test("a price rise between two bills never rewrites the first, and its return gives back the old money", async () => withCostingFixture(async (f) => {
  await enable(f, "RECIPE"); await f.product("ING", 1); await f.product("MENU", null, 107); await setStock(f, "ING", 0); await recipe(f, "MENU", 1, { ING: 10 });
  await receive(f, "ING", 10, 1); const first = await sell(f, "MENU", 1, 107); await receive(f, "ING", 20, 3); await sell(f, "MENU", 1, 107);
  const cost = async () => (await getRestaurantMenuActual(f.tenant, f.actor, month(f))).rows.find((row: any) => row.sku === "MENU")!.cost;
  assert.equal(await cost(), "40.00"); await giveBack(f, first, 1); assert.equal(await cost(), "30.00");
  const left = await valueOf(f, "ING"); assert.deepEqual([left.qty, Number(left.value)], ["20", 40]);
}));
