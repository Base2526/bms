import assert from "node:assert/strict";
import test from "node:test";
import { loadWithStubs } from "./testing/webhookHarness.mts";

test("all three statutory reports reject incomplete PDF before reading data or persisting a file", async () => {
  const calls = { reads: 0, writes: 0 };
  const empty = {};
  const engine = loadWithStubs("apps/web/lib/bms/reportEngine.ts", {
    "./aiMetering": empty, "@/lib/db": { query: async () => { calls.writes += 1; } },
    "./audit": empty, "@/lib/storage": { persistBuffer: async () => { calls.writes += 1; } },
    "./reports": empty, "./products": empty,
    "./taxReports": { getSalesTaxReport: async () => { calls.reads += 1; } },
    "./expenseDocuments": { getInputVatReport: async () => { calls.reads += 1; } },
    "./stockLedger": { getStockLedger: async () => { calls.reads += 1; } },
    "./taxReportMath": empty, "./taxDocumentNumber": empty, "./locations": empty,
    "./permissions": empty, "./ai": empty, "./aiUsage": empty,
    "./aiProvider": empty, "./reportSummaryFacts": empty, "./documentGenerator": empty,
  });
  for (const reportType of ["VAT_SALES", "VAT_PURCHASE", "STOCK_LEDGER"]) {
    await assert.rejects(engine.generateReport("fake-tenant", {}, {
      reportType, format: "PDF", dateFrom: "2026-01-01", dateTo: "2026-01-31",
    }), /PDF ยังไม่มีรูปแบบตารางครบ/);
  }
  assert.deepEqual(calls, { reads: 0, writes: 0 });
});
