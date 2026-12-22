import assert from "node:assert/strict";

const { chromium } = await import(process.env.BMS_PLAYWRIGHT_MODULE || "playwright");
const base = process.env.BMS_SMOKE_URL || "http://127.0.0.1:3000";
assert.ok(["localhost", "127.0.0.1"].includes(new URL(base).hostname));
const browser = await chromium.launch({ channel: "chrome", headless: true });
const permissions = ["report.view", "order.view", "order.return", "retention.view", "retention.manage",
  "purchase.view", "purchase.edit", "product.view", "payment.view", "action.manage"];

try {
  for (const lang of ["th", "en"]) for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, serviceWorkers: "block" });
    await context.addCookies([
      { name: "ADMIN_COOKIE", value: "FAKE-retail-growth", url: base },
      { name: "lang", value: lang, url: base },
      { name: "theme", value: "light", url: base },
    ]);
    await context.addInitScript(() => localStorage.setItem("pdpa_consent_v1", JSON.stringify({ value: "reject", at: new Date().toISOString() })));
    await context.routeWebSocket("**/*", socket => socket.close());
    const mutations = [];
    let poConfirmCount = 0;
    await context.route("**/*", async route => {
      const url = new URL(route.request().url());
      if (url.origin !== new URL(base).origin) return route.abort();
      if (url.pathname === "/api/auth/me") return route.fulfill({ json: { isAuthenticated: true,
        admin: { id: "FAKE-admin", role: "Administrator", name: "FAKE admin", language: lang, is_platform_admin: false } } });
      if (url.pathname.endsWith("/graphql")) {
        let body;
        try { body = route.request().postDataJSON(); } catch { body = {}; }
        const query = String(body?.query ?? "");
        if (/mutation/.test(query)) mutations.push(query);
        const data = {
          bmsMe: { id: "FAKE-admin", name: "FAKE admin", username: "fake-admin", email: "fake@example.invalid",
            phone: null, avatar: null, role: "Administrator", language: lang, gender: null,
            themePreference: "light", is_platform_admin: false, created_at: "2026-12-14T00:00:00.000Z",
            tenant: { id: "FAKE-tenant", name: "FAKE shop", slug: "fake-shop", plan: "BUSINESS" }, permissions },
          myBmsPermissions: permissions, bmsIsPlatformAdmin: false, bmsActingTenant: null,
          bmsStoreProfile: { businessArchetype: "retail" }, bmsKitchenBoardEnabled: false,
          bmsWastageEnabled: false, bmsPackToolsConfigured: false, bmsInboxUnreadCount: 0,
          bmsMyMentionsUnreadCount: 0, bmsRestockReadyCount: 0, bmsChannelHealthCount: 0,
          bmsAiConfig: { has_key: false },
          bmsAiUsage: { billingMode: "SHARED", count: 0, limit: 100, remaining: 100,
            unlimited: false, grantedCredits: 100, bonusCredits: 0, adjustedCredits: 0 },
          bmsRetentionCampaignAudience: { periodKey: "12/2026", treatmentCount: 1, holdoutCount: 1,
            eligibleCount: 0, suppressedCount: 1, truncated: false, decisions: [{
              caseId: "case-1", customerId: "customer-1", segment: "AT_RISK", riskScore: 70,
              eligible: false, reason: "NO_MARKETING_CONSENT" }] },
          bmsRetentionCampaigns: [], bmsRetentionCampaignRecipients: [],
          bmsRetentionCampaignOutcome: { caveat: "Observed cohorts only; not causal proof.", cohorts: [] },
          bmsCustomerReturnRequests: [{ id: "request-0001", order_id: "order-0001", location_id: "branch-1",
            order_item_id: 7, requested_qty: 1, reason: "Damaged fixture item", status: "REQUESTED",
            version: 1, created_at: "2026-12-14T00:00:00.000Z", staff_note: null, evidence_id: null }],
          bmsCreateRetentionCampaignDraft: { status: "DRAFT", campaignId: "campaign-1", replayed: false },
          bmsReviewCustomerReturnRequest: { status: "NEEDS_INFO", version: 2 },
          bmsSuppliers: [{ id: "00000000-0000-4000-8000-000000000051", name: "FAKE supplier" }],
          bmsPurchaseOrders: [], bmsPoSuggestionLocations: [{ id: "00000000-0000-4000-8000-000000000052", name: "FAKE branch", active: true }],
          bmsPoSuggestionCandidates: { generatedAt: "2026-12-14T00:00:00.000Z", dataQuality: { status: "GOOD" }, truncated: false,
            candidates: [{ evidence: { sku: "FAKE-SKU", size: "BASE", name: "FAKE item", currentStock: 3,
              reservedStock: 1, usableStock: 2, allocatedIncoming: 0, soldInWindow: 10, confirmedDemand: 2,
              leadTimeDays: 3, safetyStock: 2, suggestedQty: 5, classification: "REORDER" },
              mapping: { supplierSku: "FAKE-SUP", unitCost: 10, minOrderQty: 1, baseUnit: "piece" }, eligible: true, reason: null }] },
          bmsPreviewPoSuggestion: { id: "00000000-0000-4000-8000-000000000053", expiresAt: "2026-12-15T00:00:00.000Z", total: 50, items: [] },
        };
        if (query.includes("bmsConfirmPoSuggestion")) data.bmsConfirmPoSuggestion = {
          status: ++poConfirmCount === 1 ? "STALE" : "CREATED", poId: "00000000-0000-4000-8000-000000000054",
        };
        return route.fulfill({ json: { data } });
      }
      if (url.pathname.startsWith("/api/")) return route.fulfill({ json: {} });
      return route.continue();
    });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    for (const path of ["/admin/retention-campaigns", "/admin/return-requests"]) {
      const response = await page.goto(`${base}${path}`, { waitUntil: "domcontentloaded", timeout: 60000 });
      assert.equal(response?.status(), 200, `${path} HTTP status at ${width}px`);
      const title = path.includes("retention")
        ? (lang === "en" ? "Retention campaigns" : "แคมเปญลูกค้ากลับมาซื้อซ้ำ")
        : (lang === "en" ? "Customer return requests" : "คำขอคืนสินค้าจากลูกค้า");
      try { await page.getByText(title, { exact: true }).first().waitFor({ timeout: 30000 }); }
      catch (error) {
        console.error(`Missing title at ${page.url()}: ${(await page.locator("body").innerText()).slice(0, 1000)}`);
        throw error;
      }
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 2), false,
        `${path} document overflow at ${width}px`);
      if (path.includes("retention")) {
        await page.getByText(lang === "en"
          ? 'May this shop send you marketing messages on LINE? You can opt out at any time using the link in each message. Reply "I agree to receive marketing messages from this shop" if you agree.'
          : 'ร้านนี้ขออนุญาตส่งข้อความการตลาดผ่าน LINE คุณยกเลิกได้ทุกเมื่อด้วยลิงก์ในข้อความ โปรดตอบ "ยินยอมรับข้อความการตลาดจากร้านนี้" หากยินยอม',
        { exact: true }).waitFor();
        await page.getByRole("textbox", { name: lang === "en" ? "Title" : "ชื่อแคมเปญ" }).fill("FAKE return visit");
        await page.getByRole("textbox", { name: lang === "en" ? "Exact message body" : "ข้อความที่จะส่งจริง" })
          .fill("FAKE staff reviewed message for this shop.");
        await page.getByRole("button", { name: lang === "en" ? "Save draft" : "บันทึกฉบับรอตรวจ" }).click();
        // The operator sees the translated status in the result notice, not the DRAFT code.
        await page.locator(".ant-message-notice").getByText(lang === "en" ? "Draft" : "ฉบับรอตรวจ", { exact: true })
          .waitFor({ timeout: 10000 });
        assert.ok(mutations.some(query => query.includes("bmsCreateRetentionCampaignDraft")), "draft command missing");
      } else {
        await page.getByRole("button", { name: lang === "en" ? "Review" : "ตรวจคำขอ" }).click();
        await page.getByPlaceholder(lang === "en" ? "Explain the decision to the customer (at least 5 characters)" : "อธิบายผลให้ลูกค้าทราบ (อย่างน้อย 5 ตัวอักษร)").fill("FAKE please send more detail");
        await page.getByRole("button", { name: lang === "en" ? "Confirm decision" : "ยืนยันผลตรวจ" }).click();
        assert.ok(mutations.some(query => query.includes("bmsReviewCustomerReturnRequest")), "review command missing");
      }
      assert.deepEqual(errors, [], `${path} page errors at ${width}px`);
    }
    const purchase = await page.goto(`${base}/admin/purchase`, { waitUntil: "domcontentloaded", timeout: 60000 });
    assert.equal(purchase?.status(), 200, `purchase HTTP status at ${width}px`);
    const label = (en, th) => lang === "en" ? en : th;
    await page.getByRole("button", { name: label("Draft PO from stock evidence", "ร่าง PO จากหลักฐานสต็อก") }).click();
    const dialog = page.getByRole("dialog");
    const loadPreview = async () => {
      await dialog.locator(".ant-select").nth(0).click();
      await page.locator(".ant-select-item-option").filter({ hasText: "FAKE branch" }).click();
      await dialog.locator(".ant-select").nth(1).click();
      await page.locator(".ant-select-item-option").filter({ hasText: "FAKE supplier" }).click();
      await dialog.getByRole("button", { name: label("Load suggestions", "โหลดคำแนะนำ") }).click();
      await dialog.getByText("FAKE-SKU / BASE", { exact: true }).waitFor();
      await dialog.getByRole("checkbox").first().check();
      await dialog.getByRole("button", { name: label("Review PO preview", "ตรวจตัวอย่าง PO") }).click();
      await dialog.getByRole("button", { name: label("Confirm and create PO", "ยืนยันสร้าง PO") }).waitFor();
    };
    await loadPreview();
    await dialog.getByRole("button", { name: label("Confirm and create PO", "ยืนยันสร้าง PO") }).click();
    await dialog.getByText(label("Stock, demand or supplier terms changed. Reload suggestions and preview again.",
      "สต็อก ความต้องการ หรือเงื่อนไขผู้ขายเปลี่ยน ให้โหลดคำแนะนำและดูตัวอย่างใหม่"), { exact: true }).waitFor();
    await loadPreview();
    await dialog.getByRole("button", { name: label("Confirm and create PO", "ยืนยันสร้าง PO") }).click();
    await dialog.waitFor({ state: "hidden" });
    assert.equal(poConfirmCount, 2, "PO stale and success confirms missing");
    assert.ok(mutations.some(query => query.includes("bmsPreviewPoSuggestion")), "PO preview command missing");
    assert.deepEqual(errors, [], `purchase page errors at ${width}px`);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 2), false,
      `purchase document overflow at ${width}px`);
    console.log(`PASS admin retention/return/purchase pages ${lang} ${width}px`);
    await context.close();
  }
} finally { await browser.close(); }
