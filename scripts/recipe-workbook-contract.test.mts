import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { RECIPE_WORKBOOK_MAX_CELLS, RECIPE_WORKBOOK_READ_OPTIONS, RecipeWorkbookFileError, evaluateRecipeWorkbook, readRecipeWorkbookCells } from "../apps/web/lib/bms/recipeWorkbook.ts";
import { recipeWorkbookIssueText } from "../apps/web/lib/bms/recipeWorkbookMessages.ts";
import { OWN, editOwnMenu, editedCells, type Edit } from "./testing/foodCostWorkbook.mts";

type Options = Parameters<typeof editedCells>[1];
const check = (edits: Record<string, Edit>, options?: Options) => evaluateRecipeWorkbook(editedCells(edits, options));
const found = (edits: Record<string, Edit>, options?: Options) => check(edits, options).issues.map((issue) => `${issue.level} ${issue.code} ${issue.cell}`);

test("each wrong input names its own cell and blocks the import", () => {
  const cases: Array<[Record<string, Edit>, string]> = [
    [{ A5: null }, "REQUIRED A5"], [{ B5: "   " }, "REQUIRED B5"], [{ C5: null }, "REQUIRED C5"], [{ D5: null }, "REQUIRED D5"], [{ G5: null }, "REQUIRED G5"], [{ H5: null }, "REQUIRED H5"],
    [{ D5: "80 กรัม" }, "NOT_A_NUMBER D5"], [{ D5: "80" }, "NUMBER_AS_TEXT D5"], [{ G5: "1,280.50" }, "NUMBER_AS_TEXT G5"],
    [{ D5: { f: "40*2", v: 80 } }, "FORMULA_IN_INPUT D5"], [{ G5: { error: "#DIV/0!" } }, "EXCEL_ERROR G5"],
    [{ A6: "DEMO-FC-SHRIMP" }, "SKU_DUPLICATE A6"], [{ A6: "DEMO-FC-FRIEDRICE" }, "SKU_IS_MENU A6"], [{ A6: 8850000000000001 }, "SKU_UNSAFE_NUMBER A6"], [{ A6: "x".repeat(65) }, "TEXT_TOO_LONG A6"],
    [{ C5: "กก." }, "UNIT_UNKNOWN C5"], [{ B24: "รวม" }, "VAT_MODE_UNKNOWN B24"],
    [{ D5: 0 }, "NOT_POSITIVE D5"], [{ D5: -1 }, "NOT_POSITIVE D5"], [{ G5: -5 }, "NEGATIVE G5"], [{ H5: 0 }, "NOT_POSITIVE H5"], [{ B23: 0 }, "NOT_POSITIVE B23"],
    [{ D6: 1.5 }, "QTY_NEEDS_WHOLE D6"], [{ B21: 1.5 }, "NOT_WHOLE B21"],
    [{ E5: 0 }, "YIELD_RANGE E5"], [{ E5: 101 }, "YIELD_RANGE E5"], [{ B22: 101 }, "PERCENT_RANGE B22"], [{ B22: -1 }, "PERCENT_RANGE B22"], [{ B25: 700 }, "PERCENT_RANGE B25"], [{ B26: 0 }, "PERCENT_RANGE B26"],
    [{ G5: 280.555 }, "TOO_MANY_DECIMALS G5"], [{ E5: 60.123 }, "TOO_MANY_DECIMALS E5"], [{ D5: 3_000_000_000 }, "TOO_LARGE D5"], [{ B23: 99_999_999 }, "TOO_LARGE B23"],
  ];
  for (const [edits, expected] of cases) {
    const result = check(edits);
    assert.deepEqual(result.issues.map((issue) => `${issue.code} ${issue.cell}`), [expected], JSON.stringify(edits));
    assert.equal(result.issues[0].level, "ERROR"); assert.equal(result.input, null);
  }
  assert.deepEqual(found(Object.fromEntries([5, 6, 7, 8].flatMap((row) => ["A", "B", "C", "D", "E", "G", "H"].map((column) => [`${column}${row}`, null])))), ["ERROR NO_INGREDIENTS A5"]);
});

test("every problem is reported at once, and an unused row is not a problem", () => {
  assert.deepEqual(found({ D5: "80 กรัม", E8: 180, H6: null, B23: null }), ["ERROR REQUIRED B23", "ERROR NOT_A_NUMBER D5", "ERROR REQUIRED H6", "ERROR YIELD_RANGE E8"]);
  // One stray cell makes the row count as started.
  assert.deepEqual(found({ G12: 40 }).map((line) => line.split(" ").at(-1)), ["A12", "B12", "C12", "D12", "H12"]);
  // A gap between ingredients is fine.
  const moved = check({ A8: null, B8: null, C8: null, D8: null, E8: null, G8: null, H8: null, A16: "V", B16: "ผัก", C16: "กรัม", D16: 40, E16: 80, G16: 50, H16: 1000 });
  assert.deepEqual(moved.issues, []); assert.deepEqual(moved.input!.ingredients.map((row) => row.row), [5, 6, 7, 16]);
});

test("suspicious but possible values only warn", () => {
  const warnings: Array<[Record<string, Edit>, string]> = [
    [{ E5: 0.6 }, "WARNING YIELD_LOOKS_LIKE_FRACTION E5"], [{ G5: 0 }, "WARNING COST_ZERO G5"], [{ G6: 45 }, "WARNING COST_ROUNDED G6"],
  ];
  for (const [edits, expected] of warnings) {
    const result = check(edits);
    assert.deepEqual(result.issues.map((issue) => `${issue.level} ${issue.code} ${issue.cell}`), [expected]); assert.ok(result.input);
  }
  assert.deepEqual(check({ G6: 45 }).issues[0].params, { exact: "0.045", stored: "0.05", percent: "+11.1" });
  assert.equal(check({ G6: 45 }).input!.ingredients[1].unitCost, 0.05);
  // Without VAT the rate is not used, so clearing it is not a mistake.
  assert.deepEqual(found({ B24: "ไม่มี VAT", B25: null }), []);
});

test("a result that disagrees is refused, and the advice depends on why", () => {
  assert.deepEqual(found({ I23: 25 }, { recalculate: false }), ["ERROR RESULT_OVERWRITTEN I23"]);
  assert.deepEqual(found({ F5: 80 }, { recalculate: false }), ["ERROR RESULT_OVERWRITTEN F5"]);
  // The inputs changed but the program that saved the file never recalculated.
  const stale = check({ B23: 159 }, { recalculate: false });
  assert.deepEqual(stale.issues.map((issue) => `${issue.code} ${issue.cell}`), ["RESULT_STALE I22", "RESULT_STALE I23"]);
  assert.deepEqual([stale.comparison.find((row) => row.cell === "I22")!.file, stale.comparison.find((row) => row.cell === "I22")!.bms], [129.91, 148.6]);
  assert.equal(stale.comparison.filter((row) => row.matches).length, 8);
});

test("the wrong file stops before any input is judged", () => {
  assert.throws(() => readRecipeWorkbookCells({ Sheets: { Sheet1: {} } }), (error) => error instanceof RecipeWorkbookFileError && error.code === "NOT_BMS_FILE");
  assert.deepEqual(found({ L1: "BMS-RECIPE-9", D5: "x" }), ["ERROR VERSION_UNSUPPORTED L1"]);
  assert.deepEqual(found({ L1: null }), ["ERROR VERSION_UNSUPPORTED L1"]);
  assert.deepEqual(found({ D4: "จำนวน", D5: "x" }), ["ERROR HEADER_CHANGED D4"]);
  assert.ok(editedCells().length <= RECIPE_WORKBOOK_MAX_CELLS);
});

test("any valid menu gives the same result in Excel and in BMS", () => {
  let seed = 20261230;
  const random = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const whole = (from: number, to: number) => from + Math.floor(random() * (to - from + 1)), cents = (from: number, to: number) => whole(from * 100, to * 100) / 100;
  for (let run = 0; run < 400; run++) {
    const edits: Record<string, Edit> = { B21: whole(1, 30), B22: random() < 0.2 ? 0 : cents(0, 15), B23: cents(1, 900), B24: random() < 0.3 ? "ไม่มี VAT" : "รวม VAT", B25: random() < 0.5 ? 7 : cents(0, 20), B26: cents(5, 100) };
    const count = whole(1, 12);
    for (let index = 0; index < 12; index++) {
      const row = 5 + index, on = index < count, trimmed = random() < 0.6;
      Object.assign(edits, { [`A${row}`]: on ? `I-${row}` : null, [`B${row}`]: on ? `วัตถุดิบ ${row}` : null, [`C${row}`]: on ? ["กรัม", "มิลลิลิตร", "ฟอง", "ชิ้น"][whole(0, 3)] : null,
        [`D${row}`]: on ? (trimmed ? cents(0.01, 800) : whole(1, 800)) : null, [`E${row}`]: on && trimmed ? cents(1.01, 100) : null, [`G${row}`]: on ? cents(0, 900) : null, [`H${row}`]: on ? cents(0.5, 1500) : null });
    }
    const { issues, comparison } = check(edits);
    assert.deepEqual(issues.filter((issue) => issue.level === "ERROR"), [], `run ${run}: ${JSON.stringify(edits)}`);
    assert.equal(comparison.length, count + 6);
  }
});

test("a quantity Excel turned into a date is refused, read the way the screen reads a file", () => {
  const XLSX = createRequire(new URL("../apps/web/package.json", import.meta.url))("xlsx");
  const book = editOwnMenu({});
  book.Sheets[OWN].D5 = { t: "n", v: 46024, z: "d-mmm" } as any;
  const read = XLSX.read(XLSX.write(book, { type: "buffer", bookType: "xlsx" }), { type: "buffer", ...RECIPE_WORKBOOK_READ_OPTIONS });
  const { issues } = evaluateRecipeWorkbook(readRecipeWorkbookCells(read));
  assert.deepEqual(issues.map((issue) => `${issue.code} ${issue.cell}`), ["NOT_A_NUMBER D5"]); assert.match(issues[0].found!, /Jan/);
});

test("the public guide shows mistakes exactly as the importer reports them", () => {
  const page = readFileSync(new URL("../apps/web/app/learn/RecipeFoodCostOverview.tsx", import.meta.url), "utf8");
  const shown = [...page.matchAll(/cell: "(\w+)", found: "([^"]+)", code: "(\w+)", params: \{ label: "([^"]+)" \}/g)].map(([, cell, found, code, label]) => [cell, found, code, label]);
  const { issues } = evaluateRecipeWorkbook(editedCells({ D5: "80 กรัม", E8: 180 }));
  assert.deepEqual(shown, issues.map((issue) => [issue.cell, issue.found, issue.code, issue.params.label]));
});

test("every issue code has a problem and a fix in both languages, with nothing left unfilled", () => {
  const source = readFileSync(new URL("../apps/web/lib/bms/recipeWorkbook.ts", import.meta.url), "utf8");
  const codes = [...source.slice(source.indexOf("RecipeWorkbookIssueCode ="), source.indexOf("export type RecipeWorkbookIssue =")).matchAll(/"([A-Z_]+)"/g)].map((match) => match[1]);
  assert.ok(codes.length > 35);
  for (const code of codes) for (const lang of ["th", "en"]) {
    const text = recipeWorkbookIssueText({ code: code as never, params: {} }, lang);
    assert.ok(text.fix && text.problem !== code, `${code} ${lang}`);
  }
  for (const edits of [{ D5: "x" }, { A6: "DEMO-FC-SHRIMP" }, { G6: 45 }, { E5: 0.6 }, { G5: 280.555 }, { C5: "กก." }, { D4: "z" }, { L1: "z" }] as Array<Record<string, Edit>>) {
    for (const issue of check(edits).issues) for (const lang of ["th", "en"]) {
      const { problem, fix } = recipeWorkbookIssueText(issue, lang);
      const raw = `${problem} ${fix}`; assert.doesNotMatch(raw, /[{}]|undefined| {2}|“”/, `${issue.code}: ${raw}`);
    }
  }
});
