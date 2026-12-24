// Local-only browser smoke. GraphQL, upload and auth are intercepted; no customer channel is contacted.
// What staff typed must survive a refresh, a failed refresh, a lost answer and a look at another chat.
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(new URL("../apps/web/package.json", import.meta.url));
const { chromium } = require(process.env.BMS_PLAYWRIGHT_PACKAGE || "playwright");
const origin = process.env.BMS_ADMIN_SMOKE_ORIGIN || "http://localhost:3000";
assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(new URL(origin).hostname));
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const AT = "2026-12-24T03:00:00.000Z";
const TEXT = {
  th: { failed: /โหลดข้อความใหม่ไม่สำเร็จ/, retry: /ลองโหลดใหม่/, notes: "โน้ต" },
  en: { failed: /New messages could not be loaded/, retry: /Retry/, notes: "Notes" },
};
const chat = (id, name, bodies) => ({
  id, channel: "facebook", supportsOutboundPush: true, customerRef: id, customerId: null, customerName: name,
  customerAvatar: null, sourceDisplayName: "Fixture Page", sourceHandle: null, sourceAvatar: null,
  status: "OPEN", tags: [], unread: 0, lastMessage: bodies.at(-1), lastMessageAt: AT, createdAt: AT,
  assignedStaff: null, helpers: [], systemEvents: [], notes: [],
  messages: bodies.map((body, index) => {
    const attachments = index === 0 && id === "FAKE-a"
      ? [1, 2, 3].map(n => ({ url: `${PNG}#${n}`, name: `photo-${n}`, mimeType: "image/png", isImage: true })) : [];
    return { id: `${id === "FAKE-a" ? 1 : 2}${index}`, direction: "IN", body, sender: "customer", createdAt: AT,
      attachment: attachments[0] ?? null, attachments, status: null, canReportDelivery: true };
  }),
});

const browser = await chromium.launch({ channel: "chrome", headless: true });
async function run(width, lang) {
  const context = await browser.newContext({ viewport: { width, height: 900 } });
  try {
    await context.routeWebSocket(/.*/, socket => socket.close());
    await context.addCookies([{ name: "ADMIN_COOKIE", value: "FAKE-inbox-fixture", url: origin },
      { name: "lang", value: lang, url: origin }]);
    const bodies = ["Fixture A one"];
    let failDetail = false, loseAnswer = true, detailDelay = 150, detailRunning = 0;
    const sends = [];
    await context.route("**/api/**", async route => {
      const pathname = new URL(route.request().url()).pathname;
      if (pathname === "/api/auth/me") return route.fulfill({ json: {
        isAuthenticated: true, admin: { id: "FAKE-admin", role: "Administrator", name: "Fixture" } } });
      if (pathname === "/api/bms/inbox/upload")
        return route.fulfill({ json: { url: "/api/files/77", name: "draft.txt", mimeType: "text/plain" } });
      if (pathname !== "/api/graphql") return route.fulfill({ json: {} });
      const { query = "", variables = {} } = route.request().postDataJSON();
      if (query.includes("bmsSendMessage")) {
        sends.push(variables);
        if (loseAnswer) { loseAnswer = false; return route.abort("connectionreset"); }
        if (sends.length > 2) bodies.push(variables.body);
        return route.fulfill({ json: { data: { bmsSendMessage: { status: "SENT", delivered: true, needsReview: false, message: "FAKE sent" } } } });
      }
      if (query.includes("mutation")) {
        assert.ok(query.includes("bmsMarkConversationRead"), `unexpected mutation: ${query}`);
        return route.fulfill({ json: { data: { bmsMarkConversationRead: true } } });
      }
      const saved = [...bodies]; // an answer holds what was saved when its request arrived
      if (query.includes("bmsConversation(id:")) {
        if (failDetail) return route.fulfill({ status: 500, json: { errors: [{ message: "Fixture detail failure" }] } });
        detailRunning += 1;
        await new Promise(resolve => setTimeout(resolve, detailDelay)); // long enough for a loading state to show
        detailRunning -= 1;
      }
      return route.fulfill({ json: { data: {
        myBmsPermissions: ["inbox.view", "inbox.reply", "inbox.manage"], bmsIsPlatformAdmin: false,
        bmsActingTenant: null, bmsStoreProfile: null,
        bmsMe: { id: "FAKE-admin", role: "Administrator", is_available: true, gender: null, tenant: { slug: "fixture" } },
        bmsConversations: [chat("FAKE-a", "Fixture Alpha", bodies), chat("FAKE-b", "Fixture Beta", ["Fixture B one"])],
        bmsConversation: variables.id === "FAKE-b" ? chat("FAKE-b", "Fixture Beta", ["Fixture B one"]) : chat("FAKE-a", "Fixture Alpha", saved),
        bmsAssignableStaff: [], bmsInboxUnreadCount: 0, bmsMyMentionsUnreadCount: 0,
      } } });
    });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.setDefaultTimeout(30000);
    const list = page.locator(".bms-inbox-conversation-scroll");
    const composer = page.locator("textarea:visible").first();
    const open = async name => {
      if (width < 600 && !await list.isVisible()) await page.locator("button:has(.anticon-left)").first().click();
      await list.getByText(name).first().click();
      await page.getByText(name === "Fixture Alpha" ? "Fixture A one" : "Fixture B one").last().waitFor();
    };
    // The page itself refreshes the open chat; the header button asks for the same request.
    const refresh = () => page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await page.goto(`${origin}/admin/inbox`);
    await list.getByText("Fixture Alpha").first().waitFor();
    await open("Fixture Alpha");

    await page.locator('[data-message-kind="more-files"] img').nth(1).waitFor(); // the list shows the same text before the chat loads
    assert.equal(await page.locator('[data-message-kind="more-files"] img').count(), 2, "every photo of one message is shown");

    await composer.fill("ร่างถึง Alpha");
    await page.locator('input[type="file"]').last().setInputFiles({ name: "draft.txt", mimeType: "text/plain", buffer: Buffer.from("FAKE") });
    await page.getByText("draft.txt").first().waitFor();
    // Mark the live text box: if the pane were rebuilt, the mark would be gone.
    await composer.evaluate(node => { node.dataset.smoke = "same"; });

    bodies.push("Fixture A two");
    const reload = page.locator("button:has(.anticon-reload)").first();
    if (await reload.isVisible().catch(() => false)) await reload.click(); else await refresh();
    await page.waitForTimeout(400);
    if (!await page.getByText("Fixture A two").last().isVisible().catch(() => false)) {
      page.setDefaultTimeout(45000); // the list poll notices the new message within 20 s
      await page.getByText("Fixture A two").last().waitFor();
      page.setDefaultTimeout(30000);
    }
    assert.equal(await composer.inputValue(), "ร่างถึง Alpha");
    assert.equal(await composer.evaluate(node => node.dataset.smoke), "same", "a refresh keeps the pane");
    assert.ok(await page.getByText("draft.txt").first().isVisible());

    await open("Fixture Beta");
    assert.equal(await composer.inputValue(), "", "a draft never appears in another chat");
    assert.equal(await page.getByText("draft.txt").count(), 0);
    await composer.fill("ร่างถึง Beta");
    await open("Fixture Alpha");
    assert.equal(await composer.inputValue(), "ร่างถึง Alpha");
    assert.ok(await page.getByText("draft.txt").first().isVisible());

    // The answer to the first send is lost: the draft stays and the second press repeats the same request.
    await composer.press("Enter");
    await page.locator(".ant-message-error").first().waitFor();
    assert.equal(await composer.inputValue(), "ร่างถึง Alpha");
    failDetail = true; // the refresh after sending fails as well
    await composer.press("Enter");
    await page.waitForFunction(() => document.querySelector("textarea")?.value === "");
    assert.equal(sends.length, 2);
    assert.ok(sends[0].idempotencyKey && sends[0].idempotencyKey === sends[1].idempotencyKey);
    assert.deepEqual([sends[1].body, sends[1].attachment.url], ["ร่างถึง Alpha", "/api/files/77"]);

    await page.getByText(TEXT[lang].failed).waitFor();
    assert.ok(await page.getByText("Fixture A one").last().isVisible(), "a failed refresh keeps the messages on screen");
    await composer.fill("พิมพ์ต่อได้");
    failDetail = false;
    await page.getByRole("button", { name: TEXT[lang].retry }).click();
    await page.getByText(TEXT[lang].failed).waitFor({ state: "detached" });
    assert.equal(await composer.inputValue(), "พิมพ์ต่อได้");

    // A slow refresh is still on its way when a message is sent. Its older answer must neither stand in
    // for the refresh after sending nor replace it later. (A phone shows no reload button beside a chat.)
    if (width > 600) {
      const idle = async () => { while (detailRunning) await page.waitForTimeout(20); await page.waitForTimeout(300); };
      await idle();
      detailDelay = 2500;
      await reload.click();
      while (!detailRunning) await page.waitForTimeout(20);
      detailDelay = 50;
      await composer.press("Enter");
      await page.waitForFunction(() => document.querySelector("textarea")?.value === "");
      assert.ok(detailRunning, "the older request had not answered when the message was saved");
      const sent = page.locator(':text-is("พิมพ์ต่อได้"):not(.bms-inbox-conversation-scroll *)').first();
      await sent.waitFor({ timeout: 10000 });
      await idle();
      assert.ok(await sent.isVisible(), "the older answer took the sent message away");
    }

    await open("Fixture Beta");
    assert.equal(await composer.inputValue(), "ร่างถึง Beta");
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 1, `no sideways scrolling, ${overflow}px`);
    assert.deepEqual(errors.filter(error => error !== "CloseEvent"), []);
    console.log(`PASS Inbox drafts at ${width}px ${lang}`);
  } finally { await context.close(); }
}
try {
  await Promise.all([[1280, "th"], [1280, "en"], [390, "th"], [390, "en"]].map(([width, lang]) => run(width, lang)));
} finally { await browser.close(); }
