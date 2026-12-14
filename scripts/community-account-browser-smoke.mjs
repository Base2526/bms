// Browser and GraphQL against the labelled synthetic installation only.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { localClient, localState } from './testing/retail-local-commercial-local.mjs';

const { chromium } = await import(process.env.BMS_PLAYWRIGHT_MODULE || 'playwright');
const fixture = await localState();
const base = 'http://localhost:3011';
const db = localClient(fixture);
const id = randomUUID();
const other = randomUUID();
const notices = [randomUUID(), randomUUID(), randomUUID()];
const title = 'FAKE-community-' + id;
const phone = '0000' + String(parseInt(id.slice(0, 5), 16)).padStart(7, '0');
await db.connect();
const browser = await chromium.launch({ channel: 'chrome', headless: true });
let originalLanguage;
try {
  const users = await db.query('SELECT id,language FROM users WHERE id = ANY($1::uuid[]) AND fake_test', [[fixture.staffId, fixture.adminId]]);
  assert.equal(users.rowCount, 2);
  originalLanguage = users.rows.find(user => user.id === fixture.staffId).language;
  await db.query(`INSERT INTO posts(id, author_id, title, status, fake_test)
    VALUES ($1,$2,$3,'public',true), ($4,$5,$6,'unpublic',true)`,
  [id, fixture.staffId, title, other, fixture.adminId, title + '-private']);
  await db.query('INSERT INTO post_tel_numbers(post_id,tel) VALUES ($1,$2)', [id, phone]);
  await db.query(`INSERT INTO notifications(id,user_id,type,title,message,entity_type,entity_id)
    VALUES ($1,$2,'post',$3,'FAKE','post',$4), ($5,$2,'post',$3,'FAKE','post',$4),
           ($6,$7,'post',$3,'FAKE','post',$4)`,
  [notices[0], fixture.staffId, title, id, notices[1], notices[2], fixture.adminId]);
  for (const [lang, width] of [['th', 390], ['en', 1366]]) {
    await db.query('UPDATE users SET language=$1 WHERE id=$2 AND fake_test', [lang, fixture.staffId]);
    const context = await browser.newContext({ locale: lang, viewport: { width, height: 900 } });
    try {
      await context.addCookies([{ name: 'lang', value: lang, url: base }]);
      await context.route('**/*', r => new URL(r.request().url()).origin === base ? r.continue() : r.abort());
      const api = async (query, variables) => {
        const response = await context.request.post(base + '/api/graphql', {
          headers: { 'x-scope': 'web' }, data: { query, variables },
        });
        const payload = await response.json();
        assert.equal(payload.errors, undefined, 'community operation completes without resolver errors');
        return payload.data;
      };
      const visibility = async () => {
        const result = await api(`query Visibility($id: ID!, $user: ID!, $search: String!) {
          post(id: $id) { id }
          postsByUserId(user_id: $user) { id }
          posts(search: $search) { id }
        }`, { id: other, user: fixture.adminId, search: title });
        assert.equal(result.post, null, 'another author’s unpublished post is private');
        assert.ok(!result.postsByUserId.some(post => post.id === other));
        assert.deepEqual(result.posts.map(post => post.id), [id]);
      };
      await visibility();
      const page = await context.newPage();
      page.setDefaultTimeout(30000);
      for (const path of ['/register', '/forgot', '/chat?chat=FAKE', '/my/posts']) {
        const hydrated = path === '/my/posts' ? page.waitForResponse(r =>
          r.url().endsWith('/api/graphql') && r.request().postData()?.includes('SocialAuthAvailability')) : null;
        const response = await page.goto(base + path, { waitUntil: 'domcontentloaded' });
        if (hydrated) await hydrated;
        assert.equal(response.status(), 200, path);
        const requiresLogin = path.startsWith('/chat') || path === '/my/posts';
        if (requiresLogin) {
          const url = new URL(page.url());
          assert.equal(url.pathname, '/login');
          assert.equal(url.searchParams.get('next'), path);
        }
        await page.locator('form input:visible').first().waitFor();
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), path);
      }
      await page.locator('input[autocomplete="username"]').fill('retail-commercial-staff@example.invalid');
      await page.locator('input[autocomplete="current-password"]').fill(fixture.userPassword);
      // Read the real response before the login redirect disposes the old document.
      let signedIn = false;
      const observeLogin = async route => {
        if (!route.request().postData()?.includes('loginUser')) return route.fallback();
        const response = await route.fetch({ maxRedirects: 0 });
        signedIn = (await response.json()).data?.loginUser?.ok;
        await route.fulfill({ response });
      };
      await page.route(base + '/api/graphql', observeLogin);
      await page.locator('button[type=submit]').click();
      await page.waitForURL(base + '/my/posts', { waitUntil: 'domcontentloaded' });
      await page.unroute(base + '/api/graphql', observeLogin);
      assert.equal(signedIn, true, 'verified fixture signs in');
      await visibility();
      assert.equal((await api('mutation Remove($id: ID!) { deletePost(id: $id) }', { id: other })).deletePost, false);
      assert.equal((await api('mutation RemoveMany($ids: [ID!]!) { deletePosts(ids: $ids) }',
        { ids: [id, other] })).deletePosts, false);
      assert.equal((await db.query('SELECT id FROM posts WHERE id = ANY($1::uuid[]) AND fake_test', [[id, other]])).rowCount, 2);
      const row = page.getByRole('row').filter({ hasText: title });
      await row.first().waitFor();
      assert.equal(await page.locator('nav[aria-label="Breadcrumb"] a[href="/my"]').count(), 0);
      assert.equal(await row.count(), 1, 'only current user posts');
      const search = page.locator('.ant-input-search input').first();
      await search.fill(phone);
      const result = page.waitForResponse(r => r.url().endsWith('/api/graphql') && r.request().postData()?.includes(phone));
      await search.press('Enter');
      const body = await (await result).json();
      assert.deepEqual(body.data.myPosts.map(post => post.id), [id]);
      assert.equal(body.data.myPosts[0].tel_numbers[0].tel, phone);
      await row.getByRole('button', { name: /^(ลบ|Delete)$/ }).click();
      await page.getByRole('button', { name: /^(ยกเลิก|Cancel)$/ }).click();
      assert.equal((await db.query('SELECT id FROM posts WHERE id=$1', [id])).rowCount, 1);
      await row.locator('a[href="/post/' + id + '/edit"]').click();
      await page.locator('input[value="' + title + '"]').first().waitFor();
      await page.goto(base + '/my/posts');
      await row.locator('a[href="/post/' + id + '"]').click();
      await page.waitForURL(base + '/post/' + id);
      await page.getByText(title, { exact: true }).first().waitFor();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'post fits screen');
      await page.goto(base + '/post');
      await page.locator('a[href="/post/' + id + '"]').first().waitFor();
      assert.equal(await page.locator('a[href="/post/' + other + '"]').count(), 0);
      const own = notices[lang === 'th' ? 0 : 1];
      await page.goto(base + '/notification');
      await page.getByText(title, { exact: true }).first().waitFor();
      const query = 'query Notices { myNotifications { id is_read } myUnreadNotificationCount }';
      const initial = await api(query);
      assert.ok(initial.myNotifications.some(n => n.id === own && !n.is_read));
      assert.ok(!initial.myNotifications.some(n => n.id === notices[2]));
      const changes = await api(`mutation Flag($own: ID!, $other: ID!) {
        markNotificationRead(id: $own)
        foreign: markNotificationRead(id: $other)
        removeOther: deleteNotification(id: $other)
      }`, { own, other: notices[2] });
      assert.deepEqual(changes, { markNotificationRead: true, foreign: false, removeOther: false });
      assert.equal((await api(query)).myUnreadNotificationCount, initial.myUnreadNotificationCount - 1);
      assert.equal((await api('mutation Restore($id: ID!) { setNotificationRead(id:$id,isRead:false) }',
        { id: own })).setNotificationRead, true);
      assert.equal((await api('mutation Drop($id: ID!) { deleteNotification(id:$id) }', { id: own })).deleteNotification, true);
      assert.equal((await db.query('SELECT is_read FROM notifications WHERE id=$1', [notices[2]])).rows[0].is_read, false);
      if (lang === 'en') {
        await page.goto(base + '/my/posts');
        await row.getByRole('button', { name: 'Delete' }).click();
        const removed = page.waitForResponse(r => r.request().postData()?.includes('mutation DeletePost'));
        await page.locator('.ant-modal-confirm').getByRole('button', { name: 'Delete' }).click();
        assert.equal((await (await removed).json()).data?.deletePost, true);
        await row.waitFor({ state: 'hidden' });
        assert.equal((await db.query('SELECT id FROM posts WHERE id=$1', [id])).rowCount, 0);
      }
      console.log('PASS community login, layout, own posts, phone search, public list and notification ownership', lang, width);
    } finally { await context.close(); }
  }
} finally {
  await browser.close();
  try {
    if (originalLanguage !== undefined) {
      await db.query('UPDATE users SET language=$1 WHERE id=$2 AND fake_test', [originalLanguage, fixture.staffId]);
    }
    await db.query('DELETE FROM notifications WHERE id = ANY($1::uuid[]) AND entity_id=$2', [notices, id]);
    await db.query('DELETE FROM posts WHERE id = ANY($1::uuid[]) AND fake_test', [[id, other]]);
  }
  finally { await db.end(); }
}
