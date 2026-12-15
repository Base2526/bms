// Local API fixture for the real admin floor route. No DB or business mutation.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { parse } from '../apps/web/node_modules/graphql/index.js';

const { chromium } = await import(process.env.BMS_PLAYWRIGHT_MODULE
  || new URL('../apps/web/node_modules/playwright/index.mjs', import.meta.url).href);
const base = process.env.BMS_SMOKE_URL || 'http://127.0.0.1:3194';
assert.ok(['localhost', '127.0.0.1'].includes(new URL(base).hostname));
const anonymous = await fetch(`${base}/api/bms/kiosk-desktop-releases?locationId=11111111-1111-4111-8111-111111111111`);
assert.equal(anonymous.status, 401, 'real release API must reject an anonymous browser before fixture routing');
const anonymousVerify = await fetch(`${base}/api/admin/kiosk-desktop-releases/11111111-1111-4111-8111-111111111111/verify`);
assert.equal(anonymousVerify.status, 401, 'real release verification must reject an anonymous browser');
const anonymousTrace = await fetch(`${base}/api/bms/restaurant-kiosk-trace?locationId=11111111-1111-4111-8111-111111111111`);
assert.equal(anonymousTrace.status, 401, 'real manager trace API must reject an anonymous browser before fixture routing');
const anonymousDevices = await fetch(`${base}/api/bms/restaurant-kiosk-devices?locationId=11111111-1111-4111-8111-111111111111`);
assert.equal(anonymousDevices.status, 401, 'real device list API must reject an anonymous browser before fixture routing');
const anonymousAttract = await fetch(`${base}/api/bms/restaurant-kiosk-attract?locationId=11111111-1111-4111-8111-111111111111`);
assert.equal(anonymousAttract.status, 401, 'real attract admin API must reject an anonymous browser');
await mkdir('.test-output/restaurant-kiosk-admin-browser', { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  for (const { width, lang } of [
    { width: 1440, lang: 'th' }, { width: 800, lang: 'th' }, { width: 390, lang: 'th' },
    { width: 1440, lang: 'en' }, { width: 800, lang: 'en' }, { width: 390, lang: 'en' },
  ].filter(({ width }) => !process.env.BMS_SMOKE_WIDTH || width === Number(process.env.BMS_SMOKE_WIDTH))) {
    let releaseMode = 'published';
    let draftMode = 'ready';
    let deviceMode = 'ready';
    let traceMode = 'ready';
    let issuedFixture = false;
    let invalidLocationFixture = false;
    let twoBranches = false;
    let delayFirstBranch = false;
    let invalidAttractRequests = 0;
    const releaseId = '11111111-1111-4111-8111-111111111111';
    const context = await browser.newContext({ viewport: { width, height: 900 }, serviceWorkers: 'block',
      permissions: ['clipboard-read', 'clipboard-write'] });
    await context.addInitScript(() => {
      const original = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function () {
        if (this.href.includes('/api/bms/kiosk-desktop-releases/')) {
          window.__kioskFixtureDownload = { href: this.href, filename: this.download };
          return;
        }
        return original.call(this);
      };
    });
    await context.addCookies([{ name: 'ADMIN_COOKIE', value: 'FAKE-kiosk-admin-fixture', url: base },
      { name: 'lang', value: lang, url: base }]);
    const errors = [];
    await context.route('**/api/**', async route => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/api/auth/me') return route.fulfill({ json: { isAuthenticated: true,
        admin: { id: 'FAKE-admin', role: 'Administrator', name: 'Fixture manager' } } });
      if (path === '/api/realtime/ticket') return route.fulfill({ json: { ticket: 'FAKE' } });
      if (path === '/api/bms/restaurant-kiosk-devices') {
        if (route.request().method() === 'POST') {
          const body = route.request().postDataJSON();
          assert.equal(body.confirmed, true);
          assert.equal(body.locationId, 'abababab-abab-4bab-8bab-abababababab');
          assert.equal(body.action, 'issue');
          assert.equal(body.label, 'จอที่สอง');
          issuedFixture = true;
          return route.fulfill({ json: { deviceId: 'FAKE-device-second', credential: `bmsk_${'a'.repeat(43)}` } });
        }
        if (deviceMode === 'empty-json') return route.fulfill({ status: 200,
          contentType: 'application/json', body: '' });
        const requestedBranch = new URL(route.request().url()).searchParams.get('locationId');
        if (requestedBranch === 'cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd') {
          return route.fulfill({ json: { activeCount: 0, totalCount: 0, page: 1, pageSize: 20, devices: [] } });
        }
        if (delayFirstBranch) await new Promise((resolve) => setTimeout(resolve, 1200));
        return route.fulfill({ json: { activeCount: issuedFixture ? 2 : 1, totalCount: issuedFixture ? 3 : 2,
          page: 1, pageSize: 20, devices: [
        ...(issuedFixture ? [{ id: 'FAKE-device-second', locationId: 'abababab-abab-4bab-8bab-abababababab', label: 'จอที่สอง', active: true,
          hasPin: false, pinSetAt: null, pinLockedUntil: null, createdAt: '2026-11-28T00:00:00.000Z' }] : []),
        { id: 'FAKE-device-active', locationId: 'abababab-abab-4bab-8bab-abababababab', label: 'จอหน้าร้าน', active: true,
          hasPin: true, pinSetAt: '2026-11-26T10:00:00.000Z',
          pinLockedUntil: '2099-01-01T00:00:00.000Z', createdAt: '2026-11-26T09:00:00.000Z' },
        { id: 'FAKE-device-revoked', locationId: 'abababab-abab-4bab-8bab-abababababab', label: 'จอเก่า', active: false,
          hasPin: false, pinSetAt: null, pinLockedUntil: null, createdAt: '2026-11-20T09:00:00.000Z' },
      ] } });
      }
      if (path === '/api/bms/restaurant-kiosk-attract') {
        const selected = new URL(route.request().url()).searchParams.get('locationId');
        if (selected === 'cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd') return route.fulfill({ json: { images: [] } });
        if (selected === 'FAKE-branch') {
          invalidAttractRequests += 1;
          return route.fulfill({ status: 400, json: { error: 'invalid location' } });
        }
        assert.equal(selected, 'abababab-abab-4bab-8bab-abababababab');
        return route.fulfill({ json: { images: [{
        id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', fileId: 1, status: 'PUBLISHED', sortOrder: 0,
        startsAt: null, endsAt: null, url: '/sample/restaurant/friedrice-pork.jpg',
      }] } });
      }
      if (path === '/api/bms/restaurant-kiosk-trace') {
        if (traceMode === 'error') return route.fulfill({ status: 503, json: { code: 'TRACE_UNAVAILABLE' } });
        const requestCode = new URL(route.request().url()).searchParams.get('requestCode') || '';
        if (requestCode && requestCode.length < 8) return route.fulfill({ status: 400,
          json: { code: 'INVALID_REQUEST_CODE' } });
        if (traceMode === 'expired') return route.fulfill({ json: { submissions: [{
          requestCode: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', serviceMode: 'DINE_IN',
          kioskId: null, locationId: 'abababab-abab-4bab-8bab-abababababab', locationName: 'Fixture Branch',
          deviceId: null, deviceLabel: null,
          status: 'EXPIRED', submittedAt: '2026-11-27T01:00:00.000Z', reviewedAt: null,
          reviewerName: null, checkId: null, checkStatus: null, currentOrderId: null,
          acceptedOrderId: null, orderStatus: null, settlement: 'NOT_APPLICABLE',
          paidAt: null, paymentIds: [], receiptId: null, receiptNo: null, receiptType: null,
          tableCode: null, tableName: null, areaName: null, splitGroupNo: null,
          pickupNumber: null, pickupStatus: null, hasSplitDescendant: false,
          lineTraceComplete: false, lines: [],
        }] } });
        return route.fulfill({ json: { submissions: requestCode && !['11111111', '11111111-1111-4111-8111-111111111111'].includes(requestCode) ? [] : [
          { requestCode: '11111111-1111-4111-8111-111111111111', serviceMode: 'TAKEAWAY',
            kioskId: '99999999-9999-4999-8999-999999999999', locationId: 'abababab-abab-4bab-8bab-abababababab', locationName: 'Fixture Branch',
            deviceId: '77777777-7777-4777-8777-777777777777', deviceLabel: 'Counter-01',
            status: 'ACCEPTED', submittedAt: '2026-11-27T01:00:00.000Z',
            reviewedAt: '2026-11-27T01:01:00.000Z', reviewerName: 'Fixture cashier',
            checkId: '22222222-2222-4222-8222-222222222222', checkStatus: 'PAID',
            acceptedOrderId: '55555555-5555-4555-8555-555555555555',
            currentOrderId: '33333333-3333-4333-8333-333333333333', orderStatus: 'COMPLETED',
            settlement: traceMode === 'split' ? 'REVIEW' : 'PAID',
            paidAt: traceMode === 'split' ? null : '2026-11-27T01:02:00.000Z',
            paymentIds: ['44444444-4444-4444-8444-444444444444'],
            receiptId: null, receiptNo: 'RC-123', receiptType: 'ABBREVIATED',
            tableCode: null, tableName: null, areaName: null, splitGroupNo: null,
            hasSplitDescendant: traceMode === 'split',
            lineTraceComplete: true,
            lines: [{ lineNo: 1, checkItemId: '66666666-6666-4666-8666-666666666666',
              productName: 'Fixture meal', quantity: 1,
              currentCheckId: traceMode === 'split' ? '77777777-7777-4777-8777-777777777777'
                : '22222222-2222-4222-8222-222222222222',
              checkStatus: traceMode === 'split' ? 'OPEN' : 'PAID',
              currentOrderId: traceMode === 'split' ? '88888888-8888-4888-8888-888888888888'
                : '33333333-3333-4333-8333-333333333333',
              orderStatus: traceMode === 'split' ? 'PENDING' : 'COMPLETED',
              kitchenStatus: 'READY', returnedQuantity: 0,
              settlement: traceMode === 'split' ? 'UNPAID' : 'PAID',
              paidAt: traceMode === 'split' ? null : '2026-11-27T01:02:00.000Z' }],
            pickupNumber: traceMode === 'split' ? null : 'A007', pickupStatus: 'READY' },
        ] } });
      }
      if (path === '/api/bms/reports/kiosk-attribution') return route.fulfill({ json: {
        requestCount: 3, pendingRequestCount: 1, acceptedRequestCount: 2,
        rejectedRequestCount: 0, expiredRequestCount: 0, linkedRequestCount: 2,
        linkedLineCount: 3, acceptedPiecesWithEvidence: 4,
        paidRestaurantBillCount: 2, fullyReturnedPaidBillCount: 0, voidedPaidBillCount: 0,
        kioskOnlyBillCount: 1, mixedBillCount: 1, kioskLinkedPartialBillCount: 0,
        unattributedBillCount: 0, paidKioskPiecesBeforeReturns: 4,
        kioskLinkedReturnEventCount: 1, kioskLinkedReturnedPieces: 1,
        kioskLinkedVoidEventCount: 0, kioskLinkedReturnLinesWithoutPackQty: 0,
        revenue: null,
      } });
      if (path === '/api/bms/kiosk-desktop-releases') {
        const requestedBranch = new URL(route.request().url()).searchParams.get('locationId');
        if (requestedBranch === 'cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd') {
          return route.fulfill({ json: { canPublish: true, release: null } });
        }
        if (releaseMode === 'empty-json') return route.fulfill({ status: 200,
          contentType: 'application/json', body: '' });
        if (delayFirstBranch) await new Promise((resolve) => setTimeout(resolve, 1200));
        if (releaseMode === 'error') return route.fulfill({ status: 503, json: { code: 'RELEASE_UNAVAILABLE' } });
        if (releaseMode === 'unauthorized') return route.fulfill({ status: 401, json: { code: 'UNAUTHORIZED' } });
        if (releaseMode === 'denied') return route.fulfill({ status: 403, json: { code: 'FORBIDDEN' } });
        return route.fulfill({ json: { canPublish: true, release: releaseMode === 'none' ? null : {
          id: releaseId, version: '0.1.0-pilot.2', channel: 'pilot', status: 'PUBLISHED',
          filename: 'BMS-Kiosk-Setup-0.1.0-pilot.2-x64.exe', sizeBytes: 12345678,
          sha256: 'a'.repeat(64), signatureStatus: 'VALID', minimumOs: 'Windows 10 x64',
          releaseNotes: 'Fixture release notes', publishedAt: '2026-11-27T00:00:00.000Z',
        } } });
      }
      if (path === '/api/admin/kiosk-desktop-releases' && draftMode === 'error') {
        return route.fulfill({ status: 503, json: { code: 'RELEASE_UNAVAILABLE' } });
      }
      if (path === '/api/admin/kiosk-desktop-releases') return route.fulfill({ json: { releases: [
        { id: '22222222-2222-4222-8222-222222222222', version: '0.1.0-pilot.1',
          channel: 'pilot', status: 'DRAFT', signatureStatus: 'INVALID' },
      ] } });
      if (path === '/api/admin/kiosk-desktop-releases/22222222-2222-4222-8222-222222222222/verify') {
        return route.fulfill({ json: { releaseId: '22222222-2222-4222-8222-222222222222',
          integrity: true, formatValid: true, signatureStatus: 'INVALID', signerThumbprint: null,
          signerApproved: false, ready: false, reason: 'SIGNATURE_NOT_VALID' } });
      }
      if (path === `/api/bms/kiosk-desktop-releases/${releaseId}/download`) {
        return route.fulfill({ status: 200, headers: {
          'Content-Disposition': 'attachment; filename="BMS-Kiosk-Setup-0.1.0-pilot.2-x64.exe"',
          'Content-Type': 'application/vnd.microsoft.portable-executable',
        }, body: route.request().method() === 'HEAD' ? '' : 'fake installer fixture' });
      }
      if (path !== '/api/graphql') return route.fulfill({ json: {} });
      const data = {};
      for (const definition of parse(route.request().postDataJSON().query).definitions) {
        if (definition.kind !== 'OperationDefinition') continue;
        assert.notEqual(definition.operation, 'mutation');
        for (const field of definition.selectionSet.selections) {
          if (field.kind !== 'Field') continue;
          const name = field.name.value;
          const alias = field.alias?.value || name;
          data[alias] = null;
          if (name === 'myBmsPermissions') data[alias] = ['restaurant.floor.manage'];
          if (name === 'bmsStoreProfile') data[alias] = { businessArchetype: 'restaurant' };
          if (name === 'bmsManagementReport') data[alias] = { archetype: {
            profile: { archetype: 'restaurant', group: 'FOOD_SERVICE', moduleKeys: ['RESTAURANT'] },
          }, branches: [] };
          if (name === 'bmsRestaurantFloorLocations') data[alias] = [
            { id: invalidLocationFixture ? 'FAKE-branch' : 'abababab-abab-4bab-8bab-abababababab', name: 'สาขาทดสอบ', active: true },
            ...(twoBranches ? [{ id: 'cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd', name: 'Fixture Second', active: true }] : []),
          ];
          if (name === 'bmsRestaurantFloorAdmin') data[alias] = { publishTableDetails: false, areas: [], tables: [] };
          if (name === 'bmsRestaurantKioskAdminState') data[alias] = { active: true, pendingCount: 2 };
        }
      }
      return route.fulfill({ json: { data } });
    });
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => {
      if (message.text().includes('Instance created by `useForm` is not connected to any Form element')) {
        errors.push(message.text());
      }
    });
    const response = await page.goto(`${base}/admin/restaurant-floor`, { waitUntil: 'domcontentloaded', timeout: 120000 });
    assert.equal(response.status(), 200);
    await page.getByText(lang === 'en' ? 'Customer ordering screen' : 'จอสั่งอาหารหน้าร้าน').waitFor();
    await page.waitForTimeout(250);
    await page.getByRole('button', { name: lang === 'en' ? 'Add area' : 'เพิ่มโซน' }).click();
    await page.getByRole('dialog').getByRole('button', { name: lang === 'en' ? 'Cancel' : 'ยกเลิก' }).click();
    await page.getByText(lang === 'en' ? 'Track BMS Kiosk requests' : 'ติดตามคำขอ BMS Kiosk').waitFor();
    await page.getByText('Fixture Branch').waitFor();
    await page.getByText(lang === 'en' ? 'Verified sending device: Counter-01' : 'เครื่องที่ส่งซึ่ง server ตรวจแล้ว: Counter-01').waitFor();
    await page.getByText(lang === 'en' ? 'All request items paid at POS' : 'รายการจากคำขอนี้ชำระครบที่ POS').waitFor();
    await page.getByText('RC-123').waitFor();
    await page.getByText(lang === 'en' ? 'Order created at acceptance' : 'ออเดอร์ตอนรับคำขอ').waitFor();
    await page.locator('summary').filter({ hasText: lang === 'en' ? 'Trace 1 ordered items' : 'ติดตามรายการอาหาร 1 รายการ' }).click();
    await page.getByText('Fixture meal').waitFor();
    await page.getByText(lang === 'en' ? 'Kitchen: Ready' : 'ครัว: พร้อมเสิร์ฟ').waitFor();
    await page.getByText(/A007/).waitFor();
    await page.getByRole('textbox', { name: lang === 'en' ? 'Customer request code' : 'รหัสคำขอของลูกค้า' }).fill('11111111');
    await page.getByRole('button', { name: lang === 'en' ? 'Search' : 'ค้นหา', exact: true }).click();
    await page.getByText(lang === 'en' ? 'All request items paid at POS' : 'รายการจากคำขอนี้ชำระครบที่ POS').waitFor();
    await page.goto(`${base}/admin/restaurant-floor?locationId=abababab-abab-4bab-8bab-abababababab&requestCode=11111111-1111-4111-8111-111111111111#kiosk-trace`,
      { waitUntil: 'domcontentloaded', timeout: 120000 });
    await page.getByRole('textbox', { name: lang === 'en' ? 'Customer request code' : 'รหัสคำขอของลูกค้า' })
      .waitFor();
    assert.equal(await page.getByRole('textbox', { name: lang === 'en' ? 'Customer request code' : 'รหัสคำขอของลูกค้า' }).inputValue(),
      '11111111-1111-4111-8111-111111111111');
    await page.getByText(lang === 'en' ? 'All request items paid at POS' : 'รายการจากคำขอนี้ชำระครบที่ POS').waitFor();
    await page.getByText(lang === 'en' ? '2 pending requests' : '2 คำขอรอตรวจ').waitFor();
    await page.getByText(lang === 'en' ? 'Kiosk screen · maintenance PIN' : 'จอ Kiosk · PIN ดูแลเครื่อง').waitFor();
    await page.getByText(lang === 'en' ? 'Locked' : 'ล็อกชั่วคราว').waitFor();
    await page.getByText(lang === 'en' ? 'Not set' : 'ยังไม่ตั้ง').waitFor();
    await page.getByText(lang === 'en' ? 'Active screens: 1' : 'เครื่องที่เปิดใช้งาน: 1').waitFor();
    await page.getByRole('button', { name: lang === 'en' ? 'Register kiosk screen' : 'ลงทะเบียนเครื่อง Kiosk' }).click();
    await page.locator('#kiosk-device-label').fill('จอที่สอง');
    await page.getByRole('dialog').locator('.ant-modal-footer button.ant-btn-primary').click();
    await page.getByText(lang === 'en' ? 'Active screens: 2' : 'เครื่องที่เปิดใช้งาน: 2').waitFor();
    await page.getByText(lang === 'en' ? 'Credential for จอที่สอง — shown once' : 'รหัสจับคู่สำหรับเครื่อง จอที่สอง — แสดงครั้งเดียว').waitFor();
    await page.getByRole('button', { name: lang === 'en' ? 'Copy credential' : 'คัดลอกรหัส' }).click();
    await page.getByRole('button', { name: lang === 'en' ? 'Copied' : 'คัดลอกแล้ว' }).waitFor();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), `bmsk_${'a'.repeat(43)}`);
    const downloadButton = page.getByRole('button', { name: lang === 'en'
      ? 'Download BMS Kiosk for Windows x64' : 'ดาวน์โหลด BMS Kiosk สำหรับ Windows x64' });
    await downloadButton.waitFor();
    for (const platform of ['Windows', 'macOS', 'Linux']) await page.locator('.ant-card-head-title')
      .filter({ hasText: platform }).first().waitFor();
    const buttonFitsCard = await downloadButton.evaluate(button =>
      button.getBoundingClientRect().right <= button.closest('.ant-card-body').getBoundingClientRect().right + 1);
    assert.equal(buttonFitsCard, true);
    assert.equal(await page.getByRole('button', { name: /Download BMS Kiosk|ดาวน์โหลด BMS Kiosk/ }).count(), 1);
    assert.equal(await page.getByText(lang === 'en' ? 'Not open for installation' : 'ยังไม่เปิดให้ติดตั้ง').count(), 2);
    await page.getByText('Fixture release notes').waitFor();
    await page.getByText(lang === 'en' ? 'Platform release management' : 'จัดการ release โดยผู้ดูแลแพลตฟอร์ม').waitFor();
    const publishButton = page.getByRole('button', { name: lang === 'en' ? 'Publish to branch' : 'เผยแพร่ให้สาขา' });
    assert.equal(await publishButton.isDisabled(), true);
    await page.getByRole('button', { name: lang === 'en' ? 'Verify stored file' : 'ตรวจไฟล์ที่เก็บ' }).click();
    await page.getByText(lang === 'en' ? 'Authenticode signature is invalid or cannot be verified here.'
      : 'ลายเซ็น Authenticode ไม่ผ่านหรือยังตรวจไม่ได้บน server นี้').waitFor();
    assert.equal(await publishButton.isDisabled(), true);
    const platformSelect = page.locator('#kiosk-release-platform')
      .locator('xpath=ancestor::div[contains(@class, "ant-select-selector")]');
    for (const platform of ['macOS', 'Linux x64']) {
      await platformSelect.click();
      await page.locator('.ant-select-item-option').filter({ hasText: platform }).click();
      await page.getByText(lang === 'en' ? 'Upload and publishing are not open for this OS.'
        : 'ยังไม่เปิดอัปโหลดและเผยแพร่สำหรับระบบนี้').waitFor();
      assert.equal(await page.locator('#kiosk-release-file').count(), 0);
      assert.equal(await page.getByRole('button', { name: lang === 'en' ? 'Publish to branch' : 'เผยแพร่ให้สาขา' }).count(), 0);
    }
    await platformSelect.click();
    await page.locator('.ant-select-item-option').filter({ hasText: 'Windows x64' }).click();
    await page.keyboard.press('Escape');
    await page.locator('#kiosk-release-file').setInputFiles({
      name: 'BMS-Kiosk-Setup-0.1.0-pilot.17-arm64.dmg', mimeType: 'application/octet-stream',
      buffer: Buffer.from('FAKE wrong type'),
    });
    await page.getByText(lang === 'en' ? 'Choose a Windows x64 NSIS installer named BMS-Kiosk-Setup-<version>-x64.exe.'
      : 'เลือกไฟล์ NSIS Windows x64 ชื่อ BMS-Kiosk-Setup-<version>-x64.exe').waitFor();
    assert.equal(await page.getByRole('button', { name: lang === 'en' ? 'Upload as draft' : 'อัปโหลดเป็น draft' }).isDisabled(), true);
    const fixtureBytes = Buffer.from('FAKE unsigned installer for UI hash only');
    await page.locator('#kiosk-release-file').setInputFiles({
      name: 'BMS-Kiosk-Setup-0.1.0-pilot.17-x64.exe', mimeType: 'application/octet-stream', buffer: fixtureBytes,
    });
    assert.equal(await page.locator('#kiosk-release-version').inputValue(), '0.1.0-pilot.17');
    const expectedHash = createHash('sha256').update(fixtureBytes).digest('hex');
    await page.waitForFunction((hash) => document.querySelector('#kiosk-release-sha')?.value === hash, expectedHash);
    assert.equal(await page.getByRole('button', { name: lang === 'en' ? 'Upload as draft' : 'อัปโหลดเป็น draft' }).isEnabled(), true);
    await downloadButton.click();
    await page.waitForFunction(() => Boolean(window.__kioskFixtureDownload));
    const selectedDownload = await page.evaluate(() => window.__kioskFixtureDownload);
    assert.equal(selectedDownload.filename, 'BMS-Kiosk-Setup-0.1.0-pilot.2-x64.exe');
    assert.ok(selectedDownload.href.includes(`/api/bms/kiosk-desktop-releases/${releaseId}/download?locationId=abababab-abab-4bab-8bab-abababababab`));
    assert.equal(await page.getByRole('link', { name: lang === 'en' ? 'Open kiosk work in POS' : 'เปิดงานจอสั่งอาหารใน POS' }).getAttribute('href'), '/pos/restaurant?screen=kiosk');
    assert.equal(await page.locator('body').evaluate(body => body.scrollWidth <= window.innerWidth + 2), true);
    assert.deepEqual(errors, []);
    await page.screenshot({ path: `.test-output/restaurant-kiosk-admin-browser/floor-${width}-${lang}.png`, fullPage: true });
    await page.getByText(lang === 'en' ? 'Idle screen promotions' : 'ประชาสัมพันธ์เมื่อจอว่าง').first().waitFor();
    await page.screenshot({ path: `.test-output/restaurant-kiosk-admin-browser/attract-${width}-${lang}.png`, fullPage: true });
    traceMode = 'split';
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByText(lang === 'en' ? 'This bill was split.' : 'บิลนี้ถูกแยก').waitFor();
    await page.locator('summary').filter({ hasText: lang === 'en' ? 'Trace 1 ordered items' : 'ติดตามรายการอาหาร 1 รายการ' }).click();
    await page.getByText('77777777-7777-4777-8777-777777777777').waitFor();
    assert.equal(await page.getByText(lang === 'en' ? 'All request items paid at POS' : 'รายการจากคำขอนี้ชำระครบที่ POS').count(), 0);
    await page.screenshot({ path: `.test-output/restaurant-kiosk-admin-browser/trace-split-${width}-${lang}.png`, fullPage: true });
    traceMode = 'error';
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByText(lang === 'en' ? 'Cannot verify request status. Check the POS before entering a new order.'
      : 'ตรวจสถานะคำขอไม่ได้ ตรวจใน POS ก่อนคีย์รายการใหม่').waitFor();
    assert.equal(await page.getByText(lang === 'en' ? 'All request items paid at POS' : 'รายการจากคำขอนี้ชำระครบที่ POS').count(), 0);
    await page.screenshot({ path: `.test-output/restaurant-kiosk-admin-browser/trace-error-${width}-${lang}.png`, fullPage: true });
    traceMode = 'ready';
    releaseMode = 'none';
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByText(lang === 'en' ? 'No installer has been published for this branch.' : 'ยังไม่มีไฟล์ติดตั้งสำหรับสาขานี้ กรุณาติดต่อผู้ดูแลการเผยแพร่ BMS').waitFor();
    assert.equal(await page.getByRole('button', { name: /Download BMS Kiosk|ดาวน์โหลด BMS Kiosk/ }).count(), 0);
    await page.screenshot({ path: `.test-output/restaurant-kiosk-admin-browser/install-empty-${width}-${lang}.png`, fullPage: true });
    draftMode = 'error';
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByText(lang === 'en' ? 'No installer has been published for this branch.' : 'ยังไม่มีไฟล์ติดตั้งสำหรับสาขานี้ กรุณาติดต่อผู้ดูแลการเผยแพร่ BMS').waitFor();
    await page.getByText(lang === 'en' ? 'Could not load release drafts.' : 'อ่านรายการ release draft ไม่ได้').waitFor();
    draftMode = 'ready';
    releaseMode = 'error';
    const unavailableResponse = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/bms/kiosk-desktop-releases');
    await page.reload({ waitUntil: 'domcontentloaded' });
    const unavailable = await unavailableResponse;
    assert.equal(unavailable.status(), 503);
    assert.match(unavailable.headers()['content-type'] || '', /application\/json/);
    await page.getByText(lang === 'en' ? 'Installer status is unavailable.' : 'อ่านสถานะไฟล์ติดตั้งไม่ได้').waitFor();
    await page.getByText(lang === 'en' ? 'Availability unknown' : 'ยังตรวจสถานะไม่ได้').waitFor();
    assert.equal(await page.getByRole('button', { name: /Download BMS Kiosk|ดาวน์โหลด BMS Kiosk/ }).count(), 0);
    await page.screenshot({ path: `.test-output/restaurant-kiosk-admin-browser/install-error-${width}-${lang}.png`, fullPage: true });
    releaseMode = 'denied';
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByText(lang === 'en' ? 'You cannot view installers for this branch.' : 'ไม่มีสิทธิ์ดูไฟล์ติดตั้งของสาขานี้').waitFor();
    await page.screenshot({ path: `.test-output/restaurant-kiosk-admin-browser/install-denied-${width}-${lang}.png`, fullPage: true });
    releaseMode = 'unauthorized';
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByText(lang === 'en' ? 'Session expired. Sign in again to view installers.' : 'เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่เพื่อดูไฟล์ติดตั้ง').waitFor();
    deviceMode = 'empty-json';
    releaseMode = 'empty-json';
    const emptyDevicesResponse = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/bms/restaurant-kiosk-devices');
    const emptyReleaseResponse = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/bms/kiosk-desktop-releases');
    await page.reload({ waitUntil: 'domcontentloaded' });
    for (const response of [await emptyDevicesResponse, await emptyReleaseResponse]) {
      assert.equal(response.request().method(), 'GET');
      assert.equal(response.request().resourceType(), 'fetch');
      assert.equal(response.request().redirectedFrom(), null);
      assert.equal(response.status(), 200);
      assert.match(response.headers()['content-type'] || '', /application\/json/);
      assert.equal((await response.body()).length, 0);
    }
    await page.getByText(lang === 'en' ? 'Kiosk device response is invalid. Refresh and try again.'
      : 'ข้อมูลเครื่อง Kiosk ที่ได้รับไม่ถูกต้อง กรุณารีเฟรช').waitFor();
    await page.getByText(lang === 'en' ? 'Installer response is invalid. Refresh and try again.'
      : 'ข้อมูลไฟล์ติดตั้งที่ได้รับไม่ถูกต้อง กรุณารีเฟรช').waitFor();
    assert.equal(await page.getByText(/Failed to execute 'json'|Unexpected end of JSON input/).count(), 0);
    await page.screenshot({ path: `.test-output/restaurant-kiosk-admin-browser/invalid-json-${width}-${lang}.png`, fullPage: true });
    deviceMode = 'ready';
    releaseMode = 'published';
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: lang === 'en' ? 'Change PIN' : 'เปลี่ยน PIN' }).click();
    await page.getByText(lang === 'en' ? 'Set PIN · จอหน้าร้าน' : 'ตั้ง PIN · จอหน้าร้าน').waitFor();
    await page.waitForTimeout(400);
    await page.screenshot({ path: `.test-output/restaurant-kiosk-admin-browser/maintenance-pin-${width}-${lang}.png`, fullPage: true });
    await page.goto(`${base}/admin/reports`, { waitUntil: 'domcontentloaded', timeout: 120000 });
    await page.getByText('BMS Kiosk', { exact: true }).waitFor();
    await page.getByText(lang === 'en' ? 'Proven mixed bills ever paid' : 'บิลผสมที่พิสูจน์ได้และเคยชำระ').waitFor();
    await page.getByText(lang === 'en' ? 'Kiosk bills with incomplete line evidence' : 'บิล Kiosk ที่หลักฐานบางรายการไม่ครบ').waitFor();
    await page.getByText(lang === 'en' ? 'Returns touching linked Kiosk lines' : 'การคืนที่มีรายการ Kiosk ผูกอยู่').waitFor();
    await page.getByText(lang === 'en' ? 'Paid bills without a Kiosk line link' : 'บิลชำระที่ไม่มีลิงก์รายการ Kiosk').waitFor();
    await page.screenshot({ path: `.test-output/restaurant-kiosk-admin-browser/report-${width}-${lang}.png`, fullPage: true });
    traceMode = 'expired';
    await page.goto(`${base}/admin/restaurant-floor`, { waitUntil: 'domcontentloaded', timeout: 120000 });
    await page.getByText(lang === 'en'
      ? 'Kept here for review; no order was created.' : 'เก็บคำขอไว้ตรวจสอบ แม้ยังไม่เกิดออเดอร์', { exact: false }).waitFor();
    await page.getByText(lang === 'en' ? 'Sending device unknown' : 'ไม่ทราบเครื่องที่ส่ง').waitFor();
    assert.equal(await page.getByText(lang === 'en' ? 'Order created at acceptance' : 'ออเดอร์ตอนรับคำขอ').count(), 0);
    await page.screenshot({ path: `.test-output/restaurant-kiosk-admin-browser/trace-expired-${width}-${lang}.png`, fullPage: true });
    if (width === 390) {
      twoBranches = true;
      delayFirstBranch = true;
      await page.goto(`${base}/admin/restaurant-floor`, { waitUntil: 'domcontentloaded', timeout: 120000 });
      const picker = page.locator('label[class*="branchPicker"] .ant-select');
      await picker.getByTitle('สาขาทดสอบ', { exact: true }).waitFor();
      await picker.click();
      await page.locator('.ant-select-dropdown:visible').getByText('Fixture Second', { exact: true }).click();
      await picker.getByTitle('Fixture Second', { exact: true }).waitFor();
      await page.getByText(lang === 'en' ? 'Active screens: 0' : 'เครื่องที่เปิดใช้งาน: 0').waitFor();
      await page.getByText(lang === 'en' ? 'No installer has been published for this branch.'
        : 'ยังไม่มีไฟล์ติดตั้งสำหรับสาขานี้ กรุณาติดต่อผู้ดูแลการเผยแพร่ BMS').waitFor();
      await page.waitForTimeout(1400);
      assert.equal(await page.getByText('จอหน้าร้าน', { exact: true }).count(), 0, 'old branch device must not reappear');
      assert.equal(await page.getByRole('button', { name: /Download BMS Kiosk|ดาวน์โหลด BMS Kiosk/ }).count(), 0);
      twoBranches = false;
      delayFirstBranch = false;
      invalidLocationFixture = true;
      await page.goto(`${base}/admin/restaurant-floor`, { waitUntil: 'domcontentloaded', timeout: 120000 });
      await page.getByText(lang === 'en' ? 'Branch ID is invalid. Refresh the branch list.'
        : 'รหัสสาขาไม่ถูกต้อง กรุณาโหลดรายการสาขาใหม่').waitFor();
      assert.equal(invalidAttractRequests, 0, 'malformed branch fixture must not call the media API');
      assert.equal(await page.getByText(lang === 'en' ? 'Add JPEG, PNG or WebP · max 5 MB'
        : 'เพิ่มภาพ JPEG, PNG หรือ WebP · ไม่เกิน 5 MB').count(), 0, 'upload stays closed');
      await page.screenshot({ path: `.test-output/restaurant-kiosk-admin-browser/invalid-branch-390-${lang}.png`, fullPage: true });
    }
    console.log(`admin floor kiosk fixture ${width}px ${lang} OK`);
    await context.close();
  }
} finally { await browser.close(); }
