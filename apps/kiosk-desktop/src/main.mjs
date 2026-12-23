import { app, BrowserWindow, dialog, ipcMain, Menu, net, safeStorage, screen, session, WebContentsView } from "electron";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { pathToFileURL } from "node:url";
import { mkdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { createKioskConfigStore, KioskConfigRestoreError, LOCKED_MODE, STAFF_WINDOW_MODE, displayModeForDevice } from "./config-store.mjs";
import { createKioskDeviceApi } from "./device-api.mjs";
import { CLOUD_ORIGINS, parseKioskUrl, validDeviceCredential, maskedKioskUrl } from "./url-policy.mjs";
import { staffWebPreferences, guestWebPreferences, guestMayNavigate, guestFrameMayNavigate, redactExternalReferrer, isMaintenanceShortcut, isStaffPasteShortcut, staffWindowSize } from "./window-policy.mjs";
import { configureKioskAutostart } from "./launch-at-login.mjs";
import { kioskSecureStorageReady } from "./secure-storage.mjs";
import { createKioskDiagnosticQueue } from "./diagnostic-queue.mjs";
import { createKioskDiagnostics, writeCrashMarker } from "./diagnostics.mjs";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const fixtureOrigin = !app.isPackaged && /^http:\/\/(?:127\.0\.0\.1|localhost):[0-9]{2,5}$/.test(
  process.env.BMS_KIOSK_TEST_ORIGIN || "") ? process.env.BMS_KIOSK_TEST_ORIGIN : null;
const fixtureMode = fixtureOrigin && ["test/main-integration-smoke.mjs",
  "test/remembered-window-mode-smoke.mjs", "test/legacy-window-mode-smoke.mjs",
  "test/locked-window-mode-smoke.mjs", "test/retail-recovery-integration-smoke.mjs",
  "test/restaurant-recovery-integration-smoke.mjs",
  "test/native-gui-probe.mjs"].some((name) => process.argv[1]?.endsWith(name));
const allowedOrigins = app.isPackaged ? CLOUD_ORIGINS
  : [...CLOUD_ORIGINS, "http://localhost:3000", "http://127.0.0.1:3000", ...(fixtureOrigin ? [fixtureOrigin] : [])];
// The main-process Node fetch uses its bundled CA store, which rejects a
// locally trusted macOS certificate. Electron net.fetch follows the OS trust
// store while retaining normal TLS verification for device and URL checks.
const api = createKioskDeviceApi((url, options) => net.fetch(url, options));
const kioskUserData = join(app.getPath("appData"), "BMS Kiosk");
const crashMarkerFile = join(kioskUserData, "kiosk-crash.json");
// Created before the saved configuration is read, so that a failure to read it is kept too.
const diagnostics = createKioskDiagnostics({
  queue: createKioskDiagnosticQueue({ filePath: join(kioskUserData, "kiosk-diagnostics.json"),
    platform: process.platform, appVersion: app.getVersion() }),
  upload: ({ origin, deviceToken }, events) => api.uploadDiagnostics(origin, deviceToken, events),
});
const sendDiagnosticsWith = (saved) => diagnostics.setTarget(saved
  ? { origin: new URL(saved.url).origin, deviceToken: saved.deviceToken } : null);
const fixtureMaintenanceMs = Number(process.env.BMS_KIOSK_TEST_MAINTENANCE_MS);
const MAINTENANCE_MS = fixtureOrigin && Number.isInteger(fixtureMaintenanceMs)
  && fixtureMaintenanceMs >= 1000 && fixtureMaintenanceMs <= 60_000
  ? fixtureMaintenanceMs : 120_000;
let shell = null;
let shellWindowed = false;
let guest = null;
let controls = null;
let controlsOwner = null;
let controlsPositionCleanup = null;
let config = null;
let posReviewRequired = false;
let view = "setup";
let reason = "NETWORK";
let unlockUntil = 0;
let pinVersion = null;
let healthTimer = null;
let maintenanceTimer = null;
let store;
let quitting = false;
let pendingProvision = null;
let lastRetryAt = 0;
let verifiedBranch = null;
let resumeInFlight = false;
let reviewInFlight = false;
let exportInFlight = false;
let minimizedForStaff = false;
// Fail closed until the saved device mode has been read. An absent config is
// explicitly assigned the Mac window default below; a corrupt one stays locked.
let windowedMode = false;
let windowedSize = null;
let guestRetirement = Promise.resolve(true);
let strandedGuest = null;
let shellFallbackActive = false;
let staffRevision = 0;
let provisionRequest = 0;
let recoveryRequest = 0;
const retiringGuests = new WeakSet();
const SHELL_FALLBACK_URL = `data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html><html lang="th"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>BMS Kiosk</title><style>body{font:20px Arial,sans-serif;margin:8vh auto;padding:24px;max-width:620px;color:#282025}h1{color:#b92232}p{line-height:1.6}</style></head><body><h1>จอสั่งอาหารไม่พร้อมใช้งาน</h1><p>แอปเปิดหน้าสถานะในเครื่องไม่ได้ กรุณาให้พนักงานตรวจเครื่องและคำขอใน POS ก่อนเปิดใหม่</p><p>Ordering is unavailable. Ask staff to check this device and any pending request in POS before reopening.</p></body></html>`)}`;

async function hasVisibleText(contents, timeoutMs = 4000) {
  const deadline = Date.now() + timeoutMs;
  do {
    if (contents.isDestroyed()) return false;
    try {
      if (await contents.executeJavaScript("Boolean(document.body?.innerText?.trim())")) return true;
    } catch { /* A renderer can disappear while the page is loading. */ }
    if (Date.now() >= deadline) break;
    await new Promise((resolve) => setTimeout(resolve, 150));
  } while (true);
  return false;
}

async function showShellFallback(target) {
  if (shell !== target || target.isDestroyed() || view === "customer") return;
  shellFallbackActive = true;
  try { await target.loadURL(SHELL_FALLBACK_URL); }
  catch { /* The native window still has to remain visible for staff. */ }
  if (shell === target && view !== "customer" && !target.isDestroyed()) target.show();
}

function secureSession(partition) {
  const ses = session.fromPartition(partition);
  ses.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  ses.setPermissionCheckHandler(() => false);
  ses.on("will-download", (event) => event.preventDefault());
  return ses;
}

function localSender(event) {
  return shell && !shell.isDestroyed() && event.sender === shell.webContents
    && event.senderFrame?.url === pathToFileURL(join(root, "renderer", "shell.html")).href;
}

function controlsSender(event) {
  return controls && controls.webContents && !controls.webContents.isDestroyed() && event.sender === controls.webContents
    && event.senderFrame?.url === pathToFileURL(join(root, "renderer", "controls.html")).href;
}

function staffState() { return { view, reason, canMaintain: Boolean(config),
  reviewRequired: posReviewRequired,
  maskedUrl: config ? maskedKioskUrl(config.url) : null,
  branch: verifiedBranch ? { ...verifiedBranch } : null,
  canResize: process.platform === "darwin", windowedMode }; }

function openShell(nextView, nextReason = reason) {
  if (nextView === "recovery" && config) posReviewRequired = true;
  staffRevision++;
  recoveryRequest++;
  if (nextView !== "setup") provisionRequest++;
  view = nextView;
  reason = nextReason;
  if (nextView !== "setup") pendingProvision = null;
  if (nextView === "pin") scheduleMaintenanceLock();
  if ((process.platform !== "darwin" || windowedMode) && guest && !guest.isDestroyed()) guest.hide();
  if (controls?.webContents && !controls.webContents.isDestroyed()) controls.setVisible(false);
  if (shellFallbackActive && shell && !shell.isDestroyed()) {
    shell.destroy();
    shell = null;
    shellFallbackActive = false;
  }
  if (shell && !shell.isDestroyed() && process.platform === "darwin" && shellWindowed !== windowedMode) {
    shell.destroy();
    shell = null;
  }
  if (shell && !shell.isDestroyed()) {
    shell.webContents.send("kiosk:state-changed");
    if (shell.isMinimized()) shell.restore();
    shell.show();
    shell.focus();
    return;
  }
  const macDisplay = process.platform === "darwin"
    ? screen.getDisplayMatching(guest && !guest.isDestroyed() ? guest.getBounds() : screen.getPrimaryDisplay().bounds)
    : null;
  shellWindowed = Boolean(macDisplay && windowedMode);
  shell = new BrowserWindow({
    ...(shellWindowed ? { ...staffWindowSize(macDisplay.workArea, windowedSize),
      minWidth: 640, minHeight: 480, center: true, frame: true, resizable: true,
      minimizable: true, fullscreenable: false }
      : macDisplay ? { ...macDisplay.bounds, frame: false, fullscreenable: false, alwaysOnTop: true }
      : { fullscreen: true }),
    autoHideMenuBar: true, backgroundColor: "#ffffff", show: false,
    webPreferences: staffWebPreferences(join(root, "src", "preload.cjs")),
  });
  if (macDisplay && !shellWindowed) shell.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  shell.setMenu(null);
  shell.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  shell.webContents.on("did-fail-load", (_event, code) => {
    if (code === -3) return;
    console.error("kiosk local shell failed to load", { code });
    diagnostics.record("kiosk.startup", "KIOSK_STARTUP_FAILED", { nativeCode: code });
  });
  shell.webContents.on("will-navigate", (event, target) => {
    if (target !== pathToFileURL(join(root, "renderer", "shell.html")).href
      && !(shellFallbackActive && target === SHELL_FALLBACK_URL)) event.preventDefault();
  });
  shell.webContents.on("before-input-event", (event, input) => {
    // Windows has no app menu: the same staff shortcut must work on the local
    // status screens, otherwise recovery depends on finding the on-screen button.
    if (isMaintenanceShortcut(input)) { event.preventDefault(); openStaffEntry(); return; }
    // The restricted Mac app menu has no Edit role. Restore paste for the
    // local provisioning fields only; the untrusted guest window gets no bridge.
    if (process.platform === "darwin" && view === "setup" && isStaffPasteShortcut(input)) {
      event.preventDefault();
      currentShell.webContents.paste();
      return;
    }
    if (input.key === "F12" || (input.control && input.shift && input.key.toLowerCase() === "i")
      || input.meta && (["h", "q", "w"].includes(input.key.toLowerCase())
        || input.key.toLowerCase() === "m" && !shellWindowed)) event.preventDefault();
  });
  shell.webContents.on("context-menu", (_event, params) => {
    if (process.platform !== "darwin" || view !== "setup" || !params.isEditable
      || shell !== currentShell || currentShell.isDestroyed()) return;
    Menu.buildFromTemplate([{ label: "วาง / Paste", click: () => {
      if (view === "setup" && shell === currentShell && !currentShell.isDestroyed())
        currentShell.webContents.paste();
    } }]).popup({ window: currentShell });
  });
  const currentShell = shell;
  currentShell.on("closed", () => { if (shell === currentShell) shell = null; });
  currentShell.on("minimize", () => {
    if (!shellWindowed || minimizedForStaff || shell !== currentShell) return;
    clearMaintenance();
    if (config) {
      minimizedForStaff = true;
      verifiedBranch = null;
      view = "resuming";
      void closeGuest();
    }
  });
  shell.on("restore", () => { if (minimizedForStaff) void restoreCustomer(); });
  shell.on("close", (event) => { if (!quitting) event.preventDefault(); });
  void currentShell.loadFile(join(root, "renderer", "shell.html")).then(async () => {
    if (shell !== currentShell || view === "customer") return;
    const visible = await hasVisibleText(currentShell.webContents);
    if (shell !== currentShell || currentShell.isDestroyed() || view === "customer") return;
    if (visible) currentShell.show();
    else {
      console.error("kiosk local shell has no visible content");
      diagnostics.record("kiosk.startup", "KIOSK_PAGE_BLANK");
      await showShellFallback(currentShell);
    }
  })
    .catch(() => {
      if (shell === currentShell && view !== "customer") {
        diagnostics.record("kiosk.startup", "KIOSK_STARTUP_FAILED");
        view = "recovery"; reason = "SERVER";
        void showShellFallback(currentShell);
      }
    });
}

function clearMaintenance() {
  unlockUntil = 0;
  pendingProvision = null;
  if (maintenanceTimer) clearTimeout(maintenanceTimer);
  maintenanceTimer = null;
  if (shell && !shell.isDestroyed()) shell.webContents.executeJavaScript(
    "document.querySelector('#maintenance-pin').value = ''; document.querySelector('#device-token').value = '';").catch(() => {});
}

function scheduleMaintenanceLock() {
  if (maintenanceTimer) clearTimeout(maintenanceTimer);
  maintenanceTimer = setTimeout(() => {
    clearMaintenance();
    if (config) { closeGuest(); void recover(); }
    else openShell("setup");
  }, MAINTENANCE_MS);
}

function showGuest(target) {
  if (guest !== target || target.isDestroyed() || view !== "customer") return;
  clearMaintenance();
  if (shell && !shell.isDestroyed()) shell.hide();
  target.show();
  if (controls?.webContents && !controls.webContents.isDestroyed()) controls.setVisible(true);
  target.focus();
}

function closeGuest() {
  controlsPositionCleanup?.();
  controlsPositionCleanup = null;
  if (controls?.webContents && !controls.webContents.isDestroyed()) {
    controlsOwner?.contentView.removeChildView(controls);
    controls.webContents.close();
  }
  controls = null;
  controlsOwner = null;
  const current = guest || strandedGuest;
  guest = null;
  if (!current || current.isDestroyed()) return guestRetirement;
  // The discarded page may have committed a proposal before its response was lost.
  // A fresh renderer has no access to the original in-memory submission key.
  posReviewRequired = true;
  strandedGuest = current;
  retiringGuests.add(current);
  guestRetirement = guestRetirement.then(async () => {
    if (current.isDestroyed()) return true;
    if (process.platform === "darwin" && current.isFullScreen()) {
      // Do not hide or destroy a macOS fullscreen window: AppKit can leave a
      // black fullscreen Space behind. Clear the customer renderer first.
      try { await current.loadURL("about:blank"); } catch { /* retiring */ }
      const left = new Promise((resolve) => {
        const timer = setTimeout(resolve, 5000);
        current.once("leave-full-screen", () => { clearTimeout(timer); resolve(); });
      });
      current.setKiosk(false);
      current.setFullScreen(false);
      await left;
      if (current.isFullScreen()) return false;
    }
    if (!current.isDestroyed()) current.destroy();
    if (strandedGuest === current) strandedGuest = null;
    return true;
  }).catch(() => false);
  return guestRetirement;
}

function leaveStaffFullscreen(target) {
  if (process.platform !== "darwin" || target.isDestroyed() || !target.isFullScreen()) return Promise.resolve(true);
  return new Promise((resolve) => {
    const finish = (left) => {
      clearTimeout(timer);
      target.off("leave-full-screen", onLeave);
      resolve(left);
    };
    const onLeave = () => finish(true);
    const timer = setTimeout(() => finish(!target.isDestroyed() && !target.isFullScreen()), 5000);
    target.once("leave-full-screen", onLeave);
    try { target.setFullScreen(false); }
    catch { finish(false); }
  });
}

function openStaffEntry() {
  if (!config) return;
  if (view === "customer" && guest && !guest.isDestroyed()) {
    const currentGuest = guest;
    if (windowedMode && currentGuest.isFullScreen()) {
      void leaveStaffFullscreen(currentGuest).then((left) => {
        if (left && guest === currentGuest && view === "customer") openShell("leave");
      });
      return;
    }
    openShell("leave"); return;
  }
  if (["recovery", "resuming", "minimizeUnavailable"].includes(view)) { openShell("pin"); return; }
  if (shell && !shell.isDestroyed()) { shell.show(); shell.focus(); }
}

function installMacStaffMenu() {
  if (process.platform !== "darwin") return;
  Menu.setApplicationMenu(Menu.buildFromTemplate([{ label: "BMS Kiosk", submenu: [
    { id: "kiosk-staff-settings", label: "เปลี่ยน URL / ตั้งค่าเครื่อง…",
      accelerator: "Control+Alt+K", click: () => openStaffEntry() },
  ] }]));
}

function createControls(parent) {
  const overlay = new WebContentsView({
    webPreferences: staffWebPreferences(join(root, "src", "controls-preload.cjs")),
  });
  overlay.setBackgroundColor("#00000000");
  overlay.setVisible(false);
  parent.contentView.addChildView(overlay);
  controls = overlay;
  controlsOwner = parent;
  const position = () => {
    if (!overlay.webContents || overlay.webContents.isDestroyed() || parent.isDestroyed()) return;
    const bounds = parent.getContentBounds();
    overlay.setBounds({ x: Math.max(0, bounds.width - 220), y: 12, width: 206, height: 58 });
  };
  parent.on("resize", position);
  parent.on("enter-full-screen", position);
  parent.on("leave-full-screen", position);
  const cleanup = () => {
    parent.off("resize", position);
    parent.off("enter-full-screen", position);
    parent.off("leave-full-screen", position);
    parent.off("closed", cleanup);
  };
  controlsPositionCleanup = cleanup;
  parent.on("closed", cleanup);
  position();
  overlay.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  overlay.webContents.on("will-navigate", (event, target) => {
    if (target !== pathToFileURL(join(root, "renderer", "controls.html")).href) event.preventDefault();
  });
  const overlayContents = overlay.webContents;
  void overlayContents.loadFile(join(root, "renderer", "controls.html")).then(() => {
    if (guest === parent && view === "customer" && !overlayContents.isDestroyed()) overlay.setVisible(true);
  }).catch(() => {
    if (!overlayContents.isDestroyed() && guest === parent) {
      diagnostics.record("kiosk.startup", "KIOSK_STARTUP_FAILED");
      closeGuest(); openShell("recovery", "SERVER");
    }
  });
}

async function customerWindow(url, isCurrent = () => true) {
  if (!isCurrent()) return false;
  if (!await closeGuest()) throw new Error("WINDOW_TRANSITION");
  if (posReviewRequired) throw new Error("REVIEW_REQUIRED");
  if (!isCurrent()) return false;
  const partition = `bms-kiosk-customer-${randomUUID()}`;
  const guestSession = secureSession(partition); // fresh in-memory partition on every new guest window
  const boundOrigin = new URL(url).origin;
  guestSession.webRequest.onBeforeSendHeaders((details, callback) => {
    callback({ requestHeaders: redactExternalReferrer(details.url, boundOrigin, details.requestHeaders) });
  });
  const display = windowedMode ? screen.getDisplayMatching(shell && !shell.isDestroyed()
    ? shell.getBounds() : screen.getPrimaryDisplay().bounds) : null;
  const currentGuest = new BrowserWindow({
    ...(display ? { ...staffWindowSize(display.workArea, windowedSize), minWidth: 640, minHeight: 480,
      center: true, resizable: true, frame: true, title: "จอสั่งอาหารด้วยตัวเอง",
      fullscreenable: process.platform === "darwin" }
      : { fullscreen: true, kiosk: true }),
    minimizable: Boolean(display), autoHideMenuBar: true, backgroundColor: "#fff", show: false,
    webPreferences: guestWebPreferences(partition),
  });
  guest = currentGuest;
  view = "customer";
  // A normal macOS title bar owns window controls. Only locked kiosk mode
  // needs the local, PIN-gated staff button above the untrusted guest page.
  if (!display) createControls(currentGuest);
  currentGuest.setMenu(null);
  currentGuest.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  currentGuest.webContents.on("will-navigate", (event, target) => {
    if (!(retiringGuests.has(currentGuest) && target === "about:blank") && !guestMayNavigate(target, url)) event.preventDefault();
  });
  currentGuest.webContents.on("will-frame-navigate", (details) => {
    if (details.isMainFrame) return; // handled by will-navigate above
    if (!guestFrameMayNavigate(details.url, false, url)) details.preventDefault();
  });
  let guestNavigationReady = false;
  currentGuest.webContents.on("did-finish-load", () => {
    if (guest === currentGuest && currentGuest.webContents.getURL() === url) guestNavigationReady = true;
  });
  currentGuest.webContents.on("did-start-navigation", (details) => {
    if (guest !== currentGuest || !details.isMainFrame || details.isSameDocument || details.url !== url) return;
    if (guestNavigationReady) {
      diagnostics.record("kiosk.page", "KIOSK_PAGE_UNAVAILABLE");
      openShell("recovery", "PAGE_UNAVAILABLE");
      void closeGuest();
    }
  });
  currentGuest.webContents.on("before-input-event", (event, input) => {
    if (guest !== currentGuest) return;
    const key = input.key.toLowerCase();
    if (isMaintenanceShortcut(input)) { event.preventDefault(); openStaffEntry(); return; }
    if (windowedMode && process.platform === "darwin" && input.meta && key === "m") {
      event.preventDefault();
      void leaveStaffFullscreen(currentGuest).then((left) => {
        if (left && guest === currentGuest && view === "customer") currentGuest.minimize();
      });
      return;
    }
    if (key === "f12" || key === "f5" || input.alt && key === "f4"
      || input.meta && ["h", "q", "r", "w"].includes(key)
      || input.meta && key === "m" && !windowedMode
      || input.control && ["r", "w", "t", "n", "l"].includes(key)) event.preventDefault();
  });
  currentGuest.on("resize", () => {
    if (windowedMode && guest === currentGuest) {
      const { width, height } = currentGuest.getNormalBounds();
      windowedSize = { width, height };
    }
  });
  const retireMinimizedWindow = (restoredBeforeRetirement = false) => {
    if (!windowedMode || guest !== currentGuest || currentGuest.isDestroyed() ||
      (!restoredBeforeRetirement && !currentGuest.isMinimized())) return;
    // Window mode was unlocked by staff. Discard the old cart immediately;
    // Dock activation must validate the device before a fresh guest appears.
    currentGuest.hide();
    minimizedForStaff = true;
    clearMaintenance();
    verifiedBranch = null;
    view = "resuming";
    void closeGuest();
    // AppKit may restore a window before it delivers the minimize callback.
    // A restore event is still enough evidence to retire the old renderer.
    if (restoredBeforeRetirement) void restoreCustomer();
  };
  currentGuest.on("minimize", () => retireMinimizedWindow());
  currentGuest.on("restore", () => retireMinimizedWindow(true));
  // AppKit can report a minimized window before delivering its event.
  const minimizeWatch = display ? setInterval(retireMinimizedWindow, 250) : null;
  currentGuest.webContents.on("render-process-gone", () => {
    if (guest !== currentGuest) return;
    diagnostics.record("kiosk.renderer", "KIOSK_RENDERER_CRASHED");
    openShell("recovery", "CRASH"); void closeGuest();
  });
  currentGuest.webContents.on("did-fail-load", (_event, code, _description, validatedUrl, isMainFrame) => {
    if (guest !== currentGuest) return;
    if (isMainFrame && validatedUrl === url && code !== -3) {
      diagnostics.record("kiosk.page", "KIOSK_PAGE_NETWORK", { nativeCode: code });
      openShell("recovery", "NETWORK"); void closeGuest();
    }
  });
  currentGuest.on("closed", () => {
    if (minimizeWatch) clearInterval(minimizeWatch);
    if (guest === currentGuest) guest = null;
  });
  currentGuest.on("close", (event) => { if (!quitting) event.preventDefault(); });
  let pageResponseCode = null;
  currentGuest.webContents.on("did-navigate", (_event, target, status) => {
    if (target === url) pageResponseCode = status;
  });
  void currentGuest.loadURL(url).then(async () => {
    if (guest !== currentGuest || currentGuest.isDestroyed()) return;
    if (pageResponseCode === null || pageResponseCode < 200 || pageResponseCode >= 300) {
      console.error("kiosk customer page rejected", { status: pageResponseCode ?? "unknown" });
      diagnostics.record("kiosk.page", "KIOSK_PAGE_UNAVAILABLE", { httpStatus: pageResponseCode });
      openShell("recovery", "PAGE_UNAVAILABLE"); void closeGuest(); return;
    }
    if (!await hasVisibleText(currentGuest.webContents)) {
      if (guest !== currentGuest) return;
      console.error("kiosk customer page has no visible content", { status: pageResponseCode });
      diagnostics.record("kiosk.page", "KIOSK_PAGE_BLANK", { httpStatus: pageResponseCode });
      openShell("recovery", "PAGE_UNAVAILABLE"); void closeGuest(); return;
    }
    if (view === "customer") diagnostics.recovered();
    showGuest(currentGuest);
  }).catch((error) => {
    if (guest !== currentGuest) return;
    diagnostics.record("kiosk.page", "KIOSK_PAGE_NETWORK", { nativeCode: error?.errno });
    openShell("recovery", "NETWORK"); void closeGuest();
  });
  return true;
}

async function checkDevice(isCurrent = () => true) {
  if (!config) return false;
  const currentConfig = config;
  const parsed = parseKioskUrl(currentConfig.url, allowedOrigins);
  if (!parsed) throw new Error("BINDING");
  const status = await api.status(parsed.origin, currentConfig.deviceToken, parsed.workflow);
  if (config !== currentConfig || !isCurrent()) throw new Error("STALE");
  diagnostics.credentialAccepted();
  if (!status.pinConfigured) throw new Error("NO_PIN");
  if (pinVersion && pinVersion !== status.pinVersion) { clearMaintenance(); closeGuest(); throw new Error("PIN_CHANGED"); }
  const binding = await api.bind(parsed.origin, currentConfig.deviceToken, parsed.publicToken, status.pinVersion, parsed.workflow);
  if (config !== currentConfig || !isCurrent()) throw new Error("STALE");
  pinVersion = status.pinVersion;
  verifiedBranch = { storeName: binding.storeName, locationName: binding.locationName };
  return true;
}

async function restoreCustomer() {
  if (resumeInFlight || !minimizedForStaff) return;
  resumeInFlight = true;
  minimizedForStaff = false;
  try {
    if (shell && !shell.isDestroyed()) { shell.restore(); shell.show(); }
    openShell("resuming");
    const result = await recover(); // Never reveal a previous customer renderer before server validation.
    if (!result.ok && process.platform !== "darwin" && shell && !shell.isDestroyed()) shell.setFullScreen(true);
  } finally { resumeInFlight = false; }
}

async function minimizeForStaff() {
  if (!await closeGuest()) {
    openShell("minimizeUnavailable");
    return { ok: false, code: "MINIMIZE_UNAVAILABLE" };
  }
  clearMaintenance();
  verifiedBranch = null;
  view = "resuming";
  shell?.webContents.send("kiosk:state-changed");
  if (!shell || shell.isDestroyed()) {
    openShell("minimizeUnavailable");
    return { ok: false, code: "MINIMIZE_UNAVAILABLE" };
  }
  if (process.platform !== "darwin") shell.setFullScreen(false);
  if (process.platform === "darwin" && shell.isFullScreen()) {
    await Promise.race([
      new Promise((resolve) => shell.once("leave-full-screen", resolve)),
      new Promise((resolve) => setTimeout(resolve, 5000)),
    ]);
  }
  if (shell.isDestroyed() || shell.isFullScreen()) {
    openShell("minimizeUnavailable");
    return { ok: false, code: "MINIMIZE_UNAVAILABLE" };
  }
  minimizedForStaff = true;
  shell.minimize();
  if (!shell.isMinimized()) {
    await Promise.race([
      new Promise((resolve) => shell.once("minimize", resolve)),
      new Promise((resolve) => setTimeout(resolve, 1500)),
    ]);
  }
  if (!shell.isMinimized()) {
    minimizedForStaff = false;
    openShell("minimizeUnavailable");
    return { ok: false, code: "MINIMIZE_UNAVAILABLE" };
  }
  if (process.platform === "darwin") {
    const minimizedShell = shell;
    setTimeout(() => { if (!minimizedShell.isDestroyed()) minimizedShell.destroy(); }, 100);
  }
  return { ok: true };
}

async function recover() {
  if (!config) {
    diagnostics.record("kiosk.startup", "KIOSK_STORAGE");
    openShell("recovery", "STORAGE"); return { ok: false, code: "STORAGE" };
  }
  if (posReviewRequired) {
    openShell("recovery", "REVIEW_REQUIRED");
    return { ok: false, code: "REVIEW_REQUIRED" };
  }
  const currentConfig = config;
  const request = ++recoveryRequest;
  const current = () => recoveryRequest === request && config === currentConfig;
  try {
    await checkDevice(current);
    const parsed = parseKioskUrl(currentConfig.url, allowedOrigins);
    await api.publicMenu(parsed.origin, parsed.publicToken, parsed.workflow);
    if (!current()) return { ok: false, code: "STALE" };
    const opened = await customerWindow(currentConfig.url, current);
    return { ok: opened === true && current(), code: opened === true && current() ? undefined : "STALE" };
  }
  catch (error) {
    if (!current()) return { ok: false, code: "STALE" };
    diagnostics.recordFailure("kiosk.connection", error);
    if (!await closeGuest()) {
      openShell("minimizeUnavailable");
      return { ok: false, code: "WINDOW_TRANSITION" };
    }
    const code = error?.code || error?.message || "SERVER";
    openShell("recovery", ["REVIEW_REQUIRED", "REVOKED", "BINDING", "URL_UNAVAILABLE", "WRONG_BRANCH",
      "PIN_CHANGED", "NO_PIN", "NETWORK", "TIMEOUT", "REDIS_UNAVAILABLE", "RATE_LIMITED",
      "INVALID_RESPONSE", "REDIRECT"].includes(code)
      ? code : "SERVER");
    return { ok: false, code };
  }
}

/** A server answer that stops staff, recorded and returned to the screen under the same code. */
function refuse(action, code) {
  diagnostics.recordFailure(action, { code });
  return { ok: false, code };
}

function registerIpc() {
  ipcMain.handle("kiosk:open-settings", (event) => {
    if (!controlsSender(event) || view !== "customer") return { ok: false };
    openStaffEntry(); return { ok: true };
  });
  ipcMain.handle("kiosk:get-state", (event) => localSender(event) ? staffState() : null);
  ipcMain.handle("kiosk:maintenance", (event) => {
    if (!localSender(event) || !config) return { ok: false };
    openShell("pin"); return { ok: true };
  });
  ipcMain.handle("kiosk:confirm-leave", async (event) => {
    if (!localSender(event) || view !== "leave" || !config) return { ok: false };
    if (!await closeGuest()) {
      openShell("minimizeUnavailable");
      return { ok: false, code: "MINIMIZE_UNAVAILABLE" };
    }
    openShell("pin"); return { ok: true };
  });
  ipcMain.handle("kiosk:open-device-settings", (event) => {
    if (!localSender(event) || view !== "staff" || Date.now() >= unlockUntil) return { ok: false, code: "LOCKED" };
    openShell("setup"); return { ok: true };
  });
  ipcMain.handle("kiosk:return-customer", (event) => {
    if (!localSender(event) || view !== "staff") return { ok: false };
    clearMaintenance(); void recover(); return { ok: true };
  });
  ipcMain.handle("kiosk:toggle-window-mode", async (event) => {
    if (!localSender(event) || process.platform !== "darwin" || view !== "staff"
      || Date.now() >= unlockUntil) return { ok: false, code: "LOCKED" };
    const revision = staffRevision;
    const current = () => staffRevision === revision && view === "staff"
      && Date.now() < unlockUntil && localSender(event);
    const nextMode = windowedMode ? LOCKED_MODE : STAFF_WINDOW_MODE;
    const writtenConfig = config;
    try { await store.write({ ...writtenConfig, displayMode: nextMode }); }
    catch { return refuse("kiosk.maintenance", "STORAGE"); }
    // The record on disk is now the truth for the next start; memory must match
    // it even when this staff screen went stale during the write.
    if (config === writtenConfig) {
      config = { ...writtenConfig, displayMode: nextMode };
      windowedMode = nextMode === STAFF_WINDOW_MODE;
    }
    if (!current()) return { ok: false, code: "STALE" };
    clearMaintenance();
    const result = await recover();
    return { ok: result.ok, code: result.code || null };
  });
  ipcMain.handle("kiosk:diagnostics-summary", async (event) => {
    const unlocked = () => localSender(event) && view === "staff" && Date.now() < unlockUntil;
    if (!unlocked()) return null;
    const summary = await diagnostics.summary();
    return unlocked() ? summary : null;
  });
  ipcMain.handle("kiosk:export-diagnostics", async (event) => {
    if (!localSender(event) || view !== "staff" || Date.now() >= unlockUntil) return { ok: false, code: "LOCKED" };
    if (exportInFlight) return { ok: false, code: "BUSY" };
    exportInFlight = true;
    const revision = staffRevision;
    try {
      const { canceled, filePath } = await dialog.showSaveDialog(shell, {
        defaultPath: `bms-kiosk-diagnostics-${new Date().toISOString().slice(0, 10)}.json`,
        filters: [{ name: "JSON", extensions: ["json"] }],
      });
      if (canceled || !filePath) return { ok: false, code: "CANCELLED" };
      // The maintenance time may have run out while the dialog was open.
      if (staffRevision !== revision || view !== "staff" || Date.now() >= unlockUntil) return { ok: false, code: "LOCKED" };
      await diagnostics.exportTo(filePath);
      return { ok: true };
    } catch { return { ok: false, code: "EXPORT_FAILED" }; }
    finally { exportInFlight = false; }
  });
  ipcMain.handle("kiosk:request-minimize", (event) => {
    if (!localSender(event) || windowedMode || view !== "staff" || Date.now() >= unlockUntil) return { ok: false, code: "LOCKED" };
    openShell("minimizeConfirm"); return { ok: true };
  });
  ipcMain.handle("kiosk:cancel-minimize", (event) => {
    if (!localSender(event) || view !== "minimizeConfirm" || Date.now() >= unlockUntil) return { ok: false, code: "LOCKED" };
    openShell("staff"); return { ok: true };
  });
  ipcMain.handle("kiosk:minimize", async (event) => {
    if (!localSender(event) || view !== "minimizeConfirm" || Date.now() >= unlockUntil) return { ok: false, code: "LOCKED" };
    return minimizeForStaff();
  });
  ipcMain.handle("kiosk:cancel", (event) => {
    if (!localSender(event)) return { ok: false };
    if (view === "leave" && guest && !guest.isDestroyed()) {
      view = "customer";
      showGuest(guest);
      return { ok: true };
    }
    clearMaintenance();
    if (config) { closeGuest(); void recover(); }
    else openShell("setup");
    return { ok: true };
  });
  ipcMain.handle("kiosk:retry", async (event) => {
    if (!localSender(event)) return { ok: false, code: "LOCKED" };
    if (posReviewRequired) {
      // e.g. "Try again" on the minimize-unavailable screen: show the POS review
      // form instead of a button that silently does nothing.
      if (view !== "recovery" && config) openShell("recovery", "REVIEW_REQUIRED");
      return { ok: false, code: "REVIEW_REQUIRED" };
    }
    if (Date.now() - lastRetryAt < 5000) return { ok: false, code: "RATE_LIMITED" };
    lastRetryAt = Date.now();
    return recover();
  });
  ipcMain.handle("kiosk:review-resume", async (event, acknowledged, pin) => {
    if (!localSender(event) || view !== "recovery" || !posReviewRequired ||
      acknowledged !== true || !/^[0-9]{6,8}$/.test(pin ?? "") || !config) {
      return { ok: false, code: "REVIEW_REQUIRED" };
    }
    const currentConfig = config;
    const parsed = parseKioskUrl(currentConfig.url, allowedOrigins);
    if (!parsed) return { ok: false, code: "BINDING" };
    if (reviewInFlight) return { ok: false, code: "BUSY" };
    reviewInFlight = true;
    let action = "kiosk.maintenance";
    try {
      const verified = await api.verifyPin(parsed.origin, currentConfig.deviceToken, pin, parsed.workflow);
      if (config !== currentConfig || view !== "recovery") return { ok: false, code: "STALE" };
      diagnostics.recovered(action);
      action = "kiosk.connection";
      if (pinVersion && pinVersion !== verified.pinVersion) return refuse(action, "PIN_CHANGED");
      await checkDevice(() => config === currentConfig && view === "recovery");
      if (config !== currentConfig || view !== "recovery") return { ok: false, code: "STALE" };
      posReviewRequired = false;
      const result = await recover();
      return result.ok ? result : { ok: false, code: result.code || "SERVER" };
    } catch (error) {
      if (config === currentConfig && view === "recovery") diagnostics.recordFailure(action, error);
      return { ok: false, code: error?.code || error?.message || "SERVER" };
    } finally { reviewInFlight = false; }
  });
  ipcMain.handle("kiosk:verify-pin", async (event, pin) => {
    if (!localSender(event) || view !== "pin" || !config || typeof pin !== "string" || pin.length > 8) return { ok: false, code: "INVALID_PIN" };
    const parsed = parseKioskUrl(config.url, allowedOrigins);
    if (!parsed) return { ok: false, code: "BINDING" };
    const revision = staffRevision;
    const current = () => staffRevision === revision && view === "pin" && localSender(event);
    let action = "kiosk.maintenance";
    try {
      const result = await api.verifyPin(parsed.origin, config.deviceToken, pin, parsed.workflow);
      if (!current()) return { ok: false, code: "STALE" };
      if (result.status !== "OK") return { ok: false, code: result.status };
      pinVersion = result.pinVersion;
      diagnostics.recovered(action);
      action = "kiosk.connection";
      await checkDevice(current);
      if (!current()) return { ok: false, code: "STALE" };
      unlockUntil = Date.now() + MAINTENANCE_MS;
      scheduleMaintenanceLock();
      openShell("staff");
      return { ok: true };
    } catch (error) {
      if (!current()) return { ok: false, code: "STALE" };
      diagnostics.recordFailure(action, error);
      return { ok: false, code: error?.code || "SERVER" };
    }
  });
  ipcMain.handle("kiosk:validate", async (event, input) => {
    if (!localSender(event) || view !== "setup" || config && Date.now() >= unlockUntil) return { ok: false, code: "LOCKED" };
    pendingProvision = null;
    const revision = staffRevision;
    const request = ++provisionRequest;
    const current = () => staffRevision === revision && provisionRequest === request
      && view === "setup" && localSender(event);
    const parsed = parseKioskUrl(input?.url, allowedOrigins);
    const token = input?.deviceToken || config?.deviceToken;
    if (!parsed) return { ok: false, code: "INVALID_URL" };
    if (!validDeviceCredential(token)) return { ok: false, code: "INVALID_CREDENTIAL" };
    try {
      const status = await api.status(parsed.origin, token, parsed.workflow);
      if (!current()) return { ok: false, code: "STALE" };
      if (!status.pinConfigured) return refuse("kiosk.connection", "NO_PIN");
      if (config && pinVersion && status.pinVersion !== pinVersion) {
        clearMaintenance(); openShell("pin"); return refuse("kiosk.connection", "PIN_CHANGED");
      }
      const binding = await api.bind(parsed.origin, token, parsed.publicToken, status.pinVersion, parsed.workflow);
      const publicMenu = await api.publicMenu(parsed.origin, parsed.publicToken, parsed.workflow);
      if (!current()) return { ok: false, code: "STALE" };
      if (publicMenu.storeName !== binding.storeName || publicMenu.locationName !== binding.locationName) {
        return refuse("kiosk.connection", "BINDING");
      }
      diagnostics.recovered("kiosk.connection");
      pendingProvision = { url: parsed.url, deviceToken: token, pinVersion: status.pinVersion,
        displayMode: process.platform === "darwin" && input?.displayMode === STAFF_WINDOW_MODE
          ? STAFF_WINDOW_MODE : LOCKED_MODE,
        storeName: publicMenu.storeName, locationName: publicMenu.locationName, verifiedAt: Date.now() };
      return { ok: true, storeName: publicMenu.storeName, locationName: publicMenu.locationName };
    } catch (error) {
      if (!current()) return { ok: false, code: "STALE" };
      diagnostics.recordFailure("kiosk.connection", error);
      return { ok: false, code: error?.code || "SERVER" };
    }
  });
  ipcMain.handle("kiosk:activate", async (event) => {
    if (!localSender(event) || view !== "setup" || !pendingProvision ||
        Date.now() - pendingProvision.verifiedAt > MAINTENANCE_MS ||
        config && Date.now() >= unlockUntil) return { ok: false, code: "LOCKED" };
    const proposal = pendingProvision;
    pendingProvision = null;
    const revision = staffRevision;
    const request = ++provisionRequest;
    const current = () => staffRevision === revision && provisionRequest === request
      && view === "setup" && localSender(event);
    const parsed = parseKioskUrl(proposal.url, allowedOrigins);
    if (!parsed) return { ok: false, code: "INVALID_URL" };
    try {
      const status = await api.status(parsed.origin, proposal.deviceToken, parsed.workflow);
      if (!current()) return { ok: false, code: "STALE" };
      if (!status.pinConfigured || status.pinVersion !== proposal.pinVersion) return refuse("kiosk.connection", "PIN_CHANGED");
      const binding = await api.bind(parsed.origin, proposal.deviceToken, parsed.publicToken, status.pinVersion, parsed.workflow);
      const publicMenu = await api.publicMenu(parsed.origin, parsed.publicToken, parsed.workflow);
      if (!current()) return { ok: false, code: "STALE" };
      if (publicMenu.storeName !== binding.storeName || publicMenu.locationName !== binding.locationName ||
          publicMenu.storeName !== proposal.storeName || publicMenu.locationName !== proposal.locationName) {
        return refuse("kiosk.connection", "BINDING");
      }
      if (!config || config.url !== proposal.url || config.deviceToken !== proposal.deviceToken) {
        // Events recorded for the previous branch must never leave with the new credential.
        await diagnostics.startPairing();
        if (!current()) return { ok: false, code: "STALE" };
      }
      await store.write({ url: proposal.url, deviceToken: proposal.deviceToken,
        displayMode: proposal.displayMode });
      // Once written, the new binding is what the next start reads. Apply it in
      // memory even if this setup screen went stale during the write, and send
      // staff to the POS review gate for the newly bound branch.
      config = { url: proposal.url, deviceToken: proposal.deviceToken,
        displayMode: proposal.displayMode };
      windowedMode = process.platform === "darwin" && proposal.displayMode === STAFF_WINDOW_MODE;
      pinVersion = status.pinVersion;
      verifiedBranch = { storeName: binding.storeName, locationName: binding.locationName };
      posReviewRequired = true;
      if (!current()) await closeGuest();
      openShell("recovery", "REVIEW_REQUIRED");
      return { ok: true };
    } catch (error) {
      if (!current()) return { ok: false, code: "STALE" };
      if (error?.name !== "KioskDeviceApiError") return refuse("kiosk.maintenance", "STORAGE");
      diagnostics.recordFailure("kiosk.connection", error);
      return { ok: false, code: error.code };
    } finally { sendDiagnosticsWith(config); }
  });
}

const hasInstanceLock = app.requestSingleInstanceLock();
if (!hasInstanceLock) app.quit();
else {
  // Observes only: Electron still handles the uncaught error exactly as before.
  process.once("uncaughtExceptionMonitor", () => writeCrashMarker(crashMarkerFile));
  app.on("second-instance", () => { if (minimizedForStaff) void restoreCustomer(); else (guest && !guest.isDestroyed() ? guest : shell)?.focus(); });
  app.on("activate", () => {
    if (minimizedForStaff) void restoreCustomer();
    else if (shell && !shell.isDestroyed() && shell.isMinimized()) shell.restore();
  });
  app.on("window-all-closed", () => { /* Staff recovers from OS account; kiosk never exits via window close. */ });
  app.whenReady().then(async () => {
    app.setAppUserModelId("com.bms.kiosk-desktop");
    void diagnostics.reportCrash(crashMarkerFile);
    await mkdir(kioskUserData, { recursive: true });
    app.setPath("userData", kioskUserData);
    configureKioskAutostart(app, app.isPackaged, process.platform);
    secureSession("bms-kiosk-staff");
    registerIpc();
    installMacStaffMenu();
    const secureStorageReady = () => kioskSecureStorageReady(process.platform,
      safeStorage.isEncryptionAvailable(), safeStorage.getSelectedStorageBackend?.());
    if (!fixtureMode && !secureStorageReady()) {
      diagnostics.record("kiosk.startup", "KIOSK_STORAGE");
      openShell("recovery", "STORAGE"); return;
    }
    const encrypt = (plain) => {
      if (fixtureMode) return Buffer.from(plain).toString("base64");
      if (!secureStorageReady()) throw new Error("Secure storage unavailable");
      return safeStorage.encryptString(plain).toString("base64");
    };
    const decrypt = (cipher) => {
      if (fixtureMode) return Buffer.from(cipher, "base64").toString();
      if (!secureStorageReady()) throw new Error("Secure storage unavailable");
      return safeStorage.decryptString(Buffer.from(cipher, "base64"));
    };
    store = createKioskConfigStore(join(app.getPath("userData"), "kiosk-device.enc.json"),
      encrypt, decrypt, allowedOrigins);
    try { config = await store.read();
      windowedMode = process.platform === "darwin" && displayModeForDevice(config, process.platform) === STAFF_WINDOW_MODE; }
    catch (error) {
      diagnostics.record("kiosk.startup", "KIOSK_STORAGE");
      openShell("recovery", error instanceof KioskConfigRestoreError ? "STORAGE" : "SERVER"); return;
    }
    sendDiagnosticsWith(config);
    if (config) {
      posReviewRequired = true;
      openShell("recovery", "REVIEW_REQUIRED");
    } else openShell("setup");
    healthTimer = setInterval(async () => {
      if (!config || !guest || guest.isDestroyed()) return;
      try { await checkDevice(); diagnostics.recovered("kiosk.connection"); }
      catch (error) {
        diagnostics.recordFailure("kiosk.connection", error);
        const code = error?.code || error?.message;
        if (["REVOKED", "BINDING", "URL_UNAVAILABLE", "WRONG_BRANCH", "PIN_CHANGED", "NO_PIN"].includes(code)) {
          openShell("recovery", code); await closeGuest();
        }
        // Transient network/5xx/Redis failures belong to the Web page. Never
        // destroy a customer's in-progress cart just because a heartbeat failed.
      }
    }, 15_000);
  }).catch((error) => {
    console.error("kiosk startup failed", { name: error?.name, code: error?.code });
    diagnostics.record("kiosk.startup", "KIOSK_STARTUP_FAILED");
    if (app.isReady()) openShell("recovery", "SERVER");
  });
  app.on("before-quit", () => { quitting = true; if (healthTimer) clearInterval(healthTimer); diagnostics.stop(); clearMaintenance(); });
}
