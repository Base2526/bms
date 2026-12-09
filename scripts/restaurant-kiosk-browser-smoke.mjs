import assert from "node:assert/strict";
import { waitForPageCondition } from "./testing/wait-for-page-condition.mjs";
import { mkdir } from "node:fs/promises";

const { chromium } = await import(process.env.BMS_PLAYWRIGHT_MODULE
  || new URL("../apps/web/node_modules/playwright/index.mjs", import.meta.url).href);
const base = process.env.BMS_SMOKE_URL || "http://127.0.0.1:3194";
assert.ok(["localhost", "127.0.0.1"].includes(new URL(base).hostname), "Use a local fixture server only");
const output = ".test-output/restaurant-kiosk-browser";
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ channel: "chrome", headless: true });
const token = "A".repeat(43);
const id = (n) => `abcdef12-0000-4000-8000-${String(n).padStart(12, "0")}`;
const longProductName = "ข้าวผัดสูตรพิเศษพร้อมไข่และเครื่องเคียงสำหรับทุกคนในครอบครัว";
const items = [
  { sku: "FAKE-FOOD", name: "ข้าวผัด", category: "อาหารจานเดียว", price: 70,
    imageUrl: "/sample/restaurant/friedrice-pork.jpg", sellable: true, availability: "AVAILABLE",
    availableSizes: [{ size: "S", available: false }, { size: "L", available: true }] },
  { sku: "FAKE-DRINK", name: "ชาเย็น", category: "เครื่องดื่ม", price: 45,
    imageUrl: null, sellable: true, availability: "AVAILABLE",
    availableSizes: [{ size: "M", available: true }, { size: "L", available: true }] },
  { sku: "FAKE-SOLD", name: "แกงวันนี้", category: "อาหารจานเดียว", price: 80,
    imageUrl: null, sellable: false, availability: "SOLD_OUT_TODAY", availableSizes: [] },
  { sku: "FAKE-UNCATEGORIZED", name: "น้ำเปล่า", category: null, price: 15,
    imageUrl: "/broken-kiosk-image.jpg", sellable: true, availability: "AVAILABLE", availableSizes: [] },
];

try {
  for (const [width, height] of [[1440, 900], [1920, 1080], [2940, 1940], [960, 700], [800, 600], [1080, 1920], [390, 844], [320, 700]]) {
    const context = await browser.newContext({ viewport: { width, height }, hasTouch: true, serviceWorkers: "block" });
    let posted = 0;
    let submittedKey = "";
    let state = "PENDING";
    let paymentState = "COUNTER_ONLY";
    let pollFails = false;
    let closed = false;
    let paused = false;
    let menuFails = false;
    let loseSubmitResponse = false;
    let serverFailsOnce = false;
    let delaySubmitResponse = false;
    let foodPrice = 70;
    let firstSubmitBody = null;
    let rejectSubmitOnce = false;
    let useLongProductName = false;
    let useLongStoreName = false;
    const errors = [];
    await context.route("**/api/bms/restaurant-kiosk/**", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (closed) return route.fulfill({ status: 410,
        json: { code: "KIOSK_UNAVAILABLE", error: "จอสั่งอาหารนี้ไม่พร้อมใช้งาน" } });
      if (request.method() === "GET" && url.searchParams.has("submissionId")) {
        return route.fulfill(pollFails ? { status: 503, json: { error: "temporary outage" } }
          : { json: { status: state, serviceMode: "TAKEAWAY", rejectionReason: state === "REJECTED" ? "หมดวันนี้" : null } });
      }
      if (request.method() === "GET") return route.fulfill(menuFails
        ? { status: 503, json: { error: "temporary outage" } }
        : { json: { storeName: useLongStoreName ? "Fixture restaurant with a very long branch-facing display name" : "Fixture restaurant",
          locationName: "Fixture branch", readiness: paused ? "PAUSED" : "READY", items } });
      const body = request.postDataJSON();
      if (body.action === "status") {
        assert.equal(body.submissionId, id(1));
        assert.equal(body.idempotencyKey, submittedKey, "private polling must retain the original request proof");
        return route.fulfill(pollFails ? { status: 503, json: { error: "temporary outage" } }
          : { json: { status: state, serviceMode: "TAKEAWAY",
            rejectionReason: state === "REJECTED" ? "หมดวันนี้" : null,
            payment: paymentState === "READY" ? { state: "READY", amountDue: 89,
              methods: ["CASH"], lines: [{ name: "อาหาร fixture", quantity: 1, amount: 89 }] }
              : paymentState === "PAID" ? { state: "PAID", pickupNumber: "A007", pickupStatus: "READY" }
              : { state: paymentState } } });
      }
      if (body.action === "detail") {
        const drink = body.sku === "FAKE-DRINK";
        if (drink) assert.ok(["M", "L"].includes(body.size));
        else assert.equal(body.size, body.sku === "FAKE-FOOD" ? "L" : null);
        return route.fulfill({ json: {
          sku: body.sku, productName: drink ? "ชาเย็น" : body.sku === "FAKE-FOOD"
            ? (useLongProductName ? longProductName : "ข้าวผัด") : "น้ำเปล่า",
          size: body.size, packCode: "BASE", unitName: drink ? "แก้ว" : "จาน", packPrice: drink ? (body.size === "L" ? 55 : 45) : foodPrice,
          modifiers: drink ? [
            { code: "SWEET", name: "หวานปกติ", priceDelta: 0, groupCode: "SUGAR",
              groupName: "ความหวาน", selectionType: "SINGLE", minSelect: 1, maxSelect: 1, defaultSelected: false },
          ] : [],
        } });
      }
      if (body.action === "submit") {
        if (paused) return route.fulfill({ status: 409, json: { code: "KIOSK_PAUSED", error: "กำลังเปลี่ยนกะ" } });
        if (rejectSubmitOnce) {
          rejectSubmitOnce = false;
          return route.fulfill({ status: 409, json: { code: "QUOTE_CHANGED", error: "เมนูไม่พร้อมขาย" } });
        }
        posted += 1;
        assert.equal(body.serviceMode, "TAKEAWAY");
        assert.equal(body.items.length, 1);
        assert.equal(body.items[0].packQty, 1);
        if (submittedKey) assert.equal(body.idempotencyKey, submittedKey);
        else submittedKey = body.idempotencyKey;
        if (firstSubmitBody) assert.deepEqual(body, firstSubmitBody, "retry must use the identical payload");
        else firstSubmitBody = body;
        if (loseSubmitResponse) { loseSubmitResponse = false; return route.abort("failed"); }
        if (serverFailsOnce) { serverFailsOnce = false; return route.fulfill({ status: 500,
          json: { status: "SERVER_ERROR", error: "Server failed after receiving the request" } }); }
        if (delaySubmitResponse) await new Promise((resolve) => setTimeout(resolve, 350));
        return route.fulfill({ status: posted === 1 ? 201 : 200,
          json: { submissionId: id(1), status: "PENDING", replayed: posted > 1 } });
      }
      return route.fulfill({ status: 400, json: { error: "Unexpected fixture request" } });
    });
    const page = await context.newPage();
    await page.clock.install();
    page.on("pageerror", (error) => errors.push(error.message));
    try {
      const response = await page.goto(`${base}/kiosk/${token}`, { waitUntil: "domcontentloaded", timeout: 120000 });
      assert.equal(await page.locator('meta[name="referrer"]').getAttribute('content'), 'no-referrer');
      assert.equal(response.status(), 200);
      await page.getByRole("heading", { name: /มื้ออร่อย/ }).waitFor();
      const readyBadge = page.getByRole("status", { name: "พร้อมสั่ง" });
      await readyBadge.waitFor();
      const helpButton = page.getByRole("button", { name: "วิธีสั่ง / ช่วยเหลือ" });
      const thaiButton = page.getByRole("button", { name: "ภาษาไทย" });
      const englishButton = page.getByRole("button", { name: "English", exact: true });
      const brandBox = await page.getByText("Fixture restaurant · Fixture branch").locator("..").locator("..").boundingBox();
      const readyBox = await readyBadge.boundingBox();
      const helpBox = await helpButton.boundingBox();
      const languageBox = await englishButton.boundingBox();
      assert.ok(brandBox && readyBox && helpBox && languageBox);
      assert.ok(helpBox.width >= 44 && helpBox.height >= 44 && languageBox.width >= 44 && languageBox.height >= 44,
        "header actions must have touch-sized targets");
      if (width >= 900) {
        assert.ok(brandBox.x + brandBox.width < readyBox.x && readyBox.x + readyBox.width < helpBox.x
          && helpBox.x + helpBox.width < languageBox.x, "desktop header must read store, status, help, language");
      } else {
        assert.ok(Math.abs(brandBox.y - readyBox.y) < 15 && helpBox.y > brandBox.y + brandBox.height
          && Math.abs(helpBox.y - languageBox.y) < 15, "narrow header must use two non-overlapping rows");
      }
      const introPanelBox = await page.getByRole("heading", { name: /มื้ออร่อย/ }).locator("..").locator("..").boundingBox();
      assert.ok(introPanelBox && introPanelBox.height <= (width > 760 ? 112 : 94),
        "the intro banner must leave the dining choice and first menu row higher on screen");
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true,
        "kiosk home must not scroll horizontally");
      assert.equal(await thaiButton.getAttribute("aria-pressed"), "true");
      await helpButton.click();
      await page.getByRole("dialog", { name: "วิธีสั่งอาหาร" }).getByText("รอพนักงานยืนยันราคาและโต๊ะ").waitFor();
      await page.getByText("ยอดบนจอเป็นประมาณการ", { exact: false }).waitFor();
      await page.getByText("ปุ่มนี้ไม่ส่งคำเรียกผ่านระบบ", { exact: false }).waitFor();
      await page.keyboard.press("Escape");
      await page.getByRole("dialog", { name: "วิธีสั่งอาหาร" }).waitFor({ state: "hidden" });
      assert.equal(await helpButton.evaluate((element) => document.activeElement === element), true);
      await helpButton.click();
      await page.getByRole("button", { name: "ปิดวิธีสั่ง" }).click();
      await helpButton.evaluate((element) => element.blur());
      if (width <= 390) {
        useLongStoreName = true;
        await page.clock.fastForward(10_000);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false,
          "long store name must not overflow the viewport");
        useLongStoreName = false;
        await page.clock.fastForward(10_000);
      }
      await page.locator('img[src="/sample/restaurant/friedrice-pork.jpg"]').first().evaluate((image) => image.decode());
      const firstMenuCard = page.getByRole("button", { name: /ข้าวผัด/ });
      assert.equal(await firstMenuCard.isDisabled(), true, "dining choice must precede adding an item");
      const introBox = await page.getByRole("heading", { name: /มื้ออร่อย/ }).boundingBox();
      const firstCardBox = await firstMenuCard.boundingBox();
      const categoryBox = await page.getByRole("button", { name: "ทั้งหมด" }).boundingBox();
      const diningBox = await page.getByRole("button", { name: /กินในร้าน/ }).boundingBox();
      const searchTarget = await page.getByRole("searchbox", { name: "ค้นหาเมนู" }).boundingBox();
      const initialDockBox = await page.getByRole("button", { name: /ตรวจรายการ/ }).boundingBox();
      assert.ok(introBox && diningBox && categoryBox && searchTarget && firstCardBox && initialDockBox);
      assert.ok(diningBox.height >= 44 && categoryBox.height >= 44 && searchTarget.height >= 44
        && initialDockBox.height >= 44, "primary kiosk controls must have 44px touch targets");
      assert.ok(introBox.y < diningBox.y && diningBox.y < categoryBox.y && categoryBox.y < firstCardBox.y,
        "introduction, dining choice, categories and catalog must appear in order");
      assert.ok(firstCardBox.y + 90 < initialDockBox.y,
        "at least 90px of the first catalog row must show above the cart dock without scrolling");
      assert.equal(await page.getByRole("button", { name: /ตรวจรายการ/ }).isDisabled(), true);
      await page.screenshot({ path: `${output}/home-${width}.png`, fullPage: false });
      const searchBox = page.getByRole("searchbox", { name: "ค้นหาเมนู" });
      const clearSearch = page.getByRole("button", { name: "ล้างคำค้น" });
      assert.equal(await clearSearch.count(), 0, "clear action is hidden when the search is empty");
      if (width > 760) {
        await searchBox.click();
        const keyboard = page.getByRole("region", { name: "แป้นพิมพ์ค้นหา" });
        await keyboard.waitFor();
        await keyboard.getByRole("button", { name: "ข", exact: true }).click();
        assert.equal(await searchBox.inputValue(), "ข");
        assert.equal(await page.getByRole("button", { name: /ชาเย็น/ }).count(), 0);
        await keyboard.getByRole("button", { name: "้", exact: true }).click();
        await keyboard.getByRole("button", { name: "า", exact: true }).click();
        await keyboard.getByRole("button", { name: "ว", exact: true }).click();
        assert.equal(await searchBox.inputValue(), "ข้าว");
        await page.screenshot({ path: `${output}/keyboard-th-${width}.png`, fullPage: false });
        await keyboard.getByRole("button", { name: "⌫ ลบ" }).click();
        assert.equal(await searchBox.inputValue(), "ข้า");
        await keyboard.getByRole("button", { name: "ล้าง" }).click();
        await keyboard.getByRole("button", { name: "EN", exact: true }).click();
        await keyboard.getByRole("button", { name: "t", exact: true }).click();
        assert.equal(await searchBox.inputValue(), "t");
        await keyboard.getByRole("button", { name: "ล้าง" }).click();
        await page.screenshot({ path: `${output}/keyboard-en-${width}.png`, fullPage: false });
        await keyboard.getByRole("button", { name: "ปิดแป้นพิมพ์" }).click();
        await keyboard.waitFor({ state: "hidden" });
      }
      await searchBox.fill("ชา");
      assert.equal(await page.getByRole("button", { name: /ข้าวผัด/ }).count(), 0);
      const clearBox = await clearSearch.boundingBox();
      const inputBox = await searchBox.boundingBox();
      assert.ok(clearBox && inputBox && clearBox.width >= 44 && clearBox.height >= 44
        && clearBox.x >= inputBox.x && clearBox.x + clearBox.width <= inputBox.x + inputBox.width + 1,
      "clear action must be touch-sized and inside the search input");
      if (width === 1440 || width === 390) await page.screenshot({ path: `${output}/search-clear-${width}.png`, fullPage: false });
      await clearSearch.click();
      assert.equal(await searchBox.inputValue(), "");
      await clearSearch.waitFor({ state: "hidden" });
      await waitForPageCondition(page, () => document.activeElement?.getAttribute("aria-label") === "ค้นหาเมนู");
      await searchBox.pressSequentially("ชา");
      assert.equal(await searchBox.inputValue(), "ชา", "search can be typed again after clearing");
      await clearSearch.focus();
      await page.keyboard.press("Enter");
      assert.equal(await searchBox.inputValue(), "", "keyboard users can clear the search");
      if (width > 760) await page.getByRole("region", { name: "แป้นพิมพ์ค้นหา" }).getByRole("button", { name: "ปิดแป้นพิมพ์" }).click();
      await page.getByRole("button", { name: /รับกลับ/ }).click();
      await page.getByRole("heading", { name: "เลือกเมนูที่ชอบ" }).first().waitFor();
      assert.equal(await firstMenuCard.isEnabled(), true);
      await page.getByRole("button", { name: "เครื่องดื่ม", exact: true }).click();
      assert.equal(await page.getByRole("button", { name: /ข้าวผัด/ }).count(), 0);
      await searchBox.fill("ข้าว");
      assert.equal(await page.getByRole("button", { name: /ชาเย็น/ }).count(), 0);
      await clearSearch.click();
      assert.equal(await page.getByRole("button", { name: /ชาเย็น/ }).count(), 1,
        "clearing restores items only within the selected category");
      assert.equal(await page.getByRole("button", { name: /ข้าวผัด/ }).count(), 0);
      assert.equal(await page.getByRole("button", { name: "เครื่องดื่ม", exact: true }).getAttribute("aria-pressed"), "true");
      if (width > 760) await page.getByRole("region", { name: "แป้นพิมพ์ค้นหา" }).getByRole("button", { name: "ปิดแป้นพิมพ์" }).click();
      await page.getByRole("button", { name: /ชาเย็น/ }).click();
      const dialog = page.getByRole("dialog");
      assert.equal(await dialog.getByRole("button", { name: "เพิ่มลงตะกร้า" }).isDisabled(), true);
      assert.equal(await dialog.getByRole("button", { name: "ปิดรายละเอียดเมนู" }).evaluate(
        (el) => document.activeElement === el), true);
      await dialog.getByRole("button", { name: "หวานปกติ" }).count().catch(() => 0);
      await dialog.getByLabel("หวานปกติ").check();
      assert.equal(await dialog.getByRole("button", { name: "เพิ่มลงตะกร้า" }).isEnabled(), true);
      await page.screenshot({ path: `${output}/modal-${width}.png`, fullPage: false });
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      await page.getByRole("button", { name: "ทั้งหมด" }).click();
      const sold = page.getByRole("button", { name: /แกงวันนี้/ });
      assert.equal(await sold.isDisabled(), true);
      await page.getByText("หมดวันนี้").waitFor();
      const food = page.getByRole("button", { name: /ข้าวผัด/ });
      await page.getByRole("button", { name: /น้ำเปล่า/ }).getByText("🍽️").waitFor(); // broken image fallback
      await food.click();
      assert.equal(await dialog.getByRole("button", { name: /S · หมด/ }).isDisabled(), true);
      await dialog.getByRole("button", { name: "เพิ่มลงตะกร้า" }).click();
      await page.getByText("ตะกร้า 1 รายการ").waitFor();
      await searchBox.fill("ชา");
      await clearSearch.click();
      assert.equal(await page.getByText("ตะกร้า 1 รายการ").count(), 1,
        "clearing the search preserves the cart");
      assert.equal(await page.getByRole("button", { name: "รับกลับ" }).getAttribute("aria-pressed"), "true");
      if (width > 760) await page.getByRole("region", { name: "แป้นพิมพ์ค้นหา" }).getByRole("button", { name: "ปิดแป้นพิมพ์" }).click();
      await page.screenshot({ path: `${output}/menu-${width}.png`, fullPage: false });
      if (width === 1440 || width === 2940) {
        menuFails = true;
        await page.clock.fastForward(10_000);
        await page.getByText("อัปเดตเมนูไม่ได้").waitFor();
        assert.equal(await page.getByRole("status", { name: "เชื่อมต่อไม่ได้" }).count(), 1,
          "a failed menu refresh must show an unknown status instead of silently losing READY");
        assert.equal(await page.getByRole("button", { name: /ข้าวผัด/ }).count(), 0,
          "stale menu cards must not appear beside the connection error");
        assert.equal(await page.getByRole("button", { name: /ตรวจรายการ/ }).count(), 0,
          "the cart must be preserved without exposing the stale checkout UI");
        const outageBox = await page.getByRole("region", { name: "สถานะการเชื่อมต่อเมนู" }).boundingBox();
        assert.ok(outageBox && outageBox.width <= 650 && outageBox.height < 300,
          "the connection message must remain a compact status panel on wide screens");
        await page.screenshot({ path: `${output}/menu-network-with-cart-${width}.png`, fullPage: false });
        menuFails = false;
        await page.getByRole("button", { name: "ลองอีกครั้ง" }).click();
        await page.getByText("ตะกร้า 1 รายการ").waitFor();
      }
      await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
      const lastCard = page.getByRole("button", { name: /น้ำเปล่า/ });
      const lastBox = await lastCard.boundingBox();
      const dockBox = await page.getByRole("button", { name: /ตรวจรายการ/ }).boundingBox();
      assert.ok(lastBox && dockBox && lastBox.y + lastBox.height <= dockBox.y + 2, "sticky cart covers last card");
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
      await page.getByRole("button", { name: /ตรวจรายการ/ }).click();
      await page.getByText("ยอดนี้เป็นประมาณการจากราคาเมนูที่รวม VAT แล้วเมื่อร้านจด VAT", { exact: false }).waitFor();
      assert.equal(await page.getByText(/ก่อน VAT/).count(), 0);
      const reviewHeading = await page.getByRole("heading", { name: "ตรวจรายการของคุณ" }).boundingBox();
      const reviewItem = await page.getByText("ข้าวผัด", { exact: true }).boundingBox();
      const summary = page.getByRole("complementary", { name: "สรุปคำขอ" });
      const summaryBox = await summary.boundingBox();
      const sendBox = await page.getByRole("button", { name: "ส่งให้พนักงานตรวจ" }).boundingBox();
      assert.ok(reviewHeading && reviewItem && summaryBox && sendBox);
      const cartRow = page.getByRole("button", { name: "ลบ ข้าวผัด" }).locator("..").locator("..");
      const linePriceBox = await cartRow.locator("strong").boundingBox();
      const removeBox = await page.getByRole("button", { name: "ลบ ข้าวผัด" }).boundingBox();
      assert.ok(linePriceBox && removeBox && (linePriceBox.y + linePriceBox.height <= removeBox.y
        || linePriceBox.x + linePriceBox.width <= removeBox.x),
      "line price overlaps the remove button");
      if (width > 900 && width > height) {
        assert.ok(summaryBox.x > reviewItem.x && sendBox.y + sendBox.height <= height,
          "review summary and submit must sit beside items and above the fold on wide screens");
      } else assert.ok(summaryBox.y > reviewItem.y, "review summary must follow items on narrow screens");
      assert.equal(await summary.getByText("จำนวนเมนู").locator("..").locator("b").innerText(), "1");
      assert.equal(await summary.getByText("จำนวนชิ้น").locator("..").locator("b").innerText(), "1");
      assert.equal(await summary.getByText("฿70.00").count(), 1);
      const decrease = page.getByRole("button", { name: "ลดจำนวน ข้าวผัด" });
      const increase = page.getByRole("button", { name: "เพิ่มจำนวน ข้าวผัด" });
      assert.equal(await decrease.isDisabled(), true);
      await increase.click(); await increase.click();
      assert.equal(await summary.getByText("จำนวนชิ้น").locator("..").locator("b").innerText(), "3");
      assert.equal(await summary.getByText("฿210.00").count(), 1);
      await decrease.click(); await decrease.click();
      assert.equal(await decrease.isDisabled(), true);
      if (width === 1440) {
        await increase.evaluate((button) => { for (let n = 0; n < 150; n += 1) button.click(); });
        assert.equal(await summary.getByText("จำนวนชิ้น").locator("..").locator("b").innerText(), "99");
        assert.equal(await increase.isDisabled(), true);
      }
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
      await page.screenshot({ path: `${output}/cart-${width}.png`, fullPage: false });
      await page.getByRole("button", { name: "ลบ ข้าวผัด" }).click();
      await page.getByText("ยังไม่มีเมนูในตะกร้า").waitFor();
      assert.equal(await summary.getByText("จำนวนเมนู").locator("..").locator("b").innerText(), "0");
      assert.equal(await summary.getByText("จำนวนชิ้น").locator("..").locator("b").innerText(), "0");
      assert.equal(await summary.getByText("฿0.00").count(), 1);
      assert.equal(await page.getByRole("button", { name: "ส่งให้พนักงานตรวจ" }).isDisabled(), true);
      await page.getByRole("button", { name: /เพิ่มเมนู/ }).click();
      assert.equal(await page.getByRole("button", { name: /ข้าวผัด/ }).isEnabled(), true,
        "adding items must preserve the dining choice");
      await page.getByRole("button", { name: /ข้าวผัด/ }).click();
      await dialog.getByRole("button", { name: "เพิ่มลงตะกร้า" }).click();
      await page.getByRole("button", { name: /ตรวจรายการ/ }).click();
      assert.equal(await summary.getByText("จำนวนเมนู").locator("..").locator("b").innerText(), "1");
      assert.equal(await summary.getByText("฿70.00").count(), 1);
      if (width === 1440) {
        await page.getByRole("button", { name: /เพิ่มเมนู/ }).click();
        await page.getByRole("button", { name: /ข้าวผัด/ }).click();
        await dialog.getByRole("textbox", { name: "หมายเหตุถึงครัว" }).fill("Second line");
        await dialog.getByRole("button", { name: "เพิ่มลงตะกร้า" }).click();
        await page.getByRole("button", { name: /ตรวจรายการ/ }).click();
        foodPrice = 75;
        await page.getByRole("button", { name: "แก้ตัวเลือก ข้าวผัด" }).first().click();
        await dialog.getByRole("textbox", { name: "หมายเหตุถึงครัว" }).fill("First line");
        await dialog.getByText(/ราคาใหม่.*เดิม/).waitFor();
        await dialog.getByRole("button", { name: "ยืนยันราคาใหม่และบันทึก" }).click();
        assert.equal(await page.getByText("หมายเหตุ: First line").count(), 1);
        assert.equal(await page.getByText("หมายเหตุ: Second line").count(), 1);
        assert.equal(await summary.getByText("฿145.00").count(), 1);
        await page.getByRole("button", { name: "ลบ ข้าวผัด" }).last().click();
        foodPrice = 70;
        await page.getByRole("button", { name: "แก้ตัวเลือก ข้าวผัด" }).click();
        await dialog.getByRole("button", { name: "ยืนยันราคาใหม่และบันทึก" }).click();
        assert.equal(await summary.getByText("฿70.00").count(), 1);
        for (let n = 0; n < 7; n += 1) {
          await page.getByRole("button", { name: /เพิ่มเมนู/ }).click();
          await page.getByRole("button", { name: /ข้าวผัด/ }).click();
          await dialog.getByRole("button", { name: "เพิ่มลงตะกร้า" }).click();
          await page.getByRole("button", { name: /ตรวจรายการ/ }).click();
        }
        assert.equal(await summary.getByText("จำนวนเมนู").locator("..").locator("b").innerText(), "8");
        assert.equal(await summary.getByText("฿560.00").count(), 1);
        await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
        const stickyBox = await summary.boundingBox();
        assert.ok(stickyBox && stickyBox.y >= 0 && stickyBox.y < height / 2,
          "long-list summary must remain visible while scrolling");
        for (let n = 0; n < 7; n += 1) await page.getByRole("button", { name: "ลบ ข้าวผัด" }).first().click();
        assert.equal(await summary.getByText("จำนวนเมนู").locator("..").locator("b").innerText(), "1");
        assert.equal(await summary.getByText("฿70.00").count(), 1);
      }
      paused = true;
      await page.clock.fastForward(10_000);
      await page.getByRole("status", { name: "กำลังเปลี่ยนกะ · พักรับคำขอ" }).waitFor();
      assert.equal(await page.getByRole("button", { name: "ส่งให้พนักงานตรวจ" }).isDisabled(), true);
      assert.equal(await page.getByText("ข้าวผัด").count() > 0, true);
      paused = false;
      await page.clock.fastForward(10_000);
      await readyBadge.waitFor();
      if (width === 1440) loseSubmitResponse = true;
      if (width === 1920) serverFailsOnce = true;
      await page.getByRole("button", { name: "ส่งให้พนักงานตรวจ" }).click();
      if (width === 1440 || width === 1920) {
        await page.getByRole("button", { name: "ส่งคำขอเดิมอีกครั้ง" }).waitFor();
        assert.equal(await page.getByRole("button", { name: /เพิ่มเมนู/ }).isDisabled(), true);
        assert.equal(await page.getByRole("button", { name: "แก้ตัวเลือก ข้าวผัด" }).isDisabled(), true);
        assert.equal(await page.getByRole("button", { name: "เพิ่มจำนวน ข้าวผัด" }).isDisabled(), true);
        assert.equal(await page.getByRole("button", { name: "ลบ ข้าวผัด" }).isDisabled(), true);
        await page.getByRole("button", { name: "ส่งคำขอเดิมอีกครั้ง" }).click();
        assert.equal(posted, 2);
      }
      await page.getByText(id(1)).waitFor();
      await page.screenshot({ path: `${output}/pending-${width}.png`, fullPage: false });
      pollFails = true;
      await page.clock.fastForward(5_000);
      await page.getByText("ติดตามสถานะไม่ได้").waitFor();
      await page.screenshot({ path: `${output}/network-${width}.png`, fullPage: false });
      pollFails = false; state = "ACCEPTED";
      await page.clock.fastForward(5_000);
      await page.getByRole("heading", { name: "ร้านรับรายการแล้ว" }).waitFor();
      await page.screenshot({ path: `${output}/accepted-${width}.png`, fullPage: false });
      if (width === 1440 || width === 390) {
        paymentState = "READY";
        await page.clock.fastForward(5_000);
        await page.getByRole("region", { name: "ชำระหลัง POS ยืนยันยอด" }).locator("strong").filter({ hasText: /89/ }).waitFor();
        assert.equal(await page.getByText("สแกน QR · ยังไม่เปิดให้ชำระบนจอนี้").count(), 1);
        await page.getByRole("button", { name: /เงินสดที่เคาน์เตอร์/ }).click();
        await page.getByText("แจ้งรหัสคำขอนี้ให้พนักงาน ชำระเงินสดที่เคาน์เตอร์", { exact: false }).waitFor();
        await page.screenshot({ path: `${output}/payment-ready-${width}.png`, fullPage: false });
        await englishButton.click();
        await page.getByRole("region", { name: "Payment after POS confirms the total" }).locator("strong").filter({ hasText: /89/ }).waitFor();
        await thaiButton.click();
        paymentState = "COUNTER_ONLY";
        await page.clock.fastForward(5_000);
        await page.getByRole("region", { name: "ชำระหลัง POS ยืนยันยอด" }).waitFor({ state: "hidden" });
        paymentState = "PAID";
        await page.clock.fastForward(5_000);
        await page.getByText("ชำระสำเร็จตามบิล POS").waitFor();
        await page.getByText("A007").waitFor();
        await page.getByText("พร้อมรับอาหารที่เคาน์เตอร์").waitFor();
        assert.equal(await page.getByText("รอ POS ยืนยันยอดหรือชำระที่เคาน์เตอร์", { exact: false }).count(), 0);
        await page.screenshot({ path: `${output}/payment-paid-${width}.png`, fullPage: false });
        await englishButton.click();
        await page.getByRole("heading", { name: "Payment confirmed" }).waitFor();
        await page.getByText("Ready to collect at the counter").waitFor();
        await thaiButton.click();
      }
      await page.reload({ waitUntil: "networkidle" });
      await page.getByRole("heading", { name: /มื้ออร่อย/ }).waitFor();
      assert.equal(await page.getByText(id(1)).count(), 0);
      await englishButton.click();
      assert.equal(await englishButton.getAttribute("aria-pressed"), "true");
      await page.getByRole("heading", { name: /Your meal/ }).waitFor();
      await page.screenshot({ path: `${output}/home-en-${width}.png`, fullPage: false });
      await page.getByRole("button", { name: /Takeaway/ }).click();
      const englishSearch = page.getByRole("searchbox", { name: "Search menu" });
      await englishSearch.fill("ชา");
      await page.getByRole("button", { name: "Clear search" }).click();
      assert.equal(await englishSearch.inputValue(), "");
      if (width > 760) await page.getByRole("region", { name: "Search keyboard" }).getByRole("button", { name: "Close keyboard" }).click();
      await page.screenshot({ path: `${output}/menu-en-${width}.png`, fullPage: false });
      await page.getByRole("button", { name: /ข้าวผัด/ }).click();
      await dialog.getByRole("button", { name: "Add to cart" }).click();
      await page.getByRole("button", { name: /Review order/ }).click();
      const englishSummary = page.getByRole("complementary", { name: "Order summary" });
      await englishSummary.getByText("Estimated total").waitFor();
      await thaiButton.click();
      assert.equal(await page.getByRole("complementary", { name: "สรุปคำขอ" })
        .getByText("จำนวนเมนู").locator("..").locator("b").innerText(), "1",
        "changing language must preserve the cart");
      await englishButton.click();
      await englishSummary.getByText("Estimated total").waitFor();
      await page.getByText("This estimate uses menu prices that include VAT when applicable.", { exact: false }).waitFor();
      assert.equal(await page.getByText(/before VAT/).count(), 0);
      if (width === 1440) {
        await page.getByRole("button", { name: /Add items/ }).click();
        await page.getByRole("button", { name: /ชาเย็น/ }).click();
        await dialog.getByLabel("หวานปกติ").check();
        await dialog.getByRole("button", { name: "Add to cart" }).click();
        await page.getByRole("button", { name: /Review order/ }).click();
        await page.getByRole("button", { name: "Edit options for ชาเย็น" }).click();
        await dialog.getByRole("button", { name: "L", exact: true }).click();
        await dialog.getByText(/New price.*was/).waitFor();
        await dialog.getByRole("button", { name: "Confirm new price and save" }).click();
        assert.equal(await englishSummary.getByText("Menu lines").locator("..").locator("b").innerText(), "2");
        assert.equal(await englishSummary.getByText("Total units").locator("..").locator("b").innerText(), "2");
        assert.equal(await englishSummary.getByText(/125\.00/).count(), 1);
        await page.getByRole("button", { name: "Remove ชาเย็น" }).click();
      }
      await page.screenshot({ path: `${output}/cart-en-${width}.png`, fullPage: false });
      if (width === 1440) {
        rejectSubmitOnce = true;
        await page.getByRole("button", { name: "Submit for staff review" }).click();
        await page.getByText("Please review the items and try again.").waitFor();
        assert.equal(await page.getByRole("button", { name: "Increase ข้าวผัด" }).isEnabled(), true,
          "a definite server rejection must allow correcting the cart");
      }
      await page.getByRole("button", { name: /Add items/ }).click();
      await page.getByRole("button", { name: /Start over/ }).click();
      await thaiButton.click();
      if (width === 1440) for (const nextState of ["REJECTED", "EXPIRED"]) {
        posted = 0; submittedKey = ""; firstSubmitBody = null; state = nextState; paymentState = "COUNTER_ONLY";
        await page.getByRole("button", { name: /รับกลับ/ }).click();
        await page.getByRole("button", { name: /ข้าวผัด/ }).click();
        await dialog.getByRole("button", { name: "เพิ่มลงตะกร้า" }).click();
        await page.getByRole("button", { name: /ตรวจรายการ/ }).click();
        await page.getByRole("button", { name: "ส่งให้พนักงานตรวจ" }).click();
        await page.getByText(id(1)).waitFor();
        await page.clock.fastForward(5_000);
        await page.getByRole("heading", { name: nextState === "REJECTED" ? "ร้านไม่สามารถรับรายการ" : "คำขอหมดอายุ" }).waitFor();
        await page.screenshot({ path: `${output}/${nextState.toLowerCase()}-${width}.png`, fullPage: false });
        await page.getByRole("button", { name: /เสร็จสิ้น/ }).click();
      }
      if (width === 1440) {
        posted = 0; submittedKey = ""; firstSubmitBody = null; state = "PENDING"; delaySubmitResponse = true;
        await page.getByRole("button", { name: /รับกลับ/ }).click();
        await page.getByRole("button", { name: /ข้าวผัด/ }).click();
        await dialog.getByRole("button", { name: "เพิ่มลงตะกร้า" }).click();
        await page.getByRole("button", { name: /ตรวจรายการ/ }).click();
        await page.getByRole("button", { name: "ส่งให้พนักงานตรวจ" }).click();
        await page.clock.fastForward(120_000);
        await page.getByRole("heading", { name: "หมดเวลาใช้งานหน้าจอ" }).waitFor();
        await new Promise((resolve) => setTimeout(resolve, 500));
        assert.equal(await page.getByText(id(1)).count(), 0, "late response exposed the prior guest's code");
        assert.equal(await page.getByText("ข้าวผัด").count(), 0, "idle hold exposed the prior guest's cart");
        delaySubmitResponse = false;
        await page.reload({ waitUntil: "networkidle" });
      }
      paused = true;
      await page.clock.fastForward(10_000);
      await page.getByRole("status", { name: "กำลังเปลี่ยนกะ · พักรับคำขอ" }).waitFor();
      assert.equal(await page.getByRole("button", { name: /รับกลับ/ }).first().isDisabled(), true);
      await page.screenshot({ path: `${output}/paused-${width}.png`, fullPage: false });
      await englishButton.click();
      await page.getByRole("status", { name: "Shift change · orders paused" }).waitFor();
      await page.screenshot({ path: `${output}/paused-en-${width}.png`, fullPage: false });
      await thaiButton.click();
      paused = false;
      await page.clock.fastForward(10_000);
      await readyBadge.waitFor();
      await page.getByRole("button", { name: /รับกลับ/ }).click();
      await page.getByRole("button", { name: /ข้าวผัด/ }).click();
      await dialog.getByRole("button", { name: "เพิ่มลงตะกร้า" }).click();
      await page.clock.fastForward(120_000);
      await page.getByRole("heading", { name: /มื้ออร่อย/ }).waitFor();
      assert.equal(await page.getByText("ตะกร้า 1 รายการ").count(), 0);
      await page.getByRole("button", { name: /รับกลับ/ }).click();
      await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
      await page.getByRole("heading", { name: /มื้ออร่อย/ }).waitFor();
      await page.getByRole("button", { name: /รับกลับ/ }).click();
      await page.evaluate(() => history.pushState({}, "", `${location.pathname}?return=1`));
      await page.goBack();
      await page.getByRole("heading", { name: /มื้ออร่อย/ }).waitFor();
      if (width === 390) {
        useLongProductName = true;
        await page.getByRole("button", { name: /รับกลับ/ }).click();
        await page.getByRole("button", { name: /ข้าวผัด/ }).click();
        await dialog.getByRole("button", { name: "เพิ่มลงตะกร้า" }).click();
        await page.getByRole("button", { name: /ตรวจรายการ/ }).click();
        const longRow = page.getByText(longProductName).locator("..").locator("..");
        const longName = await page.getByText(longProductName).boundingBox();
        const longPrice = await longRow.locator("strong").boundingBox();
        const longRemove = await longRow.getByRole("button", { name: `ลบ ${longProductName}` }).boundingBox();
        assert.ok(longName && longPrice && longRemove
          && longName.y + longName.height <= longPrice.y
          && longPrice.y + longPrice.height <= longRemove.y,
        "long item name, price and remove button must occupy separate rows");
        await page.screenshot({ path: `${output}/cart-long-${width}.png`, fullPage: false });
        await page.getByRole("button", { name: /เพิ่มเมนู/ }).click();
        await page.getByRole("button", { name: /เริ่มใหม่/ }).click();
      }
      closed = true;
      await page.clock.fastForward(60_000);
      await page.getByRole("heading", { name: "URL สั่งอาหารใช้ไม่ได้" }).waitFor();
      assert.equal(await page.getByRole("status", { name: "พร้อมสั่ง" }).count(), 0);
      await page.screenshot({ path: `${output}/unavailable-${width}.png`, fullPage: false });
      await englishButton.click();
      await page.getByRole("heading", { name: "This ordering URL is unavailable" }).waitFor();
      await page.screenshot({ path: `${output}/unavailable-en-${width}.png`, fullPage: false });
      await thaiButton.click();
      if (width === 1440 || width === 390) {
        closed = false; menuFails = true;
        await page.reload({ waitUntil: "networkidle" });
        await page.getByText("เชื่อมต่อเมนูไม่ได้").waitFor();
        assert.equal(await page.getByRole("heading", { name: "มื้ออร่อยเริ่มที่นี่" }).count(), 0,
          "initial menu failure must not leave the ordering layout beneath the error");
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true,
          "the connection panel must not overflow the viewport");
        await page.screenshot({ path: `${output}/menu-network-${width}.png`, fullPage: false });
        await englishButton.click();
        await page.getByRole("heading", { name: "Cannot load the menu" }).waitFor();
        await thaiButton.click();
        menuFails = false;
        await page.getByRole("button", { name: "ลองอีกครั้ง" }).click();
        await page.getByRole("button", { name: /รับกลับ/ }).click();
        await page.getByRole("heading", { name: "เลือกเมนูที่ชอบ" }).first().waitFor();
      }
      assert.deepEqual(errors, []);
      console.log(`PASS kiosk ${width}x${height}: category, price/size, required option, image fallback, cart, lost response, status, privacy, touch layout`);
    } finally { await context.close(); }
  }
} finally { await browser.close(); }
