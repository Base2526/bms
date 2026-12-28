import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import * as documentGenerator from "../apps/web/lib/bms/documentGenerator.ts";
import { assertTaxPeriod, formatTaxDate } from "../apps/web/lib/bms/taxReportMath.ts";
import * as businessModuleCatalog from "../apps/web/lib/bms/businessModuleCatalog.ts";
import { loadWithStubs } from "./testing/webhookHarness.mts";

const XLSX = createRequire(new URL("../apps/web/package.json", import.meta.url))("xlsx");
const BRANCH = "11111111-1111-4111-8111-111111111111";
const location = { locationId: BRANCH, code: "MAIN", name: "FAKE HQ", branchCode: "00000", isHeadOffice: true, address: "FAKE address" };

function salesFixture() {
  const row = (kind: string, no: string, base: number, vat: number) => ({
    kind, issueDate: "2026-11-15", locationId: BRANCH, branchCode: "00000", deviceCode: null,
    docNoFrom: no, docNoTo: no, docCount: 1, cancelledCount: 0, buyerName: "FAKE buyer",
    buyerTaxId: "0105555555554", buyerBranchCode: "00000", referenceDocNo: kind === "FULL" ? null : "FAKE-ORIGINAL",
    base, exempt: 0, vat, total: base + vat, rounding: 0,
  });
  return {
    seller: { name: "FAKE shop", taxId: "0105555555554", vatRegistered: true, calendarEra: "BE" },
    period: { from: "2026-11-01", to: "2026-11-30" }, establishments: [location],
    rows: [row("FULL", "FAKE-FULL", 100, 7), row("CREDIT_NOTE", "FAKE-CREDIT", -50, -3.5), row("DEBIT_NOTE", "FAKE-DEBIT", 20, 1.4)],
    totals: [{ locationId: BRANCH, branchCode: "00000", base: 70, exempt: 0, vat: 4.9, total: 74.9, rounding: 0, documentCount: 3 }],
    grandTotal: { base: 70, exempt: 0, vat: 4.9, total: 74.9, rounding: 0, documentCount: 3 },
    exceptions: [], cancelled: [], exceptionCounts: { PAID_WITHOUT_TAX_DOCUMENT: 0, RETURN_WITHOUT_CREDIT_NOTE: 0, FULL_REPLACES_OTHER_MONTH: 0 },
  };
}

function purchaseFixture() {
  const row = (kind: string, no: string, base: number, vat: number) => ({
    locationId: BRANCH, branchCode: "00000", documentDate: "2026-10-25", documentNo: no,
    payeeName: "FAKE supplier", payeeTaxId: "0105555555554", payeeBranchCode: "00000",
    amountBeforeVat: base, vatAmount: vat, totalAmount: base + vat,
    note: kind === "TAX_INVOICE" ? "" : `${kind === "SUPPLIER_CREDIT_NOTE" ? "ใบลดหนี้" : "ใบเพิ่มหนี้"} · อ้างอิง FAKE-ORIGINAL`,
  });
  return { buyer: { name: "FAKE shop", taxId: "0105555555554" },
    period: { from: "2026-11-01", to: "2026-11-30" }, establishments: [location],
    rows: [row("TAX_INVOICE", "FAKE-INPUT", 200, 14), row("SUPPLIER_CREDIT_NOTE", "FAKE-SC", -50, -3.5), row("SUPPLIER_DEBIT_NOTE", "FAKE-SD", 20, 1.4)],
    totals: { documentCount: 3, amountBeforeVat: 170, vatAmount: 11.9, totalAmount: 181.9 } };
}

function harness(rights = ["report.view", "tax.document.view", "expense.view"], branches = [BRANCH], moduleEnabled = true) {
  const calls = { permissions: [] as string[], source: [] as any[], files: [] as any[], metadata: [] as any[], audits: [] as any[] };
  const engine = loadWithStubs("apps/web/lib/bms/reportEngine.ts", {
    "./aiMetering": {},
    "@/lib/db": { query: async (sql: string, args: any[]) => { calls.metadata.push({ sql, args }); return { rows: [] }; } },
    "./audit": { audit: async (...args: any[]) => { calls.audits.push(args); } },
    "@/lib/storage": { persistBuffer: async (...args: any[]) => { calls.files.push(args); return { id: 42 }; } },
    "./reports": {}, "./products": {},
    "./taxReports": { getSalesTaxReport: async (tenant: string, input: any) => {
      calls.source.push({ type: "sales", tenant, input }); return salesFixture();
    } },
    "./expenseDocuments": { getInputVatReport: async (tenant: string, input: any) => {
      calls.source.push({ type: "purchase", tenant, input }); return purchaseFixture();
    } },
    "./stockLedger": {}, "./taxReportMath": { assertTaxPeriod, formatTaxDate },
    "./taxDocumentNumber": { taxClockOf: () => ({ year: 2026, month: 12 }) },
    "./locations": { userHasLocationScope: async () => true, listLocationsForUser: async () => branches.map((id) => ({ id })), getLocation: async () => location },
    "./permissions": { requirePermission: async (_ctx: any, permission: string) => {
      calls.permissions.push(permission);
      if (!rights.includes(permission)) throw new Error("FORBIDDEN");
    }, loadPermissions: async () => new Set(rights),
      requireBusinessModules: async (_ctx: any, required: string[]) => {
        assert.ok(required.length > 0);
        if (!moduleEnabled) throw new Error("MODULE_NOT_ENABLED");
      } },
    "./businessModuleCatalog": businessModuleCatalog, "./businessModules": {},
    "./ai": {}, "./aiUsage": {}, "./aiProvider": {}, "./reportSummaryFacts": {},
    "./documentGenerator": documentGenerator,
  });
  return { engine, calls };
}

test("a shop without the source module gets no VAT file and no source read (10.179)", async () => {
  for (const reportType of ["VAT_SALES", "VAT_PURCHASE"]) {
    const { engine, calls } = harness(undefined, undefined, false);
    await assert.rejects(engine.generateReport("fake-tenant", { admin: { id: "1" } }, { reportType, format: "CSV" }), /MODULE_NOT_ENABLED/);
    assert.deepEqual([calls.source, calls.files, calls.metadata], [[], [], []]);
  }
});

test("report engine persists the same scoped monthly VAT facts in XLSX and CSV", async () => {
  for (const [type, format] of [["VAT_SALES", "XLSX"], ["VAT_SALES", "CSV"], ["VAT_PURCHASE", "XLSX"], ["VAT_PURCHASE", "CSV"]] as const) {
    const h = harness();
    const result = await h.engine.generateReport("tenant-a", { admin: { id: "actor-a" } }, {
      reportType: type, format, dateFrom: "2026-11-01", dateTo: "2026-11-30", includeSummary: true,
    });
    assert.equal(result.fileUrl, "/api/bms/reports/download/42");
    assert.equal(result.summary, null, "statutory reports do not send data to an AI summary provider");
    assert.equal(h.calls.source.length, 1);
    assert.equal(h.calls.source[0].tenant, "tenant-a");
    assert.deepEqual(h.calls.source[0].input.allowedLocationIds, [BRANCH]);
    assert.deepEqual([h.calls.source[0].input.from, h.calls.source[0].input.to], ["2026-11-01", "2026-11-30"]);
    assert.ok(h.calls.permissions.includes("report.view"));
    assert.ok(h.calls.permissions.includes(type === "VAT_SALES" ? "tax.document.view" : "expense.view"));
    assert.equal(h.calls.files[0][3], "private");
    assert.equal(h.calls.files[0][4], "tenant-a");
    assert.deepEqual(JSON.parse(h.calls.metadata[0].args[3]).locationIds, [BRANCH]);
    const bytes: Buffer = h.calls.files[0][0];
    if (format === "CSV") {
      const csv = bytes.toString("utf8");
      assert.match(csv, /พฤศจิกายน|11\/2569|2026-11/);
      assert.match(csv, /FAKE-.*(?:CREDIT|SC)/);
      assert.match(csv, /FAKE-.*(?:DEBIT|SD)/);
      assert.match(csv, /00000/);
      assert.match(csv, type === "VAT_SALES" ? /70,4\.9/ : /170,11\.9/);
    } else {
      const book = XLSX.read(bytes, { type: "buffer" });
      const statutory = book.SheetNames.find((name: string) => name.startsWith(type === "VAT_SALES" ? "ภาษีขาย-" : "ภาษีซื้อ-"));
      assert.ok(statutory);
      const rows = XLSX.utils.sheet_to_json(book.Sheets[statutory], { header: 1, defval: "" }) as any[][];
      assert.ok(rows.some((row) => row.includes("FAKE HQ")) || rows.some((row) => row.includes("FAKE address")));
      assert.ok(rows.some((row) => row.includes(type === "VAT_SALES" ? "FAKE-CREDIT" : "FAKE-SC")));
      assert.ok(rows.some((row) => row.includes(type === "VAT_SALES" ? "FAKE-DEBIT" : "FAKE-SD")));
      assert.ok(rows.some((row) => row.includes(type === "VAT_SALES" ? 4.9 : 11.9)));
    }
    assert.equal(h.calls.audits.length, 1);
  }
});

test("report engine denies missing report or source rights before source read and file persistence", async () => {
  for (const [rights, type] of [
    [[], "VAT_SALES"], [["report.view"], "VAT_SALES"], [["report.view"], "VAT_PURCHASE"],
  ] as const) {
    const h = harness([...rights]);
    await assert.rejects(h.engine.generateReport("tenant-a", { admin: { id: "actor-a" } }, {
      reportType: type, format: "XLSX", dateFrom: "2026-11-01", dateTo: "2026-11-30",
    }), /FORBIDDEN/);
    assert.equal(h.calls.source.length, 0);
    assert.equal(h.calls.files.length, 0);
  }
});

test("tax export metadata records the full month actually rendered in the file", async () => {
  const h = harness();
  await h.engine.generateReport("tenant-a", { admin: { id: "actor-a" } }, {
    reportType: "VAT_SALES", format: "CSV", dateFrom: "2026-11-15", dateTo: "2026-11-20",
  });
  assert.deepEqual([h.calls.source[0].input.from, h.calls.source[0].input.to], ["2026-11-01", "2026-11-30"]);
  const params = JSON.parse(h.calls.metadata[0].args[3]);
  assert.deepEqual([params.dateFrom, params.dateTo], ["2026-11-01", "2026-11-30"]);
  assert.match(h.calls.files[0][0].toString("utf8"), /พฤศจิกายน|11\/2569|2026-11/);
});

test("branch-restricted actor with no assigned branch cannot create an inaccessible file", async () => {
  const h = harness(["report.view", "tax.document.view"], []);
  await assert.rejects(h.engine.generateReport("tenant-a", { admin: { id: "actor-a" } }, {
    reportType: "VAT_SALES", format: "CSV", dateFrom: "2026-11-01", dateTo: "2026-11-30",
  }), /ไม่มีสาขา/);
  assert.equal(h.calls.source.length, 0);
  assert.equal(h.calls.files.length, 0);
});

test("on-screen tax print and downloaded XLSX use the same scoped VAT source and figures", async () => {
  const h = harness();
  const screen = await h.engine.getTaxPrintReport("tenant-a", { admin: { id: "actor-a" } }, {
    reportType: "VAT_SALES", from: "2026-11-01", to: "2026-11-30",
  });
  await h.engine.generateReport("tenant-a", { admin: { id: "actor-a" } }, {
    reportType: "VAT_SALES", format: "XLSX", dateFrom: "2026-11-01", dateTo: "2026-11-30",
  });
  assert.deepEqual(h.calls.source.map(({ input }: any) => [input.from, input.to, input.allowedLocationIds]), [
    ["2026-11-01", "2026-11-30", [BRANCH]], ["2026-11-01", "2026-11-30", [BRANCH]],
  ]);
  const screenCsv = documentGenerator.buildCsv(screen).toString("utf8");
  const workbook = XLSX.read(h.calls.files[0][0], { type: "buffer" });
  const fileRows = XLSX.utils.sheet_to_json(workbook.Sheets[workbook.SheetNames.find((name: string) => name.startsWith("ภาษีขาย-"))!],
    { header: 1, defval: "" }) as any[][];
  for (const docNo of ["FAKE-FULL", "FAKE-CREDIT", "FAKE-DEBIT"]) {
    assert.match(screenCsv, new RegExp(docNo));
    assert.ok(fileRows.some((row) => row.includes(docNo)));
  }
  assert.match(screenCsv, /70,4\.9/);
  assert.ok(fileRows.some((row) => row.includes(70) && row.includes(4.9)));
});
