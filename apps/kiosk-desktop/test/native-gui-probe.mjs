// Interactive Mac probe with a local fake server and disposable profile only.
import { app, BrowserWindow } from "electron";
import { createServer } from "node:http";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";

const token = "a".repeat(43);
const credential = `bmsk_${"b".repeat(43)}`;
const temp = await mkdtemp(join(tmpdir(), "bms-kiosk-gui-probe-"));
const server = createServer(async (req, res) => {
  const path = new URL(req.url, "http://127.0.0.1").pathname;
  const json = (status, body) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
  if (path === `/kiosk/${token}`) {
    const badPage = process.env.BMS_KIOSK_PROBE_PAGE;
    res.writeHead(badPage === "http-500" ? 500 : 200, { "content-type": "text/html" });
    res.end(badPage === "blank-200" || badPage === "http-500" ? "<!doctype html><html><body></body></html>"
      : `<!doctype html><html><body style="font:28px Arial;padding:60px"><h1>FAKE customer screen</h1>
      <p>Local test only. This page can show an error without any server access.</p></body></html>`);
    return;
  }
  if (path === `/api/bms/restaurant-kiosk/${token}`) {
    json(200, { storeName: "FAKE Restaurant", locationName: "FAKE Branch", items: [] }); return;
  }
  if (path === "/api/bms/restaurant-kiosk-device") {
    if (process.env.BMS_KIOSK_PROBE_RECOVERY === "1") { json(503, { code: "REDIS_UNAVAILABLE" }); return; }
    if (req.headers["x-kiosk-device-token"] !== credential) { json(401, {}); return; }
    if (req.method === "GET") {
      json(200, { pinConfigured: true, pinVersion: "11111111-1111-4111-8111-111111111111" }); return;
    }
    let raw = "";
    for await (const part of req) raw += part;
    const body = JSON.parse(raw);
    if (body.action === "bind") { json(200, { storeName: "FAKE Restaurant", locationName: "FAKE Branch" }); return; }
    if (body.action === "verifyPin") { json(body.pin === "123456" ? 200 : 403,
      body.pin === "123456" ? { status: "OK", pinVersion: "11111111-1111-4111-8111-111111111111" }
        : { status: "INVALID" }); return; }
  }
  json(404, {});
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
app.setPath("appData", temp);
process.env.BMS_KIOSK_TEST_ORIGIN = origin;
app.on("browser-window-created", (_event, window) => {
  window.webContents.on("did-navigate", (_event, _url, status) => {
    process.stdout.write(`GUI_HTTP ${window.id} status=${status}\n`);
  });
  for (const name of ["minimize", "restore", "closed", "resize"]) {
    window.on(name, () => process.stdout.write(`GUI_EVENT ${window.id} ${name}\n`));
  }
});
const userData = join(temp, "BMS Kiosk");
await mkdir(userData, { recursive: true });
await writeFile(join(userData, "kiosk-device.enc.json"), JSON.stringify({ version: 1,
  payload: Buffer.from(JSON.stringify({ url: `${origin}/kiosk/${token}`, deviceToken: credential,
    ...(process.env.BMS_KIOSK_PROBE_WINDOW === "1" ? { displayMode: "STAFF_WINDOW" } : {}) })).toString("base64") }));
await import("../src/main.mjs");
app.whenReady().then(async () => {
  const end = Date.now() + 30_000;
  let observed = false;
  while (Date.now() < end) {
    const guest = BrowserWindow.getAllWindows().find((win) => win.webContents.getURL().startsWith(origin));
    const shell = BrowserWindow.getAllWindows().find((win) => win.webContents.getURL().endsWith("/shell.html"));
    if ((process.env.BMS_KIOSK_PROBE_RECOVERY === "1" || process.env.BMS_KIOSK_PROBE_PAGE) && shell?.isVisible()) {
      const title = await shell.webContents.executeJavaScript("document.querySelector('#recovery-title')?.innerText ?? ''").catch(() => "");
      process.stdout.write(`GUI_READY ${process.pid} recovery=${shell.id} resizable=${shell.isResizable()} minimizable=${shell.isMinimizable()} titlePresent=${Boolean(title)}\n`);
      if (process.env.BMS_KIOSK_PROBE_ASSERT === "1") assert.ok(title, "recovery must have visible text");
      observed = true;
      break;
    }
    const control = guest?.contentView.children.find((child) => child.webContents?.getURL().endsWith("controls.html"));
    if (guest?.isVisible() && (process.env.BMS_KIOSK_PROBE_WINDOW === "1" || control?.getVisible())) {
      const visibleText = await guest.webContents.executeJavaScript("document.body?.innerText?.trim().length ?? -1");
      process.stdout.write(`GUI_READY ${process.pid} guest=${guest.id} control=${control?.webContents.id ?? "none"} fullscreen=${guest.isFullScreen()} kiosk=${guest.isKiosk()} textLength=${visibleText}\n`);
      if (process.env.BMS_KIOSK_PROBE_ASSERT === "1") {
        assert.equal(Boolean(process.env.BMS_KIOSK_PROBE_PAGE), false, "bad customer page must not be visible");
        assert.ok(visibleText > 0, "customer page must have visible text");
      }
      observed = true;
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  if (process.env.BMS_KIOSK_PROBE_ASSERT === "1") {
    assert.ok(observed, "expected a visible customer page or recovery screen");
    await new Promise((resolve) => server.close(resolve));
    await rm(temp, { recursive: true, force: true });
    app.exit(0);
  }
}).catch((error) => {
  console.error("GUI_ASSERT_FAIL", error.message);
  app.exit(1);
});
setTimeout(async () => {
  await new Promise((resolve) => server.close(resolve));
  await rm(temp, { recursive: true, force: true });
  app.exit();
}, 240_000);
