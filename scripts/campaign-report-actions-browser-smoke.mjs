// Local-only browser smoke. GraphQL and auth are intercepted; no campaign is sent and no report is mailed.
// An unapproved campaign can be cancelled only after a confirmation; the report card says when a late save starts.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdir } from "node:fs/promises";

const require = createRequire(new URL("../apps/web/package.json", import.meta.url));
const { chromium } = require(process.env.BMS_PLAYWRIGHT_PACKAGE || "playwright");
const origin = process.env.BMS_ADMIN_SMOKE_ORIGIN || "http://localhost:3000";
assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(new URL(origin).hostname));
const output = ".test-output/campaign-report-actions";
await mkdir(output, { recursive: true });
const TEXT = {
  th: { cancel: "ยกเลิกฉบับรอตรวจ", keep: "เก็บไว้", cancelled: "ยกเลิกแล้ว", title: "ชื่อแคมเปญ", body: "ข้อความที่จะส่งจริง", save: "บันทึกฉบับรอตรวจ", used: /ดูในรายการแคมเปญก่อน/, why: /ลูกค้าในฉบับนี้จะเข้าแคมเปญอื่น/, next: /เริ่มส่งรอบถัดไป/ },
  en: { cancel: "Cancel draft", keep: "Keep it", cancelled: "Cancelled", title: "Title", body: "Exact message body", save: "Save draft", used: /check the campaign list/, why: /can join another campaign this month/, next: /goes out in the next round/ },
};
const campaign = (id, title, status) => ({ id, title, messageBody: "FAKE message", periodKey: "2026-12", status, version: 1, maxRecipients: 30,
  plannedBudgetMinor: null, scheduledStartAt: null, scheduledEndAt: null, targetSegments: [], targetMembershipTierIds: [], linkedCouponId: null,
  linkedPromotionIds: [], plannedChannels: [], audienceFilter: null, issueLinkedCoupon: false, recipientCount: 2, queuedCount: 0, sentCount: 0,
  suppressedCount: 0, uncertainCount: 0 });

const browser = await chromium.launch({ channel: "chrome", headless: true });
async function run(width, lang) {
  const text = TEXT[lang], context = await browser.newContext({ viewport: { width, height: 1000 } });
  const page = await context.newPage(), errors = [], sent = [], saves = [];
  try {
    page.setDefaultTimeout(20000);
    page.on("pageerror", error => errors.push(error.message));
    await context.routeWebSocket(/.*/, socket => socket.close());
    await context.addCookies([{ name: "ADMIN_COOKIE", value: "FAKE-campaign-fixture", url: origin }, { name: "lang", value: lang, url: origin }]);
    const rows = [campaign("FAKE-draft", "FAKE draft campaign", "DRAFT"), campaign("FAKE-live", "FAKE approved campaign", "APPROVED")];
    await context.route("**/api/**", async route => {
      const pathname = new URL(route.request().url()).pathname;
      if (pathname === "/api/auth/me") return route.fulfill({ json: {
        isAuthenticated: true, admin: { id: "FAKE-admin", role: "Administrator", name: "Fixture" } } });
      if (pathname !== "/api/graphql") return route.fulfill({ json: {} });
      const { query = "", variables = {} } = route.request().postDataJSON();
      if (query.includes("bmsCreateRetentionCampaignDraft")) {
        saves.push(variables.requestKey);
        return route.fulfill({ json: { data: { bmsCreateRetentionCampaignDraft: { status: saves.length === 1 ? "IDEMPOTENCY_CONFLICT" : "DRAFT", campaignId: null, replayed: false } } } });
      }
      if (query.includes("mutation")) {
        assert.ok(query.includes("bmsCancelRetentionCampaignDraft"), `unexpected mutation: ${query}`);
        sent.push(variables);
        rows[0].status = "CANCELLED";
        return route.fulfill({ json: { data: { bmsCancelRetentionCampaignDraft: { status: "CANCELLED" } } } });
      }
      return route.fulfill({ json: { data: {
        myBmsPermissions: ["retention.view", "retention.manage", "report.view", "report.email", "settings.view"],
        bmsRetentionCampaigns: rows, bmsRetentionCampaignAudience: { audienceFilter: null, periodKey: "2026-12", segments: [], selectedSegments: [],
          invalidTargetSegments: [], selectedMembershipTierIds: [], invalidTargetMembershipTierIds: [], treatmentCount: 0, holdoutCount: 0,
          eligibleCount: 0, suppressedCount: 0, truncated: false, decisions: [] },
        bmsMyTenant: { id: "FAKE-shop", name: "FAKE shop", slug: "fake" }, bmsAiConfig: null, bmsAiUsage: null,
        bmsModuleAccess: null, bmsChannels: [], bmsChannelHealth: [], bmsMessengerProfile: null, bmsReportDeliveries: [],
        bmsFeatureAccess: [{ feature: "REPORT_SCHEDULE", minimumPlan: "business", allowed: true, source: "PLAN" }],
        bmsReportSubscription: { frequency: "DAILY", sendHour: 8, sendWeekday: null, sendDayOfMonth: null, emailEnabled: true,
          recipientEmail: "owner@example.invalid", slackEnabled: false, hasSlackWebhook: false, lineEnabled: false, lineUserId: null,
          enabled: true, lastSentAt: null, lastStatus: null, lastPeriodKey: null },
      } } });
    });

    await page.goto(`${origin}/admin/retention-campaigns`, { waitUntil: "domcontentloaded", timeout: 120000 });
    const draft = page.getByRole("row", { name: /FAKE draft campaign/ }), live = page.getByRole("row", { name: /FAKE approved campaign/ });
    await draft.waitFor();
    assert.equal(await live.getByRole("button", { name: text.cancel }).count(), 0, "a campaign being sent has no cancel button");
    const dialog = page.getByRole("dialog");
    await draft.getByRole("button", { name: text.cancel }).click();
    await dialog.getByText(text.why).waitFor();
    await dialog.getByRole("button", { name: text.keep }).click();
    await dialog.waitFor({ state: "hidden" });
    assert.deepEqual(sent, [], "keeping the draft writes nothing");
    await draft.getByRole("button", { name: text.cancel }).click();
    await dialog.getByRole("button", { name: text.cancel }).click();
    await draft.getByText(text.cancelled, { exact: true }).waitFor();
    assert.deepEqual(sent, [{ campaignId: "FAKE-draft", confirmed: true }]);
    assert.equal(await draft.getByRole("button", { name: text.cancel }).count(), 0);
    // The answer to an earlier save was lost and the form then changed: staff are told where to look, and can save again.
    await page.getByRole("textbox", { name: text.title }).fill("FAKE return visit");
    await page.getByRole("textbox", { name: text.body }).fill("FAKE staff reviewed message for this shop.");
    await page.getByRole("button", { name: text.save }).click();
    await page.locator(".ant-message-notice").getByText(text.used).waitFor();
    await page.getByRole("button", { name: text.save }).click();
    await assert.doesNotReject(async () => { for (let i = 0; saves.length < 2; i++) { assert.ok(i < 100); await page.waitForTimeout(50); } });
    assert.notEqual(saves[0], saves[1], "a used key must not block the next save");
    const pageOverflows = () => page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
    assert.equal(await pageOverflows(), false, "a wide table scrolls by itself, not the page");
    await page.screenshot({ path: `${output}/${width}-${lang}-campaign.png`, fullPage: true });

    await page.goto(`${origin}/admin/settings?tab=reports`, { waitUntil: "domcontentloaded", timeout: 120000 });
    const hint = page.getByText(text.next);
    if (!(await hint.waitFor({ timeout: 5000 }).then(() => true, () => false)))
      await page.getByRole("tab", { name: lang === "th" ? "รายงานสรุปยอดขาย" : "Sales digest reports" }).first().click();
    await hint.scrollIntoViewIfNeeded();
    const box = await hint.boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= width + 1, "the hint is cut off");
    await page.screenshot({ path: `${output}/${width}-${lang}-report.png`, fullPage: true });
    assert.deepEqual(errors, []);
    console.log(`PASS ${width}px ${lang}`);
  } catch (error) {
    await page.screenshot({ path: `${output}/${width}-${lang}-failure.png`, fullPage: true }).catch(() => {});
    console.error((await page.locator("body").innerText().catch(() => "")).slice(-2500));
    throw error;
  } finally { await context.close(); }
}
try { await Promise.all([1280, 390].flatMap(width => ["th", "en"].map(lang => run(width, lang)))); }
finally { await browser.close(); }
