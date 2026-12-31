/** How many portions a recipe can sell at a time, and the wording people get when a recipe refuses a sale. */
import assert from "node:assert/strict";
import test from "node:test";
import { createPosTranslator } from "../apps/web/i18n/posClient.ts";
import { recipeSaleStep } from "../apps/web/lib/bms/recipeDefinition.ts";
import { evaluateRecipeWorkbook } from "../apps/web/lib/bms/recipeWorkbook.ts";
import { recipeWorkbookIssueText } from "../apps/web/lib/bms/recipeWorkbookMessages.ts";
import { describeStockRule, stockRuleFrom, type StockRuleCode } from "../apps/web/lib/pos/stockRuleText.ts";
import { describePosFailure } from "../apps/web/lib/pos/failureMessage.ts";
import { shopDateTime } from "../apps/web/lib/date.ts";
import { editedCells } from "./testing/foodCostWorkbook.mts";

const items = (...qty: number[]) => qty.map((value, index) => ({ sku: `I${index}`, size: "BASE", qty: value }));

test("the sale step is the smallest quantity for which every ingredient is whole", () => {
  assert.equal(recipeSaleStep({ outputQty: 20, items: items(1500, 30) }).step, 2);
  assert.deepEqual(recipeSaleStep({ outputQty: 20, items: items(1500, 30) }).uneven.map((row) => [row.sku, row.step]), [["I1", 2]]);
  assert.deepEqual(recipeSaleStep({ outputQty: 20, items: items(1500, 40) }), { step: 1, uneven: [] });
  assert.equal(recipeSaleStep({ outputQty: 12, items: items(8, 9) }).step, 12);
  for (let output = 1; output <= 24; output++) for (let a = 1; a <= 24; a++) for (const b of [1, 5, 6, 7, 18]) {
    // Found by trying every quantity, the way the register does.
    let expected = 1; while ((a * expected) % output || (b * expected) % output) expected++;
    assert.equal(recipeSaleStep({ outputQty: output, items: items(a, b) }).step, expected, `${a},${b} for ${output}`);
  }
});

test("the workbook warns about a batch that cannot be sold one at a time, and still imports", () => {
  // Four plates from one batch: 80 divides by 4, 150 does not, so plates go out in pairs.
  const result = evaluateRecipeWorkbook(editedCells({ B21: 4 })), step = result.issues.find((issue) => issue.code === "SALE_STEP");
  assert.ok(result.input); assert.ok(step); assert.equal(step.cell, "B21"); assert.equal(step.level, "WARNING");
  let expected = 1; while (result.input.ingredients.some((row) => (row.qty * expected) % 4)) expected++;
  assert.equal(step.params.step, String(expected)); assert.ok(expected > 1);
  for (const lang of ["th", "en"]) { const text = recipeWorkbookIssueText(step, lang); assert.match(text.problem + text.fix, new RegExp(String(expected))); }
  assert.equal(evaluateRecipeWorkbook(editedCells({})).issues.length, 0);
});

test("a missing menu value is not described as an unused ingredient row", () => {
  const missing = (edits: Record<string, null>) => { const issue = evaluateRecipeWorkbook(editedCells(edits)).issues[0]; assert.equal(issue.code, "REQUIRED"); return issue; };
  for (const [lang, row] of [["th", /แถว/], ["en", /\brow\b/i]] as const) {
    assert.doesNotMatch(recipeWorkbookIssueText(missing({ B23: null }), lang).fix, row);
    assert.match(recipeWorkbookIssueText(missing({ G5: null }), lang).fix, row);
  }
});

test("every refusal names the dish and leaks no code, in Thai and English", () => {
  const codes: StockRuleCode[] = ["RECIPE_BASE_UNIT_MISMATCH", "RECIPE_INCOMPLETE", "RECIPE_INVALID_CONSUMPTION", "MODIFIER_NEGATIVE_CONSUMPTION", "MODIFIER_NOT_FOUND", "MODIFIER_REQUIRES_RECIPE", "MODIFIER_GROUP_MIN", "MODIFIER_GROUP_MAX", "MODIFIER_GROUP_SINGLE"];
  for (const code of codes) {
    const params = { menu: "SOUP", detail: "EGG", limit: 2 };
    const th = describeStockRule(code, params, createPosTranslator("th")), en = describeStockRule(code, params, createPosTranslator("en"));
    assert.match(th, /^SOUP: .*[ก-๙]/); assert.match(en, /^SOUP: /); assert.doesNotMatch(en, /[ก-๙]/, code);
    for (const text of [th, en]) assert.doesNotMatch(text, /\{v\d\}|_/);
  }
  assert.equal(stockRuleFrom({ code: "SOMETHING_NEW", params: { menu: "SOUP" } }, createPosTranslator("en")), null);
  assert.equal(stockRuleFrom({ reason: "old server" }, createPosTranslator("en")), null);
});

test("a calculation time is shown in Thai shop time, not UTC", () => {
  assert.match(shopDateTime("2026-12-31T18:30:00.000Z", "en"), /1 Jan 2027.*01:30/);
  assert.match(shopDateTime("2026-12-31T18:30:00.000Z", "th"), /1 ม\.ค\. 2570.*01:30/);
  assert.equal(shopDateTime("not a date", "en"), "not a date");
});

test("a stock value mismatch tells the cashier nothing was sold and who can fix it", () => {
  const refused = { status: "PAYMENT_FAILED", reason: "VALUATION_QUANTITY_MISMATCH" };
  assert.match(describePosFailure(refused, createPosTranslator("th")), /ยังไม่ได้ขาย.*ผู้จัดการ.*VALUATION_QUANTITY_MISMATCH/);
  assert.match(describePosFailure(refused, createPosTranslator("en")), /Nothing was sold.*manager/);
  assert.match(describePosFailure({ ...refused, reason: "ยอดไม่พอ" }, createPosTranslator("th")), /บันทึกการชำระเงินไม่สำเร็จ: ยอดไม่พอ/);
});
