import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";

const { chromium } = await import(process.env.BMS_PLAYWRIGHT_MODULE
  || new URL("../apps/web/node_modules/playwright/index.mjs", import.meta.url).href);
const base = process.env.BMS_SMOKE_URL || "http://127.0.0.1:3194";
assert.ok(["localhost", "127.0.0.1"].includes(new URL(base).hostname), "Local fixture server only");
const out = ".test-output/restaurant-kiosk-attract-browser";
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ channel: "chrome", headless: true });
const token = "A".repeat(43);
const item = { sku: "FAKE-FOOD", name: "ข้าวผัด", category: "อาหารจานเดียว", price: 70,
  imageUrl: null, sellable: true, availability: "AVAILABLE", availableSizes: [] };
try {
  for (const [width, height] of [[1440, 900], [800, 600], [390, 844]]) {
    const context = await browser.newContext({ viewport: { width, height }, hasTouch: true, serviceWorkers: "block" });
    let paused = false, closed = false, broken = false, hasImages = false, imageMenus = 0;
    let brokenMenus = 0, brokenRequests = 0;
    const page = await context.newPage();
    await page.clock.install();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await context.route("**/api/bms/restaurant-kiosk/**", async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (closed) return route.fulfill({ status: 410,
        json: { code: "KIOSK_UNAVAILABLE", error: "unavailable" } });
      if (path.includes("/attract/")) {
        if (broken) { brokenRequests += 1; return route.fulfill({ status: 404 }); }
        return route.fulfill({ status: 200, contentType: "image/png", body: Buffer.from(
          "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLytQAAAABJRU5ErkJggg==", "base64") });
      }
      if (request.method() === "GET") {
        if (hasImages) imageMenus += 1;
        if (broken) brokenMenus += 1;
        return route.fulfill({ json: {
        storeName: "Fixture restaurant", locationName: "Fixture branch", readiness: paused ? "PAUSED" : "READY",
        items: [item], attractImages: hasImages ? [{ id: broken
          ? "22222222-2222-4222-8222-222222222222" : "11111111-1111-4111-8111-111111111111",
          url: `/api/bms/restaurant-kiosk/${token}/attract/${broken
            ? "22222222-2222-4222-8222-222222222222" : "11111111-1111-4111-8111-111111111111"}` }] : [],
      } }); }
      if (request.postDataJSON()?.action === "detail") return route.fulfill({ json: {
        sku: "FAKE-FOOD", productName: "ข้าวผัด", size: null, packCode: "BASE", unitName: "จาน",
        packPrice: 70, modifiers: [],
      } });
      return route.fulfill({ status: 400, json: { error: "unexpected fixture call" } });
    });
    try {
      await page.goto(`${base}/kiosk/${token}`, { waitUntil: "domcontentloaded" });
      try { await page.getByRole("status", { name: "พร้อมสั่ง" }).waitFor({ timeout: 90000 }); }
      catch (error) { console.error((await page.locator("body").innerText()).slice(0, 1200), errors); throw error; }
      await page.clock.fastForward(60_100);
      assert.equal(await page.getByRole("button", { name: "แตะเพื่อเริ่มสั่งอาหาร" }).count(), 0,
        "without published media the normal ordering screen remains available");
      hasImages = true;
      await page.clock.fastForward(10_100);
      for (let n = 0; n < 100 && !imageMenus; n += 1) await new Promise((resolve) => setTimeout(resolve, 20));
      assert.ok(imageMenus, "fixture menu must refresh with published image");
      await page.clock.runFor(100);
      await page.clock.fastForward(60_100);
      const overlayTh = page.getByRole("button", { name: "แตะเพื่อเริ่มสั่งอาหาร" });
      await overlayTh.waitFor();
      await page.screenshot({ path: `${out}/attract-th-${width}.png` });
      const dine = page.getByRole("button", { name: /กินในร้าน/ });
      const box = await dine.boundingBox();
      assert.ok(box);
      await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
      await overlayTh.waitFor({ state: "hidden" });
      assert.equal(await dine.getAttribute("aria-pressed"), "false", "first touch must not choose dining mode");
      assert.equal(await page.getByRole("button", { name: /ข้าวผัด/ }).isDisabled(), true);
      await page.getByRole("button", { name: "English", exact: true }).click();
      await page.clock.fastForward(60_100);
      await overlayTh.waitFor();
      assert.equal(await page.getByRole("button", { name: "Touch to order" }).count(), 0,
        "a new shared-screen guest starts in the default language");
      await page.screenshot({ path: `${out}/attract-reset-th-${width}.png` });
      await page.keyboard.press("Escape");
      await overlayTh.waitFor({ state: "hidden" });
      await page.getByRole("button", { name: "English", exact: true }).click();
      await page.getByRole("button", { name: /Takeaway/ }).click();
      await page.getByRole("button", { name: /ข้าวผัด/ }).click();
      await page.getByRole("dialog").getByRole("button", { name: "Add to cart" }).click();
      await page.clock.fastForward(61_000);
      assert.equal(await page.getByRole("button", { name: "Touch to order" }).count(), 0,
        "non-empty cart must not be covered at 60 seconds");
      // Return to an empty session for server-readiness transitions.
      await page.clock.fastForward(60_000);
      await page.getByRole("heading", { name: /มื้ออร่อย/ }).waitFor();
      await page.clock.fastForward(60_100);
      await overlayTh.waitFor();
      paused = true;
      await page.clock.fastForward(10_100);
      await overlayTh.waitFor({ state: "hidden" });
      await page.getByRole("status", { name: "กำลังเปลี่ยนกะ · พักรับคำขอ" }).waitFor();
      paused = false;
      await page.clock.fastForward(10_100);
      broken = true;
      await page.clock.fastForward(10_100);
      for (let n = 0; n < 100 && !brokenMenus; n += 1) await new Promise((resolve) => setTimeout(resolve, 20));
      assert.ok(brokenMenus, "fixture menu must refresh with broken media");
      await page.clock.runFor(100);
      await page.clock.fastForward(60_100);
      for (let n = 0; n < 100 && !brokenRequests; n += 1) await new Promise((resolve) => setTimeout(resolve, 20));
      assert.ok(brokenRequests, "the image request must actually fail");
      await overlayTh.waitFor({ state: "hidden" });
      await page.clock.fastForward(60_100);
      assert.equal(await overlayTh.count(), 0, "broken image must fall back to ordering");
      closed = true;
      await page.clock.fastForward(10_100);
      await page.getByRole("alert").filter({ hasText: /unavailable|URL สั่งอาหารใช้ไม่ได้/ }).first().waitFor();
      assert.equal(await overlayTh.count(), 0);
      assert.deepEqual(errors, []);
      console.log(`attract fixture: ${width}x${height} language reset, cart, pause, broken image, revoked URL passed`);
    } finally { await context.close(); }
  }
} finally { await browser.close(); }
