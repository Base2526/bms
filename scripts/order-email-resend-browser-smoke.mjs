// /admin/orders: order emails that were not sent, with a synthetic backend. No DB, no mail provider.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { LANGUAGES, WIDTHS, assertClean, graphqlFailure, openContext, run, smokeOrigin, toast } from './testing/admin-page-fixture.mjs';
const { chromium } = await import(process.env.BMS_PLAYWRIGHT_MODULE || 'playwright');
const base = smokeOrigin('http://localhost:3217');
const output = '.test-output/order-email-resend-browser';
await mkdir(output, { recursive: true });

const COPY = {
  th: { title: n => `มีอีเมลสถานะออร์เดอร์ ${n} ฉบับที่ระบบจะไม่ส่งซ้ำเอง`, unknown: 'ไม่ทราบว่าลูกค้าได้รับหรือไม่', failed: 'ส่งไม่สำเร็จ', old: /เกิน 24 ชั่วโมงแล้ว/,
    resend: 'ส่งอีเมลซ้ำ', twice: /จะได้ซ้ำอีกฉบับ/, cancel: /ยกเลิก/, queued: /นำเข้าคิวส่งแล้ว/, changed: /ไม่ได้ส่งซ้ำ/, error: 'การทำรายการล้มเหลว', load: /โหลดรายการอีเมลที่ส่งไม่สำเร็จไม่ได้/, page: /คำขอร้านอาหารจากแชท/ },
  en: { title: n => `${n} order status emails will not be sent again automatically`, unknown: 'We do not know whether the customer got it', failed: 'Not sent', old: /Older than 24 hours/,
    resend: 'Send again', twice: /would get a second copy/, cancel: /Cancel/, queued: /Added to the queue/, changed: /Nothing was sent/, error: 'Action failed', load: /Could not load the emails/, page: /Restaurant chat requests/ },
};
const email = (n, extra = {}) => ({ __typename: 'BmsHeldOrderEmail', id: `${n}0000000-0000-4000-8000-000000000000`, orderId: `${n}aaaaaaa-0000-4000-8000-000000000000`,
  statusKey: 'paid', status: 'UNKNOWN', attempts: 1, createdAt: '2026-12-23T04:00:00.000Z', canResend: true, ...extra });

const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  for (const lang of LANGUAGES) for (const width of WIDTHS) {
    const T = COPY[lang];
    const open = async (permissions, held) => {
      const state = { held, sent: [], answer: 'QUEUED' };
      const session = await openContext(browser, { base, lang, width, permissions, graphql: async (query, variables) => {
        if (query.includes('bmsResendOrderStatusEmail')) {
          state.sent.push(variables);
          if (state.answer === 'fail') return graphqlFailure();
          state.held = state.held.filter(row => row.id !== variables.emailId);
          return { data: { bmsResendOrderStatusEmail: state.answer } };
        }
        if (query.includes('bmsHeldOrderEmails')) return state.held === 'fail' ? graphqlFailure() : { data: { bmsHeldOrderEmails: state.held } };
        if (query.includes('bmsOrders(')) return { data: { bmsOrders: [] } };
        if (query.includes('bmsOrderLocations')) return { data: { bmsOrderLocations: [] } };
        return undefined;
      } });
      await session.page.goto(`${base}/admin/orders`, { waitUntil: 'domcontentloaded', timeout: 120_000 });
      return { ...session, state, row: item => session.page.locator(`[data-held-email="${item.id}"]`) };
    };
    const confirm = page => page.locator('.ant-popconfirm:visible');

    await run(`${lang}-${width} resend`, async () => {
      const first = email(1), failed = email(2, { status: 'FAILED', statusKey: 'shipped', attempts: 5 }), old = email(3, { canResend: false });
      const session = await open(['order.view', 'order.cancel'], [first, failed, old]);
      const { page, state, row } = session;
      await page.getByText(T.title(3), { exact: true }).waitFor();
      await row(first).getByText(T.unknown, { exact: true }).waitFor();
      await row(failed).getByText(T.failed, { exact: true }).waitFor();
      await row(old).getByText(T.old).waitFor();
      assert.equal(await row(old).getByRole('button').count(), 0, 'an old message cannot be sent again');
      await page.screenshot({ path: `${output}/held-${lang}-${width}.png`, fullPage: true });

      await row(first).getByRole('button', { name: T.resend, exact: true }).click();
      await confirm(page).getByText(T.twice).waitFor();
      await confirm(page).getByRole('button', { name: T.cancel }).click();
      await confirm(page).waitFor({ state: 'hidden' });
      assert.equal(state.sent.length, 0, 'nothing is sent before the confirmation');

      state.answer = 'fail';
      await row(first).getByRole('button', { name: T.resend, exact: true }).click();
      await confirm(page).getByRole('button', { name: T.resend, exact: true }).click();
      await toast(page, T.error);
      await row(first).waitFor();

      state.answer = 'QUEUED';
      await row(first).getByRole('button', { name: T.resend, exact: true }).click();
      await confirm(page).getByRole('button', { name: T.resend, exact: true }).click();
      await toast(page, T.queued);
      await row(first).waitFor({ state: 'detached' });
      assert.deepEqual(state.sent.at(-1), { orderId: first.orderId, emailId: first.id, expectedAttempts: 1 });

      state.answer = 'NOT_HELD';
      await row(failed).getByRole('button', { name: T.resend, exact: true }).click();
      await confirm(page).getByRole('button', { name: T.resend, exact: true }).click();
      await toast(page, T.changed);
      assert.equal(state.sent.length, 3);
      await assertClean(session, 'resend');
      await session.context.close();
    }, { output, browser });

    await run(`${lang}-${width} read only, empty and unreadable`, async () => {
      const reader = await open(['order.view'], [email(1)]);
      await reader.row(email(1)).getByText(T.unknown, { exact: true }).waitFor();
      assert.equal(await reader.page.getByRole('button', { name: T.resend, exact: true }).count(), 0);
      await assertClean(reader, 'read only');
      await reader.context.close();

      const empty = await open(['order.view', 'order.cancel'], []);
      await empty.page.getByRole('heading', { name: T.page }).waitFor();
      assert.equal(await empty.page.locator('[data-held-email]').count(), 0);
      assert.equal(await empty.page.getByText(T.load).count(), 0);
      await empty.context.close();

      const broken = await open(['order.view', 'order.cancel'], 'fail');
      await broken.page.getByText(T.load).waitFor();
      await broken.page.getByRole('heading', { name: T.page }).waitFor();
      await assertClean(broken, 'unreadable');
      await broken.context.close();
    }, { output, browser });
  }
} finally { await browser.close(); }
