import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";

// Real sell screen, intercepted API fixtures only. Parking a bill must ask for a name, send the whole
// cart once, clear the register for the next customer, and bring the same cart back.
const { chromium } = await import(process.env.BMS_PLAYWRIGHT_MODULE || "playwright");
const base = process.env.BMS_SMOKE_URL || "http://127.0.0.1:3100";
const output = ".test-output/pos-park-bill";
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
const line = { key: "l1", sku: "FAKE-SKU", size: "BASE", name: "FAKE Product", receiptName: "FAKE Product", packCode: "BASE",
  packName: "ชิ้น", baseQty: 1, packQty: 2, packPrice: 10, basePrice: 10, sellable: 10, priceTiers: [], modifiers: [] };
const openItem = { label: "FAKE open item", qty: "1", unitAmount: "5", vatCategory: "N" };
const lines = { "goods": { lines: [line] }, "open-item-only": { lines: [], openItems: [openItem] } };

try {
  for (const width of [1440, 390]) for (const [name, cart] of Object.entries(lines)) {
    const context = await browser.newContext({ viewport: { width, height: 1000 } });
    await context.routeWebSocket("**/*", (socket) => socket.close());
    await context.addCookies([{ name: "lang", value: "th", url: base }]);
    await context.addInitScript(() => localStorage.setItem("bms.pos.deviceToken", "FAKE-token"));
    // The register opens with a bill already parked, so one screen covers resume, park and resume again.
    let parked = [{ id: "FAKE-first", label: "FAKE first", itemCount: 2, subtotalHint: 20, cart: { version: 2, member: null, ...cart },
      parkedByName: null, createdAt: new Date().toISOString(), pharmacyReview: null }];
    const parks = [], errors = [];
    let refuse = true;
    await context.route("**/api/**", async (route) => {
      const path = new URL(route.request().url()).pathname;
      const post = route.request().method() === "POST";
      const body = post ? route.request().postDataJSON() : null;
      let json = {};
      if (path === "/api/graphql") {
        const q = body?.query || "";
        json = { data: q.includes("query PosBootstrap") ? { bmsPosSession: bootstrap }
          : q.includes("mutation VerifyPosCashier") ? { bmsPosVerifyCashier: cashier }
          : q.includes("query MobilePosCatalog") ? { bmsPosCatalogSearch: { items: [] } } : {} };
      } else if (path === "/api/pos/session") json = bootstrap;
      else if (path === "/api/pos/recent-sales") json = { sales: [] };
      else if (path === "/api/pos/park" && !post) json = { parked };
      else if (path === "/api/pos/park" && body.action === "resume") {
        const row = parked.find((item) => item.id === body.parkedId);
        parked = parked.filter((item) => item !== row);
        json = { status: "RESUMED", cart: row.cart, label: row.label };
      } else if (path === "/api/pos/park") {
        parks.push(body);
        if (refuse) { refuse = false; return route.fulfill({ status: 409, json: { status: "TOO_MANY", limit: 20 } }); }
        await new Promise((resolve) => setTimeout(resolve, 300));
        const row = { id: "FAKE-second", label: body.label, itemCount: body.itemCount, subtotalHint: body.subtotalHint, cart: body.cart,
          parkedByName: null, createdAt: new Date().toISOString(), pharmacyReview: null };
        parked = [row]; json = { status: "PARKED", parked: row };
      } else if (path.endsWith("/desktop-update")) json = { status: "unavailable", releases: [] };
      await route.fulfill({ json });
    });
    const page = await context.newPage();
    page.setDefaultTimeout(20000);
    page.on("pageerror", (error) => errors.push(error.message));
    try {
      await page.goto(`${base}/pos`, { waitUntil: "domcontentloaded", timeout: 120000 });
      const dialog = page.getByRole("dialog", { name: "พักบิล" });
      const park = page.getByRole("button", { name: /^(Ⅱ\s*)?พักบิล\s*F2$/ }).locator("visible=true").first();
      const product = name === "goods" ? "FAKE Product" : "FAKE open item";
      const resume = (label) => page.getByRole("button", { name: new RegExp(`^${label} ·`) });

      await resume("FAKE first").click();
      await page.getByText(product, { exact: false }).locator("visible=true").first().waitFor();
      // F2 opens the box; Escape closes it and leaves the bill alone.
      await page.keyboard.press("F2");
      await dialog.waitFor();
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "detached" });
      await page.getByText(product, { exact: false }).locator("visible=true").first().waitFor();
      assert.equal(parks.length, 0);

      // The register preselects the first cashier; clear it to prove the box asks for one.
      const seller = page.locator("select").filter({ has: page.locator(`option[value="${cashier.id}"]`) }).first();
      await seller.selectOption("");
      await park.click();
      await dialog.waitFor();
      await dialog.getByRole("button", { name: "พักบิลนี้" }).click();
      await dialog.getByRole("alert").filter({ hasText: "ตั้งชื่อบิลก่อน" }).waitFor();
      await dialog.locator("input").fill("ลูกค้าเสื้อแดง");
      await dialog.getByRole("alert").waitFor();
      assert.equal(parks.length, 0, "an unnamed bill is not sent");
      await dialog.getByRole("button", { name: "พักบิลนี้" }).click();
      await dialog.getByRole("alert").filter({ hasText: "เลือกผู้ขายก่อน" }).waitFor();
      await dialog.getByRole("button", { name: "ยกเลิก" }).click();
      await seller.selectOption(cashier.id);

      await park.click();
      assert.equal(await dialog.locator("input").inputValue(), "", "a cancelled name does not follow the next bill");
      await dialog.locator("input").fill("ลูกค้าเสื้อแดง");
      await page.keyboard.press("Enter");
      await dialog.getByRole("alert").filter({ hasText: "พักได้สูงสุด 20 บิลต่อกะ" }).waitFor();
      await page.screenshot({ path: `${output}/${width}-${name}-dialog.png` });
      await page.evaluate(() => {
        const form = document.querySelector('form[role="dialog"]');
        form.requestSubmit(); form.requestSubmit();
      });
      await dialog.waitFor({ state: "detached" });
      await resume("ลูกค้าเสื้อแดง").waitFor();
      assert.equal(parks.length, 2, "one refused request and one accepted; a double press adds none");
      assert.equal(parks[1].cashierUserId, cashier.id);
      assert.equal(parks[1].label, "ลูกค้าเสื้อแดง");
      assert.equal(parks[1].cart.lines.length, cart.lines.length);
      assert.equal(parks[1].cart.openItems.length, (cart.openItems ?? []).length);
      assert.equal(parks[1].subtotalHint, name === "goods" ? 20 : 5);
      assert.equal(await page.getByText(product, { exact: true }).locator("visible=true").count(), 0, "the next customer starts empty");
      assert.ok(await park.isDisabled());
      await page.screenshot({ path: `${output}/${width}-${name}-parked.png` });

      await resume("ลูกค้าเสื้อแดง").click();
      await page.getByText(product, { exact: false }).locator("visible=true").first().waitFor();
      assert.ok(await park.isEnabled());
      assert.deepEqual(errors, []);
      console.log(`PASS ${name} at ${width}px`);
    } catch (error) {
      await page.screenshot({ path: `${output}/${width}-${name}-failure.png`, fullPage: true });
      console.error(JSON.stringify({ name, width, parks, errors }), (await page.locator("body").innerText()).slice(0, 2500));
      throw error;
    } finally { await context.close(); }
  }
} finally { await browser.close(); }
