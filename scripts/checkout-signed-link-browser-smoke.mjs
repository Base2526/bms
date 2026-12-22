// Real signed-link SSR against the runner's ephemeral synthetic PostgreSQL fixture.
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(new URL('../apps/web/package.json', import.meta.url));
const { Client } = require('pg');
const { chromium } = await import(process.env.BMS_PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.BMS_SMOKE_URL;
assert.equal(base, 'http://localhost:3218');
assert.equal(process.env.POSTGRES_DB, 'bms_checkout_browser_test');
assert.equal(process.env.POSTGRES_HOST, '127.0.0.1');
assert.ok(process.env.BMS_CHECKOUT_SECRET);
const tenantId = '11111111-1111-4111-8111-111111111111';
const otherTenantId = '22222222-2222-4222-8222-222222222222';
const orderId = '33333333-3333-4333-8333-333333333333';
function token(tenant) {
  const payload = Buffer.from(JSON.stringify({ v: 1, tenantId: tenant, orderId,
    exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url');
  const signature = createHmac('sha256', process.env.BMS_CHECKOUT_SECRET)
    .update(payload).digest('base64url');
  return `${payload}.${signature}`;
}
const valid = token(tenantId);
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  for (const lang of ['th', 'en']) for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, serviceWorkers: 'block' });
    try {
      await context.route('**/*', route =>
        new URL(route.request().url()).origin === base ? route.continue() : route.abort());
      await context.addCookies([{ name: 'lang', value: lang, url: base }]);
      const writes = [];
      context.on('request', request => {
        if (request.method() !== 'GET' && request.method() !== 'HEAD') writes.push(request.url());
      });
      const page = await context.newPage();
      const response = await page.goto(`${base}/checkout?t=${encodeURIComponent(valid)}`,
        { waitUntil: 'domcontentloaded' });
      assert.equal(response?.status(), 200);
      assert.match(response.headers()['cache-control'] || '', /no-store/,
        'Bearer-link response must never be cached');
      assert.ok(['127.0.0.1', '::1', '[::1]'].includes((await response.serverAddr()).ipAddress));
      await page.getByRole('heading', { level: 1,
        name: lang === 'th' ? /ตรวจสอบให้ครบ/ : /Review everything/ }).waitFor();
      await page.getByText('FAKE Checkout Shop').first().waitFor();
      await page.getByText('FAKE Checkout Item').first().waitFor();
      assert.ok((await page.locator('body').innerText()).includes('140.00'), 'Must show server order total plus shipping');
      assert.equal(await page.locator('meta[name="robots"][content*="noindex"]').count(), 1);
      assert.equal(await page.locator('meta[name="referrer"][content="no-referrer"]').count(), 1);
      assert.equal(await page.locator('input[type="file"]').count(), 0, 'No configured receiving account');
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      assert.deepEqual(writes, [], 'Review must not issue a payment or mutation request');

      const tampered = `${valid.slice(0, -1)}${valid.endsWith('x') ? 'y' : 'x'}`;
      for (const bad of [token(otherTenantId), tampered]) {
        const rejected = await page.goto(`${base}/checkout?t=${encodeURIComponent(bad)}`,
          { waitUntil: 'domcontentloaded' });
        assert.equal(rejected?.status(), 200);
        await page.getByRole('heading', { level: 1,
          name: lang === 'th' ? 'เปิดออร์เดอร์ไม่ได้' : "Can't open this order" }).waitFor();
        assert.equal(await page.getByText('FAKE Checkout Item').count(), 0,
          'Wrong tenant or tampered bearer token cannot reveal order data');
      }
      assert.deepEqual(writes, []);
      console.log(`PASS checkout signed link ${lang} ${width}px`);
    } finally { await context.close(); }
  }
} finally { await browser.close(); }
const client = new Client({ host: '127.0.0.1', port: 55443, database: process.env.POSTGRES_DB,
  user: 'app', password: process.env.POSTGRES_PASSWORD, ssl: false });
await client.connect();
try {
  const { rows } = await client.query('SELECT COUNT(*)::int AS count FROM bms_payments');
  assert.equal(rows[0].count, 0, 'Browser review must not create a payment');
} finally { await client.end(); }
