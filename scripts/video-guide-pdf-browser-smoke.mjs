// Export PDF on the video guide: the real page and its real policy, inside a frame as in Admin. No backend.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const output = path.join(root, '.test-output/video-guide-pdf-browser');
await mkdir(output, { recursive: true });
const { chromium } = await import(process.env.BMS_PLAYWRIGHT_MODULE
  || new URL('../apps/web/node_modules/playwright/index.mjs', import.meta.url).href);
const { renderVideoGuide } = await import('../apps/web/lib/bms/videoGuide.ts');
process.chdir(path.join(root, 'apps/web')); // The Web server reads the page from here.

const ALL = 42;
const TITLE = 'สตอรี่บอร์ดและเตรียมร้าน BMS POS+';
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  for (const { name, width, height, theme } of [
    { name: 'desktop', width: 1280, height: 900, theme: 'dark' },
    { name: 'mobile', width: 390, height: 760, theme: 'light' },
  ]) {
    const context = await browser.newContext({ viewport: { width, height } });
    const errors = [];
    await context.route('**/*', async route => {
      if (new URL(route.request().url()).pathname !== '/guide') {
        return route.fulfill({ contentType: 'text/html', body: `<!DOCTYPE html><title>Admin</title>
          <body style="margin:0"><iframe src="/guide#clip-2" style="border:0;width:100%;height:100vh"></iframe>` });
      }
      const { html, headers } = await renderVideoGuide(theme);
      return route.fulfill({ body: html, headers });
    });
    // Look at the document at the moment the print window would open, then finish as the browser does.
    await context.addInitScript(() => {
      window.print = () => {
        const paper = document.getElementById('paper');
        window.last = {
          titles: [document.title, parent.document.title],
          html: paper.innerHTML,
          clips: [...paper.querySelectorAll('.pc h1')].map(x => x.textContent),
          exporting: document.documentElement.classList.contains('exporting'),
          pageRules: [...document.styleSheets].at(-1).cssRules.length,
        };
        if (!window.keepPaper) window.dispatchEvent(new Event('afterprint'));
      };
    });
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    await page.goto('http://guide.test/');
    const guide = page.frameLocator('iframe');
    const frame = page.frames()[1];
    const open = () => guide.locator('[data-pdf]').click();
    const choose = async (kind, scope) => {
      await guide.locator(`#pdf [value="${kind}"]`).check();
      await guide.locator(`#pdf [value="${scope}"]`).check();
    };
    const save = async () => {
      await guide.locator('#pdfgo').click();
      return frame.evaluate(() => window.last);
    };

    await open();
    assert.equal(await guide.locator('#pdf [value="full"]').isChecked(), true, 'the script tab starts on the full script');
    assert.equal(await guide.locator('#pdfn').textContent(), 'คลิป-02-บทถ่ายเต็ม.pdf');
    assert.equal(await frame.evaluate(() => document.documentElement.scrollWidth <= innerWidth
      && document.getElementById('pdf').scrollWidth <= document.getElementById('pdf').clientWidth), true, `${name}: nothing runs off the side`);
    await guide.locator('#pdfgo').scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(output, `dialog-${name}.png`) });
    await guide.getByRole('button', { name: 'ยกเลิก' }).click();
    assert.equal(await guide.locator('#pdf').isVisible(), false);
    assert.equal(await frame.evaluate(() => window.last), undefined, 'cancel prints nothing');

    for (const [kind, label] of [['full', 'บทถ่ายเต็ม'], ['talk', 'บทพูด'], ['prep', 'เตรียมร้าน']]) {
      for (const [scope, file, clips] of [['one', 'คลิป-02', 1], ['round', 'รอบ-1', 4], ['all', 'ทุกคลิป', ALL]]) {
        const at = `${name} ${kind} ${scope}`;
        await open();
        await choose(kind, scope);
        assert.equal(await guide.locator('#pdfs').isVisible(), kind === 'full', `${at}: sketches are a full-script choice`);
        const result = await save();
        assert.deepEqual(result.titles, [`${file}-${label}`, `${file}-${label}`], `${at}: file name`);
        assert.equal(result.clips.filter(title => /^\d+\. /.test(title)).length, clips, `${at}: clips`);
        assert.equal(result.exporting, true);
        assert.ok(result.pageRules > clips, `${at}: page rules were accepted`);
        assert.doesNotMatch(result.html, /undefined|NaN|\[object/, `${at}: no missing value`);
        assert.equal(await page.title(), 'Admin', `${at}: the Admin title comes back`);
        assert.equal(await frame.evaluate(() => document.title + document.getElementById('paper').innerHTML), TITLE, `${at}: the page is as before`);
        if (scope === 'round') assert.deepEqual(result.clips.filter(t => /^\d/.test(t)).map(t => parseInt(t, 10)), [2, 3, 4, 5], 'filming order');
      }
    }

    // A scene shows what to do and say; how to press and frame it stays one press away, for one scene or all of them.
    const details = guide.locator('#scenes details');
    const opened = () => guide.locator('#scenes details[open]').count();
    assert.equal(await details.count(), await guide.locator('#scenes > li').count());
    assert.equal(await opened(), 0, `${name}: details start closed`);
    await guide.getByRole('button', { name: 'เปิดวิธีกดทุกฉาก' }).click();
    assert.equal(await opened(), await details.count());
    await guide.getByRole('button', { name: 'เปิดวิธีกดทุกฉาก' }).click();
    assert.equal(await opened(), 0);
    await frame.evaluate(() => localStorage.clear());

    // Everything said on screen is on paper, and a job shared by several clips is printed once.
    const said = await frame.evaluate(() => [...document.querySelectorAll('#scenes .say')].map(x => x.textContent));
    assert.ok(said.length > 8);
    for (const kind of ['full', 'talk']) {
      await open();
      await choose(kind, 'one');
      const { html } = await save();
      const text = await frame.evaluate(value => { const d = document.createElement('div'); d.innerHTML = value; return d.textContent; }, html);
      for (const line of said) assert.ok(text.includes(line), `${kind} has "${line}"`);
    }
    await open();
    await choose('prep', 'all');
    const jobs = [...(await save()).html.matchAll(/class="job"><div class="line"><h3>(.*?)<\/h3>/g)].map(m => m[1]);
    assert.equal(new Set(jobs).size, jobs.length, 'no job is printed twice');
    assert.equal(jobs.length, 78, 'every job except the four that follow filming');

    await open();
    await guide.locator('#pdf [name="sketch"]').uncheck();
    assert.doesNotMatch((await save()).html, /class="f"/, 'sketches can be left out');

    // What the printer gets: the paper only, in light colours, with nothing cut at the side.
    await frame.evaluate(() => { window.keepPaper = true; });
    for (const kind of ['full', 'talk', 'prep']) {
      await open();
      await choose(kind, 'all');
      await save();
      await page.emulateMedia({ media: 'print' });
      await page.setViewportSize({ width: 696, height: 900 }); // A4 minus the margins.
      const seen = await frame.evaluate(() => ({
        others: [...document.body.children].filter(x => x.id !== 'paper' && x.getClientRects().length).length,
        ink: getComputedStyle(document.getElementById('paper')).color,
        sheet: getComputedStyle(document.body).backgroundColor,
        cut: [...document.querySelectorAll('#paper *')].filter(x => !x.closest('.f') && x.clientWidth && getComputedStyle(x).display !== 'inline'
          && x.scrollWidth > x.clientWidth + 1).map(x => x.textContent.slice(0, 60)),
      }));
      assert.deepEqual(seen, { others: 0, ink: 'rgb(28, 22, 21)', sheet: 'rgb(255, 255, 255)', cut: [] }, `${name} ${kind}`);
      await page.emulateMedia({ media: null });
      await page.setViewportSize({ width, height });
      await frame.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    }

    // The set-up tab opens the same window on its own kind, and choosing never touches the saved ticks.
    await frame.evaluate(() => { location.hash = '#clip-7-prep'; });
    await open();
    assert.equal(await guide.locator('#pdf [value="prep"]').isChecked(), true);
    assert.equal(await guide.locator('#pdfn').textContent(), 'คลิป-07-เตรียมร้าน.pdf');
    await page.keyboard.press('Escape');
    assert.equal(await guide.locator('#pdf').isVisible(), false);
    assert.equal(await frame.evaluate(() => localStorage.length), 0);

    // The food cost clips start with a diagram; a box goes to its scene, and the full script prints it.
    for (const clip of [20, 21, 22, 23, 39, 40, 41, 42]) {
      await frame.evaluate(n => { location.hash = `#clip-${n}`; }, clip);
      assert.equal(await guide.locator('.series [aria-current]').getAttribute('href'), `#clip-${clip}`);
      const boxes = guide.locator('#board [data-scene]');
      const shown = await boxes.evaluateAll(all => all.map(x => x.textContent));
      const scene = Number(await boxes.last().getAttribute('data-scene'));
      await boxes.last().click();
      const top = await guide.locator('#scenes > li').nth(scene - 1).evaluate(x => x.getBoundingClientRect().top);
      assert.ok(top >= 0 && top < 40, `${name}: clip ${clip} box goes to scene ${scene}`);
      await open();
      await choose('full', 'one');
      const { html } = await save();
      const printed = await frame.evaluate(value => {
        const d = document.createElement('div');
        d.innerHTML = value;
        return [[...d.querySelectorAll('.flow .fb')].map(x => x.textContent), d.querySelectorAll('.flow button').length];
      }, html);
      assert.deepEqual(printed, [shown, 0], `${name}: clip ${clip} prints its diagram`);
    }
    await frame.evaluate(() => { location.hash = '#clip-19'; });
    assert.equal(await guide.locator('#board .flow').count(), 0, `${name}: other clips have no diagram`);
    await frame.evaluate(() => { location.hash = '#clip-7-prep'; });

    // Both example recipes show their total without a sideways scroll.
    await frame.evaluate(() => { location.hash = '#clip-20-prep'; });
    const recipes = await guide.locator('.tb').filter({ hasText: 'ดูตาราง: สูตร' }).evaluateAll(rows => rows.map(row => {
      row.open = true;
      const last = [...row.querySelectorAll('td')].pop();
      return [last.textContent, last.getBoundingClientRect().right <= innerWidth];
    }));
    assert.deepEqual(recipes, [['48.52 บาท', true], ['56.80 บาท', true]], `${name}: recipe totals are in view`);
    await frame.evaluate(() => { location.hash = '#clip-7-prep'; });

    // The set-up list opens one job at a time: the first one not done, then the next after a tick.
    const jobsOpen = () => guide.locator('.prep > .task').evaluateAll(rows => rows.flatMap((row, i) => row.querySelector('details').open ? [i] : []));
    assert.deepEqual(await jobsOpen(), [0], `${name}: the first job is open`);
    await guide.locator('.prep > .task input').first().check();
    assert.deepEqual(await jobsOpen(), [1], `${name}: a tick closes it and opens the next`);
    assert.equal(await frame.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('bms-demo-prep'))).length), 1, 'the tick is saved');
    await frame.evaluate(() => { location.hash = '#clip-8-prep'; });
    await frame.evaluate(() => { location.hash = '#clip-7-prep'; });
    assert.deepEqual(await jobsOpen(), [1], `${name}: coming back continues from there`);
    // Fonts differ by machine, so the same check runs again with wider letters.
    for (const spacing of ['', '.1em']) {
      const wide = await frame.evaluate(async ([all, spacing]) => {
        const found = [];
        document.body.style.letterSpacing = spacing;
        for (let n = 1; n <= all; n += 1) for (const tab of ['', '-prep']) {
          location.hash = `#clip-${n}${tab}`;
          await new Promise(resolve => { setTimeout(resolve, 20); });
          document.querySelectorAll('#board details').forEach(x => { x.open = true; });
          if (document.documentElement.scrollWidth > innerWidth) found.push(n + tab);
        }
        document.body.style.letterSpacing = '';
        return found;
      }, [ALL, spacing]);
      assert.deepEqual(wide, [], `${name}: no clip runs off the side${spacing && ' with wider letters'}`);
    }
    assert.deepEqual(errors, [], `${name}: no script or policy error`);
    await context.close();
  }
  console.log('Video guide PDF export browser smoke passed');
} finally {
  await browser.close();
}
