import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Read-only browser checks. Auth fixtures affect this browser only, never a shop account.
const { chromium } = await import(process.env.BMS_PLAYWRIGHT_MODULE || "playwright");
const baseURL = process.env.BMS_SMOKE_URL || "http://127.0.0.1:3000";
const output = await mkdtemp(join(tmpdir(), "bms-learning-smoke-"));
const browser = await chromium.launch({ channel: "chrome", headless: true });
const failures = [];
try {
  for (const lang of ["th", "en"]) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, colorScheme: lang === "th" ? "light" : "dark" });
    await context.addCookies([{ name: "lang", value: lang, url: baseURL }, { name: "theme", value: lang === "th" ? "light" : "dark", url: baseURL }]);
    await context.route("**/api/auth/me", (route) => route.fulfill({ json: { user: null, admin: null, isAuthenticated: false } }));
    const page = await context.newPage();
    page.setDefaultTimeout(30000);
    page.on("pageerror", (error) => failures.push(error.message));
    const requests = [];
    page.on("request", (request) => { if (request.url().includes("/api/")) requests.push(new URL(request.url()).pathname); });
    for (const width of [1440, 1100, 390, 320]) {
      await page.setViewportSize({ width, height: 950 });
      for (const path of ["/learn", "/learn/getting-started", "/learn/retail", "/learn/board-game", "/learn/restaurant", "/learn/pharmacy", "/learn/building-materials", "/learn/inventory", "/learn/kiosk", "/learn/recipe-food-cost", "/learn/twenty-baht-shop", "/learn/factory-twine-straw", "/learn/guides/sign-in-account", "/learn/guides/retail-pos-sale", "/learn/guides/board-game-move-split", "/learn/guides/desktop-hardware", "/learn/guides/restaurant-service", "/learn/guides/restaurant-rehearsal", "/learn/guides/pharmacy-counter-sale", "/learn/guides/pharmacy-rehearsal", "/learn/guides/building-materials-quotations", "/learn/guides/building-materials-weighted", "/learn/guides/inventory-transfer-control", "/learn/guides/inventory-rehearsal", "/learn/guides/kiosk-rehearsal", "/learn/guides/board-game-deposits", "/learn/guides/board-game-rehearsal"]) {
        const response = await page.goto(`${baseURL}${path}`, { waitUntil: "domcontentloaded" });
        assert.equal(response.status(), 200, path);
        await page.locator("h1").waitFor();
        await page.evaluate(() => document.fonts.ready);
        assert.equal(await page.locator("h1").count(), 1);
        if (width <= 1100) {
          assert.ok((await page.locator("header").first().boundingBox()).height <= 64, "Mobile header must stay on one row");
          assert.equal(await page.locator('header details[data-learning-header-menu="mobile"]').getAttribute("open"), null);
        }
        const sizes = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, width: window.innerWidth }));
        assert.ok(sizes.scroll <= sizes.width + 1, `${path} at ${width}: overflow ${sizes.scroll}`);
        if (width !== 320) await page.screenshot({ path: join(output, `${lang}-${width}-${path.replaceAll("/", "-")}.png`), fullPage: false });
      }
    }
    // Every business flow and the specialist inventory flow share the same focused full-screen
    // viewer. It must preserve the current cue, support zoom/navigation and restore trigger focus.
    for (const track of ["retail", "board-game", "restaurant", "pharmacy", "building-materials", "inventory", "recipe-food-cost"]) {
      await page.setViewportSize({ width: 1440, height: 950 });
      await page.goto(`${baseURL}/learn/${track}`, { waitUntil: "networkidle" });
      const fullscreenName = lang === "th" ? "ดู Flow เต็มจอ" : "View flow full screen";
      const trigger = page.getByRole("button", { name: fullscreenName });
      await trigger.click();
      const dialog = page.getByRole("dialog");
      await dialog.waitFor();
      assert.equal(await dialog.locator("[data-flow-active=true]").count(), 1, `${track}: active full-screen cue`);
      await dialog.getByRole("button", { name: lang === "th" ? "ซูมเข้า" : "Zoom in" }).click();
      assert.equal(await dialog.locator("output").innerText(), "125%");
      await dialog.getByRole("button", { name: lang === "th" ? /ถัดไป/ : /Next/ }).click();
      assert.equal(await dialog.locator("[data-flow-active=true]").count(), 1, `${track}: next cue focus`);
      await page.keyboard.press("Escape");
      assert.equal(await dialog.count(), 0, `${track}: escape closes full-screen flow`);
      assert.equal(await trigger.evaluate((element) => element === document.activeElement), true, `${track}: focus returns to trigger`);
      await page.setViewportSize({ width: 390, height: 844 });
      await trigger.click();
      const mobileDialog = page.getByRole("dialog");
      await mobileDialog.waitFor();
      const dimensions = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, width: innerWidth }));
      assert.ok(dimensions.scroll <= dimensions.width + 1, `${track}: full-screen mobile overflow`);
      await page.screenshot({ path: join(output, `${lang}-fullscreen-${track}.png`), fullPage: false });
      await mobileDialog.getByRole("button", { name: lang === "th" ? "ออกจากโหมดเต็มจอ" : "Exit full screen" }).click();
    }
    // Follow the actual contents page: every board-game article must render in both languages,
    // including all numbered steps, without clipping at the narrowest supported width.
    await page.goto(`${baseURL}/learn/board-game`);
    const articlePaths = await page.locator('main ol a[href*="/learn/guides/"]').evaluateAll((links) =>
      [...new Set(links.map((link) => link.getAttribute("href")))]);
    assert.ok(articlePaths.length >= 40, "Board-game path is missing reviewed lessons");
    for (const articlePath of articlePaths) {
      const response = await page.goto(`${baseURL}${articlePath}`);
      assert.equal(response.status(), 200, articlePath);
      assert.ok(await page.locator("article ol li").count() >= 4, `${articlePath}: missing steps`);
      assert.ok((await page.locator("article").innerText()).length > 600, `${articlePath}: missing content`);
      const size = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, width: innerWidth }));
      assert.ok(size.scroll <= size.width + 1, `${articlePath}: mobile overflow`);
    }
    console.log(`Verified ${articlePaths.length} board-game articles in ${lang}`);
    await page.goto(`${baseURL}/learn/pharmacy`);
    const pharmacyPaths = await page.locator('main ol a[href*="/learn/guides/pharmacy-"]').evaluateAll((links) =>
      [...new Set(links.map((link) => link.getAttribute("href")))]);
    assert.ok(pharmacyPaths.length >= 8, "Pharmacy path is missing reviewed lessons");
    for (const articlePath of pharmacyPaths) {
      const response = await page.goto(`${baseURL}${articlePath}`);
      assert.equal(response.status(), 200, articlePath);
      assert.ok(await page.locator("article ol li").count() >= 4, `${articlePath}: missing steps`);
      assert.ok((await page.locator("article").innerText()).length > 600, `${articlePath}: missing content`);
    }
    console.log(`Verified ${pharmacyPaths.length} pharmacy articles in ${lang}`);
    await page.goto(`${baseURL}/learn`);
    assert.ok(await page.locator('main a[class*="businessCard"][href$="/learn/building-materials"]').isVisible(), "Building-materials home card is missing");
    await page.goto(`${baseURL}/learn/building-materials`);
    assert.match(await page.locator("main").innerText(), lang === "th" ? /คู่มือทดลอง/ : /Pilot guide/);
    assert.ok(await page.locator('header a[href$="/learn/building-materials"]').count());
    assert.ok(await page.locator('nav[aria-label="Guide categories"] a[href$="/learn/building-materials"], nav[aria-label="หมวดคู่มือ"] a[href$="/learn/building-materials"]').count());
    const buildingPaths = await page.locator('main ol a[href*="/learn/guides/building-materials-"]').evaluateAll((links) =>
      [...new Set(links.map((link) => link.getAttribute("href")))]);
    assert.equal(buildingPaths.length, 9, "Building-materials path is missing pilot lessons");
    for (const articlePath of buildingPaths) {
      const response = await page.goto(`${baseURL}${articlePath}`);
      assert.equal(response.status(), 200, articlePath);
      assert.ok(await page.locator("article ol li").count() >= 4, `${articlePath}: missing steps`);
      const size = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, width: innerWidth }));
      assert.ok(size.scroll <= size.width + 1, `${articlePath}: mobile overflow`);
    }
    console.log(`Verified ${buildingPaths.length} building-materials articles in ${lang}`);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${baseURL}/learn/building-materials`);
    await page.locator('header details[data-learning-header-menu="mobile"] summary').click();
    assert.ok(await page.locator('header details[data-learning-header-menu="mobile"] a[href$="/learn/building-materials"]').isVisible(), "Mobile guide menu is missing building materials");
    await page.locator('header details[data-learning-header-menu="mobile"] summary').click();
    if (lang === "th") {
      const audio = page.locator('audio[data-business-recorded-narration="building-materials"]');
      await page.getByRole("button", { name: /เล่นพร้อมภาพ/ }).click();
      await page.waitForFunction(() => document.querySelector('audio[data-business-recorded-narration="building-materials"]')?.currentTime > 0.2);
      assert.equal(await page.locator('[data-track="building-materials"] [data-flow-active="true"]').first().count(), 1);
      assert.equal(await audio.evaluate((element) => element.paused), false);
      await page.getByRole("button", { name: "หยุดชั่วคราว" }).first().click();
      assert.equal(await audio.evaluate((element) => element.paused), true);
      const pausedAt = await audio.evaluate((element) => element.currentTime);
      await page.getByRole("button", { name: /เล่นพร้อมภาพ/ }).click();
      await page.waitForFunction((position) => { const element = document.querySelector('audio[data-business-recorded-narration="building-materials"]'); return element && !element.paused && element.currentTime >= position; }, pausedAt);
      await page.getByRole("button", { name: "หยุดชั่วคราว" }).first().click();
      await page.locator('[data-playing] button:has-text("ถัดไป")').click();
      assert.match(await page.locator('[data-playing] span').first().innerText(), /2 \/ 12/);
      await page.locator('[data-playing] button:has-text("ก่อนหน้า")').click();
      await page.locator('[data-playing] button:has-text("เริ่มใหม่")').click();
      await page.locator('[data-playing] select').selectOption("1.25");
      await page.getByRole("button", { name: /เล่นพร้อมภาพ/ }).click();
      await page.waitForFunction(() => document.querySelector('audio[data-business-recorded-narration="building-materials"]')?.currentTime > 0.2);
      const before = await audio.evaluate((element) => element.currentTime);
      await page.getByRole("button", { name: "ดู Flow เต็มจอ" }).click();
      assert.equal(await page.getByRole("dialog").locator('[data-flow-active="true"]').count(), 1);
      assert.ok(await audio.evaluate((element, beforeTime) => !element.paused && element.currentTime >= beforeTime, before));
      await page.getByRole("dialog").getByRole("button", { name: "ออกจากโหมดเต็มจอ" }).click();
      await page.getByRole("button", { name: "หยุดชั่วคราว" }).first().click();
    } else {
      // Headless Linux can expose Web Speech without an English voice. Only
      // substitute the output device in this document, keeping real UI events.
      const simulatedSpeech = await page.evaluate(async () => {
        const hasEnglishVoice = () => speechSynthesis.getVoices().some(voice => /^en/i.test(voice.lang));
        if (!hasEnglishVoice()) {
          await new Promise(resolve => {
            const ready = () => {
              speechSynthesis.removeEventListener("voiceschanged", ready);
              clearTimeout(timer);
              resolve();
            };
            const timer = setTimeout(ready, 3000);
            speechSynthesis.addEventListener("voiceschanged", ready);
          });
        }
        if (hasEnglishVoice()) return false;
        let current = null;
        let paused = false;
        Object.defineProperty(window, "speechSynthesis", { configurable: true, value: {
          getVoices: () => [],
          get speaking() { return current !== null; },
          get paused() { return paused; },
          speak(utterance) {
            if (!(utterance instanceof SpeechSynthesisUtterance) || !utterance.text.trim() || utterance.lang !== "en-US") {
              throw new Error("Expected a non-empty English narration cue");
            }
            current = utterance;
            paused = false;
          },
          pause() { if (current) paused = true; },
          resume() { paused = false; },
          cancel() { current = null; paused = false; },
        } });
        return true;
      });
      console.log(simulatedSpeech ? "English narration: simulated output (no English voice)" : "English narration: device speech");
      await page.getByRole("button", { name: /Play with visual/ }).click();
      await page.waitForFunction(() => window.speechSynthesis.speaking);
      assert.equal(await page.locator('[data-track="building-materials"] [data-flow-active="true"]').first().count(), 1);
      await page.getByRole("button", { name: "Pause" }).first().click();
      await page.waitForFunction(() => document.querySelector('button[aria-pressed]')?.getAttribute("aria-pressed") === "false");
      if (simulatedSpeech) assert.equal(await page.evaluate(() => speechSynthesis.paused), true);
      const pausedStep = await page.locator('[data-playing] span').first().innerText();
      await page.waitForTimeout(1200);
      assert.equal(await page.locator('[data-playing] span').first().innerText(), pausedStep, "English cue advanced while paused");
      await page.getByRole("button", { name: /Play with visual/ }).click();
      await page.waitForFunction(() => document.querySelector('button[aria-pressed]')?.getAttribute("aria-pressed") === "true");
      if (simulatedSpeech) assert.equal(await page.evaluate(() => speechSynthesis.speaking && !speechSynthesis.paused), true);
      await page.getByRole("button", { name: "Pause" }).first().click();
      await page.waitForFunction(() => document.querySelector('button[aria-pressed]')?.getAttribute("aria-pressed") === "false");
      await page.locator('[data-playing] button:has-text("Next")').click();
      assert.match(await page.locator('[data-playing] span').first().innerText(), /2 \/ 12/);
      await page.locator('[data-playing] button:has-text("Previous")').click();
      await page.locator('[data-playing] button:has-text("Restart")').click();
      await page.locator('[data-playing] select').selectOption("1.25");
      await page.getByRole("button", { name: /Play with visual/ }).click();
      await page.waitForFunction(() => window.speechSynthesis.speaking);
      await page.getByRole("button", { name: "View flow full screen" }).click();
      assert.equal(await page.getByRole("dialog").locator('[data-flow-active="true"]').count(), 1);
      assert.equal(await page.evaluate(() => window.speechSynthesis.speaking), true);
      await page.getByRole("dialog").getByRole("button", { name: "Exit full screen" }).click();
      await page.getByRole("button", { name: "Pause" }).first().click();
    }
    await page.goto(`${baseURL}/learn/inventory`);
    const inventoryPaths = await page.locator('main ol a[href*="track=inventory"]').evaluateAll((links) =>
      [...new Set(links.map((link) => link.getAttribute("href")))]);
    assert.ok(inventoryPaths.length >= 14, "Inventory path is missing reviewed lessons");
    for (const articlePath of inventoryPaths) {
      const response = await page.goto(`${baseURL}${articlePath}`);
      assert.equal(response.status(), 200, articlePath);
      assert.ok(await page.locator("article ol li").count() >= 4, `${articlePath}: missing steps`);
      assert.ok((await page.locator("article").innerText()).length > 600, `${articlePath}: missing content`);
    }
    console.log(`Verified ${inventoryPaths.length} inventory articles in ${lang}`);
    await page.goto(`${baseURL}/learn/kiosk`);
    assert.equal(await page.getByRole("region", { name: lang === "th" ? "ตารางสถานะ Kiosk" : "Kiosk status table" }).getByRole("table").count(), 1);
    const kioskFlow = page.locator('section[aria-labelledby="kiosk-flow-overview-title"]');
    assert.equal(await kioskFlow.locator('[data-track="kiosk"] li').count(), 11);
    assert.equal(await kioskFlow.locator('[data-track="kiosk"] li[data-flow-active="true"]').count(), 1);
    await kioskFlow.locator('[data-track="kiosk"] li').nth(5).getByRole('button').click();
    assert.match(await kioskFlow.locator('[class*="inventoryPlaybackHeading"]').innerText(), /6\s*\/\s*11/);
    assert.equal(await kioskFlow.locator('[data-track="kiosk"] li[data-flow-active="true"]').count(), 1);
    assert.match(await kioskFlow.getByRole('status').innerText(), lang === 'th' ? /เสียงจากอุปกรณ์.*AI Studio ยังไม่ครบ/ : /Device speech.*AI Studio recordings pending/);
    const speed = kioskFlow.getByRole('combobox', { name: lang === 'th' ? 'ความเร็ว' : 'Speed' });
    await speed.selectOption('1.25');
    assert.equal(await speed.inputValue(), '1.25');
    await kioskFlow.getByRole('button', { name: lang === 'th' ? 'ถัดไป' : 'Next' }).click();
    assert.match(await kioskFlow.locator('[class*="inventoryPlaybackHeading"]').innerText(), /7\s*\/\s*11/);
    await kioskFlow.getByRole('button', { name: lang === 'th' ? 'ถัดไป' : 'Next' }).click();
    assert.match(await kioskFlow.locator('[class*="inventoryPlaybackHeading"]').innerText(), /8\s*\/\s*11/);
    const kioskFullscreen = kioskFlow.getByRole('button', { name: lang === 'th' ? 'ดู Flow เต็มจอ' : 'View flow full screen' });
    await kioskFullscreen.click();
    assert.equal(await page.getByRole('dialog').locator('[data-track="kiosk"] li[data-flow-active="true"]').count(), 1);
    assert.ok((await page.getByRole('dialog').innerText()).includes(lang === 'th' ? 'ตรวจบิลขายสำเร็จ' : 'Verify the completed POS bill'));
    await page.getByRole('dialog').getByRole('button', { name: lang === 'th' ? 'ออกจากโหมดเต็มจอ' : 'Exit full screen' }).click();
    assert.equal(await page.getByRole('dialog').count(), 0);
    for (const selector of ['main h1', 'main section[class*="kioskPilotNotice"] h2', 'main table tbody td', 'main div[class*="kioskRoleGrid"] a']) {
      const foreground = await page.locator(selector).first().evaluate((element) => getComputedStyle(element).color);
      assert.equal(foreground, 'rgb(15, 23, 42)', `${selector}: light card must stay readable in ${lang} theme`);
    }
    assert.equal(await page.locator('main a[download]').count(), 0, "Kiosk has no verified download artifact");
    const kioskPaths = await page.locator('main ol a[href*="track=kiosk"]').evaluateAll((links) =>
      [...new Set(links.map((link) => link.getAttribute("href")))]);
    assert.equal(kioskPaths.length, 8, "Kiosk path must have eight lessons");
    for (const articlePath of kioskPaths) {
      const response = await page.goto(`${baseURL}${articlePath}`);
      assert.equal(response.status(), 200, articlePath);
      assert.ok(await page.locator("article ol li").count() >= 4, `${articlePath}: missing steps`);
      assert.ok((await page.locator("article").innerText()).length > 600, `${articlePath}: missing content`);
      const size = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, width: innerWidth }));
      assert.ok(size.scroll <= size.width + 1, `${articlePath}: mobile overflow`);
    }
    console.log(`Verified ${kioskPaths.length} Kiosk articles in ${lang}`);
    await page.goto(`${baseURL}/learn/recipe-food-cost`);
    const recipeFlow = page.locator('section[aria-labelledby="recipe-overview-title"]');
    assert.equal(await recipeFlow.locator('[data-track="recipe-food-cost"] li').count(), 12);
    await recipeFlow.locator('[data-track="recipe-food-cost"] li').nth(7).getByRole("button").click();
    assert.match(await recipeFlow.locator('[class*="inventoryPlaybackHeading"]').innerText(), /8\s*\/\s*12/);
    assert.match(await recipeFlow.locator('[class*="inventoryPlayback"] p').innerText(), /39\.22/);
    assert.equal(await recipeFlow.locator('[data-track="recipe-food-cost"] li[data-flow-active="true"]').count(), 1);
    assert.equal(await recipeFlow.locator('[data-track="recipe-food-cost"] [class*="inventoryFlowAiBadge"]').count(), 2);
    const recipeTabs = await recipeFlow.locator("nav a").evaluateAll((links) => links.map((link) => link.getAttribute("href")));
    assert.deepEqual(recipeTabs, ["#recipe-flow", "#recipe-workbook", "#recipe-customer-ai", "#recipe-owner-ai", "#recipe-example", "#recipe-screens"]);
    for (const target of recipeTabs) assert.equal(await page.locator(target).count(), 1, `${target}: missing section`);
    await recipeFlow.locator('[data-track="recipe-food-cost"] li').nth(11).getByRole("button").click();
    assert.equal(await page.locator("#recipe-customer-ai").getAttribute("data-active"), "true");
    const recording = page.locator("audio[data-recipe-recorded-narration]");
    assert.equal(await recording.count(), lang === "th" ? 1 : 0, "Only the Thai page has recordings");
    if (lang === "th") {
      // From the last step, Play starts again at step 1; each finished clip must move the Flow by one step.
      const playButton = recipeFlow.locator('button[aria-pressed]').first();
      await playButton.click();
      const audible = () => { const audio = document.querySelector("audio[data-recipe-recorded-narration]"); return !audio.paused && audio.currentTime > 0.2 && audio.duration > 2; };
      await page.waitForFunction(audible);
      const first = await recording.getAttribute("src");
      assert.match(first, /^\/audio\/learning-recipe-food-cost\/th\/[a-f0-9]{24}\.mp3$/);
      await recording.evaluate((audio) => { audio.currentTime = audio.duration - 0.3; });
      await page.waitForFunction((before) => { const src = document.querySelector("audio[data-recipe-recorded-narration]").getAttribute("src"); return src && src !== before; }, first);
      await page.waitForFunction(audible);
      assert.match(await recipeFlow.locator('[class*="inventoryPlaybackHeading"]').innerText(), /2\s*\/\s*12/);
      await playButton.click();
      assert.equal(await recording.evaluate((audio) => audio.paused), true);
      assert.equal(await playButton.getAttribute("aria-pressed"), "false");
    }
    assert.equal(await page.locator("main table").count(), 2);
    const workbooks = await page.locator("main a[download]").evaluateAll((links) => links.map((link) => link.getAttribute("href")));
    assert.deepEqual(workbooks, Array(2).fill("/guides/recipe-food-cost/bms-food-cost-workbook-th.xlsx"));
    const workbook = await page.request.get(`${baseURL}${workbooks[0]}`);
    assert.equal(workbook.status(), 200);
    assert.equal((await workbook.body()).subarray(0, 2).toString(), "PK", "The exercise must be a real Excel file");
    // Excel comes first, and the button beside the download leads to how to import it.
    const headings = await page.locator("main h2").evaluateAll((items) => items.map((item) => item.id));
    assert.ok(headings.indexOf("recipe-excel-title") >= 0 && headings.indexOf("recipe-excel-title") < headings.indexOf("recipe-overview-title"));
    assert.equal(await page.locator("#recipe-excel li").count(), 4);
    assert.ok(await page.locator('main a[href="#recipe-workbook"]').count() >= 2);
    assert.match(await page.locator("#recipe-workbook").innerText(), /D5[\s\S]*80 กรัม[\s\S]*E8[\s\S]*180/);
    const viewport = page.viewportSize();
    for (const width of [390, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      const size = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, width: innerWidth }));
      assert.ok(size.scroll <= size.width + 1, `recipe guide overflows at ${width}px`);
      if (process.env.BMS_LEARN_SHOTS) await page.screenshot({ path: `${process.env.BMS_LEARN_SHOTS}/recipe-${lang}-${width}.png`, fullPage: true });
    }
    if (viewport) await page.setViewportSize(viewport);
    const screens = page.locator('#recipe-screens img');
    assert.equal(await screens.count(), 6);
    for (const image of await screens.all()) {
      await image.scrollIntoViewIfNeeded();
      await page.waitForFunction((element) => element.complete && element.naturalWidth > 0, await image.elementHandle());
      assert.match(await image.getAttribute("src"), new RegExp(`/guides/recipe-food-cost/${lang}-`));
    }
    const recipePaths = await page.locator('section[aria-labelledby="recipe-food-cost-lessons-title"] a[href*="track=recipe-food-cost"]').evaluateAll((links) =>
      [...new Set(links.map((link) => link.getAttribute("href")))]);
    assert.equal(recipePaths.length, 11, "Recipe cost path must have eleven lessons");
    for (const articlePath of recipePaths) {
      const response = await page.goto(`${baseURL}${articlePath}`);
      assert.equal(response.status(), 200, articlePath);
      assert.ok(await page.locator("article ol li").count() >= 4, `${articlePath}: missing steps`);
      const size = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, width: innerWidth }));
      assert.ok(size.scroll <= size.width + 1, `${articlePath}: overflow`);
    }
    console.log(`Verified ${recipePaths.length} recipe cost articles in ${lang}`);
    assert.ok(requests.every((path) => path === "/api/auth/me"), `Unexpected public API calls: ${requests.join(",")}`);
    await page.goto(`${baseURL}/learn`);
    await page.getByRole("searchbox").fill("แยกกลุ่ม");
    await page.getByRole("button", { name: lang === "th" ? "ค้นหาคู่มือ" : "Search guides" }).click();
    await page.waitForURL(/q=/);
    assert.ok(await page.locator('main a[href*="board-game-move-split"]').count());
    await page.getByRole("link", { name: lang === "th" ? "ล้างตัวกรอง" : "Clear filters" }).click();
    await page.waitForURL(/\/learn$/);
    assert.equal(await page.getByRole("searchbox").inputValue(), "");
    await page.goto(`${baseURL}/learn?q=unmatched-example-987654321`);
    await page.getByText(lang === "th" ? "ยังไม่พบบทเรียนที่ตรงกัน" : "No matching lesson").waitFor();
    await page.goto(`${baseURL}/learn/guides/start-here?track=restaurant`);
    await page.getByRole("button", { name: lang === "th" ? "ทำเครื่องหมายว่าอ่านแล้ว" : "Mark as read" }).click();
    await page.reload();
    await page.getByRole("button", { name: lang === "th" ? "✓ อ่านแล้ว" : "✓ Read", exact: true }).waitFor();
    await page.goto(`${baseURL}/learn/restaurant`);
    await page.waitForFunction(() => document.querySelector('input[type="checkbox"]')?.checked === true);
    await page.getByRole("link", { name: lang === "th" ? /เคาน์เตอร์ที่ใช้ครัว/ : /Counter with kitchen/ }).click();
    await page.waitForURL(/\/learn\/restaurant\?format=counter-kitchen$/);
    assert.equal(await page.locator('main a[href*="restaurant-floor"]').count(), 0);
    assert.ok(await page.locator('main a[href*="restaurant-service"]').count());
    assert.equal(await page.locator('main a[href*="restaurant-online"]').count(), 0);
    await page.getByRole("link", { name: lang === "th" ? /รับกลับและเดลิเวอรี/ : /Pickup & delivery/ }).click();
    await page.waitForURL(/\/learn\/restaurant\?format=pickup-delivery$/);
    assert.ok(await page.locator('main a[href*="restaurant-online"]').count());
    assert.equal(await page.locator('main a[href*="restaurant-floor"]').count(), 0);
    await page.goto(`${baseURL}/learn/retail`);
    await page.getByRole("link", { name: lang === "th" ? /อาหารและเครื่องดื่มหน้าเคาน์เตอร์/ : /Food & drink counter/ }).click();
    await page.waitForURL(/\/learn\/retail\?format=food-counter$/);
    assert.ok(await page.locator('main a[href*="retail-food-counter"]').count());
    assert.equal(await page.locator('main a[href*="retail-variants-serials"]').count(), 0);
    assert.equal(await page.locator('main a[href*="retail-credit-receivables"]').count(), 0);
    await page.goto(`${baseURL}/learn/guides/restaurant-service?track=restaurant`);
    assert.match(await page.locator('nav[aria-label="Breadcrumb"]').innerText(), lang === "th" ? /ร้านอาหาร/ : /Restaurant/);
    await page.emulateMedia({ media: "print" });
    assert.equal(await page.locator("header").isVisible(), false);
    assert.equal(await page.locator("article").isVisible(), true);
    await page.emulateMedia({ media: "screen" });
    await context.route("**/api/auth/me", (route) => route.fulfill({ json: { admin: { id: "FAKE-owner" }, user: null, isAuthenticated: true } }));
    await page.reload();
    await page.locator('header details[data-learning-header-menu="mobile"] summary').click();
    await page.locator('header a[href="/admin/dashboard"]:visible').waitFor();
    assert.equal(await page.locator('a[href="/shop-signup"]').count(), 0);
    await page.getByRole("button", { name: lang === "th" ? "Switch to English" : "เปลี่ยนเป็นภาษาไทย" }).click();
    await page.getByRole("heading", { level: 1, name: lang === "th" ? "Restaurant: open checks, kitchen & checkout" : "ร้านอาหาร: เปิดบิล ส่งครัว และคิดเงิน" }).waitFor();
    await context.close();
  }
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  const response = await page.goto(`${baseURL}/learn/guides/board-game-checkout`);
  assert.equal(response.status(), 200);
  assert.ok((await page.locator("article").innerText()).length > 600, "Lesson is missing from server-rendered HTML");
  assert.ok(await page.locator('link[rel="canonical"][href$="/learn/guides/board-game-checkout"]').count());
  const sitemap = await context.request.get(`${baseURL}/learn/sitemap.xml`);
  assert.equal(sitemap.status(), 200);
  assert.match(await sitemap.text(), /\/learn\/guides\/board-game-checkout/);
  assert.match(await sitemap.text(), /\/learn\/building-materials/);
  assert.match(await sitemap.text(), /\/learn\/kiosk/);
  assert.match(await sitemap.text(), /\/learn\/guides\/kiosk-rehearsal/);
  await context.close();
  const mobileContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const mobile = await mobileContext.newPage();
  await mobile.goto(`${baseURL}/learn/guides/start-here`);
  const menu = mobile.locator('header details[data-learning-header-menu="mobile"]');
  const toggle = menu.locator("summary");
  await toggle.focus();
  await mobile.keyboard.press("Enter");
  assert.equal(await menu.getAttribute("open"), "");
  await mobile.keyboard.press("Escape");
  assert.equal(await menu.getAttribute("open"), null);
  assert.equal(await toggle.evaluate((element) => element === document.activeElement), true);
  await toggle.click();
  // Click the page margin: the open overlay intentionally covers part of the title.
  await mobile.locator("main").click({ position: { x: 2, y: 2 } });
  assert.equal(await menu.getAttribute("open"), null);
  await toggle.click();
  await menu.locator('a[href$="/learn/restaurant"]').click();
  await mobile.waitForURL(/\/learn\/restaurant$/);
  assert.equal(await menu.getAttribute("open"), null);
  await toggle.click();
  await mobile.setViewportSize({ width: 1440, height: 950 });
  await mobile.waitForFunction(() => !document.querySelector('header details[data-learning-header-menu="mobile"]').open);
  await mobile.setViewportSize({ width: 390, height: 844 });
  assert.equal(await menu.getAttribute("open"), null);
  await mobileContext.close();
  const noJsMobileContext = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 320, height: 844 } });
  const noJsMobile = await noJsMobileContext.newPage();
  await noJsMobile.goto(`${baseURL}/learn`);
  await noJsMobile.locator('header details[data-learning-header-menu="mobile"] summary').click();
  await noJsMobile.locator('header details[data-learning-header-menu="mobile"] a[href$="/learn/board-game"]').click();
  await noJsMobile.waitForURL(/\/learn\/board-game$/);
  await noJsMobile.setViewportSize({ width: 1440, height: 844 });
  await noJsMobile.goto(`${baseURL}/learn`);
  const noJsDesktopMenu = noJsMobile.locator('header details[data-learning-header-menu="desktop"]').first();
  await noJsDesktopMenu.locator("summary").click();
  await noJsDesktopMenu.locator('a[href$="/learn/retail"]').click();
  await noJsMobile.waitForURL(/\/learn\/retail$/);
  await noJsMobileContext.close();
  const headerDestinations = [
    "/", "/learn", "/learn/getting-started", "/learn/retail", "/learn/board-game",
    "/learn/restaurant", "/learn/pharmacy", "/learn/building-materials", "/learn/inventory", "/learn/kiosk", "/learn/recipe-food-cost",
    "/learn/twenty-baht-shop", "/learn/factory-twine-straw", "/learn/guides/pos-devices",
    "/learn/guides/line-ai-booking", "/learn/guides/outages-support", "/learn/guides/launch-checklist",
  ];
  for (const lang of ["th", "en"]) {
    const headerContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await headerContext.addCookies([{ name: "lang", value: lang, url: baseURL }]);
    await headerContext.route("**/api/auth/me", (route) => route.fulfill({ json: { user: null, admin: null, isAuthenticated: false } }));
    const headerPage = await headerContext.newPage();
    await headerPage.goto(`${baseURL}/${lang}/learn/getting-started`, { waitUntil: "networkidle" });
    const hrefs = await headerPage.locator("header a[href]").evaluateAll((links) => links.map((link) => new URL(link.href).pathname));
    for (const path of headerDestinations) {
      const localized = `/${lang}${path === "/" ? "" : path}`;
      assert.ok(hrefs.includes(localized), `${lang}: missing header destination ${path}`);
    }
    const desktopMenu = headerPage.locator('header details[data-learning-header-menu="desktop"]').first();
    const desktopSummary = desktopMenu.locator("summary");
    await desktopSummary.focus();
    await headerPage.keyboard.press("Enter");
    assert.equal(await desktopMenu.getAttribute("open"), "");
    await headerPage.keyboard.press("Escape");
    assert.equal(await desktopMenu.getAttribute("open"), null);
    assert.equal(await desktopSummary.evaluate((element) => element === document.activeElement), true);
    await desktopSummary.click();
    await headerPage.locator("main").click({ position: { x: 2, y: 2 } });
    assert.equal(await desktopMenu.getAttribute("open"), null);
    await desktopSummary.click();
    await headerPage.setViewportSize({ width: 1100, height: 900 });
    await headerPage.waitForFunction(() => [...document.querySelectorAll('header details[data-learning-header-menu="desktop"]')].every((menu) => !menu.open));
    const help = await headerPage.goto(`${baseURL}/${lang}/help`, { waitUntil: "domcontentloaded" });
    assert.equal(help.status(), 200);
    await headerPage.getByText(lang === "en" ? "A few concrete examples" : "ตัวอย่างที่เห็นภาพ", { exact: true }).waitFor();
    await headerPage.evaluate(() => document.fonts.ready);
    for (const width of [1366, 1024, 768, 390, 320]) {
      await headerPage.setViewportSize({ width, height: 900 });
      await headerPage.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const overflow = await headerPage.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      assert.ok(overflow <= 1, `/help ${lang} at ${width}: overflow ${overflow}`);
    }
    await headerContext.close();
  }
  const navigationContext = await browser.newContext();
  await navigationContext.route("**/api/auth/me", (route) => route.fulfill({ json: { user: null, admin: null, isAuthenticated: false } }));
  await navigationContext.addInitScript(() => localStorage.setItem("pdpa_consent_v1", JSON.stringify({ value: "reject", at: new Date().toISOString() })));
  const navigation = await navigationContext.newPage();
  const missing = await navigation.goto(`${baseURL}/learn/guides/does-not-exist`);
  assert.equal(missing.status(), 404);
  await navigation.getByRole("heading", { name: /ไม่พบบทเรียนนี้|Lesson not found/ }).waitFor();
  for (const width of [1440, 1024, 390]) {
    await navigation.setViewportSize({ width, height: 950 });
    // Realtime and other long-lived requests can keep the network busy after
    // the page is ready. The link assertions below are the actual readiness gate.
    await navigation.goto(`${baseURL}/`, { waitUntil: "domcontentloaded" });
    await navigation.locator('footer a[href$="/learn"]').waitFor();
    await navigation.locator('footer a[href$="/learn/retail"]').waitFor();
    await navigation.locator('footer a[href$="/learn/restaurant"]').waitFor();
    await navigation.locator('footer a[href$="/learn/board-game"]').waitFor();
    await navigation.locator('footer a[href$="/learn/pharmacy"]').waitFor();
    await navigation.locator('footer a[href$="/learn/inventory"]').waitFor();
    if (width >= 940) await navigation.locator('header nav a[href$="/learn"]').waitFor();
    else {
      // A click that lands before React hydrates the button is dropped and the menu never opens.
      await navigation.waitForFunction(() => {
        const button = document.querySelector("header button .anticon-more")?.closest("button");
        return button && Object.keys(button).some((key) => key.startsWith("__reactProps$"));
      });
      await navigation.locator('header button:has(.anticon-more)').click();
      await navigation.getByRole("menuitem", { name: /ศูนย์เรียนรู้|Learning center/ }).waitFor();
      await navigation.keyboard.press("Escape");
    }
    const size = await navigation.evaluate(() => ({ scroll: document.documentElement.scrollWidth, width: innerWidth }));
    assert.ok(size.scroll <= size.width + 1, `Public header overflow at ${width}`);
  }
  await navigationContext.close();
  assert.deepEqual(failures, []);
  console.log(`Learning center browser smoke passed. Screenshots: ${output}`);
} finally { await browser.close(); }
