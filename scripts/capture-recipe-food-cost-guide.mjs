// Captures the screens shown on /learn/recipe-food-cost with that guide's own example (mocked API only).
// Usage, from apps/web: BMS_SMOKE_URL=http://127.0.0.1:3107 npx tsx ../../scripts/capture-recipe-food-cost-guide.mjs [--import-only]
import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { calculatePricePlan } from "../apps/web/lib/bms/restaurantPricePlanning.ts";
import { calculateRecipeCostEstimate } from "../apps/web/lib/bms/recipeCosting.ts";
import { calculateRecipeWorkbook, evaluateRecipeWorkbook } from "../apps/web/lib/bms/recipeWorkbook.ts";
import { recipeFoodCostExample as example } from "../apps/web/lib/learning/recipeFoodCostFlow.ts";
const { chromium } = await import(process.env.BMS_PLAYWRIGHT_MODULE || "playwright");

const base = process.env.BMS_SMOKE_URL || "http://127.0.0.1:3107";
assert.ok(["localhost", "127.0.0.1"].includes(new URL(base).hostname), "Local mocked server only");
const output = fileURLToPath(new URL("../apps/web/public/guides/recipe-food-cost/", import.meta.url));
const importOnly = process.argv.includes("--import-only");
await mkdir(output, { recursive: true });
const recipeId = "00000000-0000-4000-8000-000000000001";
const skus = ["SHRIMP", "RICE", "EGG", "VEGETABLES"];
const sizes = ["GRAM", "GRAM", "PIECE", "GRAM"];
const XLSX = createRequire(new URL("../apps/web/package.json", import.meta.url))("xlsx");
const workbook = await readFile(new URL("bms-food-cost-workbook-th.xlsx", new URL("../apps/web/public/guides/recipe-food-cost/", import.meta.url)));
const asFile = (buffer) => ({ name: "bms-food-cost-workbook-th.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer });
const wrongWorkbook = () => { const book = XLSX.read(workbook, { cellFormula: true }), sheet = book.Sheets["4 เมนูของคุณ"];
  sheet.D5 = { t: "s", v: "80 กรัม" }; sheet.E8 = { t: "n", v: 180 }; return XLSX.write(book, { type: "buffer", bookType: "xlsx" }); };
// The real evaluator judges the real file; only the shop (new, VAT registered, price includes 7%) is assumed.
const previewImport = (cells) => {
  const { issues, input, comparison } = evaluateRecipeWorkbook(cells);
  const base = { status: "INVALID", issues, comparison, items: [], shop: null, previewToken: null, recipeId: null, recipeVersion: null, recipeActive: null, menuSku: input?.menu.sku ?? null };
  if (!input) return base;
  const { menu, ingredients } = input, created = (item, role) => ({ sku: item.sku, name: item.name, role, action: "CREATE", fileCost: item.unitCost ?? null, shopCost: null });
  return { ...base, status: "READY", previewToken: "example", items: [...ingredients.map((item) => created(item, "INGREDIENT")), created(menu, "MENU")],
    shop: { ...calculateRecipeWorkbook(menu, ingredients), price: menu.price, vatMode: menu.vatMode, vatPercent: menu.vatPercent } };
};
const text = {
  th: { menu: "ข้าวผัดกุ้ง", labor: "ค่าแรงครัวตัวอย่าง", gas: "บิลแก๊สตัวอย่าง", none: "ไม่ใช้ไฟฟ้าในสูตรนี้", q: "บิลเครื่องปรุง พ.ย. 2026 หารต้นทุนวัตถุดิบเดือนเดียวกัน",
    edit: "แก้ไข", cost: "ต้นทุนประมาณการสูตร", price: "จำลองราคาและจุดคุ้มทุน", included: "ราคารวม VAT", calculate: /คำนวณตัวอย่าง/, result: "ผลจำลองสถานการณ์", label: "หน้าร้าน", source: "ตัวอย่างข้าวผัดกุ้ง ธ.ค. 2026",
    open: "นำเข้าสูตรจาก Excel", other: "เลือกไฟล์อื่น", errors: /พบ 2 จุดที่ต้องแก้/, compare: "เทียบผลในไฟล์กับ BMS" },
  en: { menu: "Shrimp fried rice", labor: "Example kitchen wage", gas: "Example gas bill", none: "No electricity in this recipe", q: "Seasoning bills Nov 2026 ÷ ingredient cost of the same month",
    edit: "Edit", cost: "Recipe cost estimate", price: "Price & break-even scenarios", included: "VAT included", calculate: /Calculate preview/, result: "Scenario results", label: "Dine-in", source: "Shrimp fried rice example, Dec 2026",
    open: "Import a recipe from Excel", other: "Choose another file", errors: /2 things to fix/, compare: "Your file compared with BMS" },
};

const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  await Promise.all(["th", "en"].map(async (lang) => {
    const t = text[lang];
    const directItems = example.ingredients.map((item, i) => ({ sku: skus[i], size: sizes[i], qty: item.qty, yieldPercent: item.yieldPercent }));
    const costAssumptions = { labor: { quantity: 5, rate: 60, source: t.labor }, electricity: { quantity: 0, rate: 0, source: t.none },
      gas: { quantity: 0.028, rate: 30, source: t.gas }, qFactor: { percent: example.qFactorPercent, source: t.q } };
    const cost = calculateRecipeCostEstimate({ outputQty: 1, assumptions: costAssumptions, directItems,
      ingredients: example.ingredients.map((item, i) => ({ sku: skus[i], size: sizes[i], qty: item.qty, unitCost: String(item.unitCost) })) });
    assert.equal(cost.foodUnitCost, Number(example.foodCost));
    const [now] = calculatePricePlan({ recipeId, assumptionSource: "x", dailyFixedCost: null, dailyTargetProfit: 0, scenarios: [{ label: "x", price: 139,
      vatMode: "INCLUSIVE", vatPercent: 7, gpPercent: 0, gpBasis: "NET_REVENUE", extraUnitCost: 0, expectedDailyUnits: null, targetMarginPercent: null }] }, null, cost.foodUnitCost);
    const recipe = { id: recipeId, productSku: "SHRIMP-FRIED-RICE", size: "PLATE", version: 1, outputQty: 1, active: true,
      items: directItems, directItems, subrecipes: [], sopSteps: [], costAssumptions };
    const respond = (q, variables) => {
      if (q.includes("MyBmsPermissions")) return { myBmsPermissions: ["product.view", "product.edit", "report.view"] };
      if (q.includes("query RestaurantPricePlan")) return { bmsRestaurantPricePlan: { status: "OK", errorCode: null,
        estimate: { recipeId, recipeVersion: 1, calculatedAt: "2026-12-26T03:00:00.000Z", status: cost.status, totalUnitCost: cost.totalUnitCost, foodUnitCost: cost.foodUnitCost, qFactor: { percent: example.qFactorPercent } },
        scenarios: calculatePricePlan(variables.input, cost.totalUnitCost, cost.foodUnitCost) } };
      if (q.includes("StockRecipeCost")) return { bmsRecipeCostEstimate: { recipeId, recipeVersion: 1, outputQty: 1, calculatedAt: "2026-12-26T03:00:00.000Z", currency: "THB", ...cost,
        foodCost: { status: "COMPLETE", sellingPrice: 139, netRevenue: now.netRevenue, foodCostPercent: now.foodCostPercent } } };
      if (q.includes("StockModelCapabilities")) return { bmsStoreProfile: { businessArchetype: "restaurant" },
        bmsStoreCapabilities: [{ capability: "RECIPE", enabled: true, configured: true, status: "ON", source: "MANUAL", gating: true }] };
      if (q.includes("StockModelProducts")) return { bmsProducts: { items: [{ sku: recipe.productSku, name: t.menu, active: true, variants: [{ size: "PLATE" }] }] } };
      if (q.includes("query StockModel(")) return { bmsProductStockPolicy: { productSku: recipe.productSku, stockPolicy: "RECIPE", baseUnit: "PORTION", displayUnit: null, displayPrecision: 0,
        lotTracking: false, expiryTracking: false, fefo: false, kitchenStation: null, kitchenStationId: null, scaleItemCode: null, scaleSize: null },
      bmsProductRecipes: [recipe], bmsProductModifiers: [], bmsProductBundleItems: [] };
      if (q.includes("KitchenStationSlas")) return { bmsKitchenStationSlas: [] };
      if (q.includes("KitchenStations")) return { bmsKitchenStations: [], bmsUnmappedKitchenStationNames: [] };
      if (q.includes("StockModelLocations")) return { bmsLocations: [] };
      if (q.includes("bmsActingTenant")) return { bmsActingTenant: null };
      return {};
    };
    const context = await browser.newContext({ viewport: { width: 1280, height: 1600 }, deviceScaleFactor: 2, colorScheme: "light", serviceWorkers: "block" });
    await context.addCookies([{ name: "ADMIN_COOKIE", value: "fixture", url: base }, { name: "lang", value: lang, url: base }, { name: "theme", value: "light", url: base }]);
    await context.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== new URL(base).origin) return route.abort();
      if (!/\/api\/|\/graphql$/.test(url.pathname)) return route.continue();
      if (url.pathname === "/api/auth/me") return route.fulfill({ json: { isAuthenticated: true, admin: { id: "1", role: "Administrator", name: "Example", language: lang } } });
      const { query = "", variables = {} } = url.pathname.endsWith("/graphql") ? route.request().postDataJSON() || {} : {};
      if (query.includes("ImportRecipeWorkbook")) {
        assert.equal(variables.commit, false, "capture must never write");
        return route.fulfill({ json: { data: { bmsImportRecipeWorkbook: previewImport(variables.cells) } } });
      }
      assert.ok(!/^\s*mutation/.test(query), "capture must never write");
      return route.fulfill({ json: query ? { data: respond(query, variables) } : {} });
    });
    const page = await context.newPage();
    page.setDefaultTimeout(20000);
    const dialog = page.getByRole("dialog");
    // Crops the open dialog between two elements so each picture shows one task.
    const capture = async (name, from, to, pad = 14) => {
      await page.mouse.move(0, 0); // no hovered row in the picture
      await page.waitForTimeout(400);
      const box = await page.locator(".ant-modal-content").last().boundingBox();
      const a = await from.boundingBox(), b = await to.boundingBox();
      const y = Math.max(0, a.y - pad);
      await page.screenshot({ path: `${output}${lang}-${name}.png`, animations: "disabled",
        clip: { x: box.x + 12, y, width: box.width - 24, height: b.y + b.height + pad - y } });
    };
    await page.goto(`${base}/admin/stock-models?sku=${recipe.productSku}`, { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: t.open, exact: true }).click();
    const upload = (buffer) => dialog.locator('input[type="file"]').setInputFiles(asFile(buffer));
    await upload(wrongWorkbook());
    await capture("import-errors", dialog.locator(".ant-alert").filter({ hasText: t.errors }), dialog.locator(".ant-table").last(), 8);
    await dialog.getByRole("button", { name: t.other, exact: true }).click();
    await upload(workbook);
    await capture("import-compare", dialog.getByText(t.compare, { exact: true }), dialog.locator(".ant-table").first(), 8);
    await dialog.locator(".ant-modal-close").click();
    if (importOnly) { await context.close(); console.log(`captured ${lang} import`); return; }
    const row = page.locator(`tr[data-row-key="${recipeId}"]`);
    await row.getByRole("button", { name: t.edit, exact: true }).click();
    await dialog.locator("#items_0_usableQty").fill("80");
    assert.equal(await dialog.locator("#items_0_qty").inputValue(), "134");
    await dialog.locator("#items_0_sku").scrollIntoViewIfNeeded();
    await dialog.locator("#items_0_usableQty").blur();
    await capture("yield", dialog.locator("#items_0_sku"), dialog.locator("#items_0_yieldPercent"), 22);
    await dialog.locator("#costs_qFactor_source").scrollIntoViewIfNeeded();
    await capture("q-factor", dialog.locator("#costs_qFactor_enabled"), dialog.locator("#costs_qFactor_source"), 18);
    await dialog.locator(".ant-modal-close").click();
    await row.locator(".ant-table-row-expand-icon").click();
    await page.getByRole("button", { name: t.cost, exact: true }).click();
    const card = dialog.locator(".ant-card");
    await card.getByText(/39\.22%/).waitFor();
    await capture("cost", card.locator(".ant-table"), card.getByText(/129\.91/).last());
    await dialog.locator(".ant-modal-close").click();
    await page.getByRole("button", { name: t.price, exact: true }).click();
    await dialog.locator("#assumptionSource").fill(t.source);
    await dialog.locator("#scenarios_0_label").fill(t.label);
    await dialog.locator(".ant-select-selector").nth(1).click();
    await page.locator(".ant-select-item-option").filter({ hasText: t.included }).click();
    for (const [name, value] of [["price", "139"], ["vatPercent", "7"], ["targetFoodCostPercent", "35"]]) await dialog.locator(`#scenarios_0_${name}`).fill(value);
    await dialog.getByRole("button", { name: t.calculate }).click();
    const result = dialog.getByRole("region", { name: t.result });
    await result.getByText(/155\.77/).waitFor();
    await result.getByText(/73\.12/).first().scrollIntoViewIfNeeded();
    await result.getByText(/155\.77/).scrollIntoViewIfNeeded();
    await capture("price", result.locator(".ant-card").first(), result.getByText(/73\.12/).first(), 10);
    await context.close();
    console.log(`captured ${lang}`);
  }));
} finally { await browser.close(); }
