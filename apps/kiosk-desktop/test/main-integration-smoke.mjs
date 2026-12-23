// Real native main + local FAKE HTTP server. Isolated OS data directory; no BMS DB.
import { app, BrowserWindow, dialog, Menu } from "electron";
import { createServer } from "node:http";
import { mkdtemp, mkdir, readdir, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const token = "a".repeat(43);
const credential = `bmsk_${"b".repeat(43)}`;
let revoked = false;
let credentialGone = false;
let urlGone = false;
let failNextStatus = false;
let networkDown = false;
let delayNextPage = false;
let pinRevision = "11111111-1111-4111-8111-111111111111";
let bindCalls = 0;
let pinLocked = false;
let delayNextBind = false;
let delayedBindStarted = false;
const diagnosticUploads = [];
const server = createServer(async (req, res) => {
  const path = new URL(req.url, "http://127.0.0.1").pathname;
  const json = (status, data) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(data)); };
  if (path === `/kiosk/${token}`) {
    if (delayNextPage) {
      delayNextPage = false;
      await new Promise((resolve) => setTimeout(resolve, 1800));
    }
    res.writeHead(200, { "content-type": "text/html" });
    res.end("<!doctype html><title>FAKE kiosk</title><h1>FAKE customer page</h1>"); return;
  }
  if (path === `/api/bms/restaurant-kiosk/${token}`) {
    json(revoked || urlGone ? 410 : 200, revoked || urlGone ?
      { code: "KIOSK_UNAVAILABLE", error: "gone" } :
      { storeName: "FAKE Restaurant", locationName: "FAKE Branch", items: [] }); return;
  }
  if (path === "/api/bms/restaurant-kiosk-device") {
    if (networkDown) { json(503, { code: "RATE_LIMIT_UNAVAILABLE" }); return; }
    if (req.headers["x-kiosk-device-token"] !== credential || revoked || credentialGone) { json(401, {}); return; }
    if (req.method === "GET") {
      if (failNextStatus) { failNextStatus = false; json(503, { code: "RATE_LIMIT_UNAVAILABLE" }); return; }
      json(200, { pinConfigured: true, pinSetAt: "2026-11-27T00:00:00.000Z",
        pinVersion: pinRevision, storeName: "FAKE Restaurant", locationName: "FAKE Branch" }); return;
    }
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    if (body.action === "bind") { bindCalls++;
      if (delayNextBind) {
        delayNextBind = false;
        delayedBindStarted = true;
        await new Promise((resolve) => setTimeout(resolve, 700));
      }
      json(body.publicToken === token &&
      body.pinVersion === pinRevision && !urlGone ? 200 : 409,
      { storeName: "FAKE Restaurant", locationName: "FAKE Branch" }); return; }
    if (body.action === "verifyPin") { json(pinLocked ? 423 : body.pin === "123456" ? 200 : 403,
      pinLocked ? { status: "LOCKED" } : body.pin === "123456"
        ? { status: "OK", pinVersion: pinRevision } : { status: "INVALID" }); return; }
  }
  if (path === "/api/bms/kiosk-diagnostics/events" && req.method === "POST") {
    if (req.headers["x-kiosk-device-token"] !== credential || revoked || credentialGone) { json(401, {}); return; }
    let raw = "";
    for await (const chunk of req) raw += chunk;
    diagnosticUploads.push(raw);
    const { events } = JSON.parse(raw);
    json(200, { accepted: events.length, duplicate: 0, rejected: 0,
      results: events.map(({ eventId }, index) => ({ index, eventId, status: "accepted" })) }); return;
  }
  json(404, {});
});
const uploadedCodes = () => diagnosticUploads.flatMap((raw) => JSON.parse(raw).events.map((event) => event.context.errorCode));

const temp = await mkdtemp(join(tmpdir(), "bms-kiosk-integration-"));
const rememberedMode = process.env.BMS_KIOSK_TEST_REMEMBERED || null;
app.setPath("appData", temp);
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
process.env.BMS_KIOSK_TEST_ORIGIN = origin;
process.env.BMS_KIOSK_TEST_MAINTENANCE_MS = "8000";
if (rememberedMode) {
  const userData = join(temp, "BMS Kiosk");
  await mkdir(userData, { recursive: true });
  await writeFile(join(userData, "kiosk-crash.json"), JSON.stringify({ code: "KIOSK_APP_CRASHED",
    occurredAt: new Date(Date.now() - 60_000).toISOString() }));
  await writeFile(join(userData, "kiosk-device.enc.json"), JSON.stringify({ version: 1,
    payload: Buffer.from(JSON.stringify({ url: `${origin}/kiosk/${token}`, deviceToken: credential,
      ...(rememberedMode === "legacy" ? {} : { displayMode: rememberedMode === "locked" ? "CUSTOMER_LOCKED" : "STAFF_WINDOW" }) })).toString("base64") }));
}
await import("../src/main.mjs");

async function until(predicate, message, timeout = 10000) {
  const end = Date.now() + timeout;
  let lastError;
  while (Date.now() < end) {
    try {
      const value = await predicate();
      if (value) return value;
    } catch (error) { lastError = error; }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw Error(`Timeout: ${message}; windows=${BrowserWindow.getAllWindows().map((win) => win.webContents.getURL()).join(',')}; last=${lastError?.message || "none"}`);
}
const local = () => BrowserWindow.getAllWindows().find((win) => win.webContents.getURL().endsWith("/shell.html"));
const controls = () => BrowserWindow.getAllWindows().flatMap((win) => win.contentView.children)
  .find((child) => child.webContents?.getURL().endsWith("/controls.html"));
const guest = () => BrowserWindow.getAllWindows().find((win) => win.webContents.getURL().startsWith(origin));
const nextWindowEvent = (win, name) => new Promise((resolve, reject) => {
  const onEvent = () => { clearTimeout(timer); resolve(); };
  const timer = setTimeout(() => { win.off(name, onEvent); reject(Error(`Timeout: ${name}`)); }, 15_000);
  win.once(name, onEvent);
});

async function resumeAfterPosReview(label) {
  const staff = await until(async () => {
    const candidate = local();
    if (!candidate?.isVisible()) return null;
    const state = await candidate.webContents.executeJavaScript("window.bmsKiosk.getState()");
    return state.view === "recovery" && state.reviewRequired ? candidate : null;
  }, `${label}: POS review gate`);
  assert.equal((await staff.webContents.executeJavaScript("window.bmsKiosk.retry()")).code,
    "REVIEW_REQUIRED", `${label}: retry cannot bypass POS review`);
  const result = await staff.webContents.executeJavaScript("window.bmsKiosk.reviewResume(true,'123456')");
  assert.equal(result.ok, true, `${label}: ${JSON.stringify(result)}`);
  return until(() => guest()?.isVisible() && guest(), `${label}: guest after POS review`);
}

app.whenReady().then(async () => { try {
  if (rememberedMode) {
    const remembered = await resumeAfterPosReview("remembered mode after app start");
    const locked = process.platform !== "darwin" || rememberedMode === "locked";
    await until(() => remembered.isFullScreen() === locked, "remembered fullscreen state", 15_000);
    assert.equal(remembered.isKiosk(), locked);
    assert.equal(remembered.isFullScreen(), locked);
    if (process.platform === "darwin") {
      assert.equal(remembered.isResizable(), !locked);
      assert.equal(remembered.isMinimizable(), !locked);
    }
    assert.ok(bindCalls > 0, "startup rechecks the stored credential and branch URL");
    assert.equal(await remembered.webContents.executeJavaScript("typeof window.bmsKiosk"), "undefined");
    await until(() => uploadedCodes().includes("KIOSK_APP_CRASHED"), "previous crash reported to the server");
    await until(async () => !(await readdir(join(temp, "BMS Kiosk"))).includes("kiosk-crash.json"), "crash marker removed");
    console.log(`remembered mode fixture: ${rememberedMode} starts ${locked ? "locked" : "windowed"} after server validation`);
    return;
  }
  let shell = await until(() => local()?.webContents.getURL() && local(), "first-run setup", 60_000);
  if (process.platform === "darwin") {
    assert.equal(shell.isMinimizable(), true, "Mac setup has a native yellow button");
    assert.equal(shell.isResizable(), true, "Mac setup is a normal window");
  }
  await until(() => shell.webContents.executeJavaScript("!document.querySelector('#setup').hidden"), "setup visible");
  if (process.platform === "darwin") assert.equal(
    await shell.webContents.executeJavaScript("document.querySelector('#setup-window-mode').checked"), true,
    "Mac pairing defaults to the resizable staff window with a visible warning");
  // Explicitly choose locked mode here to exercise PIN-gated mode switching.
  await shell.webContents.executeJavaScript("document.querySelector('#setup-window-mode').checked = false");
  const invalid = await shell.webContents.executeJavaScript(
    `window.bmsKiosk.validate({url:'https://evil.test/kiosk/${token}',deviceToken:'${credential}'})`);
  assert.equal(invalid.code, "INVALID_URL");
  delayNextBind = true;
  await shell.webContents.executeJavaScript(`window.staleValidation = window.bmsKiosk.validate({
    url:'${origin}/kiosk/${token}', deviceToken:'${credential}'}); true`);
  await until(() => delayedBindStarted, "delayed validation reached server");
  await shell.webContents.executeJavaScript("window.bmsKiosk.cancelMaintenance()");
  const staleValidation = await shell.webContents.executeJavaScript("window.staleValidation");
  assert.equal(staleValidation.code, "STALE", "a cancelled setup cannot retain a late verified proposal");
  assert.equal((await shell.webContents.executeJavaScript("window.bmsKiosk.activate()")).ok, false);
  assert.equal(guest(), undefined, "late validation cannot open a customer page");
  await shell.webContents.executeJavaScript(`document.querySelector('#kiosk-url').value='${origin}/kiosk/${token}';
    document.querySelector('#device-token').value='${credential}'; document.querySelector('#setup-form').requestSubmit()`);
  await until(() => shell.webContents.executeJavaScript("!document.querySelector('#setup-open').hidden"), "server-verified branch");
  assert.match(await shell.webContents.executeJavaScript("document.querySelector('#setup-status').textContent"), /FAKE Branch/);
  await shell.webContents.executeJavaScript("document.querySelector('#setup-open').click()");
  const customer = await resumeAfterPosReview("newly paired customer window");
  console.log("integration: locked guest opened");
  await until(() => customer.isVisible(), "guest visible");
  assert.equal(await customer.webContents.executeJavaScript("typeof window.bmsKiosk"), "undefined");
  assert.equal(await customer.webContents.executeJavaScript("typeof process"), "undefined");
  customer.webContents.sendInputEvent({ type: "keyDown", keyCode: "M", modifiers: ["meta"] });
  assert.equal(customer.isMinimized(), false, "customer shortcut cannot minimize without PIN");
  const button = await until(() => controls()?.getVisible() && controls(), "native settings button");
  assert.ok(button.getBounds().height >= (customer.isKiosk() ? 50 : 48), "native control has touch target height");
  if (customer.isKiosk()) assert.equal(
    await button.webContents.executeJavaScript("getComputedStyle(document.querySelector('#settings')).display"),
    "flex", "locked customer mode keeps a visible PIN-gated settings entry");
  assert.ok(customer.contentView.children.includes(button), "staff control stays in its customer window's Space");
  const nativeMenu = process.platform === "darwin"
    ? Menu.getApplicationMenu()?.getMenuItemById("kiosk-staff-settings") : null;
  if (process.platform === "darwin") {
    assert.ok(nativeMenu, "Mac app menu has a staff-settings escape hatch");
    assert.match(nativeMenu.label, /เปลี่ยน URL/, "Mac menu names the URL entry before the PIN flow");
    assert.equal(nativeMenu.accelerator, "Control+Alt+K");
    assert.equal(Menu.getApplicationMenu().items[0].submenu.items.length, 1,
      "locked mode app menu cannot expose Quit or Minimize");
  }
  const screenshotOutput = join(root, "..", "..", ".test-output", "kiosk-desktop-shell");
  await mkdir(screenshotOutput, { recursive: true });
  await writeFile(join(screenshotOutput, "customer-settings-button-visible.png"),
    await customer.capturePage().then((image) => image.toPNG()));
  assert.equal(await button.webContents.executeJavaScript("typeof window.bmsKioskControls.openSettings"), "function");
  assert.equal(await button.webContents.executeJavaScript("typeof window.bmsKiosk"), "undefined");
  await customer.webContents.executeJavaScript("window.open('https://example.invalid')");
  assert.equal(BrowserWindow.getAllWindows().length, 2);
  await customer.webContents.executeJavaScript(`location.href='${origin}/pos'`);
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(customer.webContents.getURL(), `${origin}/kiosk/${token}`);
  await customer.webContents.executeJavaScript("sessionStorage.setItem('cart', 'FAKE-OLD-CUSTOMER')");
  await button.webContents.executeJavaScript("document.querySelector('#settings').click()");
  shell = await until(() => local()?.isVisible() && local(), "maintenance shell visible");
  await until(() => shell.webContents.executeJavaScript("!document.querySelector('#leave').hidden"), "cart warning");
  assert.match(await shell.webContents.executeJavaScript("document.querySelector('#leave').innerText"), /เปลี่ยน URL.*กรอก PIN/s,
    "first staff screen explains where URL changes are reached");
  assert.equal(await shell.webContents.executeJavaScript("document.querySelector('#setup').hidden"), true,
    "URL input remains hidden before maintenance PIN");
  await shell.webContents.executeJavaScript("window.bmsKiosk.cancelMaintenance()");
  await until(() => customer.isVisible(), "cancel retains customer cart");
  assert.equal(await customer.webContents.executeJavaScript("sessionStorage.getItem('cart')"), "FAKE-OLD-CUSTOMER");
  if (nativeMenu) {
    button.setVisible(false); // Simulate a missing control on the installed Mac.
    networkDown = true;
    nativeMenu.click();
    await until(() => shell.isVisible() && shell.webContents.executeJavaScript("!document.querySelector('#leave').hidden"),
      "native menu opens staff entry while the overlay is hidden and the network is down");
    networkDown = false;
    await shell.webContents.executeJavaScript("window.bmsKiosk.cancelMaintenance()");
    await until(() => customer.isVisible(), "native-menu cancel returns to the guest");
  }
  customer.webContents.sendInputEvent({ type: "keyDown", keyCode: "K", modifiers: ["control", "alt"] });
  await until(() => shell.webContents.executeJavaScript("!document.querySelector('#leave').hidden"), "shortcut warning");
  assert.equal((await shell.webContents.executeJavaScript("window.bmsKiosk.confirmLeave()")).ok, true,
    "fullscreen customer renderer retires before PIN");
  await until(() => shell.webContents.executeJavaScript("!document.querySelector('#pin').hidden"), "PIN screen");
  assert.equal(guest(), undefined, "customer renderer destroyed before PIN");
  assert.equal((await shell.webContents.executeJavaScript("window.bmsKiosk.exportDiagnostics()")).code, "LOCKED",
    "the fault log cannot be exported before the maintenance PIN");
  assert.equal(await shell.webContents.executeJavaScript("window.bmsKiosk.diagnosticsSummary()"), null);
  const wrong = await shell.webContents.executeJavaScript("window.bmsKiosk.verifyPin('000000')");
  assert.equal(wrong.ok, false);
  pinLocked = true;
  const locked = await shell.webContents.executeJavaScript("window.bmsKiosk.verifyPin('123456')");
  assert.equal(locked.ok, false, "server PIN lock is never bypassed by the native app menu");
  pinLocked = false;
  networkDown = true;
  const offline = await shell.webContents.executeJavaScript("window.bmsKiosk.verifyPin('123456')");
  assert.equal(offline.code, "REDIS_UNAVAILABLE", "offline PIN verification fails closed");
  networkDown = false;
  const right = await shell.webContents.executeJavaScript("window.bmsKiosk.verifyPin('123456')");
  assert.equal(right.ok, true);
  console.log("integration: PIN verified");
  await until(() => shell.webContents.executeJavaScript("!document.querySelector('#staff').hidden"), "PIN-gated staff menu");
  assert.match(await shell.webContents.executeJavaScript("document.querySelector('#staff-settings').textContent"), /เปลี่ยน URL/);
  assert.match(await shell.webContents.executeJavaScript("document.querySelector('#verified-branch').textContent"), /FAKE Branch/);
  await until(() => shell.webContents.executeJavaScript(
    "/เหตุขัดข้องรอส่ง \\d+ · เซิร์ฟเวอร์ไม่รับ 0 · ไม่ได้เก็บไว้ 0/.test(document.querySelector('#staff-diagnostics').textContent)"),
  "fault counts on the staff menu");
  const exportFile = join(temp, "export.json");
  const showSaveDialog = dialog.showSaveDialog;
  dialog.showSaveDialog = async () => ({ canceled: false, filePath: exportFile });
  await shell.webContents.executeJavaScript("document.querySelector('#staff-export').click()");
  await until(() => shell.webContents.executeJavaScript("/บันทึกไฟล์แล้ว/.test(document.querySelector('#staff-export-status').textContent)"),
    "fault log exported from the staff menu");
  dialog.showSaveDialog = showSaveDialog;
  assert.ok(Array.isArray(JSON.parse(await readFile(exportFile, "utf8")).events));
  if (process.platform === "darwin") {
    assert.equal(await shell.webContents.executeJavaScript("document.querySelector('#staff-window-mode').hidden"), false);
    assert.equal((await shell.webContents.executeJavaScript("window.bmsKiosk.toggleWindowMode()")).code, "REVIEW_REQUIRED");
    const windowed = await resumeAfterPosReview("resizable customer window");
    assert.notEqual(windowed, customer);
    console.log("integration: switched to staff window");
    assert.equal(windowed.isFullScreen(), false);
    assert.equal(windowed.isKiosk(), false);
    assert.equal(windowed.isResizable(), true);
    assert.equal(windowed.isMinimizable(), true, "native yellow minimize button is enabled in window mode");
    assert.equal(windowed.isFullScreenable(), true, "Mac green button enters native fullscreen");
    assert.ok(windowed.getSize()[0] <= 960 && windowed.getSize()[1] <= 700,
      "first staff window opens compact instead of filling the desktop");
    assert.equal(controls(), undefined, "staff window uses the native Mac title bar without an overlay");
    assert.equal(await windowed.webContents.executeJavaScript("getComputedStyle(document.documentElement).paddingTop"), "0px");
    await writeFile(join(screenshotOutput, "staff-window-native-titlebar.png"),
      await windowed.capturePage().then((image) => image.toPNG()));
    const savedMode = async () => {
      const record = JSON.parse(await readFile(join(app.getPath("userData"), "kiosk-device.enc.json"), "utf8"));
      return JSON.parse(Buffer.from(record.payload, "base64").toString()).displayMode;
    };
    assert.equal(await savedMode(), "STAFF_WINDOW", "staff choice persists in encrypted device config");
    windowed.setSize(900, 650);
    await until(() => windowed.getSize()[0] === 900 && windowed.getSize()[1] === 650,
      "customer window can be resized");
    assert.equal(await windowed.webContents.executeJavaScript("sessionStorage.getItem('cart')"), null);
    await windowed.webContents.executeJavaScript("sessionStorage.setItem('cart', 'FAKE-WINDOWED-CART')");
    const enteredFullscreen = nextWindowEvent(windowed, "enter-full-screen");
    windowed.setFullScreen(true);
    await enteredFullscreen;
    assert.equal(windowed.isFullScreen(), true);
    assert.equal(windowed.isKiosk(), false, "staff fullscreen is not locked kiosk mode");
    assert.equal(windowed.getNormalBounds().width, 900, "normal window width survives fullscreen");
    assert.equal(controls(), undefined, "native fullscreen has no misplaced staff toolbar");
    assert.equal(await windowed.webContents.executeJavaScript("getComputedStyle(document.documentElement).paddingTop"),
      "0px", "native fullscreen does not reserve toolbar space");
    nativeMenu.click();
    shell = await until(() => local()?.isVisible() && local(), "staff settings after native fullscreen");
    await until(() => !windowed.isFullScreen(), "native fullscreen exits before staff settings");
    assert.equal(await windowed.webContents.executeJavaScript("sessionStorage.getItem('cart')"),
      "FAKE-WINDOWED-CART", "opening settings keeps the cart until confirmation");
    await shell.webContents.executeJavaScript("window.bmsKiosk.cancelMaintenance()");
    await until(() => windowed.isVisible() && guest() === windowed, "return from fullscreen settings");
    assert.equal(windowed.getSize()[0], 900, "window width returns after fullscreen");
    windowed.focus();
    await until(() => windowed.isFocused(), "windowed customer is focused for native minimize");
    windowed.minimize(); // Native title-bar minimize, without another PIN prompt.
    await until(() => windowed.isDestroyed() || windowed.isMinimized(), "native window minimized");
    await until(() => !guest() && !controls(), "native minimize destroys the old customer session");
    const bindsBeforeDock = bindCalls;
    app.emit("activate"); // Dock activation must revalidate before any customer page returns.
    const restoredWindow = await resumeAfterPosReview("fresh windowed customer after Dock restore");
    assert.notEqual(restoredWindow, windowed);
    assert.equal(restoredWindow.isFullScreen(), false);
    assert.equal(restoredWindow.getSize()[0], 900, "window width survives a temporary minimize");
    assert.equal(restoredWindow.getSize()[1], 650, "window height survives a temporary minimize");
    assert.ok(bindCalls > bindsBeforeDock, "Dock return rechecks device and branch binding");
    assert.equal(await restoredWindow.webContents.executeJavaScript("sessionStorage.getItem('cart')"), null);
    // Exercise the fallback repeatedly with Electron's native minimize event removed.
    let nextWindow = restoredWindow;
    for (let attempt = 0; attempt < 3; attempt++) {
      const previous = nextWindow;
      previous.removeAllListeners("minimize");
      previous.minimize();
      await until(() => !guest() && !controls(), `missing minimize event ${attempt + 1}`, 15_000);
      const bindsBeforeResume = bindCalls;
      app.emit("activate");
      nextWindow = await resumeAfterPosReview(`fresh guest after missing event ${attempt + 1}`);
      assert.notEqual(nextWindow, previous);
      assert.equal(nextWindow.getSize()[0], 900);
      assert.ok(bindCalls > bindsBeforeResume);
    }
    const fullscreenBeforeMinimize = nextWindowEvent(nextWindow, "enter-full-screen");
    nextWindow.setFullScreen(true);
    await fullscreenBeforeMinimize;
    nextWindow.focus();
    nextWindow.webContents.sendInputEvent({ type: "keyDown", keyCode: "M", modifiers: ["meta"] });
    await until(() => !guest() && !controls(), "Command+M minimizes and retires customer", 15_000);
    app.emit("activate");
    nextWindow = await resumeAfterPosReview("fresh guest after Command+M");
    assert.equal(controls(), undefined, "restored staff window has no custom toolbar");
    nativeMenu.click();
    shell = await until(() => local()?.isVisible() && local(), "windowed staff shell");
    assert.equal(nextWindow.isVisible(), false, "staff shell hides the unfinished customer cart");
    shell.focus();
    await until(() => shell.isFocused(), "staff shell focused for native minimize");
    shell.minimize();
    await until(() => !guest() && !controls(), "minimizing staff shell clears the old customer session");
    app.emit("activate");
    nextWindow = await resumeAfterPosReview("fresh guest after staff shell minimize");
    assert.equal(await nextWindow.webContents.executeJavaScript("sessionStorage.getItem('cart')"), null);
    for (const scenario of [
      { code: "BINDING", set: () => { urlGone = true; }, reset: () => { urlGone = false; } },
      { code: "REVOKED", set: () => { credentialGone = true; }, reset: () => { credentialGone = false; } },
      { code: "REVOKED", set: () => { revoked = true; }, reset: () => { revoked = false; } },
      { code: "PIN_CHANGED", set: () => { pinRevision = "22222222-2222-4222-8222-222222222222"; }, reset: () => { pinRevision = "11111111-1111-4111-8111-111111111111"; } },
      { code: "REDIS_UNAVAILABLE", set: () => { failNextStatus = true; }, reset: () => {} },
    ]) {
      const previous = nextWindow;
      previous.minimize();
      await until(() => !guest() && !controls(), `native minimize before ${scenario.code}`, 15_000);
      scenario.set();
      app.emit("activate");
      shell = await until(async () => {
        const candidate = local();
        if (!candidate?.isVisible()) return null;
        return (await candidate.webContents.executeJavaScript("window.bmsKiosk.getState()")).reviewRequired
          ? candidate : null;
      }, `POS review after ${scenario.code}`);
      assert.equal(shell.isMinimizable(), true, "window-mode recovery has a native yellow button");
      assert.equal(shell.isResizable(), true, "window-mode recovery remains resizable");
      assert.equal(guest(), undefined, "invalid binding never reveals prior customer page");
      assert.equal((await shell.webContents.executeJavaScript("window.bmsKiosk.reviewResume(true,'123456')")).code,
        scenario.code, `${scenario.code}: review rechecks the server`);
      scenario.reset();
      nextWindow = await resumeAfterPosReview(`fresh window after ${scenario.code}`);
      assert.notEqual(nextWindow, previous);
      console.log("integration: window recovery", scenario.code);
    }
    nativeMenu.click();
    await until(() => shell.webContents.executeJavaScript("!document.querySelector('#leave').hidden"), "windowed leave warning");
    await shell.webContents.executeJavaScript("window.bmsKiosk.confirmLeave()");
    await until(() => shell.webContents.executeJavaScript("!document.querySelector('#pin').hidden"), "windowed PIN");
    assert.equal((await shell.webContents.executeJavaScript("window.bmsKiosk.verifyPin('123456')")).ok, true);
    assert.equal(await shell.webContents.executeJavaScript("document.querySelector('#staff-minimize').hidden"), true);
    assert.equal((await shell.webContents.executeJavaScript("window.bmsKiosk.requestMinimize()")).ok, false,
      "window mode uses the native yellow button instead of a duplicate staff action");
    assert.equal((await shell.webContents.executeJavaScript("window.bmsKiosk.toggleWindowMode()")).code, "REVIEW_REQUIRED");
    await resumeAfterPosReview("return to kiosk fullscreen");
    await until(() => guest()?.isKiosk(), "kiosk fullscreen mode");
    assert.equal(await savedMode(), "CUSTOMER_LOCKED", "locked mode also persists");
    assert.equal((await controls().webContents.executeJavaScript("window.bmsKioskControls.openSettings()")).ok, true);
    shell = await until(() => local()?.isVisible() && local(), "locked staff shell after mode switch");
    await until(() => shell.webContents.executeJavaScript("!document.querySelector('#leave').hidden"), "fullscreen leave warning");
    await shell.webContents.executeJavaScript("window.bmsKiosk.confirmLeave()");
    await until(() => shell.webContents.executeJavaScript("!document.querySelector('#pin').hidden"), "fullscreen PIN");
    assert.equal((await shell.webContents.executeJavaScript("window.bmsKiosk.verifyPin('123456')")).ok, true);
    await until(() => shell.webContents.executeJavaScript("!document.querySelector('#staff').hidden"), "fullscreen staff menu");
    assert.equal(await shell.webContents.executeJavaScript("document.querySelector('#staff-minimize').hidden"), false);
  }
  const bypassMinimize = await shell.webContents.executeJavaScript("window.bmsKiosk.minimize()");
  assert.equal(bypassMinimize.ok, false, "minimize requires confirmation");
  await shell.webContents.executeJavaScript("window.bmsKiosk.requestMinimize()");
  await until(() => shell.webContents.executeJavaScript("!document.querySelector('#minimizeConfirm').hidden"), "minimize confirmation");
  assert.match(await shell.webContents.executeJavaScript("document.querySelector('#minimizeConfirm').textContent"), /URL ของสาขา/);
  const minimized = await shell.webContents.executeJavaScript("window.bmsKiosk.minimize()");
  assert.equal(minimized.ok, true, JSON.stringify(minimized));
  console.log("integration: locked minimize");
  await until(() => shell.isMinimized(), "app minimized");
  assert.equal(guest(), undefined, "no old customer behind minimized app");
  assert.equal(BrowserWindow.getAllWindows().some((win) => win.isFullScreen()), false,
    "minimizing leaves no app fullscreen Space");
  await new Promise((resolve) => setTimeout(resolve, 1000));
  app.emit("activate"); // Dock activation revalidates the binding before restoring a guest.
  shell = await until(() => local() && (process.platform !== "darwin" || local() !== shell) && local(),
    "staff shell after Dock activation");
  let afterMaintenance = await resumeAfterPosReview("fresh guest after Dock restore");
  assert.notEqual(afterMaintenance, customer);
  assert.equal(await afterMaintenance.webContents.executeJavaScript("sessionStorage.getItem('cart')"), null);
  assert.equal((await shell.webContents.executeJavaScript("window.bmsKiosk.minimize()")).ok, false,
    "minimize is locked after returning to customer");
  for (const scenario of [
    { code: "BINDING", set: () => { urlGone = true; }, reset: () => { urlGone = false; } },
    { code: "REVOKED", set: () => { credentialGone = true; }, reset: () => { credentialGone = false; } },
    { code: "PIN_CHANGED", set: () => { pinRevision = "22222222-2222-4222-8222-222222222222"; }, reset: () => { pinRevision = "11111111-1111-4111-8111-111111111111"; } },
    { code: "REDIS_UNAVAILABLE", set: () => { failNextStatus = true; }, reset: () => {} },
  ]) {
    const before = guest();
    await new Promise((resolve) => setTimeout(resolve, 750));
    await until(() => controls()?.getVisible() && controls(), "settings button after restore");
    assert.equal((await controls().webContents.executeJavaScript("window.bmsKioskControls.openSettings()")).ok, true);
    await until(() => shell.webContents.executeJavaScript("!document.querySelector('#leave').hidden"), "leave warning before scenario");
    await shell.webContents.executeJavaScript("window.bmsKiosk.confirmLeave()");
    await until(() => shell.webContents.executeJavaScript("!document.querySelector('#pin').hidden"), "PIN before scenario");
    assert.equal((await shell.webContents.executeJavaScript("window.bmsKiosk.verifyPin('123456')")).ok, true);
    await until(() => shell.webContents.executeJavaScript("!document.querySelector('#staff').hidden"), "staff menu before scenario");
    await shell.webContents.executeJavaScript("window.bmsKiosk.requestMinimize()");
    await until(() => shell.webContents.executeJavaScript("!document.querySelector('#minimizeConfirm').hidden"), "scenario confirmation");
    const result = await shell.webContents.executeJavaScript("window.bmsKiosk.minimize()");
    assert.equal(result.ok, true, `${scenario.code}: ${JSON.stringify(result)}`);
    await until(() => shell.isMinimized(), "scenario minimized");
    assert.equal(BrowserWindow.getAllWindows().some((win) => win.isFullScreen()), false);
    await new Promise((resolve) => setTimeout(resolve, 300));
    scenario.set();
    app.emit("activate");
    shell = await until(() => local() && (process.platform !== "darwin" || local() !== shell) && local(),
      "scenario restore shell");
    await until(() => shell.webContents.executeJavaScript("!document.querySelector('#recovery').hidden"), "scenario recovery");
    assert.equal((await shell.webContents.executeJavaScript("window.bmsKiosk.getState()")).reviewRequired, true);
    assert.equal(guest(), undefined, "failed validation never reveals old customer");
    assert.equal((await shell.webContents.executeJavaScript("window.bmsKiosk.reviewResume(true,'123456')")).code,
      scenario.code, `${scenario.code}: review rechecks the server`);
    scenario.reset();
    afterMaintenance = await resumeAfterPosReview("new guest after recovery");
    assert.notEqual(afterMaintenance, before);
    console.log("integration: locked recovery", scenario.code);
  }
  await until(() => controls()?.getVisible(), "settings button after the last recovery");
  assert.equal((await controls().webContents.executeJavaScript("window.bmsKioskControls.openSettings()")).ok, true);
  await until(() => shell.isVisible() && shell.webContents.executeJavaScript("!document.querySelector('#leave').hidden"), "warning required again");
  await shell.webContents.executeJavaScript("window.bmsKiosk.confirmLeave()");
  await until(() => shell.webContents.executeJavaScript("!document.querySelector('#pin').hidden"), "PIN required again");
  assert.equal((await shell.webContents.executeJavaScript("window.bmsKiosk.verifyPin('123456')")).ok, true);
  await until(() => shell.webContents.executeJavaScript("!document.querySelector('#staff').hidden"), "staff menu unlocked");
  const afterTimeout = await resumeAfterPosReview("settings timeout starts fresh customer session");
  assert.notEqual(afterTimeout, afterMaintenance);
  assert.equal(await afterTimeout.webContents.executeJavaScript("sessionStorage.getItem('cart')"), null);
  await afterTimeout.webContents.executeJavaScript("sessionStorage.setItem('cart', 'FAKE-OLD-CUSTOMER')");
  failNextStatus = true;
  await new Promise((resolve) => setTimeout(resolve, 16_000));
  assert.equal(guest(), afterTimeout, "transient heartbeat outage must retain the same customer window");
  assert.equal(await afterTimeout.webContents.executeJavaScript("sessionStorage.getItem('cart')"),
    "FAKE-OLD-CUSTOMER", "transient heartbeat outage must retain the current cart");
  urlGone = true;
  await until(() => !guest() && shell.isVisible(), "rotated URL closes guest", 18_000);
  await until(() => shell.webContents.executeJavaScript("!document.querySelector('#recovery').hidden"), "rotation recovery rendered");
  if (nativeMenu) {
    nativeMenu.click();
    await until(() => shell.webContents.executeJavaScript("!document.querySelector('#pin').hidden"),
      "native app menu remains available from recovery without a customer control overlay");
    assert.equal((await shell.webContents.executeJavaScript("window.bmsKiosk.verifyPin('123456')")).ok, false,
      "rotated URL cannot be used to unlock settings");
    await shell.webContents.executeJavaScript("window.bmsKiosk.cancelMaintenance()");
    await until(() => shell.webContents.executeJavaScript("!document.querySelector('#recovery').hidden"),
      "recovery remains after cancelled maintenance");
  }
  urlGone = false;
  delayNextPage = true;
  assert.equal((await shell.webContents.executeJavaScript("window.bmsKiosk.reviewResume(true,'123456')")).ok, true);
  const loading = await until(() => BrowserWindow.getAllWindows().find(
    (window) => window !== shell && window.getBounds().width > 300 && !window.isVisible()), "new guest is still loading");
  await shell.webContents.executeJavaScript("window.bmsKiosk.openMaintenance()");
  await until(() => shell.isVisible() && shell.webContents.executeJavaScript("!document.querySelector('#pin').hidden"),
    "PIN screen during slow guest load");
  await new Promise((resolve) => setTimeout(resolve, 2200));
  assert.equal(shell.isVisible(), true, "late guest load cannot hide the PIN screen");
  if (process.platform === "darwin") {
    assert.equal(shell.isAlwaysOnTop(), true, "Mac staff PIN stays above any loading guest");
  } else {
    assert.equal(loading.isVisible(), false, "loading guest stays hidden behind the staff PIN");
  }
  await shell.webContents.executeJavaScript("window.bmsKiosk.cancelMaintenance()");
  const replacement = await resumeAfterPosReview("fresh guest after interrupted loading");
  assert.notEqual(replacement, afterTimeout);
  assert.notEqual(replacement, loading);
  await until(() => replacement.isVisible(), "fresh guest visible");
  assert.equal(await replacement.webContents.executeJavaScript("sessionStorage.getItem('cart')"), null);
  replacement.webContents.forcefullyCrashRenderer();
  await until(() => !guest() && shell.isVisible(), "renderer crash recovery");
  assert.match(await shell.webContents.executeJavaScript("document.querySelector('#recovery-title').textContent"),
    /หน้าจอสั่งอาหารหยุดทำงาน/);
  await resumeAfterPosReview("fresh guest after crash");
  await until(() => ["KIOSK_PIN_LOCKED", "KIOSK_REDIS_UNAVAILABLE", "KIOSK_RENDERER_CRASHED", "KIOSK_RECOVERED"]
    .every((code) => uploadedCodes().includes(code)), "coded faults reached the server", 20_000);
  const queueFile = await readFile(join(temp, "BMS Kiosk", "kiosk-diagnostics.json"), "utf8");
  for (const text of [diagnosticUploads.join("\n"), queueFile, await readFile(exportFile, "utf8")]) {
    for (const secret of [credential, token, "123456", "000000", "FAKE", origin]) {
      assert.equal(text.includes(secret), false, "diagnostics never carry a credential, URL, PIN or shop name");
    }
  }
  revoked = true;
  await until(() => !guest() && shell.isVisible(), "revocation closes guest", 18_000);
  assert.equal(await shell.webContents.executeJavaScript("!document.querySelector('#recovery').hidden"), true);
  const output = join(root, "..", "..", ".test-output", "kiosk-desktop-shell");
  await mkdir(output, { recursive: true });
  await writeFile(join(output, "real-main-revoked-fixture.png"),
    await shell.webContents.capturePage().then((image) => image.toPNG()));
  console.log("main integration fixture: provision, guest isolation, PIN, Redis outage, slow-load race, rotation, crash and revoke passed");
} catch (error) { console.error(error); process.exitCode = 1; }
finally {
  await new Promise((resolve) => server.close(resolve));
  if (temp.startsWith(join(tmpdir(), "bms-kiosk-integration-"))) {
    try { await rm(temp, { recursive: true, force: true }); }
    catch (error) {
      // Windows keeps Electron's profile lockfile open until this process exits.
      if (error?.code !== "EBUSY") { console.error(error); process.exitCode = 1; }
    }
  }
  app.exit(process.exitCode || 0);
} }).catch((error) => { console.error(error); process.exitCode = 1; app.quit(); });
