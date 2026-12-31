/**
 * Cases the other recipe suites left open (2026-12-31): incomplete states, every way stock arrives, the same dish
 * through every kind of bill, switched-off capabilities, month edges, and who may see or change what.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { bmsRestaurantCostingResolvers } from "../apps/web/graphql/bmsRestaurantCosting.ts";
import { bmsStockCapabilityResolvers } from "../apps/web/graphql/bmsStockCapabilities.ts";
import { query } from "../apps/web/lib/db.ts";
import { buildProfitReportDoc } from "../apps/web/lib/bms/documentGenerator.ts";
import { confirmInventoryValue, inventoryValuation } from "../apps/web/lib/bms/inventoryValuation.ts";
import { getNetProfitReport } from "../apps/web/lib/bms/netProfit.ts";
import { createOrder } from "../apps/web/lib/bms/orders.ts";
import { getPosShiftReport, recordPosSale } from "../apps/web/lib/bms/pos.ts";
import { upsertProductModifier, upsertProductRecipe } from "../apps/web/lib/bms/productRecipes.ts";
import { adjustStock } from "../apps/web/lib/bms/products.ts";
import { createPurchaseOrder, receivePurchaseOrder } from "../apps/web/lib/bms/purchase.ts";
import { getRecipeCostEstimate } from "../apps/web/lib/bms/recipeCostEstimates.ts";
import { getRecipeFoodCost } from "../apps/web/lib/bms/recipeFoodCost.ts";
import { getProfitSummary, getSalesSummary } from "../apps/web/lib/bms/reports.ts";
import { getRestaurantMenuActual } from "../apps/web/lib/bms/restaurantMenuActual.ts";
import { addRestaurantCheckItem, getRestaurantCheck, openRestaurantCheck, sendRestaurantKitchenRound, settleRestaurantCheck } from "../apps/web/lib/bms/restaurantPos.ts";
import { getSalesDiagnostic } from "../apps/web/lib/bms/salesInsights.ts";
import { applyStockCount, createStockCount, recordCountItem } from "../apps/web/lib/bms/stockCounts.ts";
import { createStockTransfer, receiveStockTransfer, sendStockTransfer } from "../apps/web/lib/bms/stockTransfers.ts";
import { upsertStoreCapability } from "../apps/web/lib/bms/storeCapabilities.ts";
import { recordInventoryWastage } from "../apps/web/lib/bms/wastage.ts";
import { withCostingFixture } from "./testing/restaurantCostingFixture.mts";

type F = Parameters<Parameters<typeof withCostingFixture>[0]>[0];
const enable = async (f: F, ...names: string[]) => { for (const name of names) await query("INSERT INTO bms_store_capabilities(tenant_id,capability,enabled) VALUES($1,$2,TRUE)", [f.tenant, name]); };
const recipe = (f: F, productSku: string, outputQty: number, items: Record<string, number>, patch: Record<string, unknown> = {}) =>
  upsertProductRecipe(f.tenant, { productSku, size: "BASE", outputQty, active: true, directItems: Object.entries(items).map(([sku, qty]) => ({ sku, size: "BASE", qty })), ...patch } as any, f.actor);
const setStock = (f: F, sku: string, qty: number) => query("UPDATE bms_inventory SET current_stock=$3 WHERE tenant_id=$1 AND product_sku=$2", [f.tenant, sku, qty]);
const stockAt = async (f: F, sku: string, branch = f.location) => (await query("SELECT current_stock FROM bms_inventory WHERE tenant_id=$1 AND location_id=$2 AND product_sku=$3", [f.tenant, branch, sku])).rows[0].current_stock as number;
const valueAt = async (f: F, sku: string, branch = f.location) => (await inventoryValuation(f.tenant, f.actor, branch)).rows.find((row: any) => row.sku === sku)!;
const confirmValue = async (f: F, sku: string, value: string, branch = f.location) => { const row = await valueAt(f, sku, branch);
  await confirmInventoryValue(f.tenant, f.actor, { locationId: branch, sku, size: "BASE", qty: row.qty, version: row.version, value, evidence: "FAKE receipt", requestId: randomUUID(), confirmed: true }); };
const receive = async (f: F, sku: string, qty: number, unitCost: number, branch = f.location) => {
  const po = await createPurchaseOrder({ tenantId: f.tenant, items: [{ sku, size: "BASE", qty, unitCost }] }); if (po.status !== "CREATED") throw new Error(JSON.stringify(po));
  assert.equal((await receivePurchaseOrder(f.tenant, po.poId, [{ sku, size: "BASE", qty }], f.actor, f.actor, { locationId: branch })).status, "RECEIVED"); };
const month = (f: F) => ({ from: `${f.month}-01`, to: new Date(Date.UTC(+f.month.slice(0, 4), +f.month.slice(5), 0)).toISOString().slice(0, 10) });
const openBill = async (f: F, at: object) => { await query("UPDATE bms_store_profile SET business_archetype='restaurant' WHERE tenant_id=$1 AND business_archetype IS DISTINCT FROM 'restaurant'", [f.tenant]);
  return (await openRestaurantCheck({ ...at, tableId: null, serviceMode: "TAKEAWAY", guestCount: 1 } as any))!; };
const lineOf = async (f: F, orderId: string) => (await query("SELECT qty,line_amount::text AS amount,cost_amount_snapshot::text AS cost FROM bms_order_items WHERE tenant_id=$1 AND order_id=$2", [f.tenant, orderId])).rows[0];
const foodCost = async (f: F, recipeId: string, branch?: string) => { const estimate = (await getRecipeCostEstimate(f.tenant, recipeId, undefined, branch ? { costBasis: "WEIGHTED_AVERAGE", locationId: branch } : {}, f.actor))!;
  return { estimate, result: await getRecipeFoodCost(f.tenant, estimate) }; };

test("food cost says what is missing instead of 0 % or 100 % profit", async () => withCostingFixture(async (f) => {
  await enable(f, "RECIPE"); await f.product("ING", 10); await f.product("DISH", null, 107); const saved = await recipe(f, "DISH", 1, { ING: 2 });
  const state = async () => { const { result } = await foodCost(f, saved.id); return [result.status, result.netRevenue, result.foodCostPercent]; };
  const set = (table: string, change: string, sku?: string) => query(`UPDATE ${table} SET ${change} WHERE tenant_id=$1${sku ? ` AND sku='${sku}'` : ""}`, [f.tenant]);
  assert.deepEqual(await state(), ["COMPLETE", 100, 20]);
  await set("bms_products", "cost_price=NULL", "ING"); assert.deepEqual(await state(), ["COST_UNKNOWN", 100, null]);
  await set("bms_products", "cost_price=0", "ING"); assert.deepEqual(await state(), ["COMPLETE", 100, 0], "0 is what the shop typed, so it is an answer");
  await set("bms_products", "cost_price=10", "ING"); await set("bms_products", "price=0", "DISH"); assert.deepEqual(await state(), ["PRICE_UNKNOWN", null, null]);
  await set("bms_products", "price=107,active=FALSE", "DISH"); assert.deepEqual(await state(), ["COMPLETE", 100, 20], "a draft is costed before it is sold");
  await set("bms_products", "vat_category='UNKNOWN'", "DISH"); assert.deepEqual(await state(), ["VAT_UNKNOWN", null, null]);
  await set("bms_products", "vat_category='N'", "DISH"); assert.deepEqual(await state(), ["COMPLETE", 107, 18.69]);
  await set("bms_store_profile", "vat_registered=FALSE"); await set("bms_products", "vat_category='UNKNOWN'", "DISH"); assert.deepEqual(await state(), ["COMPLETE", 107, 18.69]);
  await set("bms_store_profile", "vat_registered=TRUE,price_includes_vat=FALSE"); await set("bms_products", "vat_category='V'", "DISH"); assert.deepEqual(await state(), ["COMPLETE", 107, 18.69], "VAT is added on top");
}));

test("a branch average is unknown until it is valued, and changes with the next delivery", async () => withCostingFixture(async (f) => {
  await enable(f, "RECIPE"); await f.product("ING", 10); await f.product("DISH", null, 107); const saved = await recipe(f, "DISH", 1, { ING: 2 }); await setStock(f, "ING", 100);
  const [a, b] = f.locations, percent = async (branch: string) => (await foodCost(f, saved.id, branch)).result.foodCostPercent;
  assert.equal(await percent(a), null, "stock without a confirmed value never borrows the catalog cost");
  await confirmValue(f, "ING", "1000", a); await confirmValue(f, "ING", "3000", b);
  assert.deepEqual([await percent(a), await percent(b)], [20, 60]);
  await receive(f, "ING", 100, 20, a); assert.equal(await percent(a), 30, "(1,000 + 2,000) ÷ 200 = 15 each");
  assert.equal((await foodCost(f, saved.id)).result.foodCostPercent, 20, "the shared cost is a separate basis and did not move");
}));

test("however ingredients arrive or leave, quantity, value and movements stay equal", async () => withCostingFixture(async (f) => {
  await enable(f, "RECIPE", "WASTAGE"); await f.product("ING", 2); await f.product("DISH", null, 50); await setStock(f, "ING", 0); await recipe(f, "DISH", 1, { ING: 3 });
  const [a, b] = f.locations;
  const check = async (qty: number, value: string | null, step: string, branch = a) => { const row = await valueAt(f, "ING", branch);
    assert.deepEqual([await stockAt(f, "ING", branch), Number(row.qty), row.value == null ? null : Number(row.value).toFixed(2)], [qty, qty, value], step); };
  await receive(f, "ING", 100, 2); await check(100, "200.00", "purchase");
  await receive(f, "ING", 50, 5); await check(150, "450.00", "second price: average 3.00");
  await f.sale("DISH", 10, a, 50); await check(120, "360.00", "10 plates × 3");
  await recordInventoryWastage({ tenantId: f.tenant, locationId: a, productSku: "ING", size: "BASE", qty: 20, reason: "FAKE", actorUserId: f.actor }); await check(100, "300.00", "waste");
  const made: any = await createStockTransfer({ tenantId: f.tenant, fromLocationId: a, toLocationId: b, createdBy: f.actor, items: [{ sku: "ING", size: "BASE", qty: 40 }] } as any); assert.equal(made.status, "CREATED", JSON.stringify(made));
  const move = { tenantId: f.tenant, transferId: made.transferId, actorUserId: f.actor };
  assert.equal((await sendStockTransfer(move as any)).status, "OK"); assert.equal((await receiveStockTransfer(move as any)).status, "OK");
  await check(60, "180.00", "transfer out"); await check(40, "120.00", "transfer in", b);
  const made2: any = await createStockCount({ tenantId: f.tenant, locationId: a, createdBy: f.actor, idempotencyKey: randomUUID() } as any), countId = made2.countId;
  assert.equal((await recordCountItem({ tenantId: f.tenant, countId, sku: "ING", size: "BASE", countedQty: 50, actorUserId: f.actor } as any)).status, "OK");
  assert.equal((await applyStockCount({ tenantId: f.tenant, countId, actorUserId: f.actor } as any)).status, "APPLIED"); await check(50, "150.00", "count found 10 fewer");
  await adjustStock(f.tenant, "ING", "BASE", -10, "FAKE", f.actor, f.actor, a); await check(40, "120.00", "adjusted down");
  // Extra stock with no receipt has no price: the balance is unknown until someone confirms it.
  await adjustStock(f.tenant, "ING", "BASE", 10, "FAKE", f.actor, f.actor, a); await check(50, null, "adjusted up");
  await confirmValue(f, "ING", "150"); await check(50, "150.00", "confirmed");
  await f.sale("DISH", 1, a, 50); await check(47, "141.00", "sold again at 3.00");
}));

test("the same dish takes the same stock, price and cost through every kind of bill", async () => withCostingFixture(async (f) => {
  await enable(f, "RECIPE"); await f.product("ING", 10); await f.product("DISH", null, 107); await setStock(f, "ING", 100); await recipe(f, "DISH", 1, { ING: 3 });
  await query("INSERT INTO bms_product_sales_surfaces(tenant_id,product_sku,surface) VALUES($1,'DISH','ONLINE_ORDER')", [f.tenant]);
  await query("UPDATE bms_store_profile SET business_archetype='restaurant' WHERE tenant_id=$1", [f.tenant]);
  const reg = await f.register(), at = { tenantId: f.tenant, locationId: f.location, deviceId: reg.device, shiftId: reg.shift, actorUserId: f.actor };
  const used = async (work: () => Promise<string>) => { const before = await stockAt(f, "ING"), order = await work(); return { took: before - await stockAt(f, "ING"), ...await lineOf(f, order) }; };
  const pos = (extra: object = {}) => async () => { const sold: any = await recordPosSale({ tenantId: f.tenant, deviceId: reg.device, shiftId: reg.shift, cashierUserId: f.actor, idempotencyKey: randomUUID(),
    lines: [{ sku: "DISH", size: "BASE", packQty: 2 }], payments: [{ method: "CASH", amount: 214, cashTendered: 214 }], ...extra } as any); assert.equal(sold.status, "SOLD", JSON.stringify(sold)); return sold.orderId; };
  const table = async () => { const check = await openBill(f, at); await addRestaurantCheckItem({ ...at, checkId: check.id, sku: "DISH", size: "BASE", packQty: 2, packCode: "BASE", modifierCodes: [] } as any);
    assert.equal((await sendRestaurantKitchenRound({ ...at, checkId: check.id } as any)).status, "SENT"); const due = (await getRestaurantCheck(f.tenant, check.id))!.amountDue;
    const paid: any = await settleRestaurantCheck({ ...at, checkId: check.id, payments: [{ method: "CASH", amount: due, cashTendered: due }] } as any); assert.equal(paid.status, "SOLD", JSON.stringify(paid)); return paid.orderId; };
  const same = { took: 6, qty: 2, amount: "214.00", cost: "60.00" };
  assert.deepEqual(await used(pos()), same, "retail register"); assert.deepEqual(await used(pos({ salesSurface: "RESTAURANT_POS" })), same, "restaurant takeaway"); assert.deepEqual(await used(table), same, "table");
  for (const channel of ["web", "line"]) { const order: any = await createOrder({ tenantId: f.tenant, channel, customerRef: "FAKE", locationId: f.location, fulfillmentType: "PICKUP", items: [{ sku: "DISH", size: "BASE", qty: 2 }] } as any);
    assert.equal(order.status, "CREATED", JSON.stringify(order)); const line = await lineOf(f, order.orderId); assert.deepEqual({ qty: line.qty, amount: line.amount, cost: line.cost }, { qty: 2, amount: "214.00", cost: "60.00" }, channel);
    assert.equal(Number((await query("SELECT SUM(qty) AS qty FROM bms_order_stock_lines WHERE tenant_id=$1 AND order_id=$2", [f.tenant, order.orderId])).rows[0].qty), 6, `${channel}: reserved ingredients`); }
}));

test("a discount on the bill lowers the revenue food cost is judged by, not the ingredients", async () => withCostingFixture(async (f) => {
  await enable(f, "RECIPE"); await f.product("ING", 10); await f.product("DISH", null, 100); await recipe(f, "DISH", 1, { ING: 4 }); await query("UPDATE bms_store_profile SET vat_registered=FALSE WHERE tenant_id=$1", [f.tenant]);
  const reg = await f.register(), sold: any = await recordPosSale({ tenantId: f.tenant, deviceId: reg.device, shiftId: reg.shift, cashierUserId: f.actor, idempotencyKey: randomUUID(), manualDiscount: 20, discountApprovedBy: f.approver, discountReason: "FAKE",
    lines: [{ sku: "DISH", size: "BASE", packQty: 1 }], payments: [{ method: "CASH", amount: 80, cashTendered: 80 }] } as any);
  assert.equal(sold.status, "SOLD", JSON.stringify(sold)); const { from, to } = month(f), profit = await getProfitSummary(f.tenant, from, to);
  assert.deepEqual([profit.revenue, profit.cost, profit.profit], [80, 40, 40]);
}));

test("switching the Recipe capability off stops new edits, not dishes already on the menu", async () => withCostingFixture(async (f) => {
  await enable(f, "RECIPE"); await f.product("ING", 10); await f.product("DISH", null, 100); await setStock(f, "ING", 50); await recipe(f, "DISH", 1, { ING: 3 });
  const reg = await f.register(), at = { tenantId: f.tenant, locationId: f.location, deviceId: reg.device, shiftId: reg.shift, actorUserId: f.actor };
  const check = await openBill(f, at); await addRestaurantCheckItem({ ...at, checkId: check.id, sku: "DISH", size: "BASE", packQty: 1, packCode: "BASE", modifierCodes: [] } as any);
  assert.equal((await sendRestaurantKitchenRound({ ...at, checkId: check.id } as any)).status, "SENT");
  await upsertStoreCapability(f.tenant, { capability: "RECIPE", enabled: false }, f.actor);
  const due = (await getRestaurantCheck(f.tenant, check.id))!.amountDue, paid: any = await settleRestaurantCheck({ ...at, checkId: check.id, payments: [{ method: "CASH", amount: due, cashTendered: due }] } as any);
  assert.equal(paid.status, "SOLD", JSON.stringify(paid)); assert.equal(await stockAt(f, "ING"), 47);
  const next: any = await recordPosSale({ tenantId: f.tenant, deviceId: reg.device, shiftId: reg.shift, cashierUserId: f.actor, idempotencyKey: randomUUID(), lines: [{ sku: "DISH", size: "BASE", packQty: 1 }], payments: [{ method: "CASH", amount: 100, cashTendered: 100 }] } as any);
  // Either answer keeps the books right; selling without deducting would not.
  assert.equal(await stockAt(f, "ING"), next.status === "SOLD" ? 44 : 47, JSON.stringify(next));
}));

test("a sale at 23:59 belongs to that Thai day and month, and an empty month is complete", async () => withCostingFixture(async (f) => {
  await enable(f, "RECIPE"); await f.product("ING", 10); await f.product("DISH", null, 107); await recipe(f, "DISH", 1, { ING: 3 });
  const late = await f.sale("DISH", 1), early = await f.sale("DISH", 1);
  for (const [order, moment] of [[late.orderId, "2026-10-31T23:59:59+07:00"], [early.orderId, "2026-11-01T00:00:00+07:00"]]) await query("UPDATE bms_orders SET paid_at=$3,created_at=$3 WHERE tenant_id=$1 AND id=$2", [f.tenant, order, moment]);
  const day = async (from: string, to = from) => (await getProfitSummary(f.tenant, from, to)).revenue;
  assert.deepEqual([await day("2026-10-31"), await day("2026-11-01"), await day("2026-10-01", "2026-10-31"), await day("2026-11-01", "2026-11-30")], [107, 107, 107, 107]);
  const empty = await getNetProfitReport(f.tenant, f.actor, "2026-08", true); assert.deepEqual([empty.totals.complete, empty.totals.netRevenue, empty.totals.netCost], [true, "0.00", "0.00"], JSON.stringify(empty.totals)); assert.equal((await getProfitSummary(f.tenant, "2026-08-01", "2026-08-31")).revenue, 0);
}));

test("two people switching on different versions leave exactly one in use, and reordering is not an edit", async () => withCostingFixture(async (f) => {
  await enable(f, "RECIPE"); for (const sku of ["A", "B"]) await f.product(sku, 1); await f.product("DISH", null, 50);
  const versions = []; for (const qty of [1, 2, 3, 4]) versions.push(await recipe(f, "DISH", 1, { A: qty, B: 1 }, { active: false }));
  const got = await Promise.allSettled(versions.map((version, i) => recipe(f, "DISH", 1, { A: i + 1, B: 1 }, { id: version.id, active: true })));
  assert.ok(got.some((one) => one.status === "fulfilled")); assert.deepEqual(got.filter((one) => one.status === "rejected").map((one: any) => String(one.reason?.code ?? one.reason)), [], "nobody meets a database error");
  const rows = async () => (await query("SELECT id,version,active FROM bms_product_recipes WHERE tenant_id=$1 AND product_sku='DISH' ORDER BY version", [f.tenant])).rows;
  const kept = await rows(); assert.equal(kept.filter((row: any) => row.active).length, 1); assert.equal(kept.length, 4);
  const active = kept.find((row: any) => row.active), index = versions.findIndex((version) => version.id === active.id);
  assert.equal((await recipe(f, "DISH", 1, { B: 1, A: index + 1 }, { id: active.id })).id, active.id); assert.equal((await rows()).length, 4);
}));

test("yield and Q-Factor keep their value when a screen omits them and clear only when told to", async () => withCostingFixture(async (f) => {
  await enable(f, "RECIPE"); await f.product("A", 10); await f.product("DISH", null, 107);
  const save = (id: string | undefined, item: object, extra: object = {}) => upsertProductRecipe(f.tenant, { ...(id ? { id } : {}), productSku: "DISH", size: "BASE", outputQty: 1, active: true, directItems: [{ sku: "A", size: "BASE", qty: 3, ...item }], ...extra } as any, f.actor);
  const seen = async (id: string) => { const { estimate, result } = await foodCost(f, id); return [estimate.foodUnitCost, result.foodCostPercent]; };
  const q = { costAssumptions: { qFactor: { percent: 5, source: "FAKE" } } };
  let saved: any = await save(undefined, { yieldPercent: 80 }, q); assert.deepEqual(await seen(saved.id), [31.5, 31.5]); assert.equal(saved.directItems[0].yieldPercent, 80);
  saved = await save(saved.id, { qty: 4 }); assert.equal(saved.directItems[0].yieldPercent, 80); assert.deepEqual(await seen(saved.id), [42, 42], "an older screen that does not know Q-Factor keeps it");
  saved = await save(saved.id, { qty: 4, yieldPercent: null }, { costAssumptions: null }); assert.equal(saved.directItems[0].yieldPercent ?? null, null); assert.deepEqual(await seen(saved.id), [40, 40]);
  for (const percent of [0.01, 33.33, 99.99, 100]) { saved = await save(saved.id, { yieldPercent: percent }); assert.equal(saved.directItems[0].yieldPercent, percent); assert.equal((await seen(saved.id))[0], 30, "yield explains the quantity; it never changes the cost"); }
  for (const percent of [0, -1, 100.01, 33.333, NaN, "80"]) await assert.rejects(save(saved.id, { yieldPercent: percent }), `yield ${percent}`);
}));

test("eight levels of sub-recipes cost and deduct exactly; the ninth is refused in plain words", async () => withCostingFixture(async (f) => {
  await enable(f, "RECIPE"); await f.product("ING", 1); await setStock(f, "ING", 1000);
  let child: any = null; const make = async (level: number) => { const sku = `L${level}`; await f.product(sku, null, 1000);
    return upsertProductRecipe(f.tenant, { productSku: sku, size: "BASE", outputQty: 1, active: true, directItems: child ? [] : [{ sku: "ING", size: "BASE", qty: 1 }], subrecipes: child ? [{ recipeId: child.id, qty: 2 }] : [] } as any, f.actor); };
  let deepest = 0, refused = "";
  for (let level = 0; level < 12; level++) { try { child = await make(level); deepest = level; } catch (error: any) { refused = error.message; break; } }
  assert.match(refused, /8 ระดับ/); assert.ok(deepest >= 7, `stopped at ${deepest}`);
  const expected = 2 ** deepest; assert.equal((await foodCost(f, child.id)).estimate.foodUnitCost, expected);
  await f.sale(`L${deepest}`, 1, f.location, 1000); assert.equal(await stockAt(f, "ING"), 1000 - expected);
}));

test("who may read costs, change recipes or value stock is decided on the server", async () => withCostingFixture(async (f) => {
  await enable(f, "RECIPE"); await f.product("ING", 10); await f.product("DISH", null, 107); const saved = await recipe(f, "DISH", 1, { ING: 2 }), { from, to } = month(f);
  const Q: any = { ...bmsStockCapabilityResolvers.Query, ...bmsRestaurantCostingResolvers.Query }, M: any = { ...bmsStockCapabilityResolvers.Mutation, ...bmsRestaurantCostingResolvers.Mutation };
  const publish = { plan: { recipeId: saved.id }, scenarioIndex: 0, mode: "BASE", quantity: 1 };
  const doors: Array<[string, (ctx: any) => Promise<unknown>, string[]]> = [
    ["read recipes", (ctx) => Q.bmsProductRecipes(null, { productSku: "DISH" }, ctx), ["product.view"]],
    ["read food cost", (ctx) => Q.bmsRecipeCostEstimate(null, { recipeId: saved.id }, ctx), ["product.view"]],
    ["read average cost", (ctx) => Q.bmsRecipeCostEstimate(null, { recipeId: saved.id, costBasis: "WEIGHTED_AVERAGE", locationId: f.location }, ctx), ["product.view", "report.view"]],
    ["read stock value", (ctx) => Q.bmsInventoryValuation(null, { locationId: f.location }, ctx), ["product.view", "report.view"]],
    ["read menu profit", (ctx) => Q.bmsRestaurantMenuActual(null, { input: { from, to } }, ctx), ["product.view", "report.view", "tax.document.view"]],
    ["preview a price", (ctx) => Q.bmsPreviewPricePublication(null, { input: publish }, ctx), ["product.edit", "report.view"]],
    ["save a recipe", (ctx) => M.bmsUpsertProductRecipe(null, { input: { productSku: "DISH", size: "BASE", outputQty: 1, items: [{ sku: "ING", size: "BASE", qty: 2 }] } }, ctx), ["product.edit"]],
    ["import a file", (ctx) => M.bmsImportRecipeWorkbook(null, { cells: [], commit: false }, ctx), ["product.edit"]],
    ["confirm stock value", (ctx) => M.bmsConfirmInventoryValue(null, { input: {} }, ctx), ["inventory.count.apply", "report.view"]],
    ["publish a price", (ctx) => M.bmsPublishPricePlan(null, { input: publish, review: {} }, ctx), ["product.edit", "report.view"]],
  ];
  const denied = async (work: Promise<unknown>) => work.then(() => false, (error: any) => ["FORBIDDEN", "UNAUTHENTICATED"].includes(error?.extensions?.code) || /ไม่มีสิทธิ์|Forbidden|Unauth|login/i.test(String(error?.message)));
  const roles: Record<string, string[]> = {};
  // A new shop starts with the default shop's role permissions (signup.ts).
  await query("INSERT INTO bms_role_permissions(tenant_id,role_id,permission) SELECT $1,role_id,permission FROM bms_role_permissions WHERE tenant_id='11111111-1111-1111-1111-111111111111' ON CONFLICT DO NOTHING", [f.tenant]);
  for (const role of ["Administrator", "Manager", "Sales", "Warehouse", "Cashier"]) {
    const row = (await query("SELECT id FROM roles WHERE name=$1 ORDER BY id LIMIT 1", [role])).rows[0]; if (!row) continue;
    await query("UPDATE users SET role=$2,role_id=$3 WHERE id=$1", [f.actor, role, row.id]);
    const held = new Set((await query("SELECT permission FROM bms_role_permissions WHERE tenant_id=$1 AND role_id=$2", [f.tenant, row.id])).rows.map((r: any) => r.permission)); roles[role] = [];
    for (const [name, open, needs] of doors) { const refused = await denied(open(f.ctx(role)));
      if (!refused) roles[role].push(name);
      if (role !== "Administrator") assert.equal(refused, !needs.every((permission) => held.has(permission)), `${role}: ${name}`); }
  }
  assert.equal(roles.Administrator.length, doors.length, "the owner can do everything");
  await query("UPDATE users SET role='Administrator',role_id=(SELECT id FROM roles WHERE name='Administrator' ORDER BY id LIMIT 1) WHERE id=$1", [f.actor]);
  for (const [name, open] of doors) assert.ok(await denied(open({ scope: "admin", admin: null })), `signed out: ${name}`);
  await withCostingFixture(async (other) => {
    assert.deepEqual(await Q.bmsProductRecipes(null, { productSku: "DISH" }, other.ctx()), [], "another shop sees no recipe");
    assert.equal(await Q.bmsRecipeCostEstimate(null, { recipeId: saved.id }, other.ctx()), await Q.bmsRecipeCostEstimate(null, { recipeId: randomUUID() }, other.ctx()), "a foreign id answers like one that does not exist");
    assert.ok(await denied(Q.bmsInventoryValuation(null, { locationId: f.location }, other.ctx())));
  });
  await query("INSERT INTO bms_user_allowed_locations(tenant_id,user_id,location_id) VALUES($1,$2,$3)", [f.tenant, f.actor, f.locations[1]]);
  assert.ok(await denied(Q.bmsInventoryValuation(null, { locationId: f.location }, f.ctx())), "a branch-limited manager cannot open the other branch"); assert.equal((await Q.bmsInventoryValuation(null, { locationId: f.locations[1] }, f.ctx())).status, "OK");
}));

test("options add, remove or keep ingredients, and a required group is checked by the server", async () => withCostingFixture(async (f) => {
  await enable(f, "RECIPE", "MODIFIER"); await f.product("RICE", 1); await f.product("EGG", 5); await f.product("DISH", null, 50); await setStock(f, "RICE", 100); await setStock(f, "EGG", 10); await recipe(f, "DISH", 1, { RICE: 4 });
  const option = (code: string, priceDelta: number, items: Array<[string, number]>, group: object = {}) => upsertProductModifier(f.tenant, { productSku: "DISH", size: "BASE", code, name: code, priceDelta, ...group,
    items: items.map(([sku, qtyDelta]) => ({ sku, size: "BASE", qtyDelta })) } as any, f.actor);
  await option("EGG", 10, [["EGG", 1]]); await option("LESS", 0, [["RICE", -3]]); await option("NONE", 0, [["RICE", -5]]); const spicy = await option("SPICY", 0, []);
  const reg = await f.register(), sell = (codes: string[], amount: number, packQty = 1) => recordPosSale({ tenantId: f.tenant, deviceId: reg.device, shiftId: reg.shift, cashierUserId: f.actor, idempotencyKey: randomUUID(),
    lines: [{ sku: "DISH", size: "BASE", packQty, modifierCodes: codes }], payments: [{ method: "CASH", amount, cashTendered: amount }] } as any) as Promise<any>;
  const used = async (codes: string[], amount: number, packQty = 1) => { const before = [await stockAt(f, "RICE"), await stockAt(f, "EGG")], sold = await sell(codes, amount, packQty); assert.equal(sold.status, "SOLD", JSON.stringify(sold));
    return [before[0] - await stockAt(f, "RICE"), before[1] - await stockAt(f, "EGG"), Number((await lineOf(f, sold.orderId)).cost)]; };
  assert.deepEqual(await used([], 50), [4, 0, 4]); assert.deepEqual(await used(["EGG"], 120, 2), [8, 2, 18]); assert.deepEqual(await used(["LESS", "SPICY"], 50), [1, 0, 1]);
  const nothing = await sell(["NONE"], 50); assert.notEqual(nothing.status, "SOLD", "a dish cannot use less than nothing"); assert.deepEqual([await stockAt(f, "RICE"), await stockAt(f, "EGG")], [87, 8]);
  await option("HOT", 0, [], { groupCode: "HEAT", groupName: "FAKE ความเผ็ด", selectionType: "SINGLE", minSelect: 1 }); await option("MILD", 0, [], { groupCode: "HEAT", groupName: "FAKE ความเผ็ด", selectionType: "SINGLE", minSelect: 1 });
  for (const codes of [[], ["HOT", "MILD"]]) { const refused = await sell(codes, 50); assert.notEqual(refused.status, "SOLD"); assert.match(JSON.stringify(refused), /FAKE ความเผ็ด/); }
  assert.equal((await sell(["HOT"], 50)).status, "SOLD");
  // Switched off while the cashier still has it in the basket.
  await upsertProductModifier(f.tenant, { id: (spicy as any).id, productSku: "DISH", size: "BASE", code: "SPICY", name: "SPICY", active: false, items: [] } as any, f.actor);
  const stale = await sell(["HOT", "SPICY"], 50); assert.notEqual(stale.status, "SOLD"); assert.match(JSON.stringify(stale), /SPICY/); assert.equal(await stockAt(f, "RICE"), 83);
}));

test("the reference dishes give the workbook figures in both branches", async () => withCostingFixture(async (f) => {
  await enable(f, "RECIPE"); const [a, b] = f.locations;
  const set = (change: string) => query(`UPDATE bms_store_profile SET ${change} WHERE tenant_id=$1`, [f.tenant]);
  // sku, plates per batch, ingredient cost per batch, price, VAT, food cost each, net price, %
  const dishes = [["A1", 1, 48.52, 139, "NONE", 50.95, 139, 36.65], ["A2", 1, 48.52, 139, "INCLUSIVE", 50.95, 129.91, 39.22], ["A3", 1, 48.52, 139, "EXCLUSIVE", 50.95, 139, 36.65],
    ["C", 20, 405, 59, "INCLUSIVE", 20.86, 55.14, 37.83], ["D", 20, 360, 59, "INCLUSIVE", 18.54, 55.14, 33.62]] as const;
  for (const [sku, plates, batch, price, vat, unit, net, percent] of dishes) {
    await f.product(`ING-${sku}`, batch); await f.product(sku, null, price); const saved = await recipe(f, sku, plates, { [`ING-${sku}`]: 1 }, { costAssumptions: { qFactor: { percent: sku === "C" || sku === "D" ? 3 : 5, source: "FAKE" } } });
    await set(vat === "NONE" ? "vat_registered=FALSE" : `vat_registered=TRUE,vat_rate=7,price_includes_vat=${vat === "INCLUSIVE"}`);
    for (const branch of [a, b]) { await query("UPDATE bms_inventory SET current_stock=10 WHERE tenant_id=$1 AND product_sku=$2", [f.tenant, `ING-${sku}`]); await confirmValue(f, `ING-${sku}`, (batch * 10).toFixed(2), branch);
      const { estimate, result } = await foodCost(f, saved.id, branch); assert.deepEqual([estimate.foodUnitCost, result.netRevenue, result.foodCostPercent], [unit, net, percent], `${sku} ${branch === a ? "first" : "second"} branch`); }
  }
}));

test("one day's sales read the same on the shift report, dashboards, saved report and assistant", async () => withCostingFixture(async (f) => {
  await enable(f, "RECIPE"); await f.product("ING", 10); await f.product("DISH", null, 107); await setStock(f, "ING", 100); await confirmValue(f, "ING", "1000"); await recipe(f, "DISH", 1, { ING: 3 });
  const { today } = (await query("SELECT (now() AT TIME ZONE 'Asia/Bangkok')::date::text AS today")).rows[0], sold = [await f.sale("DISH", 2), await f.sale("DISH", 1)];
  const shifts = await Promise.all([...new Set(sold.map((sale) => sale.shift))].map((shift) => getPosShiftReport(f.tenant, shift))), profit = await getProfitSummary(f.tenant, today, today), sales = await getSalesSummary(f.tenant, today, today);
  assert.equal(shifts.reduce((sum, shift) => sum + shift!.salesTotal, 0), 321); assert.equal(shifts.reduce((sum, shift) => sum + shift!.billCount, 0), 2);
  assert.deepEqual([profit.cost, Number((profit.revenue - profit.cost).toFixed(2)), profit.profit], [90, 231, 231]);
  assert.match(profit.disclaimer, /ต้นทุนราคากลาง.*ต้นทุนเฉลี่ยซื้อจริง/, "two cost bases on one page are named");
  const told: any = await getSalesDiagnostic(f.tenant, "PROFIT", today, today, null); const saved = JSON.stringify(buildProfitReportDoc({ summary: profit } as any));
  assert.ok(JSON.stringify(sales).includes("321")); assert.match(JSON.stringify(told), /231/); assert.match(JSON.stringify(told), /\b90\b/); assert.match(saved, /321/); assert.match(saved, /231/);
  const menu = await getRestaurantMenuActual(f.tenant, f.actor, month(f)), net = await getNetProfitReport(f.tenant, f.actor, f.month, true);
  // Shops see VAT-free revenue where profit after costs is judged, and say so by name.
  assert.deepEqual([Number(menu.rows[0].units), Number(menu.rows[0].cost)], [3, 90]); assert.deepEqual([net.totals.netRevenue, net.totals.netCost], ["300.00", "90.00"]);
}));
