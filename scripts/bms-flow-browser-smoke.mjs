import assert from "node:assert/strict";

const { chromium } = await import(process.env.BMS_PLAYWRIGHT_MODULE || "playwright");
const base = process.env.BMS_SMOKE_URL || "http://127.0.0.1:3000";
assert.ok(["localhost", "127.0.0.1"].includes(new URL(base).hostname), "browser smoke must use a local fixture");

const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  for (const lang of ["th", "en"]) for (const width of [1024, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    await page.route("**/*", (route) => {
      const host = new URL(route.request().url()).hostname;
      return ["localhost", "127.0.0.1"].includes(host)
        ? route.continue()
        : route.fulfill({ status: 204, body: "" });
    });
    const response = await page.goto(`${base}/${lang}/how-it-works`, { waitUntil: "networkidle" });
    assert.equal(response.status(), 200);
    await page.getByRole("button", { name: /ใช้เฉพาะที่จำเป็น|Necessary only/i }).first().click({ timeout: 1000 }).catch(() => {});
    const flow = page.locator('section[class*="BmsFlowDiagram_flowRoot"]');
    const filters = flow.locator("button[aria-pressed]");
    await filters.nth(4).click();
    const kiosk = width < 992 ? flow.locator('article[data-flow-node="in-kiosk"]') : flow.locator('g[data-flow-node="in-kiosk"]');
    assert.match(await kiosk.getAttribute("class"), /nodeDimmed/, "Kiosk does not apply to pharmacy");
    await filters.nth(2).click();
    assert.doesNotMatch(await kiosk.getAttribute("class"), /nodeDimmed/, "Kiosk applies to restaurants");

    if (width >= 992) {
      const payment = flow.locator('g[data-flow-node="m-payment"]');
      await payment.evaluate((node) => node.scrollIntoView({ block: "center" }));
      await payment.click();
      assert.equal(await flow.locator('aside[role="dialog"]:visible').count(), 1, "module area must receive pointer input");
      await page.keyboard.press("Escape");
      assert.equal(await flow.locator('aside[role="dialog"]:visible').count(), 0);
    } else {
      const dashboard = flow.locator('article[data-flow-node="o-live"] button');
      await dashboard.click();
      assert.equal(await flow.locator('a[href="/live-dashboard"]:visible').count(), 1, "mobile detail link must be usable");
      await page.keyboard.press("Escape");
      assert.equal(await dashboard.getAttribute("aria-expanded"), "false");
    }
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    console.log(`PASS BMS flow ${lang} ${width}`);
    await page.close();
  }
} finally {
  await browser.close();
}
