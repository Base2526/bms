import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import { getClient } from "@/lib/db";
import { insertAuditInTx } from "./audit";
import { enforceProductQuota } from "./entitlements";
import { upsertProductRecipe } from "./productRecipes";
import { getVariantBasePriceInTx } from "./productPacks";
import { upsertProduct } from "./products";
import { getRecipeCostEstimate } from "./recipeCostEstimates";
import type { RecipeCostAssumptions } from "./recipeCosting";
import { sameRecipeDefinition, type RecipeComponentInput } from "./recipeDefinition";
import {
  RECIPE_WORKBOOK_MAX_CELLS, RECIPE_WORKBOOK_MAX_TEXT, calculateRecipeWorkbook, evaluateRecipeWorkbook,
  type RecipeWorkbookCell, type RecipeWorkbookComparison, type RecipeWorkbookInput, type RecipeWorkbookIssue, type RecipeWorkbookMenu,
} from "./recipeWorkbook";
import { isCapabilityEnabledInTx } from "./storeCapabilities";
import { beginTenantTx } from "./tenant";

export type RecipeWorkbookStatus = "INVALID" | "READY" | "CHANGED" | "IMPORTED" | "UNCHANGED";
export type RecipeWorkbookItem = { sku: string; name: string; role: "INGREDIENT" | "MENU"; action: "CREATE" | "USE_EXISTING" | "UPDATE_COST" | "NEW_VERSION";
  fileCost: number | null; shopCost: number | null };
type Figures = ReturnType<typeof calculateRecipeWorkbook>;
export type RecipeWorkbookResult = {
  status: RecipeWorkbookStatus; issues: RecipeWorkbookIssue[]; comparison: RecipeWorkbookComparison[]; items: RecipeWorkbookItem[];
  /** What the recipe screen will show with this shop's costs, price and VAT. Null while the file is invalid. */
  shop: (Figures & { price: number; vatMode: RecipeWorkbookMenu["vatMode"]; vatPercent: number }) | null;
  previewToken: string | null; recipeId: string | null; recipeVersion: number | null; recipeActive: boolean | null; menuSku: string | null;
};
type ProductState = { sku: string; name: string; active: boolean; cost_price: string | null; stock_policy: string; base_unit: string; sizes: string[] };
type RecipeState = { id: string; version: number; output_qty: number; active: boolean; items: RecipeComponentInput[];
  sop_steps: string[] | null; cost_assumptions: RecipeCostAssumptions | null; has_subrecipes: boolean };

const STOCKED = new Set(["DIRECT", "WEIGHTED", "PACK"]);

function assertCells(cells: readonly RecipeWorkbookCell[]) {
  if (!Array.isArray(cells) || cells.length > RECIPE_WORKBOOK_MAX_CELLS || new Set(cells.map((cell) => cell?.ref)).size !== cells.length
    || cells.some((cell) => !/^[A-L]\d{1,2}$/.test(cell?.ref ?? "") || String(cell.text ?? "").length > RECIPE_WORKBOOK_MAX_TEXT + 1)) {
    throw new Error("ข้อมูลจากไฟล์ไม่ถูกต้อง กรุณาเลือกไฟล์ใหม่");
  }
}

async function readShop(client: PoolClient, tenantId: string, input: RecipeWorkbookInput, lock: boolean) {
  const skus = [input.menu.sku, ...input.ingredients.map((item) => item.sku)].sort();
  // Same first lock as upsertProduct(), then products in SKU order: two imports queue instead of deadlocking.
  if (lock) {
    await client.query("SELECT id FROM bms_tenants WHERE id = $1 FOR UPDATE", [tenantId]);
    await client.query("SELECT sku FROM bms_products WHERE tenant_id = $1 AND sku = ANY($2::text[]) ORDER BY sku FOR UPDATE", [tenantId, skus]);
  }
  const products = (await client.query<ProductState>(
    `SELECT p.sku, p.name, p.active, p.cost_price::text AS cost_price,
            COALESCE(s.stock_policy, 'DIRECT') AS stock_policy, COALESCE(s.base_unit, 'PIECE') AS base_unit, v.sizes
       FROM bms_products p
       LEFT JOIN bms_product_stock_policies s ON s.tenant_id = p.tenant_id AND s.product_sku = p.sku
       CROSS JOIN LATERAL (
         SELECT COALESCE(array_agg(code ORDER BY code), '{}') AS sizes FROM (
           SELECT code FROM bms_product_variants WHERE tenant_id = p.tenant_id AND product_sku = p.sku AND active
           UNION SELECT i.size FROM bms_inventory i WHERE i.tenant_id = p.tenant_id AND i.product_sku = p.sku
              AND NOT EXISTS (SELECT 1 FROM bms_product_variants x WHERE x.tenant_id = p.tenant_id AND x.product_sku = p.sku)) c) v
      WHERE p.tenant_id = $1 AND p.sku = ANY($2::text[]) ORDER BY p.sku`, [tenantId, skus])).rows;
  const menuSize = products.find((row) => row.sku === input.menu.sku)?.sizes[0] ?? "STD";
  const menuPrice = await getVariantBasePriceInTx(client, tenantId, input.menu.sku, menuSize, null, true);
  const recipes = (await client.query<RecipeState>(
    `SELECT r.id, r.version, r.output_qty, r.active, r.sop_steps, r.cost_assumptions,
            COALESCE(r.direct_items, (SELECT jsonb_agg(jsonb_build_object('sku', i.component_sku, 'size', i.component_size, 'qty', i.qty))
              FROM bms_product_recipe_items i WHERE i.tenant_id = r.tenant_id AND i.recipe_id = r.id), '[]'::jsonb) AS items,
            EXISTS (SELECT 1 FROM bms_product_recipe_subrecipes c WHERE c.tenant_id = r.tenant_id AND c.recipe_id = r.id) AS has_subrecipes
       FROM bms_product_recipes r WHERE r.tenant_id = $1 AND r.product_sku = $2 AND r.size = $3 ORDER BY r.version DESC`,
    [tenantId, input.menu.sku, menuSize])).rows;
  const profile = (await client.query<{ vat_registered: boolean | null; price_includes_vat: boolean | null; vat_rate: string | null; vat_category: string | null }>(
    `SELECT s.vat_registered, s.price_includes_vat, s.vat_rate::text AS vat_rate,
            (SELECT vat_category FROM bms_products WHERE tenant_id = $1 AND sku = $2) AS vat_category
       FROM bms_store_profile s WHERE s.tenant_id = $1`, [tenantId, input.menu.sku])).rows[0] ?? null;
  return { products, menuPrice, recipes, profile, recipeEnabled: await isCapabilityEnabledInTx(client, tenantId, "RECIPE") };
}

/**
 * Preview (commit: false) writes nothing. Commit repeats every check under locks and only writes when the
 * shop still looks exactly as it did in the preview the person confirmed.
 */
export async function importRecipeWorkbook(
  tenantId: string,
  request: { cells: RecipeWorkbookCell[]; previewToken?: string | null; updateCostSkus?: string[] | null; acknowledgeWarnings?: boolean | null },
  options: { commit: boolean; editorId: string }
): Promise<RecipeWorkbookResult> {
  assertCells(request.cells);
  const { issues, input, comparison } = evaluateRecipeWorkbook(request.cells);
  const base: RecipeWorkbookResult = { status: "INVALID", issues, comparison, items: [], shop: null, previewToken: null, recipeId: null, recipeVersion: null, recipeActive: null, menuSku: input?.menu.sku ?? null };
  if (!input) return base;

  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId, { editorId: options.editorId });
    const shop = await readShop(client, tenantId, input, options.commit);
    const { menu } = input, bySku = new Map(shop.products.map((row) => [row.sku, row]));
    const add = (level: RecipeWorkbookIssue["level"], code: RecipeWorkbookIssue["code"], cell: string | null, found: string | null, params: Record<string, string> = {}) =>
      issues.push({ level, code, cell, found, params });

    if (!shop.recipeEnabled) add("ERROR", "RECIPE_DISABLED", null, null);
    const creates = [menu, ...input.ingredients].filter((item) => !bySku.has(item.sku)).length;
    if (creates) {
      try { await enforceProductQuota(tenantId, client, creates); }
      catch (error) { add("ERROR", "QUOTA", null, null, { detail: error instanceof Error ? error.message : "" }); }
    }
    const sizeOf = (sku: string, cell: string) => {
      const current = bySku.get(sku);
      if (!current) return "STD";
      if (current.sizes.length !== 1) add("ERROR", "SIZE_UNCLEAR", cell, sku, { sizes: current.sizes.join(", ") || "-" });
      return current.sizes[0] ?? "STD";
    };
    const chosen = new Set(request.updateCostSkus ?? []);
    const lines = input.ingredients.map((item) => {
      const current = bySku.get(item.sku), size = sizeOf(item.sku, `A${item.row}`);
      if (!current) return { ...item, size, current: null, shopCost: null, cost: item.unitCost as number | null, update: false };
      if (!STOCKED.has(current.stock_policy)) add("ERROR", "INGREDIENT_POLICY", `A${item.row}`, item.sku, { policy: current.stock_policy });
      if (current.base_unit !== item.baseUnit) add("ERROR", "BASE_UNIT_MISMATCH", `C${item.row}`, item.baseUnit, { shop: current.base_unit });
      if (current.name.trim() !== item.name) add("WARNING", "NAME_DIFFERS", `B${item.row}`, item.name, { shop: current.name });
      const shopCost = current.cost_price == null ? null : Number(current.cost_price);
      const update = chosen.has(item.sku) && shopCost !== item.unitCost;
      if (shopCost == null && !update) add("WARNING", "SHOP_COST_MISSING", `A${item.row}`, item.sku);
      return { ...item, size, current, shopCost, cost: update ? item.unitCost : shopCost, update };
    });

    const currentMenu = bySku.get(menu.sku) ?? null, menuSize = sizeOf(menu.sku, "B19");
    // A recipe that is in use never loses to an upload: its successor waits until someone activates it.
    const activeRecipe = shop.recipes.find((row) => row.active) ?? null, latest = activeRecipe ?? shop.recipes[0] ?? null;
    if (currentMenu) {
      if (currentMenu.stock_policy !== "RECIPE") add("ERROR", "MENU_POLICY", "B19", menu.sku, { policy: currentMenu.stock_policy });
      if (latest?.has_subrecipes) add("ERROR", "MENU_HAS_SUBRECIPES", "B19", menu.sku);
      if (currentMenu.name.trim() !== menu.name) add("WARNING", "NAME_DIFFERS", "B20", menu.name, { shop: currentMenu.name });
      if (shop.menuPrice !== menu.price) add("WARNING", "PRICE_DIFFERS", "B23", String(menu.price), { shop: (shop.menuPrice ?? 0).toFixed(2) });
    }

    // The recipe screen uses the shop's VAT, not the file's.
    const category = currentMenu ? shop.profile?.vat_category ?? "UNKNOWN" : menu.vatMode === "INCLUSIVE" ? "V" : "UNKNOWN";
    const registered = shop.profile?.vat_registered ?? null;
    const vatKnown = registered === false || (registered === true && (category === "V" || category === "N"));
    const taxed = registered === true && category === "V";
    const vatMode: RecipeWorkbookMenu["vatMode"] = !vatKnown ? menu.vatMode : !taxed ? "NONE" : shop.profile?.price_includes_vat ? "INCLUSIVE" : "EXCLUSIVE";
    const vatPercent = !vatKnown ? menu.vatPercent : taxed ? Number(shop.profile?.vat_rate) : 0;
    if (!vatKnown) add("WARNING", "VAT_UNSET", "B24", menu.vatMode === "NONE" ? "ไม่มี VAT" : "รวม VAT");
    else if (vatMode !== menu.vatMode || vatPercent !== menu.vatPercent) {
      add("WARNING", "VAT_DIFFERS", "B24", menu.vatMode === "NONE" ? "ไม่มี VAT" : `รวม VAT ${menu.vatPercent}%`, { mode: vatMode, percent: String(vatPercent) });
    }
    const price = currentMenu ? shop.menuPrice ?? 0 : menu.price;
    const expected = calculateRecipeWorkbook({ ...menu, price, vatMode, vatPercent }, lines.map((item) => ({ sku: item.sku, qty: item.qty, unitCost: item.cost })));

    const definition = { outputQty: menu.outputQty, items: lines.map((item) => ({ sku: item.sku, size: item.size, qty: item.qty, yieldPercent: item.yieldPercent })) };
    const same = shop.recipes.find((row) => !row.has_subrecipes && row.cost_assumptions?.qFactor?.percent === menu.qFactorPercent
      && sameRecipeDefinition({ outputQty: Number(row.output_qty), items: row.items }, definition)) ?? null;
    const updates = lines.filter((item) => item.update);
    const items: RecipeWorkbookItem[] = [...lines.map((item): RecipeWorkbookItem => ({ sku: item.sku, name: item.current?.name ?? item.name, role: "INGREDIENT",
      action: !item.current ? "CREATE" : item.update ? "UPDATE_COST" : "USE_EXISTING", fileCost: item.unitCost, shopCost: item.shopCost })),
    { sku: menu.sku, name: currentMenu?.name ?? menu.name, role: "MENU", action: !currentMenu ? "CREATE" : same ? "USE_EXISTING" : "NEW_VERSION", fileCost: null, shopCost: null }];
    const previewToken = createHash("sha256").update(JSON.stringify([tenantId, input, shop])).digest("hex");
    const invalid = issues.some((issue) => issue.level === "ERROR");
    const current: RecipeWorkbookResult = { ...base, items, previewToken, status: invalid ? "INVALID" : "READY",
      shop: { ...expected, price, vatMode, vatPercent }, recipeId: same?.id ?? null, recipeVersion: same ? Number(same.version) : null, recipeActive: same?.active ?? null };
    if (invalid || !options.commit) { await client.query("ROLLBACK"); return current; }
    if (request.previewToken !== previewToken) { await client.query("ROLLBACK"); return { ...current, status: "CHANGED" }; }
    if (issues.length && request.acknowledgeWarnings !== true) throw new Error("กรุณารับทราบข้อควรตรวจก่อนนำเข้า");
    if (same && !creates && !updates.length) { await client.query("ROLLBACK"); return { ...current, status: "UNCHANGED" }; }

    for (const item of lines.filter((line) => !line.current)) {
      await upsertProduct(tenantId, { sku: item.sku, name: item.name, price: 0, selling_price_unset: true, cost_price: item.unitCost, creation_template: "INGREDIENT",
        stock_policy: "DIRECT", base_unit: item.baseUnit, variant_codes: ["STD"], sales_surfaces: [] }, options.editorId, undefined, client, { importMode: true });
    }
    for (const item of updates) {
      await client.query("UPDATE bms_products SET cost_price = $3, updated_at = now() WHERE tenant_id = $1 AND sku = $2", [tenantId, item.sku, item.unitCost]);
    }
    if (!currentMenu) {
      await upsertProduct(tenantId, { sku: menu.sku, name: menu.name, price: menu.price, creation_template: "PREPARED_MENU", stock_policy: "RECIPE", base_unit: "PIECE",
        variant_codes: ["STD"], sales_surfaces: ["RETAIL_POS", "RESTAURANT_POS"], ...(menu.vatMode === "INCLUSIVE" ? { vat_category: "V" as const } : {}) },
      options.editorId, undefined, client, { importMode: true });
    }
    let recipe = same ? { id: same.id, version: Number(same.version), active: same.active } : null;
    if (!recipe) {
      const saved = await upsertProductRecipe(tenantId, { productSku: menu.sku, size: menuSize, outputQty: menu.outputQty,
        active: !activeRecipe && !currentMenu?.active, directItems: definition.items,
        // Labour, gas and preparation steps are not in the file; keep what the shop already wrote.
        sopSteps: latest?.sop_steps ?? [],
        costAssumptions: { labor: latest?.cost_assumptions?.labor ?? null, electricity: latest?.cost_assumptions?.electricity ?? null, gas: latest?.cost_assumptions?.gas ?? null,
          qFactor: { percent: menu.qFactorPercent, source: "นำเข้าจาก Excel" } } }, options.editorId, client);
      recipe = { id: saved.id, version: saved.version, active: saved.active };
    }
    // Read the saved rows back through the recipe screen's own query. A difference undoes everything.
    const stored = await getRecipeCostEstimate(tenantId, recipe.id, client);
    if (!stored || stored.ingredientBatchCost !== expected.ingredients || stored.foodUnitCost !== expected.foodCost
      || (stored.qFactor?.batchCost ?? null) !== expected.qFactor) throw new Error("ผลหลังบันทึกไม่ตรงกับตัวอย่าง ระบบยกเลิกทั้งหมดแล้ว กรุณาลองใหม่");
    await insertAuditInTx(client, { tenantId, actor: options.editorId, actorKind: "STAFF", actorUserId: options.editorId, action: "product.recipe_import", target: menu.sku, targetKind: "PRODUCT",
      source: "RECIPE_WORKBOOK", meta: { recipeId: recipe.id, version: recipe.version, active: recipe.active, newRecipe: !same, created: items.filter((item) => item.action === "CREATE").map((item) => item.sku),
        costUpdates: updates.map((item) => ({ sku: item.sku, before: item.shopCost, after: item.unitCost })), warnings: issues.map((issue) => issue.code) } });
    await client.query("COMMIT");
    return { ...current, status: "IMPORTED", recipeId: recipe.id, recipeVersion: recipe.version, recipeActive: recipe.active };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
