import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";

// Real returns screen, intercepted API fixtures only. A no-receipt refund whose answer was lost may
// already have paid the customer, so the next press must repeat that request, not start another one.
const { chromium } = await import(process.env.BMS_PLAYWRIGHT_MODULE || "playwright");
const base = process.env.BMS_SMOKE_URL || "http://127.0.0.1:3100";
const output = ".test-output/pos-blind-return-retry";
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ channel: "chrome", headless: true });
const cashier = { id: "FAKE-A", name: "FAKE Cashier", hasPin: true, role: "Cashier", posOnly: true, approvals: [] };
const manager = { id: "FAKE-M", name: "FAKE Manager", hasPin: true, role: "Manager", posOnly: false, approvals: ["pos.return.noreceipt"] };
const bootstrap = {
  device: { id: "FAKE-device", code: "POS-01", name: "FAKE register",
    scanner: { mode: "PREFIX", prefixKey: "F8", suffixKey: "Enter", maxGapMs: 1000 } },
  location: { id: "FAKE-location", name: "FAKE branch", branchCode: "MAIN" },
  shift: { id: "FAKE-shift", status: "OPEN", openingFloat: 1000, openedAt: new Date().toISOString() },
  cashiers: [cashier], approvers: [manager], kitchenOperators: [],
  store: { name: "FAKE shop", receiptLanguageMode: "th", paymentQr: null },
  surface: "retail", businessArchetype: "retail",
  vat: { registered: false, priceIncludesVat: true, rate: 7, cashRounding: "NONE" },
};
const hit = { sku: "FAKE-SKU", productName: "FAKE Product", receiptName: "FAKE Product", size: "BASE", packCode: "BASE",
  unitName: "ชิ้น", baseQty: 1, packPrice: 100, basePrice: 100, sellable: 10, available: 10, priceTiers: [], modifiers: [] };
const returned = { status: "RETURNED", refundAmount: 100, replayed: true };
try {
  for (const width of [1440, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 1000 } });
    await context.routeWebSocket("**/*", (socket) => socket.close());
    await context.addCookies([{ name: "lang", value: "th", url: base }]);
    await context.addInitScript(() => localStorage.setItem("bms.pos.deviceToken", "FAKE-token"));
    const posted = [], errors = [], asked = [];
    const answers = [null, { status: 403, json: { error: "PIN ไม่ถูกต้อง" } }, { status: 200, json: returned },
      { status: 200, json: { ...returned, replayed: false } }];
    await context.route("**/api/**", async (route) => {
      const path = new URL(route.request().url()).pathname;
      const body = route.request().method() === "POST" ? route.request().postDataJSON() : null;
      let json = {};
      if (path === "/api/graphql") {
        const q = body?.query || "";
        json = { data: q.includes("query PosBootstrap") ? { bmsPosSession: bootstrap }
          : q.includes("mutation VerifyPosCashier") ? { bmsPosVerifyCashier: cashier }
          : q.includes("query MobilePosCatalog") ? { bmsPosCatalogSearch: { items: [] } } : {} };
      } else if (path === "/api/pos/session") json = bootstrap;
      else if (path === "/api/pos/recent-sales") json = { sales: [] };
      else if (path === "/api/pos/scan") json = hit;
      else if (path === "/api/pos/blind-return") {
        const answer = answers[posted.push(body) - 1];
        return answer ? route.fulfill(answer) : route.abort("connectionreset");
      } else if (path.endsWith("/desktop-update")) json = { status: "unavailable", releases: [] };
      await route.fulfill({ json });
    });
    const page = await context.newPage();
    page.setDefaultTimeout(20000);
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("dialog", (dialog) => { asked.push(dialog.message()); return dialog.accept(); });
    const fillReturn = async (reason) => {
      await page.getByRole("button", { name: "เริ่มคืนไม่มีใบเสร็จ", exact: true }).click();
      await page.locator("body").click({ position: { x: 2, y: 2 } });
      await page.keyboard.press("F8");
      await page.keyboard.type("FAKE-SKU");
      await Promise.all([page.waitForResponse((r) => new URL(r.url()).pathname === "/api/pos/scan"), page.keyboard.press("Enter")]);
      const form = page.locator(".pos-returns-blind-form");
      await form.getByPlaceholder(/เหตุผล เช่น/).fill(reason);
      await form.locator("select").selectOption(manager.id);
      await form.getByPlaceholder("PIN หัวหน้า").fill("5678");
      return form.getByRole("button", { name: "ยืนยันคืน + จ่ายเงินสด" });
    };
    try {
      await page.goto(`${base}/pos`, { waitUntil: "domcontentloaded", timeout: 120000 });
      await page.locator("select").filter({ has: page.locator(`option[value="${cashier.id}"]`) }).first().selectOption(cashier.id);
      await page.getByPlaceholder("PIN", { exact: true }).first().fill("1234");
      await page.getByRole("tab", { name: /คืน/ }).or(page.getByRole("button", { name: "คืน", exact: true })).first().click();
      let confirm = await fillReturn("FAKE lost receipt");
      await Promise.all([page.waitForEvent("requestfailed", (r) => r.url().endsWith("/api/pos/blind-return")), confirm.click()]);
      await Promise.all([page.waitForResponse((r) => r.url().endsWith("/api/pos/blind-return")), confirm.click()]);
      await page.getByText("PIN ไม่ถูกต้อง").first().waitFor();
      // Closing the panel and typing the return again must not start a second payout.
      await page.locator(".pos-returns-blind-form").getByRole("button", { name: "ยกเลิก" }).click();
      confirm = await fillReturn("FAKE another reason");
      asked.length = 0;
      await confirm.click();
      await page.getByText("รายการครั้งก่อนบันทึกแล้ว", { exact: false }).first().waitFor();
      assert.equal(asked.length, 1);
      assert.match(asked[0], /คำขอครั้งก่อนอาจบันทึกแล้ว/);
      assert.deepEqual(posted[1], posted[0]);
      assert.deepEqual(posted[2], posted[0], "the earlier request is repeated, not the edited one");
      assert.equal(posted[0].reason, "FAKE lost receipt");
      await page.screenshot({ path: `${output}/${width}-answered.png`, fullPage: true });
      // The edited return stayed on screen and is a new request now that the first one is settled.
      await Promise.all([page.waitForResponse((r) => r.url().endsWith("/api/pos/blind-return")), confirm.click()]);
      assert.equal(posted[3].reason, "FAKE another reason");
      assert.notEqual(posted[3].idempotencyKey, posted[0].idempotencyKey);
      assert.deepEqual(errors, []);
      console.log(`PASS no-receipt return retry at ${width}px`);
    } catch (error) {
      await page.screenshot({ path: `${output}/${width}-failure.png`, fullPage: true });
      console.error(JSON.stringify({ width, posted, asked, errors }), (await page.locator("body").innerText()).slice(0, 2500));
      throw error;
    } finally { await context.close(); }
  }
} finally { await browser.close(); }
