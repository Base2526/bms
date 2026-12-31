/**
 * Every figure a shop checks by hand, compared with a second calculator written here with exact fractions.
 * The expected side must never call BMS code. Repeat a failure with RECIPE_RANDOM_SEED=<seed>.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { calculateRecipeCostEstimate } from "../apps/web/lib/bms/recipeCosting.ts";
import { stockQtyForUsable } from "../apps/web/lib/bms/recipeDefinition.ts";
import { calculateRecipeWorkbook } from "../apps/web/lib/bms/recipeWorkbook.ts";
import { calculatePricePlan } from "../apps/web/lib/bms/restaurantPricePlanning.ts";

const CASES = 2_000, seed = Number(process.env.RECIPE_RANDOM_SEED ?? 20261231);
let state = seed;
const random = (max: number) => { state = (state + 0x6d2b79f5) | 0; let x = Math.imul(state ^ (state >>> 15), 1 | state); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) % max; };
/** Values people type: mostly ordinary, sometimes the edge. */
const pick = (max: number, ...edges: number[]) => random(6) === 0 ? edges[random(edges.length)] : random(max);

// ---- the second calculator: everything below is a whole number of satang, hundredths or a ratio of two integers
const up = (n: bigint, d: bigint) => n / d + (n % d === 0n ? 0n : 1n);
const nearest = (n: bigint, d: bigint) => { const q = n / d, r = n % d; return r * 2n >= d ? q + 1n : q; };
const signed = (n: bigint, d: bigint) => n < 0n ? -nearest(-n, d) : nearest(n, d);
const baht = (satang: bigint) => Number(satang) / 100;
const FULL = 10_000n; // 100.00 %

test(`${CASES} random recipes and prices agree with a separate fraction calculator (seed ${seed})`, () => {
  const seen = { vat: new Set<string>(), unknown: 0, negative: 0, loss: 0, uneven: 0 };
  for (let round = 0; round < CASES; round++) {
    const outputQty = pick(60, 1, 3, 20, 999) || 1, q = pick(1_500, 0, 10_000, 1);
    const rows = Array.from({ length: 1 + (random(200) === 0 ? 199 : random(12)) }, (_, index) => {
      const usable = 1 + pick(200_000, 0, 49, 99), yieldCents = pick(9_999, 9_999, 0, 3_332) + 1, cost = pick(50_000, 0, 1, 999_999);
      const qty = up(BigInt(usable) * FULL, BigInt(yieldCents) * 100n); // usable is in hundredths of a base unit
      assert.equal(stockQtyForUsable(usable / 100, yieldCents / 100), Number(qty), `round ${round}: ${usable / 100} at ${yieldCents / 100}%`);
      return { sku: `S${index}`, qty, cost: BigInt(qty > 100_000n ? cost % 1_000 : cost), usable, yieldCents }; // stay below the 90-trillion-baht refusal
    });
    if (rows.some((row) => Number(row.qty) % outputQty)) seen.uneven++;
    const batch = rows.reduce((sum, row) => sum + row.qty * row.cost, 0n); // satang, exact
    const withQ = batch * (FULL + BigInt(q)); // ÷ 10,000 = satang a batch
    const unit = nearest(withQ, FULL * BigInt(outputQty));
    const at = `round ${round}, seed ${seed}`;
    const cost = calculateRecipeCostEstimate({ outputQty, assumptions: { qFactor: { percent: q / 100, source: "random" } },
      ingredients: rows.map((row) => ({ sku: row.sku, size: "BASE", qty: Number(row.qty), unitCost: baht(row.cost).toFixed(2) })),
      directItems: rows.map((row) => ({ sku: row.sku, size: "BASE", qty: Number(row.qty), yieldPercent: row.yieldCents / 100 })) });
    assert.equal(cost.ingredientBatchCost, baht(batch), at); assert.equal(cost.qFactor!.batchCost, baht(nearest(batch * BigInt(q), FULL)), at);
    assert.equal(cost.foodBatchCost, baht(nearest(withQ, FULL)), at); assert.equal(cost.foodUnitCost, baht(unit), at);
    assert.equal(cost.ingredients.reduce((sum, row) => sum + BigInt(Math.round(row.batchCost! * 100)), 0n), batch, at);

    const vatMode = (["NONE", "INCLUSIVE", "EXCLUSIVE"] as const)[random(3)], vat = vatMode === "NONE" ? 0 : pick(2_000, 700, 700, 0), price = pick(200_000, 0, 1, 13_900, 5_900);
    const gp = pick(6_000, 0, 3_000, 10_000), gpBasis = random(2) ? "NET_REVENUE" as const : "CUSTOMER_TOTAL" as const, extra = pick(3_000, 0), target = pick(9_999, 0, 3_499, 9_999) + 1;
    seen.vat.add(vatMode);
    const [plan] = calculatePricePlan({ recipeId: "00000000-0000-4000-8000-000000000000", assumptionSource: "random", dailyFixedCost: 1_000, dailyTargetProfit: 0,
      scenarios: [{ label: "x", price: price / 100, vatMode, vatPercent: vat / 100, gpPercent: gp / 100, gpBasis, extraUnitCost: extra / 100, expectedDailyUnits: 10, targetMarginPercent: null, targetFoodCostPercent: target / 100 }] }, baht(unit), baht(unit));
    const P = BigInt(price), TAX = FULL + BigInt(vat), netD = vatMode === "INCLUSIVE" ? TAX : FULL; // net = P × 10,000 ÷ netD
    const grossN = vatMode === "EXCLUSIVE" ? P * TAX : P * FULL; // ÷ 10,000
    assert.equal(plan.netRevenue, baht(nearest(P * FULL, netD)), at); assert.equal(plan.customerTotal, baht(nearest(grossN, FULL)), at);
    // Everything over 10,000 × 10,000 × netD.
    const D = FULL * FULL * netD, net = P * FULL * FULL * FULL, fee = gpBasis === "CUSTOMER_TOTAL" ? grossN * BigInt(gp) * netD : P * FULL * BigInt(gp) * FULL;
    assert.equal(plan.gpAmount, baht(nearest(fee, D)), at);
    const left = net - fee - (unit + BigInt(extra)) * D;
    assert.equal(plan.contribution, baht(signed(left, D)) + 0, at); if (left < 0n) seen.negative++;
    assert.equal(plan.breakEvenUnits, left > 0n ? Number(up(100_000n * D, left)) : null, at);
    if (P === 0n) { seen.unknown++; assert.equal(plan.foodCostPercent, null, `${at}: no revenue is unknown, not 0%`); assert.equal(plan.contributionMarginPercent, null, at); }
    else assert.equal(plan.foodCostPercent, baht(nearest(unit * netD * FULL, P * FULL)), at);
    // The lowest price that keeps the target: that price is inside it and one satang less is not.
    const lowest = BigInt(Math.round(plan.targetFoodCostPrice! * 100)), inside = (value: bigint) => unit * netD * FULL <= value * FULL * BigInt(target);
    assert.ok(inside(lowest), at); if (lowest > 1n) assert.ok(!inside(lowest - 1n), at);
    if (unit * FULL > P * FULL) seen.loss++;

    const file = calculateRecipeWorkbook({ sku: "M", name: "M", outputQty, qFactorPercent: q / 100, price: price / 100, vatMode, vatPercent: vat / 100, targetFoodCostPercent: target / 100 } as any,
      rows.map((row) => ({ sku: row.sku, qty: Number(row.qty), unitCost: baht(row.cost) })));
    assert.deepEqual(file, { ingredients: cost.ingredientBatchCost, qFactor: cost.qFactor!.batchCost, foodCost: cost.foodUnitCost, net: plan.netRevenue, percent: plan.foodCostPercent, target: plan.targetFoodCostPrice }, at);
  }
  assert.equal(seen.vat.size, 3); for (const key of ["unknown", "negative", "loss", "uneven"] as const) assert.ok(seen[key] > 20, `${key}: ${seen[key]}`);
});

test("the shop's own reference sheets, worked out by hand", () => {
  const rice = [[134, 28], [100, 4], [1, 450], [50, 5]], pork = (eggs: number) => [[1500, 15], [eggs, 450]];
  const sheets: Array<[string, number[][], number, number, number, "NONE" | "INCLUSIVE" | "EXCLUSIVE", number[]]> = [
    ["A1", rice, 1, 5, 139, "NONE", [48.52, 2.43, 50.95, 139, 36.65, 145.58]], ["A2", rice, 1, 5, 139, "INCLUSIVE", [48.52, 2.43, 50.95, 129.91, 39.22, 155.77]],
    ["A3", rice, 1, 5, 139, "EXCLUSIVE", [48.52, 2.43, 50.95, 139, 36.65, 145.58]], ["C", pork(40), 20, 3, 59, "INCLUSIVE", [405, 12.15, 20.86, 55.14, 37.83, 63.78]],
    ["D", pork(30), 20, 3, 59, "INCLUSIVE", [360, 10.8, 18.54, 55.14, 33.62, 56.68]],
    // Q-Factor off and at its limit; a free ingredient; three portions of 100 baht: 33.33 each, 33.33 %, and 95.23 (not 95.22) keeps 35 %.
    ["Q0", rice, 1, 0, 139, "NONE", [48.52, 0, 48.52, 139, 34.91, 138.63]], ["Q100", rice, 1, 100, 139, "NONE", [48.52, 48.52, 97.04, 139, 69.81, 277.26]],
    ["free", [[10, 0]], 1, 5, 20, "NONE", [0, 0, 0, 20, 0, 0.01]], ["third", [[1, 10000]], 3, 0, 100, "NONE", [100, 0, 33.33, 100, 33.33, 95.23]],
  ];
  for (const [name, items, outputQty, q, price, vatMode, expected] of sheets) {
    const got = calculateRecipeWorkbook({ sku: "M", name, outputQty, qFactorPercent: q, price, vatMode, vatPercent: 7, targetFoodCostPercent: 35 } as any, items.map(([qty, satang], index) => ({ sku: String(index), qty, unitCost: satang / 100 })));
    assert.deepEqual([got.ingredients, got.qFactor, got.foodCost, got.net, got.percent, got.target], expected, name);
  }
});
