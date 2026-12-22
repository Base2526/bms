// Real SSR read-only check on the labelled disposable Retail Local database.
import assert from 'node:assert/strict';
import { localClient, localState } from './testing/retail-local-commercial-local.mjs';
const { chromium } = await import(process.env.BMS_PLAYWRIGHT_MODULE || 'playwright');
const fixture = await localState(); // verifies Docker label, DB name and loopback port
const base = 'http://localhost:3011';
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const db = localClient(fixture);
await db.connect();
let original;
try {
  const account = await db.query('SELECT language FROM users WHERE id=$1 AND fake_test', [fixture.adminId]);
  assert.equal(account.rowCount, 1);
  original = account.rows[0].language;
  const loginContext = await browser.newContext();
  const login = await loginContext.request.post(`${base}/api/graphql`, { data: {
    query: 'mutation Login($input: LoginInput!) { loginAdmin(input: $input) { ok } }',
    variables: { input: { email: 'retail-commercial-platform@example.invalid', password: fixture.userPassword } },
  } });
  const body = await login.json();
  assert.equal(body.data?.loginAdmin?.ok, true, JSON.stringify(body.errors));
  const auth = await loginContext.storageState();
  await loginContext.close();
  for (const lang of ['th', 'en']) for (const width of [1280, 390]) {
    // The session restores the account preference on refresh, overriding the initial cookie.
    await db.query('UPDATE users SET language=$1 WHERE id=$2 AND fake_test', [lang, fixture.adminId]);
    const context = await browser.newContext({ storageState: auth, viewport: { width, height: 900 } });
    try {
      await context.addCookies([{ name: 'lang', value: lang, url: base }]);
      const mutations = [];
      context.on('request', request => {
        if (request.method() !== 'GET' && request.postData()?.includes('mutation')) mutations.push(request.url());
      });
      const page = await context.newPage();
      const response = await page.goto(`${base}/admin/system-health?window=60`, { waitUntil: 'domcontentloaded' });
      assert.equal(response?.status(), 200, 'Platform admin can read the live health page');
      await page.getByRole('heading', { level: 3, name: lang === 'th' ? 'สุขภาพระบบ' : 'System Health' }).waitFor();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
        `${lang}/${width}: horizontal overflow`);
      // The shared header also has a "Refresh AI status" action. Wait for the health read itself.
      const refreshed = page.waitForResponse(res => new URL(res.url()).pathname === '/admin/system-health'
        && res.request().method() === 'GET' && res.request().headers().rsc === '1');
      await page.getByRole('button', { name: lang === 'th' ? /(?:^|\s)รีเฟรช$/ : /(?:^|\s)Refresh$/ }).click();
      assert.equal((await refreshed).status(), 200);
      await page.getByRole('heading', { level: 3, name: lang === 'th' ? 'สุขภาพระบบ' : 'System Health' }).waitFor();
      assert.deepEqual(mutations, [], 'The read-only health page must not send a mutation');
      console.log(`PASS disposable system health ${lang} ${width}px`);
    } finally { await context.close(); }
  }
} finally {
  try {
    if (original !== undefined) {
      await db.query('UPDATE users SET language=$1 WHERE id=$2 AND fake_test', [original, fixture.adminId]);
    }
  } finally { await db.end(); await browser.close(); }
}
