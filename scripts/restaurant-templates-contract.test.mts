// Restaurant / café template catalogue: 65 entries in the agreed categories, live links point at
// real admin pages, and downloadable forms build as Excel (with formulas) and as PDF documents.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { RESTAURANT_TEMPLATES, TEMPLATE_CATEGORIES, findRestaurantTemplate } from "../apps/web/lib/bms/restaurantTemplates.ts";
import { asFormTemplate, buildTemplateReportDoc, buildTemplateWorkbook, TEMPLATE_BLANK_ROWS } from "../apps/web/lib/bms/restaurantTemplateExport.ts";

const XLSX = createRequire(new URL("../apps/web/package.json", import.meta.url))("xlsx");
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").split(/\r?\n/).map(l => l.replace(/^\s*\/\/.*$/, "")).join("\n");

test("65 templates split 8/8/10/9/5/5/4/6/10 with unique ids and bilingual text", () => {
  assert.equal(RESTAURANT_TEMPLATES.length, 65);
  for (const category of TEMPLATE_CATEGORIES)
    assert.equal(RESTAURANT_TEMPLATES.filter(t => t.category === category.id).length, category.expected, category.id);
  assert.deepEqual(TEMPLATE_CATEGORIES.map(c => c.expected), [8, 8, 10, 9, 5, 5, 4, 6, 10]);
  assert.equal(new Set(RESTAURANT_TEMPLATES.map(t => t.id)).size, 65);
  for (const t of RESTAURANT_TEMPLATES) {
    assert.match(t.id, /^[a-z0-9-]{3,60}$/);
    for (const value of [t.th, t.en, t.purpose.th, t.purpose.en]) assert.ok(value.trim().length >= 3, t.id);
    assert.match(t.th, /[\u0E00-\u0E7F]/, `${t.id} Thai title`);
  }
});

test("a template BMS already runs links to its live admin page instead of duplicating it", () => {
  const live = RESTAURANT_TEMPLATES.filter(t => t.kind === "LIVE");
  assert.ok(live.length >= 15);
  for (const t of live) {
    if (t.kind !== "LIVE") continue;
    assert.match(t.href, /^\/admin\/[a-z0-9-]+$/);
    assert.ok(existsSync(new URL(`../apps/web/app/(admin)${t.href}/page.tsx`, import.meta.url)), `${t.id} → ${t.href}`);
  }
  assert.equal(asFormTemplate(findRestaurantTemplate("st-stock-count")), null);
});

test("forms have consistent columns, examples and formulas that reference real columns", () => {
  for (const t of RESTAURANT_TEMPLATES) {
    if (t.kind !== "FORM") continue;
    assert.ok(t.columns.length >= 3, t.id);
    assert.equal(new Set(t.columns.map(c => c.key)).size, t.columns.length, `${t.id} keys`);
    assert.ok(t.examples.length >= 1, `${t.id} example`);
    for (const row of t.examples) assert.equal(row.length, t.columns.length, `${t.id} example width`);
    const last = String.fromCharCode(64 + t.columns.length);
    for (const column of t.columns.filter(c => c.formula)) {
      assert.match(column.formula!, /\{r\}/, `${t.id}.${column.key}`);
      for (const ref of column.formula!.match(/\b([A-Z])\{r\}/g) ?? []) assert.ok(ref[0] <= last, `${t.id}.${column.key} ${ref}`);
    }
  }
});

test("buffet forms: every worked example equals what its own Excel formula gives", () => {
  const forms = RESTAURANT_TEMPLATES.filter(t => t.category === "BUFFET");
  assert.equal(forms.length, 10);
  for (const t of forms) {
    assert.ok(t.kind === "FORM" && t.note && /\/admin\/buffet/.test(t.note.en) && /\/admin\/buffet/.test(t.note.th), t.id);
    if (t.kind !== "FORM") continue;
    for (const row of t.examples) t.columns.forEach((column, i) => {
      if (!column.formula) return;
      // Small Excel subset: IFERROR(x,""), IF(a,b,c), ROUNDUP(x,0) and arithmetic over this row.
      const js = column.formula.replace(/\b([A-Z])\{r\}/g, (_, l) => `v(${l.charCodeAt(0) - 65})`);
      const v = (n: number) => typeof row[n] === "number" ? row[n] as number : 0;
      const value = new Function("v", "IFERROR", "IF", "ROUNDUP", `return ${js}`)(v, (x: number, other: unknown) => Number.isFinite(x) ? x : other, (a: boolean, b: unknown, c: unknown) => a ? b : c, (x: number) => Math.ceil(x - 1e-9));
      assert.ok(typeof value === "number" && Math.abs(value - Number(row[i])) < 0.006, `${t.id}.${column.key}: ${value} vs ${row[i]}`);
    });
  }
});

test("Excel download has a blank form with live formulas and a worked example", () => {
  const t = asFormTemplate(findRestaurantTemplate("fb-daily-food-cost"))!;
  const wb = XLSX.read(buildTemplateWorkbook(t, "en"), { type: "buffer", cellFormula: true });
  assert.deepEqual(wb.SheetNames, ["Form", "Example"]);
  const form = wb.Sheets.Form;
  const rows = XLSX.utils.sheet_to_json(form, { header: 1, blankrows: true });
  const headerIndex = rows.findIndex((r: any[]) => r[0] === "Date");
  assert.ok(headerIndex > 0);
  const firstData = headerIndex + 2;
  assert.equal(form[`F${firstData}`].f, `C${firstData}+D${firstData}-E${firstData}`);
  assert.equal(form[`F${firstData + TEMPLATE_BLANK_ROWS - 1}`].f, `C${firstData + TEMPLATE_BLANK_ROWS - 1}+D${firstData + TEMPLATE_BLANK_ROWS - 1}-E${firstData + TEMPLATE_BLANK_ROWS - 1}`);
  const example = wb.Sheets.Example;
  assert.equal(example[`G${firstData}`].v, 35);
  const th = XLSX.read(buildTemplateWorkbook(t, "th"), { type: "buffer" });
  assert.deepEqual(th.SheetNames, ["แบบฟอร์ม", "ตัวอย่าง"]);
});

test("every form builds in both languages and the PDF document carries its limits", () => {
  for (const t of RESTAURANT_TEMPLATES) {
    const form = asFormTemplate(t);
    if (!form) continue;
    for (const lang of ["th", "en"] as const) {
      assert.ok(buildTemplateWorkbook(form, lang).length > 1000, `${t.id} ${lang}`);
      const doc = buildTemplateReportDoc(form, lang);
      assert.equal(doc.sheets.length, 2);
      assert.ok(doc.sheets[1].includeWhenEmpty);
      assert.match(doc.meta.at(-1)!.value, lang === "en" ? /not proof/ : /ไม่ใช่หลักฐาน/);
    }
  }
});

test("download route needs report.view, serves only static forms, and never caches", () => {
  const route = strip(readFileSync(new URL("../apps/web/app/api/bms/restaurant-templates/[id]/route.ts", import.meta.url), "utf8"));
  assert.match(route, /authorizeAdminRoute\("report\.view"\)/);
  assert.match(route, /asFormTemplate\(findRestaurantTemplate\(id\)\)/);
  assert.match(route, /"Cache-Control": "private, no-store"/);
  assert.equal(/\bquery\(|getClient\(/.test(route), false);
  const nav = readFileSync(new URL("../apps/web/lib/bms/adminNavigation.ts", import.meta.url), "utf8");
  assert.match(nav, /\/admin\/restaurant-templates/);
});

test("an empty expiry row stays empty instead of showing thousands of days overdue", () => {
  const form = asFormTemplate(RESTAURANT_TEMPLATES.find((t) => t.id === "st-fefo-expiry"))!;
  assert.equal(form.columns.find((column) => column.key === "days")!.formula, 'IF(C{r}="","",IFERROR(C{r}-TODAY(),""))');
});
