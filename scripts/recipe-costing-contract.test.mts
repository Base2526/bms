import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "../apps/web/node_modules/typescript/lib/typescript.js";
import * as costing from "../apps/web/lib/bms/recipeCosting.ts";

const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
const zero = { quantity: 0, rate: 0, source: "No usage, staff confirmed" };
const assumptions = { labor: { quantity: 30, rate: 80, source: "Roster estimate" },
  electricity: { quantity: 0.5, rate: 4.5, source: "Meter estimate" }, gas: { quantity: 0.2, rate: 30, source: "Cylinder estimate" } };
const ingredients = [{ sku: "RICE", size: "GRAM", qty: 100, unitCost: "0.20" }, { sku: "EGG", size: "PIECE", qty: 2, unitCost: "5.00" }];
const calculate = (patch: any = {}) => costing.calculateRecipeCostEstimate({ outputQty: 2, assumptions, ingredients, ...patch });

test("ingredient + person-minute labor + kWh + kg estimates use batch yield, not sales quantity", () => {
  const result = calculate();
  assert.equal(result.ingredientBatchCost, 30); assert.equal(result.totalBatchCost, 78.25);
  assert.equal(result.totalUnitCost, 39.13); assert.equal(result.knownBatchCost, 78.25);
  assert.equal(result.status, "COMPLETE"); assert.equal(result.scope, "WHOLE_BATCH_INCLUDING_SUBRECIPES");
  assert.deepEqual(result.overhead.map(r => r.batchCost), [40, 2.25, 6]);
  assert.equal(result.overhead[0].source, "Roster estimate"); assert.equal(result.ingredients[0].source, "CATALOG_CURRENT");
});

test("missing ingredient evidence leaves totals unknown and exposes known subtotal", () => {
  const result = calculate({ ingredients: [{ ...ingredients[0], unitCost: null }, ingredients[1]] });
  assert.equal(result.status, "INCOMPLETE"); assert.equal(result.ingredientBatchCost, null);
  assert.equal(result.totalBatchCost, null); assert.equal(result.totalUnitCost, null);
  assert.equal(result.knownBatchCost, 58.25); assert.equal(result.missingIngredientCount, 1);
  assert.equal(result.ingredients[0].batchCost, null); assert.equal(result.ingredients[0].source, "MISSING");
});

test("each unknown overhead blocks totals; explicit zero with provenance is known", () => {
  for (const key of ["labor", "electricity", "gas"]) {
    const result = calculate({ assumptions: { ...assumptions, [key]: null } });
    assert.equal(result.totalBatchCost, null); assert.equal(result.totalUnitCost, null);
    assert.equal(result.overhead.find(r => r.category === key)?.batchCost, null);
  }
  const result = calculate({ assumptions: { labor: zero, electricity: zero, gas: zero }, ingredients: [{ ...ingredients[0], unitCost: "0.00" }] });
  assert.equal(result.totalBatchCost, 0); assert.equal(result.status, "COMPLETE");
  const absent = calculate({ assumptions: null }); assert.equal(absent.knownBatchCost, 30); assert.equal(absent.totalBatchCost, null);
});

test("invalid catalog values never masquerade as free ingredients", () => {
  for (const unitCost of [-1, NaN, Infinity, "", " ", true, "-0.01", "1e2", {}, "0.0000001", "10000000000"]) {
    const result = calculate({ ingredients: [{ ...ingredients[0], unitCost }] });
    assert.equal(result.ingredients[0].source, "INVALID_CATALOG"); assert.equal(result.totalBatchCost, null);
  }
});

test("fixed-point math rounds after aggregation and yield division, never per ingredient first", () => {
  const result = calculate({ outputQty: 3, assumptions: { labor: zero, electricity: zero, gas: zero },
    ingredients: [{ sku: "A", size: "G", qty: 1, unitCost: "0.005" }, { sku: "B", size: "G", qty: 1, unitCost: "0.005" }] });
  assert.deepEqual(result.ingredients.map(r => r.batchCost), [0.01, 0.01]);
  assert.equal(result.totalBatchCost, 0.01); assert.equal(result.totalUnitCost, 0);
  const labor = calculate({ outputQty: 1, assumptions: { labor: { quantity: 1, rate: 0.3, source: "Exact half cent" }, electricity: zero, gas: zero },
    ingredients: [{ ...ingredients[0], unitCost: "0" }] });
  assert.equal(labor.totalBatchCost, 0.01);
});

test("assumptions reject malformed shapes, hidden keys, coerced numbers and excessive precision", () => {
  for (const value of [[], "x", 2, { rent: zero }, { labor: [] }, { labor: { ...zero, unexpected: 1 } },
    ...[-1, NaN, Infinity, 1_000_001, 0.0000001, "2", null, true].map(quantity => ({ labor: { ...zero, quantity } })),
    ...[-1, NaN, Infinity, "2", 0.0000001].map(rate => ({ gas: { ...zero, rate } })),
    ...["", " ", "x".repeat(501), null, 2].map(source => ({ electricity: { ...zero, source } }))]) {
    assert.throws(() => costing.normalizeRecipeCostAssumptions(value));
  }
  assert.deepEqual(costing.normalizeRecipeCostAssumptions({ gas: { quantity: 0.000001, rate: 1000000, source: " x " } }),
    { labor: null, electricity: null, gas: { quantity: 0.000001, rate: 1000000, source: "x" } });
});

test("calculator refuses malformed/oversized BOM and money overflow without mutating inputs", () => {
  const snapshot = structuredClone({ assumptions, ingredients }); calculate();
  assert.deepEqual({ assumptions, ingredients }, snapshot);
  for (const outputQty of [0, 1.5, NaN, 2147483648]) assert.throws(() => calculate({ outputQty }));
  for (const list of [[], Array(201).fill(ingredients[0]), [{ ...ingredients[0], qty: 1.5 }], [{ ...ingredients[0], qty: 0 }]]) assert.throws(() => calculate({ ingredients: list }));
  assert.throws(() => calculate({ ingredients: [{ ...ingredients[0], qty: 2147483647, unitCost: "9999999999.99" }] }), /safe money/);
});

function load(file: string, dependency: (name: string) => any) {
  const exports: any = {};
  new Function("require", "exports", ts.transpileModule(read(file), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText)(dependency, exports);
  return exports;
}
const recipeId = "00000000-0000-4000-8000-000000000001";

test("estimate service scopes one consistent read and labels current catalog observation; foreign/missing is null", async () => {
  const calls: any[] = []; let rows: any[] = [{ id: recipeId, version: 4, output_qty: 2, cost_assumptions: assumptions, ingredients, calculated_at: new Date("2026-10-15T00:00:00Z") }];
  const service = load("apps/web/lib/bms/recipeCostEstimates.ts", name => {
    if (name === "./recipeCosting") return costing;
    if (["./tenant","./inventoryValuation"].includes(name)) return {};
    if (name === "@/lib/db") return { query: async (sql: string, params: any[]) => { calls.push({ sql, params }); return { rows }; } };
    throw new Error(name);
  });
  const result = await service.getRecipeCostEstimate("tenant-a", recipeId);
  assert.equal(result.recipeVersion, 4); assert.equal(result.calculatedAt, "2026-10-15T00:00:00.000Z");
  assert.equal(result.totalBatchCost, 78.25); assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].params, ["tenant-a", recipeId,null,"CATALOG"]);
  for (const predicate of [/r.tenant_id=\$1 AND r.id=\$2/, /p.tenant_id=i.tenant_id/, /i.tenant_id=r.tenant_id/, /statement_timestamp\(\)/]) assert.match(calls[0].sql, predicate);
  rows = [{ ...rows[0], ingredients: [{ ...ingredients[0], unitCost: "0.40" }, ingredients[1]] }];
  assert.equal((await service.getRecipeCostEstimate("tenant-a", recipeId)).totalBatchCost, 98.25);
  assert.equal(result.totalBatchCost, 78.25); // Previous response is not mutated.
  rows = []; assert.equal(await service.getRecipeCostEstimate("foreign", recipeId), null);
  const count = calls.length; await assert.rejects(service.getRecipeCostEstimate("tenant-a", "bad id")); assert.equal(calls.length, count);
});

test("cost GraphQL query enforces product.view, server tenant and bad ids before service invocation", async () => {
  let allowed = false; const calls: any[] = [];
  class InputError extends Error { extensions: any; constructor(message: string, options: any) { super(message); this.extensions = options.extensions; } }
  const adapter = load("apps/web/graphql/bmsStockCapabilities.ts", name => {
    if (name === "@/lib/auth") return {requireAuth:()=>({author_id:"server-actor"})};
    if (name === "graphql/error") return { GraphQLError: InputError };
    if (name === "@/lib/bms/permissions") return { requirePermission: async (_: any, permission: string) => { assert.ok(["product.view","report.view"].includes(permission)); if (permission==="report.view") throw new Error("FORBIDDEN"); if (!allowed) throw new Error("FORBIDDEN"); } };
    if (name === "@/lib/bms/tenant") return { getTenantId: () => "server-tenant" };
    if (name === "@/lib/bms/recipeCostEstimates") return { getRecipeCostEstimate: async (...args: any[]) => { calls.push(args); return null; } };
    return {};
  }).bmsStockCapabilityResolvers.Query;
  const run = (id = recipeId) => adapter.bmsRecipeCostEstimate(null, { recipeId: id, tenantId: "forged" }, {});
  await assert.rejects(run(), /FORBIDDEN/); assert.equal(calls.length, 0);
  allowed = true; assert.equal(await run(), null); assert.deepEqual(calls, [["server-tenant", recipeId,undefined,{recipeId,tenantId:"forged"},"server-actor"]]);
  await assert.rejects(adapter.bmsRecipeCostEstimate(null,{recipeId,costBasis:"WEIGHTED_AVERAGE",locationId:recipeId},{}),/FORBIDDEN/);assert.equal(calls.length,1);
  await assert.rejects(run("bad"), (error: any) => error.extensions.code === "BAD_USER_INPUT"); assert.equal(calls.length, 1);
});

test("costing migration is additive; estimates cannot become bill/stock/report authority", () => {
  const sql = read("db/migrations/10.63__bms_recipe_cost_assumptions.sql");
  assert.match(sql, /ADD COLUMN IF NOT EXISTS cost_assumptions JSONB/); assert.match(sql, /IF NOT EXISTS.*pg_constraint/);
  assert.match(sql, /conrelid='bms_product_recipes'::regclass/); assert.match(sql, /ROLLBACK/);
  assert.doesNotMatch(sql, /CREATE TABLE|CREATE TRIGGER|UPDATE bms_|DELETE FROM bms_/i);
  for (const file of ["orders", "pos", "restaurantPos", "stockConsumption", "restaurantItemSnapshots", "productConfiguration"]) {
    assert.doesNotMatch(read(`apps/web/lib/bms/${file}.ts`), /recipeCosting|recipeCostEstimates|cost_assumptions/);
  }
  const service = read("apps/web/lib/bms/recipeCostEstimates.ts");
  assert.doesNotMatch(service, /INSERT INTO|UPDATE bms_|DELETE FROM/);
  const schema = read("apps/web/graphql/typeDefs.ts");
  assert.match(schema, /bmsRecipeCostEstimate\(recipeId: ID!, costBasis: String, locationId: ID\): BmsRecipeCostEstimate/);
});

test("yield explains the usable part of a line without changing its cost or the batch total", () => {
  const plain = calculate(), trimmed = calculate({ directItems: [{ sku: "RICE", size: "GRAM", qty: 100, yieldPercent: 80 }] });
  assert.equal(trimmed.totalBatchCost, plain.totalBatchCost); assert.equal(trimmed.ingredients[0].batchCost, plain.ingredients[0].batchCost);
  assert.deepEqual([trimmed.ingredients[0].yieldPercent, trimmed.ingredients[0].usableQty, trimmed.ingredients[0].usableUnitCost], [80, 80, 0.25]);
  assert.deepEqual([trimmed.ingredients[1].yieldPercent, trimmed.ingredients[1].usableQty, trimmed.ingredients[1].usableUnitCost], [null, null, null]);
  // The leaf BOM also holds 40 g from a subrecipe: yield is reported for the author's own 60 g only.
  assert.equal(calculate({ directItems: [{ sku: "RICE", size: "GRAM", qty: 60, yieldPercent: 50 }] }).ingredients[0].usableQty, 30);
  const unknown = calculate({ ingredients: [{ ...ingredients[0], unitCost: null }], directItems: [{ sku: "RICE", size: "GRAM", qty: 100, yieldPercent: 80 }] });
  assert.equal(unknown.ingredients[0].usableUnitCost, null); assert.equal(unknown.ingredients[0].usableQty, 80);
});

test("Q-Factor is a share of ingredient cost only, included once and rounded with the total", () => {
  const result = calculate({ assumptions: { ...assumptions, qFactor: { percent: 5, source: "Oil and garnish" } } });
  assert.deepEqual(result.qFactor, { percent: 5, source: "Oil and garnish", batchCost: 1.5 });
  assert.equal(result.ingredientBatchCost, 30); assert.equal(result.foodBatchCost, 31.5); assert.equal(result.foodUnitCost, 15.75);
  assert.equal(result.totalBatchCost, 79.75); assert.equal(result.knownBatchCost, 79.75); assert.equal(result.totalUnitCost, 39.88);
  assert.equal(calculate().qFactor, null); assert.equal(calculate().foodBatchCost, 30); assert.equal(calculate().status, "COMPLETE");
  // 0.004 + 25% = 0.005: rounding each part first would give 0.
  const tiny = calculate({ outputQty: 1, assumptions: { labor: zero, electricity: zero, gas: zero, qFactor: { percent: 25, source: "x" } },
    ingredients: [{ sku: "A", size: "G", qty: 1, unitCost: "0.004" }] });
  assert.equal(tiny.totalBatchCost, 0.01); assert.equal(tiny.qFactor?.batchCost, 0);
});

test("food cost needs every ingredient but not labor or energy; Q-Factor never hides a missing cost", () => {
  const qFactor = { percent: 10, source: "x" };
  const noOverhead = calculate({ assumptions: { labor: null, electricity: null, gas: null, qFactor } });
  assert.equal(noOverhead.status, "INCOMPLETE"); assert.equal(noOverhead.totalUnitCost, null); assert.equal(noOverhead.foodUnitCost, 16.5);
  const missing = calculate({ assumptions: { ...assumptions, qFactor }, ingredients: [{ ...ingredients[0], unitCost: null }, ingredients[1]] });
  assert.equal(missing.foodUnitCost, null); assert.equal(missing.foodBatchCost, null); assert.equal(missing.qFactor?.batchCost, null);
  assert.equal(missing.knownBatchCost, 58.25);
});

test("Q-Factor is stored only when used and rejects values that are not a sourced percentage", () => {
  for (const qFactor of [{ percent: 5 }, { source: "x" }, { percent: -1, source: "x" }, { percent: 100.01, source: "x" }, { percent: "5", source: "x" },
    { percent: NaN, source: "x" }, { percent: 5, source: " " }, { percent: 5, source: "x".repeat(501) }, { percent: 5, source: "x", rate: 1 }, [], 5]) {
    assert.throws(() => costing.normalizeRecipeCostAssumptions({ qFactor }));
  }
  assert.deepEqual(costing.normalizeRecipeCostAssumptions({ qFactor: { percent: 2.5, source: " oil " } }),
    { labor: null, electricity: null, gas: null, qFactor: { percent: 2.5, source: "oil" } });
  // A web version from before Q-Factor rejects the key itself, so an unused one must not be written.
  assert.ok(!("qFactor" in costing.normalizeRecipeCostAssumptions({ qFactor: null })));
});

test("food cost at the current price uses revenue before VAT and names what is missing", async () => {
  const pricing = await import("../apps/web/lib/bms/restaurantPricePlanning.ts");
  let row: any, price: number | null = 107; const calls: any[] = [];
  const service = load("apps/web/lib/bms/recipeFoodCost.ts", name => {
    if (name === "./restaurantPricePlanning") return pricing;
    if (name === "./productPacks") return { getVariantBasePrice: async (...args: any[]) => { calls.push(args); return price; } };
    if (name === "@/lib/db") return { query: async (sql: string, params: any[]) => { assert.match(sql, /r\.tenant_id = \$1 AND r\.id = \$2/); assert.deepEqual(params, ["tenant-a", recipeId]); return { rows: row ? [row] : [] }; } };
    throw new Error(name);
  });
  const vat = { product_sku: "MENU", size: "PLATE", vat_category: "V", vat_registered: true, price_includes_vat: true, vat_rate: "7.00" };
  const run = (patch: any = {}, foodUnitCost: number | null = 30) => { row = { ...vat, ...patch }; return service.getRecipeFoodCost("tenant-a", { recipeId, locationId: "branch-1", foodUnitCost }); };
  assert.deepEqual(await run(), { status: "COMPLETE", sellingPrice: 107, netRevenue: 100, foodCostPercent: 30 });
  assert.deepEqual(calls[0], ["tenant-a", "MENU", "PLATE", "branch-1", true], "a draft menu is costed before it goes on sale");
  assert.equal((await run({ price_includes_vat: false })).netRevenue, 107);
  assert.equal((await run({ vat_registered: false, vat_category: "UNKNOWN" })).netRevenue, 107);
  assert.equal((await run({ vat_category: "N" })).netRevenue, 107);
  for (const patch of [{ vat_category: "UNKNOWN" }, { vat_category: null }, { vat_registered: null }]) assert.equal((await run(patch)).status, "VAT_UNKNOWN");
  const noCost = await run({}, null); assert.equal(noCost.status, "COST_UNKNOWN"); assert.equal(noCost.foodCostPercent, null); assert.equal(noCost.netRevenue, 100);
  for (const value of [0, null]) { price = value; const r = await run(); assert.equal(r.status, "PRICE_UNKNOWN"); assert.equal(r.foodCostPercent, null); }
});
