// /admin/restaurant-planning with a synthetic planner backend: no DB and no real shop figures.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { LANGUAGES, WIDTHS, assertClean, graphqlFailure, openContext, run, smokeOrigin, toast } from './testing/admin-page-fixture.mjs';
const { chromium } = await import(process.env.BMS_PLAYWRIGHT_MODULE || 'playwright');
const base = smokeOrigin('http://localhost:3217');
const output = '.test-output/restaurant-planning-browser';
await mkdir(output, { recursive: true });
const COPY = {
  th: { title: 'วางแผนเปิดร้านและกระแสเงินสด', denied: 'ไม่มีสิทธิ์ดูรายงานและข้อมูลสินค้า', failed: 'โหลดข้อมูลแผนไม่สำเร็จ', retry: 'ลองใหม่', empty: 'ยังไม่มีแผนที่บันทึก',
    preview: 'ตรวจตัวเลขจากเซิร์ฟเวอร์ก่อนบันทึก', confirm: 'ยืนยันบันทึกฉบับแผนนี้?', save: 'ตรวจและบันทึกฉบับใหม่', saved: 'บันทึกเวอร์ชันแล้ว', conflict: 'มีผู้แก้ฉบับนี้แล้ว กรุณาโหลดข้อมูลใหม่',
    unknown: /ยังไม่ยืนยันผล|ยืนยันผล|ตรวจรายการล่าสุด/, scenario: 'สถานการณ์', projection: /ประมาณการรายเดือน · FAKE กรณีฐาน · v1/, plan: 'ชื่อแผน', name: 'ชื่อสถานการณ์', source: 'ที่มา/เหตุผลของสมมติฐาน' },
  en: { title: 'Restaurant opening and cash flow plan', denied: 'You do not have report and product view access', failed: 'Could not load plans', retry: 'Try again', empty: 'No saved plans yet',
    preview: 'Review server calculation before saving', confirm: 'Save this planning version?', save: 'Review and save new version', saved: 'Version saved', conflict: 'This version changed elsewhere. Reload before saving.',
    unknown: /result|latest record/i, scenario: 'Scenario', projection: /Monthly projection · FAKE กรณีฐาน · v1/, plan: 'Plan name', name: 'Scenario name', source: 'Assumption source / reason' },
};
const ALL = ['product.view', 'product.edit', 'report.view'];

function backend() {
  const state = { mode: 'ok', plans: [], previews: 0, saves: [], save: 'ok' };
  const projection = { status: 'INCOMPLETE', runwayStatus: 'UNKNOWN', startupCostTotal: null, incompleteReasons: ['SALES_ASSUMPTIONS_INCOMPLETE'],
    months: [{ month: '2026-12', estimatedSales: '100000.00', estimatedCostOfSales: null, monthlyCosts: '20000.00', oneTimeCosts: '0.00', netCashFlow: null, closingCash: null, operatingProfit: null }],
    economics: { status: 'INCOMPLETE', capacityStatus: 'UNKNOWN', paybackStatus: 'UNKNOWN', reasons: ['CAPACITY_ASSUMPTIONS_INCOMPLETE'] } };
  const graphql = async (query, variables) => {
    if (query.includes('bmsRestaurantLaunchLocations')) return { data: { bmsRestaurantLaunchLocations: [{ id: 'hq', name: 'FAKE HQ', branchCode: '00000', active: true }] } };
    if (query.includes('RestaurantLaunchPlans(')) return state.mode === 'fail' ? graphqlFailure() : { data: { bmsRestaurantLaunchPlans: state.plans } };
    if (query.includes('RestaurantLaunchHistory(')) return { data: { bmsRestaurantLaunchScenarioHistory: [] } };
    if (query.includes('RestaurantLaunchPreview(')) {
      state.previews++;
      await new Promise(resolve => setTimeout(resolve, 200));
      return { data: { bmsPreviewRestaurantLaunchScenario: { status: 'OK', input: variables.input, projection } } };
    }
    if (query.includes('mutation SaveRestaurantLaunchScenario')) {
      const input = variables.input;
      state.saves.push(input);
      if (state.save === 'lost') return 'abort';
      const result = value => ({ data: { bmsSaveRestaurantLaunchScenario: { errorCode: null, planId: null, scenarioId: null, version: null, replayed: false, ...value } } });
      if (state.save === 'conflict') return result({ status: 'VERSION_CONFLICT' });
      const now = '2026-12-22T00:00:00Z';
      state.plans = [{ id: 'plan', locationId: null, title: input.planTitle, createdAt: now, updatedAt: now,
        scenarios: [{ id: 'scenario', title: input.scenarioTitle, currentVersion: 1, currency: 'THB', input: input.input, projection, updatedAt: now }] }];
      return result({ status: 'SAVED', planId: 'plan', scenarioId: 'scenario', version: 1 });
    }
    return undefined;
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
      await session.page.goto(`${base}/admin/restaurant-planning`, { waitUntil: 'domcontentloaded', timeout: 120_000 });
      return { ...session, state };
    };
    await run(`${lang}-${width} no permission`, async () => {
      const session = await open(['product.view']);
      await session.page.getByText(T.denied, { exact: true }).waitFor();
      await assertClean(session, 'no permission');
      await session.context.close();
    }, { output, browser });

    await run(`${lang}-${width} failure, retry, empty`, async () => {
      const session = await open(ALL, state => { state.mode = 'fail'; });
      const { page, state } = session;
      const alert = page.getByRole('alert').filter({ hasText: T.failed });
      await alert.waitFor();
      state.mode = 'ok';
      await alert.getByRole('button', { name: T.retry, exact: true }).click();
      await page.getByText(T.empty, { exact: true }).waitFor();
      await alert.waitFor({ state: 'detached' });
      await assertClean(session, 'empty');
      await session.context.close();
    }, { output, browser });

    await run(`${lang}-${width} review and save once`, async () => {
      const session = await open(ALL);
      const { page, state } = session;
      await page.getByLabel(T.plan, { exact: true }).fill('FAKE แผนเปิดร้านชื่อยาวสำหรับทดสอบ');
      await page.getByLabel(T.name, { exact: true }).fill('FAKE กรณีฐาน');
      await page.getByLabel(T.source, { exact: true }).fill('FAKE assumption');
      const review = page.getByRole('button', { name: T.preview });
      const dialog = page.getByRole('dialog').filter({ hasText: T.confirm });
      const save = () => dialog.getByRole('button', { name: T.save, exact: true });

      await review.dblclick();
      await dialog.waitFor();
      await page.waitForTimeout(400);
      assert.equal(state.previews, 1, 'a double click must open one review');
      assert.equal(await dialog.count(), 1);
      state.save = 'lost';
      await save().dblclick();
      await toast(page, T.unknown);
      await dialog.waitFor({ state: 'detached' });
      assert.equal(state.saves.length, 1);

      state.save = 'ok';
      await review.click();
      await save().click();
      await toast(page, T.saved);
      assert.equal(state.saves.length, 2);
      assert.equal(state.saves[1].requestId, state.saves[0].requestId, 'the same content after a lost answer must replay one request');
      assert.deepEqual([state.saves[1].expectedVersion, state.saves[1].confirmed, state.saves[1].input.averageTicket], [0, true, null]);

      await page.getByText(T.projection).waitFor();
      state.save = 'conflict';
      await review.click();
      await save().click();
      await toast(page, T.conflict);
      assert.equal(state.saves[2].expectedVersion, 1);
      assert.notEqual(state.saves[2].requestId, state.saves[1].requestId, 'an answered request is never reused');
      const body = await page.locator('body').innerText();
      assert.doesNotMatch(body, /SALES_ASSUMPTIONS_INCOMPLETE|CAPACITY_ASSUMPTIONS_INCOMPLETE/, 'reason codes must be readable');
      await dialog.waitFor({ state: 'detached' });
      await page.screenshot({ path: `${output}/${lang}-${width}.png`, fullPage: true });
      await assertClean(session, 'planner');
      await session.context.close();
    }, { output, browser });
  }
} finally { await browser.close(); }
