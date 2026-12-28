// Run against a locally started Web server with disposable/no customer data.
// Example: node scripts/retail-growth-public-browser-smoke.mjs http://127.0.0.1:3000
const { chromium } = await import(process.env.BMS_PLAYWRIGHT_MODULE || "playwright");
const base = process.argv[2] ?? process.env.BMS_SMOKE_URL ?? "http://127.0.0.1:3000";
if (!["localhost", "127.0.0.1"].includes(new URL(base).hostname)) throw new Error("Smoke origin must be loopback");
const browser = await chromium.launch({ channel: "chrome", headless: true });
let failures = 0;
try {
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 850 } });
    await context.addCookies([{ name: "lang", value: "en", url: base }]);
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const confirmOptOut = async () => {
      const button = page.getByRole("button", { name: /Confirm opt-out|ยืนยันหยุดรับข้อความ/ });
      for (let attempt = 0; attempt < 3; attempt++) {
        await button.click();
        try { await page.getByRole("status").waitFor({ timeout: 5000 }); return; }
        catch { /* The first click can land before the public page hydrates. */ }
      }
      throw new Error(`opt-out produced no status at ${width}px`);
    };
    const optOut = await page.goto(`${base}/retention/opt-out?t=invalid`, { waitUntil: "domcontentloaded" });
    if (optOut?.status() !== 200) throw new Error(`opt-out page ${width}: HTTP ${optOut?.status()}`);
    await confirmOptOut();
    const result = await page.getByRole("status").innerText();
    if (!/invalid|ไม่ถูกต้อง/i.test(result)) throw new Error(`opt-out invalid-token status ${width}: ${result}`);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
    if (overflow) throw new Error(`opt-out horizontal overflow at ${width}px`);
    const returnPage = await page.goto(`${base}/returns/invalid`, { waitUntil: "domcontentloaded" });
    if (returnPage?.status() !== 200) throw new Error(`return page ${width}: HTTP ${returnPage?.status()}`);
    const returnOverflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
    if (returnOverflow) throw new Error(`return horizontal overflow at ${width}px`);
    const posts = [];
    await context.route("**/api/bms/retention/opt-out", route => {
      const body = route.request().postDataJSON();
      if (body?.token !== "FAKE-optout") return route.continue();
      return route.fulfill({ json: { status: "REVOKED" } });
    });
    await page.goto(`${base}/retention/opt-out?t=FAKE-optout`, { waitUntil: "domcontentloaded" });
    await confirmOptOut();
    const stopped = await page.getByRole("status").innerText();
    if (!/stopped|หยุดรับข้อความการตลาดแล้ว/i.test(stopped)) throw new Error(`opt-out success status ${width}: ${stopped}`);
    if (!(await page.getByRole("button", { name: /Confirm opt-out|ยืนยันหยุดรับข้อความ/ }).isDisabled())) throw new Error("opt-out remains enabled");
    await context.route("**/api/bms/return-requests**", route => {
      const url = new URL(route.request().url());
      if (route.request().method() === "POST") {
        const body = route.request().postDataJSON();
        if (body?.token !== "FAKE-token") return route.continue();
        posts.push(body);
        return route.fulfill({ json: { status: posts.length === 1 ? "TEMPORARY" : "REQUESTED", requestId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" } });
      }
      if (url.searchParams.get("t") !== "FAKE-token") return route.continue();
      return route.fulfill({ json: { order: { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", status: "COMPLETED" },
        lines: [{ id: "9007199254740993", sku: "FAKE-SKU", name: "FAKE item", size: "BASE", soldQty: 2, requestableQty: posts.length >= 2 ? 1 : 2 }],
        requests: posts.length >= 2 ? [{ id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", order_item_id: "9007199254740993", requested_qty: 1,
          status: "REQUESTED", evidenceUrl: null, created_at: "2026-12-14T00:00:00.000Z", events: [] }] : [] } });
    });
    await page.goto(`${base}/returns/FAKE-token`, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(1000);
    await page.getByRole("button", { name: "Submit request" }).waitFor();
    await page.locator(".ant-select").first().click();
    await page.locator(".ant-select-item-option").filter({ hasText: "FAKE item" }).click();
    await page.getByRole("spinbutton").fill("1");
    await page.getByRole("textbox", { name: "Reason" }).fill("FAKE damaged item");
    await page.getByRole("button", { name: "Submit request" }).click();
    await page.getByText("Could not submit request", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Submit request" }).click();
    await page.getByText("bbbbbbbb", { exact: true }).waitFor();
    if (posts.length !== 2 || posts[0].idempotencyKey !== posts[1].idempotencyKey) throw new Error("return retry changed idempotency key");
    if (posts.some(post => post.orderItemId !== "9007199254740993")) throw new Error("return line BIGSERIAL id lost precision");
    if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)) throw new Error(`return form overflow at ${width}px`);
    if (errors.length) throw new Error(`page errors at ${width}px: ${errors.join("; ")}`);
    console.log(`PASS public opt-out and return pages at ${width}px`);
    await context.close();
  }
} catch (error) { failures++; console.error(error); }
finally { await browser.close(); }
if (failures) process.exitCode = 1;
