import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";

// Real sell screen, intercepted API fixtures only. A bill whose answer was lost is restored from
// localStorage; the screen must ask what it became before it may send the sale again.
const { chromium } = await import(process.env.BMS_PLAYWRIGHT_MODULE || "playwright");
const base = process.env.BMS_SMOKE_URL || "http://127.0.0.1:3100";
const output = ".test-output/pos-pending-attempt";
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ channel: "chrome", headless: true });
const person = (id, name) => ({ id, name, hasPin: true, role: "Cashier", posOnly: true, approvals: [] });
const first = person("FAKE-A", "FAKE Cashier A"), second = person("FAKE-B", "FAKE Cashier B");
const bootstrap = {
  device: { id: "FAKE-device", code: "POS-01", name: "FAKE register", scanner: { mode: "OFF" } },
  location: { id: "FAKE-location", name: "FAKE branch", branchCode: "MAIN" },
  shift: { id: "FAKE-shift", status: "OPEN", openingFloat: 1000, openedAt: new Date().toISOString() },
  cashiers: [first, second], approvers: [], kitchenOperators: [],
  store: { name: "FAKE shop", receiptLanguageMode: "th", paymentQr: null },
  surface: "retail", businessArchetype: "retail",
  vat: { registered: false, priceIncludesVat: true, rate: 7, cashRounding: "NONE" },
};
const line = { key: "l1", sku: "FAKE-SKU", size: "BASE", name: "FAKE Product", receiptName: "FAKE Product", packCode: "BASE",
  packName: "ชิ้น", baseQty: 1, packQty: 1, packPrice: 100, basePrice: 100, sellable: 10, priceTiers: [], modifiers: [] };
const attempt = (shiftId) => ({
  body: { shiftId, cashierUserId: first.id, idempotencyKey: "FAKE-key", manualDiscount: 0, extraLines: [],
    lines: [{ sku: "FAKE-SKU", size: "BASE", packCode: "BASE", packQty: 1 }], payments: [{ method: "CASH", amount: 100, cashTendered: 100 }] },
  cart: { version: 2, lines: [line], member: null }, payments: [{ id: "pay-1", method: "CASH", amount: "100", tendered: "100", ref: "" }],
});
const sold = { status: "SOLD", orderId: "11111111-1111-4111-8111-111111111111", total: 100, subtotal: 100, discount: 0, cashTendered: 100,
  cashChange: 0, roundingAmount: 0, vat: null, discountLines: [], extraLines: [], kitchenTickets: 0, pointsEarned: null, pointsBalance: null, receiptNo: "FAKE-R1", billNo: "FAKE-B1",
  docNo: "FAKE-R1", saleLocationId: "FAKE-location", posDeviceId: "FAKE-device", shiftId: "FAKE-shift", replayed: true };
const none = { status: "NONE" };
const scenarios = [
  { name: "sold-in-earlier-shift", shift: "FAKE-old", who: second, lookup: sold, sales: [], posted: 0, kept: false },
  { name: "not-saved-in-earlier-shift", shift: "FAKE-old", who: first, lookup: none, sales: [], posted: 0, kept: false, text: "รายการจากกะก่อนยังไม่ได้บันทึกรับเงิน" },
  { name: "other-cashier", shift: "FAKE-shift", who: second, lookup: none, sales: [], posted: 0, kept: true, text: "FAKE Cashier A คนเดิม" },
  { name: "lookup-refused", shift: "FAKE-shift", who: first, lookup: null, sales: [], posted: 0, kept: true, text: "PIN ไม่ถูกต้อง" },
  { name: "retry-refused-then-sold", shift: "FAKE-shift", who: first, lookup: none, posted: 2, kept: false, text: "PIN ไม่ถูกต้อง",
    sales: [{ status: 403, json: { error: "PIN ไม่ถูกต้อง" } }, { status: 200, json: { ...sold, replayed: false } }] },
];
try {
  for (const width of [1440, 390]) await Promise.all(scenarios.map(async (scenario) => {
    const context = await browser.newContext({ viewport: { width, height: 1000 } });
    await context.routeWebSocket("**/*", (socket) => socket.close());
    await context.addCookies([{ name: "lang", value: "th", url: base }]);
    await context.addInitScript((saved) => {
      localStorage.setItem("bms.pos.deviceToken", "FAKE-token");
      if (!sessionStorage.getItem("seeded")) {
        sessionStorage.setItem("seeded", "1");
        localStorage.setItem("bms.pos.pendingSale", JSON.stringify(saved));
      }
    }, attempt(scenario.shift));
    const posted = [], lookups = [], errors = [];
    await context.route("**/api/**", async (route) => {
      const path = new URL(route.request().url()).pathname;
      const body = route.request().method() === "POST" ? route.request().postDataJSON() : null;
      let json = {};
      if (path === "/api/graphql") {
        const q = body?.query || "";
        json = { data: q.includes("query PosBootstrap") ? { bmsPosSession: bootstrap }
          : q.includes("mutation VerifyPosCashier") ? { bmsPosVerifyCashier: scenario.who }
          : q.includes("query MobilePosCatalog") ? { bmsPosCatalogSearch: { items: [] } } : {} };
      } else if (path === "/api/pos/session") json = bootstrap;
      else if (path === "/api/pos/recent-sales") json = { sales: [] };
      else if (path === "/api/pos/sale/recover") {
        lookups.push(body);
        if (!scenario.lookup) return route.fulfill({ status: 403, json: { error: "PIN ไม่ถูกต้อง" } });
        json = scenario.lookup;
      } else if (path === "/api/pos/sale") {
        const reply = scenario.sales[posted.push(body) - 1];
        return route.fulfill(reply ?? { status: 500, json: {} });
      } else if (path.endsWith("/desktop-update")) json = { status: "unavailable", releases: [] };
      await route.fulfill({ json });
    });
    const page = await context.newPage();
    page.setDefaultTimeout(20000);
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("dialog", (dialog) => dialog.accept());
    try {
      await page.goto(`${base}/pos`, { waitUntil: "domcontentloaded", timeout: 120000 });
      await page.locator("select").filter({ has: page.locator(`option[value="${scenario.who.id}"]`) }).first().selectOption(scenario.who.id);
      await page.getByPlaceholder("PIN", { exact: true }).first().fill("1234");
      const pay = page.locator("button.pos-pay");
      const answer = (path) => page.waitForResponse((r) => new URL(r.url()).pathname === path);
      await Promise.all([answer("/api/pos/sale/recover"), pay.click()]);
      if (scenario.text) await page.getByText(scenario.text, { exact: false }).first().waitFor();
      const key = () => page.evaluate(() => localStorage.getItem("bms.pos.pendingSale"));
      if (scenario.sales.length) {
        // The refused retry says nothing about the first attempt, so the key and the cart stay.
        const kept = await key();
        assert.ok(kept, "a refused retry must keep the key");
        assert.doesNotMatch(kept, /pin/i);
        await Promise.all([page.waitForResponse((r) => new URL(r.url()).pathname === "/api/pos/sale" && r.ok()), pay.click()]);
      }
      await page.waitForFunction((kept) => Boolean(localStorage.getItem("bms.pos.pendingSale")) === kept, scenario.kept);
      assert.equal(posted.length, scenario.posted);
      for (const body of posted) {
        const { pin, discountApproverPin, pharmacistAuthorizerPin, creditApproverPin, ...rest } = body;
        assert.equal(pin, "1234");
        assert.deepEqual(rest, attempt(scenario.shift).body, "the retry repeats the original request");
      }
      assert.equal(lookups[0].idempotencyKey, "FAKE-key");
      assert.equal(lookups[0].cashierUserId, scenario.who.id);
      assert.deepEqual(errors, []);
      await page.screenshot({ path: `${output}/${width}-${scenario.name}.png`, fullPage: true });
      console.log(`PASS ${scenario.name} at ${width}px`);
    } catch (error) {
      await page.screenshot({ path: `${output}/${width}-${scenario.name}-failure.png`, fullPage: true });
      console.error(JSON.stringify({ scenario: scenario.name, width, posted, lookups, errors }), (await page.locator("body").innerText()).slice(0, 2500));
      throw error;
    } finally { await context.close(); }
  }));
} finally { await browser.close(); }
