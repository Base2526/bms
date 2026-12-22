import assert from "node:assert/strict";

const { chromium } = await import(process.env.BMS_PLAYWRIGHT_MODULE || "playwright");
const base = process.env.BMS_SMOKE_URL || "http://localhost:3217";
assert.ok(["localhost", "127.0.0.1"].includes(new URL(base).hostname), "local fixture only");
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  for (const lang of ["th", "en"]) for (const width of [1440, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    try {
      await context.addCookies([{ name: "lang", value: lang, url: base }]);
      await context.route("**/api/auth/me", (route) => route.fulfill({ json: {
        user: null, admin: null, isAuthenticated: false,
      } }));
      const page = await context.newPage();
      for (const path of ["/learn/kiosk", "/learn/guides/kiosk-rehearsal"]) {
        const response = await page.goto(`${base}${path}`, { waitUntil: "domcontentloaded" });
        assert.equal(response?.status(), 200, `${path} navigation`);
        await page.locator("h1").waitFor();
        assert.equal(await page.locator("h1").count(), 1, `${path} one title`);
        assert.ok((await page.locator("body").innerText()).includes("Kiosk"), `${path} Kiosk guide`);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
        assert.ok(overflow <= 1, `${path} ${lang} ${width}: horizontal overflow ${overflow}`);
      }
      console.log(`PASS Kiosk learning ${lang} ${width}px`);
    } finally { await context.close(); }
  }
} finally { await browser.close(); }
