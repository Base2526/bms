// Exercise the public wall display with a real store administrator on the disposable stack.
import assert from 'node:assert/strict';
import { localState } from './testing/retail-local-commercial-local.mjs';
const { chromium } = await import(process.env.BMS_PLAYWRIGHT_MODULE || 'playwright');
const fixture = await localState();
const base = 'http://localhost:3011';
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const session = await browser.newContext();
  const login = await session.request.post(base + '/api/graphql', { data: {
    query: 'mutation Login($input: LoginInput!) { loginAdmin(input: $input) { ok } }',
    variables: { input: { email: 'retail-commercial-staff@example.invalid', password: fixture.userPassword } },
  } });
  assert.equal((await login.json()).data?.loginAdmin?.ok, true);
  const auth = await session.storageState();
  await session.close();
  for (const width of [1366, 390]) {
    const ctx = await browser.newContext({ storageState: auth, viewport: { width, height: 900 } });
    try {
      await ctx.route('**/*', r => new URL(r.request().url()).origin === base ? r.continue() : r.abort());
      const page = await ctx.newPage();
      const reads = new Map();
      page.on('response', response => {
        const request = response.request();
        if (!response.url().endsWith('/api/graphql')) return;
        const operation = request.postDataJSON()?.operationName;
        if (operation?.startsWith('LiveDashboard')) reads.set(operation, response);
      });
      const permissions = page.waitForResponse(r => r.request().postData()?.includes('LiveDashboardPermissions'));
      await page.goto(base + '/live-dashboard', { waitUntil: 'domcontentloaded' });
      assert.equal((await permissions).status(), 200);
      for (const name of ['Permissions', 'Data', 'Alerts', 'Sales', 'ChannelHealth', 'Orders', 'LowStock']) {
        const operation = 'LiveDashboard' + name;
        const response = reads.get(operation) ?? await page.waitForResponse(r =>
          r.url().endsWith('/api/graphql') && r.request().postDataJSON()?.operationName === operation);
        assert.equal(response.request().headers()['x-scope'], 'admin', operation);
        assert.equal(response.status(), 200, operation);
        const result = await response.json();
        assert.equal(result.errors, undefined, operation);
        assert.ok(result.data, operation);
        if (name === 'Data') assert.ok(result.data.bmsDashboard);
      }
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      console.log('PASS live dashboard permissions, six reads and layout', width);
    } finally { await ctx.close(); }
  }
} finally { await browser.close(); }
