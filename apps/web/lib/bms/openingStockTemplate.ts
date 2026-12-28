// Pure parser/validator for opening-stock rows. No React, no database: the page, the route and
// the service agree on one definition of a valid line.

export const OPENING_STOCK_MAX_LINES = 500;
export const OPENING_STOCK_MAX_QTY = 2_000_000_000;

export type OpeningStockLineInput = {
  sku: string;
  /** Blank = the product's only variant. The server refuses to guess between several. */
  size?: string | null;
  /** Whole number in the product's base unit. Never a pack count. */
  qty: number;
  lotNo?: string | null;
  expiryDate?: string | null;
};

export type NormalizedOpeningLine = {
  sku: string;
  size: string;
  qty: number;
  lotNo: string | null;
  expiryDate: string | null;
};

/** File headers are a format contract, not UI copy: they are not translated. */
export const OPENING_STOCK_HEADERS = ["SKU", "ตัวเลือก", "จำนวน (หน่วยฐาน)", "เลขล็อต", "วันหมดอายุ (YYYY-MM-DD)"] as const;

/** A real calendar date in YYYY-MM-DD, so 2026-02-30 is refused instead of rolling over. */
export function isIsoDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function normalizeOpeningLine(input: OpeningStockLineInput): NormalizedOpeningLine {
  return {
    sku: String(input?.sku ?? "").trim(),
    size: String(input?.size ?? "").trim().replace(/\s+/g, " "),
    qty: typeof input?.qty === "number" ? input.qty : Number.NaN,
    lotNo: String(input?.lotNo ?? "").trim() || null,
    expiryDate: String(input?.expiryDate ?? "").trim() || null,
  };
}

export class OpeningStockFileError extends Error {
  constructor(readonly code: "EMPTY_FILE" | "MISSING_HEADERS" | "TOO_MANY_ROWS", readonly detail = "") {
    super(code);
  }
}

const header = (value: unknown) => String(value ?? "").trim().replace(/\s+/g, " ").toLowerCase();

/**
 * Worksheet rows → lines. A row whose quantity is blank is skipped (the shop left it uncounted);
 * a row with a quantity but no SKU is kept so the check says which row needs one;
 * anything that is not a whole number is kept as NaN so the server's check names the row instead
 * of the file quietly losing it.
 */
export function parseOpeningStockWorksheet(aoa: readonly (readonly unknown[])[]): OpeningStockLineInput[] {
  if (aoa.length === 0) throw new OpeningStockFileError("EMPTY_FILE");
  const headers = (aoa[0] ?? []).map(header);
  const column = OPENING_STOCK_HEADERS.map((name) => headers.indexOf(header(name)));
  const missing = [0, 2].filter((index) => column[index] < 0).map((index) => OPENING_STOCK_HEADERS[index]);
  if (missing.length) throw new OpeningStockFileError("MISSING_HEADERS", missing.join(", "));
  const lines = aoa.slice(1).flatMap((row) => {
    const get = (index: number) => (column[index] < 0 ? "" : String(row[column[index]] ?? "").trim());
    const rawQty = get(2).replace(/^(\d{1,3})((?:,\d{3})+)$/, (whole) => whole.replace(/,/g, ""));
    if (rawQty === "") return [];
    return [{
      sku: get(0),
      size: get(1) || null,
      qty: /^\d+$/.test(rawQty) ? Number(rawQty) : Number.NaN,
      lotNo: get(3) || null,
      expiryDate: get(4) || null,
    }];
  });
  if (!lines.length) throw new OpeningStockFileError("EMPTY_FILE");
  if (lines.length > OPENING_STOCK_MAX_LINES) throw new OpeningStockFileError("TOO_MANY_ROWS", String(lines.length));
  return lines;
}
