import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { getClient, query } from "../apps/web/lib/db.ts";
import { duplicateProductConfiguration } from "../apps/web/lib/bms/productConfiguration.ts";
import { listProductRecipes, upsertProductRecipe } from "../apps/web/lib/bms/productRecipes.ts";

// Run ONLY through run-contract-tests.mjs db recipe-versioning, against the restored disposable DB.
// All rows belong to the exact tenant UUID created by each fixture; cleanup cannot touch real shops.
async function fixture(work: (tenant: string, save: (patch?: any) => ReturnType<typeof upsertProductRecipe>) => Promise<void>) {
  const tenant = randomUUID();
  await query(`INSERT INTO bms_tenants (id,name,slug) VALUES ($1,$2,$3)`,
    [tenant, "FAKE recipe version contract", `fake-recipe-version-${tenant}`]);
  try {
    for (const sku of ["FAKE-MENU", "FAKE-RICE"]) {
      await query(`INSERT INTO bms_products (tenant_id,sku,name,price,active,vat_category) VALUES ($1,$2,$2,10,FALSE,'V')`, [tenant, sku]);
    }
    const save = (patch: any = {}) => upsertProductRecipe(tenant, {
      productSku: "FAKE-MENU", size: "PLATE", outputQty: 1, active: true,
      items: [{ sku: "FAKE-RICE", size: "GRAM", qty: 100 }], ...patch,
    });
    await work(tenant, save);
  } finally {
    // Products deliberately do not cascade from a tenant. Remove recipe references before
    // ingredients, and clean only this fixture's UUID (never a name/prefix or a real shop).
    const client = await getClient();
    try {
      await client.query("BEGIN");
      for (const table of ["bms_product_recipe_subrecipes", "bms_product_recipes", "bms_products", "bms_audit_log"]) {
        await client.query(`DELETE FROM ${table} WHERE tenant_id=$1`, [tenant]);
      }
      await client.query(`DELETE FROM bms_tenants WHERE id=$1`, [tenant]);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally { client.release(); }
    assert.equal((await query(`SELECT id FROM bms_tenants WHERE id=$1`, [tenant])).rowCount, 0);
  }
}

test("DB recipe edits append content and atomically audit the source/new ids", async () => {
  await fixture(async (tenant, save) => {
    const first = await save();
    const second = await save({ id: first.id, outputQty: 2 });
    assert.notEqual(second.id, first.id); assert.equal(second.version, first.version + 1);
    const recipes = await listProductRecipes(tenant, "FAKE-MENU", "PLATE");
    const old = recipes.find(r => r.id === first.id)!;
    assert.equal(old.outputQty, 1); assert.equal(old.active, false);
    assert.deepEqual(old.items, first.items);
    assert.equal(recipes.filter(r => r.active).length, 1);
    const audit = await query(`SELECT meta FROM bms_audit_log WHERE tenant_id=$1 AND target=$2 AND action='product.recipe_upsert'`, [tenant, second.id]);
    assert.equal(audit.rowCount, 1); assert.equal(audit.rows[0].meta.sourceRecipeId, first.id);
    const unchanged = await save({ id: second.id, outputQty: 2 });
    assert.equal(unchanged.id, second.id);
    assert.equal((await listProductRecipes(tenant, "FAKE-MENU")).length, 2);
  });
});

test("DB inactive edit preserves the active version and status-only activation keeps the id", async () => {
  await fixture(async (tenant, save) => {
    const first = await save();
    const draft = await save({ id: first.id, outputQty: 2, active: false });
    let recipes = await listProductRecipes(tenant, "FAKE-MENU");
    assert.equal(recipes.find(r => r.active)?.id, first.id);
    const activated = await save({ id: draft.id, outputQty: 2, active: true });
    assert.equal(activated.id, draft.id);
    recipes = await listProductRecipes(tenant, "FAKE-MENU");
    assert.equal(recipes.length, 2); assert.equal(recipes.find(r => r.active)?.id, draft.id);
  });
});

test("DB invalid component rolls back new version, old deactivation and audit", async () => {
  await fixture(async (tenant, save) => {
    const first = await save();
    await assert.rejects(save({ id: first.id, items: [{ sku: "FAKE-MISSING", size: "GRAM", qty: 1 }] }));
    assert.deepEqual(await listProductRecipes(tenant, "FAKE-MENU"), [first]);
    const audit = await query(`SELECT count(*)::int AS n FROM bms_audit_log WHERE tenant_id=$1 AND action='product.recipe_upsert'`, [tenant]);
    assert.equal(audit.rows[0].n, 1);
  });
});

test("DB tenant-bound service cannot edit another tenant's recipe id", async () => {
  await fixture(async (tenantA, saveA) => {
    const first = await saveA();
    await fixture(async (_tenantB, saveB) => {
      await assert.rejects(saveB({ id: first.id, outputQty: 2 }), /ไม่พบสูตรนี้ในร้าน/);
    });
    assert.deepEqual(await listProductRecipes(tenantA, "FAKE-MENU"), [first]);
  });
});

test("DB concurrent edits allocate distinct versions under the product lock", async () => {
  await fixture(async (tenant, save) => {
    const first = await save();
    const edits = await Promise.all([2, 3, 4, 5].map(outputQty => save({ id: first.id, outputQty, active: false })));
    assert.deepEqual(edits.map(r => r.version).sort((a,b) => a-b), [2, 3, 4, 5]);
    assert.equal(new Set(edits.map(r => r.id)).size, 4);
    const recipes = await listProductRecipes(tenant, "FAKE-MENU");
    assert.equal(recipes.length, 5); assert.equal(recipes.find(r => r.active)?.id, first.id);
  });
});

test("DB a duplicated menu keeps yield, labour, energy, Q-Factor, steps, subrecipes and unit code", async () => {
  await fixture(async (tenant) => {
    await query(`INSERT INTO bms_products (tenant_id,sku,name,price,active,vat_category) VALUES ($1,'FAKE-SAUCE','FAKE-SAUCE',10,FALSE,'V')`, [tenant]);
    const sauce = await upsertProductRecipe(tenant, { productSku: "FAKE-SAUCE", size: "GRAM", outputQty: 100, active: true,
      directItems: [{ sku: "FAKE-RICE", size: "GRAM", qty: 100 }] });
    await upsertProductRecipe(tenant, { productSku: "FAKE-MENU", size: "PLATE", outputQty: 2, active: true,
      directItems: [{ sku: "FAKE-RICE", size: "GRAM", qty: 100, yieldPercent: 80 }],
      subrecipes: [{ recipeId: sauce.id, qty: 10 }], sopSteps: ["FAKE wash", "FAKE boil"],
      costAssumptions: { labor: { quantity: 5, rate: 60, source: "FAKE" }, qFactor: { percent: 5, source: "FAKE" } } as any });
    await query(`INSERT INTO bms_product_packs (tenant_id,product_sku,size,pack_code,unit_name,unit_code,base_qty,price,is_base,active)
      SELECT $1,'FAKE-MENU','PLATE','BASE','FAKE unit',(SELECT unit_code FROM bms_product_packs WHERE unit_code IS NOT NULL LIMIT 1),1,10,TRUE,TRUE`, [tenant]);

    await duplicateProductConfiguration(tenant, "FAKE-MENU", "FAKE-COPY", "FAKE copy");
    const facts = async (sku: string) => (await listProductRecipes(tenant, sku)).map(({ id: _id, productSku: _sku, ...rest }) => rest);
    const original = await facts("FAKE-MENU");
    assert.equal(original[0].directItems[0].yieldPercent, 80);
    assert.equal(original[0].costAssumptions.qFactor?.percent, 5);
    assert.deepEqual(await facts("FAKE-COPY"), original);
    const units = async (sku: string) => (await query(`SELECT unit_name, unit_code FROM bms_product_packs WHERE tenant_id=$1 AND product_sku=$2`, [tenant, sku])).rows;
    assert.deepEqual(await units("FAKE-COPY"), await units("FAKE-MENU"));
  });
});
