import assert from "node:assert/strict";
import { captureJourneyStep } from './testing/ui-journey-capture.mjs';

const { chromium } = await import(process.env.BMS_PLAYWRIGHT_MODULE || "playwright");
const base = process.env.BMS_SMOKE_URL || "http://localhost:3217";
assert.ok(["localhost", "127.0.0.1"].includes(new URL(base).hostname), "local fixture only");
const browser = await chromium.launch({ channel: "chrome", headless: true });
const token = "A".repeat(43);
try {
  for (const [width, lang] of [[1440, "th"], [390, "en"]]) {
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    const bodies = [];
    try {
      await context.addCookies([{ name: "lang", value: lang, url: base }]);
      await context.route(`**/api/bms/retail-kiosk/${token}`, (route) => {
        if (route.request().method() === "GET") return route.fulfill({ json: {
          storeName: "Fixture shop", locationName: "Fixture branch", mode: "TAKEAWAY",
          readiness: "READY", items: [{ sku: "FAKE-TEA", name: "Fixture tea", size: "M", price: 45 }],
        } });
        bodies.push(route.request().postData());
        return route.fulfill({ status: 409, json: { code: "CONFLICT", error: "Check the original request" } });
      });
      const page = await context.newPage();
      await page.clock.install();
      await page.goto(`${base}/retail-kiosk/${token}`, { waitUntil: "domcontentloaded" });
      await captureJourneyStep(page, `retail-kiosk-menu-${lang}-${width}`, { fixture: true, state: 'menu', variant: `${lang}-${width}` });
      await page.getByRole("button", { name: lang === "th" ? "เพิ่ม" : "Add" }).click();
      await page.getByRole("button", { name: lang === "th" ? "ส่งคำขอให้พนักงานตรวจ"
        : "Send request for staff review" }).click();
      await page.locator('p[role="alert"]').waitFor();
      await captureJourneyStep(page, `retail-kiosk-uncertain-${lang}-${width}`, { fixture: true, state: 'retry-prompt', variant: `${lang}-${width}` });
      assert.equal(bodies.length, 1);
      const first = JSON.parse(bodies[0]);
      assert.ok(first.idempotencyKey && first.items.length === 1);
      await page.getByRole("button", { name: lang === "th" ? "ลองอีกครั้ง" : "Try again" }).click();
      for (let tick = 0; tick < 100 && bodies.length < 2; tick += 1)
        await new Promise((resolve) => setTimeout(resolve, 20));
      assert.equal(bodies.length, 2);
      assert.equal(bodies[1], bodies[0], "uncertain retry must send the frozen body and key");
      await captureJourneyStep(page, `retail-kiosk-retry-${lang}-${width}`, { fixture: true, state: 'retry', variant: `${lang}-${width}` });
      await page.clock.fastForward(120_000);
      await page.getByRole("heading", { name: lang === "th"
        ? "หมดเวลาใช้งานหน้าจอ" : "Screen session expired" }).waitFor();
      assert.equal(await page.getByText("Fixture tea").count(), 0, "old cart must be masked");
      await captureJourneyStep(page, `retail-kiosk-expired-${lang}-${width}`, { fixture: true, state: 'expired', variant: `${lang}-${width}` });
      console.log(`PASS Retail uncertain retry and idle privacy ${lang} ${width}px`);
    } finally { await context.close(); }
  }
} finally { await browser.close(); }
