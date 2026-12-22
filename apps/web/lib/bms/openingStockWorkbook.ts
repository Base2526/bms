import * as XLSX from "xlsx";
import { OPENING_STOCK_HEADERS, parseOpeningStockWorksheet, type OpeningStockLineInput } from "./openingStockTemplate";

const SHEET = "OpeningStock";

/** Read with `raw` and without `cellDates`: a date cell arrives as Excel's day number. */
export function parseOpeningStockWorkbook(workbook: XLSX.WorkBook): OpeningStockLineInput[] {
  const name = workbook.SheetNames.includes(SHEET) ? SHEET : workbook.SheetNames[0];
  const aoa = name ? XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets[name], { header: 1, raw: true, defval: "" }) : [];
  const expiry = (aoa[0] ?? []).findIndex((value) => String(value).trim() === OPENING_STOCK_HEADERS[4]);
  for (const row of aoa.slice(1)) {
    // Converted from the day number, not through a JS Date, so no time zone can shift the day.
    if (expiry < 0 || typeof row[expiry] !== "number") continue;
    const date = XLSX.SSF.parse_date_code(row[expiry] as number);
    if (date) row[expiry] = [String(date.y).padStart(4, "0"), String(date.m).padStart(2, "0"), String(date.d).padStart(2, "0")].join("-");
  }
  return parseOpeningStockWorksheet(aoa);
}

/** Prefilled with the variants that can still be opened, quantity left blank to be counted. */
export function buildOpeningStockWorkbook(rows: readonly { sku: string; size: string }[]): XLSX.WorkBook {
  const sheet = XLSX.utils.aoa_to_sheet([[...OPENING_STOCK_HEADERS], ...rows.map((row) => [row.sku, row.size, "", "", ""])]);
  sheet["!cols"] = [{ wch: 24 }, { wch: 14 }, { wch: 20 }, { wch: 18 }, { wch: 26 }];
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, sheet, SHEET);
  return workbook;
}
