// Public signed checkout, no-token branch. No database or payment request.
import assert from 'node:assert/strict';
import { captureJourneyStep } from './testing/ui-journey-capture.mjs';
const { chromium } = await import(process.env.BMS_PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.BMS_SMOKE_URL || 'http://127.0.0.1:3217';
assert.ok(['localhost', '127.0.0.1'].includes(new URL(base).hostname));
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  for (const lang of ['th', 'en']) for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, serviceWorkers: 'block' });
    try {
      await context.addCookies([{ name: 'lang', value: lang, url: base }]);
      const requests = [];
      context.on('request', request => {
        if (/\/api\/|\/graphql$/.test(new URL(request.url()).pathname)) requests.push(request.url());
      });
      const page = await context.newPage();
      const response = await page.goto(`${base}/checkout`, { waitUntil: 'domcontentloaded' });
      assert.equal(response?.status(), 200);
      await page.getByRole('heading', { level: 1,
        name: lang === 'th' ? 'เปิดออร์เดอร์ไม่ได้' : "Can't open this order" }).waitFor();
      assert.equal(await page.locator('form').count(), 0, 'No payment form without a signed link');
      assert.equal(await page.locator('meta[name="robots"][content*="noindex"]').count(), 1);
      assert.equal(await page.locator('meta[name="referrer"][content="no-referrer"]').count(), 1);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
        `${lang}/${width}: checkout overflows`);
      assert.deepEqual(requests, [], 'Public invalid-link page must not mount admin/API wires');
      await captureJourneyStep(page, `checkout-invalid-${lang}-${width}`, { fixture: true, state: 'denied', variant: `${lang}-${width}` });
      console.log(`PASS checkout invalid link ${lang} ${width}px`);
    } finally { await context.close(); }
  }
} finally { await browser.close(); }
