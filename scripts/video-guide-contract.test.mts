import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../apps/web");
const read = (file: string) => readFileSync(path.join(web, file), "utf8");
const { renderVideoGuide } = await import("../apps/web/lib/bms/videoGuide.ts");
const recipeWorkbook = await import("../apps/web/lib/bms/recipeWorkbook.ts");
const XLSX = createRequire(path.join(web, "package.json"))("xlsx");

async function render(theme?: string) {
  const before = process.cwd();
  process.chdir(web); // The Web server runs from apps/web.
  try { return await renderVideoGuide(theme); } finally { process.chdir(before); }
}

test("the storyboard runs under its own strict policy and asks no other host for anything", async () => {
  const { html, headers } = await render();
  const csp = headers["Content-Security-Policy"];
  const nonce = csp.match(/script-src 'nonce-([^']+)'/)?.[1];
  assert.ok(nonce);
  assert.deepEqual(html.match(/<script\b[^>]*>/g), [`<script nonce="${nonce}">`], "one script, carrying the nonce");
  assert.doesNotMatch(csp, /script-src[^;]*unsafe|https?:|\*/);
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /frame-ancestors 'self'/);
  assert.equal(headers["Cache-Control"], "private, no-store");
  assert.doesNotMatch(html, /<link\b|@import|url\(\s*["']?https?:|\ssrc=["']?https?:/i, "no request the policy would block");
  assert.doesNotMatch(html, /\son[a-z]+\s*=\s*["']/i, "inline handlers would be blocked");
  assert.notEqual((await render()).headers["Content-Security-Policy"], csp, "a nonce is never reused");
});

test("only a known theme value reaches the document", async () => {
  assert.match((await render("dark")).html, /<html lang="th" data-theme="dark">/);
  assert.match((await render('"><script>alert(1)</script>')).html, /<html lang="th">/);
});

test("the page and its content both require a verified platform admin", () => {
  assert.match(read("app/(admin)/admin/video-guide/layout.tsx"), /await requirePlatformAdminPage\(\);\s*return children/);
  const route = read("app/api/admin/video-guide/route.ts");
  const guard = route.indexOf("await authorizePlatformAdminRoute()");
  const refuse = route.indexOf("if (!auth.ok) return");
  const send = route.indexOf("await renderVideoGuide(");
  assert.ok(guard > 0 && guard < refuse && refuse < send);
});

type FlowBox = [scene: number, label: string, value: string, key?: 1];

/** The clips and set-up tasks as the page's own script builds them. */
function guideData() {
  const source = read("content/video-guide.html").replace(/\r\n/g, "\n");
  const part = (from: string, to: string) => {
    const start = source.indexOf(from), end = source.indexOf(to, start);
    assert.ok(start > 0 && end > start, `${from} is in the page`);
    return source.slice(start, end);
  };
  const script = part("const C=[", "\nconst I=") + "\nconst FIRST=[];\n" + part("const PA=[", "/* ---------- จับคู่งานเตรียมกับคลิป")
    + part("const SERIES=", "const fbox=");
  return new Function(`${script}\nreturn { clips: C, rounds: PH, series: SERIES, flows: FLOW, recipes: [RC, RC2] };`)() as {
    recipes: [name: string, quantity: number, unit: string, price: number][][];
    series: [number, string, string][];
    flows: Record<string, { lanes: FlowBox[][]; end?: FlowBox[]; iff?: [string, FlowBox[], 1?] }>;
    clips: { t: string; f: [string, string, string, [string, string, { k?: string[]; v?: string }?][], Record<string, string>][] }[];
    rounds: { i: { t: string; a: any[] }[] }[];
  };
}

test("every scene says where to be, what to press and how to frame it", () => {
  const { clips } = guideData();
  assert.equal(clips.length, 42);
  clips.forEach((clip, index) => clip.f.forEach((scene, at) => {
    const name = `clip ${index + 1} scene ${at + 1}`;
    for (const field of ["at", "from", "cam"]) assert.ok(scene[4][field]?.trim(), `${name} has ${field}`);
    for (const [act, say, detail] of scene[3]) {
      assert.ok(act && say, `${name} has an action and a line to say`);
      assert.ok(detail?.k?.length, `${name} lists what to press`);
      for (const pair of detail.v?.split("|") ?? []) assert.match(pair, /^[^=]+=.+$/, `${name} value "${pair}"`);
    }
  }));
});

test("every set-up task says where, who and how to know it worked", () => {
  const tasks = guideData().rounds.flatMap((round) => round.i).filter((item) => item.t === "T").map((item) => item.a);
  assert.equal(new Set(tasks.map((task) => task[0])).size, tasks.length, "a tick belongs to one task");
  for (const [id, , , steps, see, care, more] of tasks) {
    assert.ok(steps.length, `${id} has steps`);
    assert.ok(more?.at && more?.who && more?.why, `${id} says where, who and why`);
    assert.ok(see || care, `${id} says what to see or avoid`);
  }
});

test("every page the guide sends people to exists", () => {
  const pages = new Set(read("content/video-guide.html").match(/\/(?:admin|pos|shop-signup)(?:\/[a-z][a-z0-9-]*)*/g));
  assert.ok(pages.size > 20);
  const groups = ["(admin)", "(pos)", "(main)", "(auth)", "(kiosk)", "."];
  const missing = [...pages].filter((page) => !groups.some((group) => existsSync(path.join(web, "app", group, page, "page.tsx"))));
  assert.deepEqual(missing, []);
});

test("the two Excel files of clip 39 still give what its script says", () => {
  const check = (file: string) => recipeWorkbook.evaluateRecipeWorkbook(recipeWorkbook.readRecipeWorkbookCells(
    XLSX.read(readFileSync(path.join(web, file)), recipeWorkbook.RECIPE_WORKBOOK_READ_OPTIONS)));
  const wrong = check("../../docs/business/demo-shop/4-recipe-with-errors.xlsx");
  assert.deepEqual(wrong.issues.map((issue) => [issue.level, issue.cell, issue.found]),
    [["ERROR", "B23", null], ["ERROR", "D5", "80 กรัม"], ["ERROR", "H6", null], ["ERROR", "E8", "180"]]);
  const right = check("public/guides/recipe-food-cost/bms-food-cost-workbook-th.xlsx");
  assert.deepEqual(right.issues, []);
  assert.equal(right.comparison.filter((row) => row.matches).length, 10);
  const shown = (metric: string) => right.comparison.find((row) => row.metric === metric)?.bms;
  assert.deepEqual(["INGREDIENTS", "Q_FACTOR", "FOOD_COST", "FOOD_COST_PERCENT", "TARGET_PRICE"].map(shown), [48.52, 2.43, 50.95, 39.22, 155.77]);
  const clip = JSON.stringify(guideData().clips[38]);
  for (const value of ["พบ 4 จุดที่ต้องแก้", "ตรงกันครบ 10 บรรทัด", "50.95", "39.22", "155.77"]) assert.ok(clip.includes(value), value);
});

test("the food cost diagrams show the figures of their own script", () => {
  const { clips, flows, series } = guideData();
  assert.deepEqual(Object.keys(flows).map(Number), [20, 21, 22, 23, 39, 40, 41, 42]);
  assert.deepEqual(series.map((item) => item[0]), [40, 41, 20, 21, 22, 23, 39, 42]);
  const numbers = (text: string) => text.replace(/,/g, "").match(/\d+(?:\.\d+)?/g)?.map(Number) ?? [];
  // Steps the presenter does not say aloud; each is worked out again here.
  const cents = (value: number) => Math.round(value * 100) / 100;
  const worked: Record<string, number[]> = { 23: [cents(139 / 1.07), cents(179 / 1.07), cents(56.79 + 53.7 + 5)], 40: [cents(50.95 + 5.84)] };
  assert.deepEqual(worked[23], [129.91, 167.29, 115.49]);
  assert.equal(cents(139 / 1.07 - 56.79), 73.12);
  assert.equal(cents(179 / 1.07 - 115.49), 51.8);
  assert.deepEqual(worked[40], [56.79]);
  assert.equal(cents(139 - cents(139 - 139 / 1.07) - 50.95 - 5.84), 73.12);
  // Clip 41: price on the bill ÷ quantity. Clip 42: one plate sold, then dearer shrimp averaged in.
  assert.deepEqual([280 / 1000, 1000 / 25000, 135 / 30, 50 / 1000], [0.28, 0.04, 4.5, 0.05]);
  assert.equal(cents(139 / 1.07 - 48.52), 81.39);
  assert.equal(cents(81.39 - 2.43 - 5.84), 73.12);
  const average = (1000 * 0.28 + 1000 * 0.32) / 2000;
  assert.deepEqual([cents(average), cents(134 * average), cents(134 * average + 11)], [0.3, 40.2, 51.2]);
  for (const [clip, flow] of Object.entries(flows)) {
    const script = clips[Number(clip) - 1];
    const known = new Set([...numbers(JSON.stringify(script)), ...(worked[clip] ?? [])]);
    const boxes = [...flow.lanes.flat(), ...(flow.end ?? []), ...(flow.iff?.[1] ?? [])];
    assert.ok(boxes.some((box) => box[3]), `clip ${clip} marks its result`);
    for (const [scene, label, value] of boxes) {
      assert.ok(script.f[scene - 1], `clip ${clip} has scene ${scene}`);
      for (const figure of numbers(`${label} ${value}`)) assert.ok(known.has(figure), `clip ${clip} scene ${scene}: ${figure} is in the script`);
    }
    const result = series.find((item) => item[0] === Number(clip))![2];
    for (const figure of numbers(result)) assert.ok(known.has(figure), `clip ${clip} result ${figure}`);
  }
});

test("the two example recipes add up, and the spare one stays out of the shop", () => {
  const { recipes, rounds } = guideData();
  const total = (rows: (typeof recipes)[number]) => rows.reduce((sum, row) => sum + Math.round(row[1] * row[3] * 100), 0) / 100;
  assert.deepEqual(recipes.map(total), [48.52, 56.8]);
  assert.equal(recipes[0][0][3], recipes[1][0][3], "both use the same shrimp price");
  const steps = JSON.stringify(rounds.flatMap((round) => round.i).filter((item) => item.t === "T"));
  assert.ok(!steps.includes("เห็ดฟาง"), "no set-up task asks for the spare recipe");
});
