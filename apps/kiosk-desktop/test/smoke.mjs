import { app, BrowserWindow, ipcMain } from "electron";
import { mkdir, writeFile } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const output = join(root, "..", "..", ".test-output", "kiosk-desktop-shell");
let current = { view: "setup", reason: "NETWORK", canResize: true };
let lastValidation;
ipcMain.handle("kiosk:get-state", () => current);
ipcMain.handle("kiosk:diagnostics-summary", () => ({ pending: 0, rejected: 0, earlier: 0, dropped: 0 }));
ipcMain.handle("kiosk:validate", (_event, input) => {
  lastValidation = input;
  return { ok: true, storeName: "FAKE Restaurant", locationName: "FAKE Branch" };
});
ipcMain.handle("kiosk:activate", () => ({ ok: true }));
ipcMain.handle("kiosk:verify-pin", (_event, pin) => ({ ok: pin === "123456", code: "INVALID_PIN" }));
ipcMain.handle("kiosk:cancel", () => ({ ok: true }));
ipcMain.handle("kiosk:retry", () => ({ ok: false, code: "NETWORK" }));
ipcMain.handle("kiosk:maintenance", () => ({ ok: true }));
ipcMain.handle("kiosk:open-settings", () => ({ ok: true }));

async function capture(win, name) {
  await writeFile(join(output, `${name}.png`), await win.webContents.capturePage().then((image) => image.toPNG()));
}

app.whenReady().then(async () => {
  await mkdir(output, { recursive: true });
  const win = new BrowserWindow({ width: 1080, height: 1920, show: false,
    webPreferences: { preload: join(root, "src", "preload.cjs"), contextIsolation: true,
      nodeIntegration: false, sandbox: true } });
  try {
    await win.loadFile(join(root, "renderer", "shell.html"));
    await new Promise((resolve) => setTimeout(resolve, 200));
    const setup = await win.webContents.executeJavaScript("({visible:!document.querySelector('#setup').hidden, title:document.querySelector('#setup-title').textContent, bridge:typeof window.bmsKiosk.getState, overflow:document.documentElement.scrollWidth>innerWidth})");
    assert.equal(setup.visible, true);
    assert.equal(setup.bridge, "function");
    assert.equal(setup.overflow, false);
    assert.equal(await win.webContents.executeJavaScript("document.querySelector('#setup-window-mode').checked"), false);
    assert.match(await win.webContents.executeJavaScript("document.querySelector('#setup-mode-option').textContent"), /Desktop/);
    await capture(win, "setup-portrait");
    await win.webContents.executeJavaScript(`document.querySelector('#kiosk-url').value='https://bms.jachoei.com/kiosk/${"a".repeat(43)}'; document.querySelector('#device-token').value='FAKE-CREDENTIAL'; document.querySelector('#setup-window-mode').checked=true; document.querySelector('#setup-form').requestSubmit()`);
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(await win.webContents.executeJavaScript("!document.querySelector('#setup-open').hidden"), true);
    assert.equal(lastValidation.displayMode, "STAFF_WINDOW");
    await capture(win, "verified-branch-portrait");
    current = { view: "pin", reason: "NETWORK" };
    await win.reload();
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(await win.webContents.executeJavaScript("!document.querySelector('#pin').hidden"), true);
    await capture(win, "maintenance-pin-portrait");
    current = { view: "leave", reason: "NETWORK" };
    await win.reload();
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(await win.webContents.executeJavaScript("!document.querySelector('#leave').hidden"), true);
    await capture(win, "leave-warning-portrait");
    current = { view: "staff", canResize: true, windowedMode: true,
      branch: { storeName: "FAKE Restaurant", locationName: "FAKE Branch" } };
    await win.reload();
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.match(await win.webContents.executeJavaScript("document.querySelector('#verified-branch').textContent"), /FAKE Branch/);
    assert.equal(await win.webContents.executeJavaScript("document.querySelector('#staff-minimize').hidden"), true);
    assert.match(await win.webContents.executeJavaScript("document.querySelector('#staff-window-mode').textContent"), /เต็มจอ/);
    await capture(win, "staff-menu-portrait-th");
    await win.webContents.executeJavaScript("document.querySelector('#staff [data-toggle-language]').click()");
    assert.equal(await win.webContents.executeJavaScript("document.querySelector('#staff-minimize').hidden"), true);
    assert.match(await win.webContents.executeJavaScript("document.querySelector('#staff-window-mode').textContent"), /full screen/);
    await capture(win, "staff-menu-portrait-en");
    current.windowedMode = false;
    await win.reload();
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(await win.webContents.executeJavaScript("document.querySelector('#staff-minimize').hidden"), false);
    current = { view: "recovery", reason: "REVOKED" };
    await win.reload();
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(await win.webContents.executeJavaScript("document.querySelector('#retry').hidden"), true);
    await capture(win, "recovery-portrait");
    win.setSize(1920, 1080);
    current = { view: "setup", reason: "NETWORK", canResize: true };
    await win.reload();
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(await win.webContents.executeJavaScript("document.documentElement.scrollWidth>innerWidth"), false);
    await capture(win, "setup-landscape");
    current = { view: "minimizeConfirm", reason: "NETWORK" };
    await win.reload();
    await new Promise((resolve) => setTimeout(resolve, 100));
    await capture(win, "minimize-confirm-landscape-th");
    await win.webContents.executeJavaScript("document.querySelector('#minimizeConfirm [data-toggle-language]').click()");
    assert.match(await win.webContents.executeJavaScript("document.querySelector('#minimizeConfirm').textContent"), /branch URL/);
    await capture(win, "minimize-confirm-landscape-en");
    const controls = new BrowserWindow({ width: 206, height: 58, show: false,
      webPreferences: { preload: join(root, "src", "controls-preload.cjs"), contextIsolation: true,
        nodeIntegration: false, sandbox: true } });
    await controls.loadFile(join(root, "renderer", "controls.html"));
    assert.equal(await controls.webContents.executeJavaScript("typeof window.bmsKioskControls.openSettings"), "function");
    assert.equal(await controls.webContents.executeJavaScript("typeof window.bmsKiosk"), "undefined");
    await capture(controls, "customer-settings-button");
    controls.destroy();
    console.log("shell smoke: settings button, warnings, staff menu, PIN, recovery, desktop/mobile TH/EN passed (10 screenshots)");
  } catch (error) { console.error(error); process.exitCode = 1; }
  finally { win.destroy(); app.quit(); }
}).catch((error) => { console.error(error); process.exitCode = 1; app.quit(); });
