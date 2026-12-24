import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";

// Real shift screen, intercepted API fixtures only. "1,000" is one thousand; text that is not an
// amount is refused on the screen and never sent as an empty float.
const { chromium } = await import(process.env.BMS_PLAYWRIGHT_MODULE || "playwright");
const base = process.env.BMS_SMOKE_URL || "http://127.0.0.1:3100";
const output = ".test-output/pos-shift-amount";
await mkdir(output, { recursive: true });
const cashier = { id: "FAKE-A", name: "FAKE Cashier A", hasPin: true, role: "Cashier", posOnly: true, approvals: [] };
const openShift = { id: "FAKE-shift", status: "OPEN", openingFloat: 1000, openedAt: new Date().toISOString() };
const session = (shift) => ({
  device: { id: "FAKE-device", code: "POS-01", name: "FAKE register", scanner: { mode: "OFF" } },
  location: { id: "FAKE-location", name: "FAKE branch", branchCode: "MAIN" }, shift,
  cashiers: [cashier], approvers: [], kitchenOperators: [], store: { name: "FAKE shop", receiptLanguageMode: "th", paymentQr: null },
  surface: "retail", businessArchetype: "retail", vat: { registered: false, priceIncludesVat: true, rate: 7, cashRounding: "NONE" },
});
const words = {
  th: { tab: "กะ", open: "เปิดกะ", close: "ปิดกะ + นับเงิน", refused: "จำนวนเงินไม่ถูกต้อง ใส่เป็นตัวเลข เช่น 1000" },
  en: { tab: "Shift", open: "Open shift", close: "Close shift + count cash", refused: "Invalid amount. Enter a number, for example 1000" },
};
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  for (const width of [1280, 390]) await Promise.all(["th", "en"].flatMap((lang) => ["open", "close"].map(async (action) => {
    const name = `${width}-${lang}-${action}`, text = words[lang];
    const context = await browser.newContext({ viewport: { width, height: 1000 }, serviceWorkers: "block" });
    await context.routeWebSocket("**/*", (socket) => socket.close());
    await context.addCookies([{ name: "lang", value: lang, url: base }]);
    await context.addInitScript(() => localStorage.setItem("bms.pos.deviceToken", "FAKE-token"));
    const posted = [], errors = [];
    const current = session(action === "open" ? null : openShift);
    await context.route("**/api/**", async (route) => {
      const path = new URL(route.request().url()).pathname;
      const body = route.request().method() === "POST" ? route.request().postDataJSON() : null;
      let json = {};
      if (path === "/api/graphql") {
        const q = body?.query || "";
        json = { data: q.includes("query PosBootstrap") ? { bmsPosSession: current }
          : q.includes("mutation VerifyPosCashier") ? { bmsPosVerifyCashier: cashier }
          : q.includes("query MobilePosCatalog") ? { bmsPosCatalogSearch: { items: [] } } : {} };
      } else if (path === "/api/pos/session") json = current;
      else if (path === "/api/pos/recent-sales") json = { sales: [] };
      else if (path.endsWith("/desktop-update")) json = { status: "unavailable", releases: [] };
      else if (path === "/api/pos/shift" && ["open", "close"].includes(body?.action)) {
        posted.push(body);
        json = { status: body.action === "open" ? "OPENED" : "CLOSED",
          shift: { ...openShift, expectedCash: 1000, countedCash: body.countedCash ?? null, cashVariance: 0 } };
      }
      await route.fulfill({ json });
    });
    const page = await context.newPage();
    page.setDefaultTimeout(20000);
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("dialog", (dialog) => dialog.accept());
    try {
      await page.goto(`${base}/pos`, { waitUntil: "domcontentloaded", timeout: 120000 });
      await page.locator("select").filter({ has: page.locator(`option[value="${cashier.id}"]`) }).first().selectOption(cashier.id);
      await page.getByPlaceholder("PIN", { exact: true }).first().fill("1234");
      const panel = page.locator(action === "open" ? ".pos-shift-opening" : ".pos-shift-close");
      if (!(await panel.isVisible())) await page.getByRole("button", { name: text.tab, exact: true }).first().click();
      const amount = panel.locator("input.pos-num"), button = panel.getByRole("button", { name: text[action], exact: true });
      for (const bad of ["1000 baht", "-5", "1.2.3"]) {
        await amount.fill(bad);
        await button.click();
        await page.getByText(text.refused).first().waitFor();
        assert.deepEqual(posted, [], bad);
      }
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "page overflow");
      // The pointer is still on the button here, which is how a cashier sees it.
      await button.hover();
      await page.waitForTimeout(400);
      const contrastOf = (target) => target.evaluate((el) => {
        const light = (css) => { const [r, g, b] = css.match(/[\d.]+/g).map(Number).map((v) => (v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
        const style = getComputedStyle(el), [low, high] = [light(style.color), light(style.backgroundColor)].sort((x, y) => x - y);
        return (high + 0.05) / (low + 0.05);
      });
      const contrast = await contrastOf(button);
      assert.ok(contrast >= 4, `button text is unreadable under the pointer: ${contrast.toFixed(2)}`);
      // The pay button and the chosen payment method, in the same screen's own styles.
      await page.evaluate(() => {
        const box = document.createElement("div");
        box.id = "FAKE-paint"; box.style.cssText = "position:fixed;inset:0 auto auto 0;width:300px;z-index:99999";
        box.innerHTML = `<button class="pos-pay">1</button><button class="pos-method pos-method--on">2</button>
          <div class="pos-sale-checkout"><button class="pos-pay">3</button></div>`;
        document.querySelector(".pos-root").append(box);
      });
      for (const index of [0, 1, 2]) for (const under of [false, true]) {
        const sample = page.locator("#FAKE-paint button").nth(index);
        if (under) await sample.hover(); else await page.mouse.move(700, 900);
        await page.waitForTimeout(250);
        const value = await contrastOf(sample);
        assert.ok(value >= 4, `sale button ${index} ${under ? "under the pointer" : "at rest"}: ${value.toFixed(2)}`);
      }
      await page.evaluate(() => document.getElementById("FAKE-paint").remove());
      await page.screenshot({ path: `${output}/${name}.png`, fullPage: true });
      await amount.fill("1,000");
      await Promise.all([page.waitForResponse((r) => new URL(r.url()).pathname === "/api/pos/shift" && r.request().method() === "POST"), button.click()]);
      assert.equal(posted.length, 1);
      assert.equal(posted[0][action === "open" ? "openingFloat" : "countedCash"], 1000);
      assert.deepEqual(errors, []);
      console.log(`PASS ${name}`);
    } catch (error) {
      await page.screenshot({ path: `${output}/${name}-failure.png`, fullPage: true });
      console.error(JSON.stringify({ name, posted, errors }), (await page.locator("body").innerText()).slice(0, 1500));
      throw error;
    } finally { await context.close(); }
  })));
} finally { await browser.close(); }
