import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";

// Real sell screen, intercepted API fixtures only. A recipe menu keeps its own stock at 0, so pressing its
// search result must still add it to the bill, and "check stock" must not call it sold out.
const { chromium } = await import(process.env.BMS_PLAYWRIGHT_MODULE || "playwright");
const base = process.env.BMS_SMOKE_URL || "http://127.0.0.1:3100";
const output = ".test-output/pos-recipe-search";
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ channel: "chrome", headless: true });
const cashier = { id: "FAKE-A", name: "FAKE Cashier A", hasPin: true, role: "Cashier", posOnly: true, approvals: [] };
const bootstrap = {
  device: { id: "FAKE-device", code: "POS-01", name: "FAKE register", scanner: { mode: "OFF" } },
  location: { id: "FAKE-location", name: "FAKE branch", branchCode: "MAIN" },
  shift: { id: "FAKE-shift", status: "OPEN", openingFloat: 1000, openedAt: new Date().toISOString() },
  cashiers: [cashier], approvers: [], kitchenOperators: [],
  store: { name: "FAKE shop", receiptLanguageMode: "th", paymentQr: null },
  surface: "retail", businessArchetype: "retail",
  vat: { registered: false, priceIncludesVat: true, rate: 7, cashRounding: "NONE" },
};
const recipe = { sku: "FAKE-RECIPE", name: "FAKE Recipe Menu", price: 139, availability: "AVAILABLE", stockTracked: false,
  availableTotal: 0, availableSizes: [{ size: "STD", available: 0 }], imageUrl: null };
const items = {
  recipe,
  sizes: { ...recipe, sku: "FAKE-SIZES", name: "FAKE Recipe Sizes", availableSizes: [{ size: "S", available: 0 }, { size: "L", available: 0 }] },
  direct: { ...recipe, sku: "FAKE-DIRECT", name: "FAKE Direct Product", stockTracked: true, availableTotal: 7, availableSizes: [{ size: "STD", available: 7 }] },
  closed: { ...recipe, sku: "FAKE-CLOSED", name: "FAKE Closed Menu", availability: "SOLD_OUT_TODAY" },
};

try {
  for (const width of [1440, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 1000 } });
    await context.routeWebSocket("**/*", (socket) => socket.close());
    await context.addCookies([{ name: "lang", value: "th", url: base }]);
    await context.addInitScript(() => localStorage.setItem("bms.pos.deviceToken", "FAKE-token"));
    const scans = [], errors = [];
    await context.route("**/api/**", async (route) => {
      const url = new URL(route.request().url());
      const body = route.request().method() === "POST" ? route.request().postDataJSON() : null;
      let json = {};
      if (url.pathname === "/api/graphql") {
        const q = body?.query || "";
        json = { data: q.includes("query PosBootstrap") ? { bmsPosSession: bootstrap }
          : q.includes("mutation VerifyPosCashier") ? { bmsPosVerifyCashier: cashier }
          : q.includes("query MobilePosCatalog") ? { bmsPosCatalogSearch: { items: [] } } : {} };
      } else if (url.pathname === "/api/pos/session") json = bootstrap;
      else if (url.pathname === "/api/pos/recent-sales") json = { sales: [] };
      else if (url.pathname === "/api/pos/park") json = { parked: [] };
      else if (url.pathname === "/api/pos/search") json = { items: Object.values(items).filter((item) => item.name === url.searchParams.get("q")) };
      else if (url.pathname === "/api/pos/scan") {
        const item = Object.values(items).find((entry) => entry.sku === url.searchParams.get("code"));
        const size = url.searchParams.get("size") ?? "STD";
        scans.push(`${item.sku}/${size}`);
        json = { sku: item.sku, productName: item.name, receiptName: item.name, size, packCode: "BASE", unitName: "จาน", baseQty: 1,
          packPrice: item.price, basePrice: item.price, priceTiers: [], modifiers: [], available: item.availableTotal, stockTracked: item.stockTracked };
      } else if (url.pathname.endsWith("/desktop-update")) json = { status: "unavailable", releases: [] };
      await route.fulfill({ json });
    });
    const page = await context.newPage();
    page.setDefaultTimeout(20000);
    page.on("pageerror", (error) => errors.push(error.message));
    try {
      await page.goto(`${base}/pos`, { waitUntil: "domcontentloaded", timeout: 120000 });
      const input = page.getByPlaceholder(/ชื่อ\/รหัสสินค้า/).first();
      const result = (item) => page.getByRole("button").filter({ hasText: `${item.sku} · ` });
      const line = (item) => page.locator(".pos-sale-lines").getByText(item.name, { exact: false }).first();
      const search = async (item) => { await input.fill(item.name); await result(item).waitFor(); };

      await search(items.recipe);
      const label = await result(items.recipe).innerText();
      assert.match(label, /พร้อมขาย/);
      assert.doesNotMatch(label, /เหลือ|STD:0/);
      await page.screenshot({ path: `${output}/${width}-search.png` });
      await result(items.recipe).click();
      await line(items.recipe).waitFor();
      assert.deepEqual(scans, ["FAKE-RECIPE/STD"]);
      assert.doesNotMatch(await page.locator(".pos-sale-lines").innerText(), /เหลือ 0/);

      // Several sizes: the cashier presses one of them.
      await search(items.sizes);
      await result(items.sizes).getByText("L", { exact: true }).click();
      await line(items.sizes).waitFor();
      assert.equal(scans.at(-1), "FAKE-SIZES/L");

      // Counted stock still shows its number.
      await search(items.direct);
      assert.match(await result(items.direct).innerText(), /เหลือ 7/);
      await result(items.direct).click();
      await line(items.direct).waitFor();

      await search(items.closed);
      assert.match(await result(items.closed).innerText(), /หมดวันนี้/);
      assert.equal(await result(items.closed).isDisabled(), true);
      const sold = scans.length;

      // "Check stock" answers for the recipe menu and can add it.
      await input.fill("");
      await page.getByRole("button", { name: /เช็คของ/ }).locator("visible=true").first().click();
      await page.getByPlaceholder(/^เช็คของ/).first().fill("FAKE-RECIPE");
      await page.getByPlaceholder(/^เช็คของ/).first().press("Enter");
      await page.getByRole("button", { name: /เพิ่มลงตะกร้า/ }).waitFor();
      await page.getByText("พร้อมขาย", { exact: true }).first().waitFor();
      assert.equal(scans.length, sold + 1);
      await page.screenshot({ path: `${output}/${width}-lookup.png` });
      assert.deepEqual(errors, []);
      console.log(`PASS recipe menu search and stock check at ${width}px`);
    } catch (error) {
      await page.screenshot({ path: `${output}/${width}-failure.png`, fullPage: true });
      console.error({ scans, errors, text: (await page.locator("body").innerText()).slice(0, 4000) });
      throw error;
    } finally { await context.close(); }
  }
} finally { await browser.close(); }
