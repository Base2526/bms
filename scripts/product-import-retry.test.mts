import assert from "node:assert/strict";
import test from "node:test";
import { selectProductImportRetryRows } from "../apps/web/lib/bms/productImportRetry.ts";

const original = [
  { rowNumber: 2, sku: "OK", name: "Saved", price: 10 },
  { rowNumber: 3, sku: "BAD", name: "Broken", price: -1 },
];
const result = [
  { rowNumber: 2, sku: "OK", action: "CREATE" as const },
  { rowNumber: 3, sku: "BAD", action: "ERROR" as const },
];

test("retry sends only corrected failed rows and preserves physical row numbers", () => {
  const corrected = [original[0], { ...original[1], price: 12 }];
  assert.deepEqual(selectProductImportRetryRows(original, corrected, result), {
    rows: [corrected[1]], error: null,
  });
});

test("retry rejects a changed committed row and a failed row reusing its SKU", () => {
  assert.equal(selectProductImportRetryRows(original, [{ ...original[0], price: 20 }, original[1]], result).error, "ROWS_CHANGED");
  assert.equal(selectProductImportRetryRows(original, [original[0], { ...original[1], sku: "ok" }], result).error, "DUPLICATE_SUCCESS");
});

test("retry rejects missing or renumbered rows", () => {
  assert.equal(selectProductImportRetryRows(original, [original[0]], result).error, "ROWS_CHANGED");
  assert.equal(selectProductImportRetryRows(original, [original[0], { ...original[1], rowNumber: 4 }], result).error, "ROWS_CHANGED");
});

test("retry refuses incomplete or duplicate commit outcomes instead of silently skipping a failed row", () => {
  const corrected = [original[0], { ...original[1], price: 12 }];
  assert.equal(selectProductImportRetryRows(original, corrected, [result[0]]).error, "ROWS_CHANGED");
  assert.equal(selectProductImportRetryRows(original, corrected, [result[0], result[0]]).error, "ROWS_CHANGED");
  assert.equal(selectProductImportRetryRows(original, corrected, [result[0], { ...result[1], rowNumber: 9 }]).error, "ROWS_CHANGED");
});
