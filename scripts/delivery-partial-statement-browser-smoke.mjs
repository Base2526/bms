// Local-only browser smoke with intercepted APIs: staff limited to a branch see their share of a shared delivery statement and cannot import one.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";

const { chromium } = await import(process.env.BMS_PLAYWRIGHT_MODULE || "playwright");
const base = process.env.BMS_SMOKE_URL || "http://127.0.0.1:3100";
const output = ".test-output/delivery-partial-statement";
await mkdir(output, { recursive: true });
const own = { th: "เฉพาะสาขาของคุณ", en: "Your branches only" };
const row = { provider: "FOODPANDA", environment: "SANDBOX", period_start: "2026-12-01T00:00:00Z", period_end: "2026-12-08T00:00:00Z" };
const finance = { settlements: [
  { ...row, id: "FAKE-shared", statement_reference: "FAKE-SHARED", partial: true, expected_net_amount: "101.00", actual_net_amount: "100.00", status: null },
  { ...row, id: "FAKE-own", statement_reference: "FAKE-OWN", partial: false, expected_net_amount: "50.00", actual_net_amount: "50.00", status: "MATCHED" },
], lines: [], adjustments: [], disputes: [], integrations: [], availableLocations: [], orders: [], evidence: [] };

const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  await Promise.all([1280, 390].flatMap((width) => ["th", "en"].flatMap((lang) => [false, true].map(async (canImportStatement) => {
    const context = await browser.newContext({ viewport: { width, height: 900 }, serviceWorkers: "block" }), errors = [];
    await context.routeWebSocket("**/*", (socket) => socket.close());
    await context.addCookies([{ name: "ADMIN_COOKIE", value: "FAKE-delivery-statement", url: base }, { name: "lang", value: lang, url: base }]);
    await context.route("**/api/**", async (route) => {
      const path = new URL(route.request().url()).pathname;
      await route.fulfill({ json: path === "/api/auth/me" ? { isAuthenticated: true, admin: { id: "FAKE-staff", role: "Manager", name: "FAKE" } }
        : path === "/api/bms/delivery/settlements" ? { ...finance, canImportStatement }
        : path === "/api/bms/delivery/analytics" ? { providers: [], trend: [], locations: [] }
        : path === "/api/graphql" ? { data: { bmsIsPlatformAdmin: false, myBmsPermissions: ["delivery.settlement.view", "delivery.settlement.manage"], bmsActingTenant: null,
          bmsMe: { id: "FAKE-staff", email: "fixture@example.invalid", tenant: { id: "FAKE", name: "FAKE", slug: "fake" } } } } : {} });
    });
    const page = await context.newPage();
    page.setDefaultTimeout(20000);
    page.on("pageerror", (error) => errors.push(error.message));
    try {
      await page.goto(`${base}/admin/delivery-platforms?tab=finance`, { waitUntil: "domcontentloaded", timeout: 120000 });
      const shared = page.getByRole("row").filter({ hasText: "FAKE-SHARED" }), mine = page.getByRole("row").filter({ hasText: "FAKE-OWN" });
      await shared.getByText(own[lang]).waitFor();
      assert.match(await shared.innerText(), /101\.00[\s\S]*100\.00[\s\S]*-\s*$/, "the whole statement's status is left out");
      assert.equal(await mine.getByText(own[lang]).count(), 0);
      assert.match(await mine.innerText(), /MATCHED/);
      assert.equal(await page.getByRole("button", { name: lang === "th" ? "นำเข้า manual" : "Manual import" }).count(), canImportStatement ? 1 : 0);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false, "page overflow");
      assert.deepEqual(errors, []);
      await page.screenshot({ path: `${output}/${width}-${lang}${canImportStatement ? "" : "-branch"}.png` });
      console.log(`PASS ${width} ${lang} ${canImportStatement ? "every branch" : "one branch"}`);
    } catch (error) {
      await page.screenshot({ path: `${output}/${width}-${lang}-failure.png` }).catch(() => {});
      console.error((await page.locator("body").innerText().catch(() => "")).slice(-1500));
      throw error;
    } finally { await context.close(); }
  }))));
} finally { await browser.close(); }
