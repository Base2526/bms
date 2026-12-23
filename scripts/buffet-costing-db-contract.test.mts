// Buffet costing end to end on a disposable database: package → plan → round → stock → POS → result → report.
// Run: cd apps/web && npm run test:db:suite -- buffet-costing
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import test, { before } from "node:test";
import { getClient, query } from "../apps/web/lib/db.ts";
import { beginTenantTx } from "../apps/web/lib/bms/tenant.ts";
import { addBuffetToCheck, posBuffetCatalog } from "../apps/web/lib/bms/buffetPos.ts";
import { buffetPackageHistory, buffetWorkspace, createBuffetHeadProduct, previewBuffetPlan, previewBuffetPrice, publishBuffetPrice, saveBuffetPackage, saveBuffetPlan, setBuffetPackageStatus } from "../apps/web/lib/bms/buffetPackages.ts";
import { buffetReport, buffetStockOptions, getBuffetRun, issueBuffetStock, linkBuffetMovement, moveBuffetRun, openBuffetRun, recordBuffetEntry, returnBuffetStock, voidBuffetEntry, wasteBuffetStock } from "../apps/web/lib/bms/buffetRuns.ts";
import { buffetExportDoc } from "../apps/web/lib/bms/buffetExport.ts";
import { buildPdf, buildXlsx } from "../apps/web/lib/bms/documentGenerator.ts";
import { bmsBuffetResolvers } from "../apps/web/graphql/bmsBuffet.ts";
import { confirmInventoryValue, inventoryValuation } from "../apps/web/lib/bms/inventoryValuation.ts";
import { getNetProfitReport } from "../apps/web/lib/bms/netProfit.ts";
import { adjustStock } from "../apps/web/lib/bms/products.ts";
import { upsertProductRecipe } from "../apps/web/lib/bms/productRecipes.ts";
import { partiallyReturnPosSale } from "../apps/web/lib/bms/pos.ts";
import { addRestaurantCheckItem, cancelRestaurantCheck, listRestaurantMenu, openRestaurantCheck, quoteRestaurantKioskItems, removeRestaurantCheckItem, sendRestaurantKitchenRound, settleRestaurantCheck } from "../apps/web/lib/bms/restaurantPos.ts";
import { withAuditFailure, withCostingFixture, assertCostingTestDatabase } from "./testing/restaurantCostingFixture.mts";

type F = Parameters<Parameters<typeof withCostingFixture>[0]>[0];
const id = () => randomUUID();
const ok = <T extends { status: string }>(r: T): any => { assert.equal(r.status, "OK", JSON.stringify(r)); return r; };
const status = async (p: Promise<{ status: string }>, expected: string) => assert.equal((await p).status, expected);
const stock = async (f: F, sku: string, location = f.location) => (await query("SELECT current_stock AS n FROM bms_inventory WHERE tenant_id=$1 AND product_sku=$2 AND location_id=$3", [f.tenant, sku, location])).rows[0].n as number;
const today = async () => (await query("SELECT to_char(now() AT TIME ZONE 'Asia/Bangkok','YYYY-MM-DD') AS d")).rows[0].d as string;

before(async () => {
  await assertCostingTestDatabase();
  const sql = readFileSync(new URL("../db/migrations/10.178__bms_buffet_costing.sql", import.meta.url), "utf8"), c = await getClient();
  try { await c.query(sql); await c.query(sql); } finally { c.release(); }
});

/** Ingredient with a confirmed value of `unit` baht each at branch A. */
async function ingredient(f: F, sku: string, unit: number) {
  await f.product(sku, unit);
  // The fixture stocks size BASE; a stocked variant must exist to be issued.
  await query("INSERT INTO bms_product_variants(tenant_id,product_sku,code,sort_order) VALUES($1,$2,'BASE',0) ON CONFLICT DO NOTHING", [f.tenant, sku]);
  const row = (await inventoryValuation(f.tenant, f.actor, f.location)).rows.find(r => r.sku === sku)!;
  await confirmInventoryValue(f.tenant, f.actor, { locationId: f.location, sku, size: "BASE", qty: row.qty, version: row.version, value: String(unit * 1000), evidence: "FAKE opening value", requestId: id(), confirmed: true });
}
async function shop(f: F) {
  await query("UPDATE bms_store_profile SET business_archetype='restaurant' WHERE tenant_id=$1", [f.tenant]);
  for (const cap of ["WASTAGE", "RECIPE"]) await query("INSERT INTO bms_store_capabilities(tenant_id,capability,enabled) VALUES($1,$2,true) ON CONFLICT (tenant_id,capability) DO UPDATE SET enabled=true", [f.tenant, cap]);
  await ingredient(f, "FAKE-PORK", 10);
  await ingredient(f, "FAKE-SODA", 2);
  for (const [sku, price] of [["FAKE-ADULT", "321"], ["FAKE-CHILD", "160.50"]] as const)
    ok(await createBuffetHeadProduct(f.tenant, f.actor, { requestId: id(), confirmed: true, sku, name: sku, price, vatCategory: "V" }));
}
const definition = (patch: object = {}) => ({ diningMinutes: 90, weekdays: [], timeWindows: [], locationIds: [], surcharges: [], items: [{ name: "FAKE grill", section: "FOOD" }],
  tiers: [{ code: "ADULT", label: "ผู้ใหญ่", labelEn: "Adult", kind: "ADULT", sku: "FAKE-ADULT", size: "STD" }, { code: "CHILD", label: "เด็ก", labelEn: "Child", kind: "CHILD", sku: "FAKE-CHILD", size: "STD", costWeightBps: 5000 }], ...patch });
async function activePackage(f: F, code = "STD", patch: object = {}) {
  const saved = ok(await saveBuffetPackage(f.tenant, f.actor, { requestId: id(), code, name: `FAKE ${code}`, kind: "STANDARD", definition: definition(patch) }));
  ok(await setBuffetPackageStatus(f.tenant, f.actor, { requestId: id(), id: saved.packageId, expectedVersion: 1, status: "ACTIVE", confirmed: true }));
  return saved.packageId as string;
}
const openRun = async (f: F, packageIds: string[], patch: object = {}) => ok(await openBuffetRun(f.tenant, f.actor, { requestId: id(), locationId: f.location, serviceDate: await today(), title: "FAKE dinner", packageIds, ...patch })).runId as string;
const issue = (f: F, runId: string, sku: string, qty: number, patch: object = {}) => issueBuffetStock(f.tenant, f.actor, { requestId: id(), runId, sku, size: "BASE", qty, section: "FOOD", ...patch });
const newCheck = async (f: F) => { const r = await f.register(); return { reg: r, check: (await openRestaurantCheck({ tenantId: f.tenant, locationId: f.location, deviceId: r.device, shiftId: r.shift, serviceMode: "TAKEAWAY", guestCount: 1, actorUserId: f.actor } as any))! }; };
const sell = (f: F, checkId: string, body: Record<string, unknown>) => addBuffetToCheck({ tenantId: f.tenant, locationId: f.location, checkId, actorUserId: f.actor, body });
async function pay(f: F, checkId: string, reg: { device: string; shift: string }, amount: number) {
  const base = { tenantId: f.tenant, locationId: f.location, deviceId: reg.device, shiftId: reg.shift, checkId, actorUserId: f.actor };
  assert.equal((await sendRestaurantKitchenRound(base as any)).status, "SENT");
  const sold = await settleRestaurantCheck({ ...base, payments: [{ method: "CASH", amount, cashTendered: amount }] } as any) as any;
  assert.equal(sold.status, "SOLD", JSON.stringify(sold));
  return sold.orderId as string;
}

test("packages: head must not deduct stock, edits are versioned, retries and stale edits are safe", () => withCostingFixture(async f => {
  await shop(f);
  const bad = definition({ tiers: [{ code: "ADULT", label: "x", kind: "ADULT", sku: "FAKE-PORK", size: "BASE" }] });
  await status(saveBuffetPackage(f.tenant, f.actor, { requestId: id(), code: "BAD", name: "FAKE", kind: "STANDARD", definition: bad }), "HEAD_SKU_MUST_BE_NON_STOCK");
  const input = { requestId: id(), code: "STD", name: "FAKE standard", kind: "STANDARD", definition: definition() };
  const first = ok(await saveBuffetPackage(f.tenant, f.actor, input)), again = ok(await saveBuffetPackage(f.tenant, f.actor, input));
  assert.equal(again.packageId, first.packageId); assert.equal(again.replayed, true);
  await status(saveBuffetPackage(f.tenant, f.actor, { ...input, name: "other" }), "REQUEST_REUSED");
  await status(saveBuffetPackage(f.tenant, f.actor, { ...input, requestId: id() }), "CODE_IN_USE");
  const edit = { ...input, requestId: id(), id: first.packageId, expectedVersion: 1, name: "FAKE renamed", changeNote: "FAKE" };
  assert.equal(ok(await saveBuffetPackage(f.tenant, f.actor, edit)).version, 2);
  await status(saveBuffetPackage(f.tenant, f.actor, { ...edit, requestId: id() }), "VERSION_CONFLICT");
  assert.deepEqual(ok(await buffetPackageHistory(f.tenant, first.packageId)).versions.map((v: any) => v.version), [2, 1]);
  const ws = ok(await buffetWorkspace(f.tenant, f.actor, { canSeeCost: true }));
  assert.equal(ws.prices["FAKE-ADULT|STD"], "321.00"); assert.deepEqual(ws.packages[0].problems, []);
  // Another shop sees nothing, through the service and through RLS.
  assert.equal(ok(await buffetPackageHistory(id(), first.packageId)).versions.length, 0);
  const c = await getClient();
  try { await beginTenantTx(c, id()); await c.query("SET LOCAL ROLE bms_app"); assert.equal((await c.query("SELECT 1 FROM bms_buffet_packages")).rowCount, 0); await c.query("ROLLBACK"); } finally { c.release(); }
}));

test("plan: recipe cost is live in preview, frozen when saved, and unknown stays unknown", () => withCostingFixture(async f => {
  await shop(f);
  await f.product("FAKE-DISH", null); await query("INSERT INTO bms_product_variants(tenant_id,product_sku,code,sort_order) VALUES($1,'FAKE-DISH','BASE',0) ON CONFLICT DO NOTHING", [f.tenant]);
  const zero = { quantity: 0, rate: 0, source: "FAKE none" };
  const recipe = await upsertProductRecipe(f.tenant, { productSku: "FAKE-DISH", size: "BASE", outputQty: 2, active: true, directItems: [{ sku: "FAKE-PORK", size: "BASE", qty: 6 }], costAssumptions: { labor: { quantity: 1, rate: 999, source: "FAKE" }, electricity: zero, gas: zero } } as any, f.actor);
  const packageId = await activePackage(f);
  const plan = { tiers: [{ code: "ADULT", label: "A", kind: "ADULT", mixBps: 10000 }], items: [{ name: "Dish", section: "FOOD", recipeId: recipe.id, unit: "PORTION", portionQty: "2" }],
    perGuestCosts: [], perRoundCosts: [{ label: "Crew", kind: "LABOR", amount: "2400", source: "FAKE roster" }], guestCounts: [0, 10, 50], priceScenarios: [{ label: "Now", prices: { ADULT: "321" } }] };
  const seen = ok(await previewBuffetPlan(f.tenant, f.actor, { input: plan }));
  // 6 × 10 / 2 = 30 per portion, two portions per guest. Labour kept on the recipe is not ingredient cost.
  assert.equal(seen.result.perGuest.ingredientCost, "60.00"); assert.equal(seen.result.scenarios[0].netRevenuePerGuest, "300.00");
  assert.equal(seen.result.scenarios[0].breakEvenGuests, 10); assert.equal(seen.result.scenarios[0].byGuests[0].costPerGuest, null);
  const saved = ok(await saveBuffetPlan(f.tenant, f.actor, { requestId: id(), packageId, title: "FAKE plan", plan }));
  await query("UPDATE bms_products SET cost_price=99 WHERE tenant_id=$1 AND sku='FAKE-PORK'", [f.tenant]);
  assert.equal(ok(await buffetWorkspace(f.tenant, f.actor, { canSeeCost: true })).plans[0].result.perGuest.ingredientCost, "60.00");
  assert.equal(ok(await buffetWorkspace(f.tenant, f.actor, { canSeeCost: false })).plans[0].result, null);
  await query("UPDATE bms_products SET cost_price=NULL WHERE tenant_id=$1 AND sku='FAKE-PORK'", [f.tenant]);
  const unknown = ok(await previewBuffetPlan(f.tenant, f.actor, { input: plan }));
  assert.equal(unknown.result.perGuest.ingredientCost, null); assert.ok(unknown.result.issues.includes("ITEM_COST_UNKNOWN"));
  await status(previewBuffetPlan(f.tenant, f.actor, { input: { ...plan, costBasis: "WEIGHTED_AVERAGE" } }), "BRANCH_REQUIRED_FOR_AVERAGE_COST");
  assert.equal(saved.version, 1);
}));

test("round stock: issued once, returned at issued value, never over-returned or counted twice", () => withCostingFixture(async f => {
  await shop(f);
  const runId = await openRun(f, [await activePackage(f)]);
  const input = { requestId: id(), runId, sku: "FAKE-PORK", size: "BASE", qty: 100, section: "FOOD" };
  const [a, b] = await Promise.all([issueBuffetStock(f.tenant, f.actor, input), issueBuffetStock(f.tenant, f.actor, input)]);
  const link = ok(a).linkId; assert.equal(ok(b).linkId, link); assert.equal(await stock(f, "FAKE-PORK"), 900);
  await status(issue(f, runId, "FAKE-PORK", 5000), "INSUFFICIENT_STOCK");
  await status(issue(f, runId, "FAKE-ADULT", 1), "DIRECT_STOCK_REQUIRED");
  // A later price must not change what comes back.
  await query("UPDATE bms_inventory_values SET value=value*3 WHERE tenant_id=$1 AND product_sku='FAKE-PORK' AND location_id=$2", [f.tenant, f.location]);
  await status(returnBuffetStock(f.tenant, f.actor, { requestId: id(), linkId: link, qty: 20 }), "NEVER_SERVED_CONFIRMATION_REQUIRED");
  const back = { requestId: id(), linkId: link, qty: 20, neverServed: true };
  ok(await returnBuffetStock(f.tenant, f.actor, back)); ok(await returnBuffetStock(f.tenant, f.actor, back)); assert.equal(await stock(f, "FAKE-PORK"), 920);
  ok(await recordBuffetEntry(f.tenant, f.actor, { requestId: id(), runId, kind: "LEFTOVER", stockLinkId: link, qty: 10 }));
  const thrown = ok(await recordBuffetEntry(f.tenant, f.actor, { requestId: id(), runId, kind: "WASTE", stockLinkId: link, qty: 5, reason: "FAKE burnt" }));
  assert.equal(await stock(f, "FAKE-PORK"), 920, "leftover and waste rows never move stock");
  await status(returnBuffetStock(f.tenant, f.actor, { ...back, requestId: id(), qty: 66 }), "QTY_EXCEEDS_ISSUE");
  await status(recordBuffetEntry(f.tenant, f.actor, { requestId: id(), runId, kind: "LEFTOVER", stockLinkId: link, qty: 66 }), "QTY_EXCEEDS_ISSUE");
  ok(await wasteBuffetStock(f.tenant, f.actor, { requestId: id(), runId, sku: "FAKE-SODA", size: "BASE", qty: 3, section: "BEVERAGE", reason: "FAKE broken" }));
  // A stock-out somebody already recorded is linked, not deducted again, and only once.
  await adjustStock(f.tenant, "FAKE-SODA", "BASE", -50, "FAKE bar", "admin", f.actor, f.location);
  const options = ok(await buffetStockOptions(f.tenant, f.actor, { runId, search: "soda" }));
  assert.equal(options.products.length, 1); assert.equal(options.movements.length, 1);
  const manual = { runId, movementId: options.movements[0].id, section: "BEVERAGE" };
  ok(await linkBuffetMovement(f.tenant, f.actor, { ...manual, requestId: id() }));
  await status(linkBuffetMovement(f.tenant, f.actor, { ...manual, requestId: id() }), "MOVEMENT_NOT_LINKABLE");
  assert.equal(await stock(f, "FAKE-SODA"), 947);
  const seen = ok(await getBuffetRun(f.tenant, f.actor, runId, { seeCost: true, seeSales: true })).result;
  // 80 × 10 + (3 + 50) × 2. Leftover 10 and waste 5 are inside the 800, not on top of it.
  assert.equal(seen.actual.cost, "906.00"); assert.equal(seen.actual.foodCost, "800.00"); assert.equal(seen.actual.beverageCost, "106.00");
  assert.equal(seen.waste.leftover, "100.00"); assert.equal(seen.waste.thrownAfterService, "50.00"); assert.equal(seen.waste.total, "56.00");
  assert.equal(seen.actual.costPerGuest, null); assert.ok(seen.issues.includes("NO_GUESTS"));
  // Correction: void with a reason, the old row stays.
  await status(voidBuffetEntry(f.tenant, f.actor, { requestId: id(), runId, entryId: thrown.entryId, reason: "" }), "INVALID_INPUT");
  ok(await recordBuffetEntry(f.tenant, f.actor, { requestId: id(), runId, kind: "WASTE", stockLinkId: link, qty: 4, reason: "FAKE burnt", replacesId: thrown.entryId, voidReason: "FAKE typo" }));
  const fixed = ok(await getBuffetRun(f.tenant, f.actor, runId, { seeCost: true, seeSales: true }));
  assert.equal(fixed.entries.length, 3); assert.equal(fixed.result.waste.thrownAfterService, "40.00");
  const hidden = ok(await getBuffetRun(f.tenant, f.actor, runId, { seeCost: false, seeSales: false }));
  assert.equal(hidden.result, null); assert.ok(hidden.links.every((l: any) => l.amount === null) && hidden.entries.every((e: any) => e.value === null));
  await withAuditFailure(f.tenant, "buffet.stock_issued", async () => { await assert.rejects(issue(f, runId, "FAKE-PORK", 1), /TEST_COST_AUDIT_FAILURE/); });
  assert.equal(await stock(f, "FAKE-PORK"), 920, "a failed audit rolls the stock back");
  // Net profit: 1000 issued − 200 returned + 6 + 100.
  const profit = await getNetProfitReport(f.tenant, f.actor, f.month, true);
  assert.equal(profit.totals.netCost, "906.00");
}));

test("round stock: cooked food carries its production cost and raw production input cannot be linked again", () => withCostingFixture(async f => {
  await shop(f); await ingredient(f, "FAKE-CURRY", 7);
  const lot = (await query("INSERT INTO bms_inventory_lots(tenant_id,location_id,product_sku,size,lot_no,qty) VALUES($1,$2,'FAKE-CURRY','BASE','PREP-FAKE',1000) RETURNING id", [f.tenant, f.location])).rows[0].id;
  const runId = await openRun(f, [await activePackage(f)]);
  const linked = ok(await issue(f, runId, "FAKE-CURRY", 30));
  const lotQty = async () => (await query("SELECT qty FROM bms_inventory_lots WHERE id=$1", [lot])).rows[0].qty;
  assert.equal(await lotQty(), 970);
  ok(await returnBuffetStock(f.tenant, f.actor, { requestId: id(), linkId: linked.linkId, qty: 10, neverServed: true })); assert.equal(await lotQty(), 980);
  const c = await getClient();
  let input = "";
  try { await beginTenantTx(c, f.tenant); const { recordMovement } = await import("../apps/web/lib/bms/movements.ts");
    await c.query("UPDATE bms_inventory SET current_stock=current_stock-5 WHERE tenant_id=$1 AND location_id=$2 AND product_sku='FAKE-PORK'", [f.tenant, f.location]);
    input = await recordMovement(c, { tenantId: f.tenant, locationId: f.location, sku: "FAKE-PORK", size: "BASE", type: "PRODUCTION_OUT", qty: 5 }); await c.query("COMMIT"); } finally { c.release(); }
  await status(linkBuffetMovement(f.tenant, f.actor, { requestId: id(), runId, movementId: input, section: "FOOD" }), "MOVEMENT_NOT_LINKABLE");
  assert.equal(ok(await getBuffetRun(f.tenant, f.actor, runId, { seeCost: true, seeSales: true })).result.actual.cost, "140.00");
}));

test("round stock: an issue without a confirmed value is unknown, not zero", () => withCostingFixture(async f => {
  await shop(f); await f.product("FAKE-NEW", 55); await query("INSERT INTO bms_product_variants(tenant_id,product_sku,code,sort_order) VALUES($1,'FAKE-NEW','BASE',0) ON CONFLICT DO NOTHING", [f.tenant]);
  const runId = await openRun(f, [await activePackage(f)]);
  ok(await issue(f, runId, "FAKE-PORK", 10)); ok(await issue(f, runId, "FAKE-NEW", 1));
  const seen = ok(await getBuffetRun(f.tenant, f.actor, runId, { seeCost: true, seeSales: true })).result;
  assert.equal(seen.actual.cost, null); assert.equal(seen.actual.knownCost, "100.00"); assert.ok(seen.issues.includes("STOCK_VALUE_UNKNOWN"));
}));

test("POS: sells heads without ingredients, retries once, follows discounts of the bill, returns and later price changes", () => withCostingFixture(async f => {
  await shop(f); await f.product("FAKE-LOBSTER", 50, 214);
  const packageId = await activePackage(f, "STD", { surcharges: [{ sku: "FAKE-LOBSTER", size: "BASE", label: "Lobster" }] });
  const runId = await openRun(f, [packageId], { plannedGuests: 10 });
  ok(await issue(f, runId, "FAKE-PORK", 60));
  const { reg, check } = await newCheck(f);
  const menu = await posBuffetCatalog(f.tenant, f.location, check.id);
  assert.equal(menu.packages[0].tiers[0].price, 321); assert.deepEqual(menu.rounds.map(r => r.id), [runId]); assert.deepEqual([...menu.headSkus].sort(), ["FAKE-ADULT", "FAKE-CHILD"]);
  const order = { requestId: id(), packageId, packageVersion: 1, heads: [{ code: "ADULT", qty: 3 }, { code: "CHILD", qty: 2 }], surcharges: [{ sku: "FAKE-LOBSTER", size: "BASE", qty: 1 }], expectedTotal: 1498 };
  await assert.rejects(sell(f, check.id, { ...order, expectedTotal: 1 }), /price changed/);
  await assert.rejects(sell(f, check.id, { ...order, packageVersion: 9 }), /price changed/);
  const [one, two] = await Promise.all([sell(f, check.id, order), sell(f, check.id, order)]) as any[];
  assert.equal(one.items.length, 3); assert.equal(two.items.length, 3); assert.equal(one.guestCount, 5);
  await assert.rejects(sell(f, check.id, { ...order, heads: [{ code: "ADULT", qty: 1 }] }), /already used/);
  let seen = ok(await getBuffetRun(f.tenant, f.actor, runId, { seeCost: true, seeSales: true })).result;
  assert.equal(seen.guests.total, 0); assert.equal(seen.guests.onOpenBills, 5); assert.ok(seen.issues.includes("OPEN_BILLS"));
  ok(await moveBuffetRun(f.tenant, f.actor, { requestId: id(), runId, expectedVersion: 1, action: "CLOSE", confirmed: true }));
  await status(moveBuffetRun(f.tenant, f.actor, { requestId: id(), runId, expectedVersion: 2, action: "FINALIZE", confirmed: true }), "RUN_HAS_OPEN_BILLS");
  const pork = await stock(f, "FAKE-PORK"), orderId = await pay(f, check.id, reg, 1498);
  assert.equal(await stock(f, "FAKE-PORK"), pork, "selling heads deducts no ingredient"); assert.equal(await stock(f, "FAKE-LOBSTER"), 999);
  await query("UPDATE bms_products SET price=999 WHERE tenant_id=$1 AND sku='FAKE-ADULT'", [f.tenant]);
  await query("UPDATE bms_buffet_packages SET name='FAKE later name' WHERE tenant_id=$1", [f.tenant]);
  seen = ok(await getBuffetRun(f.tenant, f.actor, runId, { seeCost: true, seeSales: true })).result;
  assert.equal(seen.guests.total, 5); assert.deepEqual([seen.guests.byTier.ADULT, seen.guests.byTier.CHILD], [3, 2]);
  assert.equal(seen.revenue.totalExVat, "1400.00"); assert.equal(seen.revenue.surchargeExVat, "200.00");
  // The lobster has no confirmed stock value, so the whole cost is unknown while the shared part stays visible.
  assert.equal(seen.actual.sharedCost, "600.00"); assert.equal(seen.actual.cost, null); assert.ok(seen.issues.includes("SALE_STOCK_VALUE_UNKNOWN"));
  const adult = (await query("SELECT id FROM bms_order_items WHERE tenant_id=$1 AND order_id=$2 AND product_sku='FAKE-ADULT'", [f.tenant, orderId])).rows[0];
  const back = await partiallyReturnPosSale({ tenantId: f.tenant, deviceId: reg.device, shiftId: reg.shift, orderId, actorUserId: f.actor, approvedByUserId: f.approver, note: "[CUSTOMER_CHANGE] FAKE", idempotencyKey: id(), lines: [{ orderItemId: Number(adult.id), packQty: 1 }] });
  assert.equal(back.status, "PARTIAL_RETURNED", JSON.stringify(back));
  seen = ok(await getBuffetRun(f.tenant, f.actor, runId, { seeCost: true, seeSales: true })).result;
  assert.equal(seen.guests.total, 4); assert.equal(seen.revenue.totalExVat, "1100.00");
  ok(await moveBuffetRun(f.tenant, f.actor, { requestId: id(), runId, expectedVersion: 2, action: "FINALIZE", confirmed: true }));
  await status(issue(f, runId, "FAKE-PORK", 1), "RUN_FINALIZED");
  await status(recordBuffetEntry(f.tenant, f.actor, { requestId: id(), runId, kind: "LEFTOVER", itemName: "x", unit: "kg", qty: "1" }), "RUN_FINALIZED");
}));

test("POS: ordinary dishes are unchanged; removed lines, cancelled bills and closed schedules never count", () => withCostingFixture(async f => {
  await shop(f); await f.product("FAKE-SOUP", 20, 107);
  const packageId = await activePackage(f), runId = await openRun(f, [packageId]);
  const { reg, check } = await newCheck(f);
  const plain = await addRestaurantCheckItem({ tenantId: f.tenant, locationId: f.location, checkId: check.id, actorUserId: f.actor, sku: "FAKE-SOUP", size: "BASE", packQty: 1, modifierCodes: [] } as any) as any;
  assert.equal(plain.items.length, 1); assert.equal(plain.guestCount, 1);
  const order = (n: number) => ({ requestId: id(), packageId, packageVersion: 1, heads: [{ code: "ADULT", qty: n }], expectedTotal: 321 * n });
  const added = await sell(f, check.id, order(2)) as any;
  await removeRestaurantCheckItem({ tenantId: f.tenant, locationId: f.location, checkId: check.id, actorUserId: f.actor, itemId: added.items.find((i: any) => i.sku === "FAKE-ADULT" || i.productSku === "FAKE-ADULT").id });
  const other = await newCheck(f); await sell(f, other.check.id, order(4));
  await cancelRestaurantCheck({ tenantId: f.tenant, locationId: f.location, checkId: other.check.id, actorUserId: f.actor, reason: "FAKE left" });
  await pay(f, check.id, reg, 107);
  const seen = ok(await getBuffetRun(f.tenant, f.actor, runId, { seeCost: true, seeSales: true })).result;
  assert.equal(seen.guests.total, 0); assert.equal(seen.guests.onOpenBills, 0); assert.equal(seen.revenue.totalExVat, "0.00"); assert.equal(await stock(f, "FAKE-SOUP"), 999);
  await status(moveBuffetRun(f.tenant, f.actor, { requestId: id(), runId, expectedVersion: 1, action: "VOID", reason: "FAKE test", confirmed: true }), "RUN_HAS_EVIDENCE");
  const later = await activePackage(f, "LATER", { saleFrom: "2099-01-01" }), third = await newCheck(f);
  await assert.rejects(sell(f, third.check.id, { ...order(1), packageId: later }), /sale dates/);
  const elsewhere = await activePackage(f, "ELSE", { locationIds: [f.locations[1]] });
  await assert.rejects(sell(f, third.check.id, { ...order(1), packageId: elsewhere }), /not sold at this branch/);
  await openRun(f, [packageId], { title: "FAKE second" });
  await assert.rejects(sell(f, third.check.id, order(1)), /Choose one/);
  assert.ok(await sell(f, third.check.id, { ...order(1), runId }));
}));

test("POS: a head is sold only with its package, on every restaurant screen and before or after the package is active", () => withCostingFixture(async f => {
  await shop(f); await f.product("FAKE-SOUP", 20, 107); await f.product("FAKE-LOBSTER", 50, 214);
  // An existing NON_STOCK product may be chosen as a tier; it is a head only while its package is on sale.
  await f.product("FAKE-OLD", 0, 100);
  await query("INSERT INTO bms_product_stock_policies(tenant_id,product_sku,stock_policy,base_unit) VALUES($1,'FAKE-OLD','NON_STOCK','PIECE') ON CONFLICT (tenant_id,product_sku) DO UPDATE SET stock_policy='NON_STOCK'", [f.tenant]);
  await query("INSERT INTO bms_product_variants(tenant_id,product_sku,code,sort_order) SELECT $1,x,'BASE',0 FROM unnest(ARRAY['FAKE-OLD','FAKE-SOUP','FAKE-LOBSTER']) x ON CONFLICT DO NOTHING", [f.tenant]);
  const { check } = await newCheck(f);
  const add = (sku: string, size: string) => addRestaurantCheckItem({ tenantId: f.tenant, locationId: f.location, checkId: check.id, actorUserId: f.actor, sku, size, packQty: 1, modifierCodes: [] } as any);
  const menu = async () => (await listRestaurantMenu(f.tenant, f.location)).map(i => i.sku).filter(s => /ADULT|CHILD|OLD|SOUP|LOBSTER/.test(s)).sort();
  const locked = async (sku: string, size: string) => {
    await assert.rejects(add(sku, size), /buffet button/i);
    await assert.rejects(quoteRestaurantKioskItems(f.tenant, f.location, [{ sku, size, packQty: 1 }] as any), /buffet button/i);
  };
  await locked("FAKE-ADULT", "STD"); assert.deepEqual(await menu(), ["FAKE-LOBSTER", "FAKE-OLD", "FAKE-SOUP"]);
  const packageId = await activePackage(f, "STD", { surcharges: [{ sku: "FAKE-LOBSTER", size: "BASE", label: "Lobster" }],
    tiers: [...definition().tiers, { code: "OLD", label: "x", kind: "OTHER", sku: "FAKE-OLD", size: "BASE" }] });
  await locked("FAKE-CHILD", "STD"); await locked("FAKE-OLD", "BASE");
  assert.deepEqual(await menu(), ["FAKE-LOBSTER", "FAKE-SOUP"]);
  assert.ok(await add("FAKE-SOUP", "BASE")); assert.ok(await add("FAKE-LOBSTER", "BASE"), "a paid extra may also be ordered on its own");
  const sold = await sell(f, check.id, { requestId: id(), packageId, packageVersion: 1, heads: [{ code: "ADULT", qty: 1 }, { code: "OLD", qty: 1 }], expectedTotal: 421 }) as any;
  assert.equal(sold.items.length, 4);
  ok(await setBuffetPackageStatus(f.tenant, f.actor, { requestId: id(), id: packageId, expectedVersion: 1, status: "ARCHIVED", confirmed: true }));
  await locked("FAKE-ADULT", "STD"); assert.ok(await add("FAKE-OLD", "BASE"));
}));

test("price: preview writes nothing, publishing needs the same reviewed state and keeps branch limits", () => withCostingFixture(async f => {
  await shop(f); const packageId = await activePackage(f);
  const price = async () => ok(await buffetWorkspace(f.tenant, f.actor, { canSeeCost: true, locationId: f.location })).prices["FAKE-ADULT|STD"];
  const change = { packageId, tierCode: "ADULT", mode: "BASE", price: "399" };
  const seen = ok(await previewBuffetPrice(f.tenant, f.actor, change));
  assert.deepEqual([seen.preview.currentPrice, seen.preview.newPrice], ["321.00", "399.00"]); assert.equal(await price(), "321.00");
  await status(publishBuffetPrice(f.tenant, f.actor, { ...change, requestId: id(), fingerprint: seen.fingerprint }), "CONFIRMATION_REQUIRED");
  ok(await publishBuffetPrice(f.tenant, f.actor, { ...change, requestId: id(), fingerprint: seen.fingerprint, confirmed: true })); assert.equal(await price(), "399.00");
  await status(publishBuffetPrice(f.tenant, f.actor, { ...change, price: "1", requestId: id(), fingerprint: seen.fingerprint, confirmed: true }), "PRICE_CHANGED_SINCE_PREVIEW");
  const promo = { packageId, tierCode: "ADULT", mode: "PROMOTION", group: 4, pay: 3 }, p = ok(await previewBuffetPrice(f.tenant, f.actor, promo));
  ok(await publishBuffetPrice(f.tenant, f.actor, { ...promo, requestId: id(), fingerprint: p.fingerprint, confirmed: true }));
  // Come 4 pay 3 through the real register: 4 heads at 399 are charged as 3.
  const runId = await openRun(f, [packageId]), { reg, check } = await newCheck(f);
  await sell(f, check.id, { requestId: id(), packageId, packageVersion: 1, heads: [{ code: "ADULT", qty: 4 }], expectedTotal: 1596 });
  await pay(f, check.id, reg, 1197);
  const sold = ok(await getBuffetRun(f.tenant, f.actor, runId, { seeCost: true, seeSales: true })).result;
  assert.equal(sold.guests.total, 4); assert.equal(sold.revenue.totalExVat, "1118.69");
  const branch = { packageId, tierCode: "CHILD", mode: "BRANCH", price: "120", locationId: f.location }, b = ok(await previewBuffetPrice(f.tenant, f.actor, branch));
  ok(await publishBuffetPrice(f.tenant, f.actor, { ...branch, requestId: id(), fingerprint: b.fingerprint, confirmed: true }));
  await query("INSERT INTO bms_user_allowed_locations(tenant_id,user_id,location_id) VALUES($1,$2,$3)", [f.tenant, f.approver, f.locations[1]]);
  await status(previewBuffetPrice(f.tenant, f.approver, change), "BRANCH_FORBIDDEN");
  await status(previewBuffetPrice(f.tenant, f.approver, branch), "BRANCH_FORBIDDEN");
  await status(getBuffetRun(f.tenant, f.approver, runId, { seeCost: true, seeSales: true }) as any, "BRANCH_FORBIDDEN");
  await status(saveBuffetPackage(f.tenant, f.approver, { requestId: id(), code: "NO", name: "FAKE", kind: "STANDARD", definition: definition() }), "ALL_BRANCH_ACCESS_REQUIRED");
}));

test("report: planned vs actual, branches, unlinked sales, permissions and real export files", () => withCostingFixture(async f => {
  await shop(f); const packageId = await activePackage(f), day = await today();
  const plan = { tiers: [{ code: "ADULT", label: "A", kind: "ADULT", mixBps: 10000 }], items: [{ name: "Grill", section: "FOOD", unit: "SET", unitCost: "120", costNote: "FAKE quote", portionQty: "1" }], perGuestCosts: [], perRoundCosts: [], guestCounts: [50, 100], priceScenarios: [{ label: "Now", prices: { ADULT: "321" } }] };
  const planId = ok(await saveBuffetPlan(f.tenant, f.actor, { requestId: id(), packageId, title: "FAKE plan", plan })).planId;
  const early = await newCheck(f);
  await sell(f, early.check.id, { requestId: id(), packageId, packageVersion: 1, heads: [{ code: "ADULT", qty: 1 }], expectedTotal: 321 }); await pay(f, early.check.id, early.reg, 321);
  const runId = await openRun(f, [packageId], { plannedGuests: 5, planId });
  ok(await issue(f, runId, "FAKE-PORK", 40)); ok(await issue(f, runId, "FAKE-PORK", 10, { isRefill: true }));
  ok(await recordBuffetEntry(f.tenant, f.actor, { requestId: id(), runId, kind: "REFILL", itemName: "FAKE grill", unit: "tray", qty: "1.5" }));
  const { reg, check } = await newCheck(f);
  await sell(f, check.id, { requestId: id(), packageId, packageVersion: 1, heads: [{ code: "ADULT", qty: 4 }], expectedTotal: 1284 }); await pay(f, check.id, reg, 1284);
  ok(await openBuffetRun(f.tenant, f.actor, { requestId: id(), locationId: f.locations[1], serviceDate: day, title: "FAKE other branch", packageIds: [packageId] }));
  const period = { from: day, to: day };
  const a = ok(await buffetReport(f.tenant, f.actor, { ...period, locationId: f.location }));
  assert.equal(a.totals.guests, 4); assert.equal(a.totals.revenue.total, "1200.00"); assert.equal(a.totals.cost.total, "500.00"); assert.equal(a.totals.costPerGuest, "125.00"); assert.equal(a.totals.foodCostPct, "41.67"); assert.equal(a.totals.contribution.total, "700.00");
  assert.equal(a.totals.costAtActualGuests.total, "480.00"); assert.equal(a.totals.variance.total, "20.00"); assert.equal(a.totals.plannedCost.total, "600.00");
  assert.equal(a.unlinkedSales.heads, 1); assert.equal(a.unlinkedSales.revenue.total, "300.00"); assert.ok(a.issues.includes("SALES_WITHOUT_ROUND"));
  assert.deepEqual(a.refills.map((r: any) => [r.name, r.qty, r.unit]).sort(), [["FAKE grill", "1.5", "tray"], ["FAKE-PORK", "10", "PIECE"]]);
  // The second branch has no stock evidence, so the all-branch total is unknown and says how much is known.
  const all = ok(await buffetReport(f.tenant, f.actor, period));
  assert.equal(all.byBranch.length, 2); assert.equal(all.totals.cost.total, null); assert.equal(all.totals.cost.known, "500.00"); assert.equal(all.totals.cost.knownCount, 1);
  assert.equal(ok(await buffetReport(f.tenant, f.actor, { ...period, locationId: f.location, packageId })).totals.cost.total, "500.00");
  for (const lang of ["th", "en"] as const) for (const args of [{ type: "run", id: runId }, { type: "plan", id: planId }, { type: "report", id: null }]) {
    const out = await buffetExportDoc(f.tenant, f.actor, { ...args, lang, filter: period }) as any; ok(out);
    assert.equal(buildXlsx(out.doc).subarray(0, 2).toString(), "PK"); assert.equal(Buffer.from(await buildPdf(out.doc)).subarray(0, 5).toString(), "%PDF-");
  }
  const cashier = f.ctx("Cashier");
  for (const call of [() => bmsBuffetResolvers.Query.bmsBuffetReport(null, { filter: period }, cashier), () => bmsBuffetResolvers.Query.bmsBuffetRun(null, { runId }, cashier), () => bmsBuffetResolvers.Mutation.bmsIssueBuffetStock(null, { input: {} }, cashier)]) await assert.rejects(call(), /ไม่มีสิทธิ์/);
}));
