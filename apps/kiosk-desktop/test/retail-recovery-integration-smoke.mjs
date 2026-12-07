// Native main, disposable profile and synthetic branch server. No BMS database.
import { app, BrowserWindow } from "electron";
import { createServer } from "node:http";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const restaurant = process.env.BMS_KIOSK_TEST_WORKFLOW === "restaurant";
const publicPath = restaurant ? "kiosk" : "retail-kiosk";
const devicePath = restaurant ? "restaurant-kiosk-device" : "retail-kiosk-device";
const apiPath = restaurant ? "restaurant-kiosk" : "retail-kiosk";
const token = "a".repeat(43);
const credential = `bmsk_${"b".repeat(43)}`;
const pinVersion = "11111111-1111-4111-8111-111111111111";
let pinChecks = 0;
let foreignFrameHits = 0;
let sameOriginFrameHits = 0;
const server = createServer(async (req, res) => {
  const pathname = new URL(req.url, "http://127.0.0.1").pathname;
  const json = (status, data) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(data));
  };
  if (pathname === `/${publicPath}/${token}`) {
    // localhost and 127.0.0.1 are different origins: the first frame must be blocked.
    const port = server.address().port;
    res.writeHead(200, { "content-type": "text/html" });
    res.end(`<!doctype html><title>FAKE retail kiosk</title><h1>FAKE customer page</h1>
      <iframe src="http://localhost:${port}/frame-foreign"></iframe><iframe src="/frame-same"></iframe>`); return;
  }
  if (pathname === "/frame-foreign") { foreignFrameHits += 1; res.end("foreign"); return; }
  if (pathname === "/frame-same") { sameOriginFrameHits += 1; res.end("same"); return; }
  if (pathname === `/api/bms/${apiPath}/${token}`) {
    json(200, { storeName: "FAKE shop", locationName: "FAKE branch", items: [] }); return;
  }
  if (pathname === `/api/bms/${devicePath}`) {
    if (req.headers["x-kiosk-device-token"] !== credential) { json(401, {}); return; }
    if (req.method === "GET") {
      json(200, { pinConfigured: true, pinVersion, storeName: "FAKE shop",
        locationName: "FAKE branch" }); return;
    }
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    if (body.action === "bind") {
      json(body.publicToken === token && body.pinVersion === pinVersion ? 200 : 409,
        { storeName: "FAKE shop", locationName: "FAKE branch" }); return;
    }
    if (body.action === "verifyPin") {
      pinChecks += 1;
      json(body.pin === "123456" ? 200 : 403,
        body.pin === "123456" ? { status: "OK", pinVersion } : { status: "INVALID" }); return;
    }
  }
  json(404, {});
});
const temp = await mkdtemp(join(tmpdir(), `bms-${apiPath}-integration-`));
app.setPath("appData", temp);
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
process.env.BMS_KIOSK_TEST_ORIGIN = origin;
const userData = join(temp, "BMS Kiosk");
await mkdir(userData, { recursive: true });
await writeFile(join(userData, "kiosk-device.enc.json"), JSON.stringify({ version: 1,
  payload: Buffer.from(JSON.stringify({ url: `${origin}/${publicPath}/${token}`,
    deviceToken: credential, displayMode: "CUSTOMER_LOCKED" })).toString("base64") }));
await import("../src/main.mjs");

async function until(predicate, label, timeout = 15000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    try { const value = await predicate(); if (value) return value; } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Timeout: ${label}`);
}
const shell = () => BrowserWindow.getAllWindows().find((win) => win.webContents.getURL().endsWith("/shell.html"));
const guest = () => BrowserWindow.getAllWindows().find((win) => win.webContents.getURL().startsWith(origin));

app.whenReady().then(async () => { try {
  const local = await until(() => shell()?.isVisible() && shell(), "cold-start staff screen", 60000);
  await until(() => local.webContents.executeJavaScript("!document.querySelector('#pos-review').hidden"),
    "review gate visible");
  assert.equal(guest(), undefined, "cold start must not open guest automatically");
  // Staff ticks the acknowledgement; a later stop must not inherit it.
  await local.webContents.executeJavaScript("document.querySelector('#pos-review-ack').checked = true");
  assert.equal((await local.webContents.executeJavaScript("window.bmsKiosk.retry()")).code, "REVIEW_REQUIRED");
  assert.equal((await local.webContents.executeJavaScript("window.bmsKiosk.reviewResume(false,'123456')")).ok, false);
  assert.equal(pinChecks, 0, "unchecked acknowledgement must not consume PIN attempt");
  assert.equal((await local.webContents.executeJavaScript("window.bmsKiosk.reviewResume(true,'000000')")).ok, false);
  assert.equal(guest(), undefined);
  const competing = await local.webContents.executeJavaScript(
    "Promise.all([window.bmsKiosk.reviewResume(true,'123456'),window.bmsKiosk.reviewResume(true,'123456')])");
  assert.deepEqual(competing.map((result) => result.ok).sort(), [false, true],
    "only one concurrent review may open a guest");
  assert.equal(competing.find((result) => !result.ok)?.code, "BUSY");
  const first = await until(() => guest()?.isVisible() && guest(), "guest after POS review and PIN");
  assert.equal(pinChecks, 2);
  await first.webContents.executeJavaScript("location.reload()").catch(() => undefined);
  await until(() => !guest() && shell()?.isVisible(), "reload requires POS review again");
  assert.equal(await local.webContents.executeJavaScript("document.querySelector('#pos-review-ack').checked"), false,
    "a new stop starts with an unticked POS review acknowledgement");
  assert.ok(sameOriginFrameHits > 0, "same-origin child frame loads (control)");
  assert.equal(foreignFrameHits, 0, "a child frame never loads another origin in the guest window");
  assert.equal((await local.webContents.executeJavaScript("window.bmsKiosk.retry()")).code, "REVIEW_REQUIRED");
  assert.equal((await local.webContents.executeJavaScript("window.bmsKiosk.reviewResume(true,'123456')")).ok, true);
  await until(() => guest()?.isVisible(), "guest after reload review and PIN");
  assert.equal(pinChecks, 3);
  guest().webContents.forcefullyCrashRenderer();
  await until(() => !guest() && shell()?.isVisible(), "crash requires POS review again");
  assert.equal((await local.webContents.executeJavaScript("window.bmsKiosk.retry()")).code, "REVIEW_REQUIRED");
  assert.equal((await local.webContents.executeJavaScript("window.bmsKiosk.reviewResume(true,'123456')")).ok, true);
  await until(() => guest()?.isVisible(), "guest after crash review and PIN");
  assert.equal(pinChecks, 4);
  await guest().webContents.executeJavaScript("location.reload()").catch(() => undefined);
  await until(() => !guest() && shell()?.isVisible(), "reload before shortcut check");
  shell().webContents.sendInputEvent({ type: "keyDown", keyCode: "K", modifiers: ["control", "alt"] });
  await until(async () => (await shell().webContents.executeJavaScript("window.bmsKiosk.getState()")).view === "pin",
    "Ctrl+Alt+K on the local status screen opens the maintenance PIN");
  assert.equal(foreignFrameHits, 0);
  console.log(`${apiPath} recovery fixture: cold start, retry, PIN denial, reload, crash and fresh review passed`);
} catch (error) {
  console.error(error);
  try { console.error("retail state", await shell()?.webContents.executeJavaScript(
    "(async()=>({state: await window.bmsKiosk.getState(), reviewHidden: document.querySelector('#pos-review')?.hidden, body: document.body.innerText.slice(0,500)}))()")); }
  catch (cause) { console.error("retail diagnostic", cause); }
  process.exitCode = 1;
}
finally {
  await new Promise((resolve) => server.close(resolve));
  if (temp.startsWith(join(tmpdir(), `bms-${apiPath}-integration-`)))
    await rm(temp, { recursive: true, force: true }).catch((error) => {
      if (error?.code !== "EBUSY") { console.error(error); process.exitCode = 1; }
    });
  app.exit(process.exitCode || 0);
} }).catch((error) => { console.error(error); process.exitCode = 1; app.quit(); });
