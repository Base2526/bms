import assert from "node:assert/strict";
import { waitForPageCondition } from './testing/wait-for-page-condition.mjs';
import { mkdir } from "node:fs/promises";
const { chromium } = await import(process.env.BMS_PLAYWRIGHT_MODULE || "playwright");
const base = process.env.BMS_SMOKE_URL || "http://localhost:3003";
const output = ".test-output/desktop-checkout-summary";
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ channel: "chrome", headless: true });
const cashier = { id: "FAKE-cashier", name: "FAKE Cashier", hasPin: true, role: "Cashier", posOnly: true, approvals: [] };
const promotion = { kind: "BUY_A_GET_B", id: "FAKE-gift", buySku: "FAKE-A", buySize: "S", buyQty: 1, giftSku: "FAKE-G", giftSize: "S", getQty: 1 };
const hit = (sku, size, price, promo = null) => ({ sku, size, name: sku, productName: sku, receiptName: sku, baseQty: 1, packCode: "BASE", unitName: "ชิ้น", packPrice: price, basePrice: price, available: 20,
  stockTracked: true, serialTracked: false, priceTiers: [], packs: [], modifiers: [], promotion: promo, imageUrl: null });
// Promotion metadata is per SKU; the rule itself restricts qualification to size S.
const hits = { FIRST: hit("FAKE-355", "L", 1963), BUY: hit("FAKE-A", "S", 3596, promotion), GIFT: hit("FAKE-G", "S", 1458), LARGE: hit("FAKE-A", "L", 4000, promotion) };
try {
  // These are renderer/IPC metadata simulations on the host browser, not native OS certification.
  for (const { platform, width, height, deviceScaleFactor } of [
    { platform: "darwin", width: 1440, height: 900, deviceScaleFactor: 2 },
    { platform: "win32", width: 1366, height: 768, deviceScaleFactor: 1.25 },
    { platform: "linux", width: 1280, height: 800, deviceScaleFactor: 1 },
    { platform: "darwin", width: 390, height: 844, deviceScaleFactor: 1 },
  ]) {
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor });
    await context.addCookies([{ name: "lang", value: "th", url: base }]);
    await context.addInitScript(({ platform }) => {
      window.bmsDesktop = { isDesktop: true, getDeviceToken: async () => "FAKE-token", getStorageNamespace: async () => "FAKE-summary",
        getAppInfo: async () => ({ version: "0.2.14-pilot.3", platform, arch: platform === "darwin" ? "arm64" : "x64" }) };
    }, { platform });
    const session = { device: { id: "FAKE-device", code: "POS-01", name: "FAKE register", scanner: { mode: "OFF" } },
      location: { id: "FAKE-location", name: "FAKE shop", branchCode: "MAIN" }, shift: { id: "FAKE-shift", status: "OPEN", openingFloat: 0, openedAt: new Date().toISOString() },
      cashiers: [cashier], approvers: [], kitchenOperators: [], store: { name: "FAKE shop", receiptLanguageMode: "th", paymentQr: null },
      surface: "retail", businessArchetype: "retail", vat: { registered: false, priceIncludesVat: true, rate: 7, cashRounding: "NONE" } };
    const errors = [], mutations = [], sales = [];
    const savedTender = width === 1440 ? 9559 : 12354;
    const savedChange = width === 1440 ? 0 : 2795;
    const savedReceipt = {
      orderId: "FAKE-order", receiptNo: "FAKE-RECEIPT", billNo: "FAKE-RECEIPT", docNo: null,
      soldAt: "2026-10-06T14:00:00Z", total: 9559, cashierName: cashier.name, branchCode: "MAIN",
      locationName: "FAKE shop", posLabel: "POS-01", posDeviceId: "FAKE-device", shiftId: "FAKE-shift",
      saleLocationId: "FAKE-location", roundingAmount: 0, paymentMethod: "CASH", paymentRef: null,
      cashTendered: savedTender, cashChange: savedChange, memberName: null, memberNo: null, vat: null,
      lines: Object.values(hits).map(h => ({ receiptName: h.productName, size: h.size, packQty: 1, packPrice: h.packPrice })),
      payments: [{ method: "CASH", amount: 9559, ref: null, cashTendered: savedTender, cashChange: savedChange }],
      discountLines: [{ label: "ส่วนลดราคาส่ง/โปรโมชั่น", amount: 1458 }],
      promotionNotes: ["ซื้อ FAKE-A (S) 1 แถม FAKE-G (S) 1 · ได้แถม 1 ชิ้น (รวมในจำนวนสินค้าแล้ว; มูลค่าของแถมหักในส่วนลดด้านล่างแล้ว)"],
    };
    const preview = (input) => ({ status: "READY", subtotal: input.subtotal, netTotal: input.subtotal, amountDue: input.subtotal,
      totalDiscount: 0, tierDiscount: 0, couponDiscount: 0, pointsDiscount: 0, manualDiscount: 0, pointsUsed: 0, loyaltyEnabled: false, member: null });
    await context.route("**/api/**", async (route) => {
      const path = new URL(route.request().url()).pathname;
      const body = route.request().method() === "POST" ? route.request().postDataJSON() : null;
      let json = {};
      if (path === "/api/graphql") {
        const q = body?.query || "", variables = body?.variables || {};
        let data = {};
        if (q.includes("query PosBootstrap")) data = { bmsPosSession: session };
        else if (q.includes("mutation VerifyPosCashier")) data = { bmsPosVerifyCashier: cashier };
        else if (q.includes("query MobilePosCatalog")) data = { bmsPosCatalogSearch: { items: [] } };
        else if (q.includes("query MobilePosScan")) data = { bmsPosScan: hits[variables.code] || Object.values(hits).find(h => h.sku === variables.code && h.size === variables.size) };
        else if (q.includes("query DesktopBenefitsPreview")) data = { bmsPosMemberPreview: preview(variables.input) };
        else if (q.includes("query MobilePosSaleRecovery")) {
          assert.equal(variables.input.idempotencyKey, sales[0].idempotencyKey, "a retry first asks about the same key");
          data = { bmsPosSaleRecovery: { status: "EMPTY" } };
        } else if (q.includes("mutation MobilePosSale")) {
          sales.push(variables.input);
          data = sales.length === 1 ? { bmsPosSale: { status: "PAYMENT_FAILED", reason: "FAKE VAT category missing" } }
            : { bmsPosSale: { status: "SOLD", orderId: savedReceipt.orderId, receiptNo: savedReceipt.receiptNo,
            total: 9559, cashTendered: savedTender, cashChange: savedChange, roundingAmount: 0 } };
        }
        else if (q.includes("query DesktopPosLastSale")) data = { bmsPosLastSale: savedReceipt };
        else if (q.includes("mutation")) mutations.push(q);
        json = { data };
      } else if (path === "/api/pos/session") json = session;
      else if (path === "/api/pos/member/preview") json = preview(body);
      else if (path.endsWith("/desktop-update")) json = { status: "unavailable", releases: [] };
      else if (body && path !== "/api/logs") mutations.push(path);
      await route.fulfill({ json });
    });
    const page = await context.newPage();
    page.setDefaultTimeout(20000);
    page.on("pageerror", e => errors.push(e.message));
    const checkout = () => page.getByRole("button", { name: /ไปชำระเงิน/ }).click();
    const scan = async (code) => {
      const input = page.getByLabel("สแกนบาร์โค้ดหรือรหัสสินค้า");
      await input.fill(code); await input.press("Enter");
      await waitForPageCondition(page, () => document.querySelector('input[aria-label="สแกนบาร์โค้ดหรือรหัสสินค้า"]')?.value === "");
    };
    try {
      await page.goto(`${base}/pos/app`, { waitUntil: "domcontentloaded", timeout: 120000 });
      await page.getByLabel("PIN พนักงาน 4–8 หลัก").fill("1234");
      await page.getByRole("button", { name: "เข้าสู่ระบบ", exact: true }).click();
      // Gift starts paid; adding its qualifying SKU later must reduce automatic cash.
      await scan("GIFT"); await scan("FIRST"); await scan("LARGE"); await checkout();
      assert.equal(await page.getByLabel("รับเงินมา", { exact: true }).inputValue(), "7421");
      await page.getByRole("button", { name: /กลับไปแก้รายการ/ }).click();
      await scan("BUY"); await checkout();
      await page.getByText(/ของแถม 1 หน่วยฐาน/).waitFor();
      const rows = page.locator('article').filter({ hasText: /หลังโปร/ });
      assert.equal(await rows.count(), 4);
      assert.match(await rows.filter({ hasText: "FAKE-G" }).innerText(), /หลังโปร ฿0\.00/);
      assert.equal(await page.getByLabel("รับเงินมา", { exact: true }).inputValue(), "9559");
      await page.getByLabel("รับเงินมา", { exact: true }).fill("12354");
      await page.getByText("฿2,795.00", { exact: true }).waitFor();
      await waitForPageCondition(page, () => !Array.from(document.querySelectorAll("button")).find(b => b.textContent.includes("ยืนยันรับชำระ"))?.disabled);
      const cashBounds = await page.getByLabel("รับเงินมา", { exact: true }).boundingBox();
      assert.ok(cashBounds.x >= 0 && cashBounds.x + cashBounds.width <= width, "cash field stays inside viewport");
      await page.screenshot({ path: `${output}/${width}.png`, fullPage: true });
      if (width < 600) {
        await rows.first().scrollIntoViewIfNeeded();
        await page.screenshot({ path: `${output}/${width}-summary.png`, fullPage: true });
      }
      await page.getByRole("button", { name: "พอดี", exact: true }).click();
      await page.getByRole("button", { name: /กลับไปแก้รายการ/ }).click();
      // Removing a paid item lowers the default tender. Removing the buyer revokes the gift.
      await page.locator('article').filter({ hasText: "FAKE-355" }).getByRole("button", { name: "−", exact: true }).click();
      await checkout();
      assert.equal(await page.getByLabel("รับเงินมา", { exact: true }).inputValue(), "7596");
      await page.getByLabel("รับเงินมา", { exact: true }).fill("8000");
      await page.getByRole("button", { name: /กลับไปแก้รายการ/ }).click();
      await scan("FIRST"); await checkout();
      assert.equal(await page.getByLabel("รับเงินมา", { exact: true }).inputValue(), "8000");
      assert.equal(await page.getByRole("button", { name: /ยืนยันรับชำระ/ }).isDisabled(), true);
      // A method-selector default is not manually received cash. Adjusting the split
      // allocation and then collapsing to one row must keep following the amount due.
      await page.getByRole("button", { name: "พอดี", exact: true }).click();
      await page.getByRole("button", { name: /จ่ายผสม/ }).click();
      const methods = page.locator("fieldset select");
      await methods.nth(0).selectOption("qr");
      await methods.nth(1).selectOption("cash");
      await page.getByLabel("ยอดช่องทางนี้", { exact: true }).nth(1).fill("4000");
      assert.equal(await page.getByLabel("รับเงินมา", { exact: true }).inputValue(), "4000");
      await page.getByLabel("ยอดช่องทางนี้", { exact: true }).nth(1).fill("6000");
      assert.equal(await page.getByLabel("รับเงินมา", { exact: true }).inputValue(), "6000");
      await page.getByLabel("ยอดช่องทางนี้", { exact: true }).nth(0).fill("3559");
      await page.getByLabel("เลขอ้างอิง (ไม่บังคับ)", { exact: true }).waitFor();
      await page.getByText("Dynamic QR ระบุยอดแล้ว กรุณาตรวจชื่อผู้รับ ยอด และรายการเงินเข้าก่อนกดยืนยัน", { exact: true }).waitFor();
      await waitForPageCondition(page, () => !Array.from(document.querySelectorAll("button"))
        .find((button) => button.textContent?.includes("ยืนยันรับชำระ"))?.disabled);
      assert.equal(await page.getByRole("button", { name: /ยืนยันรับชำระ/ }).isDisabled(), false,
        "a balanced QR tender does not require a typed reference");
      if (width === 1440 || width === 390) {
        await page.screenshot({ path: `${output}/${width}-qr-optional.png`, fullPage: true });
      }
      await page.locator("fieldset").getByRole("button", { name: "ลบ", exact: true }).nth(0).click();
      await waitForPageCondition(page, () => Array.from(document.querySelectorAll("label"))
        .find(label => label.textContent.startsWith("รับเงินมา"))?.querySelector("input")?.value === "9559");
      if (width === 1440) await page.getByRole("button", { name: "พอดี", exact: true }).click();
      else await page.getByLabel("รับเงินมา", { exact: true }).fill("12354");
      await page.getByRole("button", { name: /ยืนยันรับชำระ/ }).click();
      await page.getByRole("alert").filter({ hasText: "FAKE VAT category missing" }).waitFor();
      assert.equal(await page.locator('[data-pos-connection="offline"]').count(), 0, "business rejection keeps connection online");
      assert.equal(await page.getByLabel("รับเงินมา", { exact: true }).isDisabled(), true, "pending tender is frozen");
      await page.getByRole("button", { name: "ลองบันทึกซ้ำด้วยรหัสเดิม", exact: true }).click();
      await page.locator("#pos-receipt").waitFor();
      assert.deepEqual(sales[1], sales[0], "VAT correction retries the same key, basket and tender");
      const dialog = page.getByRole("dialog", { name: "ชำระเงินสำเร็จ" });
      await dialog.waitFor();
      await waitForPageCondition(page, () => document.activeElement?.closest('[role="dialog"]'));
      assert.equal(await page.locator('section[inert]').count(), 1, "checkout remains visible but cannot accept another payment");
      const dialogBounds = await dialog.boundingBox();
      assert.ok(dialogBounds.x >= 0 && dialogBounds.x + dialogBounds.width <= width, "receipt dialog fits viewport");
      assert.ok(dialogBounds.y >= 0 && dialogBounds.y + dialogBounds.height <= height, "receipt dialog fits viewport height");
      assert.equal(sales.length, 2);
      assert.equal(sales[0].payments[0].amount, 9559);
      assert.equal(sales[0].payments[0].cashTendered, savedTender);
      const paper = await page.locator("#pos-receipt").innerText();
      assert.match(paper, /มูลค่าของแถมหักในส่วนลดด้านล่างแล้ว/);
      assert.equal(paper.match(/-1,458\.00/g)?.length, 1);
      assert.match(paper, savedChange ? /12,354\.00 \/ 2,795\.00/ : /9,559\.00 \/ 0\.00/);
      await page.screenshot({ path: `${output}/${width}-receipt.png`, fullPage: true });
      await page.evaluate(() => document.body.dataset.posPrintTarget = "receipt");
      await page.emulateMedia({ media: "print" });
      const printed = await page.locator("#pos-receipt").boundingBox();
      assert.equal(printed.x, 0, "printed receipt starts at the paper's left edge");
      assert.equal(printed.y, 0, "printed receipt starts at the paper's top edge");
      assert.equal(await page.locator("#pos-receipt").evaluate(el => getComputedStyle(el).maxHeight), "none");
      await page.emulateMedia({ media: "screen" });
      await page.evaluate(() => delete document.body.dataset.posPrintTarget);
      // Print-media emulation hides the active element; restore keyboard focus to the dialog.
      await dialog.getByRole("button", { name: "ขายรายการใหม่", exact: true }).focus();
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      await page.getByLabel("สแกนบาร์โค้ดหรือรหัสสินค้า").waitFor();
      assert.equal(sales.length, 2, "closing a paid receipt never submits another sale");
      assert.deepEqual(mutations, []);
      assert.deepEqual(errors, []);
      console.log(`PASS ${platform} metadata, ${width}x${height}, scale ${deviceScaleFactor}: VAT retry preserves one sale key, connection, receipt, printing and close; no live writes`);
    } catch (error) {
      console.error((await page.locator("body").innerText()).slice(-6500));
      await page.screenshot({ path: `${output}/${width}-failure.png`, fullPage: true });
      throw error;
    } finally { await context.close(); }
  }
} finally { await browser.close(); }
