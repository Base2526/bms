// /admin/restaurant-templates: a static catalogue, so there is no data load to fail or retry.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { LANGUAGES, WIDTHS, assertClean, openContext, run, smokeOrigin } from './testing/admin-page-fixture.mjs';
const { chromium } = await import(process.env.BMS_PLAYWRIGHT_MODULE || 'playwright');
const base = smokeOrigin('http://localhost:3217');
const output = '.test-output/restaurant-templates-browser';
await mkdir(output, { recursive: true });
const COPY = {
  th: { denied: /ต้องมีสิทธิ์ดูรายงาน/, title: 'แบบฟอร์มร้านอาหาร/คาเฟ่', scope: /ไม่เชื่อมกับข้อมูลร้าน/, search: 'ค้นหาแบบฟอร์ม', empty: 'ไม่พบแบบฟอร์ม',
    formTitle: 'บันทึกต้นทุนอาหาร % รายวัน', open: /เปิดในระบบ/, categories: 'การขายและการตลาด' },
  en: { denied: /Requires the report\.view permission/, title: 'Restaurant / café forms', scope: /not connected to shop records/, search: 'Search forms', empty: 'No form matches',
    formTitle: 'Daily food cost % log', open: /Open in BMS/, categories: 'Sales & marketing' },
};
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  for (const lang of LANGUAGES) for (const width of WIDTHS) {
    const T = COPY[lang];
    const open = async (permissions, downloads = []) => {
      const session = await openContext(browser, { base, lang, width, permissions, rest: (pathname, request) => {
        if (!pathname.startsWith('/api/bms/restaurant-templates/')) return undefined;
        downloads.push(new URL(request.url()));
        return { status: 200, headers: { 'Content-Disposition': 'attachment; filename="FAKE.xlsx"' }, contentType: 'application/octet-stream', body: 'FAKE' };
      } });
      await session.page.goto(`${base}/admin/restaurant-templates`, { waitUntil: 'domcontentloaded', timeout: 120_000 });
      return session;
    };
    await run(`${lang}-${width} no permission`, async () => {
      const session = await open(['product.view']);
      await session.page.getByText(T.denied).waitFor();
      assert.equal(await session.page.getByPlaceholder(T.search).count(), 0);
      await assertClean(session, 'no permission');
      await session.context.close();
    }, { output, browser });
    await run(`${lang}-${width} browse, search, download`, async () => {
      const downloads = [];
      const session = await open(['report.view'], downloads);
      const { page } = session;
      await page.getByRole('heading', { name: T.title, exact: true }).waitFor();
      await page.getByText(T.scope).waitFor();
      assert.equal(await page.locator('.ant-collapse-header').count(), 9);
      assert.match(await page.getByRole('link', { name: T.open }).first().getAttribute('href'), /^\/admin\//);
      const search = page.getByPlaceholder(T.search);
      await search.fill('zzz-no-such-form');
      await page.getByText(T.empty, { exact: true }).first().waitFor();
      assert.equal(await page.getByText(T.empty, { exact: true }).count(), 9, 'every category says it is empty');
      await search.fill(T.formTitle);
      const card = page.locator('.ant-collapse-content .ant-card').filter({ hasText: T.formTitle });
      await card.waitFor();
      for (const [name, format] of [[/Excel/, 'xlsx'], [/PDF/, 'pdf']]) {
        const saved = page.waitForEvent('download');
        await card.getByRole('link', { name }).click();
        await (await saved).cancel();
        const url = downloads.at(-1);
        assert.deepEqual([url.pathname, url.searchParams.get('format'), url.searchParams.get('lang')],
          ['/api/bms/restaurant-templates/fb-daily-food-cost', format, lang]);
      }
      await search.fill('');
      await page.locator('.ant-collapse-header').filter({ hasText: T.categories }).click();
      await page.screenshot({ path: `${output}/${lang}-${width}.png`, fullPage: true });
      await assertClean(session, 'templates');
      await session.context.close();
    }, { output, browser });
  }
} finally { await browser.close(); }
