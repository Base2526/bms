/** Menu advisor on real PostgreSQL: a small kitchen whose every figure is worked out by hand in the comments. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { query } from "../apps/web/lib/db.ts";
import { confirmInventoryValue, inventoryValuation } from "../apps/web/lib/bms/inventoryValuation.ts";
import { getMenuAdvice, menuAdvicePeriod, type MenuAdviceInput } from "../apps/web/lib/bms/menuAdvisor.ts";
import { partiallyReturnPosSale, recordPosSale } from "../apps/web/lib/bms/pos.ts";
import { upsertProductRecipe } from "../apps/web/lib/bms/productRecipes.ts";
import { getRestaurantMenuActual } from "../apps/web/lib/bms/restaurantMenuActual.ts";
import { ALL_TOOLS } from "../apps/web/lib/bms/tools/catalog.ts";
import { runApprovedTool } from "../apps/web/lib/bms/tools/runtime.ts";
import { withCostingFixture } from "./testing/restaurantCostingFixture.mts";

type F = Parameters<Parameters<typeof withCostingFixture>[0]>[0];
const saveRecipe = (f: F, productSku: string, qty: number, patch: Record<string, unknown> = {}) => upsertProductRecipe(f.tenant,
  { productSku, size: "BASE", outputQty: 1, active: true, directItems: [{ sku: "ING", size: "BASE", qty }], ...patch } as any, f.actor);
const confirmValue = async (f: F, sku: string, value: string) => {
  const row = (await inventoryValuation(f.tenant, f.actor, f.location)).rows.find((item: any) => item.sku === sku)!;
  await confirmInventoryValue(f.tenant, f.actor, { locationId: f.location, sku, size: "BASE", qty: row.qty, version: row.version, value, evidence: "FAKE receipt", requestId: randomUUID(), confirmed: true });
};
const sell = async (f: F, amount: number, lines: Record<string, number>) => {
  const reg = await f.register(), sold: any = await recordPosSale({ tenantId: f.tenant, deviceId: reg.device, shiftId: reg.shift, cashierUserId: f.actor, idempotencyKey: randomUUID(),
    lines: Object.entries(lines).map(([sku, packQty]) => ({ sku, size: "BASE", packQty })), payments: [{ method: "CASH", amount, cashTendered: amount }] } as any);
  assert.equal(sold.status, "SOLD", JSON.stringify(sold)); return sold.orderId as string;
};
const advise = (f: F, input: MenuAdviceInput, location: string | null = f.location): Promise<any> => getMenuAdvice(f.tenant, f.actor, location, input);

/** VAT 7% inside the price. Net price − food: TOP 100−60=40 · MID 100−30=70 · GEM 200−80=120 · DRINK (no recipe) 20−5=15. */
async function kitchen(f: F) {
  await query("INSERT INTO bms_store_capabilities(tenant_id,capability,enabled) VALUES($1,'RECIPE',TRUE)", [f.tenant]);
  await f.product("ING", 1); await f.product("TOP", null, 107); await f.product("MID", null, 107); await f.product("GEM", null, 214); await f.product("DRINK", 5, 21.4);
  for (const [sku, name] of [["TOP", "ผัดกะเพรา"], ["MID", "ข้าวผัดหมู"], ["GEM", "ข้าวผัดกุ้ง"], ["DRINK", "ชาเย็น"]]) await query("UPDATE bms_products SET name=$3 WHERE tenant_id=$1 AND sku=$2", [f.tenant, sku, name]);
  await query("UPDATE bms_inventory SET current_stock=50000 WHERE tenant_id=$1 AND product_sku='ING'", [f.tenant]);
  const top = await saveRecipe(f, "TOP", 60); await saveRecipe(f, "MID", 30); await saveRecipe(f, "GEM", 80);
  await confirmValue(f, "ING", "50000"); await confirmValue(f, "DRINK", "5000");
  return { top };
}
/** TOP 100 (six of them with a drink), MID 60, GEM 30, DRINK 6. */
async function trade(f: F) {
  const big = await sell(f, 94 * 107, { TOP: 94 });
  for (let i = 0; i < 6; i++) await sell(f, 128.4, { TOP: 1, DRINK: 1 });
  await sell(f, 60 * 107, { MID: 60 }); await sell(f, 30 * 214, { GEM: 30 });
  return big;
}

test("every answer matches the hand-worked kitchen, and nothing in the shop changes", async () => withCostingFixture(async (f) => {
  await kitchen(f); const big = await trade(f);
  const state = async () => (await query(`SELECT (SELECT json_agg(p ORDER BY sku) FROM bms_products p WHERE tenant_id=$1)::text AS products,
    (SELECT json_agg(i ORDER BY product_sku,location_id) FROM bms_inventory i WHERE tenant_id=$1)::text AS stock,
    (SELECT count(*) FROM bms_orders WHERE tenant_id=$1) AS orders, (SELECT count(*) FROM bms_audit_log WHERE tenant_id=$1) AS audits`, [f.tenant])).rows[0];
  const before = await state();

  const push = await advise(f, { topic: "PUSH" });
  assert.equal(push.status, "OK", push.answer);
  assert.deepEqual(push.push.map((d: any) => [d.sku, d.left, d.units]), [["GEM", 120, 30]]);
  assert.deepEqual([push.topSeller.sku, push.topSeller.left, push.topSeller.units], ["TOP", 40, 100]);
  assert.deepEqual(push.assumedSwitch, { units: 5, gain: 400, percent: 5 }); // 5 × (120 − 40)
  assert.match(push.answer, /^\*\*ควรดันข้าวผัดกุ้งก่อน เหลือจานละ 120 บาท แต่ขายได้แค่ 30 จาน\*\*/);
  assert.match(push.answer, /ยังไม่หักค่าแรง ค่าไฟ ค่าแก๊ส เพราะสูตรยังใส่ไม่ครบ/);

  const low = await advise(f, { topic: "LOW_LEFT" });
  assert.deepEqual(low.menus.map((d: any) => [d.sku, d.left, d.units]), [["TOP", 40, 100]]);
  // 112 baht is 104.67 net: 4.67 × 100 · 2 × 100 · ten more drinks at 15.
  assert.deepEqual(low.options.map((o: any) => [o.kind, o.change]), [["PRICE_UP", 467], ["FOOD_DOWN", 200], ["ADD_PARTNER", 150]]);

  const price = await advise(f, { topic: "PRICE", menu: "กะเพรา", newPrice: 112 });
  assert.deepEqual([price.menu.sku, price.currentLeft, price.newLeft, price.unitsSold, price.breakEvenUnits, price.changeAtSameUnits], ["TOP", 40, 44.67, 100, 90, 467]);
  const discount = await advise(f, { topic: "PRICE", menu: "TOP", discountPercent: 10 });
  assert.deepEqual([discount.newPrice, discount.newLeft, discount.breakEvenUnits, discount.changeAtSameUnits], [96.3, 30, 134, -1000]);

  const delivery = await advise(f, { topic: "DELIVERY", menu: "gem", gpPercent: 0, boxCost: 0 });
  assert.deepEqual([delivery.samePrice, delivery.samePriceLeft, delivery.usesExampleFee], [214, 120, false]);

  const pair = await advise(f, { topic: "PAIR", menu: "TOP" });
  assert.deepEqual(pair.pairs.map((p: any) => [p.sku, p.bills, p.limitedEvidence]), [["DRINK", 6, false]]);
  // 118.40 is 110.65 net − 65 = 45.65: +5.65 on a dish-only customer, −9.35 on a pair; 6 × 9.35 / 5.65 = 9.93.
  assert.deepEqual([pair.set.separatePrice, pair.set.setPrice, pair.set.setLeft, pair.set.gainPerNewSet, pair.set.lossPerExistingPair, pair.set.newSetsNeeded], [128.4, 118.4, 45.65, 5.65, 9.35, 10]);
  assert.deepEqual((await advise(f, { topic: "PAIR", menu: "GEM" })).partner, null);
  assert.deepEqual(await state(), before, "advice never writes");

  // A returned plate is no longer a sold plate, here and in the menu report that the ranking uses.
  const reg = await f.register(), item = (await query("SELECT id FROM bms_order_items WHERE tenant_id=$1 AND order_id=$2", [f.tenant, big])).rows[0];
  const returned = await partiallyReturnPosSale({ tenantId: f.tenant, deviceId: reg.device, shiftId: reg.shift, orderId: big, actorUserId: f.actor, approvedByUserId: f.approver,
    note: "[CUSTOMER_CHANGE] FAKE", idempotencyKey: randomUUID(), lines: [{ orderItemId: Number(item.id), packQty: 4 }] });
  assert.equal(returned.status, "PARTIAL_RETURNED", JSON.stringify(returned));
  const report = await getRestaurantMenuActual(f.tenant, f.actor, { ...menuAdvicePeriod(), locationId: f.location });
  const after = await advise(f, { topic: "PRICE", menu: "TOP", newPrice: 112 });
  assert.equal(after.unitsSold, 96); assert.equal(Number(report.rows.find((row) => row.sku === "TOP")!.units), 96);
}));

test("recorded labor and gas are deducted, and dishes without them are never ranked against dishes with them", async () => withCostingFixture(async (f) => {
  const { top } = await kitchen(f); await trade(f);
  // Five minutes at 60 baht an hour is 5 baht.
  const cost = (quantity: number, rate: number) => ({ quantity, rate, source: "FAKE" });
  await saveRecipe(f, "TOP", 60, { id: top.id, costAssumptions: { labor: cost(5, 60), electricity: cost(0, 0), gas: null } });
  const price = await advise(f, { topic: "PRICE", menu: "TOP", newPrice: 112 });
  assert.deepEqual([price.currentLeft, price.notDeducted], [35, ["gas"]]); assert.match(price.answer, /ยังไม่หักค่าแก๊ส/);
  const push = await advise(f, { topic: "PUSH" });
  assert.deepEqual([push.topSeller.left, push.push[0].left, push.notDeducted.length], [40, 120, 3], "food cost alone for both");
}));

test("missing cost, price, VAT and sales are said out loud instead of guessed", async () => withCostingFixture(async (f) => {
  assert.equal((await advise(f, { topic: "PUSH" })).status, "NO_RECIPES");
  await kitchen(f);
  assert.equal((await advise(f, { topic: "PUSH" })).status, "NO_SALES");
  const unsold = await advise(f, { topic: "PRICE", menu: "TOP", newPrice: 112 });
  assert.deepEqual([unsold.unitsSold, unsold.breakEvenUnits, unsold.newLeft], [0, null, 44.67]);
  await sell(f, 29 * 107, { TOP: 29 });
  assert.equal((await advise(f, { topic: "PUSH" })).status, "FEW_SALES");
  await sell(f, 107, { TOP: 1 });
  assert.equal((await advise(f, { topic: "LOW_LEFT" })).status, "NO_CANDIDATE");

  const change = (sql: string) => query(`UPDATE ${sql}`, [f.tenant]), status = async () => (await advise(f, { topic: "PRICE", menu: "TOP", newPrice: 112 })).status;
  await change("bms_products SET cost_price=NULL WHERE tenant_id=$1 AND sku='ING'"); assert.equal(await status(), "COST_UNKNOWN");
  await change("bms_products SET cost_price=1 WHERE tenant_id=$1 AND sku='ING'");
  await change("bms_products SET price=0 WHERE tenant_id=$1 AND sku='TOP'"); assert.equal(await status(), "PRICE_UNKNOWN");
  await change("bms_products SET price=107, vat_category='UNKNOWN' WHERE tenant_id=$1 AND sku='TOP'"); assert.equal(await status(), "VAT_UNKNOWN");
  await change("bms_products SET vat_category='N' WHERE tenant_id=$1 AND sku='TOP'");
  assert.equal((await advise(f, { topic: "PRICE", menu: "TOP", newPrice: 112 })).newLeft, 52, "a VAT-exempt dish keeps the whole price");
  await change("bms_store_profile SET currency='USD' WHERE tenant_id=$1"); assert.equal(await status(), "CURRENCY_NOT_SUPPORTED");
  await change("bms_store_profile SET currency='THB' WHERE tenant_id=$1");

  await f.product("LATE", 5); await sell(f, 107, { LATE: 1 });
  const gap = await advise(f, { topic: "PUSH" });
  assert.equal(gap.status, "INCOMPLETE"); assert.deepEqual(gap.costGaps.map((g: any) => g.sku), ["LATE"]); assert.match(gap.answer, /- LATE: ยังไม่ยืนยันมูลค่า/);
}));

test("a name that fits several dishes is asked back, and another shop or branch is never read", async () => withCostingFixture(async (f) => withCostingFixture(async (other) => {
  await kitchen(f); await trade(f);
  await query("INSERT INTO bms_store_capabilities(tenant_id,capability,enabled) VALUES($1,'RECIPE',TRUE)", [other.tenant]);
  const choose = await advise(f, { topic: "PRICE", menu: "ข้าวผัด", newPrice: 100 });
  assert.equal(choose.status, "CHOOSE_MENU"); assert.deepEqual(choose.candidates.map((c: any) => c.sku).sort(), ["GEM", "MID"]);
  assert.equal((await advise(f, { topic: "PRICE", menu: " ข้าวผัดกุ้ง".trim(), newPrice: 220 })).menu.sku, "GEM", "an exact name wins");
  for (const menu of ["%", "_", "ING", "ไม่มีเมนูนี้"]) assert.equal((await advise(f, { topic: "PRICE", menu, newPrice: 100 })).status, "MENU_NOT_FOUND", menu);
  assert.equal((await advise(other, { topic: "PRICE", menu: "TOP", newPrice: 100 })).status, "MENU_NOT_FOUND");
  assert.equal((await advise(f, { topic: "PRICE", menu: "TOP", newPrice: 112 }, f.locations[1])).unitsSold, 0, "sales of the other branch");
  assert.equal((await advise(f, { topic: "PUSH" }, f.locations[1])).status, "NO_SALES");
  assert.deepEqual((await advise(f, { topic: "PAIR", menu: "TOP" }, f.locations[1])).pairs, []);
})));

test("the assistant tool runs it for an authorized person and keeps a branch-limited person in their branch", async () => withCostingFixture(async (f) => {
  await kitchen(f); await trade(f);
  const call = async (): Promise<any> => (await runApprovedTool({ tool: ALL_TOOLS.find((tool) => tool.name === "get_menu_advice")!,
    input: { topic: "PRICE", menu: "ผัดกะเพรา", newPrice: 112 }, execCtx: { tenantId: f.tenant, surface: "staff", actor: "FAKE", ctx: f.ctx() } as any })).result;
  const all = await call(); assert.equal(all.ok, true, all.error); assert.equal(all.data.unitsSold, 100); assert.match(all.data.answer, /ทุกสาขา/);
  await query("INSERT INTO bms_user_allowed_locations(tenant_id,user_id,location_id) VALUES($1,$2,$3)", [f.tenant, f.actor, f.locations[1]]);
  const limited = await call(); assert.equal(limited.ok, true, limited.error); assert.equal(limited.data.unitsSold, 0); assert.match(limited.data.answer, /เฉพาะสาขาที่คุณดูได้/);
}));
