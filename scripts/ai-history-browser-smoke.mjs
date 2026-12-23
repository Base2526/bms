// /admin/ai-history. The server layout needs a verified Administrator, so the gate is checked on
// the real Web server and the page itself runs bundled with a synthetic GraphQL backend.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { LANGUAGES, WIDTHS, assertClean, assertServerGate, bundlePage, graphqlFailure, openBundledPage, run, smokeOrigin } from './testing/admin-page-fixture.mjs';
const { chromium } = await import(process.env.BMS_PLAYWRIGHT_MODULE || 'playwright');
const base = smokeOrigin('http://localhost:3217');
const output = '.test-output/ai-history-browser';
await mkdir(output, { recursive: true });
const COPY = {
  th: { title: 'ประวัติการใช้ AI รายคำขอ', denied: 'หน้านี้สำหรับ Administrator เท่านั้น', empty: /ยังไม่มีคำขอที่บันทึกไว้/, retry: 'ลองใหม่', refresh: 'รีเฟรช', detail: 'รายละเอียดคำขอ',
    missing: 'ไม่พบข้อมูลในร้านนี้', unknown: /ไม่ทราบ \(1 ครั้งที่ยังไม่มีราคา\)/, status: 'สำเร็จ', notProof: /ไม่ใช่หลักฐานว่าทูลทำงานสำเร็จ/ },
  en: { title: 'AI request history', denied: 'Administrator access required', empty: /No captured requests/, retry: 'Try again', refresh: 'Refresh', detail: 'Request details',
    missing: 'No record for this tenant', unknown: /Unknown \(1 unpriced calls\)/, status: 'SUCCESS', notProof: /does not verify a tool result/ },
};
const row = { __typename: 'BmsAiRequestHistory', id: 'request-1', actor: 'fake@example.test', actorUserId: '1', surface: 'staff', feature: 'staff_assistant', channel: null, status: 'SUCCESS',
  createdAt: '2026-12-22T03:00:00Z', requestText: 'FAKE ขอยอดขายวันนี้ [ปกปิด]', requestCapture: 'TRUNCATED', points: 1, providerCalls: 1, unpricedCalls: 1, costUsd: null };
const detail = { ...row, __typename: 'BmsAiRequestHistoryItem', tenantId: 'FAKE', completedAt: '2026-12-22T03:00:02Z', replyText: 'FAKE คำตอบ', replyCapture: 'COMPLETE', completeness: 'COMPLETE',
  tools: [{ tool: 'get_sales', outcome: 'DENIED' }], proposalState: null, generatedFileId: null, inputTokens: null, outputTokens: null, usageEvents: [], creditLedger: [], toolAndBusinessAudits: [] };

const bundle = await bundlePage('@/app/(admin)/admin/ai-history/page');
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  await run('server gate', () => assertServerGate(browser, base, '/admin/ai-history', COPY.th.title), { output, browser });
  for (const lang of LANGUAGES) for (const width of WIDTHS) {
    const T = COPY[lang];
    const open = async setup => {
      const state = { list: 'ok', item: 'ok', rows: [], reads: 0, ...setup };
      const graphql = query => {
        if (query.includes('AiRequestHistoryItem')) return state.item === 'fail' ? graphqlFailure() : { data: { bmsAiRequestHistoryItem: state.item === 'missing' ? null : detail } };
        if (query.includes('AiLegacyUsageEvents')) return state.list === 'fail' ? graphqlFailure() : { data: { bmsAiLegacyUsageEvents: [] } };
        state.reads++;
        if (state.list === 'forbidden') return graphqlFailure('FORBIDDEN');
        return state.list === 'fail' ? graphqlFailure() : { data: { bmsAiRequestHistory: state.rows } };
      };
      return { ...await openBundledPage(browser, bundle, { base, lang, width, graphql }), state };
    };
    await run(`${lang}-${width} no permission`, async () => {
      const session = await open({ list: 'forbidden' });
      await session.page.getByText(T.denied, { exact: true }).waitFor();
      assert.equal(await session.page.locator('table').count(), 0);
      await assertClean(session, 'no permission');
      await session.context.close();
    }, { output, browser });
    await run(`${lang}-${width} failure, retry, detail`, async () => {
      const session = await open({ list: 'fail' });
      const { page, state } = session;
      await page.getByRole('heading', { name: T.title, exact: true }).waitFor();
      await page.getByRole('button', { name: T.retry, exact: true }).first().waitFor();
      assert.equal(await page.getByText(T.empty).count(), 0, 'a failed read must not claim there is no history');
      state.list = 'ok';
      for (const button of [0, 1]) if (await page.getByRole('button', { name: T.retry, exact: true }).count()) {
        await page.getByRole('button', { name: T.retry, exact: true }).first().click();
        await page.waitForFunction(({ name, left }) => [...document.querySelectorAll('button')].filter(b => b.innerText.trim() === name).length <= left, { name: T.retry, left: 1 - button });
      }
      await page.getByText(T.empty).first().waitFor();
      state.rows = [row];
      await page.getByRole('button', { name: T.refresh, exact: true }).click();
      const line = page.getByRole('row').filter({ hasText: 'fake@example.test' });
      await line.getByText(T.unknown).waitFor();
      await line.getByText(T.status, { exact: true }).waitFor();

      state.item = 'fail';
      await line.click();
      const drawer = page.getByRole('dialog').filter({ hasText: T.detail });
      await drawer.getByRole('button', { name: T.retry, exact: true }).waitFor();
      assert.equal(await drawer.getByText(T.missing, { exact: true }).count(), 0, 'a failed read is not a missing record');
      state.item = 'ok';
      await drawer.getByRole('button', { name: T.retry, exact: true }).click();
      await drawer.getByText('get_sales: DENIED', { exact: true }).waitFor();
      await drawer.getByText(T.notProof).waitFor();
      await page.waitForTimeout(400); // Drawer slide-in.
      await page.screenshot({ path: `${output}/${lang}-${width}.png` });
      await assertClean(session, 'history');
      await session.context.close();
    }, { output, browser });
  }
} finally { await browser.close(); }
