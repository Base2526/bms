import type { ParsedProductImportRow } from "./productImportTemplate";

type ResultRow = { rowNumber: number; sku: string | null; action: "CREATE" | "UPDATE" | "ERROR" };

/** Keep committed rows immutable across a corrected-file retry; only failed rows are sent again. */
export function selectProductImportRetryRows(
  original: ParsedProductImportRow[],
  corrected: ParsedProductImportRow[],
  results: ResultRow[],
): { rows: ParsedProductImportRow[]; error: "ROWS_CHANGED" | "DUPLICATE_SUCCESS" | null } {
  const originalByNumber = new Map(original.map(row => [row.rowNumber, row]));
  const correctedByNumber = new Map(corrected.map(row => [row.rowNumber, row]));
  const resultNumbers = new Set(results.map(row => row.rowNumber));
  if (originalByNumber.size !== original.length || correctedByNumber.size !== corrected.length ||
      results.length !== original.length || resultNumbers.size !== original.length ||
      results.some(row => !originalByNumber.has(row.rowNumber) || !["CREATE", "UPDATE", "ERROR"].includes(row.action))) {
    return { rows: [], error: "ROWS_CHANGED" };
  }
  const successful = results.filter(row => row.action !== "ERROR");
  if (corrected.length !== original.length || corrected.some(row => !originalByNumber.has(row.rowNumber)) ||
      successful.some(row => JSON.stringify(originalByNumber.get(row.rowNumber)) !== JSON.stringify(correctedByNumber.get(row.rowNumber)))) {
    return { rows: [], error: "ROWS_CHANGED" };
  }
  const successfulSkus = new Set(successful.map(row => row.sku?.trim().toLowerCase()).filter(Boolean));
  const rows = results.filter(row => row.action === "ERROR").map(row => correctedByNumber.get(row.rowNumber));
  if (rows.some(row => !row)) return { rows: [], error: "ROWS_CHANGED" };
  if (rows.some(row => successfulSkus.has(row!.sku?.trim().toLowerCase()))) {
    return { rows: [], error: "DUPLICATE_SUCCESS" };
  }
  return { rows: rows as ParsedProductImportRow[], error: null };
}
