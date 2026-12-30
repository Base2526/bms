import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { query } from "../apps/web/lib/db.ts";
import { importRecipeWorkbook } from "../apps/web/lib/bms/recipeWorkbookImport.ts";
import { readRecipeWorkbookCells } from "../apps/web/lib/bms/recipeWorkbook.ts";
import { publishProduct } from "../apps/web/lib/bms/productConfiguration.ts";
import { upsertProductRecipe } from "../apps/web/lib/bms/productRecipes.ts";
import { stockQtyForUsable } from "../apps/web/lib/bms/recipeDefinition.ts";
import { getRecipeCostEstimate } from "../apps/web/lib/bms/recipeCostEstimates.ts";
import { getRecipeFoodCost } from "../apps/web/lib/bms/recipeFoodCost.ts";
import { previewRestaurantPricePlan } from "../apps/web/lib/bms/restaurantPricePlans.ts";
import { createPurchaseOrder, receivePurchaseOrder } from "../apps/web/lib/bms/purchase.ts";
import { inventoryValuation } from "../apps/web/lib/bms/inventoryValuation.ts";
import { getRestaurantMenuActual } from "../apps/web/lib/bms/restaurantMenuActual.ts";
import { recordPosSale } from "../apps/web/lib/bms/pos.ts";
import { withCostingFixture } from "./testing/restaurantCostingFixture.mts";
import { answers, foodCostWorkbook, givens, receipts, taskItems } from "./testing/foodCostWorkbook.mts";

// Follows the steps printed in the workbook: import the file, enter the recipe, receive, sell, compare.
test("the downloadable food cost exercise gives its printed answers in a real shop", async () => {
  await withCostingFixture(async (f) => {
    const book = foodCostWorkbook(), key = answers(book), given = givens(book), items = taskItems(book);
    const menu = "DEMO-FC-FRIEDRICE", source = "FAKE workbook", none = { quantity: 0, rate: 0, source };
    await query("INSERT INTO bms_store_capabilities(tenant_id,capability,enabled) VALUES ($1,'RECIPE',TRUE)", [f.tenant]);
    const cells = readRecipeWorkbookCells(book);
    const ready = await importRecipeWorkbook(f.tenant, { cells }, { commit: false, editorId: f.actor });
    assert.deepEqual([ready.status, ready.issues], ["READY", []]);
    assert.deepEqual([ready.shop!.ingredients, ready.shop!.qFactor, ready.shop!.foodCost, ready.shop!.net, ready.shop!.percent, ready.shop!.target], [7, 8, 9, 10, 11, 12].map((n) => key[n]));
    const imported = await importRecipeWorkbook(f.tenant, { cells, previewToken: ready.previewToken }, { commit: true, editorId: f.actor });
    assert.deepEqual([imported.status, imported.recipeVersion, imported.recipeActive], ["IMPORTED", 1, true]);
    // Labour and gas are entered on the recipe screen: the file does not carry them.
    const recipe = await upsertProductRecipe(f.tenant, { productSku: menu, size: "STD", outputQty: 1, active: true,
      directItems: items.map((item) => ({ sku: item.sku, size: "STD", qty: item.yieldPercent ? stockQtyForUsable(item.usable, item.yieldPercent)! : item.usable, yieldPercent: item.yieldPercent })),
      costAssumptions: { labor: { quantity: given["ค่าแรง: เวลา"], rate: given["ค่าแรง: อัตรา"], source }, electricity: none,
        gas: { quantity: given["แก๊ส: ปริมาณ"], rate: given["แก๊ส: ราคา"], source }, qFactor: { percent: given["Q-Factor"], source } } }, f.actor);
    await publishProduct(f.tenant, menu, f.actor);
    const scenario = (label: string, patch: object) => ({ label, price: given["ราคาหน้าร้าน"], vatMode: "INCLUSIVE", vatPercent: given.VAT, gpPercent: 0, gpBasis: "CUSTOMER_TOTAL",
      extraUnitCost: 0, expectedDailyUnits: null, targetMarginPercent: null, targetFoodCostPercent: given["เป้า Food cost"], ...patch });
    const preview = async (basis: object) => {
      const plan = await previewRestaurantPricePlan(f.tenant, { ...basis, recipeId: recipe.id, assumptionSource: source, dailyFixedCost: null, dailyTargetProfit: 0,
        scenarios: [scenario("shop", {}), scenario("no vat", { vatMode: "NONE", vatPercent: 0 }),
          scenario("delivery", { price: given["ราคาเดลิเวอรี"], gpPercent: given["GP เดลิเวอรี"], extraUnitCost: given["ค่ากล่องเดลิเวอรี"] })] }, f.actor);
      assert.equal(plan.status, "OK", JSON.stringify(plan));
      return plan.scenarios;
    };

    // Parts 1 and 2: planning from the catalog cost.
    const estimate = (await getRecipeCostEstimate(f.tenant, recipe.id))!;
    const line = (sku: string) => estimate.ingredients.find((item) => item.sku === sku)!;
    assert.deepEqual([line(items[0].sku).qty, line(items[3].sku).qty, ...items.map((item) => line(item.sku).batchCost)], [1, 2, 3, 4, 5, 6].map((n) => key[n]));
    assert.deepEqual([estimate.ingredientBatchCost, estimate.qFactor!.batchCost, estimate.foodUnitCost, estimate.totalUnitCost], [7, 8, 9, 13].map((n) => key[n]));
    const today = await getRecipeFoodCost(f.tenant, estimate);
    assert.deepEqual([today.netRevenue, today.foodCostPercent], [key[10], key[11]]);
    const [shop, noVat, delivery] = await preview({});
    assert.deepEqual([shop.netRevenue, shop.foodCostPercent, shop.targetFoodCostPrice, shop.contribution, noVat.foodCostPercent], [10, 11, 12, 14, 15].map((n) => key[n]));
    assert.deepEqual([delivery.netRevenue, delivery.foodCostPercent, delivery.gpAmount, delivery.contribution], [16, 17, 18, 19].map((n) => key[n]));

    // Part 3: receive the listed purchases into an empty branch.
    for (const { sku, qty, cost } of receipts(book)) {
      const po = await createPurchaseOrder({ tenantId: f.tenant, items: [{ sku, size: "STD", qty, unitCost: cost }] });
      assert.equal(po.status, "CREATED", JSON.stringify(po)); if (po.status !== "CREATED") return;
      const received = await receivePurchaseOrder(f.tenant, po.poId, [{ sku, size: "STD", qty }], f.actor, f.actor, { locationId: f.location });
      assert.equal(received.status, "RECEIVED", JSON.stringify(received));
    }
    const shrimp = async () => (await inventoryValuation(f.tenant, f.actor, f.location)).rows.find((row) => row.sku === items[0].sku)!;
    assert.equal(Number((await shrimp()).unitCost), key[20]);
    const basis = { costBasis: "WEIGHTED_AVERAGE" as const, locationId: f.location };
    assert.equal((await getRecipeCostEstimate(f.tenant, recipe.id, undefined, basis, f.actor))!.foodUnitCost, key[21]);
    assert.equal((await preview(basis))[0].foodCostPercent, key[22]);

    // ...and sell three plates at the register.
    const register = await f.register(), plates = given["ขายหน้าร้าน"], amount = given["ราคาหน้าร้าน"] * plates;
    const sale = await recordPosSale({ tenantId: f.tenant, deviceId: register.device, shiftId: register.shift, cashierUserId: f.actor, idempotencyKey: randomUUID(),
      lines: [{ sku: menu, size: "STD", packQty: plates }], payments: [{ method: "CASH", amount, cashTendered: amount }] });
    assert.equal(sale.status, "SOLD", JSON.stringify(sale));
    assert.equal(Number((await shrimp()).qty), key[23]);
    const to = new Date(Date.UTC(Number(f.month.slice(0, 4)), Number(f.month.slice(5)), 0)).toISOString().slice(0, 10);
    const actual = (await getRestaurantMenuActual(f.tenant, f.actor, { from: `${f.month}-01`, to })).rows.find((row) => row.sku === menu)!;
    assert.deepEqual([Number(actual.cost), Number(actual.revenue)], [key[24], key[25]]);
  });
});
