import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
// /admin/board-game: opening, moving or merging onto a booked table asks first, then sends a new, confirmed request.
const { chromium } = await import(process.env.BMS_PLAYWRIGHT_MODULE || "playwright");
const base = process.env.BMS_SMOKE_URL || "http://localhost:3002";
const output = ".test-output/booked-table-browser";
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ channel: "chrome", headless: true });
const TEXT = {
  th: { tab: "โต๊ะและเวลา", open: "เริ่มจับเวลา", title: "โต๊ะนี้มีการจอง", use: "ใช้โต๊ะนี้", cancel: "ยกเลิก", relocate: "ย้าย / รวมโต๊ะ", body: /มีการจองเวลา .*18:00/ },
  en: { tab: "Tables & time", open: "Start session", title: "This table is booked", use: "Use this table", cancel: "Cancel", relocate: "Move / combine table", body: /booked for .*18:00/ },
};
const session = (id) => ({ id, status: "OPEN", billingMode: "OPEN_ENDED", seatingId: `seat-${id}`, sessionIds: [id], sessionCount: 1, guestCount: 1,
  startedAt: new Date().toISOString(), expectedEndAt: null, alertStatus: "NORMAL", amountDue: 0 });
const table = (id, openSession = null) => ({ id, areaId: "FAKE-area", code: id, name: id, seats: 4, sortOrder: 1, blocked: false, openSession });
const here = session("FAKE-session"), there = session("FAKE-other");
const tables = [table("FAKE-A", here), table("FAKE-B"), table("FAKE-C", there)];
const detail = { ...here, tableId: "FAKE-A", locationId: "FAKE-location", endedAt: null, billingGroups: [], participants: [], games: [], identityHolds: [] };

try {
  for (const [lang, width, height] of [["th", 1280, 900], ["en", 1280, 900], ["th", 390, 844], ["en", 390, 844]]) {
    const text = TEXT[lang], sent = [], errors = [];
    let failWith = null;
    const context = await browser.newContext({ viewport: { width, height }, timezoneId: "Asia/Bangkok" });
    await context.addCookies([{ name: "ADMIN_COOKIE", value: "FAKE-browser-fixture", url: base }, { name: "lang", value: lang, url: base }]);
    await context.route("**/api/**", async (route) => {
      const request = route.request(), path = new URL(request.url()).pathname;
      if (request.method() === "POST" && path.includes("/board-game/sessions")) {
        const body = request.postDataJSON();
        sent.push(body);
        if (failWith) return route.fulfill({ status: 400, json: { error: failWith } });
        if (body.allowReservationConflict !== true) return route.fulfill({ status: 409, json: { status: "RESERVATION_CONFLICT",
          error: "FAKE booked", reservedFor: "2026-12-25T11:00:00.000Z" } });
        return route.fulfill({ json: { session: here, seating: {} } });
      }
      let json = {};
      if (path === "/api/auth/me") json = { isAuthenticated: true, admin: { id: "FAKE-admin", role: "Administrator", name: "FAKE admin", language: lang } };
      else if (path === "/api/graphql") json = { data: request.postDataJSON().query.includes("MyBmsPermissions")
        ? { myBmsPermissions: ["board_game.library.view", "board_game.session.manage"] } : {} };
      else if (path.includes("/board-game/sessions/")) json = { session: detail };
      else if (path.endsWith("/locations")) json = { locations: [{ id: "FAKE-location", code: "MAIN", name: "FAKE Branch", active: true }] };
      else if (path.endsWith("/rates")) json = { rates: [{ id: "FAKE-rate", code: "STD", name: "FAKE rate", customerType: "GENERAL", pricePerHour: 60,
        minimumMinutes: 60, roundingMinutes: 15, graceMinutes: 0, active: true, sortOrder: 1 }] };
      else if (path.endsWith("/floor")) json = { floor: { areas: [{ id: "FAKE-area", name: "FAKE area", sortOrder: 1 }], tables, openCounts: { "FAKE-area": 2 } } };
      else if (path.endsWith("/library")) json = { titles: [] };
      else if (path.endsWith("/identity")) json = { holds: [] };
      else if (path.endsWith("/passes")) json = { plans: [], passes: [], outstanding: null };
      else if (path.endsWith("/offers")) json = { offers: [] };
      else if (path.endsWith("/pass-renewals")) json = { renewals: [] };
      return route.fulfill({ json });
    });
    const page = await context.newPage();
    page.setDefaultTimeout(12_000);
    page.on("pageerror", (error) => errors.push(error.message));
    const shot = `${output}/${lang}-${width}`;
    const ask = page.locator(".ant-modal-confirm").filter({ hasText: text.title });
    const inside = async (locator) => {
      const box = await locator.boundingBox();
      assert.ok(box && box.x >= 0 && box.x + box.width <= width + 1, `${shot}: dialog leaves the screen`);
    };
    try {
      await page.goto(`${base}/admin/board-game`, { waitUntil: "domcontentloaded", timeout: 120_000 });
      await page.getByRole("tab", { name: text.tab, exact: true }).click({ timeout: 60_000 });
      await page.getByRole("button", { name: /FAKE-B/ }).first().click();
      const openDialog = page.getByRole("dialog").filter({ has: page.getByRole("button", { name: text.open, exact: true }) });
      const start = openDialog.getByRole("button", { name: text.open, exact: true });
      // Saying no sends nothing more and keeps the form open.
      await start.click();
      await ask.getByText(text.body).waitFor();
      await page.waitForTimeout(400);
      await inside(ask.locator(".ant-modal-content, .ant-modal-container").first());
      await page.screenshot({ path: `${shot}-ask.png` });
      await ask.getByRole("button", { name: text.cancel, exact: true }).click();
      await ask.waitFor({ state: "hidden" });
      assert.equal(sent.length, 1);
      await start.click();
      await ask.getByRole("button", { name: text.use, exact: true }).click();
      await openDialog.waitFor({ state: "hidden" });
      assert.deepEqual(sent.map((body) => body.allowReservationConflict), [undefined, undefined, true]);
      assert.equal(new Set(sent.map((body) => body.idempotencyKey)).size, 3, "a confirmed request needs its own key");

      await page.getByRole("button", { name: /FAKE-A/ }).first().click();
      const relocate = page.getByRole("button", { name: text.relocate }); // the icon adds its own name
      for (const [target, action] of [["FAKE-B", "move_seating"], ["FAKE-C", "merge_seating"]]) {
        sent.length = 0;
        const section = page.locator("section").filter({ has: relocate });
        await section.locator(".ant-select").click();
        await page.locator(".ant-select-dropdown:visible .ant-select-item-option").filter({ hasText: target }).click();
        await relocate.click();
        await ask.getByRole("button", { name: text.use, exact: true }).click();
        await ask.waitFor({ state: "hidden" });
        await page.waitForFunction(() => !document.querySelector("section .ant-btn-loading"));
        assert.deepEqual(sent.map((body) => [body.action, body.targetTableId, body.allowReservationConflict]), [[action, target, undefined], [action, target, true]]);
        assert.notEqual(sent[0].idempotencyKey, sent[1].idempotencyKey);
      }
      // Any other refusal is shown, not asked about and not swallowed.
      failWith = "FAKE table is full"; sent.length = 0;
      await page.locator("section").filter({ has: relocate }).locator(".ant-select").click();
      await page.locator(".ant-select-dropdown:visible .ant-select-item-option").filter({ hasText: "FAKE-B" }).click();
      await relocate.click();
      await page.getByText("FAKE table is full").waitFor();
      assert.equal(sent.length, 1);
      await page.screenshot({ path: `${shot}-refused.png` });
      assert.deepEqual(errors, []);
    } catch (error) {
      console.error(lang, width, (await page.locator("body").innerText()).slice(0, 3000));
      await page.screenshot({ path: `${shot}-failure.png` });
      throw error;
    }
    await context.close();
  }
  console.log("PASS booked table: open, move and merge ask first and resend with a new key; th/en at 1280 and 390; no business mutations");
} finally { await browser.close(); }
