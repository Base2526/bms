import { calculateRecipeCostEstimate } from "./recipeCosting";
import { positiveBaseQuantity, stockQtyForUsable, validYieldPercent, recipeSaleStep } from "./recipeDefinition";
import { calculatePricePlan } from "./restaurantPricePlanning";

/**
 * The one importable sheet of the food cost workbook (scripts/build-food-cost-workbook.py).
 * Pure: the browser only reads cells, the server runs evaluateRecipeWorkbook() and trusts nothing else.
 * Results in the file are compared, never stored.
 */
export const RECIPE_WORKBOOK_VERSION = "BMS-RECIPE-1";
export const RECIPE_WORKBOOK_SHEET = "4 เมนูของคุณ";
/** cellDates: "1/2" typed as a quantity becomes a date in Excel, and must not be read as 46,000. */
export const RECIPE_WORKBOOK_READ_OPTIONS = { cellFormula: true, cellDates: true, sheets: RECIPE_WORKBOOK_SHEET };
export const RECIPE_WORKBOOK_MAX_BYTES = 5 * 1024 * 1024;
export const RECIPE_WORKBOOK_MAX_CELLS = 300;
export const RECIPE_WORKBOOK_MAX_TEXT = 300;
const VERSION_CELL = "L1", FIRST_ROW = 5, LAST_ROW = 16;
const HEADERS: Record<string, string> = {
  A4: "SKU", B4: "วัตถุดิบ", C4: "หน่วย", D4: "ใช้ได้จริง", E4: "Yield % (ว่าง = 100)", F4: "จำนวนตัดสต็อก", G4: "ราคาที่ซื้อ (บาท)", H4: "ได้กี่หน่วย",
  A19: "SKU เมนู", A20: "ชื่อเมนู", A21: "ได้กี่จานต่อรอบสูตร", A22: "Q-Factor %", A23: "ราคาขายต่อจาน (บาท)", A24: "VAT ในราคา", A25: "VAT %", A26: "เป้า Food cost %",
};
const RESULTS = { ingredients: "I19", qFactor: "I20", foodCost: "I21", net: "I22", percent: "I23", target: "I24" } as const;
const INPUT_COLUMNS = ["A", "B", "C", "D", "E", "G", "H"] as const;
const UNITS: Record<string, string> = { "กรัม": "GRAM", "มิลลิลิตร": "MILLILITER", "ฟอง": "PIECE", "ชิ้น": "PIECE" };
const VAT_MODES: Record<string, "INCLUSIVE" | "NONE"> = { "รวม VAT": "INCLUSIVE", "ไม่มี VAT": "NONE" };
const MAX_MONEY = 9_999_999.99;

export type RecipeWorkbookCell = { ref: string; text?: string | null; number?: number | null; formula?: boolean | null; error?: boolean | null };
export type RecipeWorkbookIssueCode =
  | "FILE_UNREADABLE" | "FILE_TOO_LARGE" | "NOT_BMS_FILE" | "VERSION_UNSUPPORTED" | "HEADER_CHANGED" | "NO_INGREDIENTS" | "ROW_OUTSIDE_TABLE"
  | "REQUIRED" | "NOT_A_NUMBER" | "NUMBER_AS_TEXT" | "FORMULA_IN_INPUT" | "EXCEL_ERROR" | "TEXT_TOO_LONG" | "SKU_UNSAFE_NUMBER"
  | "SKU_DUPLICATE" | "SKU_IS_MENU" | "UNIT_UNKNOWN" | "VAT_MODE_UNKNOWN" | "NOT_POSITIVE" | "NEGATIVE" | "NOT_WHOLE" | "QTY_NEEDS_WHOLE"
  | "YIELD_RANGE" | "PERCENT_RANGE" | "TOO_MANY_DECIMALS" | "TOO_LARGE" | "RESULT_OVERWRITTEN" | "RESULT_STALE"
  | "RECIPE_DISABLED" | "QUOTA" | "INGREDIENT_POLICY" | "MENU_POLICY" | "BASE_UNIT_MISMATCH" | "SIZE_UNCLEAR" | "MENU_HAS_SUBRECIPES"
  | "YIELD_LOOKS_LIKE_FRACTION" | "SALE_STEP" | "COST_ZERO" | "COST_ROUNDED" | "NAME_DIFFERS" | "PRICE_DIFFERS" | "SHOP_COST_MISSING" | "VAT_DIFFERS" | "VAT_UNSET";
export type RecipeWorkbookIssue = { level: "ERROR" | "WARNING"; code: RecipeWorkbookIssueCode; cell: string | null; found: string | null; params: Record<string, string> };
export type RecipeWorkbookIngredient = { row: number; sku: string; name: string; baseUnit: string; usable: number; yieldPercent: number | null; qty: number; unitCost: number };
export type RecipeWorkbookMenu = { sku: string; name: string; outputQty: number; qFactorPercent: number; price: number;
  vatMode: "INCLUSIVE" | "EXCLUSIVE" | "NONE"; vatPercent: number; targetFoodCostPercent: number };
export type RecipeWorkbookInput = { menu: RecipeWorkbookMenu; ingredients: RecipeWorkbookIngredient[] };
export type RecipeWorkbookMetric = "STOCK_QTY" | "INGREDIENTS" | "Q_FACTOR" | "FOOD_COST" | "NET_REVENUE" | "FOOD_COST_PERCENT" | "TARGET_PRICE";
export type RecipeWorkbookComparison = { metric: RecipeWorkbookMetric; name: string | null; cell: string; file: number | null; bms: number; matches: boolean };

/** Thrown only for problems found before any cell can be read. */
export class RecipeWorkbookFileError extends Error {
  constructor(public readonly code: "FILE_UNREADABLE" | "FILE_TOO_LARGE" | "NOT_BMS_FILE") { super(code); }
}

function wantedCells(): string[] {
  const rows = Array.from({ length: LAST_ROW - FIRST_ROW + 1 }, (_, i) => FIRST_ROW + i);
  return [VERSION_CELL, ...Object.keys(HEADERS), ...INPUT_COLUMNS.map((column) => `${column}${LAST_ROW + 1}`), ...rows.flatMap((row) => [...INPUT_COLUMNS, "F"].map((column) => `${column}${row}`)),
    ...[19, 20, 21, 22, 23, 24, 25, 26].map((row) => `B${row}`), ...Object.values(RESULTS)];
}

/** Browser side: copy the known cells out of a SheetJS workbook read with cellFormula. No judgement here. */
export function readRecipeWorkbookCells(workbook: { Sheets: Record<string, any> }): RecipeWorkbookCell[] {
  const sheet = workbook.Sheets[RECIPE_WORKBOOK_SHEET];
  if (!sheet) throw new RecipeWorkbookFileError("NOT_BMS_FILE");
  return wantedCells().flatMap((ref): RecipeWorkbookCell[] => {
    const cell = sheet[ref];
    if (!cell || (cell.f == null && (cell.v == null || cell.v === ""))) return [];
    const flags = { ...(cell.f != null ? { formula: true } : {}), ...(cell.t === "e" ? { error: true } : {}) };
    // A SKU shown as 001 by a 000 format is stored as 1. The person sees, and means, 001.
    if ((/^A/.test(ref) || ref === "B19") && cell.t === "n" && /^0\d+$/.test(cell.w ?? "") && Number(cell.w) === cell.v) return [{ ref, text: cell.w, ...flags }];
    if (cell.t === "n" && typeof cell.v === "number" && Number.isFinite(cell.v)) return [{ ref, number: cell.v, ...flags }];
    // A date or TRUE/FALSE is not a number the visitor typed; show what Excel shows.
    const text = String(cell.t === "e" || cell.t === "d" || cell.t === "b" ? cell.w ?? cell.v ?? "" : cell.v ?? "");
    return [{ ref, text: text.slice(0, RECIPE_WORKBOOK_MAX_TEXT + 1), ...flags }];
  });
}

const show = (value: number) => String(value);
/** Exact half-up money: price ÷ units is often a repeating fraction. */
function unitCostOf(price: number, units: number): number {
  const paid = BigInt(Math.round(price * 100)), got = BigInt(Math.round(units * 100));
  return Number((paid * 200n + got) / (got * 2n)) / 100;
}
const decimalsWithin = (value: number, places: number) => new RegExp(`^\\d+(?:\\.\\d{1,${places}})?$`).test(String(value));

/** Same calculators as the recipe screen, for the file's inputs or for what the shop will hold. */
export function calculateRecipeWorkbook(menu: RecipeWorkbookMenu, ingredients: Array<{ sku: string; qty: number; unitCost: number | null }>) {
  const estimate = calculateRecipeCostEstimate({ outputQty: menu.outputQty, assumptions: { qFactor: { percent: menu.qFactorPercent, source: "Excel" } },
    ingredients: ingredients.map((item) => ({ sku: item.sku, size: "STD", qty: item.qty, unitCost: item.unitCost == null ? null : String(item.unitCost) })) });
  const [price] = calculatePricePlan({ recipeId: "00000000-0000-4000-8000-000000000000", assumptionSource: "Excel", dailyFixedCost: null, dailyTargetProfit: 0,
    scenarios: [{ label: "menu", price: menu.price, vatMode: menu.vatMode, vatPercent: menu.vatMode === "NONE" ? 0 : menu.vatPercent, gpPercent: 0, gpBasis: "NET_REVENUE",
      extraUnitCost: 0, expectedDailyUnits: null, targetMarginPercent: null, targetFoodCostPercent: menu.targetFoodCostPercent }] }, null, estimate.foodUnitCost);
  return { ingredients: estimate.ingredientBatchCost, qFactor: estimate.qFactor?.batchCost ?? null, foodCost: estimate.foodUnitCost,
    net: price.netRevenue, percent: price.foodCostPercent, target: price.targetFoodCostPrice ?? null };
}

export function evaluateRecipeWorkbook(cells: readonly RecipeWorkbookCell[]): {
  issues: RecipeWorkbookIssue[]; input: RecipeWorkbookInput | null; comparison: RecipeWorkbookComparison[];
} {
  const issues: RecipeWorkbookIssue[] = [];
  const map = new Map(cells.map((cell) => [cell.ref, cell]));
  const raw = (ref: string) => {
    const cell = map.get(ref);
    return cell?.number != null ? show(cell.number) : String(cell?.text ?? "").trim();
  };
  const add = (level: RecipeWorkbookIssue["level"], code: RecipeWorkbookIssueCode, cell: string | null, params: Record<string, string> = {}) => {
    issues.push({ level, code, cell, found: cell == null ? null : raw(cell).slice(0, 80) || null, params });
  };
  const failed = () => ({ issues, input: null, comparison: [] });

  if (raw(VERSION_CELL) !== RECIPE_WORKBOOK_VERSION) {
    add("ERROR", "VERSION_UNSUPPORTED", VERSION_CELL, { version: RECIPE_WORKBOOK_VERSION });
    return failed();
  }
  for (const [ref, expected] of Object.entries(HEADERS)) if (raw(ref) !== expected) add("ERROR", "HEADER_CHANGED", ref, { expected });
  // Positions are not trustworthy any more; judging the inputs would only add noise.
  if (issues.length) return failed();

  /** Reports the first thing wrong with an input cell. Returns false when it cannot be used. */
  const usable = (ref: string, label: string) => {
    const cell = map.get(ref);
    if (cell?.error) return add("ERROR", "EXCEL_ERROR", ref, { label }), false;
    if (cell?.formula) return add("ERROR", "FORMULA_IN_INPUT", ref, { label }), false;
    if (!raw(ref)) return add("ERROR", "REQUIRED", ref, { label }), false;
    return true;
  };
  const text = (ref: string, label: string, max: number): string | null => {
    if (!usable(ref, label)) return null;
    if (raw(ref).length > max) return add("ERROR", "TEXT_TOO_LONG", ref, { label, max: String(max) }), null;
    return raw(ref);
  };
  const sku = (ref: string, label: string): string | null => {
    const number = map.get(ref)?.number;
    if (usableNumber(number) && (!Number.isSafeInteger(number) || number < 0 || number >= 1e15)) return add("ERROR", "SKU_UNSAFE_NUMBER", ref, { label }), null;
    // Copied codes can carry invisible characters that would make a second, identical-looking product.
    return text(ref, label, 64)?.replace(/[\u200b\u2060\ufeff]/g, "") || null;
  };
  type Rule = { places: number; min?: "POSITIVE" | "ZERO"; max?: number; range?: "PERCENT" | "YIELD" };
  const number = (ref: string, label: string, rule: Rule): number | null => {
    if (!usable(ref, label)) return null;
    const value = map.get(ref)?.number;
    if (!usableNumber(value)) {
      return add("ERROR", /^[+-]?[\d,]*\.?\d+$/.test(raw(ref)) ? "NUMBER_AS_TEXT" : "NOT_A_NUMBER", ref, { label }), null;
    }
    const positive = rule.min === "POSITIVE";
    if (rule.range && (value > 100 || value < 0 || (positive && value === 0))) {
      return add("ERROR", rule.range === "YIELD" ? "YIELD_RANGE" : "PERCENT_RANGE", ref, { label, min: positive ? ">0" : "0" }), null;
    }
    if (positive && value <= 0) return add("ERROR", "NOT_POSITIVE", ref, { label }), null;
    if (value < 0) return add("ERROR", "NEGATIVE", ref, { label }), null;
    if (rule.max != null && value > rule.max) return add("ERROR", "TOO_LARGE", ref, { label, max: String(rule.max) }), null;
    if (!decimalsWithin(value, Math.max(rule.places, 1)) || (rule.places === 0 && !Number.isInteger(value))) {
      return add("ERROR", rule.places === 0 ? "NOT_WHOLE" : "TOO_MANY_DECIMALS", ref, { label, places: String(rule.places) }), null;
    }
    return value;
  };

  /** Excel stores a cell typed as 60% as 0.6. */
  const fraction = (ref: string, value: number) => add("WARNING", "YIELD_LOOKS_LIKE_FRACTION", ref, { read: show(value), meant: show(Number((value * 100).toFixed(2))) });

  const menuSku = sku("B19", HEADERS.A19), menuName = text("B20", HEADERS.A20, 200);
  const outputQty = number("B21", HEADERS.A21, { places: 0, min: "POSITIVE", max: 1_000_000 });
  const qFactorPercent = number("B22", HEADERS.A22, { places: 2, range: "PERCENT" });
  const price = number("B23", HEADERS.A23, { places: 2, min: "POSITIVE", max: MAX_MONEY });
  let vatMode: "INCLUSIVE" | "NONE" | null = null;
  if (usable("B24", HEADERS.A24)) {
    vatMode = VAT_MODES[raw("B24")] ?? null;
    if (!vatMode) add("ERROR", "VAT_MODE_UNKNOWN", "B24", { allowed: Object.keys(VAT_MODES).join(" / ") });
  }
  // The rate has no effect when the price holds no VAT, so an empty cell is fine then.
  const vatPercent = vatMode === "NONE" ? 0 : number("B25", HEADERS.A25, { places: 2, range: "PERCENT" });
  const targetFoodCostPercent = number("B26", HEADERS.A26, { places: 2, min: "POSITIVE", range: "PERCENT" });
  for (const [ref, value] of [["B22", qFactorPercent], ["B25", vatPercent], ["B26", targetFoodCostPercent]] as const) {
    if (value != null && value > 0 && value < 1) fraction(ref, value);
  }

  const ingredients: RecipeWorkbookIngredient[] = [], seen = new Map<string, string>();
  let started = 0;
  for (let row = FIRST_ROW; row <= LAST_ROW; row++) {
    if (!INPUT_COLUMNS.some((column) => raw(`${column}${row}`) || map.get(`${column}${row}`)?.formula || map.get(`${column}${row}`)?.error)) continue;
    started++;
    const code = sku(`A${row}`, HEADERS.A4), name = text(`B${row}`, HEADERS.B4, 200);
    if (code) {
      if (seen.has(code)) add("ERROR", "SKU_DUPLICATE", `A${row}`, { other: seen.get(code)! });
      else seen.set(code, `A${row}`);
      if (code === menuSku) add("ERROR", "SKU_IS_MENU", `A${row}`, { other: "B19" });
    }
    let baseUnit: string | null = null;
    if (usable(`C${row}`, HEADERS.C4)) {
      baseUnit = UNITS[raw(`C${row}`)] ?? null;
      if (!baseUnit) add("ERROR", "UNIT_UNKNOWN", `C${row}`, { allowed: Object.keys(UNITS).join(" / ") });
    }
    const amount = number(`D${row}`, HEADERS.D4, { places: 6, min: "POSITIVE", max: 2_147_483_647 });
    const noYield = !map.has(`E${row}`);
    const yieldPercent = noYield ? null : number(`E${row}`, "Yield %", { places: 2, min: "POSITIVE", range: "YIELD" });
    const paid = number(`G${row}`, HEADERS.G4, { places: 2, max: MAX_MONEY });
    const got = number(`H${row}`, HEADERS.H4, { places: 2, min: "POSITIVE", max: 1_000_000_000 });
    let qty: number | null = null;
    if (amount != null && (noYield || yieldPercent != null)) {
      qty = noYield ? amount : validYieldPercent(yieldPercent) ? stockQtyForUsable(amount, yieldPercent) : null;
      if (noYield && !Number.isInteger(amount)) { add("ERROR", "QTY_NEEDS_WHOLE", `D${row}`); qty = null; }
      else if (!positiveBaseQuantity(qty)) { add("ERROR", "TOO_LARGE", `D${row}`, { label: HEADERS.D4, max: "2147483647" }); qty = null; }
    }
    if (yieldPercent != null && yieldPercent <= 1) fraction(`E${row}`, yieldPercent);
    if (paid == null || got == null) continue;
    const unitCost = unitCostOf(paid, got);
    if (unitCost > MAX_MONEY) { add("ERROR", "TOO_LARGE", `G${row}`, { label: HEADERS.G4, max: String(MAX_MONEY) }); continue; }
    if (paid === 0) add("WARNING", "COST_ZERO", `G${row}`);
    else if (Math.abs(unitCost * got - paid) > paid * 0.01 + 1e-9) {
      add("WARNING", "COST_ROUNDED", `G${row}`, { exact: show(Number((paid / got).toFixed(6))), stored: unitCost.toFixed(2),
        percent: `${unitCost * got > paid ? "+" : ""}${((unitCost * got / paid - 1) * 100).toFixed(1)}` });
    }
    if (code && name && baseUnit && amount != null && qty != null) ingredients.push({ row, sku: code, name, baseUnit, usable: amount, yieldPercent, qty, unitCost });
  }
  if (!started) add("ERROR", "NO_INGREDIENTS", `A${FIRST_ROW}`);
  // The sheet's own totals stop at the last row too, so nothing else would show that this one is missing.
  const outside = INPUT_COLUMNS.find((column) => map.has(`${column}${LAST_ROW + 1}`));
  if (outside) add("ERROR", "ROW_OUTSIDE_TABLE", `${outside}${LAST_ROW + 1}`, { last: String(LAST_ROW), max: String(LAST_ROW - FIRST_ROW + 1) });
  if (issues.some((issue) => issue.level === "ERROR") || !menuSku || !menuName || outputQty == null || qFactorPercent == null || price == null
    || !vatMode || vatPercent == null || targetFoodCostPercent == null) return failed();

  const input: RecipeWorkbookInput = { menu: { sku: menuSku, name: menuName, outputQty, qFactorPercent, price, vatMode, vatPercent, targetFoodCostPercent }, ingredients };
  // The cost per plate is still right, but the register refuses a quantity that would split a base unit.
  const { step, uneven } = recipeSaleStep({ outputQty, items: ingredients.map((item) => ({ sku: item.sku, size: "STD", qty: item.qty })) });
  if (step > 1) {
    add("WARNING", "SALE_STEP", "B21", { step: String(step), output: String(outputQty),
      items: uneven.map((part) => `${ingredients.find((item) => item.sku === part.sku)!.name} ${part.qty}`).join(", ") });
  }
  const result = calculateRecipeWorkbook(input.menu, ingredients);
  const comparison: RecipeWorkbookComparison[] = [];
  const compare = (metric: RecipeWorkbookMetric, cell: string, bms: number | null, name: string | null = null) => {
    const found = map.get(cell), file = usableNumber(found?.number) ? found!.number! : null;
    const matches = bms != null && file != null && Math.abs(file - bms) < 0.000001;
    comparison.push({ metric, name, cell, file, bms: bms ?? 0, matches });
    // A typed-over result and a program that saved without recalculating need different advice.
    if (!matches) add("ERROR", found?.formula ? "RESULT_STALE" : "RESULT_OVERWRITTEN", cell, { expected: bms == null ? "-" : show(bms) });
  };
  for (const item of ingredients) compare("STOCK_QTY", `F${item.row}`, item.qty, item.name);
  compare("INGREDIENTS", RESULTS.ingredients, result.ingredients); compare("Q_FACTOR", RESULTS.qFactor, result.qFactor);
  compare("FOOD_COST", RESULTS.foodCost, result.foodCost); compare("NET_REVENUE", RESULTS.net, result.net);
  compare("FOOD_COST_PERCENT", RESULTS.percent, result.percent); compare("TARGET_PRICE", RESULTS.target, result.target);
  return { issues, input, comparison };
}

function usableNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}
