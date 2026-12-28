// /admin/buffet with a synthetic backend: no DB, no real shop figures.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { LANGUAGES, WIDTHS, assertClean, graphqlFailure, openContext, run, smokeOrigin } from './testing/admin-page-fixture.mjs';
const { chromium } = await import(process.env.BMS_PLAYWRIGHT_MODULE || 'playwright');
const base = smokeOrigin('http://localhost:3217');
const output = '.test-output/buffet-costing-browser';
await mkdir(output, { recursive: true });

const COPY = {
  th: { noAccess: /ไม่มีสิทธิ์ใช้งานหน้านี้/, overview: 'ภาพรวมและรายงาน', rounds: 'รอบบริการ', packages: 'แพ็กเกจ', planner: 'วางแผนต้นทุนและราคา', retry: 'ลองอีกครั้ง', unknown: /ไม่ทราบ/, openRound: 'เปิดรอบบริการ', name: 'ชื่อรอบ', noRounds: 'ยังไม่มีรอบบริการในช่วงนี้', pack: 'FAKE แพ็กเกจ' },
  en: { noAccess: /You cannot use this page/, overview: 'Overview & reports', rounds: 'Service rounds', packages: 'Packages', planner: 'Cost & price planner', retry: 'Try again', unknown: /Unknown/, openRound: 'Open a service round', name: 'Round name', noRounds: 'No service rounds in this period', pack: 'FAKE Package' },
};
const VIEW = ['buffet.view', 'buffet.manage', 'buffet.record', 'report.view'];
const PACK = '10000000-0000-4000-8000-000000000001', MAIN = '10000000-0000-4000-8000-000000000002', RUN = '10000000-0000-4000-8000-000000000003';
const known = value => ({ total: value, known: value ?? '0.00', knownCount: value ? 1 : 0, count: 1 });

function backend() {
  const state = { fail: false, reads: [], commands: [] };
  const answer = (field, data) => ({ data: { [field]: { __typename: 'BmsBuffetResult', status: 'OK', field: null, data } } });
  const head = { code: 'ADULT', label: 'ผู้ใหญ่', labelEn: 'Adult', kind: 'ADULT', sku: 'FAKE-ADULT', size: 'STD', costWeightBps: 10000 };
  const pack = { id: PACK, code: 'STD', name: 'FAKE แพ็กเกจ', nameEn: 'FAKE Package', kind: 'STANDARD', status: 'ACTIVE', version: 1, problems: [],
    definition: { diningMinutes: 90, weekdays: [], timeWindows: [], locationIds: [], surcharges: [], items: [{ name: 'FAKE grill', section: 'FOOD' }], tiers: [head] } };
  const run_ = { id: RUN, title: 'FAKE dinner', serviceDate: '2026-12-10', status: 'OPEN', version: 1, locationId: MAIN, locationName: 'FAKE branch', packages: [{ id: PACK, name: pack.name, nameEn: pack.nameEn, version: 1 }] };
  // Cost has no evidence on purpose: the page must say so instead of printing zero.
  const group = { rounds: 1, completeRounds: 0, guests: 9, payingGuests: 9, revenue: known('2400.00'), cost: known(null), contribution: known(null), waste: known(null), leftover: known(null),
    plannedCost: known(null), costAtActualGuests: known(null), variance: known(null), revenuePerPayingGuest: '266.67', costPerGuest: null, foodCostPct: null };
  const graphql = async (query, variables) => {
    const field = query.match(/\{\s*(bms\w*Buffet\w*)/)?.[1];
    if (!field) return undefined;
    if (query.startsWith('mutation')) { state.commands.push({ field, variables }); await new Promise(resolve => setTimeout(resolve, 250)); return answer(field, { runId: RUN }); }
    state.reads.push(field);
    if (state.fail) return graphqlFailure();
    if (field === 'bmsBuffetWorkspace') return answer(field, { packages: [pack], plans: [], recipes: [], locations: [{ id: MAIN, name: 'FAKE branch' }], recipesTruncated: false, allBranches: true, priceLocationId: null, currency: 'THB', vat: { mode: 'INCLUSIVE', rateBps: 700 }, prices: { 'FAKE-ADULT|STD': '321.00' } });
    if (field === 'bmsBuffetRuns') return answer(field, { runs: [], truncated: false });
    if (field === 'bmsBuffetRun') return answer(field, { run: run_, links: [], entries: [], result: null, costHidden: false });
    if (field === 'bmsBuffetStockOptions') return answer(field, { products: [], movements: [] });
    if (field === 'bmsBuffetReport') return answer(field, { period: { from: '2026-12-01', to: '2026-12-10' }, totals: group, issues: ['NO_STOCK_EVIDENCE'], unlinkedSales: { heads: 0, revenue: { total: null, known: '0.00', knownCount: 0, count: 0 } },
      byDay: [{ key: '2026-12-10', label: '2026-12-10', ...group }], byMonth: [], byBranch: [], byPackage: [{ packageId: PACK, name: pack.name, guests: 9, revenue: known('2400.00'), allocatedCost: known(null), contribution: null, foodCostPct: null }],
      refills: [], leftovers: [], waste: [], rounds: [{ run: run_, status: 'INCOMPLETE', issues: ['NO_STOCK_EVIDENCE'], guests: 9, revenue: '2400.00', cost: null, contribution: null, variance: null }] });
    return undefined;
  };
  return { state, graphql };
}

const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  for (const lang of LANGUAGES) for (const width of WIDTHS) {
    const T = COPY[lang];
    const open = async (permissions, setup = () => {}) => {
      const { state, graphql } = backend(); setup(state);
      const session = await openContext(browser, { base, lang, width, permissions, graphql });
      await session.page.goto(`${base}/admin/buffet`, { waitUntil: 'domcontentloaded', timeout: 120_000 });
      return { ...session, state };
    };
    const tab = async (page, name) => {
      const target = page.getByRole('tab', { name, exact: true });
      if (await target.isVisible()) return target.click();
      await page.locator('.ant-tabs-nav-more').first().click();
      await page.locator('.ant-tabs-dropdown-menu-item').filter({ hasText: name }).click();
    };

    await run(`${lang}-${width} no permission`, async () => {
      const session = await open(['product.view']);
      await session.page.getByText(T.noAccess).waitFor();
      assert.deepEqual(session.state.reads, [], 'buffet data must not be requested without permission');
      await assertClean(session, 'no permission'); await session.context.close();
    }, { output, browser });

    await run(`${lang}-${width} kitchen sees rounds only`, async () => {
      const session = await open(['buffet.record']);
      await session.page.getByRole('tab', { name: T.rounds, exact: true }).waitFor();
      assert.equal(await session.page.getByRole('tab', { name: T.packages, exact: true }).count(), 0);
      assert.ok(!session.state.reads.includes('bmsBuffetReport'), 'money reports must not be requested for kitchen staff');
      await assertClean(session, 'kitchen'); await session.context.close();
    }, { output, browser });

    await run(`${lang}-${width} retry, unknown cost, tabs and one round per double click`, async () => {
      const session = await open(VIEW, state => { state.fail = true; });
      const { page, state } = session;
      await page.getByRole('button', { name: T.retry, exact: true }).waitFor();
      state.fail = false;
      await page.getByRole('button', { name: T.retry, exact: true }).click();
      await page.getByText('266.67').first().waitFor();
      await page.getByText(T.unknown).first().waitFor();
      await page.getByRole('cell', { name: T.pack, exact: true }).waitFor();
      await assertClean(session, 'overview');
      await tab(page, T.packages); await page.getByText('฿321.00').first().waitFor(); await assertClean(session, 'packages');
      await tab(page, T.planner); await assertClean(session, 'planner');
      await tab(page, T.rounds); await page.getByText(T.noRounds).last().waitFor();
      await page.getByRole('button', { name: T.openRound, exact: true }).click();
      const dialog = page.getByRole('dialog');
      await dialog.getByLabel(T.name).fill('FAKE dinner'); // By label: fails when another tab's form owns the same id.
      await dialog.getByRole('button', { name: T.openRound, exact: true }).dblclick();
      await page.locator('.ant-drawer').getByText('FAKE dinner').first().waitFor();
      assert.equal(state.commands.length, 1, 'a double click must open one round');
      const { input } = state.commands[0].variables;
      assert.match(input.requestId, /^[0-9a-f-]{36}$/);
      assert.ok(!('tenantId' in input), 'the server derives the shop');
      await assertClean(session, 'round'); await session.context.close();
    }, { output, browser });
  }
} finally { await browser.close(); }
