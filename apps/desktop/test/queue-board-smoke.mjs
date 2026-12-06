import electronMain from "electron/main";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Pickup call screen (`/pos/queue-board`, `10.111`) inside the desktop shell.
 *
 * Renders the shipping page in a sandboxed Electron window with the REAL desktop preload, so the
 * device token arrives through `bmsDesktop.getDeviceToken()` exactly as in the paired app. A fake
 * board API stands in for the server and is changed between polls to drive the screen.
 */
const { app, BrowserWindow, ipcMain, screen } = electronMain;
app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required");
const here = path.dirname(fileURLToPath(import.meta.url));
const web = path.resolve(here, "../../web");
const { build } = createRequire(path.join(web, "package.json"))("esbuild");
const output = path.resolve(here, "../dist-smoke/queue-board");
const TOKEN = "FAKE-device-token";
const waitFor = (win, expression, ms = 15000) => win.webContents.executeJavaScript(`new Promise((resolve, reject) => {
  const until = Date.now() + ${ms};
  const tick = () => { if (${expression}) resolve(); else if (Date.now() > until) reject(new Error('Timeout: ' + ${JSON.stringify(expression)})); else setTimeout(tick, 40); }; tick();
})`);

const iso = (offsetMs = 0) => new Date(Date.now() + offsetMs).toISOString();
const entry = (label, status, calledAgoMs = null) => ({
  label, status,
  readyAt: status === "READY" ? iso(-(calledAgoMs ?? 0)) : null,
  calledAt: status === "READY" && calledAgoMs != null ? iso(-calledAgoMs) : null,
});

async function run() {
  await mkdir(output, { recursive: true });
  await build({ entryPoints: [path.join(here, "queue-board-fixture.tsx")], bundle: true,
    outfile: path.join(output, "board.js"), platform: "browser", jsx: "automatic",
    tsconfig: path.join(web, "tsconfig.json"), nodePaths: [path.join(web, "node_modules")],
    define: { "process.env.NODE_ENV": '"production"' } });
  const html = '<!doctype html><html lang="th"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0}</style><body><div id="root"></div><script src="/board.js"></script></body></html>';
  const js = await readFile(path.join(output, "board.js"));

  let token = TOKEN;
  let presentation = { displayId: null, audioEnabled: true, preview: false };
  ipcMain.handle("bms-pos:get-device-token", () => token);
  ipcMain.handle("bms-pos:get-storage-namespace", () => "queue-board-smoke");
  ipcMain.handle("bms-pos:get-queue-window-presentation", () => presentation);
  const state = { entries: [], status: 200, media: null, delayMs: 0, dropAll: false,
    holdNext: false, heldStarted: null, releaseHeld: null };
  const promoImage = await readFile(path.resolve(web, "public/sample/starter/food_beverage/04.jpg"));
  const seen = [];
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    if (url.pathname === "/") { res.setHeader("Content-Type", "text/html"); res.end(html); return; }
    if (url.pathname === "/board.js") { res.setHeader("Content-Type", "text/javascript"); res.end(js); return; }
    if (url.pathname === "/api/files/1" || url.pathname === "/api/files/2") {
      res.setHeader("Content-Type", "image/jpeg"); res.end(promoImage); return;
    }
    if (url.pathname === "/api/pos/pickup-queue") {
      seen.push({ view: url.searchParams.get("view"), token: req.headers["x-pos-device-token"] ?? null });
      res.setHeader("Content-Type", "application/json");
      if (req.headers["x-pos-device-token"] !== TOKEN) { res.writeHead(401); res.end(JSON.stringify({ error: "device token ไม่ถูกต้อง" })); return; }
      if (state.dropAll) { req.socket.destroy(); return; }
      if (state.status !== 200) { res.writeHead(state.status); res.end(JSON.stringify({ error: "เซิร์ฟเวอร์ขัดข้อง" })); return; }
      const payload = JSON.stringify({ entries: state.entries, media: state.media, serverTime: iso() });
      if (state.holdNext) {
        state.holdNext = false;
        await new Promise((resolve) => { state.releaseHeld = resolve; state.heldStarted?.(); });
        state.releaseHeld = null;
      }
      if (state.delayMs) await new Promise((resolve) => setTimeout(resolve, state.delayMs));
      res.end(payload);
      return;
    }
    res.writeHead(404); res.end();
  });
  await new Promise(done => server.listen(0, "127.0.0.1", done));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const win = new BrowserWindow({ show: false, width: 1440, height: 900,
    frame: false, resizable: false, maximizable: false, fullscreenable: true, autoHideMenuBar: true, webPreferences: {
    preload: path.resolve(here, "../src/preload.cjs"), sandbox: true, contextIsolation: true,
    nodeIntegration: false, backgroundThrottling: false } });
  let rejectNativeFullscreen = false;
  ipcMain.handle("bms-pos:get-queue-window-fullscreen", (event) => event.sender === win.webContents
    ? win.isFullScreen() || process.platform === "darwin" && win.isSimpleFullScreen() : null);
  ipcMain.handle("bms-pos:set-queue-window-fullscreen", async (event, desired) => {
    if (event.sender !== win.webContents || typeof desired !== "boolean") return { ok: false, fullscreen: false };
    if (rejectNativeFullscreen) return { ok: false, fullscreen: false };
    if (process.platform === "darwin") win.setSimpleFullScreen(desired);
    else win.setFullScreen(desired);
    const deadline = Date.now() + 5000;
    while ((win.isFullScreen() || process.platform === "darwin" && win.isSimpleFullScreen()) !== desired
      && Date.now() < deadline) await new Promise(done => setTimeout(done, 50));
    const active = win.isFullScreen() || process.platform === "darwin" && win.isSimpleFullScreen();
    win.webContents.send("bms-pos:queue-window-fullscreen-changed", active);
    return { ok: active === desired, fullscreen: active };
  });
  win.webContents.on("before-input-event", (event, input) => {
    if (input.type !== "keyDown" || input.key !== "Escape" || !win.isSimpleFullScreen()) return;
    event.preventDefault();
    win.setSimpleFullScreen(false);
    void (async () => {
      const deadline = Date.now() + 5000;
      while (win.isSimpleFullScreen() && Date.now() < deadline) await new Promise(done => setTimeout(done, 50));
      win.webContents.send("bms-pos:queue-window-fullscreen-changed", win.isSimpleFullScreen());
    })();
  });
  const errors = [];
  win.webContents.on("console-message", event => { if (event.level === "error") errors.push(event.message); });
  // Hidden windows paint lazily: wait for two frames so the capture shows the state just asserted.
  const painted = () => win.webContents.executeJavaScript(
    "new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 50))))");
  const shot = async name => {
    await painted();
    await writeFile(path.join(output, `${name}.png`), (await win.webContents.capturePage()).toPNG());
  };
  const clickFullscreen = async () => {
    const point = await win.webContents.executeJavaScript(`(() => {
      const rect = document.querySelector('.pq-fullscreen-button').getBoundingClientRect();
      return { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2) };
    })()`);
    win.focus();
    win.webContents.sendInputEvent({ type: "mouseDown", button: "left", clickCount: 1, ...point });
    win.webContents.sendInputEvent({ type: "mouseUp", button: "left", clickCount: 1, ...point });
  };
  const fits = () => win.webContents.executeJavaScript(
    "({ wide: document.documentElement.scrollWidth > innerWidth, tall: document.documentElement.scrollHeight > innerHeight + 2 })");
  const text = () => win.webContents.executeJavaScript("document.body.innerText");

  try {
    // 1. Not paired: the desktop bridge returns no token, so the page must say so and never poll.
    token = null;
    await win.loadURL(origin);
    await waitFor(win, "document.body.innerText.includes('เปิดจอเรียกคิวจากแอป BMS POS+')");
    assert.equal(seen.length, 0, "an unpaired screen must not call the queue API");
    await shot("unpaired-1440");

    // 2. Paired: numbers already called before the screen opened must not be re-announced.
    token = TOKEN;
    state.entries = [entry("041", "PREPARING"), entry("043", "PREPARING"), entry("044", "PREPARING"),
      entry("039", "READY", 60_000), entry("040", "READY", 30_000)];
    await win.loadURL(origin);
    await waitFor(win, "document.body.innerText.includes('041') && document.body.innerText.includes('039')");
    assert.ok(seen.length > 0 && seen.every(call => call.view === "board" && call.token === TOKEN),
      "the screen must use the board view and send the paired device token");
    let body = await text();
    assert.ok(body.includes("กำลังเตรียม") && body.includes("พร้อมรับ"), "both columns render");
    assert.ok(!body.includes("เชิญรับที่เคาน์เตอร์"), "opening the screen must not replay old calls");
    await waitFor(win, "!!document.querySelector('.pq-sound-details[data-sound-status=ai-ready], .pq-sound-details[data-sound-status=system-voice]')");
    const soundDisclosure = await win.webContents.executeJavaScript(`(() => {
      const details = document.querySelector('.pq-sound-details');
      const summary = details.querySelector('summary');
      const rect = summary.getBoundingClientRect();
      const label = summary.getAttribute('aria-label');
      summary.click();
      const opened = details.open && details.querySelector('.pq-sound-popover').innerText.length > 0;
      summary.click();
      return { width: rect.width, height: rect.height, icon: !!summary.querySelector('svg'),
        label, opened, closed: !details.open, action: !!document.querySelector('.pq-sound-button') };
    })()`);
    assert.ok(soundDisclosure.width >= 44 && soundDisclosure.height >= 44 && soundDisclosure.icon,
      "audio details use a visible touch target and SVG icon");
    assert.ok(soundDisclosure.label.includes("รายละเอียดสถานะเสียง") && soundDisclosure.opened && soundDisclosure.closed,
      "audio status details open and close without becoming an audio action");
    assert.equal(soundDisclosure.action, false);
    await win.webContents.executeJavaScript("document.querySelector('.pq-sound-details summary').click()");
    await shot("board-audio-details-1440x900");
    await win.webContents.executeJavaScript("document.querySelector('.pq-sound-details summary').click()");
    body = await text();
    assert.ok(!await win.webContents.executeJavaScript("!!document.querySelector('.pq-sound-button')"),
      "desktop arms queue-board sound by default");
    presentation = null;
    await win.reload();
    await waitFor(win, "document.body.innerText.includes('พร้อมรับ') && !!document.querySelector('[data-sound-status=authority-unknown]')");
    assert.equal(await win.webContents.executeJavaScript("!!document.querySelector('[data-sound-status=ai-ready]')"), false,
      "a Desktop window with unresolved presentation authority stays silent");
    assert.ok(await win.webContents.executeJavaScript("document.querySelector('[data-sound-status=authority-unknown] summary')?.getAttribute('aria-label')?.includes('ยืนยันจอประกาศเสียงไม่ได้')"),
      "a muted board explains why it cannot announce");
    presentation = { displayId: null, audioEnabled: true, preview: false };
    await win.reload();
    await waitFor(win, "!!document.querySelector('.pq-sound-details[data-sound-status=ai-ready], .pq-sound-details[data-sound-status=system-voice]')");
    await waitFor(win, "!!localStorage.getItem('bms.pos.queueBoardAudioPresence.queue-board-smoke')");
    const font = await win.webContents.executeJavaScript("getComputedStyle(document.querySelector('main')).fontFamily");
    assert.ok(/system-ui|IBM Plex Sans Thai/.test(font), `call screen must not fall back to a serif font (got ${font})`);
    assert.ok(await win.webContents.executeJavaScript("!!document.querySelector('.pq-fullscreen-button[aria-pressed=false]')"),
      "the board offers an explicit fullscreen control");
    win.showInactive();
    await win.webContents.executeJavaScript(`(() => {
      const board = document.querySelector('.pq-page');
      board.__originalRequestFullscreen = board.requestFullscreen;
      board.requestFullscreen = () => Promise.reject(new Error('window manager rejected fullscreen'));
      board.querySelector('.pq-fullscreen-button').click();
    })()`);
    await waitFor(win, "!!document.querySelector('.pq-controls [role=alert]')");
    assert.equal(win.isFullScreen(), false, "a rejected fullscreen request leaves the managed window unchanged");
    await win.webContents.executeJavaScript(`(() => {
      const board = document.querySelector('.pq-page');
      board.requestFullscreen = board.__originalRequestFullscreen;
    })()`);
    await clickFullscreen();
    await waitFor(win, "!!document.fullscreenElement && document.querySelector('.pq-fullscreen-button')?.getAttribute('aria-pressed') === 'true'");
    assert.equal(await win.webContents.executeJavaScript("document.querySelector('.pq-controls [role=alert]') === null"), true,
      "a successful retry clears the previous fullscreen error");
    assert.equal(await win.webContents.executeJavaScript("document.querySelector('.pq-fullscreen-button').disabled"), true,
      "a second click during the native fullscreen animation is blocked");
    const enterDeadline = Date.now() + 5000;
    while (!win.isFullScreen() && Date.now() < enterDeadline) await new Promise(done => setTimeout(done, 50));
    assert.equal(win.isFullScreen(), true, "HTML fullscreen covers the Electron display");
    await waitFor(win, "!document.querySelector('.pq-fullscreen-button').disabled");
    await shot("board-fullscreen");
    await clickFullscreen();
    await waitFor(win, "!document.fullscreenElement && document.querySelector('.pq-fullscreen-button')?.getAttribute('aria-pressed') === 'false'");
    const exitDeadline = Date.now() + 5000;
    while (win.isFullScreen() && Date.now() < exitDeadline) await new Promise(done => setTimeout(done, 50));
    assert.equal(win.isFullScreen(), false, "leaving HTML fullscreen restores the Electron window");
    await waitFor(win, "!document.querySelector('.pq-fullscreen-button').disabled");
    await clickFullscreen();
    await waitFor(win, "!!document.fullscreenElement && !document.querySelector('.pq-fullscreen-button').disabled || !!document.querySelector('.pq-controls [role=alert]')");
    assert.equal(await win.webContents.executeJavaScript("!!document.fullscreenElement"), true,
      "the board can re-enter fullscreen after the exit animation");
    win.focus();
    win.webContents.sendInputEvent({ type: "keyDown", keyCode: "Escape" });
    win.webContents.sendInputEvent({ type: "keyUp", keyCode: "Escape" });
    await waitFor(win, "!document.fullscreenElement && document.querySelector('.pq-fullscreen-button')?.getAttribute('aria-pressed') === 'false'");
    const escapeDeadline = Date.now() + 5000;
    while (win.isFullScreen() && Date.now() < escapeDeadline) await new Promise(done => setTimeout(done, 50));
    assert.equal(win.isFullScreen(), false, "Escape restores the managed queue window");
    await waitFor(win, "!document.querySelector('.pq-fullscreen-button').disabled");
    await new Promise(done => setTimeout(done, 3000));
    await clickFullscreen();
    await waitFor(win, "!!document.fullscreenElement && !document.querySelector('.pq-fullscreen-button').disabled || !!document.querySelector('.pq-controls [role=alert]')");
    assert.equal(await win.webContents.executeJavaScript("!!document.fullscreenElement"), true,
      "the board can re-enter fullscreen after Escape");
    await win.reload();
    await waitFor(win, "!document.fullscreenElement && document.querySelector('.pq-fullscreen-button')?.getAttribute('aria-pressed') === 'false'");
    const reloadDeadline = Date.now() + 5000;
    while (win.isFullScreen() && Date.now() < reloadDeadline) await new Promise(done => setTimeout(done, 50));
    assert.equal(win.isFullScreen(), false, "reload restores windowed mode and the button label");
    await waitFor(win, "!!localStorage.getItem('bms.pos.queueBoardAudioPresence.queue-board-smoke')");
    assert.ok(await win.webContents.executeJavaScript("!!localStorage.getItem('bms.pos.queueBoardAudioPresence.queue-board-smoke')"),
      "fullscreen transitions must not release the queue window's audio ownership");
    win.hide();
    // The real managed queue window is fixed; allow resizing only for viewport snapshots below.
    win.setResizable(true);
    for (const [width, height] of [[1920, 1080], [1440, 900], [1280, 800], [1024, 768], [800, 600], [768, 1024]]) {
      win.setContentSize(width, height);
      await new Promise(done => setTimeout(done, 150));
      const viewport = await win.webContents.executeJavaScript("[window.innerWidth, window.innerHeight]");
      assert.equal(viewport[0], width, `${width}x${height}: Electron must restore windowed width after fullscreen`);
      assert.ok(viewport[1] > 0 && viewport[1] <= height, `${width}x${height}: Electron must restore windowed height after fullscreen`);
      const size = await fits();
      assert.equal(size.wide, false, `${width}x${height}: horizontal overflow`);
      if (width >= 1024) assert.equal(size.tall, false, `${width}x${height}: vertical overflow`);
      await shot(`board-${width}x${height}`);
    }

    // 3. A number is called: it is spotlighted on the next poll, newest first in the ready column.
    win.setContentSize(1440, 900);
    await win.webContents.executeJavaScript(`(() => {
      window.__queueSpeeches = [];
      window.speechSynthesis.speak = utterance => {
        window.__queueSpeeches.push({ text: utterance.text, at: Date.now() });
      };
    })()`);
    const callVisibleFrom = Date.now();
    state.entries = [entry("043", "PREPARING"), entry("044", "PREPARING"),
      entry("041", "READY", 0), entry("039", "READY", 60_000), entry("040", "READY", 30_000)];
    await waitFor(win, "document.body.innerText.includes('เชิญรับที่เคาน์เตอร์')", 8000);
    await waitFor(win, "window.__queueSpeeches.length === 1", 8000);
    const callAudioAt = await win.webContents.executeJavaScript("window.__queueSpeeches[0].at");
    assert.ok(callAudioAt >= callVisibleFrom && callAudioAt - callVisibleFrom < 4000,
      "fresh call starts one announcement within the normal polling window");
    const spotlight = await win.webContents.executeJavaScript(
      "document.querySelector('[role=status]')?.innerText ?? ''");
    assert.ok(spotlight.includes("041"), "the called number is the one spotlighted");
    assert.equal((await fits()).tall, false, "spotlight must still fit 1440x900");
    await shot("called-1440x900");
    const readyOrder = await win.webContents.executeJavaScript(
      "document.querySelector('.pq-ready .pq-numbers').innerText.split(/\\s+/).filter(t => /^\\d{3}$/.test(t))");
    assert.deepEqual(readyOrder, ["041", "040", "039"], "ready column lists the latest call first");
    await new Promise(done => setTimeout(done, 3300));
    assert.equal(await win.webContents.executeJavaScript("window.__queueSpeeches.length"), 1,
      "the next poll must not announce the same call again");

    // 4. Busy lunch after a reconnect: numbers called minutes ago appear in the ready column but
    //    are not re-announced, and a fresh call plus a full board still fits the screen.
    await waitFor(win, "!document.querySelector('[role=status]')", 16000);
    const busyEntries = [
      ...Array.from({ length: 28 }, (_, i) => entry(String(50 + i).padStart(3, "0"), "PREPARING")),
      ...Array.from({ length: 12 }, (_, i) => entry(String(20 + i).padStart(3, "0"), "READY", 120_000 + i * 1000)),
    ];
    state.entries = busyEntries;
    await waitFor(win, "document.body.innerText.includes('28 คิว') && document.body.innerText.includes('12 คิว')", 8000);
    await new Promise(done => setTimeout(done, 3500));
    assert.equal(await win.webContents.executeJavaScript("!!document.querySelector('[role=status]')"), false,
      "calls older than the announce window must not be spotlighted after a reconnect");
    await shot("busy-1440x900");
    assert.deepEqual(await fits(), { wide: false, tall: false }, "busy board must fit 1440x900");

    // Every owner-selectable presentation must render the same queue authority and fit a 1440p
    // cashier test window. The preference is workstation-local and survives reloads.
    state.media = { version: 1, enabled: true, defaultUrl: "/api/files/1", intervalSeconds: 8,
      transition: "FADE", items: [{ url: "/api/files/1" }] };
    for (const layout of ["SPOTLIGHT", "THREE_ZONE", "TICKER", "MINIMAL", "AIRPORT", "SPLIT"]) {
      await win.webContents.executeJavaScript(
        `localStorage.setItem('bms.pos.queueBoardLayout.queue-board-smoke', ${JSON.stringify(layout)})`,
      );
      await win.reload();
      await waitFor(win, `document.querySelector('[data-queue-layout="${layout.toLowerCase()}"]') && document.body.innerText.includes('พร้อมรับ')`);
      await waitFor(win, "document.querySelector('.pq-media-slot img')?.complete");
      assert.deepEqual(await fits(), { wide: false, tall: false }, `${layout}: busy board must fit 1440x900`);
      await shot(`layout-${layout.toLowerCase()}-1440x900`);
    }
    state.media = { ...state.media, intervalSeconds: 4,
      items: [{ url: "/api/files/1" }, { url: "/api/files/2" }] };
    await win.reload();
    await waitFor(win, "document.querySelector('.pq-media-slot img')?.getAttribute('src') === '/api/files/2'", 9000);
    state.media = { ...state.media, items: [] };
    await win.reload();
    await waitFor(win, "document.querySelector('.pq-media-slot img')?.getAttribute('src') === '/api/files/1'");
    state.media = { ...state.media, enabled: false };
    await win.reload();
    await waitFor(win, "document.body.innerText.includes('พร้อมรับ') && !document.querySelector('.pq-media-slot')");
    assert.equal(await win.webContents.executeJavaScript("!!document.querySelector('.pq-media-slot img')"), false,
      "disabling branch media also hides its saved default image");
    state.media = { ...state.media, enabled: true };
    win.setContentSize(390, 844);
    await win.webContents.executeJavaScript(
      "localStorage.setItem('bms.pos.queueBoardLayout.queue-board-smoke', 'SPOTLIGHT')",
    );
    await win.reload();
    await waitFor(win, "document.querySelector('.pq-media-slot img')?.complete && document.body.innerText.includes('พร้อมรับ')");
    assert.equal((await fits()).wide, false, "390x844: media board must not overflow horizontally");
    await shot("layout-spotlight-media-390x844");
    win.setContentSize(1440, 900);
    state.media = null;

    // A quiet shop must not leave a padded empty card across the bottom of the ticker layout.
    // Keep the status visible, but collapse it to a single aligned summary rail.
    state.entries = [entry("090", "READY", 60_000)];
    await win.webContents.executeJavaScript(
      "localStorage.setItem('bms.pos.queueBoardLayout.queue-board-smoke', 'TICKER')",
    );
    await win.reload();
    await waitFor(win, "document.querySelector('[data-queue-layout=\"ticker\"] .pq-preparing.is-empty') && document.body.innerText.includes('0 คิว')");
    const quietTicker = await win.webContents.executeJavaScript(`(() => {
      const upper = document.querySelector('.pq-ticker-upper').getBoundingClientRect();
      const rail = document.querySelector('.pq-ticker-preparing .pq-preparing').getBoundingClientRect();
      return { left: Math.abs(upper.left - rail.left), right: Math.abs(upper.right - rail.right), height: rail.height };
    })()`);
    assert.ok(quietTicker.left < 1 && quietTicker.right < 1, "empty preparing rail aligns with the upper queue cards");
    assert.ok(quietTicker.height <= 90, `empty preparing rail stays compact (got ${quietTicker.height}px)`);
    assert.deepEqual(await fits(), { wide: false, tall: false }, "quiet ticker board must fit 1440x900");
    await shot("ticker-empty-preparing-1440x900");

    state.entries = busyEntries;
    await win.webContents.executeJavaScript(
      "localStorage.setItem('bms.pos.queueBoardLayout.queue-board-smoke', 'SPOTLIGHT')",
    );
    await win.webContents.executeJavaScript(
      "localStorage.setItem('bms.pos.queueBoardAudio.queue-board-smoke', 'COUNTER_BELL')",
    );
    await win.reload();
    await waitFor(win, "document.querySelector('[data-queue-layout=\"spotlight\"][data-queue-audio=\"counter_bell\"]') && document.querySelector('[data-sound-status=chime-ready]')");
    state.entries = [...state.entries, entry("078", "READY", 0)];
    await waitFor(win, "document.querySelector('[role=status]')?.innerText.includes('078')", 8000);
    await shot("busy-called-1440x900");
    assert.deepEqual(await fits(), { wide: false, tall: false }, "busy board plus spotlight must fit 1440x900");
    win.setContentSize(1920, 1080);
    await shot("busy-called-1920x1080");
    assert.deepEqual(await fits(), { wide: false, tall: false }, "busy board plus spotlight must fit a 1080p screen");
    win.setContentSize(1440, 900);

    // 5. A transient server error is shown, and the screen recovers by itself.
    state.status = 500;
    await waitFor(win, "document.body.innerText.includes('เซิร์ฟเวอร์ขัดข้อง')", 8000);
    await shot("server-error-1440x900");
    state.status = 200;
    state.entries = [entry("101", "PREPARING")];
    await waitFor(win, "!document.body.innerText.includes('เซิร์ฟเวอร์ขัดข้อง') && document.body.innerText.includes('101')", 8000);

    // 6. The spotlight clears after its time and the number stays in the ready column.
    state.entries = [entry("101", "READY", 0)];
    await waitFor(win, "document.querySelector('[role=status]')?.innerText.includes('101')", 8000);
    await waitFor(win, "!document.querySelector('[role=status]')", 16000);
    body = await text();
    assert.ok(body.includes("101"), "a ready number stays listed after the spotlight ends");

    // 7. No customer identity ever reaches this page: the API shape is numbers and status only.
    assert.ok(state.entries.every(row => Object.keys(row).every(key => ["label", "status", "readyAt", "calledAt"].includes(key))));
    assert.equal(await win.webContents.executeJavaScript("typeof window.bmsDesktop?.getDeviceToken"), "function",
      "the page ran with the real desktop bridge");

    // 8. The explicit per-device mute wins over the default and survives a board reload.
    await win.webContents.executeJavaScript(
      "localStorage.setItem('bms.pos.queueBoardSound.queue-board-smoke', '0')",
    );
    await win.reload();
    await waitFor(win, "!!document.querySelector('[data-sound-status=device-muted]')");
    assert.ok(await win.webContents.executeJavaScript("document.querySelector('[data-sound-status=device-muted] summary')?.getAttribute('aria-label')?.includes('ปิดเสียงจากการตั้งค่าเครื่อง')"));
    assert.ok(!await win.webContents.executeJavaScript("!!document.querySelector('.pq-sound-button')"),
      "muted boards do not offer a conflicting autoplay recovery action");
    await win.webContents.executeJavaScript(
      "localStorage.removeItem('bms.pos.queueBoardSound.queue-board-smoke')",
    );
    await win.webContents.executeJavaScript(
      "localStorage.removeItem('bms.pos.queueBoardAudio.queue-board-smoke')",
    );

    // 9. An individual managed TV reads its own layout and is silent until it receives audio ownership.
    presentation = { displayId: "30", audioEnabled: false, preview: false };
    await win.webContents.executeJavaScript(
      "localStorage.setItem('bms.pos.queueBoardLayout.queue-board-smoke.screen.30', 'MINIMAL')",
    );
    await win.reload();
    await waitFor(win, "document.querySelector('[data-queue-layout=minimal][data-queue-display-id=\"30\"]') && document.querySelector('[data-sound-status=other-owner]')");
    assert.ok(await win.webContents.executeJavaScript("document.querySelector('[data-sound-status=other-owner] summary')?.getAttribute('aria-label')?.includes('เสียงประกาศออกที่จอคิวอีกจอ')"));
    assert.ok(!await win.webContents.executeJavaScript("!!document.querySelector('.pq-sound-button')"),
      "a secondary TV never asks to enable audio");
    await win.webContents.executeJavaScript(`(() => {
      window.__originalQueueAudioResume = AudioContext.prototype.resume;
      AudioContext.prototype.resume = () => Promise.reject(new Error('gesture required'));
    })()`);
    win.webContents.send("bms-pos:queue-window-presentation-changed",
      { displayId: "30", audioEnabled: true, preview: false });
    await waitFor(win, "!!document.querySelector('.pq-sound-button[data-sound-status=activate]')");
    const activation = await win.webContents.executeJavaScript(`(() => {
      const button = document.querySelector('.pq-sound-button');
      const rect = button.getBoundingClientRect();
      return { width: rect.width, height: rect.height, icon: !!button.querySelector('svg'),
        label: button.getAttribute('aria-label'), title: button.getAttribute('title') };
    })()`);
    assert.ok(activation.width >= 44 && activation.height >= 44 && activation.icon
      && activation.label.includes("แตะเพื่อเปิดเสียง") && activation.title === activation.label,
      "gesture recovery remains a separate accessible sound action");
    await win.webContents.executeJavaScript(`(() => {
      AudioContext.prototype.resume = window.__originalQueueAudioResume;
      document.querySelector('.pq-sound-button').click();
    })()`);
    await waitFor(win, "!document.querySelector('[data-sound-status=other-owner]') && !!document.querySelector('[data-sound-status=ai-ready], [data-sound-status=system-voice]')");
    await waitFor(win, "!!localStorage.getItem('bms.pos.queueBoardAudioPresence.queue-board-smoke')");
    win.webContents.send("bms-pos:queue-window-presentation-changed",
      { displayId: "30", audioEnabled: false, preview: false });
    await waitFor(win, "!!document.querySelector('[data-sound-status=other-owner]')");
    await waitFor(win, "!localStorage.getItem('bms.pos.queueBoardAudioPresence.queue-board-smoke')");

    state.entries = [entry("041", "READY", 60_000)];
    await waitFor(win, "document.body.innerText.includes('041')", 9000);
    const heldStarted = new Promise((resolve) => { state.heldStarted = resolve; });
    state.holdNext = true;
    void win.reload();
    await Promise.race([heldStarted, new Promise((_, reject) => setTimeout(() =>
      reject(new Error(`held queue poll did not start (${seen.length} requests)`)), 8000))]);
    state.entries = [entry("099", "READY", 0)];
    await waitFor(win, "document.body.innerText.includes('099')", 9000);
    state.releaseHeld();
    await new Promise((done) => setTimeout(done, 150));
    assert.equal(await win.webContents.executeJavaScript("document.body.innerText.includes('099')"), true,
      "a delayed older poll must not replace the latest queue state");

    // A real network failure shows the offline banner. A later slow success must clear it even
    // when the next 3-second poll has started; the old guard discarded every 4-second response.
    state.dropAll = true;
    await win.webContents.executeJavaScript(`(() => {
      const channel = new BroadcastChannel('bms-pos-pickup-queue-refresh');
      channel.postMessage('refresh');
      channel.close();
    })()`);
    await waitFor(win, "document.body.innerText.includes('กำลังเชื่อมต่อใหม่…')", 4000);
    state.dropAll = false;
    state.entries = [entry("100", "READY", 0)];
    state.delayMs = 4000;
    await win.webContents.executeJavaScript(`(() => {
      const channel = new BroadcastChannel('bms-pos-pickup-queue-refresh');
      channel.postMessage('refresh');
      channel.close();
    })()`);
    await waitFor(win, "document.body.innerText.includes('100') && !document.body.innerText.includes('กำลังเชื่อมต่อใหม่…')", 6500);
    assert.ok(!(await text()).includes("กำลังเชื่อมต่อใหม่…"),
      "a slow successful response must not be reported as offline");
    state.delayMs = 0;
    state.entries = [entry("102", "READY", 0)];
    const refreshSentAt = Date.now();
    await win.webContents.executeJavaScript(`(() => {
      const channel = new BroadcastChannel('bms-pos-pickup-queue-refresh');
      channel.postMessage('refresh');
      channel.close();
    })()`);
    await waitFor(win, "document.body.innerText.includes('102')", 2500);
    const refreshToUiMs = Date.now() - refreshSentAt;

    // 10. A stale/revoked credential never leaks the API error. It stops polling and points the
    //    operator back to the managed display control, which will reopen with the current token.
    token = "STALE-device-token";
    await win.loadURL(origin);
    await waitFor(win, "document.body.innerText.includes('POS → ตั้งค่า → จอภายนอก → จอเรียกคิว')");
    body = await text();
    assert.ok(body.includes("ไม่ต้องคัดลอก URL นี้ไปเปิดใน Chrome"));
    assert.ok(!body.includes("device token ไม่ถูกต้อง"), "raw credential errors are not operator guidance");
    await shot("token-rejected-1440x900");
    assert.deepEqual(errors, []);
    // The managed path is separate from the browser Fullscreen API exercised above.
    token = TOKEN;
    presentation = { displayId: "30", audioEnabled: true, preview: false };
    await win.loadURL(origin);
    await waitFor(win, "document.querySelector('.pq-fullscreen-button')?.getAttribute('aria-pressed') === 'false'");
    await waitFor(win, "document.querySelector('[data-queue-display-id=\"30\"]') && !document.querySelector('.pq-fullscreen-button').disabled");
    const external = screen.getAllDisplays().find(display => display.id !== screen.getPrimaryDisplay().id);
    if (external) win.setBounds(external.workArea);
    win.show();
    win.focus();
    await waitFor(win, "document.hasFocus()");
    rejectNativeFullscreen = true;
    await clickFullscreen();
    await waitFor(win, "!!document.querySelector('.pq-controls [role=alert]')");
    rejectNativeFullscreen = false;
    await waitFor(win, "!document.querySelector('.pq-fullscreen-button').disabled");
    await clickFullscreen();
    await waitFor(win, "document.querySelector('.pq-fullscreen-button')?.getAttribute('aria-pressed') === 'true'");
    assert.equal(win.isFullScreen() || process.platform === "darwin" && win.isSimpleFullScreen(), true,
      "managed queue window enters Electron fullscreen");
    if (external) assert.deepEqual(win.getBounds(), external.bounds,
      "Electron fullscreen covers the connected external display bounds");
    await shot("board-native-fullscreen");
    assert.equal(await win.webContents.executeJavaScript("!!document.fullscreenElement"), false,
      "managed queue fullscreen does not rely on the browser API");
    await win.reload();
    await waitFor(win, "document.querySelector('.pq-fullscreen-button')?.getAttribute('aria-pressed') === 'true'");
    await waitFor(win, "!document.querySelector('.pq-fullscreen-button').disabled");
    await clickFullscreen();
    await waitFor(win, "document.querySelector('.pq-fullscreen-button')?.getAttribute('aria-pressed') === 'false'");
    assert.equal(win.isFullScreen() || process.platform === "darwin" && win.isSimpleFullScreen(), false,
      "managed queue window leaves Electron fullscreen");
    if (process.platform === "darwin") {
      await waitFor(win, "!document.querySelector('.pq-fullscreen-button').disabled");
      await clickFullscreen();
      await waitFor(win, "document.querySelector('.pq-fullscreen-button')?.getAttribute('aria-pressed') === 'true'");
      win.webContents.sendInputEvent({ type: "keyDown", keyCode: "Escape" });
      win.webContents.sendInputEvent({ type: "keyUp", keyCode: "Escape" });
      await waitFor(win, "document.querySelector('.pq-fullscreen-button')?.getAttribute('aria-pressed') === 'false'");
      assert.equal(win.isSimpleFullScreen(), false, "Escape exits the managed macOS queue window");
    }
    console.log(`Queue board: state change→audio ${callAudioAt - callVisibleFrom}ms, refresh hint→UI ${refreshToUiMs}ms in fake server; layout, audio, slow-poll, recovery and auth checks passed. Screenshots: ${output}`);
  } finally {
    state.releaseHeld?.();
    win.destroy();
    server.closeAllConnections();
    await new Promise(done => server.close(done));
  }
}

app.whenReady().then(run).then(() => app.quit()).catch(error => { console.error(error); app.exit(1); });
