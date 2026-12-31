/** Recipe → sale → return → stock value → report on real PostgreSQL, against numbers worked out without BMS code. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { query } from "../apps/web/lib/db.ts";
import { createPosTranslator } from "../apps/web/i18n/posClient.ts";
import { describePosFailure } from "../apps/web/lib/pos/failureMessage.ts";
import { confirmInventoryValue, inventoryValuation } from "../apps/web/lib/bms/inventoryValuation.ts";
import { cancelOrder } from "../apps/web/lib/bms/orders.ts";
import { partiallyReturnPosSale, recordPosSale, voidPosSale } from "../apps/web/lib/bms/pos.ts";
import { getProductReadiness } from "../apps/web/lib/bms/productConfiguration.ts";
import { upsertProductModifier, upsertProductRecipe } from "../apps/web/lib/bms/productRecipes.ts";
import { createPurchaseOrder, receivePurchaseOrder } from "../apps/web/lib/bms/purchase.ts";
import { getRecipeCostEstimate } from "../apps/web/lib/bms/recipeCostEstimates.ts";
import { getRestaurantMenuActual } from "../apps/web/lib/bms/restaurantMenuActual.ts";
import { addRestaurantCheckItem, getRestaurantCheck, openRestaurantCheck, sendRestaurantKitchenRound, settleRestaurantCheck } from "../apps/web/lib/bms/restaurantPos.ts";
import { recordInventoryWastage } from "../apps/web/lib/bms/wastage.ts";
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
const thai = createPosTranslator("th"), english = createPosTranslator("en");

test("a batch that does not divide evenly is refused with the dish, the ingredient and the quantity that works", async () => withCostingFixture(async (f) => {
  await enable(f, "RECIPE"); await f.product("PORK", 0.15); await f.product("EGG", 4.5); await f.product("SOUP", null, 59);
  await recipe(f, "SOUP", 20, { PORK: 1500, EGG: 30 });
  const refused: any = await trySale(f, "SOUP", 1, 59);
  assert.equal(refused.status, "PAYMENT_FAILED");
  assert.match(refused.reason, /SOUP: ต้องขายครั้งละ 2 .*EGG/); assert.doesNotMatch(refused.reason, /RECIPE_|PORK/);
  assert.match(describePosFailure(refused, english), /^SOUP: sell 2 at a time.*EGG/);
  assert.deepEqual(await stockOf(f, "EGG"), { current_stock: 1000, reserved_stock: 0 });
  await sell(f, "SOUP", 2, 118);
  assert.equal((await stockOf(f, "EGG")).current_stock, 997); assert.equal((await stockOf(f, "PORK")).current_stock, 850);
  const ready = await getProductReadiness(f.tenant, "SOUP");
  assert.equal(ready.ready, true); assert.match(ready.warnings.find((w) => w.code === "RECIPE_UNEVEN_OUTPUT")!.message, /EGG.*ครั้งละ 2/);
}));

test("options that a recipe cannot supply are explained in both languages, and nothing is sold", async () => withCostingFixture(async (f) => {
  await enable(f, "RECIPE", "MODIFIER"); await f.product("RICE", 1); await f.product("EGG", 5); await f.product("MENU", null, 100);
  await recipe(f, "MENU", 1, { RICE: 2 });
  const option = (code: string, qtyDelta: number, sku = "RICE", patch = {}) => upsertProductModifier(f.tenant, { productSku: "MENU", size: "BASE", code, name: code, priceDelta: 10, items: [{ sku, size: "BASE", qtyDelta }], ...patch }, f.actor);
  await option("NORICE", -2); await option("LESS", -3); await option("EGG", 1, "EGG");
  for (const [codes, code] of [[["NORICE"], "RECIPE_INVALID_CONSUMPTION"], [["LESS"], "MODIFIER_NEGATIVE_CONSUMPTION"], [["GONE"], "MODIFIER_NOT_FOUND"]] as const) {
    const refused: any = await trySale(f, "MENU", 1, 110, [...codes]);
    assert.equal(refused.code, code, JSON.stringify(refused));
    for (const text of [refused.reason, describePosFailure(refused, thai), describePosFailure(refused, english)]) { assert.match(text, /^MENU:/); assert.doesNotMatch(text, /_CONSUMPTION|_NOT_FOUND|\{v\d\}/); }
    assert.match(describePosFailure(refused, english), /option/);
  }
  // Taking the only ingredient out works again as soon as another one is added.
  await sell(f, "MENU", 1, 120, ["NORICE", "EGG"]);
  assert.equal((await stockOf(f, "RICE")).current_stock, 1000); assert.equal((await stockOf(f, "EGG")).current_stock, 999);
  // The same option twice is one option: one price and one egg.
  assert.deepEqual(await costOf(f, await sell(f, "MENU", 1, 110, ["EGG", "egg"])), { cost: "7.00", amount: "110.00" });
  assert.equal((await stockOf(f, "EGG")).current_stock, 998);
  await option("MILD", 1, "RICE", { groupCode: "HEAT", groupName: "ความเผ็ด", selectionType: "SINGLE", minSelect: 1 });
  const needed: any = await trySale(f, "MENU", 1, 100);
  assert.equal(needed.status, "INVALID_ITEM"); assert.match(describePosFailure(needed, thai), /MENU: ต้องเลือก “ความเผ็ด” อย่างน้อย 1/);
}));

test("a recipe saved for later leaves the product counted directly; switching it on changes the deduction", async () => withCostingFixture(async (f) => {
  await enable(f, "RECIPE"); await f.product("ING", 1); await f.product("LIVE", 10); await f.product("DRAFT", 10);
  await query("UPDATE bms_products SET active=FALSE WHERE tenant_id=$1 AND sku='DRAFT'", [f.tenant]);
  const policy = async (sku: string) => (await query("SELECT stock_policy FROM bms_product_stock_policies WHERE tenant_id=$1 AND product_sku=$2", [f.tenant, sku])).rows[0]?.stock_policy ?? "DIRECT";
  const draft = await recipe(f, "DRAFT", 1, { ING: 2 }, { active: false }), live = await recipe(f, "LIVE", 1, { ING: 2 }, { active: false });
  assert.equal(await policy("DRAFT"), "DIRECT"); assert.equal(await policy("LIVE"), "DIRECT");
  await sell(f, "LIVE", 1, 107);
  assert.equal((await stockOf(f, "LIVE")).current_stock, 999); assert.equal((await stockOf(f, "ING")).current_stock, 1000);
  await upsertProductRecipe(f.tenant, { id: live.id, productSku: "LIVE", size: "BASE", active: true } as any, f.actor);
  await sell(f, "LIVE", 1, 107);
  assert.equal(await policy("LIVE"), "RECIPE"); assert.equal((await stockOf(f, "LIVE")).current_stock, 999); assert.equal((await stockOf(f, "ING")).current_stock, 998);
  // Once in use, switching the only recipe off must still be refused rather than leave an unsellable dish.
  await assert.rejects(upsertProductRecipe(f.tenant, { id: live.id, productSku: "LIVE", size: "BASE", active: false } as any, f.actor), /ยังไม่มีสูตรที่เปิดใช้/);
  await upsertProductRecipe(f.tenant, { id: draft.id, productSku: "DRAFT", size: "BASE", active: true } as any, f.actor);
  assert.equal(await policy("DRAFT"), "RECIPE");
}));

test("the menu report names what leaves the month incomplete, and the rest can still be grouped", async () => withCostingFixture(async (f) => {
  await enable(f, "RECIPE"); await f.product("ING", 1); await f.product("MENU", null); await f.product("WATER", 5); await f.product("LATE", 5);
  await recipe(f, "MENU", 1, { ING: 2 });
  await query("INSERT INTO bms_product_stock_policies(tenant_id,product_sku,stock_policy) VALUES($1,'WATER','NON_STOCK')", [f.tenant]);
  await confirmValue(f, "ING", "1000"); await sell(f, "MENU", 1, 107);
  const complete = await getRestaurantMenuActual(f.tenant, f.actor, month(f));
  assert.equal(complete.complete, true); assert.deepEqual(complete.costGaps, []);
  await sell(f, "WATER", 1, 107); await sell(f, "WATER", 2, 214);
  const late = await sell(f, "LATE", 1, 107); await confirmValue(f, "LATE", "4995");
  const report = await getRestaurantMenuActual(f.tenant, f.actor, month(f));
  assert.equal(report.complete, false); assert.equal(report.totalContribution, null);
  assert.deepEqual(report.costGaps.map((gap: any) => [gap.sku, gap.name, gap.reason, gap.orderCount]), [["WATER", "WATER", "NO_STOCK_MOVEMENT", 2], ["LATE", "LATE", "VALUE_NOT_CONFIRMED", 1]]);
  assert.equal(report.costGaps[1].firstOrderId, late);
  const chosen = await getRestaurantMenuActual(f.tenant, f.actor, { ...month(f), menuSkus: ["MENU"] });
  assert.equal(chosen.complete, true); assert.equal(chosen.rows[0].classification, "STAR"); assert.equal(chosen.rows[0].cost, "2.00");
}));

test("two purchases at different prices, then a sale: weighted average by hand", async () => withCostingFixture(async (f) => {
  // 100 g for 28 baht and 200 g for 62 baht: 90 / 300 = 0.30 a gram. 134 g leave: 40.20, and 166 g stay: 49.80.
  await enable(f, "RECIPE"); await f.product("SHRIMP", 0.31); await f.product("RICE", null, 139); await setStock(f, "SHRIMP", 0);
  await recipe(f, "RICE", 1, { SHRIMP: 134 });
  await receive(f, "SHRIMP", 100, 0.28); await receive(f, "SHRIMP", 200, 0.31);
  assert.equal(Number((await valueOf(f, "SHRIMP")).unitCost), 0.3);
  const order = await sell(f, "RICE", 1, 139), left = await valueOf(f, "SHRIMP");
  assert.deepEqual([left.qty, Number(left.value)], ["166", 49.8]);
  // The bill keeps the catalogue cost of the day (134 × 0.31), the menu report the money actually paid.
  assert.equal((await costOf(f, order)).cost, "41.54");
  assert.equal((await getRestaurantMenuActual(f.tenant, f.actor, month(f))).rows.find((row: any) => row.sku === "RICE")!.cost, "40.20");
  await receive(f, "SHRIMP", 100, 1);
  assert.equal((await giveBack(f, order, 1)).status, "PARTIAL_RETURNED");
  const after = await valueOf(f, "SHRIMP"); // 49.80 + 100 bought at 1 + the original 40.20, not 134 × today's average.
  assert.deepEqual([after.qty, Number(after.value)], ["400", 190]);
}));

test("three plates from 900 g that cost 250: every satang is returned and nothing is left over", async () => withCostingFixture(async (f) => {
  await enable(f, "RECIPE"); await f.product("FISH", 0.28); await f.product("DISH", null, 100); await setStock(f, "FISH", 900);
  await recipe(f, "DISH", 3, { FISH: 900 }); await confirmValue(f, "FISH", "250");
  const order = await sell(f, "DISH", 3, 300);
  assert.deepEqual([(await valueOf(f, "FISH")).qty, Number((await valueOf(f, "FISH")).value)], ["0", 0]);
  const seen: number[] = [];
  for (let i = 0; i < 3; i++) { assert.equal((await giveBack(f, order, 1)).status, "PARTIAL_RETURNED"); seen.push(Number((await valueOf(f, "FISH")).value)); }
  assert.ok(Math.abs(seen[0] - 250 / 3) < 0.000001 && Math.abs(seen[1] - 500 / 3) < 0.000001); assert.equal(seen[2], 250);
  assert.notEqual((await giveBack(f, order, 1)).status, "PARTIAL_RETURNED", "a fourth plate was never sold");
}));

test("a retail bill returns what its own recipe took, whatever the recipe says today", async () => withCostingFixture(async (f) => {
  await enable(f, "RECIPE"); await f.product("ING", 2); await f.product("NEW", 3); await f.product("MENU", null, 100);
  const first = await recipe(f, "MENU", 1, { ING: 5 }); await confirmValue(f, "ING", "2000");
  const order = await sell(f, "MENU", 2, 200);
  await recipe(f, "MENU", 1, { ING: 9, NEW: 1 }, { id: first.id }); await query("UPDATE bms_products SET cost_price=99 WHERE tenant_id=$1 AND sku='ING'", [f.tenant]);
  assert.equal((await costOf(f, order)).cost, "20.00");
  await giveBack(f, order, 1);
  assert.equal((await stockOf(f, "ING")).current_stock, 995); assert.equal((await stockOf(f, "NEW")).current_stock, 1000);
  const next = await sell(f, "MENU", 1, 100);
  assert.equal((await stockOf(f, "ING")).current_stock, 986); assert.equal((await stockOf(f, "NEW")).current_stock, 999);
  const reg = await f.register();
  const voided = await voidPosSale({ tenantId: f.tenant, deviceId: reg.device, shiftId: reg.shift, orderId: next, actorUserId: f.actor, approvedByUserId: f.approver, reason: "[WRONG_ITEM] FAKE", idempotencyKey: randomUUID() });
  assert.equal(voided.status, "VOIDED", JSON.stringify(voided));
  assert.equal((await stockOf(f, "ING")).current_stock, 995); assert.equal((await stockOf(f, "NEW")).current_stock, 1000);
}));

test("a restaurant bill keeps the recipe and cost of the moment it went to the kitchen", async () => withCostingFixture(async (f) => {
  await enable(f, "RECIPE"); await query("UPDATE bms_store_profile SET business_archetype='restaurant' WHERE tenant_id=$1", [f.tenant]);
  await f.product("ING", 2); await f.product("MENU", null, 100);
  const first = await recipe(f, "MENU", 1, { ING: 5 }); await confirmValue(f, "ING", "2000");
  const reg = await f.register(), at = { tenantId: f.tenant, locationId: f.location, deviceId: reg.device, shiftId: reg.shift, actorUserId: f.actor };
  const check = (await openRestaurantCheck({ ...at, tableId: null, serviceMode: "TAKEAWAY", guestCount: 1 } as any))!;
  const add = () => addRestaurantCheckItem({ ...at, checkId: check.id, sku: "MENU", size: "BASE", packQty: 1 } as any);
  const send = async () => assert.equal((await sendRestaurantKitchenRound({ ...at, checkId: check.id })).status, "SENT");
  await add(); await send(); assert.deepEqual(await stockOf(f, "ING"), { current_stock: 1000, reserved_stock: 5 });
  await recipe(f, "MENU", 1, { ING: 8 }, { id: first.id });
  await add(); await send(); assert.deepEqual(await stockOf(f, "ING"), { current_stock: 1000, reserved_stock: 13 });
  await recipe(f, "MENU", 1, { ING: 50 }, { id: first.id }); await query("UPDATE bms_products SET cost_price=99,price=500 WHERE tenant_id=$1 AND sku IN ('ING')", [f.tenant]);
  const due = (await getRestaurantCheck(f.tenant, check.id))!.amountDue;
  const paid = await settleRestaurantCheck({ ...at, checkId: check.id, payments: [{ method: "CASH", amount: due, cashTendered: due }] });
  assert.equal(paid.status, "SOLD", JSON.stringify(paid)); assert.equal(due, 200);
  assert.deepEqual(await stockOf(f, "ING"), { current_stock: 987, reserved_stock: 0 });
  const saved = (await query("SELECT SUM(cost_amount_snapshot)::text AS cost FROM bms_order_items WHERE tenant_id=$1 AND order_id=$2", [f.tenant, (paid as any).orderId])).rows[0];
  assert.equal(saved.cost, "26.00"); assert.equal(Number((await valueOf(f, "ING")).value), 1974);
}));

test("200 random purchases, sales, returns and losses follow an exact ledger", async () => withCostingFixture(async (f) => {
  await enable(f, "RECIPE", "WASTAGE"); await f.product("A", 1); await f.product("B", 2); await f.product("DISH", null, 100);
  await setStock(f, "A", 0); await setStock(f, "B", 0); await recipe(f, "DISH", 2, { A: 6, B: 14 });
  let seed = 20261231; const random = (max: number) => { seed = (seed + 0x6d2b79f5) | 0; let x = Math.imul(seed ^ (seed >>> 15), 1 | seed); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) % max; };
  // Micro-baht at 12 further digits: the ledger never rounds where BMS does.
  const UNIT = 10n ** 18n, book: Record<string, { qty: bigint; value: bigint }> = { A: { qty: 0n, value: 0n }, B: { qty: 0n, value: 0n } };
  const per: Record<string, number> = { A: 3, B: 7 }, sales: Array<{ order: string; left: number; took: Record<string, bigint>; sold: number }> = [], done: Record<string, number> = {};
  for (let step = 0; step < 200; step++) {
    const roll = random(10), sku = random(2) ? "A" : "B", own = book[sku];
    if (roll < 3 || (own.qty < 60n && roll < 6)) {
      const qty = 50 + random(400), cents = 1 + random(900); await receive(f, sku, qty, cents / 100); own.qty += BigInt(qty); own.value += BigInt(qty) * BigInt(cents) * UNIT / 100n; done.buy = (done.buy ?? 0) + 1;
    } else if (roll < 7) {
      const plates = 1 + random(5); if (Object.keys(per).some((key) => book[key].qty < BigInt(per[key] * plates))) continue;
      const took: Record<string, bigint> = {};
      for (const key of Object.keys(per)) { took[key] = book[key].value * BigInt(per[key] * plates) / book[key].qty; book[key].qty -= BigInt(per[key] * plates); book[key].value -= took[key]; }
      sales.push({ order: await sell(f, "DISH", plates, plates * 100), left: plates, took, sold: plates }); done.sell = (done.sell ?? 0) + 1;
    } else if (roll < 9) {
      const sale = sales.filter((row) => row.left)[0]; if (!sale) continue;
      const back = 1 + random(sale.left); assert.equal((await giveBack(f, sale.order, back)).status, "PARTIAL_RETURNED"); sale.left -= back;
      for (const key of Object.keys(per)) { book[key].qty += BigInt(per[key] * back); book[key].value += sale.took[key] * BigInt(back) / BigInt(sale.sold); } done.back = (done.back ?? 0) + 1;
    } else if (own.qty > 5n) {
      const qty = 1 + random(5); await recordInventoryWastage({ tenantId: f.tenant, locationId: f.location, productSku: sku, size: "BASE", qty, reason: "FAKE", actorUserId: f.actor });
      const lost = own.value * BigInt(qty) / own.qty; own.qty -= BigInt(qty); own.value -= lost; done.waste = (done.waste ?? 0) + 1;
    }
  }
  assert.ok(Object.values(done).every((count) => count >= 10) && Object.keys(done).length === 4, JSON.stringify(done));
  for (const sku of ["A", "B"]) { const row = await valueOf(f, sku);
    assert.equal(row.qty, String(book[sku].qty)); assert.ok(Math.abs(Number(row.value) - Number(book[sku].value / 10n ** 9n) / 1e9) < 0.001, `${sku}: ${row.value}`);
    const kept = (await query(`SELECT SUM(CASE WHEN kind IN ('STOCK_IN','RETURN') THEN amount ELSE -amount END)::text AS value,COUNT(*) FILTER (WHERE amount IS NULL)::int AS unknown
      FROM bms_inventory_value_entries WHERE tenant_id=$1 AND product_sku=$2`, [f.tenant, sku])).rows[0];
    assert.equal(kept.unknown, 0); assert.equal(Number(kept.value), Number(row.value), "what came in minus what left is what is there"); }
}));

test("the recipe window names ingredients and matches the workbook answer", async () => withCostingFixture(async (f) => {
  await enable(f, "RECIPE"); for (const [sku, cost] of [["S", 0.31], ["R", 0.02], ["O", 0.12], ["E", 4.5]] as const) await f.product(sku, cost);
  await f.product("MENU", null, 139);
  const saved = await recipe(f, "MENU", 1, { S: 100, R: 200, O: 71, E: 1 }, { costAssumptions: { labor: null, electricity: null, gas: null, qFactor: { percent: 5, source: "FAKE" } } });
  const cost = (await getRecipeCostEstimate(f.tenant, saved.id))!; // 31 + 4 + 8.52 + 4.5 = 48.02; Q 2.401; 50.421
  assert.deepEqual([cost.ingredientBatchCost, cost.qFactor?.batchCost, cost.foodUnitCost], [48.02, 2.4, 50.42]);
  assert.equal(cost.ingredients.find((item) => item.sku === "S")!.name, "S");
}));

test("cancelling an unpaid order gives back exactly the reserved ingredients", async () => withCostingFixture(async (f) => {
  const { createOrder } = await import("../apps/web/lib/bms/orders.ts");
  await enable(f, "RECIPE"); await f.product("ING", 1); await f.product("MENU", null, 100); await recipe(f, "MENU", 4, { ING: 12 });
  await query("INSERT INTO bms_product_sales_surfaces(tenant_id,product_sku,surface) VALUES($1,'MENU','ONLINE_ORDER')", [f.tenant]);
  const made: any = await createOrder({ tenantId: f.tenant, channel: "web", customerRef: "FAKE", items: [{ sku: "MENU", size: "BASE", qty: 3 }], locationId: f.location } as any);
  assert.equal(made.status, "CREATED", JSON.stringify(made)); assert.equal((await stockOf(f, "ING")).reserved_stock, 9);
  assert.equal(await cancelOrder(f.tenant, made.orderId), true); assert.deepEqual(await stockOf(f, "ING"), { current_stock: 1000, reserved_stock: 0 });
}));
