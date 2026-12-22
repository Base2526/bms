// /admin/ui-journeys: platform-admin gate on the real Web server; list, review and publish pages
// run bundled with a synthetic REST backend.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { INTERNAL_DETAIL, LANGUAGES, WIDTHS, assertClean, assertServerGate, bundlePage, openBundledPage, run, smokeOrigin } from './testing/admin-page-fixture.mjs';
const { chromium } = await import(process.env.BMS_PLAYWRIGHT_MODULE || 'playwright');
const base = smokeOrigin('http://localhost:3217');
const output = '.test-output/ui-journeys-browser';
await mkdir(output, { recursive: true });
const COPY = {
  th: { title: 'รีวิวเส้นทางใช้งาน', empty: 'ยังไม่มีรีวิวที่เผยแพร่', loading: 'กำลังโหลดรีวิว…', failed: /ยังเปิดรีวิวไม่ได้/, retry: 'ลองใหม่', publish: 'เผยแพร่รีวิว' },
  en: { title: 'UI journey reviews', empty: 'No reviews have been published yet.', loading: 'Loading reviews…', failed: /Reviews are unavailable/, retry: 'Try again', publish: 'Publish review' },
};
const PIXEL = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const id = '30000000-0000-4000-8000-000000000001';
const manifest = { schemaVersion: 1, title: 'FAKE เส้นทางขายหน้าร้าน', flowId: 'fake-flow', revision: 'abcdef1', environment: 'fixture', fixture: true, tenantScope: 'synthetic', privacyClassification: 'synthetic',
  reviewer: '1', captureContext: { platform: 'web', device: 'desktop', locales: ['th'], viewports: ['1280x900'], themes: ['light'] },
  nodes: [{ id: 'a', kind: 'screen', status: 'test-backed', title: 'FAKE เปิดบิล', image: { path: 'a.png', fixture: true, captureMethod: 'fixture' }, evidence: [{ label: 'FAKE log', path: 'a.txt', result: 'PASS' }] },
    { id: 'b', kind: 'screen', status: 'source-verified', title: 'FAKE รับเงิน', evidence: [] }], edges: [{ from: 'a', to: 'b', label: 'next' }] };
const review = { id, flow_id: 'fake-flow', title: manifest.title, source_revision: 'abcdef1', published_at: '2026-12-22T00:00:00Z' };

const list = await bundlePage('@/app/(admin)/admin/ui-journeys/page');
const detail = await bundlePage('@/app/(admin)/admin/ui-journeys/JourneyReviewClient', { id });
const publish = await bundlePage('@/app/(admin)/admin/ui-journeys/import/page');
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  for (const pathname of ['/admin/ui-journeys', '/admin/ui-journeys/import', `/admin/ui-journeys/${id}`])
    await run(`server gate ${pathname}`, () => assertServerGate(browser, base, pathname, COPY.th.title), { output, browser });
  for (const lang of LANGUAGES) for (const width of WIDTHS) {
    const T = COPY[lang];
    const open = async (bundle, setup) => {
      const state = { mode: 'ok', reviews: [], posts: [], delay: 0, ...setup };
      const rest = async (pathname, request) => {
        if (!pathname.startsWith('/api/admin/ui-journeys')) return undefined;
        if (state.delay) await new Promise(resolve => setTimeout(resolve, state.delay));
        if (state.mode === 'fail') return { status: 503, json: { error: INTERNAL_DETAIL } };
        if (pathname.endsWith('/asset')) return { contentType: 'image/png', body: Buffer.from(PIXEL, 'base64') };
        if (request.method() === 'POST') { state.posts.push(request.postDataJSON()); state.reviews = [review]; return { status: 201, json: { id } }; }
        return { json: pathname === '/api/admin/ui-journeys' ? { reviews: state.reviews } : { review: { ...review, manifest } } };
      };
      return { ...await openBundledPage(browser, bundle, { base, lang, width, rest }), state };
    };
    await run(`${lang}-${width} list: loading, failure, retry, empty`, async () => {
      const session = await open(list, { mode: 'fail', delay: 400 });
      const { page, state } = session;
      await page.getByText(T.loading, { exact: true }).waitFor();
      assert.equal(await page.getByText(T.empty, { exact: true }).count(), 0, 'loading is not an empty list');
      await page.getByRole('alert').getByText(T.failed).waitFor();
      Object.assign(state, { mode: 'ok', delay: 0 });
      await page.getByRole('button', { name: T.retry, exact: true }).click();
      await page.getByText(T.empty, { exact: true }).waitFor();
      await assertClean(session, 'list');
      await session.context.close();
    }, { output, browser });

    await run(`${lang}-${width} review`, async () => {
      const session = await open(detail, { mode: 'fail' });
      const { page, state } = session;
      await page.getByRole('alert').getByText(T.failed).waitFor();
      state.mode = 'ok';
      await page.getByRole('button', { name: T.retry, exact: true }).click();
      await page.getByRole('heading', { name: manifest.title, exact: true }).waitFor();
      await page.getByRole('button', { name: /FAKE รับเงิน/ }).last().click();
      await page.getByRole('heading', { name: 'FAKE รับเงิน', exact: true }).waitFor();
      await page.screenshot({ path: `${output}/${lang}-${width}-review.png`, fullPage: true });
      await assertClean(session, 'review');
      await session.context.close();
    }, { output, browser });

    await run(`${lang}-${width} publish once`, async () => {
      const session = await open(publish, {});
      const { page, state } = session;
      await page.getByRole('heading', { level: 1 }).waitFor();
      await page.locator('input[type=file]').setInputFiles({ name: 'bundle.json', mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify({ manifest, assets: [{ path: 'a.png', mime: 'image/png', sha256: 'f'.repeat(64), base64: PIXEL }] })) });
      const button = page.getByRole('button', { name: T.publish, exact: true });
      assert.ok(await button.isDisabled(), 'publishing needs the inspection confirmation');
      await page.getByRole('checkbox').check();
      state.delay = 250;
      await button.dblclick();
      await page.getByRole('status').getByText(id).waitFor();
      assert.equal(state.posts.length, 1, 'a double click must publish once');
      assert.deepEqual([state.posts[0].confirm, state.posts[0].inspectedPixels], [true, true]);
      await assertClean(session, 'publish');
      await session.context.close();
    }, { output, browser });
  }
} finally { await browser.close(); }
