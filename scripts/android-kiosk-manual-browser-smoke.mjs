import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

const { chromium } = await import(process.env.BMS_PLAYWRIGHT_MODULE
  || new URL("../apps/web/node_modules/playwright/index.mjs", import.meta.url).href);

// Real /admin/manual route at desktop/mobile widths; synthetic admin API only.
const base = process.env.BMS_SMOKE_URL || "http://localhost:3217";
assert.ok(["127.0.0.1", "localhost"].includes(new URL(base).hostname));
const output = path.resolve("apps/kiosk-android/build/manual-browser");
await mkdir(output, { recursive: true });
const browser = await chromium.launch(process.env.BMS_CHROME_PATH
  ? { executablePath: process.env.BMS_CHROME_PATH } : { channel: "chrome" });
async function inspect(lang, width) {
  const context = await browser.newContext();
  const page = await context.newPage();
  const session = await context.newCDPSession(page);
  const call = (method, params = {}) => session.send(method, params);
  session.on("Fetch.requestPaused", async ({ requestId, request }) => {
    const pathname = new URL(request.url).pathname;
    const body = pathname === "/api/auth/me"
      ? { isAuthenticated: true, admin: { id: "FAKE", role: "Administrator", name: "FAKE", language: lang } }
      : pathname === "/api/graphql" ? { data: { myBmsPermissions: [] } } : {};
    try {
      await call("Fetch.fulfillRequest", { requestId, responseCode: 200,
        responseHeaders: [{ name: "content-type", value: "application/json" }],
        body: Buffer.from(JSON.stringify(body)).toString("base64") });
    } catch { /* A navigation may cancel an in-flight fixture request. */ }
  });
  try {
    await call("Network.enable");
    await call("Network.setBypassServiceWorker", { bypass: true });
    for (const [name, value] of [["ADMIN_COOKIE", "FAKE-fixture"], ["lang", lang]])
      await call("Network.setCookie", { name, value, url: base });
    await call("Fetch.enable", { patterns: [{ urlPattern: "*api/*", requestStage: "Request" }] });
    await call("Page.enable");
    await call("Emulation.setDeviceMetricsOverride", {
      width, height: 900, deviceScaleFactor: 1, mobile: width < 600,
    });
    await call("Page.navigate", { url: `${base}/admin/manual` });
    const needle = lang === "th" ? "Android Kiosk ยังเป็น source pilot" : "Android Kiosk remains a source pilot";
    let observed;
    for (let attempt = 0; attempt < 40; attempt++) {
      const evaluated = await call("Runtime.evaluate", { returnByValue: true,
        expression: `(() => { const needle = ${JSON.stringify(needle)};
          const match = [...document.querySelectorAll('li')].find((item) => item.textContent?.includes(needle));
          if (match) match.scrollIntoView({ block: 'center' });
          return { path: location.pathname, found: !!match, visible: !!match &&
            match.getBoundingClientRect().height > 0, viewport: innerWidth,
            overflow: document.documentElement.scrollWidth - innerWidth,
            title: document.title }; })()` });
      observed = evaluated.result?.value;
      if (observed?.found && observed.visible) break;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    const screenshot = await call("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    await writeFile(path.join(output, `manual-${lang}-${width}.png`), Buffer.from(screenshot.data, "base64"));
    if (!observed?.found) {
      const diagnostic = await call("Runtime.evaluate", { returnByValue: true,
        expression: "document.body.innerText.slice(0, 1400)" });
      console.error(JSON.stringify({ lang, width, diagnostic: diagnostic.result?.value }));
    }
    assert.equal(observed?.path, "/admin/manual", JSON.stringify(observed));
    assert.equal(observed?.found, true, JSON.stringify(observed));
    assert.equal(observed?.visible, true, JSON.stringify(observed));
    assert.equal(observed?.viewport, width, JSON.stringify(observed));
    assert.ok(observed.overflow <= 1, JSON.stringify(observed));
    console.log(JSON.stringify({ lang, width, ...observed }));
  } finally {
    await context.close();
  }
}

try {
  for (const lang of ["th", "en"]) for (const width of [1440, 390]) await inspect(lang, width);
} finally {
  await browser.close();
}
