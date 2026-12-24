// Local-only browser smoke of the real POS with intercepted APIs; nothing is sold, opened or mailed.
// Opening a table that has a booking asks first, a typed receipt address stays with its own bill, and returning
// a deposit says whether the cash came out of this drawer.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";

const { chromium } = await import(process.env.BMS_PLAYWRIGHT_MODULE || "playwright");
const base = process.env.BMS_SMOKE_URL || "http://127.0.0.1:3100";
const output = ".test-output/pos-confirm-actions";
await mkdir(output, { recursive: true });
const words = {
  th: { pin: "PIN พนักงาน 4–8 หลัก", login: "เข้าสู่ระบบ", player: "ชื่อผู้เล่น", add: "เพิ่มผู้เล่น", open: "เปิดโต๊ะ (1 คน)", asked: /มีการจองที่เวลาอาจทับกัน/, opened: "เปิดโต๊ะแล้ว",
    settings: "ตั้งค่า", latest: "ดูใบเสร็จล่าสุด", reload: "โหลดบิลล่าสุดจากเซิร์ฟเวอร์", close: /^ปิด Esc$/, email: "ส่งอีเมล", address: /^อีเมลลูกค้า/,
    deposits: /^มัดจำ/, reason: "ข้อความนี้จะแสดงในประวัติออเดอร์", closeDeposit: "ปิดมัดจำ", paid: /หยิบเงินสด 300\.00 บาทจากลิ้นชัก/, other: /ต้องคืนลูกค้า 300\.00 บาทโดยไม่ใช้เงินในลิ้นชัก/ },
  en: { pin: "Employee PIN, 4–8 digits", login: "Sign in", player: "Player name", add: "Add player", open: "Open table (1 guests)", asked: /has a booking that may overlap/, opened: "Table opened",
    settings: "Settings", latest: "View latest receipt", reload: "Load the latest bill from the server", close: /^Close Esc$/, email: "Send email", address: /^Customer email/,
    deposits: /^Deposit/, reason: "This text appears in order history", closeDeposit: "Close deposit", paid: /Hand 300\.00 baht in cash from the drawer/, other: /Return 300\.00 baht to the customer without using drawer cash/ },
};
const cashier = { id: "FAKE-cashier", name: "FAKE Cashier", hasPin: true, role: "Cashier", posOnly: true, approvals: [] };
const at = "2026-12-24T03:00:00Z";
const session = { device: { id: "FAKE-device", code: "POS-01", name: "FAKE register", scanner: { mode: "OFF" } },
  location: { id: "FAKE-location", name: "FAKE shop", branchCode: "MAIN" }, shift: { id: "FAKE-shift", status: "OPEN", openingFloat: 0, openedAt: at },
  cashiers: [cashier], approvers: [], kitchenOperators: [], store: { name: "FAKE shop", receiptLanguageMode: "th", paymentQr: null },
  vat: { registered: false, priceIncludesVat: true, rate: 7, cashRounding: "NONE" } };
const receipt = (orderId) => ({ orderId, receiptNo: `NO-${orderId}`, docNo: null, receiptType: "sale", lines: [], total: 107, tendered: 107, change: 0, at: "24/12/2026",
  cashier: "FAKE Cashier", storeName: "FAKE shop", branchCode: null, posLabel: null, vatRegistered: false, taxId: null, vat: null,
  paymentLabel: "FAKE", paymentRef: null, payments: [] });
const conflict = "FAKE table is booked at 18:00";

const browser = await chromium.launch({ channel: "chrome", headless: true });
async function open(width, lang, archetype, api) {
  const context = await browser.newContext({ viewport: { width, height: 1000 }, serviceWorkers: "block" });
  const current = { ...session, surface: "retail", businessArchetype: archetype }, errors = [];
  await context.routeWebSocket("**/*", (socket) => socket.close());
  await context.addCookies([{ name: "lang", value: lang, url: base }]);
  await context.addInitScript((saved) => {
    localStorage.setItem("bms.pos.deviceToken", "FAKE-token");
    localStorage.setItem("bms.pos.lastReceipt", JSON.stringify(saved));
  }, receipt("FAKE-A"));
  await context.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    const body = route.request().method() === "POST" ? route.request().postDataJSON() : null;
    const special = api(path, body);
    if (special) return route.fulfill(special);
    let json = {};
    if (path === "/api/graphql") {
      const q = body?.query || "";
      json = { data: q.includes("query PosBootstrap") ? { bmsPosSession: current }
        : q.includes("mutation VerifyPosCashier") ? { bmsPosVerifyCashier: cashier }
        : q.includes("query MobilePosCatalog") ? { bmsPosCatalogSearch: { items: [] } } : {} };
    } else if (path === "/api/pos/session") json = current;
    else if (path === "/api/pos/recent-sales") json = { sales: [] };
    else if (path.endsWith("/desktop-update")) json = { status: "unavailable", releases: [] };
    await route.fulfill({ json });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  page.on("pageerror", (error) => errors.push(error.message));
  return { context, page, errors };
}
const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
async function guarded(name, work, { context, page, errors }) {
  try {
    await work(page);
    assert.equal(await overflow(page), false, "page overflow");
    assert.deepEqual(errors, []);
    await page.screenshot({ path: `${output}/${name}.png`, fullPage: true });
    console.log(`PASS ${name}`);
  } catch (error) {
    await page.screenshot({ path: `${output}/${name}-failure.png`, fullPage: true }).catch(() => {});
    console.error(name, (await page.locator("body").innerText().catch(() => "")).slice(-2500));
    throw error;
  } finally { await context.close(); }
}

async function reservedTable(width, lang) {
  const text = words[lang], attempts = [], answers = [false, true], questions = [];
  const workspace = { floor: { areas: [{ id: "FAKE-area", name: "FAKE Area", sortOrder: 0 }], tables: [{ id: "FAKE-table", areaId: "FAKE-area",
    code: "T1", name: "FAKE Table", seats: 4, sortOrder: 0, blocked: false, openSession: null }] },
    rates: [{ id: "FAKE-rate", code: "FAKE", name: "FAKE rate", pricePerHour: 50, active: true, participantType: "GENERAL" }], library: [], serviceCalls: [],
    waitlist: { entries: [], tables: [], waitingCount: 0, calledCount: 0, confirmedReservationCount: 1, requestedReservationCount: 0, waitingGuests: 0, longestWaitMinutes: 0 } };
  const pos = await open(width, lang, "board_game_cafe", (path, body) => {
    if (path !== "/api/pos/board-game") return null;
    if (body?.action === "workspace") return { json: workspace };
    if (body?.action === "service.calls") return { json: { calls: [] } };
    if (body?.action !== "open") return { json: {} };
    attempts.push(body);
    return body.allowReservationConflict === true ? { json: { result: {} } }
      : { status: 409, json: { status: "RESERVATION_CONFLICT", error: conflict } };
  });
  pos.page.on("dialog", (dialog) => { questions.push(dialog.message()); return answers.shift() ? dialog.accept() : dialog.dismiss(); });
  await guarded(`${width}-${lang}-reserved-table`, async (page) => {
    await page.goto(`${base}/pos/app`, { waitUntil: "domcontentloaded", timeout: 120000 });
    await page.getByLabel(text.pin).fill("1234");
    await page.getByRole("button", { name: text.login, exact: true }).click();
    await page.getByRole("button", { name: /FAKE Table/ }).click();
    await page.getByLabel(text.player).fill("FAKE Player");
    await page.getByRole("button", { name: text.add, exact: true }).click();
    const submit = page.getByRole("button", { name: text.open, exact: true });
    await submit.click();
    await page.getByText(conflict).waitFor();
    assert.equal(attempts.length, 1, "declined: the table is not opened");
    await submit.click();
    await page.getByRole("status").filter({ hasText: text.opened }).waitFor();
    assert.deepEqual(attempts.map((body) => body.allowReservationConflict === true), [false, false, true]);
    assert.equal(new Set(attempts.map((body) => body.idempotencyKey)).size, 3, "a refused request never lends its key");
    assert.equal(questions.length, 2);
    for (const question of questions) assert.match(question, text.asked);
  }, pos);
}

async function receiptAddress(width, lang) {
  const text = words[lang], mailed = [];
  const pos = await open(width, lang, "retail", (path, body) => {
    if (path === "/api/pos/last-sale") return { json: { sale: receipt("FAKE-B") } };
    if (path !== "/api/pos/send-receipt") return null;
    mailed.push(body);
    return body.orderId === "FAKE-B" ? { status: 409, json: { status: "NOT_SENDABLE", reason: "FAKE bill is not finished" } }
      : { json: { status: "SENT", channel: "email", to: body.to } };
  });
  await guarded(`${width}-${lang}-receipt-address`, async (page) => {
    await page.goto(`${base}/pos`, { waitUntil: "domcontentloaded", timeout: 120000 });
    await page.locator("select").filter({ has: page.locator(`option[value="${cashier.id}"]`) }).first().selectOption(cashier.id);
    await page.getByPlaceholder("PIN", { exact: true }).first().fill("1234");
    await page.getByRole("button", { name: text.settings, exact: true }).first().click();
    await page.getByRole("button", { name: text.latest }).click();
    const address = page.getByPlaceholder(text.address);
    await address.fill("first@example.invalid");
    await page.getByRole("button", { name: text.close }).click();
    await page.getByRole("button", { name: text.reload }).click();
    await page.getByRole("button", { name: text.latest }).click();
    await page.getByText("NO-FAKE-B").first().waitFor();
    assert.equal(await address.inputValue(), "", "the first customer's address must not follow to the next bill");
    await page.getByRole("button", { name: text.email }).click();
    await page.getByText("FAKE bill is not finished").first().waitFor();
    assert.deepEqual(mailed.map(({ orderId, to }) => [orderId, to]), [["FAKE-B", null]]);
  }, pos);
}

async function returnedDeposit(width, lang) {
  const text = words[lang], closed = [];
  const deposit = { id: "FAKE-deposit", orderId: "FAKE-order", locationId: "FAKE-location", customerId: null, customerNote: "FAKE customer", totalAmount: 1000,
    depositPaid: 300, balanceDue: 700, status: "OPEN", dueAt: null, createdAt: at, overdue: false, customerName: null, customerPhone: null, memberNo: null,
    locationName: "FAKE shop", isOtherLocation: false, itemQty: 1, items: [] };
  const pos = await open(width, lang, "retail", (path, body) => {
    if (path !== "/api/pos/deposit") return null;
    if (!body) return { json: { deposits: [deposit], candidateOrders: [] } };
    closed.push(body);
    return { json: { status: "CANCELLED", refundable: 300, ...(body.cashRefundFrom === "DRAWER" ? { refundableCash: 0, cashOutRecorded: 300 } : { refundableCash: 300 }) } };
  });
  await guarded(`${width}-${lang}-returned-deposit`, async (page) => {
    await page.goto(`${base}/pos`, { waitUntil: "domcontentloaded", timeout: 120000 });
    await page.locator("select").filter({ has: page.locator(`option[value="${cashier.id}"]`) }).first().selectOption(cashier.id);
    await page.getByPlaceholder("PIN", { exact: true }).first().fill("1234");
    await page.getByRole("button", { name: text.deposits }).first().click();
    const from = page.locator("select").filter({ has: page.locator('option[value="DRAWER"]') });
    for (const [source, notice] of [["OTHER", text.other], ["DRAWER", text.paid]]) {
      await page.locator("select").filter({ has: page.locator('option[value="FAKE-order"]') }).first().selectOption("FAKE-order");
      await page.getByPlaceholder(text.reason).fill("FAKE reason");
      assert.equal(await from.inputValue(), "DRAWER", "every deposit starts from the drawer");
      await from.selectOption(source);
      await page.getByRole("button", { name: text.closeDeposit, exact: true }).click();
      await page.getByText(notice).first().waitFor();
    }
    assert.deepEqual(closed.map((body) => [body.action, body.outcome, body.cashRefundFrom]), [["close", "CANCELLED", "OTHER"], ["close", "CANCELLED", "DRAWER"]]);
    const outcome = page.locator("select").filter({ has: page.locator('option[value="FORFEITED"]') });
    await outcome.selectOption("FORFEITED");
    assert.equal(await from.count(), 0, "a kept deposit returns no cash");
    await outcome.selectOption("CANCELLED");
    await from.scrollIntoViewIfNeeded();
  }, pos);
}

try {
  await Promise.all([1280, 390].flatMap((width) => ["th", "en"].map(async (lang) => {
    await reservedTable(width, lang);
    await receiptAddress(width, lang);
    await returnedDeposit(width, lang);
  })));
} finally { await browser.close(); }
