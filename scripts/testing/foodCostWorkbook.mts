import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { readRecipeWorkbookCells } from "../../apps/web/lib/bms/recipeWorkbook.ts";
import { FOOD_COST_WORKBOOK } from "../../apps/web/lib/learning/downloads.ts";

const XLSX = createRequire(new URL("../../apps/web/package.json", import.meta.url))("xlsx");
export const TASK = "1 โจทย์", WORK = "2 คิดมือ", KEY = "3 เฉลย", OWN = "4 เมนูของคุณ";
type Cell = { v?: unknown; f?: string; t?: string };
type Sheet = Record<string, Cell>;
export type Workbook = { SheetNames: string[]; Sheets: Record<string, Sheet> } & Record<string, any>;

/** The committed download, read the way the product import modal reads it. */
export const foodCostWorkbook = (emptyFormulas = false): any => XLSX.read(readFileSync(new URL(`../../apps/web/public${FOOD_COST_WORKBOOK}`, import.meta.url)),
  { type: "buffer", cellDates: true, cellNF: true, cellFormula: true, sheetStubs: emptyFormulas }) as Workbook;

function table(book: Workbook, first: string) {
  const sheet = book.Sheets[TASK];
  const start = Number(Object.keys(sheet).find((ref) => ref.startsWith("A") && sheet[ref].v === first)!.slice(1));
  const rows: number[] = [];
  for (let row = start; sheet[`A${row}`]?.v && sheet[`C${row}`]?.v != null; row++) rows.push(row);
  return { sheet, rows };
}
export function taskItems(book: Workbook) {
  const { sheet, rows } = table(book, "DEMO-FC-SHRIMP");
  return rows.map((row) => ({ sku: String(sheet[`A${row}`].v), usable: Number(sheet[`D${row}`].v),
    yieldPercent: typeof sheet[`E${row}`].v === "number" ? Number(sheet[`E${row}`].v) : null, cost: Number(sheet[`F${row}`].v) }));
}
export function givens(book: Workbook): Record<string, number> {
  const { sheet, rows } = table(book, "Q-Factor");
  return Object.fromEntries(rows.map((row) => [String(sheet[`A${row}`].v), Number(sheet[`C${row}`].v)]));
}
export function receipts(book: Workbook) {
  const sheet = book.Sheets[TASK];
  const heading = Number(Object.keys(sheet).find((ref) => ref.startsWith("C") && sheet[ref].v === "จำนวนรับ")!.slice(1));
  const rows = [];
  for (let row = heading + 1; typeof sheet[`C${row}`]?.v === "number"; row++) {
    rows.push({ sku: String(sheet[`A${row}`].v), qty: Number(sheet[`C${row}`].v), cost: Number(sheet[`D${row}`].v) });
  }
  return rows;
}
/** Question number → answer. */
export function answers(book: Workbook): Record<number, number> {
  const sheet = book.Sheets[KEY];
  return Object.fromEntries(Object.keys(sheet).filter((ref) => /^A\d+$/.test(ref) && typeof sheet[ref].v === "number")
    .map((ref) => [Number(sheet[ref].v), Number(sheet[`D${ref.slice(1)}`].v)]));
}
export const formulasOf = (sheet: Sheet) => Object.keys(sheet).filter((ref) => sheet[ref]?.f);

/** Just the Excel this workbook uses. An unknown function throws instead of passing. */
export function evaluateFormulas(book: Workbook, only: string[] = book.SheetNames) {
  const cache = new Map<string, unknown>();
  const precise = (x: number) => Number(x.toPrecision(15));
  const flat = (values: unknown[]) => values.flat() as unknown[];
  const fn = {
    ROUND: (x: number, n: number) => Math.sign(x) * Math.floor(precise(Math.abs(x) * 10 ** n) + 0.5) / 10 ** n,
    ROUNDUP: (x: number, n: number) => Math.sign(x) * Math.ceil(precise(Math.abs(x) * 10 ** n)) / 10 ** n,
    SUM: (...values: unknown[]) => flat(values).reduce((sum: number, value) => sum + (typeof value === "number" ? value : 0), 0),
    N: (value: unknown) => typeof value === "number" ? value : 0,
    ABS: Math.abs, IF: (test: boolean, yes: unknown, no: unknown) => test ? yes : no, OR: (...tests: boolean[]) => tests.some(Boolean), AND: (...tests: boolean[]) => tests.every(Boolean), MAX: Math.max,
    ISNUMBER: (value: unknown) => typeof value === "number",
    COUNTIF: (range: unknown[], wanted: unknown) => range.filter((value) => value === wanted).length,
  };
  const read = (sheet: string, ref: string): unknown => {
    const id = `${sheet}!${ref}`;
    if (!cache.has(id)) {
      const cell = book.Sheets[sheet][ref];
      cache.set(id, cell?.f ? run(sheet, cell.f) : cell?.v ?? "");
    }
    return cache.get(id);
  };
  const range = (sheet: string, from: string, to: string) => {
    const [a, b] = [XLSX.utils.decode_cell(from), XLSX.utils.decode_cell(to)], values = [];
    for (let r = a.r; r <= b.r; r++) for (let c = a.c; c <= b.c; c++) values.push(read(sheet, XLSX.utils.encode_cell({ r, c })));
    return values;
  };
  function run(sheet: string, formula: string): unknown {
    const code = formula.replace(/"[^"]*"|(?:'([^']+)'!)?\$?([A-Z]{1,2})\$?(\d+)(?::\$?([A-Z]{1,2})\$?(\d+))?|<>|<=|>=|=|&|[A-Z]+(?=\()/g,
      (token, other, column, row, endColumn, endRow) => {
        if (token.startsWith('"')) return token;
        if (column) return endColumn ? `range(${JSON.stringify(other ?? sheet)},"${column}${row}","${endColumn}${endRow}")` : `read(${JSON.stringify(other ?? sheet)},"${column}${row}")`;
        return ({ "<>": "!==", "=": "===", "&": "+", "<=": "<=", ">=": ">=" } as Record<string, string>)[token] ?? `fn.${token}`;
      });
    return new Function("fn", "read", "range", `return (${code});`)(fn, read, range);
  }
  return only.flatMap((name: string) => formulasOf(book.Sheets[name]).map((ref) => ({ ref: `${name}!${ref}`, stored: book.Sheets[name][ref].v ?? "", computed: read(name, ref) })));
}

export type Edit = string | number | null | { f: string; v?: unknown } | { error: string };
/** Type into the importable sheet. `recalculate: false` is a program that saved without calculating. */
export function editOwnMenu(edits: Record<string, Edit>, { recalculate = true, book = foodCostWorkbook(true) as Workbook } = {}) {
  const sheet = book.Sheets[OWN];
  for (const [ref, value] of Object.entries(edits)) {
    if (value === null) delete sheet[ref];
    else if (typeof value === "object") sheet[ref] = "error" in value ? { t: "e", v: 0x07, w: value.error } as Cell : { t: "n", f: value.f, v: value.v ?? 1 };
    else sheet[ref] = { t: typeof value === "number" ? "n" : "s", v: value };
  }
  if (recalculate) for (const { ref, computed } of evaluateFormulas(book, [OWN])) {
    const cell = sheet[ref.split("!")[1]];
    if (typeof computed === "number" && !Number.isFinite(computed)) Object.assign(cell, { t: "e", v: 0x07, w: "#DIV/0!" });
    else Object.assign(cell, { t: typeof computed === "number" ? "n" : "s", v: computed });
  }
  return book;
}
export const editedCells = (edits: Record<string, Edit> = {}, options: Parameters<typeof editOwnMenu>[1] = {}) => readRecipeWorkbookCells(editOwnMenu(edits, options));
