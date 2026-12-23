import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { ALL_TOOLS, customerTools, staffTools } from "../apps/web/lib/bms/tools/catalog.ts";
import { __toolLoopTest } from "../apps/web/lib/bms/tools/runtime.ts";
import { enumVal } from "../apps/web/lib/bms/tools/types.ts";
import type { BmsTool, ExecCtx } from "../apps/web/lib/bms/tools/types.ts";

const require = createRequire(new URL("../apps/web/package.json", import.meta.url));
const ts = require("typescript");
const source = readFileSync(new URL("../apps/web/lib/bms/salesInsights.ts", import.meta.url), "utf8");
const catalog = readFileSync(new URL("../apps/web/lib/bms/tools/catalog.ts", import.meta.url), "utf8");
const assistant = readFileSync(new URL("../apps/web/graphql/bmsAssistant.ts", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;

function reportBoundary() {
  const reportSource = readFileSync(new URL("../apps/web/lib/bms/reports.ts", import.meta.url), "utf8");
  const code = ts.transpileModule(reportSource, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
  const module = { exports: {} as any };
  new Function("require", "module", "exports", code)((name: string) => name === "./storeLocale"
    ? { resolveStoreTimezone: async () => "Asia/Bangkok", DEFAULT_STORE_TIMEZONE: "Asia/Bangkok" }
    : name === "@/lib/db" ? { query: async () => { throw new Error("invalid date reached SQL"); } } : {}, module, module.exports);
  return module.exports;
}

function harness() {
  const calls: { name: string; args: any[] }[] = [];
  const summary = (from: string, to: string) => ({ from, to, revenue: from === "2026-10-01" ? 1200 : 0,
    refundTotal: from === "2026-10-01" ? 200 : 0, netRevenue: from === "2026-10-01" ? 1000 : 0,
    orderCount: from === "2026-10-01" ? 4 : 0, avgOrderValue: from === "2026-10-01" ? 300 : 0,
    byDay: [{ day: from, revenue: from === "2026-10-01" ? 1200 : 0, orders: from === "2026-10-01" ? 4 : 0 }],
    byChannel: [{ channel: "POS", revenue: 1200, orders: 4 }] });
  const rows = (items: any[]) => ({ rows: items });
  const deps: Record<string, any> = {
    "@/lib/db": { query: async (sql: string, args: any[]) => {
      calls.push({ name: "query", args });
      assert.equal(args[0], "tenant-a");
      assert.equal(args[4], "branch-a");
      assert.equal(args[5], "Asia/Bangkok");
      assert.match(sql, /(?:o|oi)\.tenant_id=\$1/);
      if (sql.includes("generate_series(0,23)")) return rows([{ hour: 10, orders: 3, revenue: "900" }]);
      if (sql.includes("AS gross_revenue")) return rows([{ location_id: "branch-a", location_name: "Fixture branch", orders: 4, gross_revenue: "1200" }]);
      if (sql.includes("AS gross_line_amount")) return rows([{ category: "Fixture category", orders: 3, gross_line_amount: "900" }]);
      if (sql.includes("AS basket_count")) return rows([{ sku_a: "SKU-A", sku_b: "SKU-B", basket_count: 2 }]);
      assert.match(sql, /prior\.tenant_id=\$1/);
      assert.doesNotMatch(sql, /customer.*name|email|phone/);
      return rows([{ identified_customers: 2, returning_customers: 1, identified_orders: 3, anonymous_orders: 1 }]);
    } },
    "./reports": {
      getManagementReport: async () => ({ from: "2026-10-01", to: "2026-10-02", discountPerformance: {
        paidOrderCount: 4, discountedOrderCount: 2, discountAmount: 100, promotionLineCount: 1,
      }, customers: { privateValue: "not returned" } }),
      getProfitSummary: async () => ({ from: "2026-10-01", to: "2026-10-02", revenue: 1000,
        cost: null, knownCost: 450, profit: null, marginPct: null, complete: false, authoritative: false,
        method: "mixed_evidence", disclaimer: "Missing cost evidence", missingCostLineCount: 1,
        legacyCostLineCount: 0, missingCostSkus: ["SKU-A"] }),
      getPosReturnSummary: async () => ({ from: "2026-10-01", to: "2026-10-02", returnCount: 2,
        refundTotal: 200, settledTotal: 100, pendingTotal: 100, pendingCount: 1,
        topReasons: [{ reasonCode: "DAMAGED", reasonText: "private raw note", count: 1 },
          { reasonCode: "DAMAGED", reasonText: "another private note", count: 1 },
          { reasonCode: "PRIVATE_NAME", reasonText: "sensitive", count: 1 }],
        recent: [{ returnedBy: "private name", note: "private raw note" }] }),
      getSalesSummary: async (tenant: string, from: string, to: string, branch: string) => {
        calls.push({ name: "sales", args: [tenant, from, to, branch] });
        return { ...summary(from ?? "2026-10-01", to ?? "2026-10-02"),
          byStatus: [{ status: "CANCELLED", count: 2 }, { status: "RETURNED", count: 1 }] };
      },
      getTopSellingProducts: async (...args: any[]) => {
        calls.push({ name: "top", args });
        return [{ sku: "SKU-A", name: "Fixture item", qty: 3, revenue: 900 }];
      },
    },
    "./products": { listLowStockForSkus: async (...args: any[]) => {
      calls.push({ name: "stock", args });
      return [{ sku: "SKU-A", name: "Fixture item", location_name: "Fixture branch", size: "EA", available: 1, reorder_point: 2 }];
    } },
    "./storeLocale": { resolveStoreTimezone: async () => "Asia/Bangkok" },
  };
  const module = { exports: {} as any };
  new Function("require", "module", "exports", compiled)((name: string) => { assert.ok(name in deps, name); return deps[name]; }, module, module.exports);
  return { service: module.exports, calls };
}

test("equal-period comparison handles month and year boundaries and zero base", () => {
  const { service } = harness();
  assert.deepEqual(service.previousEqualPeriod("2026-01-01", "2026-01-31"), { from: "2025-12-01", to: "2025-12-31", days: 31 });
  assert.deepEqual(service.previousEqualPeriod("2024-02-29", "2024-02-29"), { from: "2024-02-28", to: "2024-02-28", days: 1 });
  assert.equal(service.changePct(1000, 0), null);
  assert.equal(service.changePct(0, 0), 0);
  assert.equal(service.changePct(110, 100), 10);
  assert.throws(() => service.previousEqualPeriod("2026-01-02", "2026-01-01"));
});

test("store-local presets derive day, month and year boundaries without model date guesses", async () => {
  const { service, calls } = harness();
  const instant = new Date("2026-12-31T18:30:00Z"); // 2027-01-01 in Bangkok
  assert.deepEqual(service.salesPresetDates("TODAY", "Asia/Bangkok", instant), { from: "2027-01-01", to: "2027-01-01" });
  assert.deepEqual(service.salesPresetDates("YESTERDAY", "Asia/Bangkok", instant), { from: "2026-12-31", to: "2026-12-31" });
  assert.deepEqual(service.salesPresetDates("LAST_MONTH", "Asia/Bangkok", instant), { from: "2026-12-01", to: "2026-12-31" });
  assert.deepEqual(service.salesPresetDates("THIS_MONTH", "Asia/Bangkok", instant), { from: "2027-01-01", to: "2027-01-01" });
  assert.deepEqual(service.salesPresetDates("LAST_YEAR", "Asia/Bangkok", instant), { from: "2026-01-01", to: "2026-12-31" });
  assert.deepEqual(service.salesPresetDates("LAST_MONTH", "Asia/Bangkok", new Date("2024-03-01T00:30:00Z")), { from: "2024-02-01", to: "2024-02-29" });
  assert.deepEqual(service.salesPresetDates("THIS_YEAR", "Asia/Bangkok", new Date("2024-03-01T00:30:00Z")), { from: "2024-01-01", to: "2024-03-01" });
  assert.deepEqual(service.salesPresetDates("TODAY", "UTC", new Date("2024-02-29T23:30:00Z")), { from: "2024-02-29", to: "2024-02-29" });
  await assert.rejects(() => service.getSalesInsights("tenant-a", "2026-10-01", null, "branch-a", "TODAY"));
  assert.equal(calls.length, 0, "conflicting scope is rejected before any database read");
});

test("shared sales report rejects malformed, impossible, reversed and overlong ranges before SQL", async () => {
  const reports = reportBoundary();
  for (const [from, to] of [
    ["2026/10/01", "2026-10-02"], ["2026-02-30", "2026-03-01"],
    ["2026-10-02", "2026-10-01"], ["2024-01-01", "2025-01-02"],
  ]) {
    await assert.rejects(() => reports.getSalesSummary("tenant-a", from, to, "branch-a"));
  }
});

test("decision brief reuses sale/refund definitions and returns bounded, branch-scoped aggregate evidence", async () => {
  const { service, calls } = harness();
  const result = await service.getSalesInsights("tenant-a", "2026-10-01", "2026-10-02", "branch-a");
  assert.deepEqual(result.period, { from: "2026-10-01", to: "2026-10-02", days: 2 });
  assert.equal(result.comparison.from, "2026-09-29");
  assert.equal(result.comparison.to, "2026-09-30");
  assert.equal(result.comparison.netRevenueChangePct, null);
  assert.equal(result.sales.netRevenue, 1000);
  assert.deepEqual(result.customers, {
    identifiedCustomers: 2, newCustomers: 1, returningCustomers: 1, identifiedOrders: 3, anonymousOrders: 1,
    previous: { from: "2026-09-29", to: "2026-09-30", identifiedCustomers: 2, newCustomers: 1,
      returningCustomers: 1, identifiedOrders: 3, anonymousOrders: 1 },
    returningCustomerChangePct: 0,
    note: "anonymous sales cannot be classified; branch-filtered period but prior history across the shop",
  });
  assert.equal(result.byHour[0].grossRevenue, 900);
  assert.deepEqual(result.byBranch[0], { locationId: "branch-a", name: "Fixture branch", orders: 4, grossRevenue: 1200 });
  assert.deepEqual(result.categories[0], { category: "Fixture category", orders: 3, grossLineAmount: 900 });
  assert.deepEqual(result.productPairs[0], { skuA: "SKU-A", skuB: "SKU-B", basketCount: 2, limitedEvidence: true });
  assert.equal(result.topProductLowStock[0].sku, "SKU-A");
  assert.deepEqual(calls.filter((c) => c.name === "sales").map((c) => c.args), [
    ["tenant-a", "2026-10-01", "2026-10-02", "branch-a"],
    ["tenant-a", "2026-09-29", "2026-09-30", "branch-a"],
  ]);
  assert.deepEqual(calls.find((c) => c.name === "top")?.args, ["tenant-a", "2026-10-01", "2026-10-02", 10, "branch-a"]);
  assert.deepEqual(calls.find((c) => c.name === "stock")?.args, ["tenant-a", ["SKU-A"], "branch-a"]);
  assert.equal(result.topProductLowStockTruncated, false);
  assert.deepEqual(calls.filter((c) => c.name === "query" && c.args[2] === "2026-09-29").map((c) => c.args.slice(2, 4)),
    [["2026-09-29", "2026-09-30"]]);
  assert.doesNotMatch(JSON.stringify(result), /customer_id|email|phone|address/i);
});

test("a full leap-year request stays within the report range and rolls the trend up by month", async () => {
  const { service, calls } = harness();
  const result = await service.getSalesInsights("tenant-a", "2024-01-01", "2024-12-31", "branch-a");
  assert.equal(result.period.days, 366);
  assert.equal(result.sales.trend.granularity, "month");
  assert.deepEqual(calls.filter((c) => c.name === "sales").map((c) => c.args.slice(1, 3)), [
    ["2024-01-01", "2024-12-31"], ["2022-12-31", "2023-12-31"],
  ]);
});

test("AI tool is staff-only, permission-gated and uses server-derived tenant and branch", () => {
  const tool = catalog.slice(catalog.indexOf("const getSalesInsightsTool"), catalog.indexOf("const getTopProductsTool"));
  assert.match(tool, /surfaces: \["staff"\]/);
  assert.match(tool, /permission: "report.view"/);
  assert.match(tool, /additionalProperties: false/);
  assert.match(tool, /staffReportLocation\(ec\)/);
  assert.match(tool, /getSalesInsights\(ec\.tenantId, from, to, scope\.locationId, period\)/);
  assert.match(tool, /period = enumVal\(args, "period", \[[^\n]+\] as const, false\)/);
  assert.doesNotMatch(tool, /tenantId: \{/);
  assert.match(assistant, /get_sales_insights/);
  const diagnostic = catalog.slice(catalog.indexOf("const getSalesDiagnosticTool"), catalog.indexOf("const getTopProductsTool"));
  assert.match(diagnostic, /permission: "report.view"/);
  assert.match(diagnostic, /enumVal\(args, "topic"/);
  assert.match(diagnostic, /staffReportLocation\(ec\)/);
  assert.match(diagnostic, /getSalesDiagnostic\(ec\.tenantId, topic, from, to, scope\.locationId, period\)/);
  assert.match(diagnostic, /period = enumVal\(args, "period", \[[^\n]+\] as const, false\)/);
});

test("real tool registry and runtime reject customer, missing permission, missing session and unknown fields", async () => {
  const deps = { auditAttempt: async () => undefined, reportFailure: async () => undefined };
  for (const name of ["get_sales_insights", "get_sales_diagnostic"]) {
    const tool = ALL_TOOLS.find((candidate) => candidate.name === name)!;
    assert.ok(tool);
    assert.ok(staffTools(new Set(["report.view"])).includes(tool));
    assert.ok(!staffTools(new Set()).includes(tool));
    assert.ok(!customerTools().includes(tool));
    const customer = await __toolLoopTest.runApproved({ tool, execCtx: { tenantId: "tenant-a", surface: "customer", actor: "fixture" }, input: {} }, deps);
    assert.equal(customer.result.ok, false);
    const noSession = await __toolLoopTest.runApproved({ tool, execCtx: { tenantId: "tenant-a", surface: "staff", actor: "fixture" }, input: {} }, deps);
    assert.equal(noSession.result.ok, false);
    const noPermission: ExecCtx = { tenantId: "tenant-a", surface: "staff", actor: "fixture", ctx: { scope: "admin", admin: { id: "1", tenant_id: "tenant-a" }, __bmsPerms: new Set(),
      __bmsModuleAccess: { "tenant-a": Promise.resolve({ enforced: false, modules: [] }) } } };
    assert.equal((await __toolLoopTest.runApproved({ tool, execCtx: noPermission, input: {} }, deps)).result.ok, false);
    const authorized: ExecCtx = { ...noPermission, ctx: { ...noPermission.ctx, __bmsPerms: new Set(["report.view"]) } };
    const closed = await __toolLoopTest.runApproved({ tool, input: {}, execCtx: { ...authorized,
      ctx: { ...authorized.ctx, __bmsModuleAccess: { "tenant-a": Promise.resolve({ enforced: true, modules: ["PURCHASING"] }) } } } }, deps);
    assert.equal(closed.result.ok, false);
    assert.match(closed.trace.summary, /POS \/ ORDERS/, "a shop without sales modules is refused");
    const unknown = await __toolLoopTest.runApproved({ tool, execCtx: authorized, input: { tenantId: "other-tenant" } }, deps);
    assert.equal(unknown.result.ok, false);
    assert.match(unknown.trace.summary, /tenantId/);
    const conflict = await __toolLoopTest.runApproved({ tool, execCtx: authorized,
      input: { ...(name === "get_sales_diagnostic" ? { topic: "PROFIT" } : {}), period: "TODAY", from: "2026-10-01" } }, deps);
    assert.equal(conflict.result.ok, false);
    assert.match(conflict.trace.summary, /ห้ามส่งช่วงวันพร้อม period/);
  }
  assert.equal(enumVal({}, "period", ["TODAY"] as const, false), undefined);
  assert.throws(() => enumVal({ period: "INVALID" }, "period", ["TODAY"] as const, false));
});

test("specialist diagnostics reuse verified reports and keep missing costs and raw notes out of model data", async () => {
  const { service } = harness();
  const discount = await service.getSalesDiagnostic("tenant-a", "DISCOUNTS", "2026-10-01", "2026-10-02", "branch-a");
  assert.equal(discount.discountPerformance.discountAmount, 100);
  assert.doesNotMatch(JSON.stringify(discount), /privateValue/);
  const profit = await service.getSalesDiagnostic("tenant-a", "PROFIT", "2026-10-01", "2026-10-02", "branch-a");
  assert.equal(profit.profit.grossProfit, null);
  assert.equal(profit.profit.cost, null);
  assert.equal(profit.profit.missingCostLineCount, 1);
  const returns = await service.getSalesDiagnostic("tenant-a", "RETURNS", "2026-10-01", "2026-10-02", "branch-a");
  assert.deepEqual(returns.posReturns.recordedReasonCodes, [{ code: "DAMAGED", count: 2 }, { code: "UNSPECIFIED", count: 1 }]);
  assert.equal(returns.posReturns.settledAmount, 100);
  assert.doesNotMatch(JSON.stringify(returns), /private raw note|private name|PRIVATE_NAME|returnedBy|reasonText/);
});

test("provider failure after a verified sales read never invents a figure or reruns the read", async () => {
  let reads = 0;
  let rounds = 0;
  const fakeTool: BmsTool = { name: "get_sales_insights", surfaces: ["staff"], permission: "report.view",
    description: "Fixture sales evidence", inputSchema: { type: "object", properties: {} },
    execute: async () => { reads += 1; return { ok: true, data: { netRevenue: 987654321, source: "/admin/reports" } }; } };
  const ec: ExecCtx = { tenantId: "tenant-a", surface: "staff", actor: "fixture@example.invalid",
    ctx: { scope: "admin", admin: { id: "123" }, __bmsPerms: new Set(["report.view"]) } };
  const result = await __toolLoopTest.run({ tenantId: "tenant-a", system: "test", messages: [{ role: "user", content: "ยอดขายเท่าไร" }],
    tools: [fakeTool], execCtx: ec }, {
    resolveCredentials: async () => ({ apiKey: "test-only", model: "test-model", provider: "anthropic", baseUrl: "https://example.invalid", source: "byok", usageEventId: "test-usage" }),
    recordProviderAttempt: async () => undefined, finalizeUsage: async () => undefined,
    auditAttempt: async () => undefined, reportFailure: async () => undefined,
    callProvider: async () => {
      rounds += 1;
      if (rounds > 1) throw new Error("synthetic provider outage");
      return { stop_reason: "tool_use", content: [{ type: "tool_use", id: "sales-read", name: "get_sales_insights", input: {} }], usage: { input_tokens: 1, output_tokens: 1 } };
    },
  });
  assert.equal(reads, 1);
  assert.equal(result.usedAi, true);
  assert.doesNotMatch(result.reply, /987654321/);
});

test("a text-only financial model reply cannot claim unverified sales figures", async () => {
  const ec: ExecCtx = { tenantId: "tenant-a", surface: "staff", actor: "fixture@example.invalid",
    ctx: { scope: "admin", admin: { id: "123" }, __bmsPerms: new Set(["report.view"]) } };
  const result = await __toolLoopTest.run({ tenantId: "tenant-a", system: "test",
    messages: [{ role: "user", content: "เดือนนี้ยอดขายเท่าไร" }], tools: [], execCtx: ec }, {
    resolveCredentials: async () => ({ apiKey: "test-only", model: "test-model", provider: "anthropic", baseUrl: "https://example.invalid", source: "byok", usageEventId: "test-usage" }),
    recordProviderAttempt: async () => undefined, finalizeUsage: async () => undefined,
    auditAttempt: async () => undefined, reportFailure: async () => undefined,
    callProvider: async () => ({ stop_reason: "end_turn", content: [{ type: "text", text: "ยอดขายเดือนนี้ 987654321 บาท กำไรดีมาก" }], usage: { input_tokens: 1, output_tokens: 1 } }),
  });
  assert.doesNotMatch(result.reply, /987654321|กำไรดีมาก/);
  assert.match(result.reply, /\/admin\/reports/);
  assert.match(result.reply, /ตรวจ.*ไม่ได้/);
});

test("annual tax request explains monthly scope instead of claiming missing report evidence", async () => {
  const result = await __toolLoopTest.run({ tenantId: "tenant-a", system: "test",
    messages: [{ role: "user", content: "รายงานภาษี ประจำปี 2569 ให้หน่อย" }], tools: [],
    execCtx: { tenantId: "tenant-a", surface: "staff", actor: "fixture@example.invalid",
      ctx: { scope: "admin", admin: { id: "123" }, __bmsPerms: new Set(["report.view"]) } } }, {
    resolveCredentials: async () => ({ apiKey: "test-only", model: "test-model", provider: "anthropic", baseUrl: "https://example.invalid", source: "byok", usageEventId: "test-usage" }),
    recordProviderAttempt: async () => undefined, finalizeUsage: async () => undefined,
    auditAttempt: async () => undefined, reportFailure: async () => undefined,
    callProvider: async () => ({ stop_reason: "end_turn", content: [{ type: "text", text: "รายงานภาษีพร้อมแล้ว" }], usage: { input_tokens: 1, output_tokens: 1 } }),
  });
  assert.match(result.reply, /ครั้งละหนึ่งเดือน/);
  assert.match(result.reply, /ภาษีขายกับภาษีซื้อ/);
  assert.doesNotMatch(result.reply, /พร้อมแล้ว|ยังไม่มีผลอ่านรายงาน/);
});

test("verified generated tax report returns its actual download link", async () => {
  const tool: BmsTool = { name: "generate_report", surfaces: ["staff"], permission: "report.view",
    description: "Fixture report export", inputSchema: { type: "object", properties: {} },
    execute: async () => ({ ok: true, data: { fileUrl: "/api/bms/reports/download/42", reportType: "VAT_SALES", format: "XLSX" } }) };
  let round = 0;
  const result = await __toolLoopTest.run({ tenantId: "tenant-a", system: "test",
    messages: [{ role: "user", content: "สร้างไฟล์รายงานภาษีขายเดือนพฤศจิกายน 2569 เป็น Excel" }], tools: [tool],
    execCtx: { tenantId: "tenant-a", surface: "staff", actor: "fixture@example.invalid",
      ctx: { scope: "admin", admin: { id: "123" }, __bmsPerms: new Set(["report.view"]) } } }, {
    resolveCredentials: async () => ({ apiKey: "test-only", model: "test-model", provider: "anthropic", baseUrl: "https://example.invalid", source: "byok", usageEventId: "test-usage" }),
    recordProviderAttempt: async () => undefined, finalizeUsage: async () => undefined,
    auditAttempt: async () => undefined, reportFailure: async () => undefined,
    callProvider: async () => ++round === 1
      ? { stop_reason: "tool_use", content: [{ type: "tool_use", id: "tax-export", name: "generate_report", input: {} }], usage: { input_tokens: 1, output_tokens: 1 } }
      : { stop_reason: "end_turn", content: [{ type: "text", text: "สร้างไฟล์แล้ว /api/bms/reports/download/999" }], usage: { input_tokens: 1, output_tokens: 1 } },
  });
  assert.match(result.reply, /\/api\/bms\/reports\/download\/42/);
  assert.doesNotMatch(result.reply, /download\/999|ยังไม่มีผลอ่านรายงาน/);
});

test("provider failure after creating a file still returns the verified download link", async () => {
  const tool: BmsTool = { name: "generate_report", surfaces: ["staff"], permission: "report.view",
    description: "Fixture report export", inputSchema: { type: "object", properties: {} },
    execute: async () => ({ ok: true, data: { fileUrl: "/api/bms/reports/download/42", reportType: "VAT_SALES", format: "XLSX" } }) };
  let round = 0;
  const result = await __toolLoopTest.run({ tenantId: "tenant-a", system: "test",
    messages: [{ role: "user", content: "สร้างไฟล์รายงานภาษีขายเดือนพฤศจิกายน 2569 เป็น Excel" }], tools: [tool],
    execCtx: { tenantId: "tenant-a", surface: "staff", actor: "fixture@example.invalid",
      ctx: { scope: "admin", admin: { id: "123" }, __bmsPerms: new Set(["report.view"]) } } }, {
    resolveCredentials: async () => ({ apiKey: "test-only", model: "test-model", provider: "anthropic", baseUrl: "https://example.invalid", source: "byok", usageEventId: "test-usage" }),
    recordProviderAttempt: async () => undefined, finalizeUsage: async () => undefined,
    auditAttempt: async () => undefined, reportFailure: async () => undefined,
    callProvider: async () => ++round === 1
      ? { stop_reason: "tool_use", content: [{ type: "tool_use", id: "tax-export", name: "generate_report", input: {} }], usage: { input_tokens: 1, output_tokens: 1 } }
      : Promise.reject(new Error("FAKE provider outage")),
  });
  assert.match(result.reply, /download\/42/);
  assert.equal(result.trace[0].ok, true);
});

test("email report proposal is never described as sent despite a misleading model reply", async () => {
  const tool: BmsTool = { name: "email_report", surfaces: ["staff"], permission: "report.email", sensitive: true,
    description: "Fixture email proposal", inputSchema: { type: "object", properties: {} },
    execute: async () => ({ ok: true, data: { fileUrl: "/api/bms/reports/download/43", reportType: "VAT_PURCHASE", format: "CSV" },
      proposal: { tool: "email_report", mutation: "bmsEmailReport", args: { fileId: 43, to: "accountant@example.invalid" }, summary: "FAKE recipient review" } }) };
  let round = 0;
  const result = await __toolLoopTest.run({ tenantId: "tenant-a", system: "test",
    messages: [{ role: "user", content: "ส่งไฟล์รายงานภาษีซื้อเดือนพฤศจิกายน 2569 CSV ทางอีเมล" }], tools: [tool],
    execCtx: { tenantId: "tenant-a", surface: "staff", actor: "fixture@example.invalid",
      ctx: { scope: "admin", admin: { id: "123", tenant_id: "tenant-a" }, __bmsPerms: new Set(["report.view", "report.email"]),
        // A shop that never opted in to module access (10.179).
        __bmsModuleAccess: { "tenant-a": Promise.resolve({ available: true, enforced: false, modules: [] }) } } } }, {
    resolveCredentials: async () => ({ apiKey: "test-only", model: "test-model", provider: "anthropic", baseUrl: "https://example.invalid", source: "byok", usageEventId: "test-usage" }),
    recordProviderAttempt: async () => undefined, finalizeUsage: async () => undefined,
    auditAttempt: async () => undefined, reportFailure: async () => undefined,
    callProvider: async () => ++round === 1
      ? { stop_reason: "tool_use", content: [{ type: "tool_use", id: "tax-email", name: "email_report", input: {} }], usage: { input_tokens: 1, output_tokens: 1 } }
      : { stop_reason: "end_turn", content: [{ type: "text", text: "ส่งอีเมลแล้ว" }], usage: { input_tokens: 1, output_tokens: 1 } },
  });
  assert.equal(result.proposals[0]?.mutation, "bmsEmailReport");
  assert.match(result.reply, /download\/43/);
  assert.match(result.reply, /รอ.*ยืนยัน/);
  assert.doesNotMatch(result.reply, /ส่งอีเมลแล้ว/);
});

test("financial fallback respects report permission and a verified report read", async () => {
  const base: ExecCtx = { tenantId: "tenant-a", surface: "staff", actor: "fixture@example.invalid",
    ctx: { scope: "admin", admin: { id: "123" }, __bmsPerms: new Set() } };
  const deps = {
    resolveCredentials: async () => ({ apiKey: "test-only", model: "test-model", provider: "anthropic" as const,
      baseUrl: "https://example.invalid", source: "byok" as const, usageEventId: "test-usage" }),
    recordProviderAttempt: async () => undefined, finalizeUsage: async () => undefined,
    auditAttempt: async () => undefined, reportFailure: async () => undefined,
  };
  const denied = await __toolLoopTest.run({ tenantId: "tenant-a", system: "test",
    messages: [{ role: "user", content: "กำไรเท่าไร" }], tools: [], execCtx: base }, {
    ...deps, callProvider: async () => ({ stop_reason: "end_turn", content: [{ type: "text", text: "กำไร 900 บาท" }], usage: { input_tokens: 1, output_tokens: 1 } }),
  });
  assert.doesNotMatch(denied.reply, /900|\/admin\/reports/);
  assert.match(denied.reply, /ไม่มีสิทธิ์/);

  const tool: BmsTool = { name: "get_sales_summary", surfaces: ["staff"], permission: "report.view",
    description: "Fixture verified sales report", inputSchema: { type: "object", properties: {} },
    execute: async () => ({ ok: true, data: { netRevenue: 123, period: "2026-12" } }) };
  let round = 0;
  const permitted = await __toolLoopTest.run({ tenantId: "tenant-a", system: "test",
    messages: [{ role: "user", content: "ยอดขายเดือนนี้เท่าไร" }], tools: [tool],
    execCtx: { ...base, ctx: { ...base.ctx, __bmsPerms: new Set(["report.view"]) } } }, {
    ...deps, callProvider: async () => ++round === 1
      ? { stop_reason: "tool_use", content: [{ type: "tool_use", id: "report-read", name: "get_sales_summary", input: {} }], usage: { input_tokens: 1, output_tokens: 1 } }
      : { stop_reason: "end_turn", content: [{ type: "text", text: "ยอดขายสุทธิ 123 บาท จากรายงานเดือน 2026-12" }], usage: { input_tokens: 1, output_tokens: 1 } },
  });
  assert.equal(permitted.reply, "ยอดขายสุทธิ 123 บาท จากรายงานเดือน 2026-12");
  assert.equal(permitted.trace.find((entry) => entry.tool === "get_sales_summary")?.ok, true);
});

test("a model currency claim conflicting with verified report data is not sent", async () => {
  const tool: BmsTool = { name: "get_sales_summary", surfaces: ["staff"], permission: "report.view",
    description: "Fixture verified report", inputSchema: { type: "object", properties: {} },
    execute: async () => ({ ok: true, data: { netRevenue: 123, refundTotal: 7, period: "2026-12" } }) };
  let round = 0;
  const result = await __toolLoopTest.run({ tenantId: "tenant-a", system: "test",
    messages: [{ role: "user", content: "ยอดขายเดือนนี้เท่าไร" }], tools: [tool],
    execCtx: { tenantId: "tenant-a", surface: "staff", actor: "fixture@example.invalid",
      ctx: { scope: "admin", admin: { id: "123" }, __bmsPerms: new Set(["report.view"]) } } }, {
    resolveCredentials: async () => ({ apiKey: "test-only", model: "test-model", provider: "anthropic", baseUrl: "https://example.invalid", source: "byok", usageEventId: "test-usage" }),
    recordProviderAttempt: async () => undefined, finalizeUsage: async () => undefined,
    auditAttempt: async () => undefined, reportFailure: async () => undefined,
    callProvider: async () => ++round === 1
      ? { stop_reason: "tool_use", content: [{ type: "tool_use", id: "report-read", name: "get_sales_summary", input: {} }], usage: { input_tokens: 1, output_tokens: 1 } }
      : { stop_reason: "end_turn", content: [{ type: "text", text: "ยอดขายสุทธิ 987654321 บาท" }], usage: { input_tokens: 1, output_tokens: 1 } },
  });
  assert.doesNotMatch(result.reply, /987654321/);
  assert.match(result.reply, /\/admin\/reports/);
});

test("missing financial facts cannot become an optimistic observation", async () => {
  const tool: BmsTool = { name: "get_sales_summary", surfaces: ["staff"], permission: "report.view",
    description: "Fixture report with missing facts", inputSchema: { type: "object", properties: {} },
    execute: async () => ({ ok: true, data: { netRevenue: null, period: "unknown" } }) };
  let round = 0;
  const result = await __toolLoopTest.run({ tenantId: "tenant-a", system: "test",
    messages: [{ role: "user", content: "ยอดขายเป็นอย่างไร" }], tools: [tool],
    execCtx: { tenantId: "tenant-a", surface: "staff", actor: "fixture@example.invalid",
      ctx: { scope: "admin", admin: { id: "123" }, __bmsPerms: new Set(["report.view"]) } } }, {
    resolveCredentials: async () => ({ apiKey: "test-only", model: "test-model", provider: "anthropic", baseUrl: "https://example.invalid", source: "byok", usageEventId: "test-usage" }),
    recordProviderAttempt: async () => undefined, finalizeUsage: async () => undefined,
    auditAttempt: async () => undefined, reportFailure: async () => undefined,
    callProvider: async () => ++round === 1
      ? { stop_reason: "tool_use", content: [{ type: "tool_use", id: "missing-read", name: "get_sales_summary", input: {} }], usage: { input_tokens: 1, output_tokens: 1 } }
      : { stop_reason: "end_turn", content: [{ type: "text", text: "ยอดขายดีมาก ควรขยายร้าน" }], usage: { input_tokens: 1, output_tokens: 1 } },
  });
  assert.doesNotMatch(result.reply, /ยอดขายดีมาก|ขยายร้าน/);
  assert.match(result.reply, /ตรวจ.*ไม่ได้/);
});

test("net sales cannot be relabeled as profit by a model", async () => {
  const tool: BmsTool = { name: "get_sales_summary", surfaces: ["staff"], permission: "report.view",
    description: "Fixture sales only", inputSchema: { type: "object", properties: {} },
    execute: async () => ({ ok: true, data: { netRevenue: 123 } }) };
  let round = 0;
  const result = await __toolLoopTest.run({ tenantId: "tenant-a", system: "test",
    messages: [{ role: "user", content: "กำไรสุทธิเดือนนี้เท่าไร" }], tools: [tool],
    execCtx: { tenantId: "tenant-a", surface: "staff", actor: "fixture@example.invalid",
      ctx: { scope: "admin", admin: { id: "123" }, __bmsPerms: new Set(["report.view"]) } } }, {
    resolveCredentials: async () => ({ apiKey: "test-only", model: "test-model", provider: "anthropic", baseUrl: "https://example.invalid", source: "byok", usageEventId: "test-usage" }),
    recordProviderAttempt: async () => undefined, finalizeUsage: async () => undefined,
    auditAttempt: async () => undefined, reportFailure: async () => undefined,
    callProvider: async () => ++round === 1
      ? { stop_reason: "tool_use", content: [{ type: "tool_use", id: "sales-only", name: "get_sales_summary", input: {} }], usage: { input_tokens: 1, output_tokens: 1 } }
      : { stop_reason: "end_turn", content: [{ type: "text", text: "กำไรสุทธิ 123 บาท" }], usage: { input_tokens: 1, output_tokens: 1 } },
  });
  assert.doesNotMatch(result.reply, /กำไรสุทธิ 123/);
  assert.match(result.reply, /ตรวจ.*ไม่ได้/);
});

test("verified gross profit remains answerable while net profit remains unverified", async () => {
  const tool: BmsTool = { name: "get_sales_diagnostic", surfaces: ["staff"], permission: "report.view",
    description: "Fixture gross profit diagnostic", inputSchema: { type: "object", properties: { topic: { type: "string" } } },
    execute: async () => ({ ok: true, data: { profit: { grossProfit: 50, revenue: 123, cost: 73 } } }) };
  const run = async (question: string) => {
    let round = 0;
    return __toolLoopTest.run({ tenantId: "tenant-a", system: "test",
      messages: [{ role: "user", content: question }], tools: [tool],
      execCtx: { tenantId: "tenant-a", surface: "staff", actor: "fixture@example.invalid",
        ctx: { scope: "admin", admin: { id: "123" }, __bmsPerms: new Set(["report.view"]) } } }, {
      resolveCredentials: async () => ({ apiKey: "test-only", model: "test-model", provider: "anthropic", baseUrl: "https://example.invalid", source: "byok", usageEventId: "test-usage" }),
      recordProviderAttempt: async () => undefined, finalizeUsage: async () => undefined,
      auditAttempt: async () => undefined, reportFailure: async () => undefined,
      callProvider: async () => ++round === 1
        ? { stop_reason: "tool_use", content: [{ type: "tool_use", id: "profit-read", name: "get_sales_diagnostic", input: { topic: "PROFIT" } }], usage: { input_tokens: 1, output_tokens: 1 } }
        : { stop_reason: "end_turn", content: [{ type: "text", text: `${question.includes("สุทธิ") ? "กำไรสุทธิ" : "กำไรขั้นต้น"} 50 บาท` }], usage: { input_tokens: 1, output_tokens: 1 } },
    });
  };
  assert.equal((await run("กำไรขั้นต้นเท่าไร")).reply, "กำไรขั้นต้น 50 บาท");
  assert.doesNotMatch((await run("กำไรสุทธิเท่าไร")).reply, /กำไรสุทธิ 50/);
});

async function financialReply(question: string, reply: string, tool?: BmsTool) {
  let round = 0;
  return (await __toolLoopTest.run({ tenantId: "tenant-a", system: "test", messages: [{ role: "user", content: question }],
    tools: tool ? [tool] : [], execCtx: { tenantId: "tenant-a", surface: "staff", actor: "fixture@example.invalid",
      ctx: { scope: "admin", admin: { id: "123" }, __bmsPerms: new Set(["report.view", "payment.refund"]) } } }, {
    resolveCredentials: async () => ({ apiKey: "test-only", model: "test-model", provider: "anthropic", baseUrl: "https://example.invalid", source: "byok", usageEventId: "test-usage" }),
    recordProviderAttempt: async () => undefined, finalizeUsage: async () => undefined,
    auditAttempt: async () => undefined, reportFailure: async () => undefined,
    callProvider: async () => tool && ++round === 1
      ? { stop_reason: "tool_use", content: [{ type: "tool_use", id: "fixture-call", name: tool.name, input: {} }], usage: { input_tokens: 1, output_tokens: 1 } }
      : { stop_reason: "end_turn", content: [{ type: "text", text: reply }], usage: { input_tokens: 1, output_tokens: 1 } },
  })).reply;
}
const fixtureTool = (name: string, execute: BmsTool["execute"]): BmsTool => ({ name, surfaces: ["staff"], permission: null,
  description: "Fixture", inputSchema: { type: "object", properties: {} }, execute }) as BmsTool;

test("a how-to answer from a verified guide is not replaced by the missing-figures notice", async () => {
  const guide = fixtureTool("search_system_guides", async () => ({ ok: true, data: { guides: [{ steps: ["เปิด /admin/tax"], faq: "ภาษีมูลค่าเพิ่ม 7%" }] } }));
  const answer = "เปิดหน้า /admin/tax เลือกเดือน แล้วกดดาวน์โหลด ภาษีมูลค่าเพิ่มคือ 7%";
  assert.equal(await financialReply("ออกรายงานภาษีขายจากหน้าไหน", answer, guide), answer);
  assert.match(await financialReply("ดูยอดขายจากหน้าไหน", "เปิด /admin/reports เดือนนี้ขายได้ 987654321", guide), /ตรวจ.*ไม่ได้/);
  assert.match(await financialReply("เดือนนี้ยอดขายเท่าไร", "ยอดขายดีมาก", guide), /ตรวจ.*ไม่ได้/);
  assert.match(await financialReply("ดูยอดขายจากหน้าไหน", "เปิด /admin/reports"), /ตรวจ.*ไม่ได้/, "no guide was read");
});

test("a pending refund proposal and a supported refund lookup keep their own answer", async () => {
  const refund: BmsTool = { sensitive: true, ...fixtureTool("refund_fixture", async () => ({ ok: true, proposal: { tool: "refund_fixture", mutation: "bmsRefund",
    args: { orderId: "8812", amount: 1500 }, summary: "คืนเงิน 1,500 บาท ออเดอร์ 8812" } })) };
  const answer = "เตรียมคำขอคืนเงิน 1,500 บาท ของออเดอร์ 8812 แล้ว กรุณาตรวจและกดยืนยัน";
  assert.equal(await financialReply("คืนเงินออเดอร์ 8812", answer, refund), answer);
  assert.match(await financialReply("คืนเงินออเดอร์ 8812", "คืนเงิน 9,999 บาทแล้ว", refund), /ตรวจ.*ไม่ได้/);
  const payments = fixtureTool("list_payments", async () => ({ ok: true, data: { payments: [{ orderId: "8812", status: "REFUNDED", amount: 1500 }] } }));
  const found = "ออเดอร์ 8812 คืนเงินแล้ว 1,500 บาท";
  assert.equal(await financialReply("ออเดอร์ไหนคืนเงินแล้วบ้าง", found, payments), found);
  assert.match(await financialReply("กำไรเดือนนี้", "กำไร 1,500 บาท", payments), /ตรวจ.*ไม่ได้/, "payments are not evidence of profit");
});
