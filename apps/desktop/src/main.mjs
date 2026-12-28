import desktopLocale from '../renderer/locale.cjs';
const { getAppLanguage, applyAppLanguage, posText } = desktopLocale;
import { createLanguageStore } from './language-store.mjs';
import electronMain from "electron/main";
import { createReceiptPrinter, DEFAULT_PRINTER_CONFIG, isReceiptPrinterCaller, normalizePrinterConfig } from "./receipt-printer.mjs";
import { printerReadiness } from "./printer-health.mjs";
import { createPrintDiagnostics, printBlockCode } from "./print-diagnostics.mjs";
import { createKitchenPrinter, DEFAULT_KITCHEN_PRINTER_CONFIG, normalizeKitchenPrinterConfig } from "./kitchen-printer.mjs";
import { createHash, randomUUID } from "node:crypto";
import { lstat, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  customerDisplayPreviewBounds,
  queueDisplayPreviewBounds,
  DEFAULT_CUSTOMER_DISPLAY_CONFIG,
  DEFAULT_QUEUE_DISPLAY_CONFIG,
  MAX_QUEUE_DISPLAYS,
  normalizeCustomerDisplayConfig,
  normalizeQueueDisplayConfig,
  queueClaimsCustomerDisplay,
  selectCustomerDisplay,
  selectQueueDisplays,
} from "./display-policy.mjs";
import { parsePairingCodeInput, parsePairingHandoff, parsePairingInput } from "./pairing.mjs";
import { createCertificatePinning, issuerPinForConfirmation, pinFingerprint, probePinnedHost } from "./cert-pin.mjs";
import { createPairingWriter } from "./pairing-store.mjs";
import {
  adminUrlForServer,
  cloudAdminUrl,
  fetchPairingSession,
  canRecoverByStartingManagedLocalRuntime,
  redeemPairingCode,
} from "./pairing-server.mjs";
import {
  ensureManagedLocalRuntime,
  checkManagedLocalAdminReady,
  detectManagedLocalInstallation,
  isManagedLocalServerUrl,
  managedLocalPosDevicesUrl,
  MANAGED_LOCAL_SERVER_URL,
} from "./local-runtime.mjs";
import {
  cachedPosEntryPath,
  MOBILE_POS_PATH,
  POS_NAVIGATION_TIMEOUT_MS,
  resolvePosEntryPath,
} from "./renderer-route.mjs";
import { createLaunchAtLogin } from "./launch-at-login.mjs";
import { createConnectionJournal } from "./connection-diagnostics.mjs";
import { platformClientLabel, platformSecurityNote, secureStorageStatus } from "./secure-storage.mjs";
import {
  desktopMenuTemplate,
  localizeNativeMenu,
  installFixedZoomPolicy,
  installGlobalZoomPolicy,
} from "./zoom-policy.mjs";

const { app, BrowserWindow, dialog, ipcMain, Menu, net, Notification, safeStorage, screen, session, shell } = electronMain;

// Keep the original per-user directory when the OS-visible productName changes.
// It contains the encrypted pairing token, printer settings and launch preference.
// appId, bundle ID and URL scheme likewise remain stable for existing installs.
if (app.isPackaged) {
  app.setPath("userData", path.join(app.getPath("appData"), "BMS POS"));
}

installGlobalZoomPolicy(app);
// Queue-board audio is an operator-controlled POS function. The web preference remains the mute
// authority; this only lets an enabled managed display arm Web Audio without an extra customer tap.
app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required");
const launchAtLogin = createLaunchAtLogin({
  app,
  preferencePath: () => path.join(app.getPath("userData"), "launch-at-login.json"),
});

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SETUP_FILE = path.join(__dirname, "../renderer/setup.html");
const STARTUP_FILE = path.join(__dirname, "../renderer/startup.html");
const LOADING_FILE = path.join(__dirname, "../renderer/loading.html");
const PRELOAD_FILE = path.join(__dirname, "preload.cjs");
const connectionJournal = createConnectionJournal({
  filePath: path.join(app.getPath("userData"), "connection-diagnostics.json"),
  platform: process.platform,
  appVersion: app.getVersion(),
});
let verifiedConnection = null;
let connectionNeedsRecoveryTarget = null;
let diagnosticFlushTimer = null;
let mainPosNavigationStartedAt = 0;
let posReadiness = null;
let lastReadyPosPath = null;
const POS_UI_READY_TIMEOUT_MS = 45_000;

function pairingTargetKey(pairing) {
  return pairing ? createHash("sha256").update(`${pairing.serverUrl}\n${pairing.token}`).digest("hex") : null;
}

function recordConnectionDiagnostic(fields, pairing = activePairing) {
  const eventId = randomUUID();
  const targetKey = pairingTargetKey(pairing);
  void connectionJournal.append({ ...fields, eventId, targetKey }).catch(() => {
    // Logging must never change pairing, a sale, or recovery navigation.
  });
  if (fields.status !== "success" && ["POS_NETWORK", "POS_TIMEOUT", "POS_SERVER",
    "POS_PROTOCOL", "POS_VERSION", "POS_UI_NOT_READY", "POS_RENDERER", "POS_RENDERER_CRASHED", "POS_RENDERER_OOM",
    "POS_RENDERER_KILLED", "POS_RENDERER_LAUNCH_FAILED", "POS_RENDERER_INTEGRITY_FAILURE",
    "POS_RENDERER_ABNORMAL_EXIT"].includes(fields.code)) connectionNeedsRecoveryTarget = targetKey;
  if (verifiedConnection?.targetKey === targetKey && targetKey) scheduleDiagnosticFlush();
  return { eventId, code: fields.code };
}

const reportPrintResult = createPrintDiagnostics({ record: (fields) => recordConnectionDiagnostic(fields) });

function scheduleDiagnosticFlush() {
  if (diagnosticFlushTimer || !verifiedConnection || !activePairing) return;
  diagnosticFlushTimer = setTimeout(() => {
    diagnosticFlushTimer = null;
    void flushConnectionDiagnostics();
  }, 30_000);
}

async function flushConnectionDiagnostics() {
  const pairing = activePairing;
  const verified = verifiedConnection;
  if (!pairing || !verified || pairingTargetKey(pairing) !== verified.targetKey) return;
  const send = async events => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5_000);
    try {
      const response = await net.fetch(new URL("/api/pos/diagnostics/events", pairing.serverUrl), {
        method: "POST", cache: "no-store", signal: controller.signal,
        headers: { "content-type": "application/json", "x-pos-device-token": pairing.token },
        body: JSON.stringify({ events }),
      });
      if (!response.ok) throw Object.assign(new Error('diagnostic upload rejected'), {
        diagnosticReason: response.status === 401 ? 'token_rejected'
          : response.status === 403 ? 'permission_denied'
          : response.status === 429 ? 'rate_limited'
          : response.status >= 500 ? 'server_error' : 'payload_rejected',
      });
      return await response.json();
    } finally { clearTimeout(timer); }
  };
  try {
    for (let index = 0; index < 10; index += 1) {
      if (pairing !== activePairing || verified !== verifiedConnection) break;
      const result = await connectionJournal.flush(verified.targetKey, send);
      if (!result.pending) break;
      if (result.reason) { scheduleDiagnosticFlush(); break; }
    }
  } catch { scheduleDiagnosticFlush(); }
}

function connectionFailureCode(error) {
  const status = Number(error?.status);
  if (status === 401) return "POS_AUTHENTICATION";
  if (status === 403) return "POS_PERMISSION";
  if (status === 408 || status === 504 || error?.code === "POS_TIMEOUT") return "POS_TIMEOUT";
  if (status === 429) return "POS_RATE_LIMIT";
  if (status === 404 || status === 426) return "POS_VERSION";
  if (status >= 500) return "POS_SERVER";
  if (status > 0) return "POS_PROTOCOL";
  return "POS_NETWORK";
}

let mainWindow = null;
let activePairing = null;
let pairingRestoreError = null;
let pairingWriter = null;
let pairingInProgress = false;
let pairingRevision = 0;
let pairingRestoreRequest = 0;
let pairingRestoreTask = null;
let pendingUnpair = null;
// Shop-CA pins for a Local POS Server on the LAN (10.170 pairing). Only the paired host is
// pinned; every other host keeps Chromium's verification.
//
// Chromium's network service caches each verdict per session, and Electron offers no way to
// flush it (re-installing the verifier and closing connections do not). So the persistent
// sessions only ever see the committed pairing's pin, every pairing attempt runs in its own
// fresh in-memory session, and a re-pair that changes a host's pin in the same run relaunches.
const certificatePinning = createCertificatePinning();
const persistentPinHistory = new Map();
const ERR_CERT_AUTHORITY_INVALID = -202;

function installCertificatePinning() {
  for (const target of [session.defaultSession, session.fromPartition("persist:bms-pos")]) {
    target.setCertificateVerifyProc((request, callback) => certificatePinning.verifyProc(request, callback));
  }
}

/**
 * Pin exactly the committed pairing's host for the persistent sessions. Returns true when this
 * run already verified that host under a different pin (or none): cached verdicts could then
 * disagree with the new pin, and only a relaunch clears them.
 */
/**
 * The message for a pinned server that now presents a certificate the pin rejects, or null
 * (no pin, unreachable, or the certificate still matches) so the caller keeps its own message.
 */
async function certificateMismatchMessage() {
  const pairing = activePairing;
  if (!pairing?.caPin) return null;
  try {
    const target = new URL(pairing.serverUrl);
    const verdict = await probePinnedHost({ hostname: target.hostname, port: target.port || 443, pin: pairing.caPin });
    return verdict === "mismatch"
      ? posText("ใบรับรองของเซิร์ฟเวอร์ร้านไม่ตรงกับที่เครื่องนี้จับคู่ไว้ เครื่องจึงหยุดเชื่อมต่อเพื่อความปลอดภัย ให้ผู้จัดการตรวจเซิร์ฟเวอร์ของร้าน และจับคู่เครื่องนี้ใหม่เฉพาะเมื่อเซิร์ฟเวอร์เปลี่ยนใบรับรองจริง")
      : null;
  } catch {
    return null;
  }
}

function applyPairingPin(pairing) {
  certificatePinning.clear();
  if (!pairing) return false;
  const hostname = new URL(pairing.serverUrl).hostname;
  const pin = pairing.caPin ?? null;
  if (pin) certificatePinning.set(hostname, pin);
  const previous = persistentPinHistory.get(hostname);
  persistentPinHistory.set(hostname, pin);
  return previous !== undefined && previous !== pin;
}

/** A fresh in-memory session with its own pins: nothing it caches reaches the paired sessions. */
function createPairingAttempt(hostname, pin) {
  const pinning = createCertificatePinning();
  if (pin) pinning.set(hostname, pin);
  const attemptSession = session.fromPartition(`bms-pairing-${randomUUID()}`);
  attemptSession.setCertificateVerifyProc((request, callback) => pinning.verifyProc(request, callback));
  return { pinning, fetch: (...args) => attemptSession.fetch(...args) };
}
let customerDisplayWindow = null;
let customerDisplayWindowDisplayId = null;
let customerDisplayWindowKind = null;
let customerDisplayConfig = { ...DEFAULT_CUSTOMER_DISPLAY_CONFIG };
const queueDisplayWindows = new Map();
// `/pos/manual` and legacy `/pos/queue-board` windows opened by the cashier page (`window.open`).
const posPopupWindows = new Set();
let queuePreviewWindow = null;
let queueDisplayConfig = { ...DEFAULT_QUEUE_DISPLAY_CONFIG };
let printerConfig = { ...DEFAULT_PRINTER_CONFIG };
let printerProblem = "";
let pendingPrinterTest = null;
let printerOperationBusy = false;
let kitchenPrinterConfig = { ...DEFAULT_KITCHEN_PRINTER_CONFIG };
let kitchenPrintJournal = {};
let kitchenJournalWrite = Promise.resolve();
let displaySetupPromptOpen = false;
let managedDisplayOperationBusy = false;
let kitchenConfigBusy = false;
let displayReconcileTimer = null;
let refreshRequestSequence = 0;
let pendingRefreshRequest = null;
let startupNavigation = null;
let mainLoadRecovery = null;
let localRuntimeStartup = null;
let lastOperationalAttentionAt = 0;
const OPERATIONAL_ATTENTION_COOLDOWN_MS = 5_000;
const operationalNotifications = new Set();
const utilityHttpRetries = new Map();

function configPath() {
  return path.join(app.getPath("userData"), "pairing.json");
}

function customerDisplayConfigPath() {
  return path.join(app.getPath("userData"), "customer-display.json");
}

function queueDisplayConfigPath() {
  return path.join(app.getPath("userData"), "pickup-queue-display.json");
}

function printerConfigPath() {
  return path.join(app.getPath("userData"), "receipt-printer.json");
}

function kitchenPrinterConfigPath() {
  return path.join(app.getPath("userData"), "kitchen-printers.json");
}

function kitchenPrintJournalPath() {
  return path.join(app.getPath("userData"), "kitchen-print-journal.json");
}

async function installedPrinters() {
  let timer;
  try {
    return await Promise.race([
      mainWindow.webContents.getPrintersAsync(),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(posText("ตรวจสอบเครื่องพิมพ์ไม่สำเร็จ กรุณาตรวจระบบพิมพ์แล้วลองใหม่"))), 8000); }),
    ]);
  } finally { clearTimeout(timer); }
}

async function printerState() {
  const printers = await installedPrinters();
  return {
    ...printerConfig,
    ...printerReadiness(printerConfig, printers, printerProblem, pendingPrinterTest === printerConfig),
    busy: printerOperationBusy,
    printers: printers.map(({ name, displayName, isDefault }) => ({ name, displayName, isDefault })),
  };
}

async function savePrinterConfig(next) {
  const target = printerConfigPath();
  await writeFile(`${target}.tmp`, JSON.stringify(next), { encoding: "utf8", mode: 0o600 });
  await rename(`${target}.tmp`, target);
  printerConfig = next;
}

async function saveKitchenPrinterConfig(next) {
  const target = kitchenPrinterConfigPath();
  await writeFile(`${target}.tmp`, JSON.stringify(next), { encoding: "utf8", mode: 0o600 });
  await rename(`${target}.tmp`, target);
  kitchenPrinterConfig = next;
}

function saveKitchenJournalEntry(key, value) {
  // A timed-out job can still have a pending disk write. Later jobs must not race its temp file.
  const operation = kitchenJournalWrite.then(async () => {
    kitchenPrintJournal[key] = value;
    const entries = Object.entries(kitchenPrintJournal)
      .sort((left, right) => String(right[1]?.at ?? "").localeCompare(String(left[1]?.at ?? "")))
      .slice(0, 1_000);
    kitchenPrintJournal = Object.fromEntries(entries);
    const target = kitchenPrintJournalPath();
    await writeFile(`${target}.tmp`, JSON.stringify(kitchenPrintJournal), { encoding: "utf8", mode: 0o600 });
    await rename(`${target}.tmp`, target);
  });
  kitchenJournalWrite = operation.catch(() => {});
  return operation;
}

const printDesktopReceipt = createReceiptPrinter({
  getConfig: () => ({ ...printerConfig }),
  getPrinters: installedPrinters,
  createWindow: () => {
    const window = new BrowserWindow({
      show: false,
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    window.webContents.on("will-navigate", (event) => event.preventDefault());
    return window;
  },
});

const printDesktopKitchenTicket = createKitchenPrinter({
  getConfig: () => normalizeKitchenPrinterConfig(kitchenPrinterConfig),
  getJournal: () => kitchenPrintJournal,
  setJournal: saveKitchenJournalEntry,
  getPrinters: installedPrinters,
  createWindow: () => {
    const window = new BrowserWindow({
      show: false,
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    window.webContents.on("will-navigate", (event) => event.preventDefault());
    return window;
  },
});

function currentSecureStorageStatus() {
  const backend = process.platform === "linux"
    ? safeStorage.getSelectedStorageBackend()
    : null;
  return {
    backend,
    ...secureStorageStatus({
      platform: process.platform,
      encryptionAvailable: safeStorage.isEncryptionAvailable(),
      backend,
    }),
  };
}

function encryptedToken(token) {
  const storage = currentSecureStorageStatus();
  if (!storage.ok) throw new Error(storage.error);
  return safeStorage.encryptString(token).toString("base64");
}

function decryptedToken(value) {
  if (!currentSecureStorageStatus().ok) return null;
  try {
    return safeStorage.decryptString(Buffer.from(value, "base64"));
  } catch {
    return null;
  }
}

async function readPairing() {
  try {
    return { pairing: await pairingPersistence().read(decryptedToken), error: null };
  } catch (error) {
    console.error("Unable to read desktop pairing configuration");
    return { pairing: null, error };
  }
}

function pairingPersistence() {
  pairingWriter ??= createPairingWriter(configPath(), encryptedToken);
  return pairingWriter;
}

function writePairing(pairing, isCurrent) {
  return pairingPersistence().write(pairing, isCurrent);
}

async function removePairing() {
  if (pairingInProgress) return { ok: false, error: posText("กำลังเปลี่ยนข้อมูลจับคู่ กรุณารอสักครู่แล้วลองใหม่") };
  pairingInProgress = true;
  pairingRevision++;
  pairingRestoreRequest++;
  const previous = activePairing;
  const previousVerified = verifiedConnection;
  const previousError = pairingRestoreError;
  activePairing = null;
  verifiedConnection = null;
  if (diagnosticFlushTimer) clearTimeout(diagnosticFlushTimer);
  diagnosticFlushTimer = null;
  startupNavigation = null;
  if (pendingRefreshRequest) clearTimeout(pendingRefreshRequest.timer);
  pendingRefreshRequest = null;
  pairingRestoreError = null;
  installApplicationMenu();
  closeCustomerDisplayWindow();
  if (typeof closeQueueDisplayWindow === "function") closeQueueDisplayWindow();
  if (typeof closePosPopupWindows === "function") closePosPopupWindows();
  try {
    await pairingPersistence().remove();
    applyPairingPin(null);
    clearPosReadiness();
    lastReadyPosPath = null;
    return { ok: true };
  } catch {
    activePairing = previous;
    verifiedConnection = previousVerified;
    pairingRestoreError = previousError;
    installApplicationMenu();
    scheduleCustomerDisplayReconcile();
    return { ok: false, error: posText("ลบข้อมูลจับคู่ไม่สำเร็จ ข้อมูลเดิมยังอยู่ กรุณาตรวจสิทธิ์เข้าถึงไฟล์ของบัญชีระบบปฏิบัติการแล้วลองใหม่") };
  } finally { pairingInProgress = false; }
}

function pairingHandoffArgument() {
  const prefix = "--pairing-handoff=";
  const value = process.argv.find((argument) => argument.startsWith(prefix))?.slice(prefix.length);
  // consumePairingHandoff() deletes the file it is given, so only accept the names the Retail
  // Local installers write: pairing-handoff.json (Windows), bms-pairing-handoff.json (Linux) and
  // pairing-handoff-<hex>.json (macOS). Any other path is ignored and left untouched.
  if (!value || !path.isAbsolute(value)) return null;
  return /^(?:bms-)?pairing-handoff(?:-[0-9a-f]{1,64})?\.json$/i.test(path.basename(value)) ? value : null;
}

async function consumePairingHandoff(isCurrent = () => true) {
  const handoffPath = pairingHandoffArgument();
  if (!handoffPath) return null;
  try {
    const metadata = await lstat(handoffPath);
    if (!metadata.isFile() || metadata.isSymbolicLink() || metadata.size < 2 || metadata.size > 4096) {
      await rm(handoffPath, { force: true });
      return null;
    }
    if (process.platform !== "win32") {
      if ((metadata.mode & 0o077) !== 0 || (typeof process.getuid === "function" && metadata.uid !== process.getuid())) {
        await rm(handoffPath, { force: true });
        return null;
      }
    }
    const handoffBytes = await readFile(handoffPath, "utf8");
    if (!isCurrent()) return null;
    // The handoff contains a bearer credential. Consume it before any network operation so a
    // parse or verification failure cannot leave a reusable token on disk.
    await rm(handoffPath, { force: true });
    const parsed = parsePairingHandoff(JSON.parse(handoffBytes));
    if (!parsed) {
      return null;
    }
    const verified = await verifyPairing(parsed);
    if (!verified.ok || !isCurrent()) return null;
    await writePairing(parsed, isCurrent);
    return { serverUrl: parsed.serverUrl, token: parsed.token, posEntryPath: null };
  } catch (error) {
    if (error?.code !== "ENOENT") console.error("Unable to consume local pairing handoff");
    return null;
  }
}

async function readCustomerDisplayConfig() {
  try {
    return normalizeCustomerDisplayConfig(JSON.parse(
      await readFile(customerDisplayConfigPath(), "utf8"),
    ));
  } catch (error) {
    if (error?.code !== "ENOENT") console.error("Unable to read customer-display configuration");
    return { ...DEFAULT_CUSTOMER_DISPLAY_CONFIG };
  }
}

async function writeCustomerDisplayConfig(config) {
  const target = customerDisplayConfigPath();
  const temporary = `${target}.tmp`;
  await writeFile(temporary, JSON.stringify(config), { encoding: "utf8", mode: 0o600 });
  await rename(temporary, target);
}

async function readQueueDisplayConfig() {
  try {
    return normalizeQueueDisplayConfig(JSON.parse(
      await readFile(queueDisplayConfigPath(), "utf8"),
    ));
  } catch (error) {
    if (error?.code !== "ENOENT") console.error("Unable to read pickup queue display configuration");
    return { ...DEFAULT_QUEUE_DISPLAY_CONFIG };
  }
}

async function writeQueueDisplayConfig(config) {
  const target = queueDisplayConfigPath();
  await writeFile(`${target}.tmp`, JSON.stringify(config), { encoding: "utf8", mode: 0o600 });
  await rename(`${target}.tmp`, target);
}

async function writeManagedDisplayConfigs(nextCustomer, nextQueue, previousCustomer, previousQueue) {
  try {
    await writeCustomerDisplayConfig(nextCustomer);
    await writeQueueDisplayConfig(nextQueue);
  } catch (error) {
    // The two files are kept for backward compatibility with older Desktop builds. Restore both
    // snapshots if either atomic rename fails so one click cannot leave two roles claiming a screen.
    await Promise.allSettled([
      writeCustomerDisplayConfig(previousCustomer),
      writeQueueDisplayConfig(previousQueue),
    ]);
    throw error;
  }
}

function isSetupFrame(event) {
  if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents
    || event.senderFrame !== event.sender.mainFrame) return false;
  try {
    return fileURLToPath(event.senderFrame.url) === SETUP_FILE;
  } catch {
    return false;
  }
}

function isStartupFrame(event) {
  if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents
    || event.senderFrame !== event.sender.mainFrame) return false;
  try {
    return fileURLToPath(event.senderFrame.url) === STARTUP_FILE;
  } catch {
    return false;
  }
}

function isPairedPosFrame(event) {
  if (!activePairing) return false;
  try {
    const url = new URL(event.senderFrame.url);
    return url.origin === activePairing.serverUrl && isPosPath(url.pathname);
  } catch {
    return false;
  }
}

function isPairedCashierFrame(event) {
  if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents
    || event.senderFrame !== event.sender.mainFrame) return false;
  if (!isPairedPosFrame(event)) return false;
  try {
    const pathname = new URL(event.senderFrame.url).pathname;
    // Utility windows (customer display, cashier manual, pickup call screen) may read the paired
    // device token but must never drive cashier-only bridges such as printing or display setup.
    return pathname !== "/pos/display" && pathname !== "/pos/manual" && pathname !== "/pos/queue-board";
  } catch {
    return false;
  }
}

/** Read-only presentation context for a queue window owned by this Desktop process. */
function queueWindowPresentationForEvent(event) {
  if (!isPairedPosFrame(event) || event.senderFrame !== event.sender.mainFrame) return null;
  try {
    if (new URL(event.senderFrame.url).pathname !== "/pos/queue-board") return null;
  } catch { return null; }
  if (queuePreviewWindow && !queuePreviewWindow.isDestroyed()
    && event.sender === queuePreviewWindow.webContents) {
    return { displayId: null, audioEnabled: false, preview: true };
  }
  for (const [id, window] of queueDisplayWindows) {
    if (!window.isDestroyed() && event.sender === window.webContents) {
      return { displayId: id, audioEnabled: currentQueueDisplayState().audioDisplayId === id, preview: false };
    }
  }
  // A legacy cashier-opened call screen remains usable, but stays silent while managed boards
  // own the announcements. This also avoids leaking managed screen IDs into an arbitrary popup.
  return { displayId: null, audioEnabled: queueDisplayWindows.size === 0, preview: false };
}

function managedQueueWindowForEvent(event) {
  const presentation = queueWindowPresentationForEvent(event);
  if (!presentation?.displayId || presentation.preview) return null;
  const window = queueDisplayWindows.get(presentation.displayId);
  return window && !window.isDestroyed() && event.sender === window.webContents ? window : null;
}

function queueWindowFullscreenState(window) {
  return Boolean(window.isFullScreen() || (process.platform === "darwin" && window.isSimpleFullScreen()));
}

function broadcastQueueWindowFullscreen(window) {
  if (!window.isDestroyed()) window.webContents.send("bms-pos:queue-window-fullscreen-changed", queueWindowFullscreenState(window));
}

function waitForQueueWindowFullscreen(window, desired) {
  if (queueWindowFullscreenState(window) === desired) return Promise.resolve();
  return new Promise((resolve) => {
    const eventName = desired ? "enter-full-screen" : "leave-full-screen";
    const done = () => { clearTimeout(timer); window.removeListener(eventName, done); resolve(); };
    const timer = setTimeout(done, 7000);
    window.on(eventName, done);
  });
}

async function waitForQueueWindowState(window, desired) {
  const deadline = Date.now() + 5000;
  while (!window.isDestroyed() && queueWindowFullscreenState(window) !== desired && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

function isPosPath(pathname) {
  return pathname === "/pos" || pathname.startsWith("/pos/");
}

function isActiveOrigin(value) {
  if (!activePairing) return false;
  try {
    return new URL(value).origin === activePairing.serverUrl;
  } catch {
    return false;
  }
}

function isExternalBrowserTarget(target) {
  // A link out of the POS opens in the system browser only over https; plain http is limited to
  // this computer (a Retail Local admin page), never a LAN or internet host (recheck 2026-12-07, K6).
  if (target.protocol === "https:") return true;
  return target.protocol === "http:"
    && (target.hostname === "localhost" || target.hostname === "127.0.0.1" || target.hostname === "[::1]");
}

function openExternalHttp(value) {
  try {
    const target = new URL(value);
    if (isExternalBrowserTarget(target)) void shell.openExternal(target.toString());
  } catch {}
}

function secureUtilityWindow(window, url) {
  const allowed = new URL(url);
  const guard = (event, destination) => {
    try {
      const target = new URL(destination);
      if (target.origin === activePairing?.serverUrl && target.origin === allowed.origin
        && target.pathname === allowed.pathname) return;
    } catch {}
    event.preventDefault();
  };
  window.webContents.on("will-navigate", guard);
  window.webContents.on("will-redirect", guard);
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
}

function loadUtilityWithRetry(window, url, isCurrent) {
  let retryTimer = null;
  const webContentsId = window.webContents.id;
  const retry = () => {
    if (retryTimer || window.isDestroyed() || !isCurrent()) return;
    retryTimer = setTimeout(() => {
      retryTimer = null;
      load();
    }, 5_000);
  };
  const load = () => {
    if (window.isDestroyed() || !isCurrent()) return;
    void window.loadURL(url).catch(retry);
  };
  window.on("closed", () => {
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = null;
    utilityHttpRetries.delete(webContentsId);
  });
  utilityHttpRetries.set(webContentsId, { url, retry });
  load();
}

function handleUtilityHttpResponse(details) {
  // Chromium resolves loadURL for an HTTP 5xx page. Retry it just as a failed network load,
  // without treating a failed subresource or another window's response as a display failure.
  if (details.resourceType !== "mainFrame" || details.statusCode < 500) return;
  const pending = utilityHttpRetries.get(details.webContentsId);
  if (!pending) return;
  try {
    const expected = new URL(pending.url);
    const actual = new URL(details.url);
    if (actual.origin !== expected.origin || actual.pathname !== expected.pathname) return;
  } catch { return; }
  pending.retry();
}

function openAdminBackoffice() {
  if (!activePairing) return false;
  openExternalHttp(adminUrlForServer(activePairing.serverUrl));
  return true;
}

function startManagedLocalRuntime() {
  if (!localRuntimeStartup) {
    const operation = ensureManagedLocalRuntime(MANAGED_LOCAL_SERVER_URL);
    const wrappedOperation = operation.finally(() => {
      if (localRuntimeStartup === wrappedOperation) localRuntimeStartup = null;
    });
    localRuntimeStartup = wrappedOperation;
  }
  return localRuntimeStartup;
}

async function openInstalledLocalAdmin() {
  await startManagedLocalRuntime();
  await checkManagedLocalAdminReady({ fetch: (url, options) => net.fetch(url, options) });
  await shell.openExternal(managedLocalPosDevicesUrl());
  return true;
}

async function setupAdminTarget() {
  const local = await detectManagedLocalInstallation({ fetch: (url, options) => net.fetch(url, options) });
  return local ? "local" : "cloud";
}

let launchAtLoginEnabled = false;
let launchAtLoginBusy = false;

async function toggleLaunchAtLogin(menuItem) {
  const wanted = menuItem?.checked === true;
  if (launchAtLoginBusy) {
    // A second click while the OS is still answering: redraw the real state, change nothing.
    installApplicationMenu();
    return;
  }
  if (wanted && launchAtLogin.blockedReason() === "not-in-applications") {
    installApplicationMenu();
    void dialog.showMessageBox(mainWindow ?? undefined, {
      type: "info",
      message: posText("ย้ายแอปไปไว้ในโฟลเดอร์ Applications ก่อน"),
      detail: posText("แอปกำลังเปิดจากไฟล์ติดตั้ง (DMG) ซึ่งจะหายไปหลังรีสตาร์ท ลาก BMS POS+ ไปไว้ใน Applications แล้วเปิดจากที่นั่น จากนั้นค่อยติ๊กตัวเลือกนี้"),
    });
    return;
  }
  launchAtLoginBusy = true;
  try {
    launchAtLoginEnabled = await launchAtLogin.setEnabled(wanted);
  } catch (error) {
    console.error("Unable to change launch-at-login setting", error?.message ?? error);
    launchAtLoginEnabled = await launchAtLogin.isEnabled().catch(() => false);
  } finally {
    launchAtLoginBusy = false;
  }
  installApplicationMenu();
  if (launchAtLoginEnabled !== wanted) {
    void dialog.showMessageBox(mainWindow ?? undefined, {
      type: "warning",
      message: wanted ? posText("ตั้งให้เปิดอัตโนมัติไม่สำเร็จ") : posText("ยกเลิกการเปิดอัตโนมัติไม่สำเร็จ"),
      detail: process.platform === "darwin"
        ? posText("macOS อาจต้องให้อนุญาตเองที่ System Settings > General > Login Items")
        : posText("ระบบปฏิบัติการไม่ยอมบันทึกการตั้งค่านี้ กรุณาลองใหม่หรือตั้งค่าจากระบบปฏิบัติการโดยตรง"),
    });
  }
}

function installApplicationMenu() {
  Menu.setApplicationMenu(localizeNativeMenu(Menu.buildFromTemplate(desktopMenuTemplate(
    process.platform,
    process.env.BMS_POS_DESKTOP_DEVTOOLS === "1",
    {
      language: getAppLanguage(),
      setLanguage: (value) => { void changeAppLanguage(value); },
      adminAvailable: Boolean(activePairing),
      openAdmin: openAdminBackoffice,
      refreshData: refreshMainWindowData,
      reloadApplication: reloadMainApplication,
      launchAtLogin: launchAtLoginEnabled,
      launchAtLoginSupported: launchAtLogin.supported(),
      toggleLaunchAtLogin: (menuItem) => { void toggleLaunchAtLogin(menuItem); },
    },
  ))));
}

function setupWindowSecurity(targetSession) {
  targetSession.setPermissionCheckHandler((_webContents, permission, requestingOrigin, details) => {
    return permission === "media"
      && details.mediaType === "video"
      && isActiveOrigin(details.securityOrigin ?? requestingOrigin);
  });
  targetSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
    const mediaTypes = "mediaTypes" in details ? details.mediaTypes ?? [] : [];
    const allowed = permission === "media"
      && mediaTypes.length > 0
      && mediaTypes.every((type) => type === "video")
      && isActiveOrigin(webContents.getURL());
    callback(allowed);
  });
}

function cashierDisplay() {
  if (!mainWindow || mainWindow.isDestroyed()) return screen.getPrimaryDisplay();
  return screen.getDisplayMatching(mainWindow.getBounds());
}

function isWaylandSession() {
  return process.platform === "linux"
    && String(process.env.XDG_SESSION_TYPE ?? "").toLowerCase() === "wayland";
}

function displaySummary(display, index, cashierDisplayId) {
  return {
    id: String(display.id),
    label: String(display.label ?? "").trim() || posText("จอ {v0}", { v0: index + 1 }),
    primary: display.id === screen.getPrimaryDisplay().id,
    cashier: String(display.id) === String(cashierDisplayId),
    width: display.size.width,
    height: display.size.height,
    scaleFactor: display.scaleFactor,
    rotation: display.rotation,
  };
}

function currentCustomerDisplayState() {
  const displays = screen.getAllDisplays();
  const cashier = cashierDisplay();
  const target = selectCustomerDisplay(displays, cashier.id, customerDisplayConfig);
  return {
    mode: customerDisplayConfig.mode,
    targetDisplayId: customerDisplayConfig.targetDisplayId,
    activeDisplayId: customerDisplayWindow && !customerDisplayWindow.isDestroyed()
      ? customerDisplayWindowDisplayId
      : null,
    open: Boolean(customerDisplayWindow && !customerDisplayWindow.isDestroyed()),
    preview: customerDisplayWindowKind === "preview",
    cashierDisplayId: String(cashier.id),
    displays: displays.map((display, index) => displaySummary(display, index, cashier.id)),
    targetAvailable: Boolean(target),
    positioningLimited: isWaylandSession(),
  };
}

function displayUsableBounds(display) {
  return display.workArea ?? display.bounds;
}

function broadcastCustomerDisplayState() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send("bms-pos:customer-display-state-changed", currentCustomerDisplayState());
}

function closeCustomerDisplayWindow() {
  const window = customerDisplayWindow;
  customerDisplayWindow = null;
  customerDisplayWindowDisplayId = null;
  customerDisplayWindowKind = null;
  if (window && !window.isDestroyed()) window.destroy();
}

function createCustomerDisplayWindow(targetDisplay, kind = "managed") {
  if (!activePairing) return;
  const targetId = String(targetDisplay.id);
  if (
    customerDisplayWindow
    && !customerDisplayWindow.isDestroyed()
    && customerDisplayWindowDisplayId === targetId
    && customerDisplayWindowKind === kind
  ) {
    if (kind === "managed") {
      try { customerDisplayWindow.setBounds(displayUsableBounds(targetDisplay)); } catch {}
    }
    customerDisplayWindow.showInactive();
    return;
  }
  closeCustomerDisplayWindow();
  const preview = kind === "preview";
  const window = new BrowserWindow({
    ...(preview ? customerDisplayPreviewBounds(targetDisplay) : displayUsableBounds(targetDisplay)),
    show: false,
    // Wayland may ignore app-directed placement. Keep a native frame there so the operator can
    // still move the window with the compositor instead of trapping a borderless window.
    frame: preview || isWaylandSession(),
    skipTaskbar: preview ? false : !isWaylandSession(),
    resizable: preview,
    maximizable: preview,
    title: preview ? posText("BMS POS+ — ทดสอบจอลูกค้า") : posText("BMS POS+ — จอลูกค้า"),
    backgroundColor: "#0b0b0c",
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      partition: "persist:bms-pos",
      zoomFactor: 1,
      // Customer totals and idle promotions continue while the cashier window has focus.
      backgroundThrottling: false,
    },
  });
  customerDisplayWindow = window;
  customerDisplayWindowDisplayId = targetId;
  customerDisplayWindowKind = kind;
  setupWindowSecurity(window.webContents.session);
  window.once("ready-to-show", () => {
    if (window.isDestroyed()) return;
    try {
      window.setBounds(preview
        ? customerDisplayPreviewBounds(targetDisplay)
        : displayUsableBounds(targetDisplay));
    } catch {}
    window.showInactive();
  });
  window.on("closed", () => {
    if (customerDisplayWindow === window) {
      customerDisplayWindow = null;
      customerDisplayWindowDisplayId = null;
      customerDisplayWindowKind = null;
      broadcastCustomerDisplayState();
    }
  });
  secureUtilityWindow(window, new URL("/pos/display", activePairing.serverUrl).toString());
  const url = new URL("/pos/display", activePairing.serverUrl).toString();
  loadUtilityWithRetry(window, url, () => customerDisplayWindow === window
    && activePairing?.serverUrl === new URL(url).origin);
}

function reconcileCustomerDisplay() {
  void offerCustomerDisplaySetup();
  if (!activePairing || !mainWindow || mainWindow.isDestroyed()) {
    closeCustomerDisplayWindow();
    broadcastCustomerDisplayState();
    return;
  }
  if (customerDisplayConfig.mode === "off") {
    if (customerDisplayWindowKind !== "preview") closeCustomerDisplayWindow();
    broadcastCustomerDisplayState();
    return;
  }
  const displays = screen.getAllDisplays();
  const target = selectCustomerDisplay(displays, cashierDisplay().id, customerDisplayConfig);
  if (target) createCustomerDisplayWindow(target);
  else if (customerDisplayWindowKind !== "preview") closeCustomerDisplayWindow();
  broadcastCustomerDisplayState();
}

function customerDisplayTargetId(displays = screen.getAllDisplays(), cashier = cashierDisplay()) {
  const target = selectCustomerDisplay(displays, cashier.id, customerDisplayConfig);
  return target ? String(target.id) : null;
}

function currentQueueDisplayState() {
  const displays = screen.getAllDisplays();
  const cashier = cashierDisplay();
  const customerTargetId = customerDisplayTargetId(displays, cashier);
  const targets = selectQueueDisplays(displays, cashier.id, customerTargetId, queueDisplayConfig);
  const activeIds = [...queueDisplayWindows].filter(([, window]) => !window.isDestroyed()).map(([id]) => id);
  const preview = Boolean(queuePreviewWindow && !queuePreviewWindow.isDestroyed());
  const selectedConflict = queueDisplayConfig.mode === "selected"
    && queueDisplayConfig.targetDisplayIds.includes(customerTargetId);
  const requestedIds = queueDisplayConfig.mode === "selected"
    ? queueDisplayConfig.targetDisplayIds
    : targets.map((display) => String(display.id));
  const audioDisplayId = activeIds.includes(queueDisplayConfig.audioDisplayId)
    ? queueDisplayConfig.audioDisplayId
    : targets.map((display) => String(display.id)).find((id) => activeIds.includes(id)) ?? null;
  return {
    mode: queueDisplayConfig.mode,
    targetDisplayId: queueDisplayConfig.targetDisplayId,
    targetDisplayIds: queueDisplayConfig.targetDisplayIds,
    displayCount: queueDisplayConfig.displayCount,
    maxDisplays: MAX_QUEUE_DISPLAYS,
    audioDisplayId,
    preferredAudioDisplayId: queueDisplayConfig.audioDisplayId,
    activeDisplayIds: activeIds,
    activeDisplayId: activeIds[0] ?? (preview ? String(cashier.id) : null),
    open: activeIds.length > 0 || preview,
    preview,
    screens: requestedIds.map((id) => {
      const index = displays.findIndex((display) => String(display.id) === id);
      const display = index < 0 ? null : displays[index];
      return {
        id,
        label: display ? displaySummary(display, index, cashier.id).label : posText("จอที่บันทึกไว้"),
        connected: Boolean(display),
        open: activeIds.includes(id),
        audio: audioDisplayId === id,
      };
    }),
    cashierDisplayId: String(cashier.id),
    displays: displays.map((display, index) => displaySummary(display, index, cashier.id)),
    targetAvailable: targets.length > 0,
    conflict: selectedConflict,
    positioningLimited: isWaylandSession(),
  };
}

function currentManagedDisplayState() {
  return {
    customer: currentCustomerDisplayState(),
    queue: currentQueueDisplayState(),
  };
}

function broadcastQueueDisplayState() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const state = currentQueueDisplayState();
  mainWindow.webContents.send("bms-pos:queue-display-state-changed", state);
  for (const [id, window] of queueDisplayWindows) {
    if (!window.isDestroyed()) window.webContents.send("bms-pos:queue-window-presentation-changed", {
      displayId: id, audioEnabled: state.audioDisplayId === id, preview: false,
    });
  }
  if (queuePreviewWindow && !queuePreviewWindow.isDestroyed()) {
    queuePreviewWindow.webContents.send("bms-pos:queue-window-presentation-changed", {
      displayId: null, audioEnabled: false, preview: true,
    });
  }
}

function closeManagedQueueDisplayWindow(id) {
  const window = queueDisplayWindows.get(id);
  queueDisplayWindows.delete(id);
  if (window && !window.isDestroyed()) window.destroy();
}

function closeQueuePreviewWindow() {
  const window = queuePreviewWindow;
  queuePreviewWindow = null;
  if (window && !window.isDestroyed()) window.destroy();
}

function closeQueueDisplayWindow() {
  for (const id of queueDisplayWindows.keys()) closeManagedQueueDisplayWindow(id);
  closeQueuePreviewWindow();
}

function createQueueDisplayWindow(targetDisplay, kind = "managed") {
  if (!activePairing) return;
  const targetId = String(targetDisplay.id);
  const preview = kind === "preview";
  const existing = preview ? queuePreviewWindow : queueDisplayWindows.get(targetId);
  if (existing && !existing.isDestroyed()) {
    if (!preview) {
      try { if (!queueWindowFullscreenState(existing)) existing.setBounds(displayUsableBounds(targetDisplay)); } catch {}
    }
    existing.showInactive();
    return;
  }
  if (preview) closeQueuePreviewWindow();
  const window = new BrowserWindow({
    ...(preview ? queueDisplayPreviewBounds(targetDisplay) : displayUsableBounds(targetDisplay)),
    show: false,
    frame: preview || isWaylandSession(),
    skipTaskbar: preview ? false : !isWaylandSession(),
    resizable: preview,
    maximizable: preview,
    fullscreenable: true,
    title: preview ? posText("BMS POS+ — ทดสอบจอเรียกคิว") : posText("BMS POS+ — จอเรียกคิว"),
    backgroundColor: "#0f172a",
    autoHideMenuBar: true,
    webPreferences: {
      preload: PRELOAD_FILE,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      partition: "persist:bms-pos",
      zoomFactor: 1,
      backgroundThrottling: false,
    },
  });
  if (preview) queuePreviewWindow = window;
  else queueDisplayWindows.set(targetId, window);
  if (!preview) {
    for (const name of ["enter-full-screen", "leave-full-screen"]) {
      window.on(name, () => broadcastQueueWindowFullscreen(window));
    }
    window.webContents.on("before-input-event", (event, input) => {
      if (input.type === "keyDown" && input.key === "Escape" && queueWindowFullscreenState(window)) {
        event.preventDefault();
        if (process.platform === "darwin" && window.isSimpleFullScreen()) window.setSimpleFullScreen(false);
        else window.setFullScreen(false);
        void waitForQueueWindowState(window, false).then(() => broadcastQueueWindowFullscreen(window));
      }
    });
  }
  setupWindowSecurity(window.webContents.session);
  window.once("ready-to-show", () => {
    if (window.isDestroyed()) return;
    try { if (!queueWindowFullscreenState(window)) window.setBounds(preview
      ? queueDisplayPreviewBounds(targetDisplay) : displayUsableBounds(targetDisplay)); } catch {}
    window.showInactive();
  });
  window.on("closed", () => {
    if (preview && queuePreviewWindow === window) queuePreviewWindow = null;
    if (!preview && queueDisplayWindows.get(targetId) === window) queueDisplayWindows.delete(targetId);
    broadcastQueueDisplayState();
  });
  secureUtilityWindow(window, new URL("/pos/queue-board", activePairing.serverUrl).toString());
  const url = new URL("/pos/queue-board?desktop=1", activePairing.serverUrl).toString();
  loadUtilityWithRetry(window, url, () => (preview ? queuePreviewWindow === window : queueDisplayWindows.get(targetId) === window)
    && activePairing?.serverUrl === new URL(url).origin);
}

function reconcileQueueDisplay() {
  if (!activePairing || !mainWindow || mainWindow.isDestroyed()) {
    closeQueueDisplayWindow();
    broadcastQueueDisplayState();
    return;
  }
  if (queueDisplayConfig.mode === "off") {
    for (const id of queueDisplayWindows.keys()) closeManagedQueueDisplayWindow(id);
    broadcastQueueDisplayState();
    return;
  }
  const displays = screen.getAllDisplays();
  const cashier = cashierDisplay();
  const targets = selectQueueDisplays(
    displays,
    cashier.id,
    customerDisplayTargetId(displays, cashier),
    queueDisplayConfig,
  );
  const wanted = new Set(targets.map((display) => String(display.id)));
  for (const id of queueDisplayWindows.keys()) {
    if (!wanted.has(id)) closeManagedQueueDisplayWindow(id);
  }
  for (const target of targets) createQueueDisplayWindow(target);
  broadcastQueueDisplayState();
}

async function offerCustomerDisplaySetup() {
  if (!activePairing || customerDisplayConfig.configured || displaySetupPromptOpen
    || !mainWindow || mainWindow.isDestroyed() || screen.getAllDisplays().length < 2) return;
  // Wait until the cashier page is loaded; never interrupt pairing or connection recovery.
  try {
    if (new URL(mainWindow.webContents.getURL()).origin !== activePairing.serverUrl) return;
  } catch { return; }
  displaySetupPromptOpen = true;
  const pairing = activePairing;
  const previousConfig = customerDisplayConfig;
  try {
    const result = await dialog.showMessageBox(mainWindow, {
      type: "question", title: posText("จอลูกค้า"), message: posText("พบจอเพิ่มเติม ใช้เป็นจอลูกค้าหรือไม่?"),
      detail: posText("เมื่อเปิดใช้งาน ระบบจะเปิดจอลูกค้าให้อัตโนมัติทุกครั้งที่เปิด POS เปลี่ยนจอได้ในตั้งค่า"),
      buttons: [posText("เปิดจอลูกค้า"), posText("ยังไม่ใช้")], defaultId: 0, cancelId: 1,
    });
    if (managedDisplayOperationBusy || activePairing !== pairing || customerDisplayConfig !== previousConfig
      || !mainWindow || mainWindow.isDestroyed()) return;
    const next = normalizeCustomerDisplayConfig({ mode: result.response === 0 ? "auto" : "off", configured: true });
    managedDisplayOperationBusy = true;
    try {
      await writeCustomerDisplayConfig(next);
      customerDisplayConfig = next;
      reconcileCustomerDisplay();
      reconcileQueueDisplay();
    } finally { managedDisplayOperationBusy = false; }
  } catch {
    console.error("Unable to save customer-display setup");
  } finally {
    displaySetupPromptOpen = false;
  }
}

function scheduleCustomerDisplayReconcile() {
  if (displayReconcileTimer) clearTimeout(displayReconcileTimer);
  displayReconcileTimer = setTimeout(() => {
    displayReconcileTimer = null;
    reconcileCustomerDisplay();
    reconcileQueueDisplay();
  }, 200);
}

function identifyDisplays() {
  const cashierId = cashierDisplay().id;
  for (const [index, display] of screen.getAllDisplays().entries()) {
    const role = display.id === cashierId ? posText("จอแคชเชียร์") : posText("จอที่เลือกได้");
    const overlay = new BrowserWindow({
      ...display.bounds,
      show: false,
      frame: false,
      transparent: true,
      alwaysOnTop: true,
      skipTaskbar: true,
      focusable: false,
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    const html = `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;width:100%;height:100%;background:rgba(0,0,0,.48);font-family:system-ui,sans-serif;color:white;display:grid;place-items:center}.card{text-align:center;background:#1677ff;border:8px solid white;border-radius:44px;padding:42px 76px;box-shadow:0 20px 80px #0008}.number{font-size:140px;font-weight:800;line-height:1}.role{font-size:28px;margin-top:14px}</style><div class="card"><div class="number">${index + 1}</div><div class="role">${role}</div></div>`;
    void overlay.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`).then(() => overlay.showInactive());
    setTimeout(() => { if (!overlay.isDestroyed()) overlay.destroy(); }, 3000);
  }
}

function handleMainWindowClosed(window) {
  if (mainWindow !== window) return;
  clearPosReadiness();
  lastReadyPosPath = null;
  if (pendingRefreshRequest) clearTimeout(pendingRefreshRequest.timer);
  pendingRefreshRequest = null;
  if (pendingUnpair?.window === window) {
    clearTimeout(pendingUnpair.timer);
    pendingUnpair = null;
  }
  mainWindow = null;
  startupNavigation = null;
  mainLoadRecovery = null;
  closeCustomerDisplayWindow();
  closeQueueDisplayWindow();
  closePosPopupWindows();
}

function trackPosPopupWindow(window) {
  posPopupWindows.add(window);
  window.once("closed", () => posPopupWindows.delete(window));
}

// A popup belongs to the cashier page and pairing that opened it. Without this it outlived an
// unpair/"Change server" with the old token still in page memory and kept the app running after
// the cashier window closed.
function closePosPopupWindows() {
  for (const window of [...posPopupWindows]) {
    posPopupWindows.delete(window);
    if (!window.isDestroyed()) window.close();
  }
}

function createMainWindow() {
  const window = new BrowserWindow({
    width: 1366,
    height: 860,
    minWidth: 1024,
    minHeight: 700,
    show: false,
    title: "BMS POS+",
    backgroundColor: "#f4f6f8",
    autoHideMenuBar: true,
    webPreferences: {
      preload: PRELOAD_FILE,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      partition: "persist:bms-pos",
      zoomFactor: 1,
      // Incoming-order realtime/poll reconciliation must continue while the register is minimized;
      // otherwise the native attention bridge cannot fire until the cashier reopens the window.
      backgroundThrottling: false,
    },
  });

  setupWindowSecurity(window.webContents.session);
  window.webContents.session.webRequest.onCompleted({ urls: ["<all_urls>"] }, (details) => {
    handleMainPosHttpResponse(window, details);
    handleUtilityHttpResponse(details);
  });
  window.on("move", scheduleCustomerDisplayReconcile);
  window.on("focus", () => window.flashFrame(false));
  window.on("closed", () => handleMainWindowClosed(window));
  window.webContents.on("render-process-gone", (_event, details) => handleMainRendererGone(window, details));
  window.webContents.on("did-fail-load", (_event, errorCode, _description, failedUrl, isMainFrame) => {
    handleMainPosLoadFailure(window, errorCode, failedUrl, isMainFrame);
  });
  window.webContents.on("did-start-navigation", (details) => {
    if (!details.isMainFrame || details.isSameDocument || !activePairing || window !== mainWindow) return;
    try {
      const target = new URL(details.url);
      if (target.origin === activePairing.serverUrl && isPosPath(target.pathname)) {
        mainPosNavigationStartedAt = Date.now();
        if (posReadiness?.window === window) {
          posReadiness.path = target.pathname;
          posReadiness.canProbe = false;
        } else void beginPosReadiness(window, target.pathname);
      }
    } catch {}
  });
  window.webContents.on("did-finish-load", () => {
    if (posReadiness?.window === window) posReadiness.canProbe = true;
  });
  window.webContents.on("did-navigate-in-page", (_event, url, isMainFrame) => {
    if (!isMainFrame || !activePairing || window !== mainWindow) return;
    try {
      const target = new URL(url);
      if (target.origin === activePairing.serverUrl && isPosPath(target.pathname)) {
        if (target.pathname === (posReadiness?.path ?? lastReadyPosPath)) return;
        void beginPosReadiness(window, target.pathname, true);
      }
    } catch {}
  });

  const guardNavigation = (event, destination) => {
    try {
      const target = new URL(destination);
      if (activePairing && target.origin === activePairing.serverUrl && isPosPath(target.pathname)) return;
    } catch {}
    event.preventDefault();
    openExternalHttp(destination);
  };
  window.webContents.on("will-navigate", guardNavigation);
  window.webContents.on("will-redirect", guardNavigation);
  window.webContents.on("did-create-window", (child, details) => {
    secureUtilityWindow(child, details.url);
    trackPosPopupWindow(child);
  });

  window.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const target = new URL(url);
      const isPairedOrigin = activePairing && target.origin === activePairing.serverUrl;
      if (isPairedOrigin && target.pathname === "/pos/display") {
        reconcileCustomerDisplay();
        return { action: "deny" };
      }
      if (isPairedOrigin && target.pathname === "/pos/queue-board" && queueDisplayConfig.mode !== "off") {
        reconcileQueueDisplay();
        return { action: "deny" };
      }
      // The pickup call screen (`10.111`) needs the paired token, so it must open inside the
      // app's POS partition; the system browser would show a "not paired" screen instead.
      const isPosUtility = isPairedOrigin
        && (target.pathname === "/pos/manual" || target.pathname === "/pos/queue-board");
      if (isPosUtility) {
        return {
          action: "allow",
          overrideBrowserWindowOptions: {
            autoHideMenuBar: true,
            webPreferences: {
              preload: PRELOAD_FILE,
              contextIsolation: true,
              nodeIntegration: false,
              sandbox: true,
              partition: "persist:bms-pos",
              zoomFactor: 1,
              // A legacy popup still serves as a live call screen while the till has focus.
              backgroundThrottling: target.pathname !== "/pos/queue-board",
            },
          },
        };
      }
    } catch {}
    openExternalHttp(url);
    return { action: "deny" };
  });

  if (process.env.BMS_POS_DESKTOP_DEVTOOLS === "1") window.webContents.openDevTools({ mode: "detach" });
  return window;
}

function reloadMainApplication() {
  if (pendingRefreshRequest) {
    clearTimeout(pendingRefreshRequest.timer);
    pendingRefreshRequest = null;
  }
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const targetWindow = mainWindow;
  let current;
  try { current = new URL(targetWindow.webContents.getURL()); } catch {}
  if (!activePairing || current?.origin !== activePairing.serverUrl || !isPosPath(current.pathname)) {
    if (activePairing) void startPosNavigation();
    else targetWindow.webContents.reloadIgnoringCache();
    return;
  }
  void beginPosReadiness(targetWindow).then(() => {
    if (posReadiness?.window === targetWindow && !targetWindow.isDestroyed()) {
      targetWindow.webContents.reloadIgnoringCache();
    }
  });
}

function refreshMainWindowData() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  let current;
  try { current = new URL(mainWindow.webContents.getURL()); } catch { reloadMainApplication(); return; }
  // Every current cashier surface uses the same shortcut contract. Utility/customer windows are
  // deliberately excluded: they are not the primary register workspace and must not acknowledge a
  // refresh they cannot perform. Older deployments report `handled: false` and retain the full-
  // reload fallback below.
  const contentRefreshRoutes = new Set(["/pos", "/pos/app", "/pos/restaurant"]);
  if (!activePairing || current.origin !== activePairing.serverUrl || !contentRefreshRoutes.has(current.pathname)) {
    reloadMainApplication();
    return;
  }
  if (pendingRefreshRequest) return;
  const requestId = ++refreshRequestSequence;
  const timer = setTimeout(() => {
    if (pendingRefreshRequest?.requestId !== requestId) return;
    pendingRefreshRequest = null;
    // Backward compatibility: an older server does not know the new bridge event, so Command+R
    // must still reload rather than silently doing nothing.
    reloadMainApplication();
  }, 500);
  pendingRefreshRequest = { requestId, timer };
  mainWindow.webContents.send("bms-pos:refresh-data", requestId);
}

async function showSetup(targetWindow = mainWindow) {
  if (!targetWindow || targetWindow.isDestroyed()) return;
  if (posReadiness?.window === targetWindow) clearPosReadiness();
  await targetWindow.loadFile(SETUP_FILE, { query: { language: getAppLanguage() } });
  if (!targetWindow.isDestroyed()) targetWindow.show();
}

async function showStartup(state = "loading", message = "", targetWindow = mainWindow) {
  if (!targetWindow || targetWindow.isDestroyed()) return;
  if (posReadiness?.window === targetWindow) clearPosReadiness();
  await targetWindow.loadFile(STARTUP_FILE, {
    query: {
      state,
      message,
      language: getAppLanguage(),
    },
  });
  if (!targetWindow.isDestroyed()) targetWindow.show();
}

function clearPosReadiness(state = posReadiness) {
  if (!state) return;
  clearTimeout(state.timeout);
  clearTimeout(state.poll);
  if (state.cover && !state.cover.isDestroyed()) state.cover.destroy();
  if (posReadiness === state) posReadiness = null;
}

function handleMainRendererGone(window, details) {
  console.error(`Desktop POS renderer exited: ${details.reason}`);
  if (!activePairing || window !== mainWindow || window.isDestroyed()) return;
  clearPosReadiness();
  const rendererCodes = {
    crashed: 'POS_RENDERER_CRASHED', oom: 'POS_RENDERER_OOM', killed: 'POS_RENDERER_KILLED',
    'launch-failed': 'POS_RENDERER_LAUNCH_FAILED',
    'integrity-failure': 'POS_RENDERER_INTEGRITY_FAILURE',
    'abnormal-exit': 'POS_RENDERER_ABNORMAL_EXIT',
  };
  let route = '/pos/app';
  try {
    const current = new URL(window.webContents.getURL());
    if (current.origin === activePairing.serverUrl && current.pathname === '/pos/restaurant') route = current.pathname;
  } catch {}
  recordConnectionDiagnostic({ action: "desktop.renderer.crash",
    code: rendererCodes[details.reason] ?? "POS_RENDERER", route });
  void showStartup("error", posText("หน้าจอหยุดทำงาน กรุณาลองเปิดใหม่"), window).catch(() => {});
}

function currentPosReadiness(state) {
  return posReadiness === state && mainWindow === state.window && !state.window.isDestroyed()
    && pairingRevision === state.revision
    && pairingTargetKey(activePairing) === pairingTargetKey(state.pairing);
}

// Read-only DOM evidence works on older hosted POS versions too. A loaded document alone is not
// proof: the route must have a visible register surface with an operator control.
const POS_UI_EVIDENCE = `(() => {
  const path = location.pathname;
  const root = path === '/pos/app' ? document.querySelector('main.pos-desktop-app, main')
    : path === '/pos/restaurant' ? document.querySelector('main[data-pos-theme="restaurant-classic"]')
    : path === '/pos' ? document.querySelector('.pos-page') || document.body : null;
  if (!root) return false;
  const box = root.getBoundingClientRect();
  const style = getComputedStyle(root);
  if (!box.width || !box.height || style.display === 'none' || style.visibility === 'hidden') return false;
  const control = [...root.querySelectorAll('button, input, select')].find(node => {
    const rect = node.getBoundingClientRect();
    const computed = getComputedStyle(node);
    return rect.width > 0 && rect.height > 0 && computed.display !== 'none' && computed.visibility !== 'hidden';
  });
  return Boolean(control && root.textContent.trim().length >= 20);
})()`;

function pollPosReadiness(state) {
  if (!currentPosReadiness(state)) return;
  if (!state.canProbe) {
    state.poll = setTimeout(() => pollPosReadiness(state), 250);
    return;
  }
  let current;
  try { current = new URL(state.window.webContents.getURL()); } catch { return; }
  if (current.origin !== state.pairing.serverUrl || current.pathname !== state.path) return;
  void state.window.webContents.executeJavaScript(POS_UI_EVIDENCE).then(ready => {
    if (!currentPosReadiness(state)) return;
    if (ready) {
      lastReadyPosPath = state.path;
      clearPosReadiness(state);
      mainPosNavigationStartedAt = 0;
      return;
    }
    state.poll = setTimeout(() => pollPosReadiness(state), 250);
  }).catch(() => {
    if (currentPosReadiness(state)) state.poll = setTimeout(() => pollPosReadiness(state), 250);
  });
}

async function beginPosReadiness(targetWindow, path = null, canProbe = false) {
  if (!activePairing || targetWindow !== mainWindow || targetWindow.isDestroyed()) return;
  clearPosReadiness();
  const pairing = activePairing;
  const state = { window: targetWindow, pairing, revision: pairingRevision,
    path, canProbe, cover: null, timeout: null, poll: null };
  posReadiness = state;
  state.timeout = setTimeout(() => {
    if (!currentPosReadiness(state)) return;
    recordConnectionDiagnostic({ action: 'desktop.renderer.not_ready', code: 'POS_UI_NOT_READY',
      route: state.path || '/pos/app', durationMs: POS_UI_READY_TIMEOUT_MS,
      outcome: 'read_failed', serverResponded: state.canProbe }, pairing);
    void showStartup('ui-error', `${posText('หน้าขายยังไม่แสดงผล กรุณาลองใหม่และตรวจรายการล่าสุดก่อนทำธุรกรรมซ้ำ')} · POS_UI_NOT_READY`, targetWindow)
      .catch(error => console.error('Unable to show desktop POS recovery', error));
  }, POS_UI_READY_TIMEOUT_MS);
  const cover = new BrowserWindow({ parent: targetWindow, frame: false, show: false,
    focusable: false, skipTaskbar: true, backgroundColor: '#f4f6f8',
    ...targetWindow.getContentBounds(),
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  state.cover = cover;
  const followBounds = () => {
    if (!cover.isDestroyed() && !targetWindow.isDestroyed()) cover.setBounds(targetWindow.getContentBounds());
  };
  targetWindow.on('move', followBounds);
  targetWindow.on('resize', followBounds);
  cover.once('closed', () => {
    targetWindow.removeListener('move', followBounds);
    targetWindow.removeListener('resize', followBounds);
  });
  try {
    await cover.loadFile(LOADING_FILE, { query: { language: getAppLanguage() } });
    if (currentPosReadiness(state)) {
      followBounds();
      cover.showInactive();
      targetWindow.show();
      pollPosReadiness(state);
    }
  } catch (error) {
    if (currentPosReadiness(state)) {
      recordConnectionDiagnostic({ action: 'desktop.loading_screen.failed', code: 'POS_UI_NOT_READY',
        route: state.path || '/pos/app', outcome: 'read_failed', serverResponded: false }, pairing);
      clearPosReadiness(state);
      try {
        await showStartup('ui-error', `${posText('หน้าขายยังไม่แสดงผล กรุณาลองใหม่และตรวจรายการล่าสุดก่อนทำธุรกรรมซ้ำ')} · POS_UI_NOT_READY`, targetWindow);
      } catch (recoveryError) {
        console.error('Unable to show desktop POS recovery', recoveryError);
      }
    }
    console.error('Unable to show desktop POS loading screen', error);
  }
}

function handleMainPosLoadFailure(targetWindow, errorCode, failedUrl, isMainFrame, options = {}) {
  // A cancelled navigation and a failed subresource must not replace a working register.
  if (!isMainFrame || errorCode === -3 || (startupNavigation && !options.duringStartup) || mainLoadRecovery
    || !activePairing || targetWindow !== mainWindow || targetWindow.isDestroyed()) return;
  let failedPage;
  try { failedPage = new URL(failedUrl); } catch { return; }
  if (failedPage.origin !== activePairing.serverUrl || !isPosPath(failedPage.pathname)) return;

  recordConnectionDiagnostic({ action: "desktop.navigation.failed", code: options.httpStatus ? "POS_SERVER" : "POS_NETWORK",
    route: failedPage.pathname, httpStatus: options.httpStatus, nativeCode: options.httpStatus ? undefined : errorCode,
    durationMs: mainPosNavigationStartedAt ? Date.now() - mainPosNavigationStartedAt : undefined,
    outcome: "read_failed", serverResponded: false });
  mainPosNavigationStartedAt = 0;

  const recovery = (async () => showStartup(
    "error",
    options.message
      ?? (options.httpStatus ? null : await certificateMismatchMessage())
      ?? posText("เชื่อมต่อหน้าขายไม่สำเร็จ กรุณาตรวจอินเทอร์เน็ตหรือเซิร์ฟเวอร์แล้วลองใหม่"),
    targetWindow,
  ))().catch((error) => console.error("Unable to show desktop POS recovery", error));
  mainLoadRecovery = recovery;
  void recovery.finally(() => {
    if (mainLoadRecovery === recovery) mainLoadRecovery = null;
  });
}

function handleMainPosHttpResponse(targetWindow, details) {
  if (details.webContentsId !== targetWindow.webContents.id || details.resourceType !== "mainFrame"
    || details.statusCode < 500) return;
  handleMainPosLoadFailure(targetWindow, details.statusCode, details.url, true, {
    duringStartup: true,
    httpStatus: details.statusCode,
    message: posText("Server ยังไม่พร้อมใช้งาน (HTTP {v0}) กรุณาลองใหม่หรือตรวจสอบสถานะ Server", { v0: details.statusCode }),
  });
}

async function loadPosUrl(url, targetWindow = mainWindow) {
  if (!targetWindow || targetWindow.isDestroyed()) return;
  const target = new URL(url);
  const pairing = activePairing;
  const revision = pairingRevision;
  if (!pairing || target.origin !== pairing.serverUrl || !isPosPath(target.pathname)) return;
  await beginPosReadiness(targetWindow, target.pathname);
  if (posReadiness?.window !== targetWindow || pairingRevision !== revision
    || pairingTargetKey(activePairing) !== pairingTargetKey(pairing)) return;
  let timer;
  try {
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => {
        if (!targetWindow.isDestroyed()) targetWindow.webContents.stop();
        reject(Object.assign(new Error("POS navigation timed out"), { code: "POS_TIMEOUT" }));
      }, POS_NAVIGATION_TIMEOUT_MS);
    });
    await Promise.race([targetWindow.loadURL(url), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

async function probePairingServer(pairing, timeoutMs = 5_000, fetcher = (...args) => net.fetch(...args)) {
  return fetchPairingSession(pairing, fetcher, timeoutMs);
}

async function ensurePairingServerAvailable(pairing, targetWindow = mainWindow) {
  const revision = pairingRevision;
  const current = () => pairingRevision === revision && activePairing === pairing
    && targetWindow && mainWindow === targetWindow && !targetWindow.isDestroyed();
  if (!current()) return;
  try {
    const session = await probePairingServer(pairing);
    verifiedConnection = { targetKey: pairingTargetKey(pairing), deviceId: session.device.id };
    void flushConnectionDiagnostics();
    return;
  } catch (networkError) {
    if (!current()) return;
    if (!isManagedLocalServerUrl(pairing.serverUrl) || process.platform !== "darwin") {
      throw networkError;
    }
    if (!canRecoverByStartingManagedLocalRuntime(networkError)) throw networkError;
  }

  await showStartup(
    "starting",
    posText("พบ Retail Local Server ในเครื่องนี้ กำลังเริ่มบริการและตรวจสอบฐานข้อมูล กรุณารอสักครู่"),
    targetWindow,
  );
  if (!current()) return;
  await startManagedLocalRuntime();
  if (!current()) return;
  const session = await probePairingServer(pairing);
  verifiedConnection = { targetKey: pairingTargetKey(pairing), deviceId: session.device.id };
  void flushConnectionDiagnostics();
}

async function showPos(targetWindow = mainWindow) {
  if (!targetWindow || targetWindow.isDestroyed() || !activePairing) return;
  const pairing = activePairing;
  const revision = pairingRevision;
  const current = () => pairingRevision === revision && activePairing === pairing
    && mainWindow === targetWindow && !targetWindow.isDestroyed();
  const probeEntryPath = () => resolvePosEntryPath(async (signal) => {
    const response = await net.fetch(new URL(MOBILE_POS_PATH, pairing.serverUrl), {
      // Compatibility needs one status code, not a second rendered copy of the application.
      method: "HEAD",
      cache: "no-store",
      redirect: "manual",
      signal,
      headers: {
        authorization: `Bearer ${pairing.token}`,
        "x-pos-device-token": pairing.token,
      },
    });
    return response.status;
  });
  const cachedEntryPath = cachedPosEntryPath(pairing.posEntryPath);
  const entryPath = cachedEntryPath ?? await probeEntryPath();
  if (!current()) return;
  await loadPosUrl(new URL(entryPath, pairing.serverUrl).toString(), targetWindow);

  if (!cachedEntryPath) {
    if (current()) {
      activePairing = { ...pairing, posEntryPath: entryPath };
      void writePairing(activePairing).catch(() => {
        console.error("Unable to cache desktop POS entry path");
      });
    }
    return;
  }

  // Known servers open immediately. Refresh compatibility only for the next launch so an upgrade
  // from the legacy route never tears down a cashier's active screen in the middle of a sale.
  void probeEntryPath().then(async (freshEntryPath) => {
    if (freshEntryPath === cachedEntryPath || !current()) return;
    const refreshedPairing = { ...pairing, posEntryPath: freshEntryPath };
    activePairing = refreshedPairing;
    await writePairing(refreshedPairing);

    // Upgrades wait until the next launch so they never replace an active legacy sale. A rollback
    // is different: an exact 404 proves the cached mobile page cannot be a working register, so
    // recover that invalid page immediately instead of making the cashier restart the app.
    if (cachedEntryPath === MOBILE_POS_PATH && freshEntryPath === "/pos"
      && !targetWindow.isDestroyed() && mainWindow === targetWindow
      && pairingRevision === revision && activePairing === refreshedPairing) {
      let current;
      try { current = new URL(targetWindow.webContents.getURL()); } catch { return; }
      if (current.origin === pairing.serverUrl && current.pathname === MOBILE_POS_PATH) {
        await loadPosUrl(new URL(freshEntryPath, pairing.serverUrl).toString(), targetWindow);
      }
    }
  }).catch(() => {
    // A transient background probe must not erase a working last-known route.
  });
}

function startPosNavigation() {
  if (!activePairing || !mainWindow || mainWindow.isDestroyed()) return Promise.resolve();
  if (startupNavigation) return startupNavigation;
  const targetWindow = mainWindow;
  const pairing = activePairing;
  const revision = pairingRevision;
  const current = () => pairingRevision === revision && activePairing === pairing
    && mainWindow === targetWindow && !targetWindow.isDestroyed();
  const operation = (async () => {
    const startedAt = Date.now();
    try {
      await showStartup("loading", "", targetWindow);
      if (!current()) return;
      await ensurePairingServerAvailable(pairing, targetWindow);
      if (!current()) return;
      await showPos(targetWindow);
      if (targetWindow.isDestroyed()) return;
      if (connectionNeedsRecoveryTarget && connectionNeedsRecoveryTarget === pairingTargetKey(pairing)) {
        recordConnectionDiagnostic({ action: "desktop.connection.recovered", code: "POS_RECOVERED", status: "success",
          route: "/pos/app", previousState: "offline", nextState: "online", durationMs: Date.now() - startedAt });
      }
      connectionNeedsRecoveryTarget = null;
      reconcileCustomerDisplay();
      reconcileQueueDisplay();
    } catch (error) {
      if (!current()) return;
      console.error("Unable to open desktop POS", error);
      recordConnectionDiagnostic({ action: "desktop.startup.failed", code: connectionFailureCode(error),
        route: error?.attemptId ? "/api/pos/session" : "/pos/app", httpStatus: error?.status,
        correlationId: error?.attemptId, durationMs: error?.durationMs ?? Date.now() - startedAt,
        outcome: "read_failed", serverResponded: error?.serverResponded === true });
      try {
        await showStartup(
          "error",
          error?.userMessage
            ?? (error?.serverResponded === true ? null : await certificateMismatchMessage())
            ?? posText("เชื่อมต่อหน้าขายไม่สำเร็จ กรุณาตรวจอินเทอร์เน็ตหรือเซิร์ฟเวอร์แล้วลองใหม่"),
          targetWindow,
        );
      } catch (recoveryError) {
        console.error("Unable to show desktop POS recovery", recoveryError);
      }
    }
  })();
  const wrappedOperation = operation.finally(() => {
    if (startupNavigation === wrappedOperation) startupNavigation = null;
  });
  startupNavigation = wrappedOperation;
  return wrappedOperation;
}

function retryStartupFromRecovery() {
  if (!activePairing || !mainWindow || mainWindow.isDestroyed()) return;
  const targetWindow = mainWindow;
  const revision = pairingRevision;
  const retry = () => {
    if (mainWindow !== targetWindow || targetWindow.isDestroyed()
      || pairingRevision !== revision || !activePairing) return;
    try {
      if (fileURLToPath(targetWindow.webContents.getURL()) !== STARTUP_FILE) return;
    } catch { return; }
    void startPosNavigation();
  };
  const pending = [startupNavigation, mainLoadRecovery].filter(Boolean);
  if (pending.length) void Promise.allSettled(pending).then(retry);
  else retry();
}

async function restoreSavedPairing() {
  const targetWindow = mainWindow;
  if (!targetWindow || targetWindow.isDestroyed()) return;
  const revision = pairingRevision;
  const request = ++pairingRestoreRequest;
  if (!pairingRestoreTask || pairingRestoreTask.revision !== revision) {
    const task = { revision, promise: null };
    task.promise = (async () => {
      const result = await readPairing();
      if (pairingRevision !== revision || result.error || result.pairing) return result;
      // Share the one-use installer handoff across windows reopened during verification.
      return { pairing: await consumePairingHandoff(() => pairingRevision === revision), error: null };
    })().finally(() => {
      if (pairingRestoreTask === task) pairingRestoreTask = null;
    });
    pairingRestoreTask = task;
  }
  const result = await pairingRestoreTask.promise;
  if (pairingRevision !== revision || request !== pairingRestoreRequest
    || targetWindow !== mainWindow || targetWindow.isDestroyed()) return;
  activePairing = result.pairing;
  pairingRestoreError = result.error;
  applyPairingPin(activePairing);
  if (pairingRestoreError) {
    await showStartup("storage-error", pairingRestoreError.userMessage, targetWindow);
    return;
  }
  installApplicationMenu();
  if (activePairing) void startPosNavigation();
  else await showSetup(targetWindow);
}

/**
 * Redeem a one-time code over TLS. With a pin (from the QR or the operator's confirmation) the
 * host must present the pinned shop CA. Without one, system trust decides; when that fails
 * because a private-IPv4 host uses an unknown CA, the code was not sent and the operator is
 * asked to compare the CA fingerprint with the admin screen before anything is trusted.
 */
async function redeemPairingCodeWithTrust(request) {
  const hostname = new URL(request.serverUrl).hostname;
  const startedAt = Date.now();
  const attempt = createPairingAttempt(hostname, request.caPin);
  let observed = null;
  const stopObserving = request.caPin ? () => undefined : attempt.pinning.observe(hostname, (o) => { observed = o; });
  try {
    const redeemed = await redeemPairingCode(request, attempt.fetch);
    return { ok: true, token: redeemed.token, fetch: attempt.fetch };
  } catch (error) {
    const candidate = observed?.errorCode === ERR_CERT_AUTHORITY_INVALID
      ? issuerPinForConfirmation({ hostname, pems: observed.pems })
      : null;
    if (candidate) {
      return {
        ok: false,
        confirmCaPin: candidate,
        fingerprint: pinFingerprint(candidate),
        error: posText("เซิร์ฟเวอร์ในร้านใช้ใบรับรองของร้านเอง เทียบรหัสกุญแจด้านล่างกับหน้าจอจับคู่ในระบบหลังบ้านก่อนเชื่อมต่อ"),
      };
    }
    recordConnectionDiagnostic({ action: "desktop.pairing.failed", code: connectionFailureCode(error),
      httpStatus: error?.status, durationMs: Date.now() - startedAt,
      outcome: "read_failed", serverResponded: error?.status > 0 }, { serverUrl: request.serverUrl, token: "" });
    return {
      ok: false,
      error: error?.userMessage ?? posText("เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ กรุณาตรวจ URL อินเทอร์เน็ต และใบรับรอง HTTPS"),
    };
  } finally {
    stopObserving();
  }
}

async function verifyPairing(pairing, fetcher) {
  const startedAt = Date.now();
  try {
    const session = await probePairingServer(pairing, 5_000, fetcher);
    verifiedConnection = { targetKey: pairingTargetKey(pairing), deviceId: session.device.id };
    return { ok: true, deviceId: session.device.id };
  } catch (error) {
    recordConnectionDiagnostic({ action: "desktop.pairing.failed", code: connectionFailureCode(error),
      route: "/api/pos/session", httpStatus: error?.status, durationMs: Date.now() - startedAt,
      correlationId: error?.attemptId, outcome: "read_failed", serverResponded: error?.serverResponded === true }, pairing);
    return { ok: false, rejected: error?.status === 401 || error?.status === 403,
      error: error?.userMessage ?? posText("เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ กรุณาตรวจ URL อินเทอร์เน็ต และใบรับรอง HTTPS") };
  }
}

function finishUnpairNavigation(request = pendingUnpair) {
  if (!request || pendingUnpair !== request) return;
  clearTimeout(request.timer);
  pendingUnpair = null;
  if (request.window !== mainWindow || request.window.isDestroyed() || activePairing) return;
  void showSetup(request.window).catch(() => console.error("Unable to open setup after unpairing"));
}

let languageStore;
async function changeAppLanguage(value) {
  if ((value !== 'th' && value !== 'en') || !languageStore) return { ok: false };
  try {
    await languageStore.write(value);
    applyAppLanguage(value);
    installApplicationMenu();
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('bms-pos:language-changed', value);
    return { ok: true };
  } catch { return { ok: false }; }
}

function registerIpc() {
  const languageCaller = (event) => isSetupFrame(event) || isStartupFrame(event) || isPairedCashierFrame(event);
  ipcMain.handle('bms-pos:get-language', (event) => languageCaller(event) ? getAppLanguage() : null);
  ipcMain.handle('bms-pos:set-language', (event, value) => languageCaller(event)
    ? changeAppLanguage(value) : { ok: false });
  ipcMain.handle("bms-pos:get-diagnostic-summary", async event => {
    if (!languageCaller(event)) return null;
    return connectionJournal.summary();
  });
  ipcMain.handle("bms-pos:export-diagnostics", async event => {
    if (!languageCaller(event)) return { ok: false };
    const selected = await dialog.showSaveDialog(mainWindow, {
      title: "Export BMS POS diagnostics",
      defaultPath: `bms-pos-diagnostics-${new Date().toISOString().slice(0, 10)}.json`,
      filters: [{ name: "JSON", extensions: ["json"] }],
    });
    if (selected.canceled || !selected.filePath) return { ok: false, cancelled: true };
    try {
      const result = await connectionJournal.exportTo(selected.filePath);
      return { ok: true, ...result };
    } catch { return { ok: false, error: posText("ส่งออกข้อมูลตรวจสอบไม่สำเร็จ กรุณาเลือกที่จัดเก็บอื่น") }; }
  });
  ipcMain.handle("bms-pos:record-diagnostic", async (event, fields) => {
    if (!isPairedCashierFrame(event)) return { ok: false };
    const result = recordConnectionDiagnostic(fields);
    return { ok: true, ...result };
  });
  const isPrinterCaller = (event) => isReceiptPrinterCaller(event, mainWindow, activePairing?.serverUrl);
  ipcMain.handle("bms-pos:get-printer-state", async (event) => {
    if (!isPrinterCaller(event)) return null;
    return printerState();
  });
  ipcMain.handle("bms-pos:set-printer-config", async (event, input) => {
    if (!isPrinterCaller(event)) return { ok: false, error: posText("ไม่มีสิทธิ์ตั้งค่าเครื่องพิมพ์") };
    if (printerOperationBusy) return { ok: false, error: posText("กำลังใช้เครื่องพิมพ์ กรุณารอสักครู่") };
    printerOperationBusy = true;
    const pairing = activePairing;
    try {
      if (![58, 80].includes(input?.paperWidth)) throw new Error(posText("ขนาดกระดาษไม่ถูกต้อง"));
      const next = normalizePrinterConfig(input);
      const { printers } = await printerState();
      if (activePairing !== pairing || !isPrinterCaller(event)) throw new Error(posText("หน้าขายเปลี่ยนแล้ว กรุณาลองใหม่"));
      if (!next.deviceName || !printers.some((printer) => printer.name === next.deviceName)) {
        throw new Error(posText("ไม่พบเครื่องพิมพ์ที่เลือก"));
      }
      if (next.deviceName !== printerConfig.deviceName || next.paperWidth !== printerConfig.paperWidth) {
        next.tested = false;
        await savePrinterConfig(next);
        printerProblem = "";
        pendingPrinterTest = null;
      }
      return { ok: true, state: await printerState() };
    } catch (error) {
      return { ok: false, error: error?.message || posText("บันทึกเครื่องพิมพ์ไม่สำเร็จ") };
    } finally { printerOperationBusy = false; }
  });
  const printKitchen = async (job, options, authorized) => {
    const pairing = activePairing;
    const startedAt = Date.now();
    const result = await printDesktopKitchenTicket(job, options, authorized);
    if (activePairing === pairing) reportPrintResult("kitchen", result, Date.now() - startedAt);
    return result;
  };
  const runPrinterJob = async (event, testPage) => {
    if (printerOperationBusy) return { ok: false, error: posText("กำลังใช้เครื่องพิมพ์ กรุณารอสักครู่") };
    printerOperationBusy = true;
    const pairing = activePairing;
    const startedAt = Date.now();
    try {
      const state = await printerState();
      if (!(testPage ? state.canTest : state.canPrint)) {
        reportPrintResult("receipt", { ok: false, printCode: printBlockCode(state) });
        return { ok: false, error: state.message };
      }
      pendingPrinterTest = null;
      const result = await printDesktopReceipt(event.sender, testPage, () => activePairing === pairing && isPrinterCaller(event));
      if (activePairing === pairing) reportPrintResult("receipt", result, Date.now() - startedAt);
      if (!result.ok) printerProblem = result.error;
      else if (testPage) pendingPrinterTest = printerConfig;
      return result;
    } catch {
      reportPrintResult("receipt", { ok: false, printCode: "POS_PRINT_FAILED" }, Date.now() - startedAt);
      printerProblem = posText("ตรวจสอบเครื่องพิมพ์ไม่สำเร็จ กรุณาตรวจสอบและพิมพ์ทดสอบอีกครั้ง");
      return { ok: false, error: printerProblem };
    }
    finally { printerOperationBusy = false; }
  };
  ipcMain.handle("bms-pos:print-receipt", async (event) => {
    if (!isPrinterCaller(event)) return { ok: false, error: posText("ไม่มีสิทธิ์พิมพ์ใบเสร็จ") };
    return runPrinterJob(event, false);
  });
  ipcMain.handle("bms-pos:test-receipt-printer", async (event) => {
    if (!isPrinterCaller(event)) return { ok: false, error: posText("ไม่มีสิทธิ์พิมพ์ทดสอบ") };
    return runPrinterJob(event, true);
  });
  ipcMain.handle("bms-pos:confirm-printer-test", async (event, printed) => {
    if (!isPrinterCaller(event) || printerOperationBusy || !pendingPrinterTest || pendingPrinterTest !== printerConfig
      || typeof printed !== "boolean") return { ok: false, error: posText("กรุณาพิมพ์ทดสอบก่อนยืนยัน") };
    printerOperationBusy = true;
    try {
      await savePrinterConfig({ ...printerConfig, tested: printed });
      pendingPrinterTest = null;
      printerProblem = printed ? "" : posText("กระดาษทดสอบไม่ออกหรือไม่ถูกต้อง ตรวจเครื่องและคิวพิมพ์ แล้วทดสอบใหม่");
      return { ok: true };
    } catch { return { ok: false, error: posText("บันทึกผลทดสอบไม่สำเร็จ") }; }
    finally { printerOperationBusy = false; }
  });
  ipcMain.handle("bms-pos:get-kitchen-printer-state", async (event) => {
    if (!isPrinterCaller(event)) return null;
    const printers = await installedPrinters();
    return {
      ...normalizeKitchenPrinterConfig(kitchenPrinterConfig),
      printers: printers.map(({ name, displayName, isDefault }) => ({ name, displayName, isDefault })),
    };
  });
  ipcMain.handle("bms-pos:set-kitchen-printer-config", async (event, input) => {
    if (!isPrinterCaller(event)) return { ok: false, error: posText("ไม่มีสิทธิ์ตั้งค่าเครื่องพิมพ์ครัว") };
    if (kitchenConfigBusy) return { ok: false, error: posText("กำลังบันทึกเครื่องพิมพ์ครัว กรุณารอสักครู่") };
    kitchenConfigBusy = true;
    const pairing = activePairing;
    try {
      const next = normalizeKitchenPrinterConfig(input);
      const keys = new Set();
      for (const route of next.routes) {
        if (keys.has(route.stationKey)) throw new Error(posText("สถานีครัวซ้ำกัน"));
        keys.add(route.stationKey);
      }
      const printers = await installedPrinters();
      if (activePairing !== pairing || !isPrinterCaller(event)) throw new Error(posText("หน้าขายเปลี่ยนแล้ว กรุณาลองใหม่"));
      if (next.routes.some((route) => !printers.some((printer) => printer.name === route.deviceName))) {
        throw new Error(posText("ไม่พบเครื่องพิมพ์ที่เลือก"));
      }
      await saveKitchenPrinterConfig(next);
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error?.message || posText("บันทึกเครื่องพิมพ์ครัวไม่สำเร็จ") };
    } finally { kitchenConfigBusy = false; }
  });
  ipcMain.handle("bms-pos:test-kitchen-printer", async (event, stationKey) => {
    if (!isPrinterCaller(event)) return { ok: false, error: posText("ไม่มีสิทธิ์พิมพ์ทดสอบ") };
    const route = normalizeKitchenPrinterConfig(kitchenPrinterConfig).routes.find((item) => item.stationKey === stationKey);
    if (!route) return { ok: false, error: posText("ไม่พบสถานีที่ตั้งค่าไว้") };
    const pairing = activePairing;
    return printKitchen({
      jobId: `test:${route.stationKey}:${Date.now()}`,
      stationId: route.stationKey.startsWith("id:") ? route.stationKey.slice(3) : null,
      stationName: route.stationName || (route.stationKey.startsWith("name:") ? route.stationKey.slice(5) : posText("สถานีทดสอบ")),
      label: "TEST KITCHEN",
      createdAt: new Date().toISOString(),
      items: [{ name: "ทดสอบภาษาไทย / Print test", qty: 1, modifiers: ["A", "B"], note: posText("ไม่ใช่ออเดอร์จริง") }],
    }, { retry: true }, () => activePairing === pairing && isPrinterCaller(event));
  });
  ipcMain.handle("bms-pos:print-kitchen-ticket", async (event, input, options) => {
    if (!isPrinterCaller(event)) return { ok: false, error: posText("ไม่มีสิทธิ์พิมพ์ใบงานครัว") };
    const pairing = activePairing;
    return printKitchen(input, { auto: options?.auto === true, retry: options?.retry === true },
      () => activePairing === pairing && isPrinterCaller(event));
  });
  ipcMain.on("bms-pos:refresh-data-result", (event, result) => {
    if (!isPairedCashierFrame(event) || !pendingRefreshRequest) return;
    if (Number(result?.requestId) !== pendingRefreshRequest.requestId) return;
    clearTimeout(pendingRefreshRequest.timer);
    pendingRefreshRequest = null;
    if (!result?.handled) reloadMainApplication();
  });
  ipcMain.handle("bms-pos:request-operational-attention", async (event) => {
    if (!isPairedCashierFrame(event) || !mainWindow || mainWindow.isDestroyed()) return { ok: false };
    // A foreground event is already visible in-page and must not consume the cooldown for a
    // different event that arrives just after the cashier minimizes the window.
    if (mainWindow.isFocused()) return { ok: true, focused: true };
    const now = Date.now();
    if (now - lastOperationalAttentionAt < OPERATIONAL_ATTENTION_COOLDOWN_MS) return { ok: true, throttled: true };
    lastOperationalAttentionAt = now;
    mainWindow.flashFrame(true);
    if (Notification.isSupported()) {
      const notification = new Notification({
        title: "BMS POS+",
        // This may be a new acceptance, hand-off, deadline or recovery task. Keep the
        // lock-screen copy generic but accurate for every transition.
        body: posText("มีงานออร์เดอร์รอดำเนินการ"),
        silent: true,
      });
      // Keep the object alive until the OS closes it; otherwise some Linux notification
      // implementations can collect a locally scoped Notification before its click handler runs.
      operationalNotifications.add(notification);
      notification.once("close", () => operationalNotifications.delete(notification));
      notification.on("click", () => {
        if (!mainWindow || mainWindow.isDestroyed()) return;
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.show();
        mainWindow.focus();
        notification.close();
      });
      notification.show();
    }
    return { ok: true };
  });
  ipcMain.handle("bms-pos:pair", async (event, input) => {
    if (!isSetupFrame(event)) return { ok: false, error: posText("หน้าต่างนี้ไม่มีสิทธิ์จับคู่เครื่อง") };
    if (pairingInProgress) return { ok: false, error: posText("กำลังตรวจการจับคู่ กรุณารอสักครู่") };
    const storage = currentSecureStorageStatus();
    if (!storage.ok) return { ok: false, error: storage.error };
    const codeRequest = parsePairingCodeInput({
      serverUrl: input?.serverUrl, pairingInput: input?.pairingInput, confirmedCaPin: input?.confirmedCaPin,
    });
    if (codeRequest && !codeRequest.ok) return codeRequest;
    const tokenRequest = codeRequest ? null : parsePairingInput({ serverUrl: input?.serverUrl, pairingInput: input?.pairingInput });
    if (tokenRequest && !tokenRequest.ok) return tokenRequest;
    pairingInProgress = true;
    const revision = ++pairingRevision;
    const current = () => pairingRevision === revision && isSetupFrame(event);
    pairingRestoreRequest++;
    try {
      let parsed = tokenRequest;
      let verifyFetch;
      if (codeRequest) {
        const redeemed = await redeemPairingCodeWithTrust(codeRequest);
        if (!redeemed.ok) return redeemed;
        parsed = { serverUrl: codeRequest.serverUrl, token: redeemed.token, caPin: codeRequest.caPin };
        verifyFetch = redeemed.fetch;
      }
      const verified = await verifyPairing(parsed, verifyFetch);
      // The server issued this token a moment ago: the code is spent and the register's previous token
      // is dead. An unanswered check must not throw away the only token that works, so it is saved
      // and the normal start-up recovery keeps trying. Only a definite refusal stops here.
      if (!verified.ok && (!codeRequest || verified.rejected)) return { ok: false, error: verified.error };
      if (!current()) return { ok: false, error: posText("หน้าจอจับคู่เปลี่ยนแล้ว กรุณาลองใหม่") };
      await writePairing(parsed, current);
      // A rename already in progress may finish after window closure. Its durable credential
      // is valid for the next restore, but the old frame must not navigate a replacement window.
      if (!current()) return { ok: true };
      activePairing = { serverUrl: parsed.serverUrl, token: parsed.token, caPin: parsed.caPin ?? null, posEntryPath: null };
      if (applyPairingPin(activePairing)) {
        // Saved; the next launch restores it with clean verification caches.
        setTimeout(() => { app.relaunch(); app.quit(); }, 250);
        return { ok: true, restarting: true };
      }
      void flushConnectionDiagnostics();
      installApplicationMenu();
      void startPosNavigation();
      return { ok: true };
    } catch {
      return { ok: false, error: posText("บันทึกการจับคู่แบบเข้ารหัสไม่สำเร็จ") };
    } finally { pairingInProgress = false; }
  });

  ipcMain.handle("bms-pos:get-device-token", async (event) => {
    // Only a window's own top-level POS page, never an embedded frame of it.
    if (!isPairedPosFrame(event) || event.senderFrame !== event.sender.mainFrame) return null;
    return activePairing?.token ?? null;
  });

  ipcMain.handle("bms-pos:open-admin", async (event) => {
    if (!isPairedPosFrame(event)) return { ok: false };
    return { ok: openAdminBackoffice() };
  });

  ipcMain.handle("bms-pos:setup-admin-target", async (event) => {
    if (!isSetupFrame(event)) return null;
    return { kind: await setupAdminTarget() };
  });

  // The setup screen's "no pairing link yet?" shortcut: the local Retail Local back office when this
  // machine runs one, otherwise the cloud BMS login. Only the setup frame may ask.
  ipcMain.handle("bms-pos:open-setup-admin", async (event) => {
    if (!isSetupFrame(event)) return { ok: false, error: posText("หน้าต่างนี้ไม่มีสิทธิ์เปิดระบบหลังบ้าน") };
    const kind = await setupAdminTarget();
    if (kind === "cloud") {
      await shell.openExternal(cloudAdminUrl());
      return { ok: true, kind };
    }
    try {
      return { ok: await openInstalledLocalAdmin(), kind, serverUrl: MANAGED_LOCAL_SERVER_URL };
    } catch (error) {
      return {
        ok: false,
        kind,
        error: error?.userMessage
          ?? posText("เปิดระบบหลังบ้านบนเครื่องนี้ไม่สำเร็จ กรุณาตรวจสอบการติดตั้ง Retail Local Server"),
      };
    }
  });

  ipcMain.handle("bms-pos:retry-startup", async (event) => {
    if (!isStartupFrame(event)) return { ok: false };
    if (activePairing) retryStartupFromRecovery();
    else await restoreSavedPairing();
    return { ok: true };
  });

  ipcMain.handle("bms-pos:change-server", async (event) => {
    if (!isStartupFrame(event)) return { ok: false };
    const targetWindow = mainWindow;
    const result = await removePairing();
    if (result.ok && targetWindow === mainWindow) await showSetup(targetWindow);
    return result;
  });

  ipcMain.handle("bms-pos:get-storage-namespace", async (event) => {
    if (!isPairedPosFrame(event) || !activePairing) return null;
    return createHash("sha256").update(activePairing.token).digest("hex").slice(0, 16);
  });

  ipcMain.handle("bms-pos:unpair", async (event, options) => {
    if (!isPairedCashierFrame(event)) return { ok: false };
    const targetWindow = mainWindow;
    const result = await removePairing();
    if (result.ok && targetWindow === mainWindow) {
      if (options?.deferSetup === true) {
        // Acknowledge durable removal first so the renderer can clear operator/drafts before unload.
        const request = { window: targetWindow, frame: event.senderFrame, timer: null };
        pendingUnpair = request;
        request.timer = setTimeout(() => finishUnpairNavigation(request), 5_000);
      } else await showSetup(targetWindow); // Compatibility with older web/preload clients.
    }
    return result;
  });

  ipcMain.handle("bms-pos:complete-unpair", async (event) => {
    const request = pendingUnpair;
    if (!request || request.window !== mainWindow || request.window.isDestroyed()
      || event.sender !== request.window.webContents || event.senderFrame !== request.frame) return { ok: false };
    finishUnpairNavigation(request);
    return { ok: true };
  });

  ipcMain.handle("bms-pos:app-info", async (event) => {
    // Read-only build/runtime metadata is useful both before pairing and from the in-app About
    // dialog. Keep the same strict frame allow-list as every credential-adjacent bridge method.
    if (!isSetupFrame(event) && !isPairedPosFrame(event)) return null;
    const storage = currentSecureStorageStatus();
    return {
      version: app.getVersion(),
      platform: process.platform,
      arch: process.arch,
      clientLabel: platformClientLabel(process.platform),
      securityNote: platformSecurityNote(process.platform),
      secureStorageReady: storage.ok,
      secureStorageError: storage.ok ? null : storage.error,
      secureStorageBackend: storage.backend,
    };
  });

  ipcMain.handle("bms-pos:get-customer-display-state", async (event) => {
    if (!isPairedCashierFrame(event)) return null;
    return currentCustomerDisplayState();
  });

  ipcMain.handle("bms-pos:set-customer-display-config", async (event, input) => {
    if (!isPairedCashierFrame(event)) return { ok: false, error: posText("หน้าต่างนี้ไม่มีสิทธิ์ตั้งค่าจอลูกค้า") };
    if (managedDisplayOperationBusy) return { ok: false, error: posText("กำลังบันทึกการตั้งค่าจอ กรุณารอสักครู่") };
    const next = normalizeCustomerDisplayConfig(input);
    if (input?.mode !== next.mode) return { ok: false, error: posText("รูปแบบการตั้งค่าจอลูกค้าไม่ถูกต้อง") };
    const queueState = currentQueueDisplayState();
    if (next.mode === "selected" && queueDisplayConfig.mode !== "off"
      && (queueState.activeDisplayIds.includes(next.targetDisplayId)
        || queueDisplayConfig.targetDisplayIds.includes(next.targetDisplayId))) {
      return { ok: false, error: posText("จอนี้กำลังใช้เป็นจอเรียกคิว กรุณาเลือกคนละจอ") };
    }
    if (next.mode === "selected") {
      const cashierId = String(cashierDisplay().id);
      const selected = screen.getAllDisplays().find((display) => String(display.id) === next.targetDisplayId);
      if (!selected) return { ok: false, error: posText("ไม่พบจอที่เลือก กรุณาตรวจสายจอแล้วลองใหม่") };
      if (String(selected.id) === cashierId) return { ok: false, error: posText("จอหลักกำลังใช้เป็นจอแคชเชียร์ กรุณาเลือกจออื่น") };
    }
    managedDisplayOperationBusy = true;
    try {
      await writeCustomerDisplayConfig(next);
      if (customerDisplayWindowKind === "preview") closeCustomerDisplayWindow();
      customerDisplayConfig = next;
      reconcileCustomerDisplay();
      reconcileQueueDisplay();
      return { ok: true, state: currentCustomerDisplayState() };
    } catch {
      return { ok: false, error: posText("บันทึกการตั้งค่าจอลูกค้าไม่สำเร็จ") };
    } finally { managedDisplayOperationBusy = false; }
  });

  ipcMain.handle("bms-pos:open-customer-display-preview", async (event) => {
    if (!isPairedCashierFrame(event)) return { ok: false, error: posText("หน้าต่างนี้ไม่มีสิทธิ์เปิดตัวอย่างจอลูกค้า") };
    if (customerDisplayWindow && !customerDisplayWindow.isDestroyed() && customerDisplayWindowKind !== "preview") {
      return { ok: false, error: posText("จอลูกค้าจริงกำลังเปิดอยู่แล้ว กรุณาใช้จอนั้นหรือปิดการตั้งค่าจอก่อน") };
    }
    try {
      createCustomerDisplayWindow(cashierDisplay(), "preview");
      broadcastCustomerDisplayState();
      return { ok: true, state: currentCustomerDisplayState() };
    } catch {
      return { ok: false, error: posText("เปิดหน้าต่างทดสอบจอลูกค้าไม่สำเร็จ") };
    }
  });

  ipcMain.handle("bms-pos:close-customer-display-preview", async (event) => {
    if (!isPairedCashierFrame(event)) return { ok: false, error: posText("หน้าต่างนี้ไม่มีสิทธิ์ปิดตัวอย่างจอลูกค้า") };
    if (customerDisplayWindowKind === "preview") closeCustomerDisplayWindow();
    broadcastCustomerDisplayState();
    return { ok: true, state: currentCustomerDisplayState() };
  });

  ipcMain.handle("bms-pos:identify-displays", async (event) => {
    if (!isPairedCashierFrame(event)) return { ok: false };
    identifyDisplays();
    return { ok: true };
  });

  ipcMain.handle("bms-pos:set-external-display-role", async (event, input) => {
    if (!isPairedCashierFrame(event)) {
      return { ok: false, error: posText("หน้าต่างนี้ไม่มีสิทธิ์ตั้งค่าจอภายนอก") };
    }
    if (managedDisplayOperationBusy) return { ok: false, error: posText("กำลังบันทึกการตั้งค่าจอ กรุณารอสักครู่") };
    if (input?.role !== "customer" && input?.role !== "queue") {
      return { ok: false, error: posText("ประเภทจอภายนอกไม่ถูกต้อง") };
    }
    const normalize = input.role === "customer"
      ? normalizeCustomerDisplayConfig
      : normalizeQueueDisplayConfig;
    const requested = normalize(input);
    if (input?.mode !== requested.mode) {
      return { ok: false, error: posText("รูปแบบการตั้งค่าจอภายนอกไม่ถูกต้อง") };
    }

    const displays = screen.getAllDisplays();
    const cashierId = String(cashierDisplay().id);
    const externalDisplays = displays.filter((display) => String(display.id) !== cashierId);
    if (requested.mode === "selected") {
      const selected = externalDisplays.find((display) => String(display.id) === requested.targetDisplayId);
      if (!selected) return { ok: false, error: posText("ไม่พบจอที่เลือก กรุณาตรวจสายจอแล้วลองใหม่") };
    }

    const previousCustomer = customerDisplayConfig;
    const previousQueue = queueDisplayConfig;
    let nextCustomer = input.role === "customer" ? requested : previousCustomer;
    let nextQueue = input.role === "queue" ? requested : previousQueue;

    if (requested.mode !== "off") {
      if (input.role === "customer") {
        const desired = selectCustomerDisplay(displays, cashierId, nextCustomer);
        // Customer display has first choice in the legacy selection policy. Make that hand-off
        // explicit so a queue window is closed before the customer window takes the same screen.
        if (externalDisplays.length <= 1) {
          nextQueue = normalizeQueueDisplayConfig({ mode: "off" });
        } else if (nextQueue.mode === "selected" && desired
          && nextQueue.targetDisplayIds.includes(String(desired.id))) {
          const remaining = nextQueue.targetDisplayIds.filter((id) => id !== String(desired.id));
          nextQueue = normalizeQueueDisplayConfig(remaining.length
            ? { ...nextQueue, targetDisplayIds: remaining }
            : { mode: "off" });
        }
      } else {
        const customerTarget = selectCustomerDisplay(displays, cashierId, nextCustomer);
        const requestedRawTargets = selectQueueDisplays(displays, cashierId, null, nextQueue);
        // Auto mode can use a second free external monitor. Selected mode, or a machine with only
        // one external monitor, means the operator explicitly chose queue instead of customer.
        if (externalDisplays.length <= 1
          || (requested.mode === "selected" && customerTarget
            && requestedRawTargets.some((display) => String(customerTarget.id) === String(display.id)))) {
          nextCustomer = normalizeCustomerDisplayConfig({ mode: "off" });
        }
      }
    }

    managedDisplayOperationBusy = true;
    try {
      await writeManagedDisplayConfigs(nextCustomer, nextQueue, previousCustomer, previousQueue);
      if (customerDisplayWindowKind === "preview") closeCustomerDisplayWindow();
      closeQueuePreviewWindow();
      customerDisplayConfig = nextCustomer;
      queueDisplayConfig = nextQueue;
      // Reconcile in ownership order. Customer has first choice; queue takes another free display.
      reconcileCustomerDisplay();
      reconcileQueueDisplay();
      return { ok: true, state: currentManagedDisplayState() };
    } catch {
      return { ok: false, error: posText("บันทึกการตั้งค่าจอภายนอกไม่สำเร็จ") };
    } finally { managedDisplayOperationBusy = false; }
  });

  ipcMain.handle("bms-pos:get-queue-display-state", async (event) => {
    if (!isPairedCashierFrame(event)) return null;
    return currentQueueDisplayState();
  });

  ipcMain.handle("bms-pos:get-queue-window-presentation", async (event) => {
    return queueWindowPresentationForEvent(event);
  });

  ipcMain.handle("bms-pos:get-queue-window-fullscreen", (event) => {
    const window = managedQueueWindowForEvent(event);
    return window ? queueWindowFullscreenState(window) : null;
  });
  ipcMain.handle("bms-pos:set-queue-window-fullscreen", async (event, desired) => {
    const window = managedQueueWindowForEvent(event);
    if (!window || typeof desired !== "boolean") return { ok: false, fullscreen: false };
    try {
      if (queueWindowFullscreenState(window) !== desired) {
        if (process.platform === "darwin") {
          window.setSimpleFullScreen(desired);
          await waitForQueueWindowState(window, desired);
        } else {
          const changed = waitForQueueWindowFullscreen(window, desired);
          window.setFullScreen(desired);
          await changed;
        }
      }
      const fullscreen = queueWindowFullscreenState(window);
      broadcastQueueWindowFullscreen(window);
      if (!fullscreen && !desired) {
        const display = screen.getAllDisplays().find((item) => String(item.id) === String(queueWindowPresentationForEvent(event)?.displayId));
        if (display) {
          try { window.setBounds(displayUsableBounds(display)); }
          catch (error) { console.warn("Queue display windowed bounds could not be restored", error?.message); }
        }
      }
      if (fullscreen !== desired) console.error("Queue display fullscreen state mismatch", {
        requested: desired, fullscreen, native: window.isFullScreen(),
        simple: process.platform === "darwin" ? window.isSimpleFullScreen() : false,
        focused: window.isFocused(), resizable: window.isResizable(), maximizable: window.isMaximizable(),
      });
      return { ok: fullscreen === desired, fullscreen };
    } catch (error) {
      console.error("Queue display fullscreen change failed", { name: error?.name, message: error?.message });
      return { ok: false, fullscreen: queueWindowFullscreenState(window) };
    }
  });

  ipcMain.handle("bms-pos:set-queue-display-config", async (event, input) => {
    if (!isPairedCashierFrame(event)) return { ok: false, error: posText("หน้าต่างนี้ไม่มีสิทธิ์ตั้งค่าจอเรียกคิว") };
    if (managedDisplayOperationBusy) return { ok: false, error: posText("กำลังบันทึกการตั้งค่าจอ กรุณารอสักครู่") };
    const next = normalizeQueueDisplayConfig(input);
    if (input?.mode !== next.mode) return { ok: false, error: posText("รูปแบบการตั้งค่าจอเรียกคิวไม่ถูกต้อง") };
    if (next.mode === "selected") {
      const selected = screen.getAllDisplays().find((display) => String(display.id) === next.targetDisplayId);
      if (selected && String(selected.id) === String(cashierDisplay().id)) {
        return { ok: false, error: posText("จอแคชเชียร์ใช้เป็นจอเรียกคิวไม่ได้") };
      }
      if (next.targetDisplayId === customerDisplayTargetId()) {
        return { ok: false, error: posText("จอนี้กำลังใช้เป็นจอลูกค้า กรุณาเลือกคนละจอ") };
      }
    }
    managedDisplayOperationBusy = true;
    try {
      await writeQueueDisplayConfig(next);
      closeQueuePreviewWindow();
      queueDisplayConfig = next;
      reconcileQueueDisplay();
      return { ok: true, state: currentQueueDisplayState() };
    } catch {
      return { ok: false, error: posText("บันทึกการตั้งค่าจอเรียกคิวไม่สำเร็จ") };
    } finally { managedDisplayOperationBusy = false; }
  });

  ipcMain.handle("bms-pos:set-queue-displays-config", async (event, input) => {
    if (!isPairedCashierFrame(event)) return { ok: false, error: posText("หน้าต่างนี้ไม่มีสิทธิ์ตั้งค่าจอเรียกคิว") };
    if (managedDisplayOperationBusy) return { ok: false, error: posText("กำลังบันทึกการตั้งค่าจอ กรุณารอสักครู่") };
    const next = normalizeQueueDisplayConfig(input);
    if (input?.mode !== next.mode) return { ok: false, error: posText("รูปแบบการตั้งค่าจอเรียกคิวไม่ถูกต้อง") };
    const displays = screen.getAllDisplays();
    const cashierId = String(cashierDisplay().id);
    const customerId = customerDisplayTargetId(displays);
    const freeExternalCount = displays.filter((display) =>
      String(display.id) !== cashierId && String(display.id) !== customerId).length;
    const waitingCount = queueDisplayConfig.mode === "auto" ? queueDisplayConfig.displayCount : 0;
    if (next.mode === "auto" && (!Number.isInteger(input?.displayCount)
      || input.displayCount < 1 || input.displayCount > Math.min(MAX_QUEUE_DISPLAYS,
        Math.max(1, freeExternalCount, waitingCount)))) {
      return { ok: false, error: posText("จำนวนจอเรียกคิวไม่ถูกต้อง") };
    }
    if (next.mode === "selected") {
      const ids = input?.targetDisplayIds;
      if (!Array.isArray(ids) || ids.length < 1 || ids.length > MAX_QUEUE_DISPLAYS
        || ids.some((id) => typeof id !== "string" || !id.trim() || id !== id.trim())
        || new Set(ids).size !== ids.length) {
        return { ok: false, error: posText("รายการจอเรียกคิวไม่ถูกต้อง") };
      }
      const cashierId = String(cashierDisplay().id);
      const connected = new Set(screen.getAllDisplays().map((display) => String(display.id)));
      if (ids.some((id) => id === cashierId
        || (!connected.has(id) && !queueDisplayConfig.targetDisplayIds.includes(id)))) {
        return { ok: false, error: posText("ไม่พบจอที่เลือก กรุณาตรวจสายจอแล้วลองใหม่") };
      }
    }
    if (input?.audioDisplayId != null && (typeof input.audioDisplayId !== "string"
      || !input.audioDisplayId.trim() || input.audioDisplayId !== input.audioDisplayId.trim())) {
      return { ok: false, error: posText("จอประกาศเสียงไม่ถูกต้อง") };
    }
    if (input?.audioDisplayId && next.mode === "selected"
      && !next.targetDisplayIds.includes(input.audioDisplayId)) {
      return { ok: false, error: posText("จอประกาศเสียงต้องอยู่ในรายการจอคิว") };
    }
    if (next.audioDisplayId && next.mode === "auto"
      && !selectQueueDisplays(screen.getAllDisplays(), cashierDisplay().id,
        customerDisplayTargetId(), next).some((display) => String(display.id) === next.audioDisplayId)
      && next.audioDisplayId !== queueDisplayConfig.audioDisplayId) {
      return { ok: false, error: posText("ไม่พบจอประกาศเสียง") };
    }
    const previousCustomer = customerDisplayConfig;
    const previousQueue = queueDisplayConfig;
    let nextCustomer = previousCustomer;
    if (queueClaimsCustomerDisplay(screen.getAllDisplays(), cashierDisplay().id, previousCustomer, next)) {
      nextCustomer = normalizeCustomerDisplayConfig({ mode: "off" });
    }
    managedDisplayOperationBusy = true;
    try {
      await writeManagedDisplayConfigs(nextCustomer, next, previousCustomer, previousQueue);
      customerDisplayConfig = nextCustomer;
      queueDisplayConfig = next;
      reconcileCustomerDisplay();
      reconcileQueueDisplay();
      return { ok: true, state: currentManagedDisplayState() };
    } catch {
      return { ok: false, error: posText("บันทึกการตั้งค่าจอเรียกคิวไม่สำเร็จ") };
    } finally { managedDisplayOperationBusy = false; }
  });

  ipcMain.handle("bms-pos:open-queue-display-preview", async (event) => {
    if (!isPairedCashierFrame(event)) return { ok: false, error: posText("หน้าต่างนี้ไม่มีสิทธิ์เปิดตัวอย่างจอเรียกคิว") };
    try {
      createQueueDisplayWindow(cashierDisplay(), "preview");
      broadcastQueueDisplayState();
      return { ok: true, state: currentQueueDisplayState() };
    } catch {
      return { ok: false, error: posText("เปิดหน้าต่างทดสอบจอเรียกคิวไม่สำเร็จ") };
    }
  });

  ipcMain.handle("bms-pos:close-queue-display-preview", async (event) => {
    if (!isPairedCashierFrame(event)) return { ok: false, error: posText("หน้าต่างนี้ไม่มีสิทธิ์ปิดตัวอย่างจอเรียกคิว") };
    closeQueuePreviewWindow();
    broadcastQueueDisplayState();
    return { ok: true, state: currentQueueDisplayState() };
  });
}

function reopenMainWindow() {
  if (!app.isReady()) return;
  // A manual/print window may remain after the cashier closes. It is not the register.
  if (!mainWindow || mainWindow.isDestroyed()) {
    // Electron can report a destroyed window before its `closed` callback runs. Do not let
    // navigation or refresh work owned by that window hold the replacement on a blank page.
    if (pendingRefreshRequest) clearTimeout(pendingRefreshRequest.timer);
    pendingRefreshRequest = null;
    startupNavigation = null;
    mainLoadRecovery = null;
    mainWindow = createMainWindow();
    void (activePairing ? startPosNavigation() : restoreSavedPairing());
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

const singleInstance = app.requestSingleInstanceLock();
if (!singleInstance) {
  app.quit();
} else {
  app.on("second-instance", reopenMainWindow);

  app.whenReady().then(async () => {
    app.setAppUserModelId("com.bms.pos.desktop");
    app.on("web-contents-created", (_event, webContents) => {
      installFixedZoomPolicy(webContents);
    });
    languageStore = createLanguageStore(app.getPath('userData'));
    applyAppLanguage(await languageStore.read());
    registerIpc();
    installCertificatePinning();
    mainWindow = createMainWindow();
    customerDisplayConfig = await readCustomerDisplayConfig();
    queueDisplayConfig = await readQueueDisplayConfig();
    try {
      printerConfig = normalizePrinterConfig(JSON.parse(await readFile(printerConfigPath(), "utf8")));
    } catch (error) {
      if (error?.code !== "ENOENT") console.error("Unable to read receipt printer configuration");
    }
    try {
      kitchenPrinterConfig = normalizeKitchenPrinterConfig(JSON.parse(await readFile(kitchenPrinterConfigPath(), "utf8")));
    } catch (error) {
      if (error?.code !== "ENOENT") console.error("Unable to read kitchen printer configuration");
    }
    try {
      const value = JSON.parse(await readFile(kitchenPrintJournalPath(), "utf8"));
      kitchenPrintJournal = value && typeof value === "object" && !Array.isArray(value) ? value : {};
    } catch (error) {
      if (error?.code !== "ENOENT") console.error("Unable to read kitchen print journal");
    }
    launchAtLoginEnabled = await launchAtLogin.initialize().catch((error) => {
      console.error("Unable to apply launch-at-login default", error?.message ?? error);
      return false;
    });
    installApplicationMenu();
    await restoreSavedPairing();
    screen.on("display-added", scheduleCustomerDisplayReconcile);
    screen.on("display-removed", scheduleCustomerDisplayReconcile);
    screen.on("display-metrics-changed", scheduleCustomerDisplayReconcile);
  });

  app.on("activate", reopenMainWindow);

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
}
