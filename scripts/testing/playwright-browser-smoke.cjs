// Loaded by run-browser-smokes.mjs. Keep traces and final screenshots for a
// failed plain-Node smoke, including tests that close their context in finally.
const fs = require('node:fs/promises');
const path = require('node:path');
const playwright = require('../../apps/web/node_modules/playwright');
const directory = process.env.BMS_BROWSER_ARTIFACT_DIR;
let sequence = 0;

async function capture(context) {
  if (!directory || context.__bmsCaptured) return;
  context.__bmsCaptured = true;
  await fs.mkdir(directory, { recursive: true });
  const number = ++sequence;
  for (const [index, page] of context.pages().entries()) {
    try {
      await page.screenshot({ path: path.join(directory, `${number}-${index}.png`), fullPage: true,
        timeout: 5000, animations: 'disabled' });
    } catch { /* A closed or crashed page cannot be captured. */ }
  }
  try {
    await context.tracing.stop({ path: path.join(directory, `${number}.zip`) });
  } catch { /* Preserve screenshots and the original test failure. */ }
}

function wrapContext(context) {
  if (!directory || context.__bmsWrapped) return context;
  context.__bmsWrapped = true;
  const close = context.close.bind(context);
  context.close = async (...args) => {
    await capture(context);
    return close(...args);
  };
  return context;
}

function wrapBrowser(browser) {
  if (!directory) return browser;
  const newContext = browser.newContext.bind(browser);
  browser.newContext = async (...args) => {
    const context = wrapContext(await newContext(...args));
    if (!context.__bmsTraceStarted) {
      await context.tracing.start({ screenshots: true, snapshots: true, sources: true });
      context.__bmsTraceStarted = true;
    }
    return context;
  };
  const newPage = browser.newPage.bind(browser);
  browser.newPage = async (...args) => {
    const page = await newPage(...args);
    const context = wrapContext(page.context());
    if (!context.__bmsTraceStarted) {
      await context.tracing.start({ screenshots: true, snapshots: true, sources: true });
      context.__bmsTraceStarted = true;
    }
    return page;
  };
  const close = browser.close.bind(browser);
  browser.close = async (...args) => {
    for (const context of browser.contexts()) await capture(context);
    return close(...args);
  };
  return browser;
}

function wrapType(type) {
  return new Proxy(type, {
    get(target, key) {
      if (key === 'launch') return async (options = {}) => {
        // The catalog runner pins browser binaries to the Playwright package.
        // Legacy smokes request channel: chrome; keep direct/manual runs intact.
        const chosen = process.env.BMS_BROWSER_BUNDLED === '1' && options.channel === 'chrome'
          ? { ...options, channel: undefined } : options;
        return wrapBrowser(await target.launch(chosen));
      };
      const value = target[key];
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

exports.chromium = wrapType(playwright.chromium);
exports.firefox = wrapType(playwright.firefox);
exports.webkit = wrapType(playwright.webkit);
