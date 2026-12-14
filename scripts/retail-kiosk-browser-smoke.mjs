import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

const { chromium } = await import(process.env.BMS_PLAYWRIGHT_MODULE
  || new URL("../apps/web/node_modules/playwright/index.mjs", import.meta.url).href);

// Local Next routes with synthetic responses only; no DB or customer data.
const base = process.env.BMS_SMOKE_URL || "http://localhost:3217";
assert.ok(["127.0.0.1", "localhost"].includes(new URL(base).hostname));
const output = path.resolve(".test-output/retail-kiosk-browser");
await mkdir(output, { recursive: true });
const browser = await chromium.launch(process.env.BMS_CHROME_PATH
  ? { executablePath: process.env.BMS_CHROME_PATH } : { channel: "chrome" });
const token = "A".repeat(43);
const branchId = "11111111-1111-4111-8111-111111111111";

async function inspect(route, lang, width, error = false) {
  const context = await browser.newContext();
  const page = await context.newPage();
  const session = await context.newCDPSession(page);
  const call = (method, params = {}) => session.send(method, params);
  session.on("Fetch.requestPaused", async ({ requestId, request }) => {
    const pathname = new URL(request.url).pathname;
    let status = 200; let body = {};
    if (pathname === "/api/auth/me") body = { isAuthenticated: true,
      admin: { id: "FAKE", role: "Administrator", name: "FAKE", language: lang } };
    else if (pathname === "/api/graphql") body = { data: {
      bmsIsPlatformAdmin: false,
      bmsActingTenant: null,
      bmsStoreProfile: { businessArchetype: "food_beverage" },
      bmsKitchenBoardEnabled: false, bmsWastageEnabled: false,
      bmsPackToolsConfigured: false,
      myBmsPermissions: ["retail.kiosk.manage", "product.view"],
      bmsLocations: [{ id: branchId, name: "FAKE counter branch", active: true }],
      bmsProducts: { items: [{ sku: "FAKE-TEA", name: "FAKE tea", active: true }] },
    } };
    else if (pathname === "/api/bms/retail-kiosk-admin") body = {
      active: true, pendingCount: 1, productSkus: ["FAKE-TEA"] };
    else if (pathname === "/api/pos/session") body = {
      device: { id: "22222222-2222-4222-8222-222222222222", code: "FAKE", name: "FAKE POS",
        registeredPosNo: "1", scanner: { mode: "FOCUS", prefixKey: "", suffixKey: "Enter", maxGapMs: 100 } },
      location: { id: branchId, name: "FAKE counter branch", branchCode: "FAKE", pharmacistName: null },
      shift: { id: "33333333-3333-4333-8333-333333333333", openedAt: new Date().toISOString(), openingFloat: 0 },
      shiftReturnSummary: { returnCount: 0, returnTotal: 0, settledTotal: 0, pendingTotal: 0, pendingCount: 0 },
      cashiers: [{ id: "44444444-4444-4444-8444-444444444444", name: "FAKE cashier", email: null,
        isPharmacist: false, hasPin: true }], approvers: [], purchaseReceivers: [],
      store: { name: "FAKE shop", taxId: null, receiptLanguageMode: "TH" },
      businessArchetype: "food_beverage", vat: { registered: false, priceIncludesVat: true,
        rate: 7, calendarEra: "BE", cashRounding: "NONE" },
    };
    else if (pathname === "/api/pos/retail-kiosk") body = { submissions: [{
      id: "55555555-5555-4555-8555-555555555555", requestCode: "55555555", status: "PENDING",
      items: [{ sku: "FAKE-TEA", size: "M", qty: 2 }], estimateAmount: 90,
      acceptedAmount: null, submittedAt: new Date().toISOString(), rejectionReason: null, orderId: null,
    }] };
    else if (pathname === `/api/bms/retail-kiosk/${token}`) {
      if (error) { status = 410; body = { code: "UNAVAILABLE", error: "Screen unavailable" }; }
      else body = { storeName: "FAKE shop", locationName: "FAKE counter branch",
        mode: "TAKEAWAY", readiness: "READY",
        items: [{ sku: "FAKE-TEA", size: "M", name: "FAKE tea", price: 45 }] };
    }
    try { await call("Fetch.fulfillRequest", { requestId, responseCode: status,
      responseHeaders: [{ name: "content-type", value: "application/json" }],
      body: Buffer.from(JSON.stringify(body)).toString("base64") }); }
    catch { /* Navigation may cancel a synthetic request. */ }
  });
  try {
    await call("Network.enable");
    await call("Network.setBypassServiceWorker", { bypass: true });
    for (const [name, value] of [["ADMIN_COOKIE", "FAKE-fixture"], ["lang", lang]])
      await call("Network.setCookie", { name, value, url: base });
    await call("Fetch.enable", { patterns: [{ urlPattern: "*api/*", requestStage: "Request" }] });
    await call("Page.enable");
    if (route === "/pos") await call("Page.addScriptToEvaluateOnNewDocument", { source:
      "localStorage.setItem('bms.pos.deviceToken','FAKE_TOKEN')" });
    await call("Emulation.setDeviceMetricsOverride", {
      width, height: 900, deviceScaleFactor: 1, mobile: width < 600,
    });
    await call("Page.navigate", { url: `${base}${route}` });
    const needle = route === "/pos" ? (lang === "th" ? "คำขอจอสั่งรับที่เคาน์เตอร์" : "Counter pickup requests")
      : route.startsWith("/retail-kiosk")
      ? error ? (lang === "th" ? "จอนี้ไม่พร้อมใช้งาน" : "screen is unavailable")
        : "FAKE tea"
      : (lang === "th" ? "จอสั่งรับที่เคาน์เตอร์" : "Counter pickup kiosk");
    let observed;
    for (let i = 0; i < 80; i += 1) {
      const result = await call("Runtime.evaluate", { returnByValue: true,
        expression: `(() => ({ path: location.pathname, found: document.body.innerText.includes(${JSON.stringify(needle)}),
          viewport: innerWidth, overflow: document.documentElement.scrollWidth-innerWidth,
          text: document.body.innerText.slice(0, 450) }))()` });
      observed = result.result?.value;
      if (observed?.found) break;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    if (route.startsWith("/admin")) {
      if (width < 600) await call("Runtime.evaluate", { expression:
        "document.querySelector('button[aria-label=\"เปิดเมนู\"],button[aria-label=\"Open menu\"]')?.click()" });
      let nav;
      for (let i = 0; i < 40; i += 1) {
        nav = await call("Runtime.evaluate", { returnByValue: true,
          expression: "({count:document.querySelectorAll('a[href=\"/admin/retail-kiosk\"]').length,text:document.body.innerText.slice(0,600),links:[...document.querySelectorAll('a')].map(x=>x.getAttribute('href')).filter(x=>x?.includes('kiosk'))})" });
        if (nav.result?.value?.count > 0) break;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      assert.ok(nav.result?.value?.count > 0, `food/beverage admin lost its Kiosk menu entry: ${JSON.stringify(nav.result?.value)}`);
      if (width < 600) await call("Runtime.evaluate", { expression:
        "document.querySelector('.ant-drawer-close')?.click()" });
      await call("Runtime.evaluate", { expression:
        "document.querySelector('.ant-select-selector')?.dispatchEvent(new MouseEvent('mousedown', {bubbles:true}))" });
      for (let i = 0; i < 30; i += 1) {
        const options = await call("Runtime.evaluate", { returnByValue: true,
          expression: "[...document.querySelectorAll('.ant-select-item-option')].map(x=>x.textContent)" });
        if (options.result?.value?.some((item) => item.includes("FAKE counter branch"))) break;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      await call("Runtime.evaluate", { expression:
        "[...document.querySelectorAll('.ant-select-item-option')].find(x=>x.textContent?.includes('FAKE counter branch'))?.click()" });
      await call("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
      await call("Input.dispatchMouseEvent", { type: "mousePressed", x: 20, y: 180, button: "left", clickCount: 1 });
      await call("Input.dispatchMouseEvent", { type: "mouseReleased", x: 20, y: 180, button: "left", clickCount: 1 });
      await new Promise((resolve) => setTimeout(resolve, 350));
      for (let i = 0; i < 40; i += 1) {
        const state = await call("Runtime.evaluate", { returnByValue: true,
          expression: "document.body.innerText.includes('FAKE-TEA')" });
        if (state.result?.value) break;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      const state = await call("Runtime.evaluate", { returnByValue: true,
        expression: "document.body.innerText.includes('FAKE-TEA')" });
      assert.equal(state.result?.value, true, "branch settings did not render");
    }
    if (route === "/pos") {
      await call("Runtime.evaluate", { expression: `([...document.querySelectorAll('button')]
        .find((item) => item.textContent?.includes(${JSON.stringify(needle)})))?.click()` });
      for (let i = 0; i < 40; i += 1) {
        const state = await call("Runtime.evaluate", { returnByValue: true,
          expression: "document.body.innerText.includes('55555555')" });
        if (state.result?.value) break;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      const state = await call("Runtime.evaluate", { returnByValue: true,
        expression: "document.body.innerText.includes('55555555')" });
      assert.equal(state.result?.value, true, "POS request inbox did not render");
    }
    const layout = await call("Runtime.evaluate", { returnByValue: true,
      expression: "({overflow: document.documentElement.scrollWidth-innerWidth, text: document.body.innerText.slice(0,450)})" });
    observed = { ...observed, ...layout.result?.value };
    const name = `${route.startsWith("/admin") ? "admin" : route === "/pos" ? "pos" : error ? "guest-error" : "guest"}-${lang}-${width}`;
    const shot = await call("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    await writeFile(path.join(output, `${name}.png`), Buffer.from(shot.data, "base64"));
    assert.equal(observed?.path, route, JSON.stringify(observed));
    assert.equal(observed?.found, true, JSON.stringify(observed));
    assert.ok(observed?.overflow <= 1, JSON.stringify(observed));
    console.log(JSON.stringify({ name, ...observed }));
  } finally {
    await context.close();
  }
}

try {
  for (const lang of ["th", "en"]) for (const width of [1440, 390]) {
    if (process.argv[2] !== "pos") {
      await inspect(`/retail-kiosk/${token}`, lang, width);
      await inspect(`/retail-kiosk/${token}`, lang, width, true);
      await inspect("/admin/retail-kiosk", lang, width);
    }
    if (process.argv[2] !== "web") await inspect("/pos", lang, width);
  }
} finally {
  await browser.close();
}
