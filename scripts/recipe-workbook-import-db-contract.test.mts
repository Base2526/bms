import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { buildSchema, graphql } from "../apps/web/node_modules/graphql/index.js";
import { bmsStockCapabilityResolvers } from "../apps/web/graphql/bmsStockCapabilities.ts";
import { getClient, query } from "../apps/web/lib/db.ts";
import { resolveStockConsumptionInTx } from "../apps/web/lib/bms/stockConsumption.ts";
import { getVariantBasePrice } from "../apps/web/lib/bms/productPacks.ts";
import { upsertProduct } from "../apps/web/lib/bms/products.ts";
import { upsertProductRecipe } from "../apps/web/lib/bms/productRecipes.ts";
import { getRecipeCostEstimate } from "../apps/web/lib/bms/recipeCostEstimates.ts";
import { getRecipeFoodCost } from "../apps/web/lib/bms/recipeFoodCost.ts";
import { importRecipeWorkbook } from "../apps/web/lib/bms/recipeWorkbookImport.ts";
import { withAuditFailure, withCostingFixture } from "./testing/restaurantCostingFixture.mts";
import { editedCells, type Edit } from "./testing/foodCostWorkbook.mts";

const MENU = "DEMO-FC-FRIEDRICE", SHRIMP = "DEMO-FC-SHRIMP";
type Fixture = Parameters<Parameters<typeof withCostingFixture>[0]>[0];
const withShop = (work: (f: Fixture) => Promise<void>) => withCostingFixture(async (f) => {
  await query("INSERT INTO bms_store_capabilities(tenant_id,capability,enabled) VALUES ($1,'RECIPE',TRUE)", [f.tenant]);
  await work(f);
});
type Request = Omit<Parameters<typeof importRecipeWorkbook>[1], "cells">;
const run = (f: Fixture, edits: Record<string, Edit>, commit: boolean, request: Request = {}) =>
  importRecipeWorkbook(f.tenant, { cells: editedCells(edits), ...request }, { commit, editorId: f.actor });
/** What the screen does: preview, then confirm that exact preview. */
const confirm = async (f: Fixture, edits: Record<string, Edit>, request: Request = {}) => {
  const preview = await run(f, edits, false, request);
  assert.equal(preview.status, "READY", JSON.stringify(preview.issues));
  return run(f, edits, true, { ...request, previewToken: preview.previewToken, acknowledgeWarnings: true });
};
const codes = (result: { issues: Array<{ code: string; cell: string | null }> }) => result.issues.map((issue) => `${issue.code} ${issue.cell}`);
/** Everything the import may touch, so "nothing was written" means all of it. */
const snapshot = async (f: Fixture) => (await query(`SELECT
  (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.sku) FROM bms_products p WHERE p.tenant_id=$1) AS products,
  (SELECT jsonb_agg(to_jsonb(r) ORDER BY r.product_sku, r.version) FROM bms_product_recipes r WHERE r.tenant_id=$1) AS recipes,
  (SELECT jsonb_agg(to_jsonb(i) ORDER BY i.recipe_id, i.component_sku) FROM bms_product_recipe_items i WHERE i.tenant_id=$1) AS items,
  (SELECT jsonb_agg(to_jsonb(s) ORDER BY s.product_sku) FROM bms_product_stock_policies s WHERE s.tenant_id=$1) AS policies,
  (SELECT count(*)::int FROM bms_audit_log a WHERE a.tenant_id=$1) AS audits,
  (SELECT count(*)::int FROM bms_stock_movements m WHERE m.tenant_id=$1) AS movements`, [f.tenant])).rows[0];
const ingredient = (f: Fixture, sku: string, cost: number, patch: object = {}) => upsertProduct(f.tenant, { sku, name: "กุ้งสด", price: 0, selling_price_unset: true, cost_price: cost,
  creation_template: "INGREDIENT", stock_policy: "DIRECT", base_unit: "GRAM", variant_codes: ["STD"], sales_surfaces: [], ...patch } as any, f.actor);

test("an edited file is saved as drafts and the saved recipe gives the file's result", async () => {
  await withShop(async (f) => {
    const edits = { D5: 95, G5: 310, B22: 4, B23: 155 }, before = await snapshot(f);
    const preview = await run(f, edits, false);
    assert.deepEqual(await snapshot(f), before, "a preview writes nothing");
    assert.deepEqual(preview.items.map((item) => item.action), ["CREATE", "CREATE", "CREATE", "CREATE", "CREATE"]);
    const saved = await run(f, edits, true, { previewToken: preview.previewToken });
    assert.deepEqual([saved.status, saved.recipeVersion, saved.recipeActive], ["IMPORTED", 1, true]);

    const file = (metric: string) => saved.comparison.find((row) => row.metric === metric)!.file;
    const estimate = (await getRecipeCostEstimate(f.tenant, saved.recipeId!))!, food = await getRecipeFoodCost(f.tenant, estimate);
    assert.deepEqual([estimate.ingredientBatchCost, estimate.qFactor!.batchCost, estimate.foodUnitCost, food.netRevenue, food.foodCostPercent],
      ["INGREDIENTS", "Q_FACTOR", "FOOD_COST", "NET_REVENUE", "FOOD_COST_PERCENT"].map(file));
    const rows = (await query(`SELECT p.sku, p.active, p.cost_price::float AS cost, p.price::float AS price, s.stock_policy, s.base_unit FROM bms_products p
      JOIN bms_product_stock_policies s ON s.tenant_id=p.tenant_id AND s.product_sku=p.sku WHERE p.tenant_id=$1 ORDER BY p.sku`, [f.tenant])).rows;
    assert.ok(rows.length === 5 && rows.every((row) => row.active === false), "nothing goes on sale by itself");
    assert.deepEqual(rows.find((row) => row.sku === SHRIMP), { sku: SHRIMP, active: false, cost: 0.31, price: 0, stock_policy: "DIRECT", base_unit: "GRAM" });
    assert.deepEqual(rows.find((row) => row.sku === MENU), { sku: MENU, active: false, cost: null, price: 155, stock_policy: "RECIPE", base_unit: "PIECE" });
    assert.equal((await snapshot(f)).movements, 0);
    assert.deepEqual([await getVariantBasePrice(f.tenant, MENU, "STD"), await getVariantBasePrice(f.tenant, MENU, "STD", null, true)], [null, 155], "selling still ignores a draft's price");
    const audit = (await query("SELECT actor_user_id, meta FROM bms_audit_log WHERE tenant_id=$1 AND action='product.recipe_import'", [f.tenant])).rows;
    assert.equal(audit.length, 1); assert.equal(audit[0].actor_user_id, f.actor); assert.equal(audit[0].meta.created.length, 5);
  });
});

test("the same file twice adds nothing", async () => {
  await withShop(async (f) => {
    await confirm(f, {});
    const before = await snapshot(f), again = await confirm(f, {});
    assert.deepEqual([again.status, again.recipeVersion], ["UNCHANGED", 1]);
    assert.deepEqual(await snapshot(f), before);
  });
});

test("an existing ingredient keeps the shop's cost until the person chooses the file's", async () => {
  await withShop(async (f) => {
    await ingredient(f, SHRIMP, 0.35);
    const preview = await run(f, {}, false), item = preview.items.find((row) => row.sku === SHRIMP)!;
    assert.deepEqual([item.action, item.fileCost, item.shopCost], ["USE_EXISTING", 0.28, 0.35]);
    // 134 × 0.35 + 4 + 4.5 + 2.5 = 57.90, and the file still says 48.52.
    assert.deepEqual([preview.shop!.ingredients, preview.comparison.find((row) => row.metric === "INGREDIENTS")!.file], [57.9, 48.52]);
    const kept = await confirm(f, {});
    assert.equal((await getRecipeCostEstimate(f.tenant, kept.recipeId!))!.ingredientBatchCost, 57.9);
    assert.equal((await query("SELECT cost_price::float AS cost FROM bms_products WHERE tenant_id=$1 AND sku=$2", [f.tenant, SHRIMP])).rows[0].cost, 0.35);

    const updated = await confirm(f, {}, { updateCostSkus: [SHRIMP] });
    assert.deepEqual([updated.status, updated.recipeId, updated.shop!.ingredients], ["IMPORTED", kept.recipeId, 48.52]);
    assert.equal((await query("SELECT count(*)::int AS n FROM bms_product_recipes WHERE tenant_id=$1", [f.tenant])).rows[0].n, 1, "a cost change needs no new recipe version");
    const audit = (await query("SELECT meta FROM bms_audit_log WHERE tenant_id=$1 AND action='product.recipe_import' ORDER BY id DESC LIMIT 1", [f.tenant])).rows[0];
    assert.deepEqual(audit.meta.costUpdates, [{ sku: SHRIMP, before: 0.35, after: 0.28 }]);
  });
});

test("a menu in use keeps its recipe, price and extra costs; the file becomes a waiting version", async () => {
  await withShop(async (f) => {
    const first = await confirm(f, {});
    const labor = { quantity: 5, rate: 60, source: "FAKE roster" };
    const live = await upsertProductRecipe(f.tenant, { productSku: MENU, size: "STD", outputQty: 1, active: true, sopSteps: ["ผัด"],
      directItems: [{ sku: SHRIMP, size: "STD", qty: 100 }], costAssumptions: { labor, electricity: null, gas: null, qFactor: { percent: 5, source: "FAKE" } } }, f.actor);
    const preview = await run(f, { D5: 120, B23: 159 }, false);
    assert.deepEqual(codes(preview), ["PRICE_DIFFERS B23"]);
    assert.equal(preview.items.at(-1)!.action, "NEW_VERSION"); assert.equal(preview.shop!.price, 139, "the shop's price is what the recipe screen uses");
    await assert.rejects(run(f, { D5: 120, B23: 159 }, true, { previewToken: preview.previewToken }), /ข้อควรตรวจ/);
    const saved = await confirm(f, { D5: 120, B23: 159 });
    assert.deepEqual([saved.status, saved.recipeVersion, saved.recipeActive], ["IMPORTED", live.version + 1, false]);
    const recipes = (await query("SELECT id, active, sop_steps, cost_assumptions FROM bms_product_recipes WHERE tenant_id=$1 ORDER BY version", [f.tenant])).rows;
    assert.deepEqual(recipes.map((row) => [row.id, row.active]), [[first.recipeId, false], [live.id, true], [saved.recipeId, false]]);
    assert.deepEqual([recipes[2].sop_steps, recipes[2].cost_assumptions.labor], [["ผัด"], labor]);
    assert.equal((await query("SELECT price::float AS price FROM bms_products WHERE tenant_id=$1 AND sku=$2", [f.tenant, MENU])).rows[0].price, 139);
  });
});

test("a shop that changed after the preview is shown again instead of saved", async () => {
  await withShop(async (f) => {
    await ingredient(f, SHRIMP, 0.35);
    const preview = await run(f, {}, false);
    await query("UPDATE bms_products SET cost_price=0.40 WHERE tenant_id=$1 AND sku=$2", [f.tenant, SHRIMP]);
    const before = await snapshot(f);
    const changed = await run(f, {}, true, { previewToken: preview.previewToken });
    assert.deepEqual([changed.status, changed.items[0].shopCost], ["CHANGED", 0.4]); assert.deepEqual(await snapshot(f), before);
    assert.equal((await run(f, {}, true, {})).status, "CHANGED", "a commit without a preview is not a shortcut");
    // Editing the file after the preview is a different import too.
    assert.equal((await run(f, { D5: 90 }, true, { previewToken: changed.previewToken })).status, "CHANGED");
    assert.equal((await run(f, {}, true, { previewToken: changed.previewToken })).status, "IMPORTED");
  });
});

test("two people confirming the same preview create one menu", async () => {
  await withShop(async (f) => {
    const { previewToken } = await run(f, {}, false);
    const results = await Promise.all([1, 2, 3].map(() => run(f, {}, true, { previewToken })));
    assert.deepEqual(results.map((row) => row.status).sort(), ["CHANGED", "CHANGED", "IMPORTED"]);
    const state = await snapshot(f); assert.deepEqual([state.products.length, state.recipes.length], [5, 1]);
  });
});

test("a failure at the last step leaves nothing behind", async () => {
  await withShop(async (f) => {
    await ingredient(f, SHRIMP, 0.35);
    const before = await snapshot(f);
    await withAuditFailure(f.tenant, "product.recipe_import", async () => {
      await assert.rejects(confirm(f, {}, { updateCostSkus: [SHRIMP] }), /TEST_COST_AUDIT_FAILURE/);
    });
    assert.deepEqual(await snapshot(f), before);
  });
});

test("what the shop cannot accept is refused with the cell, and nothing is written", async () => {
  await withShop(async (f) => {
    await ingredient(f, SHRIMP, 0.28, { base_unit: "PIECE" });
    await ingredient(f, "DEMO-FC-RICE", 0.04, { name: "ข้าวสาร", variant_codes: ["1KG", "5KG"] });
    await ingredient(f, "DEMO-FC-EGG", 4.5, { name: "ไข่ไก่", base_unit: "PIECE", creation_template: "PREPARED_MENU", stock_policy: "RECIPE" });
    await ingredient(f, MENU, 1, { name: "ข้าวผัดกุ้ง (ตัวอย่างต้นทุน)" });
    const before = await snapshot(f), result = await run(f, {}, true, { acknowledgeWarnings: true });
    assert.equal(result.status, "INVALID");
    assert.deepEqual(codes(result).filter((code) => !/^(PRICE_DIFFERS|VAT_UNSET)/.test(code)), ["BASE_UNIT_MISMATCH C5", "SIZE_UNCLEAR A6", "INGREDIENT_POLICY A7", "MENU_POLICY B19"]);
    // The browser is not trusted: a tampered result or input is refused here too.
    const token = result.previewToken;
    const tampered = editedCells().map((cell) => cell.ref === "I23" ? { ref: "I23", number: 1 } : cell);
    const refused = await importRecipeWorkbook(f.tenant, { cells: tampered, previewToken: token }, { commit: true, editorId: f.actor });
    assert.equal(refused.status, "INVALID"); assert.ok(codes(refused).includes("RESULT_OVERWRITTEN I23"), "file and shop problems are listed together");
    await assert.rejects(importRecipeWorkbook(f.tenant, { cells: [{ ref: "A1:Z9" }] }, { commit: true, editorId: f.actor }));
    assert.deepEqual(await snapshot(f), before);
  });
  await withCostingFixture(async (f) => {
    await query("INSERT INTO bms_store_capabilities(tenant_id,capability,enabled) VALUES ($1,'RECIPE',FALSE)", [f.tenant]);
    assert.deepEqual(codes(await run(f, {}, true)), ["RECIPE_DISABLED null"]);
  });
  await withShop(async (f) => {
    const plan = (await query("SELECT plan FROM bms_tenants WHERE id=$1", [f.tenant])).rows[0].plan;
    assert.equal(plan, "business");
    await query("UPDATE bms_tenants SET plan='free' WHERE id=$1", [f.tenant]);
    const limit = (await query("SELECT max_products::int AS n FROM bms_plans WHERE code='free'", [])).rows[0].n;
    assert.ok(limit > 5);
    await query("INSERT INTO bms_products(tenant_id,sku,name,price,active) SELECT $1,'FILL-'||n,'FAKE',1,FALSE FROM generate_series(1,$2::int) n", [f.tenant, limit - 4]);
    assert.deepEqual(codes(await run(f, {}, true)), ["QUOTA null"]);
    assert.equal((await query("SELECT count(*)::int AS n FROM bms_products WHERE tenant_id=$1", [f.tenant])).rows[0].n, limit - 4);
  });
});

test("the shop's own VAT decides what its recipe screen will show", async () => {
  await withShop(async (f) => {
    await query("UPDATE bms_store_profile SET vat_registered=FALSE WHERE tenant_id=$1", [f.tenant]);
    const preview = await run(f, {}, false);
    assert.deepEqual(codes(preview), ["VAT_DIFFERS B24"]);
    assert.deepEqual([preview.shop!.net, preview.shop!.percent], [139, 36.65]);
    const saved = await confirm(f, {}), food = await getRecipeFoodCost(f.tenant, (await getRecipeCostEstimate(f.tenant, saved.recipeId!))!);
    assert.deepEqual([food.netRevenue, food.foodCostPercent], [139, 36.65]);
  });
  await withShop(async (f) => {
    await query("UPDATE bms_store_profile SET price_includes_vat=FALSE WHERE tenant_id=$1", [f.tenant]);
    const saved = await confirm(f, {}), food = await getRecipeFoodCost(f.tenant, (await getRecipeCostEstimate(f.tenant, saved.recipeId!))!);
    assert.deepEqual([saved.shop!.vatMode, saved.shop!.net, saved.shop!.percent], ["EXCLUSIVE", food.netRevenue, food.foodCostPercent]);
  });
});

test("the GraphQL door needs product.edit and stays inside the caller's shop", async () => {
  const schema = buildSchema(readFileSync(new URL("../schema.graphql", import.meta.url), "utf8"));
  const rootValue = { bmsImportRecipeWorkbook: (args: any, ctx: any) => bmsStockCapabilityResolvers.Mutation.bmsImportRecipeWorkbook(null, args, ctx) };
  const source = `mutation($cells:[BmsRecipeWorkbookCellInput!]!,$commit:Boolean,$token:String){bmsImportRecipeWorkbook(cells:$cells,commit:$commit,previewToken:$token){
    status previewToken menuSku recipeId issues{level code cell found params} comparison{metric cell file bms matches} items{sku action fileCost shopCost} shop{percent vatMode}}}`;
  await withShop(async (f) => {
    const call = (contextValue: unknown, variableValues: object) => graphql({ schema, source, rootValue, contextValue, variableValues: { cells: editedCells(), ...variableValues } }) as Promise<any>;
    const before = await snapshot(f), denied = await call(f.ctx("Sales"), { commit: true });
    assert.equal(denied.errors[0].extensions.code, "FORBIDDEN"); assert.deepEqual(await snapshot(f), before);
    const preview = await call(f.ctx(), {});
    assert.equal(preview.errors, undefined); assert.equal(preview.data.bmsImportRecipeWorkbook.status, "READY");
    await withShop(async (other) => {
      // The other shop's token and rows mean nothing here.
      const foreign = await call(other.ctx(), { commit: true, token: preview.data.bmsImportRecipeWorkbook.previewToken });
      assert.equal(foreign.data.bmsImportRecipeWorkbook.status, "CHANGED"); assert.equal((await snapshot(other)).products, null);
    });
    const saved = await call(f.ctx(), { commit: true, token: preview.data.bmsImportRecipeWorkbook.previewToken });
    assert.deepEqual([saved.data.bmsImportRecipeWorkbook.status, saved.data.bmsImportRecipeWorkbook.shop.percent], ["IMPORTED", 39.22]);
  });
});

test("what differs from the shop is named, and doing what the message says clears it", async () => {
  await withShop(async (f) => {
    await ingredient(f, SHRIMP, 0.28, { name: "กุ้งแช่แข็ง" });
    await query("UPDATE bms_products SET cost_price=NULL WHERE tenant_id=$1 AND sku=$2", [f.tenant, SHRIMP]);
    const noVat = (code: string) => !code.startsWith("VAT_");
    const first = await run(f, {}, false);
    assert.deepEqual(codes(first).filter(noVat), ["NAME_DIFFERS B5", `SHOP_COST_MISSING A5`]);
    assert.equal(first.shop!.foodCost, null, "an unknown cost is never shown as a figure");
    const fixed = await run(f, { B5: "กุ้งแช่แข็ง" }, false, { updateCostSkus: [SHRIMP] });
    assert.deepEqual(codes(fixed).filter(noVat), []); assert.equal(fixed.shop!.foodCost, 50.95);
  });
  await withShop(async (f) => {
    await f.product("SAUCE-ING", 2, 0); await f.product("SAUCE", null, 20);
    await upsertProductRecipe(f.tenant, { productSku: "SAUCE", size: "BASE", outputQty: 1, active: true, items: [{ sku: "SAUCE-ING", size: "BASE", qty: 1 }] } as any, f.actor);
    const saved = await confirm(f, {}); assert.equal(saved.status, "IMPORTED");
    const current = (await query("SELECT id FROM bms_product_recipes WHERE tenant_id=$1 AND product_sku=$2", [f.tenant, MENU])).rows[0];
    const sauce = (await query("SELECT id FROM bms_product_recipes WHERE tenant_id=$1 AND product_sku='SAUCE'", [f.tenant])).rows[0];
    await upsertProductRecipe(f.tenant, { id: undefined, productSku: MENU, size: "STD", outputQty: 1, active: true,
      directItems: [{ sku: SHRIMP, size: "STD", qty: 1 }], subrecipes: [{ recipeId: sauce.id, qty: 1 }] } as any, f.actor);
    assert.ok(current);
    const before = await snapshot(f), refused = await run(f, { B21: 3 }, true, { acknowledgeWarnings: true });
    assert.ok(codes(refused).includes("MENU_HAS_SUBRECIPES B19"), JSON.stringify(codes(refused))); assert.deepEqual(await snapshot(f), before);
    assert.equal((await run(f, { B19: "NEW-MENU", B21: 4 }, false)).status, "READY", "another menu code is accepted");
  });
});

test("an ingredient the shop has switched off still costs and still leaves stock when the menu sells", async () => {
  await withShop(async (f) => {
    await ingredient(f, SHRIMP, 0.28);
    await query("UPDATE bms_products SET active=FALSE WHERE tenant_id=$1 AND sku=$2", [f.tenant, SHRIMP]);
    const saved = await confirm(f, {}); assert.equal(saved.status, "IMPORTED"); assert.equal(saved.shop!.foodCost, 50.95);
    assert.equal((await query("SELECT active FROM bms_products WHERE tenant_id=$1 AND sku=$2", [f.tenant, SHRIMP])).rows[0].active, false, "the import does not switch it back on");
    await query("UPDATE bms_products SET active=TRUE WHERE tenant_id=$1 AND sku=$2", [f.tenant, MENU]); // The person opens the menu for sale.
    const client = await getClient();
    try {
      const { lines } = await resolveStockConsumptionInTx(client, f.tenant, { sku: MENU, size: "STD", qty: 3 } as any);
      assert.equal(lines.find((line) => line.sku === SHRIMP)!.qty, 402);
    } finally { client.release(); }
  });
});
