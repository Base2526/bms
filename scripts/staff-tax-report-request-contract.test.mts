import assert from "node:assert/strict";
import test from "node:test";
import { parseStaffTaxReportRequest } from "../apps/web/lib/bms/staffTaxReportRequest.ts";
import { validatedTaxExportDates } from "../apps/web/lib/bms/tools/catalog.ts";
import { loadWithStubs } from "./testing/webhookHarness.mts";

const NOW = new Date("2026-12-10T15:00:00Z");

test("Thai Buddhist year maps to exactly one Gregorian tax month for both source types", () => {
  assert.deepEqual(parseStaffTaxReportRequest("สร้างไฟล์รายงานภาษีขายเดือนพฤศจิกายน 2569 เป็น Excel", NOW), {
    kind: "generate", reportType: "VAT_SALES", format: "XLSX", dateFrom: "2026-11-01", dateTo: "2026-11-30",
  });
  assert.deepEqual(parseStaffTaxReportRequest("ขอรายงานภาษีซื้อ พ.ย. 2569 CSV", NOW), {
    kind: "generate", reportType: "VAT_PURCHASE", format: "CSV", dateFrom: "2026-11-01", dateTo: "2026-11-30",
  });
  assert.deepEqual(parseStaffTaxReportRequest("รายงานภาษีขายเดือนนี้ Excel", NOW), {
    kind: "generate", reportType: "VAT_SALES", format: "XLSX", dateFrom: "2026-12-01", dateTo: "2026-12-31",
  });
  assert.deepEqual(parseStaffTaxReportRequest("ดึงภาษีขายเดือนพฤศจิกายน 2569 ออกเป็นไฟล์ Excel", NOW), {
    kind: "generate", reportType: "VAT_SALES", format: "XLSX", dateFrom: "2026-11-01", dateTo: "2026-11-30",
  });
  assert.deepEqual(parseStaffTaxReportRequest("sales tax report November 2026 CSV", NOW, "en"), {
    kind: "generate", reportType: "VAT_SALES", format: "CSV", dateFrom: "2026-11-01", dateTo: "2026-11-30",
  });
});

test("annual, missing source/period/format and PDF requests never select a report tool", () => {
  for (const question of [
    "รายงานภาษี ประจำปี 2569 ให้หน่อย", "รายงานภาษีขายทั้งปี 2569 Excel",
    "รายงานภาษีขายปี 2569 Excel", "รายงานภาษีเดือนพฤศจิกายน 2569 Excel",
    "รายงานภาษีขายเดือนพฤศจิกายน 2569 PDF", "รายงานภาษีซื้อเดือนพฤศจิกายน 2569",
    "รายงานภาษีขาย Excel", "รายงานภาษีขายสาขาสยามเดือนพฤศจิกายน 2569 Excel",
  ]) {
    assert.equal(parseStaffTaxReportRequest(question, NOW).kind, "clarify", question);
  }
  assert.equal(parseStaffTaxReportRequest("ขอใบกำกับภาษีเต็มรูป PDF", NOW).kind, "unrelated");
  assert.match((parseStaffTaxReportRequest("tax report for all of 2026", NOW, "en") as any).reply, /12 monthly files/);
});

test("email export needs an explicit address and returns a reviewed proposal path", () => {
  assert.equal(parseStaffTaxReportRequest("ส่งรายงานภาษีขายเดือนพฤศจิกายน 2569 Excel ทางอีเมล", NOW).kind, "clarify");
  assert.deepEqual(parseStaffTaxReportRequest("ส่งรายงานภาษีซื้อเดือนพฤศจิกายน 2569 CSV ไปที่ accountant@example.invalid", NOW), {
    kind: "generate", reportType: "VAT_PURCHASE", format: "CSV", dateFrom: "2026-11-01", dateTo: "2026-11-30", to: "accountant@example.invalid",
  });
});

test("AI tool boundary refuses missing, annual and Buddhist-calendar VAT dates", () => {
  for (const args of [
    {}, { dateFrom: "2026-01-01" }, { dateFrom: "2026-01-01", dateTo: "2026-12-31" },
    { dateFrom: "2569-11-01", dateTo: "2569-11-30" },
  ]) assert.throws(() => validatedTaxExportDates(args, "VAT_SALES"), /รายงานภาษี|ช่วงวันที่/);
  assert.deepEqual(validatedTaxExportDates({ dateFrom: "2026-11-01", dateTo: "2026-11-30" }, "VAT_PURCHASE"),
    { dateFrom: "2026-11-01", dateTo: "2026-11-30" });
});

function assistantHarness(permissions: string[], options: { fail?: boolean; wrongResult?: boolean } = {}) {
  const calls: { tool: string; input: any }[] = [];
  const files: any[] = [];
  const history: any[] = [];
  const tools = ["generate_report", "email_report"].map((name) => ({ name }));
  const resolver = loadWithStubs("apps/web/graphql/bmsAssistant.ts", {
    "graphql/error": { GraphQLError: class extends Error {} },
    "@/lib/auth": { requireAuth: () => ({ author_id: "actor-a" }) },
    "@/lib/bms/audit": { audit: async () => {} },
    "@/lib/bms/permissions": { loadPermissions: async () => new Set(permissions), requirePermission: async () => {} },
    "@/lib/bms/tenant": { getTenantId: () => "tenant-a" },
    "@/lib/bms/tools/runtime": {
      runApprovedTool: async ({ tool, input }: any) => {
        calls.push({ tool: tool.name, input });
        if (options.fail) return { result: { ok: false, error: "FAKE tool failure" }, trace: { tool: tool.name, ok: false, summary: "FAKE tool failure" } };
        files.push(input);
        return { result: { ok: true, data: { fileId: 42, fileUrl: options.wrongResult ? "/api/bms/reports/download/999" : "/api/bms/reports/download/42",
          reportType: options.wrongResult ? "VAT_PURCHASE" : input.reportType, format: input.format },
          ...(tool.name === "email_report" ? { proposal: { tool: "email_report", mutation: "bmsEmailReport", args: { fileId: 42, to: input.to }, summary: "FAKE review" } } : {}) },
          trace: { tool: tool.name, ok: true, summary: "ok" } };
      },
      runToolLoop: async () => { throw new Error("tax export reached the model"); },
    },
    "@/lib/bms/tools/catalog": { staffTools: () => tools },
    "@/lib/bms/pharmacy/testHarness": {}, "@/lib/bms/pharmacy/labCheckout": {},
    "@/lib/bms/staffAssistantClarification": { clarifyAmbiguousStaffRequest: () => null },
    "@/lib/bms/staffTaxReportRequest": { parseStaffTaxReportRequest: (text: string) => parseStaffTaxReportRequest(text, NOW) },
    "@/lib/bms/boardGameOwnerPolicy": { BOARD_GAME_OWNER_LIMITS: "FAKE", boardGameUnsupportedOwnerReply: () => null },
    "@/lib/bms/assistantLoyaltyReply": { isLoyaltyRedemptionCalculationRequest: () => false },
    "@/lib/bms/assistantKnowledge": { SYSTEM_GUIDES: [], searchAssistantKnowledge: () => [], searchAssistantFaqs: () => [] },
    "@/lib/bms/platform": { isPlatformAdmin: async () => false },
    "@/lib/bms/aiProvider": { AiVisionModelError: class extends Error {} },
    "@/lib/bms/aiRequestHistory": { startAiRequest: async () => "33333333-3333-3333-3333-333333333333",
      finishAiRequest: async (input: any) => { history.push(input); } },
    "@/lib/bms/workAssistantImage": { WorkAssistantImageError: class extends Error {} },
  }).bmsAssistantResolvers;
  const ask = (message: string) => resolver.Mutation.bmsAssistant(null, { message }, { admin: { id: "actor-a" } });
  return { ask, calls, files, history };
}

test("assistant stops annual and ambiguous tax requests before any tool/file side effect", async () => {
  const h = assistantHarness(["report.view", "tax.document.view", "expense.view"]);
  for (const message of ["รายงานภาษี ประจำปี 2569 ให้หน่อย", "รายงานภาษีเดือนพฤศจิกายน 2569 Excel", "รายงานภาษีขายเดือนพฤศจิกายน 2569 PDF"]) {
    const response = await h.ask(message);
    assert.equal(response.answerType, "CLARIFICATION");
    assert.equal(response.proposals.length, 0);
  }
  assert.deepEqual(h.calls, []);
  assert.deepEqual(h.files, []);
});

test("assistant calls approved tax export with server tenant, exact month and verified link", async () => {
  const h = assistantHarness(["report.view", "tax.document.view"]);
  const result = await h.ask("สร้างไฟล์รายงานภาษีขายเดือนพฤศจิกายน 2569 เป็น Excel");
  assert.deepEqual(h.calls, [{ tool: "generate_report", input: { reportType: "VAT_SALES", format: "XLSX", dateFrom: "2026-11-01", dateTo: "2026-11-30" } }]);
  assert.match(result.reply, /download\/42/);
  assert.equal(result.trace[0].tool, "generate_report");
  assert.equal(h.history[0].proposalFileId, 42, "history links the verified file independently of AI prose");
});

test("assistant denies missing report/source/email rights without creating a file", async () => {
  for (const [rights, message] of [
    [[], "สร้างไฟล์รายงานภาษีขายเดือนพฤศจิกายน 2569 เป็น Excel"],
    [["report.view"], "สร้างไฟล์รายงานภาษีขายเดือนพฤศจิกายน 2569 เป็น Excel"],
    [["report.view", "expense.view"], "ส่งรายงานภาษีซื้อเดือนพฤศจิกายน 2569 CSV ไปที่ accountant@example.invalid"],
  ] as const) {
    const h = assistantHarness([...rights]);
    assert.match((await h.ask(message)).reply, /ไม่มีสิทธิ์/);
    assert.deepEqual(h.calls, []);
  }
});

test("email stays a proposal, and failed or mismatched tool output never claims a download", async () => {
  const email = assistantHarness(["report.view", "expense.view", "report.email"]);
  const pending = await email.ask("ส่งรายงานภาษีซื้อเดือนพฤศจิกายน 2569 CSV ไปที่ accountant@example.invalid");
  assert.equal(email.calls[0].tool, "email_report");
  assert.equal(pending.proposals[0].mutation, "bmsEmailReport");
  assert.match(pending.reply, /รอ.*ยืนยัน/);
  for (const options of [{ fail: true }, { wrongResult: true }]) {
    const h = assistantHarness(["report.view", "tax.document.view"], options);
    const result = await h.ask("สร้างไฟล์รายงานภาษีขายเดือนพฤศจิกายน 2569 เป็น Excel");
    assert.doesNotMatch(result.reply, /download\/42|download\/999|สร้างรายงานภาษีขายงวด/);
  }
});

test("the exported month is the one asked for, never a word, an email or half of a range", () => {
  const november = { kind: "generate", reportType: "VAT_SALES", format: "XLSX", dateFrom: "2026-11-01", dateTo: "2026-11-30" };
  assert.deepEqual(parseStaffTaxReportRequest("May I have the sales tax report for November 2026 in Excel", NOW, "en"), november);
  assert.deepEqual(parseStaffTaxReportRequest("sales tax report Nov 2026 Excel", NOW, "en"), november);
  assert.deepEqual(parseStaffTaxReportRequest("sales tax report for May 2026 Excel", NOW, "en"),
    { ...november, dateFrom: "2026-05-01", dateTo: "2026-05-31" });
  assert.deepEqual(parseStaffTaxReportRequest("รายงานภาษีขายพฤศจิกายน 2569 (2026) Excel", NOW), november);
  assert.deepEqual(parseStaffTaxReportRequest("รายงานภาษีขาย 11/2569 Excel ส่งไปที่ may.2025@example.invalid", NOW),
    { ...november, to: "may.2025@example.invalid" });
  for (const question of [
    "รายงานภาษีขายตุลาคมถึงพฤศจิกายน 2569 Excel", "รายงานภาษีขาย ต.ค.-พ.ย. 2569 Excel", "รายงานภาษีขาย 10/2569 ถึง 11/2569 Excel",
    "รายงานภาษีขาย ต.ค-พ.ย. 2569 Excel", "รายงานภาษีขายพฤศจิกายน 2568 และ 2569 Excel", "รายงานภาษีขาย 3 เดือนที่แล้ว Excel",
    "รายงานภาษีขายสามเดือนที่แล้ว Excel", "รายงานภาษีขายเดือนที่แล้วกับเดือนนี้ Excel", "รายงานภาษีขายตั้งแต่พฤศจิกายน 2569 ถึงปัจจุบัน Excel",
    "รายงานภาษีขายพฤศจิกายน Excel ส่ง shop2026@example.invalid",
    "sales tax report Jan to March 2026 Excel", "sales tax report since November 2026 Excel", "May I have the sales tax report for 2026 in Excel",
  ]) assert.equal(parseStaffTaxReportRequest(question, NOW).kind, "clarify", question);
});
