import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { stockQtyForUsable } from "../apps/web/lib/bms/recipeDefinition.ts";
import { calculateRecipeCostEstimate } from "../apps/web/lib/bms/recipeCosting.ts";
import { calculatePricePlan } from "../apps/web/lib/bms/restaurantPricePlanning.ts";
import { evaluateRecipeWorkbook, readRecipeWorkbookCells } from "../apps/web/lib/bms/recipeWorkbook.ts";
import { FOOD_COST_WORKBOOK } from "../apps/web/lib/learning/downloads.ts";
import { recipeFoodCostExample as example } from "../apps/web/lib/learning/recipeFoodCostFlow.ts";
import { KEY, TASK, WORK, answers, evaluateFormulas, foodCostWorkbook, formulasOf, givens, receipts, taskItems } from "./testing/foodCostWorkbook.mts";

// The file is a promise to the reader: work it out by hand, and BMS shows the same number.
// A change to the calculators or to the generator that breaks the promise fails here.
const book = foodCostWorkbook();
const items = taskItems(book), given = givens(book), key = answers(book);
const source = "workbook", none = { quantity: 0, rate: 0, source };
const assumptions = { labor: { quantity: given["ค่าแรง: เวลา"], rate: given["ค่าแรง: อัตรา"], source }, electricity: none,
  gas: { quantity: given["แก๊ส: ปริมาณ"], rate: given["แก๊ส: ราคา"], source }, qFactor: { percent: given["Q-Factor"], source } };
const quantity = (usable: number, yieldPercent: number | null) => yieldPercent == null ? usable : stockQtyForUsable(usable, yieldPercent)!;
const estimate = (cost: (sku: string, listed: number) => number) => calculateRecipeCostEstimate({ outputQty: 1, assumptions,
  ingredients: items.map((item) => ({ sku: item.sku, size: "STD", qty: quantity(item.usable, item.yieldPercent), unitCost: String(cost(item.sku, item.cost)) })) });
const plan = (cost: ReturnType<typeof estimate>) => {
  const scenario = (label: string, patch: object) => ({ label, price: given["ราคาหน้าร้าน"], vatMode: "INCLUSIVE" as const, vatPercent: given.VAT, gpPercent: 0, gpBasis: "CUSTOMER_TOTAL" as const,
    extraUnitCost: 0, expectedDailyUnits: null, targetMarginPercent: null, targetFoodCostPercent: given["เป้า Food cost"], ...patch });
  return calculatePricePlan({ recipeId: "00000000-0000-4000-8000-000000000001", assumptionSource: source, dailyFixedCost: null, dailyTargetProfit: 0, scenarios: [
    scenario("shop", {}), scenario("no vat", { vatMode: "NONE", vatPercent: 0 }),
    scenario("delivery", { price: given["ราคาเดลิเวอรี"], gpPercent: given["GP เดลิเวอรี"], extraUnitCost: given["ค่ากล่องเดลิเวอรี"] })] }, cost.totalUnitCost, cost.foodUnitCost);
};

test("every planning answer in the workbook is what the BMS calculators return", () => {
  const cost = estimate((_, listed) => listed), [shop, noVat, delivery] = plan(cost);
  const expected: Record<number, number | null> = {
    1: cost.ingredients[0].qty, 2: cost.ingredients[3].qty,
    3: cost.ingredients[0].batchCost, 4: cost.ingredients[1].batchCost, 5: cost.ingredients[2].batchCost, 6: cost.ingredients[3].batchCost,
    7: cost.ingredientBatchCost, 8: cost.qFactor!.batchCost, 9: cost.foodUnitCost, 10: shop.netRevenue, 11: shop.foodCostPercent, 12: shop.targetFoodCostPrice,
    13: cost.totalUnitCost, 14: shop.contribution, 15: noVat.foodCostPercent, 16: delivery.netRevenue, 17: delivery.foodCostPercent, 18: delivery.gpAmount, 19: delivery.contribution };
  for (const [number, value] of Object.entries(expected)) assert.equal(key[Number(number)], value, `answer ${number}`);
  // The page and the file show one example, not two.
  assert.deepEqual([key[7], key[8], key[9]].map((value) => value.toFixed(2)), [example.ingredientTotal, example.qFactor, example.foodCost]);
});

test("the purchase and sale answers follow the received quantities and prices", () => {
  const shrimp = receipts(book).filter((row) => row.sku === items[0].sku);
  assert.equal(shrimp.length, 2);
  const received = shrimp.reduce((sum, row) => sum + row.qty, 0), average = key[20], sold = given["ขายหน้าร้าน"];
  assert.equal(Math.round(average * received * 100), Math.round(shrimp.reduce((sum, row) => sum + row.qty * row.cost, 0) * 100));
  const cost = estimate((sku, listed) => sku === items[0].sku ? average : listed);
  assert.equal(key[21], cost.foodUnitCost); assert.equal(key[22], plan(cost)[0].foodCostPercent);
  assert.equal(key[23], received - sold * cost.ingredients[0].qty);
  assert.equal(key[24], Number((cost.ingredientBatchCost! * sold).toFixed(2)));
  assert.equal(Object.keys(key).length, 25);
});

test("the live formulas give the values stored in the file", () => {
  // Rows left empty for the visitor's own ingredients hold formulas too.
  const checked = evaluateFormulas(foodCostWorkbook(true));
  assert.ok(checked.length > 140, `${checked.length} formulas`);
  for (const { ref, stored, computed } of checked) {
    if (typeof stored === "number") assert.ok(Math.abs(stored - Number(computed)) < 1e-9, `${ref}: stored ${stored}, formula ${computed}`);
    else assert.equal(computed, stored, ref);
  }
});

test("the exercise starts empty, marks right and wrong answers and never shows the answer", () => {
  const sheet = book.Sheets[WORK];
  const rows = Object.keys(sheet).filter((ref) => /^A\d+$/.test(ref) && typeof sheet[ref].v === "number").map((ref) => ref.slice(1));
  assert.equal(rows.length, 25);
  for (const row of rows) {
    assert.equal(sheet[`D${row}`]?.v ?? "", ""); assert.equal(sheet[`E${row}`]?.v ?? "", "");
    assert.equal(sheet[`F${row}`].v, "รอกรอก");
    // The two sheets must point at the same question on the same row.
    assert.equal(sheet[`A${row}`].v, book.Sheets[KEY][`A${row}`].v);
  }
  const filled = foodCostWorkbook();
  for (const row of rows) filled.Sheets[WORK][`D${row}`] = { t: "n", v: filled.Sheets[KEY][`D${row}`].v };
  filled.Sheets[WORK][`D${rows[8]}`] = { t: "n", v: 38.1 };
  const result = new Map(evaluateFormulas(filled).map(({ ref, computed }) => [ref, computed]));
  assert.equal(result.get(`${WORK}!F2`), "24/25"); assert.equal(result.get(`${WORK}!F${rows[8]}`), "ไม่ตรง"); assert.equal(result.get(`${WORK}!G2`), "0/25");
});

test("the importable sheet starts as the exercise and gives the same answers", () => {
  const { issues, input, comparison } = evaluateRecipeWorkbook(readRecipeWorkbookCells(book));
  assert.deepEqual(issues, []);
  assert.deepEqual(input!.ingredients.map(({ sku, usable, yieldPercent, unitCost }) => ({ sku, usable, yieldPercent, cost: unitCost })), items);
  assert.deepEqual(comparison.map((row) => row.bms), [key[1], 100, 1, key[2], key[7], key[8], key[9], key[10], key[11], key[12]]);
  assert.ok(comparison.every((row) => row.matches));
  assert.equal(input!.menu.price, given["ราคาหน้าร้าน"]);
  assert.ok([input!.menu.sku, ...input!.ingredients.map((row) => row.sku)].every((sku) => sku.startsWith("DEMO-FC-")), "never collides with a shop's own SKU");
  assert.ok(!book.SheetNames.includes("Products"), "one way in, not two");
});

test("the guide and the recipe screen offer the file that is committed", () => {
  const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
  assert.ok(existsSync(new URL(`../apps/web/public${FOOD_COST_WORKBOOK}`, import.meta.url)));
  for (const page of ["apps/web/app/learn/RecipeFoodCostOverview.tsx", "apps/web/app/learn/[track]/page.tsx", "apps/web/app/(admin)/admin/stock-models/page.tsx"]) {
    assert.match(read(page), /href=\{FOOD_COST_WORKBOOK\} download/, page);
  }
  assert.ok(read("docs/manual/recipe-food-cost.md").includes(FOOD_COST_WORKBOOK.split("/").at(-1)!));
  assert.ok(book.Sheets[TASK]);
});
