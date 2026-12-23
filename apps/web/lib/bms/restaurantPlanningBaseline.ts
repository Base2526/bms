import "server-only";
import { query } from "@/lib/db";
import { allowedLocationIdsForUser } from "./locations";
import { getProfitSummary } from "./reports";
import { resolveStoreTimezone } from "./storeLocale";
import { suggestLaunchInputFromActuals } from "./restaurantLaunchPlanning";

// Real-data baseline for the opening/expansion planner: per allowed branch, what the shop actually
// sold over a past period, and planner inputs suggested from it. Read-only. Revenue and cost of
// sales come from getProfitSummary (net of completed refunds, sale-time cost snapshots), so the
// figures match /admin/reports; cost stays null when any sold line has no cost.

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_BRANCHES = 20;
const PAID = ["PAID", "PACKING", "SHIPPED", "COMPLETED"];

function period(from: unknown, to: unknown) {
  if (typeof from !== "string" || typeof to !== "string" || !DATE.test(from) || !DATE.test(to)) throw new Error("RESTAURANT_BASELINE_INVALID_RANGE");
  const days = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
  if (!Number.isFinite(days) || days < 7 || days > 366) throw new Error("RESTAURANT_BASELINE_INVALID_RANGE");
  return { from, to, days };
}
const toMinor = (value: number) => BigInt(Math.round(value * 100));
const money = (minor: bigint | null) => minor == null ? null : `${minor < 0n ? "-" : ""}${(minor < 0n ? -minor : minor) / 100n}.${String((minor < 0n ? -minor : minor) % 100n).padStart(2, "0")}`;

export async function restaurantPlanningBaseline(tenantId: string, actorId: string, args: { fromDate: unknown; toDate: unknown }) {
  const range = period(args.fromDate, args.toDate);
  const allowed = await allowedLocationIdsForUser(tenantId, actorId);
  const timeZone = await resolveStoreTimezone(tenantId);
  const profileRow = await query<{ currency: string | null }>("SELECT currency FROM bms_store_profile WHERE tenant_id=$1", [tenantId]);
  const currency = profileRow.rows[0]?.currency?.toUpperCase() ?? null;
  const activity = await query<any>(
    `WITH bounds AS (SELECT ($2::date::timestamp AT TIME ZONE $4) AS lo, (($3::date + 1)::timestamp AT TIME ZONE $4) AS hi)
     SELECT l.id, l.code, l.name,
            (SELECT COUNT(*)::int FROM bms_orders o, bounds b WHERE o.tenant_id=l.tenant_id AND o.location_id=l.id
               AND o.status = ANY($5::text[]) AND COALESCE(o.paid_at,o.created_at) >= b.lo AND COALESCE(o.paid_at,o.created_at) < b.hi) AS orders,
            (SELECT COUNT(DISTINCT (COALESCE(o.paid_at,o.created_at) AT TIME ZONE $4)::date)::int FROM bms_orders o, bounds b
              WHERE o.tenant_id=l.tenant_id AND o.location_id=l.id AND o.status = ANY($5::text[])
                AND COALESCE(o.paid_at,o.created_at) >= b.lo AND COALESCE(o.paid_at,o.created_at) < b.hi) AS sales_days,
            (SELECT COUNT(*)::int FROM bms_restaurant_checks c, bounds b WHERE c.tenant_id=l.tenant_id AND c.location_id=l.id
               AND c.status='PAID' AND c.opened_at >= b.lo AND c.opened_at < b.hi) AS paid_checks,
            (SELECT COALESCE(SUM(c.guest_count),0)::int FROM bms_restaurant_checks c, bounds b WHERE c.tenant_id=l.tenant_id AND c.location_id=l.id
               AND c.status='PAID' AND c.opened_at >= b.lo AND c.opened_at < b.hi) AS guests,
            (SELECT AVG(EXTRACT(EPOCH FROM (c.closed_at-c.opened_at))/60) FROM bms_restaurant_checks c, bounds b
              WHERE c.tenant_id=l.tenant_id AND c.location_id=l.id AND c.status='PAID' AND c.closed_at IS NOT NULL
                AND c.opened_at >= b.lo AND c.opened_at < b.hi) AS avg_table_minutes,
            (SELECT COALESCE(SUM(t.seats),0)::int FROM bms_restaurant_tables t WHERE t.tenant_id=l.tenant_id AND t.location_id=l.id
               AND t.active AND NOT t.blocked) AS active_seats
       FROM bms_locations l
      WHERE l.tenant_id=$1 AND l.active AND ($6::uuid[] IS NULL OR l.id = ANY($6::uuid[]))
      ORDER BY l.code NULLS LAST, l.name
      LIMIT ${MAX_BRANCHES + 1}`,
    [tenantId, range.from, range.to, timeZone, PAID, allowed]);
  const rows = activity.rows.slice(0, MAX_BRANCHES);
  const branches = [];
  for (const row of rows) {
    const profit = await getProfitSummary(tenantId, range.from, range.to, row.id);
    const revenueMinor = toMinor(Number(profit.revenue ?? 0));
    const costOfSalesMinor = profit.complete && profit.cost != null ? toMinor(Number(profit.cost)) : null;
    const actual = {
      periodDays: range.days, salesDays: Number(row.sales_days), orders: Number(row.orders), revenueMinor, costOfSalesMinor,
      paidChecks: Number(row.paid_checks), guests: Number(row.guests),
      avgTableMinutes: row.avg_table_minutes == null ? null : Number(row.avg_table_minutes), activeSeats: Number(row.active_seats),
    };
    branches.push({
      locationId: row.id, code: row.code ?? null, name: row.name,
      periodDays: actual.periodDays, salesDays: actual.salesDays, orders: actual.orders,
      netRevenue: money(revenueMinor), costOfSales: money(costOfSalesMinor), costComplete: profit.complete === true,
      missingCostLineCount: Number(profit.missingCostLineCount ?? 0),
      paidChecks: actual.paidChecks, guests: actual.guests,
      avgTableMinutes: actual.avgTableMinutes == null ? null : Math.round(actual.avgTableMinutes),
      activeSeats: actual.activeSeats,
      suggestion: suggestLaunchInputFromActuals(actual),
    });
  }
  return {
    from: range.from, to: range.to, periodDays: range.days, timeZone, currency,
    branchScope: allowed == null ? "ALL" : "RESTRICTED",
    truncated: activity.rows.length > MAX_BRANCHES,
    branches,
    caveat: "Past results from BMS orders, refunds and sale-time costs. Revenue excludes shipping; cost of sales excludes labour, rent, delivery and card fees. Review every suggested value before saving a scenario.",
  };
}
