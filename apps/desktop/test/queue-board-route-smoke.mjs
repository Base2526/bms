import electronMain from "electron/main";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Manual integrated smoke: start apps/web (`npm run dev`) before running this file in Electron.
// Unlike queue-board-smoke, this opens the real Next route with its layouts and providers.
const { app, BrowserWindow } = electronMain;
const here = path.dirname(fileURLToPath(import.meta.url));
const output = path.resolve(here, "../dist-smoke/queue-board-route");
const origin = process.env.BMS_QUEUE_BOARD_SMOKE_ORIGIN ?? "http://localhost:3000";
async function waitFor(win, expression, ms = 30000) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    try {
      if (await win.webContents.executeJavaScript(expression)) return;
    } catch { /* Next may replace the execution context during hydration. */ }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Timeout: ${expression}`);
}

async function run() {
  await mkdir(output, { recursive: true });
  const win = new BrowserWindow({ show: false, frame: false, width: 1440, height: 900,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
  win.webContents.on("console-message", (event) => {
    if (event.level === "error") console.error("Route console:", event.message.slice(0, 300));
  });
  try {
    const loaded = new Promise((resolve) => win.webContents.once("dom-ready", resolve));
    void win.loadURL(new URL("/pos/queue-board", origin).toString()).catch((error) => console.error("Route load:", error));
    await Promise.race([loaded, new Promise((_, reject) => setTimeout(() => reject(new Error("Route DOM did not become ready")), 15000))]);
    await waitFor(win, "document.body.textContent.includes('เปิดจอเรียกคิวจากแอป BMS POS+')");
    await win.webContents.executeJavaScript("localStorage.setItem('bms.pos.deviceToken', 'INTEGRATED-SMOKE-INVALID')");
    await win.reload();
    try {
      await waitFor(win, "!!document.querySelector('.pq-page .pq-fullscreen-button')", 30000);
    } catch (error) {
      const state = await win.webContents.executeJavaScript("({url: location.href, title: document.title, body: document.body.innerText.slice(0, 1200)})");
      console.error("Integrated route did not render:", state);
      throw error;
    }
    for (const [width, height] of [[1440, 900], [1024, 768]]) {
      win.setContentSize(width, height);
      await new Promise((resolve) => setTimeout(resolve, 250));
      const state = await win.webContents.executeJavaScript(`({
        guide: !!document.querySelector('[aria-label="เปิดผู้ช่วยคู่มือ POS"], [aria-label="Open POS guide assistant"]'),
        realtime: !!document.querySelector('[class*="posConnectionFloating"], [data-pos-connection="fallback"]'),
        board: !!document.querySelector('.pq-page'),
        fullscreen: !!document.querySelector('.pq-fullscreen-button'),
        buttonBackground: getComputedStyle(document.querySelector('.pq-fullscreen-button')).backgroundColor,
        buttonSize: Math.round(document.querySelector('.pq-fullscreen-button').getBoundingClientRect().width),
        icon: !!document.querySelector('.pq-fullscreen-button svg[aria-hidden=true]'),
        label: document.querySelector('.pq-fullscreen-button').getAttribute('aria-label'),
        audioIcon: !!document.querySelector('.pq-sound-details summary svg[aria-hidden=true], .pq-sound-button svg[aria-hidden=true]'),
        audioWidth: Math.round(document.querySelector('.pq-sound-details summary, .pq-sound-button')?.getBoundingClientRect().width ?? 0),
        audioLabel: document.querySelector('.pq-sound-details summary, .pq-sound-button')?.getAttribute('aria-label') ?? '',
        overflow: document.documentElement.scrollWidth > innerWidth,
      })`);
      assert.deepEqual(state, { guide: false, realtime: false, board: true, fullscreen: true,
        buttonBackground: "rgb(21, 36, 58)", buttonSize: 44, icon: true, label: "เต็มหน้าจอ",
        audioIcon: true, audioWidth: 44, audioLabel: state.audioLabel, overflow: false },
        `${width}x${height}: customer board must not contain operator overlays`);
      assert.ok(state.audioLabel.length > 0, `${width}x${height}: audio control needs an accessible name`);
      await writeFile(path.join(output, `board-integrated-${width}x${height}.png`),
        (await win.webContents.capturePage()).toPNG());
    }
    // The route-specific exclusion must leave the register's operator guide available.
    await win.webContents.executeJavaScript("localStorage.removeItem('bms.pos.deviceToken')");
    await win.loadURL(new URL("/pos", origin).toString());
    await waitFor(win, "!!document.querySelector('.pos-guide-floating')");
    console.log(`Integrated queue-board route: no operator overlays at 1440x900 or 1024x768; POS guide remains on /pos. Screenshots: ${output}`);
  } finally {
    win.destroy();
  }
}

app.whenReady().then(run).then(() => app.quit(), (error) => {
  console.error(error);
  app.exit(1);
});
