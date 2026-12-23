import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";

// Real Desktop register screen, intercepted API fixtures only. A bill sent before the app closed is
// kept on the machine; selling must wait until the server says what it became.
const { chromium } = await import(process.env.BMS_PLAYWRIGHT_MODULE || "playwright");
const base = process.env.BMS_SMOKE_URL || "http://127.0.0.1:3100";
const output = ".test-output/desktop-pending-sale";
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
const input = { cashierUserId: first.id, idempotencyKey: "FAKE-key", mode: "SALE", lines: [{ sku: "FAKE-SKU", size: "BASE", packQty: 1 }],
  payments: [{ method: "CASH", amount: 100, cashTendered: 100, ref: null }] };
const sold = { status: "SOLD", reason: null, orderId: "11111111-1111-4111-8111-111111111111", receiptNo: "FAKE-R1", billNo: "FAKE-B1", total: 100, replayed: true };
const empty = { status: "EMPTY", reason: null, orderId: null };
const scenarios = [
  { name: "already-sold", who: second, shift: "FAKE-old", lookup: sold, end: "บันทึกแล้ว ไม่ต้องเก็บเงินซ้ำ", sales: 0 },
  { name: "send-again", who: first, shift: "FAKE-shift", lookup: empty, click: "บันทึกบิลเดิม", end: "บันทึกแล้ว ไม่ต้องเก็บเงินซ้ำ", sales: 1 },
  { name: "other-cashier-drops", who: second, shift: "FAKE-shift", lookup: empty, blocked: "ต้องให้ FAKE Cashier A เข้าสู่ระบบ", click: "ไม่ได้รับเงิน ทิ้งบิลนี้", end: "ทิ้งบิลเดิมแล้ว", sales: 0 },
  { name: "closed-shift-drops", who: first, shift: "FAKE-old", lookup: empty, blocked: "กะของบิลนี้ปิดแล้ว", click: "ไม่ได้รับเงิน ทิ้งบิลนี้", end: "ทิ้งบิลเดิมแล้ว", sales: 0 },
];
try {
  for (const width of [1440, 1024]) await Promise.all(scenarios.map(async (scenario) => {
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    await context.routeWebSocket("**/*", (socket) => socket.close());
    await context.addCookies([{ name: "lang", value: "th", url: base }]);
    await context.addInitScript((saved) => {
      window.bmsDesktop = { isDesktop: true, getDeviceToken: async () => "FAKE-token",
        getStorageNamespace: async () => "FAKE-pending", getAppInfo: async () => ({ version: "0.2.14-pilot.5", platform: "win32", arch: "x64" }) };
      if (!sessionStorage.getItem("seeded")) {
        sessionStorage.setItem("seeded", "1");
        localStorage.setItem("bms.pos.desktopPendingSale", JSON.stringify(saved));
      }
    }, { key: "FAKE-key", shiftId: scenario.shift, total: 100, savedAt: 1, input });
    const posted = [], lookups = [], errors = [];
    await context.route("**/api/**", async (route) => {
      const path = new URL(route.request().url()).pathname;
      const body = route.request().method() === "POST" ? route.request().postDataJSON() : null;
      let json = {};
      if (path === "/api/graphql") {
        const q = body?.query || "";
        let data = {};
        if (q.includes("query PosBootstrap")) data = { bmsPosSession: bootstrap };
        else if (q.includes("mutation VerifyPosCashier")) data = { bmsPosVerifyCashier: scenario.who };
        else if (q.includes("query MobilePosCatalog")) data = { bmsPosCatalogSearch: { items: [] } };
        else if (q.includes("query MobilePosSaleRecovery")) { lookups.push(body.variables.input); data = { bmsPosSaleRecovery: scenario.lookup }; }
        else if (q.includes("mutation MobilePosSale")) { posted.push(body.variables.input); data = { bmsPosSale: { ...sold, replayed: false } }; }
        json = { data };
      } else if (path === "/api/pos/session") json = bootstrap;
      else if (path === "/api/pos/recent-sales") json = { sales: [] };
      else if (path.endsWith("/desktop-update")) json = { status: "unavailable", releases: [] };
      await route.fulfill({ json });
    });
    const page = await context.newPage();
    page.setDefaultTimeout(20000);
    page.on("pageerror", (error) => errors.push(error.message));
    try {
      await page.goto(`${base}/pos/app`, { waitUntil: "domcontentloaded", timeout: 120000 });
      const pin = page.getByLabel("PIN พนักงาน 4–8 หลัก");
      await pin.waitFor();
      const choose = page.locator("select").filter({ has: page.locator(`option[value="${scenario.who.id}"]`) });
      if (await choose.count()) await choose.first().selectOption(scenario.who.id);
      else if (scenario.who === second) await page.getByRole("button", { name: /FAKE Cashier B/ }).click();
      await pin.fill("1234");
      await page.getByRole("button", { name: "เข้าสู่ระบบ", exact: true }).click();
      const dialog = page.getByRole("dialog").filter({ hasText: "มีบิลที่ยังไม่ทราบผลจากก่อนเปิดแอป" });
      if (scenario.blocked) {
        await dialog.getByText(scenario.blocked, { exact: false }).waitFor();
        assert.ok(await dialog.getByRole("button", { name: "บันทึกบิลเดิม" }).isDisabled());
      }
      if (scenario.click) {
        const button = dialog.getByRole("button", { name: scenario.click });
        await button.waitFor();
        await page.screenshot({ path: `${output}/${width}-${scenario.name}-dialog.png` });
        await button.click();
      }
      await page.getByText(scenario.end, { exact: false }).first().waitFor();
      await dialog.waitFor({ state: "hidden" });
      assert.equal(await page.evaluate(() => localStorage.getItem("bms.pos.desktopPendingSale")), null);
      assert.equal(posted.length, scenario.sales);
      for (const body of posted) assert.deepEqual(body, { ...input, pin: "1234" });
      assert.deepEqual(lookups, [{ cashierUserId: scenario.who.id, pin: "1234", idempotencyKey: "FAKE-key" }]);
      assert.deepEqual(errors, []);
      await page.screenshot({ path: `${output}/${width}-${scenario.name}.png` });
      console.log(`PASS ${scenario.name} at ${width}px`);
    } catch (error) {
      await page.screenshot({ path: `${output}/${width}-${scenario.name}-failure.png` });
      console.error(JSON.stringify({ scenario: scenario.name, width, posted, lookups, errors }), (await page.locator("body").innerText()).slice(0, 1500));
      throw error;
    } finally { await context.close(); }
  }));
} finally { await browser.close(); }
