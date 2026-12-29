// The About dialog in the admin account menu, with a synthetic backend. No DB and no real server.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { LANGUAGES, WIDTHS, assertClean, graphqlFailure, openContext, run, smokeOrigin, toast } from './testing/admin-page-fixture.mjs';
const { chromium } = await import(process.env.BMS_PLAYWRIGHT_MODULE || 'playwright');
const base = smokeOrigin('http://localhost:3217');
const output = '.test-output/about-dialog-browser';
await mkdir(output, { recursive: true });

const COPY = {
  th: { menu: 'เมนูบัญชีของฉัน', about: 'เกี่ยวกับ BMS POS+', old: /หน้านี้เปิดค้างจากรุ่นก่อน/, unknown: /ตรวจไม่ได้ว่าหน้านี้/, reload: 'รีเฟรช', copy: 'คัดลอกทั้งหมด', copied: 'คัดลอกแล้ว', ok: 'ปกติ', down: 'ติดต่อไม่ได้', none: 'ตรวจไม่ได้', cloud: 'Cloud', local: /Retail Local/ },
  en: { menu: 'Account menu', about: 'About BMS POS+', old: /This page is from an earlier version/, unknown: /Could not check whether this page/, reload: 'Reload', copy: 'Copy all', copied: /copied/i, ok: 'Working', down: 'Not reachable', none: 'Not known', cloud: 'Cloud', local: /Retail Local/ },
};
const COMMIT = 'abcdef123456';
/** A drawer, menu or dialog that is still sliding ignores clicks and has no final look yet. */
const settled = page => page.waitForFunction(() => !document.querySelector('[class*="-motion"], [class*="-enter"], [class*="-appear"], [class*="-leave-active"]')
  && document.getAnimations().every(animation => animation.playState !== 'running' || animation.effect?.getTiming().iterations === Infinity));

const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  for (const lang of LANGUAGES) for (const width of WIDTHS) {
    const T = COPY[lang];
    const open = async (state, platform = true) => {
      const session = await openContext(browser, { base, lang, width, permissions: ['order.view'], graphql: async query => {
        if (query.includes('bmsServerAbout')) {
          state.asked = (state.asked ?? 0) + 1;
          return state.about ? { data: { bmsServerRelease: state.release ?? null, bmsServerAbout: { __typename: 'BmsServerAbout', ...state.about } } } : graphqlFailure();
        }
        if (query.includes('bmsIsPlatformAdmin')) return { data: { myBmsPermissions: ['order.view'], bmsIsPlatformAdmin: platform, bmsStoreProfile: { businessArchetype: 'retail' },
          bmsKitchenBoardEnabled: false, bmsWastageEnabled: false, bmsPackToolsConfigured: false, bmsActingTenant: null, bmsChannelHealthCount: 0, bmsInboxUnreadCount: 0,
          bmsMyMentionsUnreadCount: 0, bmsRestockReadyCount: 0, bmsMe: { id: '1', email: 'fake@example.test', language: lang, tenant: { id: 'FAKE', slug: 'fake' } } } };
        if (query.includes('bmsAiProviderHealthCount')) return { data: { bmsAiProviderHealthCount: 0 } };
        return undefined;
      } });
      const { page } = session;
      await page.addInitScript(() => {
        window.copied = [];
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async text => { window.copied.push(text); } } });
      });
      await page.goto(`${base}/admin/profile`, { waitUntil: 'domcontentloaded', timeout: 120_000 });
      if (width < 768) { await page.locator('.ant-layout button, header button').first().click(); await page.locator('.ant-drawer-open').waitFor(); await settled(page); }
      await page.getByRole('button', { name: T.menu, exact: true }).locator('visible=true').first().click();
      await page.locator('.ant-dropdown-menu:visible').first().waitFor();
      await settled(page);
      return { ...session, dialog: page.getByRole('dialog', { name: T.about }), item: page.getByRole('menuitem', { name: T.about }), row: name => page.locator(`[data-about-row="${name}"] dd`) };
    };

    await run(`${lang}-${width} old page, copy and reload`, async () => {
      const state = { release: COMMIT, about: { builtAt: '2020-01-02T03:04:05.000Z', deployment: 'CLOUD', databaseOk: true } };
      const { context, page, errors, dialog, item, row } = await open(state);
      assert.equal(state.asked ?? 0, 0, 'nothing is asked before the dialog opens');
      await item.click();
      await dialog.getByText(T.old).waitFor();
      assert.equal(await row('build').innerText(), COMMIT.slice(0, 9));
      assert.match(await row('built').innerText(), lang === 'th' ? /2563/ : /2020/);
      assert.equal(await row('deployment').innerText(), T.cloud);
      assert.equal(await row('web').innerText(), T.ok);
      assert.equal(await row('database').innerText(), T.ok);
      assert.match(await row('browser').innerText(), /^Chrome \d+ · \w+/);
      assert.equal(await row('screen').innerText(), `${width} × 900`);
      await settled(page);
      await page.screenshot({ path: `${output}/${lang}-${width}-old.png` });
      await dialog.getByRole('button', { name: T.copy }).click();
      await toast(page, T.copied);
      const [text] = await page.evaluate(() => window.copied);
      for (const part of [T.about, COMMIT.slice(0, 9), T.cloud, `${width} × 900`]) assert.ok(text.includes(part), `copied text has ${part}`);
      assert.doesNotMatch(text, /example\.test|FAKE|localhost|http/i, 'copied text names no person, shop or address');
      await assertClean({ page, errors }, 'about dialog');
      await Promise.all([page.waitForEvent('load'), dialog.getByRole('button', { name: T.reload }).click()]);
      await context.close();
    }, { output, browser });

    await run(`${lang}-${width} database down and unknown build`, async () => {
      const { context, page, errors, dialog, item, row } = await open({ about: { builtAt: null, deployment: 'RETAIL_LOCAL', databaseOk: false } });
      await item.click();
      await dialog.getByText(T.unknown).waitFor();
      assert.equal(await row('database').innerText(), T.down);
      assert.match(await row('deployment').innerText(), T.local);
      assert.equal(await dialog.getByRole('button', { name: T.reload }).count(), 0);
      await assertClean({ page, errors }, 'database down');
      await context.close();
    }, { output, browser });

    await run(`${lang}-${width} server cannot answer`, async () => {
      const { context, page, errors, dialog, item, row } = await open({ about: null });
      await item.click();
      await dialog.getByText(T.unknown).waitFor();
      assert.equal(await row('web').innerText(), T.down);
      assert.equal(await row('database').innerText(), T.none, 'an unanswered check is not a broken database');
      await assertClean({ page, errors }, 'server down');
      await context.close();
    }, { output, browser });

    await run(`${lang}-${width} shop staff never see it`, async () => {
      const state = { about: null };
      const { context, page, item } = await open(state, false);
      await page.locator('.ant-dropdown-menu:visible').first().waitFor();
      assert.equal(await item.count(), 0);
      assert.equal(state.asked ?? 0, 0);
      await context.close();
    }, { output, browser });
  }
} finally { await browser.close(); }
