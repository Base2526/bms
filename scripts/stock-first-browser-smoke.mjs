// Stock-first shop, with a synthetic backend: choosing modules, opening stock, a product with no
// selling price and a stock adjustment with a reason. No DB and no real shop.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { LANGUAGES, WIDTHS, assertClean, graphqlFailure, openContext, run, smokeOrigin, toast } from './testing/admin-page-fixture.mjs';
const { chromium } = await import(process.env.BMS_PLAYWRIGHT_MODULE || 'playwright');
const base = smokeOrigin('http://localhost:3219');
const output = '.test-output/stock-first-browser';
await mkdir(output, { recursive: true });

const COPY = {
  th: { choose: 'เลือกงานที่ใช้', save: 'บันทึก', menu: 'ยอดตั้งต้น', inbox: /กล่องข้อความ|แชท/, showAll: 'แสดงเมนูครบ', change: 'เปลี่ยนงานที่ใช้', crm: /ลูกค้าและแชท/, inUse: 'ใช้อยู่',
    enableAccess: 'เปิดสิทธิ์แบบ Stock Core ก่อน', confirmAccess: 'ยืนยันและเปิดการบังคับสิทธิ์', stockOnlyReport: 'รายงานสำหรับ Stock-only', stockReport: 'สต็อกปัจจุบัน',
    noAccess: /ต้องมีสิทธิ์ปิดใบนับสต็อก/, evidence: 'หลักฐาน', cutoff: 'วันที่ตัดยอด', fill: 'เติมรายการจากสินค้าในร้าน', qty: 'จำนวน (หน่วยฐาน)', lot: 'เลขล็อต', check: 'ตรวจรายการ', post: 'บันทึกเข้าสต็อก',
    needLot: 'ต้องระบุเลขล็อต', problems: /มี 1 รายการที่ต้องแก้/, ready: /ตรวจผ่าน 2 รายการ/, unknown: /ยังไม่รู้ผลการบันทึก/, posted: /บันทึก OPN-FAKE แล้ว/, down: /ติดต่อเซิร์ฟเวอร์ของร้านไม่ได้/,
    bulk: 'ปรับสต็อกหลายรายการ', bulkConfirm: 'ยืนยันการปรับ', noPrice: 'ยังไม่มีราคาขาย', manual: 'ระบุเอง', confirm: 'ยืนยัน', reason: 'เหตุผล (ไม่บังคับ)', sold: 'ขายนอกระบบ BMS', adjusted: /ปรับสต็อก/ },
  en: { choose: 'Choose what we use', save: 'Save', menu: 'Opening stock', inbox: /Inbox/, showAll: 'Show every menu', change: 'Change what we use', crm: /Customers and chat/, inUse: 'In use',
    enableAccess: 'Enable Stock Core access', confirmAccess: 'Confirm and enforce access', stockOnlyReport: 'Stock-only report view', stockReport: 'Current inventory',
    noAccess: /You need permission to post stock counts/, evidence: 'Evidence', cutoff: 'Cut-off date', fill: "Fill from the shop's products", qty: 'Quantity (base unit)', lot: 'Lot number', check: 'Check the rows', post: 'Add to stock',
    needLot: 'Enter a lot number', problems: /1 rows need fixing/, ready: /2 rows passed/, unknown: /We do not know whether this was recorded/, posted: /Recorded OPN-FAKE/, down: /server cannot be reached/,
    bulk: 'Adjust several sizes', bulkConfirm: 'Confirm adjustment', noPrice: 'No selling price', manual: 'Custom', confirm: 'Confirm', reason: 'Reason (optional)', sold: 'Sold outside BMS', adjusted: /[Ss]tock adjusted/ },
};
const MAIN = '10000000-0000-4000-8000-000000000001';
const ALL = ['product.view', 'product.edit', 'stock.adjust', 'inventory.count', 'inventory.count.apply', 'inventory.transfer', 'inbox.view', 'customer.view', 'order.view', 'report.view', 'report.email'];

// The server refuses these for a shop that enforces modules and has not enabled them. One refused
// field fails the whole response, so the fixture answers like the server: no data at all.
const REFUSED_FOR_STOCK_ONLY = ['bmsSalesSummary', 'bmsManagementReport', 'bmsInventoryActionCenter', 'bmsInventoryAnomalies',
  'bmsChannels', 'bmsChannelHealth', 'bmsMessengerProfile', 'bmsRestockStatusCounts', 'bmsInboxUnreadCount', 'bmsMyMentionsUnreadCount', 'bmsRestockReadyCount'];

function backend() {
  const state = { configured: false, selected: [], inUse: [], moduleSaves: [], accessAvailable: true, accessEnforced: false, accessModules: [], accessSaves: [], refusedReads: [], deploymentMode: 'ONLINE_CLOUD', branchPolicy: 'MULTI_BRANCH', branchPolicyEnforced: false, moduleRead: 'ok', posts: [], previews: 0, answer: 'ok', adjusts: [], adjustFails: false, failSize: null, sizes: ['STD'], stock: 10 };
  const modules = () => ({ __typename: 'BmsBusinessModules', configured: state.configured, selected: state.selected, inUse: state.inUse,
    effective: state.configured ? [...new Set([...state.selected, ...state.inUse])] : null,
    accessAvailable: state.accessAvailable, accessEnforced: state.accessEnforced, accessModules: state.accessModules,
    deploymentMode: state.deploymentMode, branchPolicy: state.branchPolicy, branchPolicyEnforced: state.branchPolicyEnforced });
  const variant = { __typename: 'BmsVariant', locationId: MAIN, locationName: 'FAKE สาขาหลัก', branchCode: '00000', size: 'STD', current_stock: 10, reserved_stock: 2, quarantine_stock: 1,
    inTransitQty: 3, transferLostQty: 0, available: 8, reorder_point: 5, low: false, price: 0, priceOverride: null, basePackId: '1' };
  const product = { __typename: 'BmsProduct', sku: 'FAKE-1', name: 'FAKE สินค้าไม่มีราคา', active: true, price: 0, sellingPriceUnset: true, keywords: [], barcode: null, imageUrl: null, images: [], description: null,
    costPrice: 5, weightGrams: null, category: null, brand: null, allergenCodes: [], allergenInformationProvided: false, dietaryTags: [], foodSafetyNote: null, medicineLabel: {}, vatCategory: 'UNKNOWN', priceTiers: [],
    variants: [variant], catalogVariants: [{ __typename: 'V', code: 'STD', displayName: null, active: true, sortOrder: 0 }], salesSurfaces: [], stockPolicy: { __typename: 'P', stockPolicy: 'DIRECT', kitchenStation: null },
    readiness: { __typename: 'R', ready: true, blockers: [], warnings: [], recipeCostEstimate: null, recipeCostMaxEstimate: null } };
  const profile = { __typename: 'BmsStoreProfile', businessArchetype: 'mini_mart', vatRegistered: false, barcodeMasterContributionEnabled: false, businessType: null, phone: null, contactEmail: null,
    country: 'TH', currency: 'THB', businessHours: null, shippingFlatRate: null, shippingFreeThreshold: null, paymentAccounts: [] };
  const graphql = async (query, variables) => {
    if (state.accessEnforced && !state.accessModules.length) {
      const refused = REFUSED_FOR_STOCK_ONLY.filter(field => new RegExp(`\\b${field}\\b`).test(query));
      state.refusedReads.push(...refused);
      if (refused.length) return graphqlFailure('FORBIDDEN');
    }
    if (query.includes('bmsSetBusinessModules')) {
      state.moduleSaves.push(variables.modules);
      state.configured = variables.modules !== null;
      state.selected = variables.modules ?? [];
      return { data: { bmsSetBusinessModules: modules() } };
    }
    if (query.includes('bmsSetBusinessModuleAccess')) {
      state.accessSaves.push(variables.modules);
      state.accessEnforced = true;
      state.accessModules = variables.modules;
      return { data: { bmsSetBusinessModuleAccess: modules() } };
    }
    if (query.includes('bmsBusinessModules') && state.moduleRead === 'hang') return new Promise(() => {});
    if (query.includes('bmsBusinessModules') && state.moduleRead === 'slow') await new Promise(resolve => setTimeout(resolve, 2_000));
    if (query.includes('bmsBusinessModules')) return state.moduleRead === 'fail' ? graphqlFailure() : { data: { bmsBusinessModules: modules() } };
    if (query.includes('bmsGeneratedReports')) return { data: { bmsGeneratedReports: [] } };
    if (query.includes('bmsInventoryIntelligenceLocations')) return { data: { bmsInventoryIntelligenceLocations: [{ id: MAIN, code: 'MAIN', name: 'FAKE สาขาหลัก', active: true }] } };
    if (query.includes('bmsInventorySummary')) return { data: { bmsInventorySummary: { skuCount: 1, variantCount: 1, totalUnits: 10,
      reservedUnits: 2, availableUnits: 8, stockValue: 80, stockRetailValue: 120, stockCostValue: 50,
      knownStockCostValue: 50, missingCostVariantCount: 0, lowStockCount: 1, outOfStockCount: 0 } } };
    if (query.includes('bmsDashboard')) return { data: { bmsDashboard: { restrictedToBranches: false, revenueTotal: 0, revenueToday: 0,
      orderCount: 0, lowStockCount: 1, customerCount: 0, ordersByStatus: [], topProducts: [], topCustomers: [], salesDaily: [], couponSummary: null } } };
    if (query.includes('bmsUpdateOnboardingProgress')) return { data: { bmsUpdateOnboardingProgress: { __typename: 'O', completed: [], skipped: [], dismissedAt: null, lastSeenAt: null } } };
    if (query.includes('bmsGoLiveReadiness')) {
      return { data: { bmsMyTenant: { __typename: 'T', id: 'FAKE', name: 'FAKE ร้าน', slug: 'fake' }, bmsStoreProfile: profile, bmsProducts: { __typename: 'L', total: 1 },
        bmsOnboardingProgress: { __typename: 'O', completed: [], skipped: [], dismissedAt: null, lastSeenAt: null },
        bmsGoLiveReadiness: ['SHOP_BRANCH', 'PAYMENT_METHOD', 'CATALOG', 'POS_CASHIER', 'CHAT_CHANNEL'].map(code => ({ __typename: 'G', code, status: 'FAIL', source: 'FAKE', checkedAt: '2026-12-22T00:00:00Z', detail: `FAKE-${code}`, href: '/admin/settings' })) } };
    }
    if (query.includes('GettingStartedCustomerSetup')) return { data: { bmsChannels: [], bmsRestockStatusCounts: { __typename: 'C', total: 0 } } };
    if (query.includes('SettingsChannels')) return { data: { bmsChannels: [], bmsChannelHealth: [], bmsMessengerProfile: null } };
    if (query.includes('bmsAiConfig')) return { data: { bmsMyTenant: { __typename: 'T', id: 'FAKE', name: 'FAKE ร้าน', slug: 'fake' },
      bmsAiConfig: { __typename: 'A', has_key: false, api_key_masked: null, model: null, provider: null }, bmsAiUsage: null } };
    product.variants = state.sizes.map(size => ({ ...variant, size, current_stock: state.stock }));
    if (query.includes('bmsAdjustStock(')) {
      state.adjusts.push(variables);
      if (state.failSize === variables.size) return graphqlFailure();
      return state.adjustFails ? graphqlFailure() : { data: { bmsAdjustStock: { __typename: 'BmsVariant', size: 'STD', available: 5 } } };
    }
    if (query.includes('bmsProductBySku')) return { data: { bmsProductBySku: product } };
    if (query.includes('query BmsProducts(')) return { data: { bmsStoreProfile: profile, bmsLocations: [{ __typename: 'BmsLocation', id: MAIN, code: 'MAIN', name: 'FAKE สาขาหลัก', branchCode: '00000', active: true }],
      bmsProducts: { __typename: 'BmsProductList', total: 1, items: [product] } } };
    if (query.includes('bmsProductCategories')) return { data: { bmsProductCategories: [] } };
    if (query.includes('bmsLowStock')) return { data: { bmsLowStock: [] } };
    if (query.includes('bmsStockMovements')) return { data: { bmsStockMovements: [{ __typename: 'M', id: '1', size: 'STD', type: 'STOCK_OUT', qty: 3, location_name: 'FAKE', branch_code: null, ref_order_id: null,
      note: 'REASON:SOLD_ELSEWHERE · FAKE slip', actor: null, created_at: '2026-12-22T00:00:00Z' }] } };
    return undefined;
  };
  const rest = async (pathname, request) => {
    if (pathname !== '/api/bms/inventory/opening-stock') return undefined;
    if (request.method() === 'GET') {
      return { json: new URL(request.url()).searchParams.has('candidatesFor')
        ? { truncated: false, items: [{ sku: 'FAKE-1', productName: 'FAKE สินค้า', size: 'STD', baseUnit: 'PIECE', needsLot: false, needsExpiry: false },
          { sku: 'FAKE-LOT', productName: 'FAKE คุมล็อต', size: 'STD', baseUnit: 'PIECE', needsLot: true, needsExpiry: false }] }
        : { documents: [], locations: [{ id: MAIN, name: 'FAKE สาขาหลัก', code: 'MAIN', active: true }] } };
    }
    const body = request.postDataJSON();
    if (state.answer === 'down') return { status: 502, body: 'FAKE bad gateway' };
    const lines = body.lines.map((line, index) => ({ ...line, line: index + 1, productName: 'FAKE', baseUnit: 'PIECE', issue: line.sku === 'FAKE-LOT' && !line.lotNo ? 'LOT_REQUIRED' : null }));
    if (body.action === 'preview') {
      state.previews++;
      return { json: { status: 'CHECKED', ready: lines.every(line => !line.issue), lines, units: 9 } };
    }
    state.posts.push(body);
    if (state.answer === 'lost') return { status: 500, body: 'FAKE lost' };
    await new Promise(resolve => setTimeout(resolve, 200));
    return { json: { status: 'POSTED', documentId: 'FAKE', openingNo: 'OPN-FAKE', lineCount: 2, units: 9 } };
  };
  return { state, graphql, rest };
}

const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  for (const lang of LANGUAGES) for (const width of WIDTHS) {
    const T = COPY[lang];
    const open = async (route, permissions, setup = () => {}) => {
      const { state, graphql, rest } = backend();
      setup(state);
      const session = await openContext(browser, { base, lang, width, permissions, graphql, rest });
      await session.page.goto(`${base}${route}`, { waitUntil: 'domcontentloaded', timeout: 120_000 });
      return { ...session, state };
    };
    const navLinks = page => page.locator('a[href="/admin/opening-stock"]');

    await run(`${lang}-${width} choose modules`, async () => {
      const session = await open('/admin/getting-started', ALL, state => { state.inUse = ['CRM']; });
      const { page, state } = session;
      await page.getByText('FAKE-POS_CASHIER').waitFor();
      assert.equal(await navLinks(page).count(), 0, 'a shop that never chose must not see the new entry');
      await page.getByRole('button', { name: T.choose, exact: true }).click();
      const dialog = page.getByRole('dialog');
      assert.ok(await dialog.getByRole('checkbox', { name: T.crm }).isDisabled(), 'work in use cannot be hidden');
      await dialog.getByText(T.inUse, { exact: true }).waitFor();
      await dialog.getByRole('button', { name: T.save, exact: true }).click();
      await page.getByRole('button', { name: T.change, exact: true }).waitFor();
      assert.deepEqual(state.moduleSaves, [['CRM']]);
      await page.getByText('FAKE-POS_CASHIER').waitFor({ state: 'detached' });
      assert.equal(await page.getByText('FAKE-CHAT_CHANNEL').count(), 1);
      assert.ok(await navLinks(page).count() > 0);
      await dialog.waitFor({ state: 'hidden' });
      await assertClean(session, 'modules');
      await page.getByRole('button', { name: T.change, exact: true }).click();
      await dialog.getByRole('button', { name: T.showAll, exact: true }).click();
      await page.getByText('FAKE-POS_CASHIER').waitFor();
      assert.equal(state.moduleSaves.at(-1), null);
      await session.context.close();
    }, { output, browser });

    await run(`${lang}-${width} explicit Stock Core access`, async () => {
      const session = await open('/admin/getting-started', ALL);
      const { page, state } = session;
      await page.getByRole('button', { name: T.enableAccess, exact: true }).waitFor();
      await page.getByRole('button', { name: T.enableAccess, exact: true }).click();
      const dialog = page.getByRole('dialog');
      await dialog.getByRole('checkbox').first().waitFor();
      await dialog.getByRole('button', { name: T.confirmAccess, exact: true }).click();
      await toast(page, /สิทธิ์โมดูลแล้ว|Module access saved/);
      assert.deepEqual(state.accessSaves, [[]], 'explicitly enroll with Stock Core and no optional modules');
      assert.equal(state.accessEnforced, true);
      await assertClean(session, 'module access enrollment');
      await session.context.close();
    }, { output, browser });

    await run(`${lang}-${width} Stock-only reports`, async () => {
      const session = await open('/admin/reports', ALL, state => { state.accessEnforced = true; });
      const { page } = session;
      await page.getByText(T.stockOnlyReport, { exact: true }).waitFor();
      await page.getByText(T.stockReport, { exact: true }).waitFor();
      assert.equal(await page.getByText(lang === 'en' ? 'Sales in selected period' : 'ยอดขายในช่วงที่เลือก', { exact: true }).count(), 0,
        'a Stock-only report must not render sales figures');
      assert.deepEqual(session.state.refusedReads, [], 'Reports waits for the modules before it reads');
      await assertClean(session, 'Stock-only reports');
      await page.screenshot({ path: `${output}/reports-${lang}-${width}.png`, fullPage: true });
      await session.context.close();
    }, { output, browser });

    await run(`${lang}-${width} Stock-only dashboard`, async () => {
      const session = await open('/admin/dashboard', ALL, state => { state.accessEnforced = true; });
      await session.page.getByText(lang === 'en' ? 'Stock-only view' : 'มุมมอง Stock-only', { exact: true }).waitFor();
      assert.deepEqual(session.state.refusedReads, [], 'the dashboard waits for the modules before it reads');
      await assertClean(session, 'Stock-only dashboard');
      await session.context.close();
    }, { output, browser });

    await run(`${lang}-${width} Stock-only setup and settings stay open`, async () => {
      const setup = await open('/admin/getting-started', ALL, state => { state.accessEnforced = true; });
      await setup.page.getByText('FAKE-CATALOG').waitFor();
      await setup.page.getByRole('button', { name: T.choose, exact: true }).waitFor();
      assert.equal(await setup.page.getByText('FAKE-CHAT_CHANNEL').count(), 0);
      assert.deepEqual(setup.state.refusedReads, [], 'setup asks only for what the shop may read');
      await assertClean(setup, 'Stock-only setup');
      await setup.page.screenshot({ path: `${output}/setup-${lang}-${width}.png`, fullPage: true });
      await setup.context.close();

      const settings = await open('/admin/settings', ALL, state => { state.accessEnforced = true; });
      await settings.page.getByRole('tab', { name: /AI/ }).waitFor();
      await settings.page.waitForFunction(count => document.querySelectorAll('[role="tab"]').length === count, 2);
      assert.deepEqual(settings.state.refusedReads, [], 'settings asks only for what the shop may read');
      await assertClean(settings, 'Stock-only settings');
      await settings.page.screenshot({ path: `${output}/settings-${lang}-${width}.png`, fullPage: true });
      await settings.context.close();

      const full = await open('/admin/settings', ALL);
      await full.page.waitForFunction(count => document.querySelectorAll('[role="tab"]').length === count, 4);
      await full.context.close();
    }, { output, browser });

    await run(`${lang}-${width} modules that answer late or never`, async () => {
      for (const route of ['/admin/dashboard', '/admin/reports']) {
        for (const moduleRead of ['slow', 'hang', 'fail']) {
          const session = await open(route, ALL, state => { state.moduleRead = moduleRead; });
          const read = session.page.waitForRequest(request => /bmsDashboard|bmsInventorySummary/.test(request.postData() ?? ''), { timeout: 20_000 });
          await read;
          await assertClean(session, `${route} ${moduleRead}`);
          await session.context.close();
        }
      }
    }, { output, browser });

    await run(`${lang}-${width} unreadable choice shows everything`, async () => {
      const session = await open('/admin/getting-started', ALL, state => { state.moduleRead = 'fail'; });
      await session.page.getByText('FAKE-POS_CASHIER').waitFor();
      assert.equal(await session.page.getByRole('button', { name: T.choose, exact: true }).count(), 0);
      await assertClean(session, 'unreadable');
      await session.context.close();
    }, { output, browser });

    await run(`${lang}-${width} opening stock`, async () => {
      const denied = await open('/admin/opening-stock', ['inventory.count']);
      await denied.page.getByText(T.noAccess).waitFor();
      await denied.context.close();

      const session = await open('/admin/opening-stock', ALL, state => { state.configured = true; });
      const { page, state } = session;
      const post = page.locator('.ant-card').getByRole('button', { name: T.post }); // antd keeps its loading icon in the name for a while
      await page.getByText('FAKE สาขาหลัก (MAIN)').first().waitFor();
      await page.getByLabel(T.evidence, { exact: true }).fill('FAKE count sheet');
      await page.getByLabel(T.cutoff, { exact: true }).fill('2026-12-01');
      await page.getByRole('button', { name: T.fill, exact: true }).click();
      await page.getByLabel(T.qty, { exact: true }).nth(1).waitFor();
      await page.getByLabel(T.qty, { exact: true }).nth(0).fill('4');
      await page.getByLabel(T.qty, { exact: true }).nth(1).fill('5');
      assert.ok(await post.isDisabled(), 'nothing can be posted before the check passes');
      const check = page.getByRole('button', { name: T.check });
      await check.click();
      await page.getByText(T.problems).waitFor();
      await page.getByText(T.needLot, { exact: true }).waitFor();
      assert.ok(await post.isDisabled());
      await page.getByLabel(T.lot, { exact: true }).nth(1).fill('FAKE-L1');

      state.answer = 'down';
      await check.click();
      await page.getByText(T.down).waitFor();
      assert.ok(await post.isDisabled(), 'a check that never reached the server proves nothing');
      state.answer = 'ok';
      await check.click();
      await page.getByText(T.ready).waitFor();
      await assertClean(session, 'opening stock');
      await page.screenshot({ path: `${output}/opening-${lang}-${width}.png`, fullPage: true });

      const confirm = async () => {
        await post.click();
        await page.locator('.ant-modal-confirm').last().getByRole('button', { name: T.post, exact: true }).dblclick();
      };
      state.answer = 'lost';
      await confirm();
      await page.getByText(T.unknown).waitFor();
      assert.equal(await page.getByText(T.posted).count(), 0, 'an unknown result is never shown as success');
      await page.locator('.ant-modal-confirm').waitFor({ state: 'detached' });
      state.answer = 'ok';
      await confirm();
      await page.getByText(T.posted).waitFor();
      assert.equal(state.posts.length, 2, 'a double click posts once');
      assert.match(state.posts[0].idempotencyKey, /^[0-9a-f-]{36}$/);
      assert.equal(state.posts[1].idempotencyKey, state.posts[0].idempotencyKey, 'the retry must carry the first key');
      assert.ok(!('tenantId' in state.posts[0]), 'the server derives the shop');
      await session.context.close();
    }, { output, browser });

    await run(`${lang}-${width} unpriced product and adjustment reason`, async () => {
      const session = await open('/admin/products', ALL, state => { state.configured = true; });
      const { page, state } = session;
      await page.getByText('FAKE สินค้าไม่มีราคา').first().waitFor();
      if (width > 768) {
        await page.getByText(T.noPrice, { exact: true }).first().waitFor();
        assert.equal(await page.getByText('0 ฿', { exact: true }).count(), 0, 'no price must not read as 0 baht');
      }
      const manual = page.getByRole('button', { name: T.manual, exact: true }).first();
      if (!await manual.isVisible()) await page.locator('.ant-table-row-expand-icon, .ant-list-item, .ant-card').first().click();
      await manual.scrollIntoViewIfNeeded();
      await manual.click();
      const dialog = page.getByRole('dialog').filter({ hasText: 'STD' });
      await dialog.getByRole('spinbutton').fill('-3');
      await dialog.getByRole('spinbutton').blur();
      await dialog.getByRole('combobox').click();
      await page.locator('.ant-select-item-option').getByText(T.sold, { exact: true }).click();
      await dialog.getByRole('textbox').fill('FAKE slip');
      state.adjustFails = true;
      await dialog.getByRole('button', { name: T.confirm }).click();
      await page.locator('.ant-message-error').first().waitFor();
      assert.ok(await dialog.isVisible(), 'a failed adjustment keeps the form open');
      assert.equal(await page.locator('.ant-message-success').count(), 0, 'a failed adjustment must not report success');
      state.adjustFails = false;
      await dialog.getByRole('button', { name: T.confirm }).click();
      await page.locator('.ant-message-success').first().waitFor();
      assert.equal(state.adjusts.length, 2);
      assert.equal(state.adjusts[0].note, 'REASON:SOLD_ELSEWHERE · FAKE slip');
      assert.equal(state.adjusts[0].delta, -3);
      assert.match(state.adjusts[0].idempotencyKey, /^[0-9a-f-]{36}$/);
      assert.equal(state.adjusts[1].idempotencyKey, state.adjusts[0].idempotencyKey, 'the retry must carry the first key');
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(overflow <= 1, `products overflow ${overflow}`);
      await session.context.close();
      if (width <= 768) return;

      // A row that is refused stops the batch: the rows before it are shown with their new balance and never sent again.
      const batch = await open('/admin/products', ALL, state => { state.configured = true; state.sizes = ['STD', 'XL']; state.failSize = 'XL'; });
      await batch.page.getByText('FAKE สินค้าไม่มีราคา').first().waitFor();
      await batch.page.locator('.ant-table-row-expand-icon').first().click();
      await batch.page.getByRole('button', { name: T.bulk, exact: true }).click();
      const bulk = batch.page.getByRole('dialog').filter({ hasText: T.bulk });
      await bulk.getByRole('spinbutton').nth(0).fill('5');
      await bulk.getByRole('spinbutton').nth(1).fill('7');
      await bulk.getByRole('spinbutton').nth(1).blur();
      batch.state.stock = 15;
      const refreshed = batch.page.waitForRequest(request => (request.postData() || '').includes('query BmsProducts('));
      await bulk.getByRole('button', { name: T.bulkConfirm }).click();
      await batch.page.locator('.ant-message-error').first().waitFor();
      await refreshed;
      assert.equal(await batch.page.locator('.ant-message-success').count(), 0, 'a stopped batch must not report success');
      batch.state.failSize = null;
      await bulk.getByRole('button', { name: T.bulkConfirm }).click();
      await batch.page.locator('.ant-message-success').first().waitFor();
      assert.deepEqual(batch.state.adjusts.map(({ size, delta }) => [size, delta]), [['STD', 5], ['XL', 7], ['XL', 7]]);
      assert.equal(batch.state.adjusts[2].idempotencyKey, batch.state.adjusts[1].idempotencyKey, 'the refused row keeps its key');
      await batch.context.close();
    }, { output, browser });
  }
} finally { await browser.close(); }
