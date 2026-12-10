// Synthetic local browser smoke. Every API call is intercepted; no customer messages or writes.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdir } from "node:fs/promises";

const require = createRequire(new URL("../apps/web/package.json", import.meta.url));
const { chromium } = require(process.env.BMS_PLAYWRIGHT_PACKAGE || "playwright");
const { parse } = require("graphql");
const origin = process.env.BMS_ADMIN_SMOKE_ORIGIN || "http://localhost:3000";
assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(new URL(origin).hostname));
const orderId = "11111111-1111-4111-8111-111111111111";
const kioskOrderId = "22222222-2222-4222-8222-222222222222";
const kioskRequestCode = "33333333-3333-4333-8333-333333333333";
const branchId = "44444444-4444-4444-8444-444444444444";
const permissions = ["order.view", "order.ship", "order.pay", "order.cancel", "order.return", "payment.view", "payment.submit", "payment.confirm", "restaurant.floor.manage"];
const fakeOrder = {
  id: orderId, channel: "web", originKind: "ONLINE_ONLY", customer_ref: "FAKE", status: "PENDING", total_amount: 100,
  discount_amount: 0, discountLines: [], shipping_fee: 0, amount_due: 100, deposit_paid: 0,
  deposit_balance_due: 100, deposit_status: null, coupon_code: null, fulfillmentType: "PICKUP",
  retailFulfillmentType: null, retailPickupReadyAt: null, retailPickupHandoverAt: null,
  quoteSiteAddress: null,
  promisedAt: null, pendingRefundCount: 0, pendingRefundAmount: 0, pendingRefundSince: null,
  locationId: null, locationName: null, branchCode: null, posDeviceName: null,
  registeredPosNo: null, posShiftId: null, kioskRequestCodes: [], created_at: "2026-11-15T04:00:00Z",
  updated_at: "2026-11-15T04:00:00Z", items: [], hasShippingAddress: false,
};
const fakeKioskOrder = { ...fakeOrder, id: kioskOrderId, channel: "pos", originKind: "KIOSK_ONLY", locationId: branchId,
  locationName: "Fixture branch", kioskRequestCodes: [kioskRequestCode] };

await mkdir(".test-output/order-payment-browser", { recursive: true });
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  for (const { width, lang } of [
    { width: 1440, lang: "th" }, { width: 800, lang: "th" }, { width: 390, lang: "th" },
    { width: 1440, lang: "en" }, { width: 800, lang: "en" }, { width: 390, lang: "en" },
  ]) {
    const observedOriginFilters = [];
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    await context.addCookies([{ name: "ADMIN_COOKIE", value: "FAKE-order-smoke", url: origin },
      { name: "lang", value: lang, url: origin }]);
    await context.route("**/api/**", async route => {
      const pathname = new URL(route.request().url()).pathname;
      let body = {};
      if (pathname === "/api/auth/me") {
        body = { isAuthenticated: true, admin: { id: "FAKE-admin", role: "Administrator", name: "FAKE staff" } };
      } else if (pathname === "/api/graphql") {
        const request = route.request().postDataJSON();
        if (request.query.includes("bmsOrders")) observedOriginFilters.push(request.variables?.originKind ?? null);
        const data = {};
        for (const definition of parse(request.query).definitions) {
          if (definition.kind !== "OperationDefinition") continue;
          assert.equal(definition.operation, "query", "browser smoke never performs a business mutation");
          for (const field of definition.selectionSet.selections) {
            if (field.kind !== "Field") continue;
            const name = field.name.value;
            data[field.alias?.value || name] = name === "myBmsPermissions" ? permissions
              : name === "bmsOrders" ? [fakeOrder, fakeKioskOrder].filter(order =>
                  !request.variables?.originKind || order.originKind === request.variables.originKind)
              : name === "bmsPayments" || name === "bmsOrderLocations" ? [] : null;
          }
        }
        body = { data };
      } else if (pathname.endsWith("/realtime/ticket")) {
        return route.fulfill({ status: 503, json: { error: "FAKE realtime unavailable" } });
      }
      await route.fulfill({ json: body });
    });
    const page = await context.newPage();
    const errors = [];
    const modalWarnings = [];
    const consoleDiagnostics = new Set();
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => {
      if (["warning", "error"].includes(message.type())) consoleDiagnostics.add(message.text().slice(0, 220));
      if (message.text().includes("[antd: Modal]") && message.text().includes("destroyOnClose")) {
        modalWarnings.push(message.text());
      }
    });
    await page.goto(`${origin}/admin/orders`, { waitUntil: "domcontentloaded", timeout: 120000 });
    const paymentLink = page.locator(`a[href="/admin/payment?orderId=${orderId}"]`).first();
    await paymentLink.waitFor({ timeout: 30000 });
    const traceLink = page.locator(`a[href="/admin/restaurant-floor?locationId=${branchId}&requestCode=${kioskRequestCode}#kiosk-trace"]`);
    await traceLink.waitFor();
    assert.equal(await traceLink.count(), 1, `width ${width} ${lang}: one proven Kiosk order link`);
    await page.getByRole("heading", { name: lang === "en"
      ? "Restaurant chat requests — awaiting shop review" : "คำขอร้านอาหารจากแชท — รอร้านตรวจ" }).waitFor();
    await page.getByText(lang === "en" ? "Kiosk requests awaiting review, expired, or rejected are not orders."
      : "คำขอ Kiosk ที่รอตรวจ หมดอายุ หรือถูกปฏิเสธยังไม่ใช่ออเดอร์", { exact: false }).waitFor();
    await page.getByText(lang === "en" ? "BMS Kiosk only" : "BMS Kiosk ทั้งบิล").first().waitFor();
    await page.getByText(lang === "en" ? "Online request" : "คำขอออนไลน์").first().waitFor();
    const originSelect = page.locator(`div.ant-select[aria-label="${lang === "en" ? "Filter proven source" : "กรองตามที่มา"}"]`);
    await originSelect.click();
    await page.locator('.ant-select-item-option').filter({ hasText: lang === "en" ? "BMS Kiosk only" : "BMS Kiosk ทั้งบิล" }).click();
    await page.waitForFunction(code => document.querySelectorAll(`a[href*="requestCode=${code}"]`).length === 1, kioskRequestCode);
    assert.equal(await paymentLink.count(), 0, `width ${width} ${lang}: source filter runs before page display`);
    assert.ok(observedOriginFilters.includes("KIOSK_ONLY"), `width ${width} ${lang}: source passed to server`);
    await originSelect.click();
    await page.locator('.ant-select-item-option').filter({ hasText: lang === "en" ? "Online request" : "คำขอออนไลน์" }).click();
    await paymentLink.waitFor();
    assert.equal(await traceLink.count(), 0, `width ${width} ${lang}: online filter excludes Kiosk order`);
    assert.ok(observedOriginFilters.includes("ONLINE_ONLY"), `width ${width} ${lang}: online source passed to server`);
    await page.screenshot({ path: `.test-output/order-payment-browser/orders-${width}-${lang}.png`, fullPage: true });
    for (let attempt = 0; attempt < 2; attempt++) {
      await page.getByRole("button", { name: lang === "en" ? "Sound settings" : "ตั้งค่าเสียง" }).click();
      const dialog = page.getByRole("dialog");
      await dialog.locator(".ant-slider").waitFor();
      await dialog.locator(".ant-modal-close").click();
      await dialog.waitFor({ state: "hidden" });
    }
    assert.deepEqual(modalWarnings, [], `width ${width} ${lang} deprecated Modal warning`);
    assert.deepEqual([...consoleDiagnostics], [], `width ${width} ${lang} console diagnostics`);
    if (lang === "en") {
      assert.deepEqual(errors, [], `width ${width} ${lang} client errors`);
      await context.close();
      continue;
    }
    await paymentLink.click();
    await page.waitForURL(`**/admin/payment?orderId=${orderId}`);
    const search = page.getByPlaceholder("ค้นหา payment / order / slip ref");
    await search.waitFor();
    assert.equal(await search.inputValue(), orderId);
    await page.getByRole("button", { name: "บันทึกการชำระ" }).click();
    await page.getByRole("dialog").getByText("บันทึกการชำระเงิน").waitFor();
    assert.deepEqual(errors, [], `width ${width} client errors`);
    await context.close();
  }
  console.log("Orders source links, Modal lifecycle and Thai payment flow render at desktop, narrow and mobile widths in Thai and English");
} finally {
  await browser.close();
}
