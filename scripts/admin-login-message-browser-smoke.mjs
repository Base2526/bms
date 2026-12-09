import assert from "node:assert/strict";
import { waitForPageCondition } from "./testing/wait-for-page-condition.mjs";

const { chromium } = await import(process.env.BMS_PLAYWRIGHT_MODULE || "playwright");
const base = process.env.BMS_SMOKE_URL || "http://localhost:3003";
const browser = await chromium.launch({ channel: "chrome", headless: true });

try {
  for (const width of [1440, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    const warnings = [];
    page.on("console", (entry) => {
      if (entry.text().includes("[antd: message]")) warnings.push(entry.text());
    });
    await page.route("**/api/**", (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path !== "/api/graphql") return route.fulfill({ json: { isAuthenticated: false } });
      const query = route.request().postDataJSON().query || "";
      const data = query.includes("socialAuthAvailability")
        ? { socialAuthAvailability: { google: false, facebook: false } }
        : { loginAdmin: { ok: false, message: "FAKE invalid login", user: null } };
      return route.fulfill({ json: { data } });
    });

    await page.goto(`${base}/admin/login`, { waitUntil: "domcontentloaded" });
    await waitForPageCondition(page, () => {
      const form = document.querySelector("form");
      return form && Object.keys(form).some((key) => key.startsWith("__reactProps$"));
    });
    await page.locator('input[autocomplete="username"]').fill("FAKE-user");
    await page.locator('input[autocomplete="current-password"]').fill("FAKE-password");
    await page.locator('button[type="submit"]').click();
    await waitForPageCondition(page, () => document.body?.innerText.includes("FAKE invalid login") === true);
    await page.waitForTimeout(200);
    assert.deepEqual(warnings, [], "login feedback must use antd's context-aware message instance");
    console.log(`PASS ${width}px fake login error: visible feedback without static message warning`);
    await page.close();
  }
} finally {
  await browser.close();
}
