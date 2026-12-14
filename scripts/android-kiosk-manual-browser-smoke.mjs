import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

// Real /admin/manual route at desktop/mobile widths; synthetic admin API only.
const base = process.env.BMS_SMOKE_URL || "http://localhost:3217";
assert.ok(["127.0.0.1", "localhost"].includes(new URL(base).hostname));
const chromePath = process.env.BMS_CHROME_PATH || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const profile = await mkdtemp(path.join(tmpdir(), "bms-kiosk-manual-"));
const output = path.resolve("apps/kiosk-android/build/manual-browser");
await mkdir(output, { recursive: true });
const chrome = spawn(chromePath, ["--headless=new", "--disable-gpu", "--no-first-run",
  "--no-default-browser-check", "--remote-debugging-port=0",
  `--user-data-dir=${profile}`, "about:blank"], { stdio: "ignore", windowsHide: true });

async function waitForPort() {
  for (let attempt = 0; attempt < 100; attempt++) {
    try { return Number((await readFile(path.join(profile, "DevToolsActivePort"), "utf8")).split("\n")[0]); }
    catch { await new Promise((resolve) => setTimeout(resolve, 100)); }
  }
  throw new Error("Chrome did not expose a CDP port");
}

function connect(url, lang) {
  const ws = new WebSocket(url);
  const pending = new Map();
  let nextId = 0;
  const ready = new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", reject, { once: true });
  });
  const call = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
  ws.addEventListener("message", async (event) => {
    const message = JSON.parse(event.data);
    if (message.id) {
      const waiter = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) waiter?.reject(new Error(message.error.message));
      else waiter?.resolve(message.result);
      return;
    }
    if (message.method !== "Fetch.requestPaused") return;
    const requestId = message.params.requestId;
    const pathname = new URL(message.params.request.url).pathname;
    const body = pathname === "/api/auth/me"
      ? { isAuthenticated: true, admin: { id: "FAKE", role: "Administrator", name: "FAKE", language: lang } }
      : pathname === "/api/graphql" ? { data: { myBmsPermissions: [] } } : {};
    try {
      await call("Fetch.fulfillRequest", { requestId, responseCode: 200,
        responseHeaders: [{ name: "content-type", value: "application/json" }],
        body: Buffer.from(JSON.stringify(body)).toString("base64") });
    } catch { /* A navigation may cancel an in-flight fixture request. */ }
  });
  return { ws, ready, call };
}

async function inspect(port, lang, width) {
  const response = await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: "PUT" });
  assert.equal(response.status, 200);
  const target = await response.json();
  const cdp = connect(target.webSocketDebuggerUrl, lang);
  await cdp.ready;
  try {
    await cdp.call("Network.enable");
    await cdp.call("Network.setBypassServiceWorker", { bypass: true });
    for (const [name, value] of [["ADMIN_COOKIE", "FAKE-fixture"], ["lang", lang]])
      await cdp.call("Network.setCookie", { name, value, url: base });
    await cdp.call("Fetch.enable", { patterns: [{ urlPattern: "*api/*", requestStage: "Request" }] });
    await cdp.call("Page.enable");
    await cdp.call("Emulation.setDeviceMetricsOverride", {
      width, height: 900, deviceScaleFactor: 1, mobile: width < 600,
    });
    await cdp.call("Page.navigate", { url: `${base}/admin/manual` });
    const needle = lang === "th" ? "Android Kiosk ยังเป็น source pilot" : "Android Kiosk remains a source pilot";
    let observed;
    for (let attempt = 0; attempt < 40; attempt++) {
      const evaluated = await cdp.call("Runtime.evaluate", { returnByValue: true,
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
    const screenshot = await cdp.call("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    await writeFile(path.join(output, `manual-${lang}-${width}.png`), Buffer.from(screenshot.data, "base64"));
    if (!observed?.found) {
      const diagnostic = await cdp.call("Runtime.evaluate", { returnByValue: true,
        expression: "document.body.innerText.slice(0, 1400)" });
      console.error(JSON.stringify({ lang, width, diagnostic: diagnostic.result?.value }));
    }
    assert.equal(observed?.path, "/admin/manual", JSON.stringify(observed));
    assert.equal(observed?.found, true, JSON.stringify(observed));
    assert.equal(observed?.visible, true, JSON.stringify(observed));
    assert.equal(observed?.viewport, width, JSON.stringify(observed));
    assert.ok(observed.overflow <= 1, JSON.stringify(observed));
    console.log(JSON.stringify({ lang, width, ...observed }));
  } finally { cdp.ws.close(); }
}

try {
  const port = await waitForPort();
  for (const lang of ["th", "en"]) for (const width of [1440, 390]) await inspect(port, lang, width);
} finally {
  chrome.kill();
  if (path.dirname(path.resolve(profile)) === path.resolve(tmpdir()) &&
      path.basename(profile).startsWith("bms-kiosk-manual-"))
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
