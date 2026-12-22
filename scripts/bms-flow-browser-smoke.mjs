import assert from "node:assert/strict";

const { chromium } = await import(process.env.BMS_PLAYWRIGHT_MODULE || "playwright");
const base = process.env.BMS_SMOKE_URL || "http://127.0.0.1:3000";
assert.ok(["localhost", "127.0.0.1"].includes(new URL(base).hostname), "browser smoke must use a local fixture");

const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  for (const lang of ["th", "en"]) for (const width of [1440, 1024, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    await page.route("**/*", (route) => {
      const host = new URL(route.request().url()).hostname;
      return ["localhost", "127.0.0.1"].includes(host)
        ? route.continue()
        : route.fulfill({ status: 204, body: "" });
    });
    const response = await page.goto(`${base}/${lang}/how-it-works`, { waitUntil: "networkidle" });
    assert.equal(response.status(), 200);
    await page.getByRole("button", { name: /ใช้เฉพาะที่จำเป็น|Necessary only/i }).first().click({ timeout: 1000 }).catch(() => {});
    const flow = page.locator('section[class*="BmsFlowDiagram_flowRoot"]');
    if (width >= 992) {
      const textGeometry = await flow.locator('svg[class*="flowSvg"]').evaluate((svg) => {
        const hub = svg.querySelector('g[data-flow-node="bms-core"]');
        const radius = Number(hub.querySelectorAll("circle")[1].getAttribute("r")) - 8;
        const hubTextFits = [...hub.querySelectorAll("text")].every((text) => {
          const box = text.getBBox();
          return [box.x, box.x + box.width].every((x) =>
            [box.y, box.y + box.height].every((y) => x * x + y * y <= radius * radius));
        });
        const chatIds = ["ch-line", "ch-facebook", "ch-instagram", "ch-tiktok", "ch-web"];
        const chatShorts = chatIds.map((id) =>
          svg.querySelector(`g[data-flow-node="${id}"] text[class*="svgInputShort"]`).getBoundingClientRect());
        const chatShortsSeparated = chatShorts.every((box, index) =>
          index === chatShorts.length - 1 || box.right + 4 <= chatShorts[index + 1].left);
        return { hubTextFits, chatShortsSeparated };
      });
      assert.equal(textGeometry.hubTextFits, true, "all hub text must fit inside the blue circle");
      assert.equal(textGeometry.chatShortsSeparated, true, "chat captions must not touch");
    }
    const filters = flow.locator("button[aria-pressed]");
    await filters.nth(4).click();
    const kioskSelector = width < 992 ? 'article[data-flow-node="in-kiosk"]' : 'g[data-flow-node="in-kiosk"]';
    await flow.locator(`${kioskSelector}[class*="nodeDimmed"]`).waitFor();
    await filters.nth(2).click();
    await flow.locator(`${kioskSelector}:not([class*="nodeDimmed"])`).waitFor();

    if (width >= 992) {
      const payment = flow.locator('g[data-flow-node="m-payment"]');
      await payment.evaluate((node) => node.scrollIntoView({ block: "center" }));
      await payment.click();
      assert.equal(await flow.locator('aside[role="dialog"]:visible').count(), 1, "module area must receive pointer input");
      await page.keyboard.press("Escape");
      assert.equal(await flow.locator('aside[role="dialog"]:visible').count(), 0);
    } else {
      const dashboard = flow.locator('article[data-flow-node="o-live"] button');
      await dashboard.click();
      assert.equal(await flow.locator('a[href="/live-dashboard"]:visible').count(), 1, "mobile detail link must be usable");
      await page.keyboard.press("Escape");
      assert.equal(await dashboard.getAttribute("aria-expanded"), "false");
    }
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    console.log(`PASS BMS flow ${lang} ${width}`);
    await page.close();
  }
} finally {
  await browser.close();
}
