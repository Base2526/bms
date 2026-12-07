/** Verified, bounded facts for the staff sales assistant. No model or UI computes money. */
import { query } from "@/lib/db";
import { getManagementReport, getPosReturnSummary, getProfitSummary, getSalesSummary, getTopSellingProducts } from "./reports";
import { listLowStockForSkus } from "./products";
import { resolveStoreTimezone } from "./storeLocale";

const PAID_STATUSES = ["PAID", "PACKING", "SHIPPED", "COMPLETED", "RETURNED"];
const PUBLIC_RETURN_REASONS = new Set(["DAMAGED", "WRONG_ITEM", "CUSTOMER_CHANGE", "PRICE_ERROR", "QUALITY_ISSUE", "OTHER"]);
export type SalesPeriodPreset = "TODAY" | "YESTERDAY" | "THIS_MONTH" | "LAST_MONTH" | "THIS_YEAR" | "LAST_YEAR";

export function salesPresetDates(preset: SalesPeriodPreset, timeZone: string, now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const value = (type: "year" | "month" | "day") => Number(parts.find((part) => part.type === type)?.value);
  const year = value("year"), month = value("month"), day = value("day");
  const key = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  const today = key(year, month, day);
  if (preset === "TODAY") return { from: today, to: today };
  if (preset === "YESTERDAY") {
    const yesterday = new Date(Date.UTC(year, month - 1, day - 1)).toISOString().slice(0, 10);
    return { from: yesterday, to: yesterday };
  }
  if (preset === "THIS_MONTH") return { from: key(year, month, 1), to: today };
  if (preset === "LAST_MONTH") {
    const first = new Date(Date.UTC(year, month - 2, 1));
    const last = new Date(Date.UTC(year, month - 1, 0));
    return { from: first.toISOString().slice(0, 10), to: last.toISOString().slice(0, 10) };
  }
  if (preset === "THIS_YEAR") return { from: key(year, 1, 1), to: today };
  return { from: key(year - 1, 1, 1), to: key(year - 1, 12, 31) };
}

async function readCustomerCounts(tenantId: string, from: string, to: string, locationId: string | null | undefined, timeZone: string) {
  const result = await query(
    `WITH in_period AS (
       SELECT o.customer_id, COALESCE(o.paid_at,o.created_at) AS paid_time
         FROM bms_orders o
        WHERE o.tenant_id=$1 AND o.status=ANY($2::text[])
          AND ($5::uuid IS NULL OR o.location_id=$5::uuid)
          AND COALESCE(o.paid_at,o.created_at) >= ($3::date::timestamp AT TIME ZONE $6)
          AND COALESCE(o.paid_at,o.created_at) < (($4::date + 1)::timestamp AT TIME ZONE $6)
     ), identified AS (
       SELECT customer_id, MIN(paid_time) AS first_in_period, COUNT(*)::int AS orders
         FROM in_period WHERE customer_id IS NOT NULL GROUP BY customer_id
     )
     SELECT COUNT(*)::int AS identified_customers,
            COUNT(*) FILTER (WHERE EXISTS (
              SELECT 1 FROM bms_orders prior
               WHERE prior.tenant_id=$1 AND prior.customer_id=i.customer_id
                 AND prior.status=ANY($2::text[])
                 AND COALESCE(prior.paid_at,prior.created_at) < i.first_in_period
            ))::int AS returning_customers,
            COALESCE(SUM(i.orders),0)::int AS identified_orders,
            (SELECT COUNT(*)::int FROM in_period WHERE customer_id IS NULL) AS anonymous_orders
       FROM identified i`,
    [tenantId, PAID_STATUSES, from, to, locationId || null, timeZone]
  );
  const row = result.rows[0];
  const identified = Number(row.identified_customers);
  const returning = Number(row.returning_customers);
  return { identifiedCustomers: identified, newCustomers: identified - returning,
    returningCustomers: returning, identifiedOrders: Number(row.identified_orders),
    anonymousOrders: Number(row.anonymous_orders) };
}

export function previousEqualPeriod(from: string, to: string) {
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) throw new Error("ช่วงวันที่ไม่ถูกต้อง");
  const days = Math.round((end - start) / 86_400_000) + 1;
  const date = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  return { from: date(start - days * 86_400_000), to: date(start - 86_400_000), days };
}

export function changePct(current: number, previous: number): number | null {
  // Match the existing management report's percentChange convention.
  return previous === 0 ? (current === 0 ? 0 : null) : ((current - previous) / Math.abs(previous)) * 100;
}

/** Existing specialist reports, reduced to facts suitable for a model context. */
export async function getSalesDiagnostic(
  tenantId: string, topic: "DISCOUNTS" | "PROFIT" | "RETURNS",
  from?: string | null, to?: string | null, locationId?: string | null, preset?: SalesPeriodPreset | null
) {
  if (preset && (from || to)) throw new Error("ห้ามส่งช่วงวันพร้อม period");
  const timeZone = await resolveStoreTimezone(tenantId);
  const dates = preset ? salesPresetDates(preset, timeZone) : null;
  from = dates?.from ?? from;
  to = dates?.to ?? to;
  if (topic === "DISCOUNTS") {
    const report = await getManagementReport(tenantId, from, to, locationId);
    return { topic, from: report.from, to: report.to, timeZone, locationId: locationId || null,
      source: "reports.getManagementReport.discountPerformance", reportPath: "/admin/reports",
      discountPerformance: report.discountPerformance,
      limitation: "Discounted orders and promotion lines are observational counts. No causal lift or profit claim follows from them." };
  }
  if (topic === "PROFIT") {
    const report = await getProfitSummary(tenantId, from, to, locationId);
    return { topic, from: report.from, to: report.to, timeZone, locationId: locationId || null,
      source: "reports.getProfitSummary", reportPath: "/admin/reports", profit: {
        revenue: report.revenue, cost: report.cost, knownCost: report.knownCost,
        grossProfit: report.profit, marginPct: report.marginPct, complete: report.complete,
        authoritative: report.authoritative, method: report.method, disclaimer: report.disclaimer,
        missingCostLineCount: report.missingCostLineCount, legacyCostLineCount: report.legacyCostLineCount,
      } };
  }
  const report = await getPosReturnSummary(tenantId, from, to, locationId);
  const sales = await getSalesSummary(tenantId, report.from, report.to, locationId);
  const reasons = new Map<string, number>();
  for (const reason of report.topReasons) {
    const code = PUBLIC_RETURN_REASONS.has(reason.reasonCode) ? reason.reasonCode : "UNSPECIFIED";
    reasons.set(code, (reasons.get(code) ?? 0) + reason.count);
  }
  return { topic, from: report.from, to: report.to, timeZone, locationId: locationId || null,
    source: "reports.getPosReturnSummary + reports.getSalesSummary", reportPath: "/admin/reports",
    posReturns: { returnCount: report.returnCount, requestedRefundAmount: report.refundTotal,
      settledAmount: report.settledTotal, pendingAmount: report.pendingTotal, pendingCount: report.pendingCount,
      recordedReasonCodes: [...reasons].map(([code, count]) => ({ code, count })) },
    orderStatuses: sales.byStatus.filter((row) => row.status === "CANCELLED" || row.status === "RETURNED"),
    limitation: "Recorded reason codes cover only the five most common raw POS notes; unknown codes are unspecified. POS return request amounts are not completed cash refunds. Order status counts use event dates, not original sale dates." };
}

export async function getSalesInsights(tenantId: string, from?: string | null, to?: string | null, locationId?: string | null, preset?: SalesPeriodPreset | null) {
  // getSalesSummary owns date validation, store-local defaults and the receipt/refund definitions.
  if (preset && (from || to)) throw new Error("ห้ามส่งช่วงวันพร้อม period");
  const timeZone = await resolveStoreTimezone(tenantId);
  const dates = preset ? salesPresetDates(preset, timeZone) : null;
  const sales = await getSalesSummary(tenantId, dates?.from ?? from, dates?.to ?? to, locationId);
  const previous = previousEqualPeriod(sales.from, sales.to);
  const [prior, hours, branches, customers, priorCustomers, categories, pairs, topProducts] = await Promise.all([
    getSalesSummary(tenantId, previous.from, previous.to, locationId),
    query(
      `WITH paid_hours AS (
         SELECT EXTRACT(HOUR FROM COALESCE(o.paid_at,o.created_at) AT TIME ZONE $6)::int AS hour,
                COUNT(*)::int AS orders, COALESCE(SUM(o.total_amount),0) AS revenue
           FROM bms_orders o
          WHERE o.tenant_id=$1 AND o.status=ANY($2::text[])
            AND ($5::uuid IS NULL OR o.location_id=$5::uuid)
            AND COALESCE(o.paid_at,o.created_at) >= ($3::date::timestamp AT TIME ZONE $6)
            AND COALESCE(o.paid_at,o.created_at) < (($4::date + 1)::timestamp AT TIME ZONE $6)
          GROUP BY 1
       )
       SELECT h.hour::int AS hour, COALESCE(p.orders,0)::int AS orders, COALESCE(p.revenue,0) AS revenue
         FROM generate_series(0,23) AS h(hour) LEFT JOIN paid_hours p ON p.hour=h.hour
        ORDER BY h.hour`,
      [tenantId, PAID_STATUSES, sales.from, sales.to, locationId || null, timeZone]
    ),
    query(
      `SELECT o.location_id, COALESCE(l.name,'Unknown or unassigned branch') AS location_name,
              COUNT(*)::int AS orders, COALESCE(SUM(o.total_amount),0) AS gross_revenue
         FROM bms_orders o
         LEFT JOIN bms_locations l ON l.tenant_id=o.tenant_id AND l.id=o.location_id
        WHERE o.tenant_id=$1 AND o.status=ANY($2::text[])
          AND ($5::uuid IS NULL OR o.location_id=$5::uuid)
          AND COALESCE(o.paid_at,o.created_at) >= ($3::date::timestamp AT TIME ZONE $6)
          AND COALESCE(o.paid_at,o.created_at) < (($4::date + 1)::timestamp AT TIME ZONE $6)
        GROUP BY o.location_id,l.name ORDER BY gross_revenue DESC LIMIT 31`,
      [tenantId, PAID_STATUSES, sales.from, sales.to, locationId || null, timeZone]
    ),
    readCustomerCounts(tenantId, sales.from, sales.to, locationId, timeZone),
    readCustomerCounts(tenantId, previous.from, previous.to, locationId, timeZone),
    query(
      `SELECT COALESCE(NULLIF(BTRIM(p.category),''),'Uncategorized') AS category,
              COUNT(DISTINCT o.id)::int AS orders,
              COALESCE(SUM(oi.line_amount),0) AS gross_line_amount
         FROM bms_order_items oi
         JOIN bms_orders o ON o.tenant_id=oi.tenant_id AND o.id=oi.order_id
         JOIN bms_products p ON p.tenant_id=oi.tenant_id AND p.sku=oi.product_sku
        WHERE oi.tenant_id=$1 AND o.status=ANY($2::text[])
          AND ($5::uuid IS NULL OR o.location_id=$5::uuid)
          AND COALESCE(o.paid_at,o.created_at) >= ($3::date::timestamp AT TIME ZONE $6)
          AND COALESCE(o.paid_at,o.created_at) < (($4::date + 1)::timestamp AT TIME ZONE $6)
        GROUP BY COALESCE(NULLIF(BTRIM(p.category),''),'Uncategorized')
        ORDER BY gross_line_amount DESC LIMIT 16`,
      [tenantId, PAID_STATUSES, sales.from, sales.to, locationId || null, timeZone]
    ),
    query(
      `WITH paid_lines AS (
         SELECT DISTINCT oi.order_id, oi.product_sku
           FROM bms_order_items oi
           JOIN bms_orders o ON o.tenant_id=oi.tenant_id AND o.id=oi.order_id
          WHERE oi.tenant_id=$1 AND o.status=ANY($2::text[])
            AND oi.line_amount > 0
            AND ($5::uuid IS NULL OR o.location_id=$5::uuid)
            AND COALESCE(o.paid_at,o.created_at) >= ($3::date::timestamp AT TIME ZONE $6)
            AND COALESCE(o.paid_at,o.created_at) < (($4::date + 1)::timestamp AT TIME ZONE $6)
       )
       SELECT a.product_sku AS sku_a, b.product_sku AS sku_b,
              COUNT(*)::int AS basket_count
         FROM paid_lines a JOIN paid_lines b ON b.order_id=a.order_id AND b.product_sku>a.product_sku
        GROUP BY a.product_sku,b.product_sku
        ORDER BY basket_count DESC, sku_a, sku_b LIMIT 11`,
      [tenantId, PAID_STATUSES, sales.from, sales.to, locationId || null, timeZone]
    ),
    getTopSellingProducts(tenantId, sales.from, sales.to, 10, locationId),
  ]);
  const lowStock = await listLowStockForSkus(tenantId, topProducts.map((product: any) => String(product.sku)), locationId);
  const lowBySku = new Map<string, any[]>();
  for (const row of lowStock) {
    const sku = String(row.sku);
    const group = lowBySku.get(sku) ?? [];
    group.push(row);
    lowBySku.set(sku, group);
  }
  const trend = previous.days <= 62
    ? { granularity: "day" as const, rows: sales.byDay.map((row) => ({ period: row.day, grossRevenue: row.revenue, orders: row.orders })) }
    : { granularity: "month" as const, rows: Object.values(sales.byDay.reduce<Record<string, { period: string; grossRevenue: number; orders: number }>>((acc, row) => {
      const month = row.day.slice(0, 7);
      const bucket = acc[month] ??= { period: month, grossRevenue: 0, orders: 0 };
      bucket.grossRevenue += row.revenue;
      bucket.orders += row.orders;
      return acc;
    }, {})) };
  const weekday = Array.from({ length: 7 }, (_, dayOfWeek) => ({ dayOfWeek, daysObserved: 0, orders: 0, grossRevenue: 0 }));
  for (const day of sales.byDay) {
    const bucket = weekday[new Date(`${day.day}T00:00:00Z`).getUTCDay()];
    bucket.daysObserved += 1;
    bucket.orders += day.orders;
    bucket.grossRevenue += day.revenue;
  }
  return {
    source: "reports.getSalesSummary + paid-order aggregates + products.listLowStockForSkus",
    reportPath: "/admin/reports",
    fetchedAt: new Date().toISOString(),
    timeZone,
    locationId: locationId || null,
    period: { from: sales.from, to: sales.to, days: previous.days },
    definitions: {
      grossRevenue: "sum of paid-or-later merchandise order totals, including returned receipts",
      refunds: "completed refund events in the selected period; event date may differ from sale date",
      netRevenue: "grossRevenue minus refunds; excludes shipping and rounding",
      avgOrderValue: "grossRevenue divided by paid-or-later receipt count",
      returningCustomer: "identified customer with an earlier paid-or-later order before first order in period; shop-wide history",
      hourlySales: "receipt totals by store-local paid hour; refunds are not allocated to hours",
    },
    sales: {
      grossRevenue: sales.revenue,
      refundTotal: sales.refundTotal,
      netRevenue: sales.netRevenue,
      orderCount: sales.orderCount,
      avgOrderValue: sales.avgOrderValue,
      byChannel: sales.byChannel,
      trend,
    },
    comparison: {
      from: previous.from, to: previous.to,
      basis: "immediately preceding equal number of store-local calendar days",
      grossRevenue: prior.revenue, refundTotal: prior.refundTotal,
      netRevenue: prior.netRevenue, orderCount: prior.orderCount, avgOrderValue: prior.avgOrderValue,
      netRevenueChangePct: changePct(sales.netRevenue, prior.netRevenue),
      orderCountChangePct: changePct(sales.orderCount, prior.orderCount),
      avgOrderValueChangePct: changePct(sales.avgOrderValue, prior.avgOrderValue),
      zeroBaseMeans: "0 to 0 is reported as 0%; 0 to nonzero is unknown (null)",
    },
    byHour: hours.rows.map((row: any) => ({ hour: Number(row.hour), orders: Number(row.orders), grossRevenue: Number(row.revenue) })),
    byWeekday: weekday,
    byBranch: branches.rows.slice(0, 30).map((row: any) => ({ locationId: row.location_id ?? null, name: String(row.location_name), orders: Number(row.orders), grossRevenue: Number(row.gross_revenue) })),
    branchesTruncated: branches.rows.length > 30,
    customers: {
      ...customers,
      previous: { from: previous.from, to: previous.to, ...priorCustomers },
      returningCustomerChangePct: changePct(customers.returningCustomers, priorCustomers.returningCustomers),
      note: "anonymous sales cannot be classified; branch-filtered period but prior history across the shop",
    },
    categories: categories.rows.slice(0, 15).map((row: any) => ({ category: String(row.category), orders: Number(row.orders), grossLineAmount: Number(row.gross_line_amount) })),
    categoriesTruncated: categories.rows.length > 15,
    productPairs: pairs.rows.slice(0, 10).map((row: any) => ({ skuA: String(row.sku_a), skuB: String(row.sku_b), basketCount: Number(row.basket_count), limitedEvidence: Number(row.basket_count) < 5 })),
    pairsTruncated: pairs.rows.length > 10,
    topProducts: topProducts.map((product: any) => ({ sku: product.sku, name: product.name, qty: product.qty, revenue: product.revenue })),
    topProductLowStock: topProducts.flatMap((product: any) => (lowBySku.get(String(product.sku)) ?? []).slice(0, 3).map((stock: any) => ({
      sku: product.sku, name: product.name, location: stock.location_name, size: stock.size,
      available: Number(stock.available), reorderPoint: Number(stock.reorder_point),
    }))).slice(0, 20),
    topProductLowStockTruncated: lowStock.length > 20,
    limitations: ["A zero-receipt hour or weekday does not prove the shop was open or that demand was absent.", "Branch, channel, hour and category splits are gross receipt amounts; refunds are not allocated to these splits.", "Low-stock rows show current state, not historical stockout duration or lost sales.", "Product ranking excludes returned receipts under the existing report definition and is bounded to 10; its revenue does not reconcile to gross receipts.", "Categories use current catalog labels and catalog line amounts; open items and other order components may make category totals differ from gross receipts.", "Pairs count baskets with two positive-amount product lines, including returned receipts but excluding zero-amount gifts; a pairing is not evidence of causation or incremental sales."],
  };
}
