import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { createRequire } from "node:module";

// The real download goes through the real reader in a real browser. The API is mocked: the decisions
// themselves are covered by recipe-workbook-contract and recipe-workbook-import-db-contract.
const { chromium } = await import(process.env.BMS_PLAYWRIGHT_MODULE || "playwright");
const XLSX = createRequire(new URL("../apps/web/package.json", import.meta.url))("xlsx");
const base = process.env.BMS_SMOKE_URL || "http://127.0.0.1:3107";
assert.ok(["localhost", "127.0.0.1"].includes(new URL(base).hostname), "Local fixture server only");
const output = ".test-output/recipe-import-browser";
await mkdir(output, { recursive: true });
const mime = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const download = await readFile(new URL("../apps/web/public/guides/recipe-food-cost/bms-food-cost-workbook-th.xlsx", import.meta.url));
const asFile = (name, buffer) => ({ name, mimeType: mime, buffer });
const wrongFile = () => { const book = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([["x"]]), "Sheet1"); return XLSX.write(book, { type: "buffer", bookType: "xlsx" }); };
const editedFile = () => { const book = XLSX.read(download, { cellFormula: true }); book.Sheets["4 เมนูของคุณ"].D5 = { t: "s", v: "80 กรัม" }; return XLSX.write(book, { type: "buffer", bookType: "xlsx" }); };

const comparison = [{ metric: "STOCK_QTY", name: "กุ้งสด", cell: "F5", file: 134, bms: 134, matches: true }, { metric: "INGREDIENTS", name: null, cell: "I19", file: 48.52, bms: 48.52, matches: true },
  { metric: "FOOD_COST", name: null, cell: "I21", file: 50.95, bms: 50.95, matches: true }, { metric: "FOOD_COST_PERCENT", name: null, cell: "I23", file: 39.22, bms: 39.22, matches: true }];
const answer = (patch) => ({ status: "READY", previewToken: "token-1", menuSku: "DEMO-FC-FRIEDRICE", recipeId: null, recipeVersion: null, recipeActive: null, issues: [], comparison, items: [], shop: null, ...patch });
const ready = (costs, patch = {}) => answer({
  issues: [{ level: "WARNING", code: "COST_ROUNDED", cell: "G6", found: "45", params: { exact: "0.045", stored: "0.05", percent: "+11.1" } }],
  items: [{ sku: "DEMO-FC-SHRIMP", name: "กุ้งสด", role: "INGREDIENT", action: costs.length ? "UPDATE_COST" : "USE_EXISTING", fileCost: 0.28, shopCost: 0.35 },
    { sku: "DEMO-FC-RICE", name: "ข้าวสาร", role: "INGREDIENT", action: "CREATE", fileCost: 0.04, shopCost: null }, { sku: "DEMO-FC-FRIEDRICE", name: "ข้าวผัดกุ้ง", role: "MENU", action: "CREATE", fileCost: null, shopCost: null }],
  shop: { price: 139, vatMode: "INCLUSIVE", vatPercent: 7, ingredients: costs.length ? 48.52 : 57.9, qFactor: costs.length ? 2.43 : 2.9, foodCost: costs.length ? 50.95 : 60.8, net: 129.91, percent: costs.length ? 39.22 : 46.8, target: 155.77 }, ...patch });

const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  for (const lang of ["th", "en"]) for (const width of [1280, 390]) {
    const th = lang === "th", context = await browser.newContext({ viewport: { width, height: 1000 }, serviceWorkers: "block" });
    await context.addCookies([{ name: "ADMIN_COOKIE", value: "FAKE-fixture", url: base }, { name: "lang", value: lang, url: base }]);
    let permissions = ["product.view", "product.edit"], commits = 0, selected = null;
    const calls = [];
    await context.route("**/*", async route => {
      const url = new URL(route.request().url());
      if (url.origin !== new URL(base).origin) return route.abort();
      if (!/\/api\/|\/graphql$/.test(url.pathname)) return route.continue();
      let json = {};
      if (url.pathname === "/api/auth/me") json = { isAuthenticated: true, admin: { id: "FAKE", role: "Administrator", name: "FAKE admin", language: lang } };
      else if (url.pathname.endsWith("/graphql")) {
        const { query: q = "", variables = {} } = route.request().postDataJSON() || {};
        let data = {};
        if (q.includes("MyBmsPermissions")) data = { myBmsPermissions: permissions };
        else if (q.includes("ImportRecipeWorkbook")) {
          calls.push(variables);
          const costs = variables.updateCostSkus ?? [], usable = variables.cells.find(cell => cell.ref === "D5");
          if (usable.text) data = { bmsImportRecipeWorkbook: answer({ status: "INVALID", previewToken: null, comparison: [], issues: [
            { level: "ERROR", code: "NOT_A_NUMBER", cell: "D5", found: "80 กรัม", params: { label: "ใช้ได้จริง" } }, { level: "ERROR", code: "YIELD_RANGE", cell: "E8", found: "180", params: { label: "Yield %", min: ">0" } }] }) };
          else if (!variables.commit) data = { bmsImportRecipeWorkbook: ready(costs) };
          else data = { bmsImportRecipeWorkbook: ++commits === 1 ? ready(costs, { status: "CHANGED", previewToken: "token-2" })
            : ready(costs, { status: "IMPORTED", recipeId: "recipe-1", recipeVersion: 1, recipeActive: true }) };
        } else if (q.includes("StockModelCapabilities")) data = { bmsStoreProfile: { businessArchetype: "restaurant" },
          bmsStoreCapabilities: [{ capability: "RECIPE", enabled: true, configured: true, status: "ON", source: "MANUAL", gating: true }] };
        else if (q.includes("StockModelProducts")) data = { bmsProducts: { items: [{ sku: "DEMO-FC-FRIEDRICE", name: "ข้าวผัดกุ้ง", active: false, variants: [{ size: "STD" }] }] } };
        else if (q.includes("query StockModel(")) { selected = JSON.stringify(variables); data = {
          bmsProductStockPolicy: { productSku: "DEMO-FC-FRIEDRICE", stockPolicy: "RECIPE", baseUnit: "PIECE", displayUnit: null, displayPrecision: 0, lotTracking: false, expiryTracking: false,
            fefo: false, kitchenStation: null, kitchenStationId: null, scaleItemCode: null, scaleSize: null }, bmsProductRecipes: [], bmsProductModifiers: [], bmsProductBundleItems: [] }; }
        else if (q.includes("KitchenStationSlas")) data = { bmsKitchenStationSlas: [] };
        else if (q.includes("KitchenStations")) data = { bmsKitchenStations: [], bmsUnmappedKitchenStationNames: [] };
        else if (q.includes("StockModelLocations")) data = { bmsLocations: [] };
        else if (q.includes("bmsActingTenant")) data = { bmsActingTenant: null };
        json = { data };
      }
      return route.fulfill({ json });
    });
    const page = await context.newPage(), errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.setDefaultTimeout(30000);
    const openName = th ? "นำเข้าสูตรจาก Excel" : "Import a recipe from Excel";
    try {
      assert.equal((await page.goto(`${base}/admin/stock-models`, { waitUntil: "domcontentloaded", timeout: 120000 })).status(), 200);
      await page.getByRole("button", { name: openName, exact: true }).click();
      const dialog = page.getByRole("dialog"), upload = (file) => dialog.locator('input[type="file"]').setInputFiles(file);
      const other = dialog.getByRole("button", { name: th ? "เลือกไฟล์อื่น" : "Choose another file", exact: true });
      const confirm = dialog.getByRole("button", { name: th ? "ยืนยันนำเข้า" : "Confirm import", exact: true });

      await upload(asFile("wrong.xlsx", wrongFile()));
      await dialog.getByText(th ? /ไม่พบชีต “4 เมนูของคุณ”/ : /The sheet “4 เมนูของคุณ” is missing/).waitFor();
      assert.equal(calls.length, 0, "a file BMS cannot read is never sent"); assert.equal(await confirm.count(), 0);
      await other.click();

      await upload(asFile("edited.xlsx", editedFile()));
      await dialog.getByText(th ? "ใช้ได้จริง ต้องเป็นตัวเลขอย่างเดียว" : "ใช้ได้จริง must be a number only", { exact: true }).waitFor();
      for (const text of ["D5", "80 กรัม", "E8", "180"]) await dialog.getByText(text, { exact: true }).waitFor();
      const fix = await dialog.getByText(th ? "ลบหน่วยหรือตัวอักษรออก และพิมพ์เป็นเลขอารบิก เช่น 100" : "Remove units and letters, and use digits such as 100", { exact: true }).boundingBox();
      assert.ok(fix && fix.x >= 0 && fix.x + fix.width <= width, `the fix must be readable without scrolling at ${width}px`);
      assert.equal(await confirm.count(), 0, "a wrong file cannot be confirmed");
      await page.screenshot({ path: `${output}/${lang}-${width}-errors.png`, animations: "disabled" });
      await other.click();

      await upload(asFile("bms-food-cost-workbook-th.xlsx", download));
      await confirm.waitFor();
      const sent = new Map(calls.at(-1).cells.map(cell => [cell.ref, cell]));
      assert.deepEqual([sent.get("L1").text, sent.get("A5").text, sent.get("D5").number, sent.get("G5").number, sent.get("B23").number], ["BMS-RECIPE-1", "DEMO-FC-SHRIMP", 80, 280, 139]);
      assert.deepEqual([sent.get("I23").number, sent.get("I23").formula, calls.at(-1).commit], [39.22, true, false]);
      assert.ok(await confirm.isDisabled(), "warnings need a tick first");
      await dialog.getByText("57.90", { exact: true }).waitFor();
      const costBox = dialog.getByRole("checkbox", { name: th ? /เปลี่ยนเป็นของไฟล์ 0\.28/ : /change to the file's 0\.28/ });
      await costBox.check();
      await dialog.locator("strong", { hasText: "48.52" }).waitFor();
      assert.deepEqual(calls.at(-1).updateCostSkus, ["DEMO-FC-SHRIMP"]);
      const acknowledge = dialog.getByRole("checkbox", { name: th ? /ตรวจแล้ว/ : /I checked these/ });
      await acknowledge.check();
      await page.screenshot({ path: `${output}/${lang}-${width}-ready.png`, animations: "disabled" });
      await confirm.click();
      await dialog.getByText(th ? /ข้อมูลร้านเปลี่ยนไป/ : /Shop data changed/).waitFor();
      assert.ok(await confirm.isDisabled(), "a new result needs a new tick");
      await acknowledge.check(); await confirm.click();
      await dialog.getByText(th ? /นำเข้าแล้ว: DEMO-FC-FRIEDRICE/ : /Imported: DEMO-FC-FRIEDRICE/).waitFor();
      const [first, second] = calls.filter(call => call.commit);
      assert.deepEqual([first.previewToken, second.previewToken, second.acknowledgeWarnings, second.updateCostSkus], ["token-1", "token-2", true, ["DEMO-FC-SHRIMP"]]);
      const box = await dialog.locator(".ant-modal-content, .ant-modal-container").first().boundingBox();
      assert.ok(box && box.x >= 0 && box.x + box.width <= width, `dialog must fit ${width}px`);
      await page.screenshot({ path: `${output}/${lang}-${width}-imported.png`, animations: "disabled" });
      await dialog.getByRole("button", { name: th ? "เสร็จสิ้น" : "Done", exact: true }).click();
      await dialog.waitFor({ state: "hidden" });
      assert.match(selected ?? "", /DEMO-FC-FRIEDRICE/, "the imported menu is opened behind the dialog");

      permissions = ["product.view"];
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.getByRole("heading", { level: 1 }).first().waitFor(); await page.waitForLoadState("networkidle");
      assert.equal(await page.getByRole("button", { name: openName, exact: true }).count(), 0, "view-only staff cannot import");
      assert.deepEqual(errors, []);
      console.log(`PASS ${lang}/${width}px: wrong file, cell errors, cost choice, warning tick, changed shop, import and permission; mocked API`);
    } catch (error) {
      await page.screenshot({ path: `${output}/${lang}-${width}-failure.png`, fullPage: true });
      throw error;
    } finally { await context.close(); }
  }
} finally { await browser.close(); }
