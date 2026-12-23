import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { loadWithStubs } from "./testing/webhookHarness.mts";
import { pgDateText } from "../apps/web/lib/bms/pgDate.ts";

const root = new URL("../", import.meta.url);
const dashboard = readFileSync(new URL("apps/web/lib/bms/dashboard.ts", root), "utf8");
const reports = readFileSync(new URL("apps/web/lib/bms/reports.ts", root), "utf8");
const refundPath = new URL("apps/web/lib/bms/reportRefunds.ts", root);
const liveDashboard = readFileSync(new URL("apps/web/app/(main)/live-dashboard/page.tsx", root), "utf8");
const catalog = readFileSync(new URL("apps/web/lib/bms/tools/catalog.ts", root), "utf8");

test("dashboard and sales report use the same completed, merchandise-capped refund events", () => {
  const refunds = readFileSync(refundPath, "utf8");
  assert.match(dashboard, /getCompletedMerchandiseRefunds\(/);
  assert.match(reports, /getCompletedMerchandiseRefunds\(/);
  assert.match(refunds, /bms_pos_refund_allocations/);
  assert.match(refunds, /a\.status='COMPLETED'/);
  assert.match(refunds, /p\.status='REFUNDED'/);
  assert.match(refunds, /PARTITION BY order_id ORDER BY occurred_at, event_id/);
  assert.match(refunds, /total_amount - COALESCE\(SUM\(amount\) OVER/);
  assert.match(refunds, /location_id = ANY\(/);
});

test("refund read preserves tenant, branch and Bangkok date range and groups completed events", async () => {
  const reads: { sql: string; params: unknown[] }[] = [];
  const service = loadWithStubs("apps/web/lib/bms/reportRefunds.ts", {
    "./pgDate": { pgDateText },
    "@/lib/db": { query: async (sql: string, params: unknown[]) => {
      reads.push({ sql, params });
      return { rows: [
        { day: "2026-11-30", refund_amount: "12.50" },
        { day: "2026-12-01", refund_amount: "7.50" },
      ] };
    } },
  });
  const result = await service.getCompletedMerchandiseRefunds(
    "FAKE-tenant", "Asia/Bangkok", ["FAKE-branch"], "2026-11-30", "2026-12-01"
  );
  assert.equal(result.total, 20);
  assert.deepEqual([...result.byDay], [["2026-11-30", 12.5], ["2026-12-01", 7.5]]);
  assert.deepEqual(reads[0].params, ["FAKE-tenant", "Asia/Bangkok", ["FAKE-branch"], "2026-11-30", "2026-12-01"]);
  assert.match(reads[0].sql, /occurred_at AT TIME ZONE \$2/);
});

test("dashboard keeps returned receipts and subtracts refunds on their completion date", () => {
  assert.match(dashboard, /FINANCIAL_ORDER_STATUSES = \[\.\.\.PAID, "RETURNED"\]/);
  assert.match(dashboard, /revenueTotal: Number\(s\.revenue_total\) - refunds\.total/);
  assert.match(dashboard, /revenueToday: Number\(s\.revenue_today\) - \(refunds\.byDay\.get\(todayKey\) \?\? 0\)/);
  assert.match(dashboard, /revenue: Number\(r\.revenue\) - \(refunds\.byDay\.get\(day\) \?\? 0\)/);
});

test("all-time staff sales tool distinguishes original receipts, refunds and net sales", () => {
  assert.match(reports, /getLifetimeSalesSummary[\s\S]*?getCompletedMerchandiseRefunds\(tenantId, timeZone, null\)/);
  assert.match(reports, /refundTotal: refunds\.total/);
  assert.match(reports, /netRevenue: revenue - refunds\.total/);
});

test("live dashboard compares net daily sales and labels channel amounts as gross", () => {
  assert.match(reports, /byDay: byDay\.rows\.map\(\(x: any\) => \(\{[\s\S]*?netRevenue: Number\(x\.revenue\) - \(refunds\.byDay\.get\(toISO\(x\.day\)\) \?\? 0\)/);
  assert.match(liveDashboard, /const revenueToday = Number\(todaySales\?\.netRevenue/);
  assert.match(liveDashboard, /yesterdayPoint\?\.netRevenue/);
  assert.match(liveDashboard, /ยอดขายก่อนหักคืนเงินตามช่องทาง/);
});

test("staff AI dashboard carries sample size, store timezone and calculation limits", () => {
  const tool = catalog.slice(catalog.indexOf('name: "get_dashboard"'), catalog.indexOf('name: "generate_report"'));
  assert.match(dashboard, /paid_receipt_count/);
  assert.match(dashboard, /timeZone,/);
  assert.match(tool, /metricDefinitions:/);
  assert.match(tool, /paidReceiptCount/);
  assert.match(tool, /completed refunds/);
  assert.match(tool, /shipping/);
});
