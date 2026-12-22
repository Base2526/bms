// /admin/payroll with a stateful synthetic backend: no DB, no real wages.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { LANGUAGES, WIDTHS, assertClean, graphqlFailure, openContext, run, smokeOrigin, toast } from './testing/admin-page-fixture.mjs';
const { chromium } = await import(process.env.BMS_PLAYWRIGHT_MODULE || 'playwright');
const base = smokeOrigin('http://localhost:3217');
const output = '.test-output/payroll-browser';
await mkdir(output, { recursive: true });

const COPY = {
  th: { title: 'เงินเดือนและ OT', subtitle: /คำนวณยอดก่อนหัก/, noAccess: /ไม่มีสิทธิ์ดูข้อมูลเงินเดือน/, failed: 'โหลดข้อมูลเงินเดือนไม่สำเร็จ', retry: 'ลองใหม่',
    noRule: /ยังไม่มีกฎค่าจ้างที่อนุมัติ/, none: 'ยังไม่มีข้อมูล', compute: 'คำนวณ/คำนวณใหม่ (ร่าง)', gross: /รวมก่อนหัก/, draft: 'ร่าง', approved: 'อนุมัติแล้ว',
    approve: 'อนุมัติ', approveTitle: 'อนุมัติรอบเงินเดือนนี้?', entries: 'เวลาทำงาน', runs: 'รอบเงินเดือน', confirm: 'ยืนยัน', confirmed: 'ยืนยันแล้ว',
    self: 'ยืนยันเวลาทำงานของตัวเองไม่ได้', locked: 'เดือนนี้อนุมัติแล้ว ยกเลิกรอบก่อนแก้ไข', void: 'ยกเลิก', cancel: 'ยกเลิก', ok: 'สำเร็จ', issue: 'มี OT ที่ไม่ได้อนุมัติ (ไม่จ่าย)', forbidden: 'คุณไม่มีสิทธิ์ในสาขานี้' },
  en: { title: 'Payroll & OT', subtitle: /Gross pay from confirmed work time/, noAccess: /You cannot view payroll/, failed: 'Could not load payroll', retry: 'Try again',
    noRule: /No approved wage rule set yet/, none: 'No data yet', compute: 'Compute / recompute draft', gross: /Gross/, draft: 'Draft', approved: 'Approved',
    approve: 'Approve', approveTitle: 'Approve this payroll run?', entries: 'Work time', runs: 'Payroll runs', confirm: 'Confirm', confirmed: 'Confirmed',
    self: 'You cannot confirm your own time', locked: 'This month is approved; void the run before changing it', void: 'Void', cancel: 'Cancel', ok: 'Done', issue: 'Unapproved OT (unpaid)', forbidden: 'You do not have access to this branch' },
};
const ALL = ['payroll.view', 'payroll.manage', 'payroll.approve'];
const MAIN = '10000000-0000-4000-8000-000000000001';

function backend() {
  const state = { mode: 'ok', reads: 0, commands: [], rules: false, run: null, delay: 0,
    entries: [['own', 'FAKE ผู้จัดการ'], ['staff', 'FAKE พนักงานชื่อยาวมากสำหรับทดสอบการตัดคำ']].map(([id, userName]) => ({ id, userId: id, userName, locationId: MAIN,
      workDate: '2026-12-10', startedAt: '2026-12-10T02:00:00Z', endedAt: '2026-12-10T12:00:00Z', breakMinutes: 60, workedMinutes: 540,
      dayType: 'WORKDAY', otApproved: false, source: 'MANUAL', rosterId: null, status: 'RECORDED', note: null, version: 1 })) };
  const answer = (field, status, data = null) => ({ data: { [field]: { __typename: 'BmsPayrollResult', status, data } } });
  const line = { userId: 'staff', name: 'FAKE พนักงาน', locationId: MAIN, payBasis: 'DAILY', rateMinor: '50000', confirmedEntries: 1, unconfirmedEntries: 0,
    regularMinutes: 480, workdayOtMinutes: 0, holidayMinutes: 0, holidayOtMinutes: 0, unapprovedOtMinutes: 60, baseMinor: '50000', workdayOtMinor: '0',
    holidayMinor: '0', holidayOtMinor: '0', grossMinor: '50000', issues: ['OT_NOT_APPROVED'] };
  const graphql = async (query, variables) => {
    if (query.includes('bmsPayrollWorkspace')) {
      state.reads++;
      if (state.mode === 'fail') return graphqlFailure();
      if (state.mode === 'forbidden') return answer('bmsPayrollWorkspace', 'BRANCH_FORBIDDEN');
      return answer('bmsPayrollWorkspace', 'OK', { periodMonth: variables.periodMonth, allBranchesAllowed: true, entriesTruncated: false,
        locations: [{ id: MAIN, name: 'FAKE สาขาหลัก', branchCode: '00000' }], employees: state.entries.map(e => ({ id: e.userId, name: e.userName, posOnly: false })),
        ruleSets: state.rules ? [{ id: 'rule', version: 1, title: 'FAKE rules', status: 'APPROVED', standardMinutesPerDay: 480, workdayOtBps: 15000,
          holidayWorkDailyBps: 20000, holidayOtBps: 30000, sourceNote: 'FAKE', reviewNote: 'FAKE' }] : [],
        rates: [], holidays: [], entries: state.rules ? state.entries : [], runs: state.run ? [{ ...state.run, periodMonth: variables.periodMonth }] : [] });
    }
    const field = query.match(/mutation Payroll_(\w+)/)?.[1];
    if (!field) return undefined;
    const input = variables.input;
    state.commands.push({ field, input });
    if (state.delay) await new Promise(resolve => setTimeout(resolve, state.delay));
    if (field === 'bmsComputePayrollRun') {
      state.run = { id: '20000000-0000-4000-8000-000000000001', locationId: null, status: 'DRAFT', version: 1, currency: 'THB', grossMinor: '50000',
        blockingIssueCount: 0, result: { lines: [line], grossMinor: '50000', blockingIssueCount: 0 } };
      return answer(field, 'OK', {});
    }
    if (field === 'bmsApprovePayrollRun') { state.run = { ...state.run, status: 'APPROVED', version: 2 }; return answer(field, 'OK', {}); }
    if (state.run?.status === 'APPROVED') return answer(field, 'PERIOD_LOCKED');
    if (field === 'bmsConfirmPayrollTimeEntry') {
      if (input.entryId === 'own') return answer(field, 'SELF_CONFIRMATION_FORBIDDEN');
      state.entries = state.entries.map(e => e.id === input.entryId ? { ...e, status: 'CONFIRMED', version: 2 } : e);
      return answer(field, 'OK', {});
    }
    return answer(field, 'OK', {});
  };
  return { state, graphql };
}

const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  for (const lang of LANGUAGES) for (const width of WIDTHS) {
    const T = COPY[lang];
    const open = async (permissions, setup = () => {}) => {
      const { state, graphql } = backend();
      setup(state);
      const session = await openContext(browser, { base, lang, width, permissions, graphql });
      await session.page.goto(`${base}/admin/payroll`, { waitUntil: 'domcontentloaded', timeout: 120_000 });
      return { ...session, state };
    };

    await run(`${lang}-${width} no permission`, async () => {
      const session = await open(['report.view']);
      await session.page.getByText(T.noAccess).waitFor();
      assert.equal(session.state.reads, 0, 'wage data must not be requested without payroll.view');
      await assertClean(session, 'no permission');
      await session.context.close();
    }, { output, browser });

    await run(`${lang}-${width} load failure and retry`, async () => {
      const session = await open(ALL, state => { state.mode = 'fail'; });
      const { page, state } = session;
      await page.getByText(T.failed, { exact: true }).waitFor();
      assert.equal(await page.getByText(T.noRule).count(), 0, 'a failed read must not claim there are no wage rules');
      state.mode = 'forbidden';
      await page.getByRole('button', { name: T.retry, exact: true }).click();
      await page.getByText(T.forbidden, { exact: true }).waitFor();
      state.mode = 'ok';
      await page.getByRole('button', { name: T.retry, exact: true }).click();
      await page.getByText(T.noRule).waitFor();
      await page.getByText(T.none, { exact: true }).first().waitFor();
      assert.ok(await page.getByRole('button', { name: T.compute, exact: true }).isDisabled(), 'no approved rules: nothing to compute');
      await assertClean(session, 'empty');
      await session.context.close();
    }, { output, browser });

    await run(`${lang}-${width} confirm, compute, approve, locked`, async () => {
      const session = await open(ALL, state => { state.rules = true; state.delay = 250; });
      const { page, state } = session;
      const tab = async name => {
        const target = page.getByRole('tab', { name, exact: true });
        await target.click();
        await page.waitForFunction(label => [...document.querySelectorAll('[role=tab][aria-selected=true]')].some(t => t.textContent === label), name);
      };
      await page.getByText(T.subtitle).first().waitFor();

      await tab(T.entries);
      const confirmRow = async name => {
        await page.getByRole('row').filter({ hasText: name }).getByRole('button', { name: T.confirm, exact: true }).click();
        const dialog = page.getByRole('dialog');
        await dialog.getByRole('button', { name: T.confirm, exact: true }).click();
        return dialog;
      };
      const dialog = await confirmRow('FAKE ผู้จัดการ');
      await toast(page, T.self);
      assert.ok(await dialog.isVisible(), 'a refused confirmation keeps the form open');
      await dialog.getByRole('button', { name: T.cancel, exact: true }).click();
      await dialog.waitFor({ state: 'hidden' });
      await confirmRow('FAKE พนักงาน');
      await page.getByRole('row').filter({ hasText: 'FAKE พนักงาน' }).getByText(T.confirmed, { exact: true }).waitFor();

      await tab(T.runs);
      const before = state.commands.length;
      await page.getByRole('button', { name: T.compute, exact: true }).dblclick();
      const card = page.locator('.ant-card').filter({ hasText: 'THB 500.00' }).last();
      await card.getByText(T.draft, { exact: true }).waitFor();
      const computed = state.commands.slice(before);
      assert.equal(computed.length, 1, 'a double click must compute once');
      assert.match(computed[0].input.requestKey, /^[0-9a-f-]{36}$/);
      assert.ok(!('tenantId' in computed[0].input), 'the server derives the shop');
      await card.getByText(T.gross).first().waitFor();
      await card.getByText(T.issue, { exact: true }).waitFor();
      assert.match(await card.getByRole('link', { name: /Excel/ }).getAttribute('href'),
        new RegExp(`^/api/bms/payroll/runs/[0-9a-f-]{36}/export\\?format=xlsx&lang=${lang}$`));

      await card.getByRole('button', { name: T.approve, exact: true }).click();
      const approval = page.getByRole('dialog').filter({ hasText: T.approveTitle });
      // The server refuses an approval without a note, so the dialog must not send one.
      await approval.getByRole('button', { name: T.approve, exact: true }).click();
      assert.equal(state.commands.filter(c => c.field === 'bmsApprovePayrollRun').length, 0, 'an empty note must not be sent');
      await approval.getByRole('textbox').fill('FAKE reviewed');
      await approval.getByRole('button', { name: T.approve, exact: true }).dblclick();
      await card.getByText(T.approved, { exact: true }).waitFor();
      const approvals = state.commands.filter(c => c.field === 'bmsApprovePayrollRun');
      assert.equal(approvals.length, 1, 'a double click must approve once');
      assert.deepEqual([approvals[0].input.expectedVersion, approvals[0].input.approvalNote, approvals[0].input.confirmed], [1, 'FAKE reviewed', true]);
      assert.equal(await card.getByRole('button', { name: T.approve, exact: true }).count(), 0, 'an approved run cannot be approved again');
      await approval.waitFor({ state: 'hidden' });
      const clipped = await card.evaluate(node => [node.querySelector('.ant-card-head-title'), ...node.querySelectorAll('table')].filter(part => {
        const box = part.closest('.ant-table-content') ?? part;
        return part.tagName === 'TABLE' ? getComputedStyle(box).overflowX === 'visible' && part.scrollWidth > node.clientWidth : part.scrollWidth > part.clientWidth + 1;
      }).length);
      assert.equal(clipped, 0, 'pay amounts must not be cut off');

      await tab(T.entries);
      await confirmRow('FAKE ผู้จัดการ');
      await toast(page, T.locked);
      await page.screenshot({ path: `${output}/${lang}-${width}.png`, fullPage: true });
      await assertClean(session, 'payroll');
      await session.context.close();
    }, { output, browser });
  }
} finally { await browser.close(); }
