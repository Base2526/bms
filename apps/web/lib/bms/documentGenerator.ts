// =============================================================
// BMS Document Generator — MVP core (Excel / CSV / PDF)
// -------------------------------------------------------------
// One shared ReportDoc shape per report type (buildReportDoc()), consumed
// by all three format builders so XLSX/CSV/PDF of the same report can
// never disagree on columns/rows — build the mapping once, not three times.
//
// Use the same bundled OFL Sarabun font as taxInvoicePdf so shop-entered
// Thai values and mixed-language summaries render in the general PDF exports.
// Statutory tax reports remain XLSX/CSV-only until their preamble, grouped
// headers and totals have a complete PDF layout.
// =============================================================

import * as XLSX from "xlsx";
import PDFDocument from "pdfkit";
import path from "node:path";

export type ReportColumn = { key: string; label: string; numberFormat?: string };
type ReportCell = string | number | boolean | null | undefined;
export type ReportSheet = {
  name: string;
  columns: ReportColumn[];
  rows: Record<string, any>[];
  /** Rows printed above the column header, for statutory identity/period fields. */
  preamble?: ReportCell[][];
  /** Rows printed below the data, for statutory totals. */
  footer?: ReportCell[][];
  /** Optional multi-row column heading (for grouped statutory headings). */
  headerRows?: ReportCell[][];
  /** Zero-based merge ranges relative to headerRows. */
  headerMerges?: Array<{ startRow: number; startColumn: number; endRow: number; endColumn: number }>;
  /** A zero-activity statutory report still needs its identity, header and zero total. */
  includeWhenEmpty?: boolean;
  /** Only statutory sheets carry print identity; reconciliation sheets are not tax forms. */
  taxPrintIdentity?: { title: string; period: string; name: string; taxId: string; address: string; branchCode: string; isHeadOffice: boolean };
};
export type ReportDoc = {
  title: string;
  subtitle: string;
  meta: Array<{ label: string; value: string }>;
  sheets: ReportSheet[];
};

// ---- ReportDoc builders (one per report type) ----

export function buildSalesReportDoc(data: {
  summary: Awaited<ReturnType<typeof import("./reports").getSalesSummary>>;
  topProducts: Awaited<ReturnType<typeof import("./reports").getTopSellingProducts>>;
}): ReportDoc {
  const { summary, topProducts } = data;
  return {
    title: "Sales Report",
    subtitle: `${summary.from} – ${summary.to}`,
    meta: [
      { label: "Revenue", value: summary.revenue.toLocaleString() },
      { label: "Refunds recorded in period", value: summary.refundTotal.toLocaleString() },
      { label: "Net revenue", value: summary.netRevenue.toLocaleString() },
      { label: "Orders", value: String(summary.orderCount) },
      { label: "Avg order value", value: summary.avgOrderValue.toFixed(2) },
    ],
    sheets: [
      {
        name: "By day",
        columns: [
          { key: "day", label: "Date" },
          { key: "revenue", label: "Revenue" },
          { key: "orders", label: "Orders" },
        ],
        rows: summary.byDay,
      },
      {
        name: "Top products",
        columns: [
          { key: "sku", label: "SKU" },
          { key: "name", label: "Product" },
          { key: "qty", label: "Qty sold" },
          { key: "revenue", label: "Revenue" },
        ],
        rows: topProducts,
      },
      {
        name: "By channel",
        columns: [
          { key: "channel", label: "Channel" },
          { key: "revenue", label: "Revenue" },
          { key: "orders", label: "Orders" },
        ],
        rows: summary.byChannel,
      },
      {
        name: "By status",
        columns: [
          { key: "status", label: "Status" },
          { key: "count", label: "Order count" },
        ],
        rows: summary.byStatus,
      },
    ],
  };
}

export function buildInventoryReportDoc(data: {
  summary: Awaited<ReturnType<typeof import("./reports").getInventorySummary>>;
  lowStock: Awaited<ReturnType<typeof import("./products").listLowStock>>;
}): ReportDoc {
  const { summary, lowStock } = data;
  return {
    title: "Inventory Report",
    subtitle: "Current stock snapshot",
    meta: [
      { label: "Active SKUs", value: String(summary.skuCount) },
      { label: "Total units", value: String(summary.totalUnits) },
      { label: "Available units", value: String(summary.availableUnits) },
      { label: "Retail value", value: summary.stockRetailValue.toLocaleString() },
      {
        label: "Cost value",
        value: summary.stockCostValue === null
          ? `Unavailable — ${summary.missingCostVariantCount} stocked variant(s) missing cost`
          : summary.stockCostValue.toLocaleString(),
      },
      { label: "Known cost value", value: summary.knownStockCostValue.toLocaleString() },
      { label: "Low stock", value: String(summary.lowStockCount) },
      { label: "Out of stock", value: String(summary.outOfStockCount) },
    ],
    sheets: [
      {
        name: "Low / out of stock",
        columns: [
          { key: "sku", label: "SKU" },
          { key: "name", label: "Product" },
          { key: "size", label: "Size" },
          { key: "current_stock", label: "Current stock" },
          { key: "reserved_stock", label: "Reserved" },
          { key: "available", label: "Available" },
          { key: "reorder_point", label: "Reorder point" },
        ],
        rows: lowStock,
      },
    ],
  };
}

export function buildProfitReportDoc(data: {
  summary: Awaited<ReturnType<typeof import("./reports").getProfitSummary>>;
}): ReportDoc {
  const { summary } = data;
  return {
    title: "Gross Profit Report",
    subtitle: `${summary.from} – ${summary.to} — ${summary.disclaimer}`,
    meta: [
      { label: "Revenue", value: summary.revenue.toLocaleString() },
      {
        label: "Cost (sale-time snapshot)",
        value: summary.cost === null
          ? `Unavailable — ${summary.missingCostSkuCount} SKU(s) missing cost`
          : summary.cost.toLocaleString(),
      },
      { label: "Known cost only", value: summary.knownCost.toLocaleString() },
      { label: "Gross profit", value: summary.profit === null ? "Unavailable" : summary.profit.toLocaleString() },
      { label: "Margin", value: summary.marginPct === null ? "Unavailable" : `${summary.marginPct.toFixed(1)}%` },
      { label: "Cost completeness", value: summary.complete ? "Complete" : "Incomplete" },
      { label: "Sale-time evidence", value: summary.authoritative ? "Authoritative snapshots" : `Mixed / reconstructed (${summary.legacyCostLineCount} legacy lines)` },
    ],
    sheets: [
      {
        name: "By day",
        columns: [
          { key: "day", label: "Date" },
          { key: "revenue", label: "Revenue" },
          { key: "cost", label: "Cost" },
          { key: "profit", label: "Profit" },
          { key: "missingCostLineCount", label: "Lines missing cost" },
        ],
        rows: summary.byDay,
      },
    ],
  };
}

export function buildBoardGameAnalyticsReportDoc(
  report: Awaited<ReturnType<typeof import("./boardGameAnalytics").getBoardGameAnalytics>>,
): ReportDoc {
  const totals = report.totals;
  return {
    title: "Board-game Profit & Table Utilization",
    subtitle: `${report.range.from} – ${report.range.to} (${report.timezone})`,
    meta: [
      { label: "Complete", value: report.complete ? "Yes" : "No" },
      { label: "Table utilization", value: totals.utilizationPct == null ? "Unavailable" : `${totals.utilizationPct.toFixed(2)}%` },
      { label: "Revenue per available table-hour", value: totals.revPATH ?? "Unavailable" },
      { label: "Net play revenue", value: totals.netPlay },
      { label: "Product revenue", value: totals.tabRevenue },
      { label: "Product gross profit", value: totals.tabGrossProfit ?? "Unavailable" },
      { label: "Basis", value: "Current floor capacity; effective hours; open intervals stop at observation. Money allocated over full visit paths before area filtering. Queue/pass/library are branch-wide. Global passes only in all-branch reports. Not net profit." },
      { label: "Data issues", value: report.issues.map((issue) => `${issue.code} (${issue.count})`).join(", ") || "None" },
    ],
    sheets: [
      {
        name: "Summary",
        columns: [{ key: "metric", label: "Metric" }, { key: "value", label: "Value" }],
        rows: [
          ["availableTableHours", totals.availableTableHours], ["occupiedTableHours", totals.occupiedTableHours],
          ["utilizationPct", totals.utilizationPct], ["seatUtilizationPct", totals.seatUtilizationPct],
          ["sessions", totals.sessions], ["paidSessions", totals.paidSessions], ["cancelledSessions", totals.cancelledSessions],
          ["guests", totals.guests], ["avgPlayMinutes", totals.avgPlayMinutes], ["turnoverPerTablePerDay", totals.turnoverPerTablePerDay],
          ["grossPlay", totals.grossPlay], ["offerDiscount", totals.offerDiscount], ["passCoverage", totals.passCoverage],
          ["netPlay", totals.netPlay], ["tabRevenue", totals.tabRevenue], ["tabCost", totals.tabCost],
          ["tabRevenueExVat", totals.tabRevenueExVat],
          ["playReturns", totals.playReturns], ["libraryPurchaseCost", report.library.purchaseCostTotal],
          ["tabGrossProfit", totals.tabGrossProfit], ["passSalesRevenue", totals.passSalesRevenue],
          ["passMinutesUsed", totals.passMinutesUsed], ["revPATH", totals.revPATH],
          ["waitlistEntries", totals.waitlist.entries], ["avgWaitMinutes", totals.waitlist.avgWaitMinutes],
          ["noShowRatePct", totals.waitlist.noShowRatePct], ["depositsForfeited", totals.depositsForfeited],
        ].map(([metric, value]) => ({ metric, value })),
      },
      {
        name: "By table",
        columns: [
          { key: "locationName", label: "Branch" }, { key: "areaName", label: "Area" },
          { key: "code", label: "Table code" }, { key: "name", label: "Table" }, { key: "seats", label: "Seats" },
          { key: "availableTableHours", label: "Available hours", numberFormat: "0.00" },
          { key: "occupiedTableHours", label: "Occupied hours", numberFormat: "0.00" },
          { key: "utilizationPct", label: "Utilization %", numberFormat: "0.00" },
          { key: "revenue", label: "Revenue", numberFormat: "#,##0.00" }, { key: "revPATH", label: "RevPATH", numberFormat: "#,##0.00" },
          { key: "netPlay", label: "Net play", numberFormat: "#,##0.00" }, { key: "tabRevenue", label: "Product revenue", numberFormat: "#,##0.00" },
          { key: "tabCost", label: "Product cost", numberFormat: "#,##0.00" }, { key: "tabGrossProfit", label: "Product gross profit", numberFormat: "#,##0.00" },
        ],
        rows: report.byTable,
      },
      {
        name: "By area",
        columns: [
          { key: "name", label: "Area" }, { key: "availableTableHours", label: "Available hours" },
          { key: "occupiedTableHours", label: "Occupied hours" }, { key: "utilizationPct", label: "Utilization %" },
          { key: "revenue", label: "Revenue" }, { key: "revPATH", label: "RevPATH" },
        ], rows: report.byArea,
      },
      {
        name: "Weekday-hour heatmap",
        columns: [
          { key: "weekday", label: "Weekday (0=Sun)" }, { key: "hour", label: "Hour" },
          { key: "availableTableHours", label: "Available hours" }, { key: "occupiedTableHours", label: "Occupied hours" },
          { key: "utilizationPct", label: "Utilization %" }, { key: "revenue", label: "Revenue" },
        ], rows: report.heatmap,
      },
      {
        name: "Offers",
        columns: [{ key: "name", label: "Offer" }, { key: "uses", label: "Uses" }, { key: "discount", label: "Discount" }],
        rows: report.topOffers,
      },
      {
        name: "Games played",
        columns: [{ key: "name", label: "Title" }, { key: "plays", label: "Plays" }, { key: "minutes", label: "Minutes" }],
        rows: report.library.titlesPlayed,
      },
    ],
  };
}

type ManagementReport = Awaited<ReturnType<typeof import("./reports").getManagementReport>>;

function summarySheet(rows: Array<{ metric: string; value: string | number }>): ReportSheet {
  return {
    name: "Summary",
    columns: [
      { key: "metric", label: "Metric" },
      { key: "value", label: "Value" },
    ],
    rows,
  };
}

export function buildProductsReportDoc(data: ManagementReport): ReportDoc {
  return {
    title: "Product Performance Report",
    subtitle: `${data.from} – ${data.to}`,
    meta: [
      { label: "Active SKUs", value: String(data.products.activeSkuCount) },
      { label: "SKUs sold", value: String(data.products.soldSkuCount) },
      { label: "SKUs with no sales", value: String(data.products.unsoldSkuCount) },
      { label: "Sold SKUs missing cost", value: String(data.products.missingCostSkuCount) },
      { label: "Product revenue basis", value: "Sale-time item price before order-level discounts; use the Profit report for order-net gross profit" },
    ],
    sheets: [
      {
        name: "Top products",
        columns: [
          { key: "sku", label: "SKU" },
          { key: "name", label: "Product" },
          { key: "category", label: "Category" },
          { key: "qty", label: "Qty sold" },
          { key: "revenue", label: "Revenue" },
          { key: "profit", label: "Contribution before order discounts" },
          { key: "marginPct", label: "Pre-discount contribution %" },
          { key: "missingCost", label: "Missing cost" },
        ],
        rows: data.products.top,
      },
      {
        name: "Slow products",
        columns: [
          { key: "sku", label: "SKU" },
          { key: "name", label: "Product" },
          { key: "category", label: "Category" },
          { key: "qty", label: "Qty sold" },
          { key: "revenue", label: "Revenue" },
        ],
        rows: data.products.slow,
      },
    ],
  };
}

export function buildPaymentsReportDoc(data: ManagementReport): ReportDoc {
  return {
    title: "Payments and Reconciliation Report",
    subtitle: `${data.from} – ${data.to}`,
    meta: [
      { label: "Payments received", value: data.payments.receivedAmount.toLocaleString() },
      { label: "Refunds completed", value: data.payments.refundedAmount.toLocaleString() },
      { label: "Pending amount", value: data.payments.pendingAmount.toLocaleString() },
      { label: "Pending records", value: String(data.payments.pendingCount) },
    ],
    sheets: [
      {
        name: "By method",
        columns: [
          { key: "key", label: "Payment method" },
          { key: "count", label: "Count" },
          { key: "amount", label: "Amount" },
        ],
        rows: data.payments.byMethod,
      },
      {
        name: "By status",
        columns: [
          { key: "key", label: "Status" },
          { key: "count", label: "Count" },
          { key: "amount", label: "Amount" },
        ],
        rows: data.payments.byStatus,
      },
      { ...summarySheet([
        { metric: "Paid-order amount", value: data.reconciliation.paidOrderAmount },
        { metric: "Payments received", value: data.reconciliation.paymentReceivedAmount },
        { metric: "Completed refunds", value: data.reconciliation.completedRefundAmount },
        { metric: "Net payments", value: data.reconciliation.netPaymentAmount },
        { metric: "Net order amount", value: data.reconciliation.netOrderAmount },
        { metric: "Net payment vs net sales", value: data.reconciliation.paymentDifference },
        { metric: "Issued tax-document amount", value: data.reconciliation.taxDocumentAmount },
        { metric: "Expected cash", value: data.reconciliation.expectedCash },
        { metric: "Counted cash", value: data.reconciliation.countedCash },
        { metric: "Cash difference", value: data.reconciliation.cashDifference },
        { metric: "Reconciliation signals", value: data.reconciliation.mismatchCount },
      ]), name: "Reconciliation" },
    ],
  };
}

export function buildPurchasesReportDoc(data: ManagementReport): ReportDoc {
  return {
    title: "Purchasing and Supplier Report",
    subtitle: `${data.from} – ${data.to} — shop-wide because purchase orders are not branch-owned`,
    meta: [
      { label: "Purchase orders", value: String(data.purchases.poCount) },
      { label: "Ordered amount", value: data.purchases.orderedAmount.toLocaleString() },
      { label: "Open purchase orders", value: String(data.purchases.openCount) },
      { label: "Open amount", value: data.purchases.openAmount.toLocaleString() },
    ],
    sheets: [
      {
        name: "By status",
        columns: [
          { key: "key", label: "Status" },
          { key: "count", label: "PO count" },
          { key: "amount", label: "Ordered amount" },
        ],
        rows: data.purchases.byStatus,
      },
      {
        name: "By supplier",
        columns: [
          { key: "key", label: "Supplier" },
          { key: "count", label: "PO count" },
          { key: "amount", label: "Ordered amount" },
        ],
        rows: data.purchases.bySupplier,
      },
      {
        name: "Supplier performance",
        columns: [
          { key: "supplier", label: "Supplier" },
          { key: "poCount", label: "PO count" },
          { key: "orderedQty", label: "Ordered qty" },
          { key: "receivedQty", label: "Received qty" },
          { key: "fillRate", label: "Fill rate %" },
          { key: "avgLeadDays", label: "Approx. lead days" },
          { key: "openPoCount", label: "Open POs" },
        ],
        rows: data.supplierPerformance,
      },
    ],
  };
}

export function buildCustomersReportDoc(data: ManagementReport): ReportDoc {
  const c = data.customers;
  return {
    title: "Customer Report",
    subtitle: `${data.from} – ${data.to} — customer totals are shop-wide; purchase behavior follows branch scope`,
    meta: [
      { label: "Customers", value: String(c.totalCustomers) },
      { label: "New customers", value: String(c.newCustomers) },
      { label: "Purchasing customers", value: String(c.purchasingCustomers) },
      { label: "Repeat customers", value: String(c.repeatCustomers) },
      { label: "Repeat rate", value: `${c.repeatRate.toFixed(1)}%` },
    ],
    sheets: [summarySheet([
      { metric: "Total customers", value: c.totalCustomers },
      { metric: "New customers", value: c.newCustomers },
      { metric: "Purchasing customers", value: c.purchasingCustomers },
      { metric: "Repeat customers", value: c.repeatCustomers },
      { metric: "Repeat rate %", value: c.repeatRate },
      { metric: "Anonymous orders", value: c.anonymousOrders },
      { metric: "Identified-customer revenue", value: c.identifiedRevenue },
      { metric: "Average revenue per purchasing customer", value: c.avgRevenuePerCustomer },
    ]), {
      name: "Customer segments",
      columns: [
        { key: "key", label: "Segment" },
        { key: "count", label: "Customers" },
        { key: "amount", label: "Lifetime paid-order value" },
      ],
      rows: data.customerSegments,
    }],
  };
}

export function buildOperationsReportDoc(data: ManagementReport): ReportDoc {
  const x = data.controls;
  const f = data.fulfillment;
  const l = data.liabilities;
  return {
    title: "Operations and Control Report",
    subtitle: `${data.from} – ${data.to} — accounting balances are shop-wide; operational events follow branch scope`,
    meta: [
      { label: "Discounts", value: x.discountAmount.toLocaleString() },
      { label: "Void amount", value: x.voidAmount.toLocaleString() },
      { label: "Absolute cash variance", value: x.absoluteCashVariance.toLocaleString() },
      { label: "Balance mismatches", value: String(l.balanceMismatchCount) },
    ],
    sheets: [
      summarySheet([
        { metric: "Discount amount", value: x.discountAmount },
        { metric: "Void count", value: x.voidCount },
        { metric: "Void amount", value: x.voidAmount },
        { metric: "No-sale drawer opens", value: x.noSaleCount },
        { metric: "Cash in", value: x.cashIn },
        { metric: "Cash out", value: x.cashOut },
        { metric: "Absolute cash variance", value: x.absoluteCashVariance },
        { metric: "Closed shifts", value: x.closedShiftCount },
        { metric: "Wastage qty", value: x.wastageQty },
        { metric: "Shipments", value: f.shipmentCount },
        { metric: "Delivered", value: f.deliveredCount },
        { metric: "Shipment exceptions", value: f.exceptionCount },
        { metric: "Loyalty liability", value: l.loyaltyValue },
        { metric: "Store-credit liability", value: l.storeCreditAmount },
        { metric: "Accounts receivable", value: l.arOutstandingAmount },
        { metric: "Overdue receivable", value: l.arOverdueAmount },
        { metric: "Ledger balance mismatches", value: l.balanceMismatchCount },
      ]),
      {
        name: "Branches",
        columns: [
          { key: "code", label: "Branch code" },
          { key: "name", label: "Branch" },
          { key: "orders", label: "Orders" },
          { key: "revenue", label: "Revenue after refunds" },
        ],
        rows: data.branches,
      },
      {
        name: "Fulfillment status",
        columns: [
          { key: "key", label: "Status" },
          { key: "count", label: "Count" },
        ],
        rows: f.byStatus,
      },
      {
        name: "Stock movements",
        columns: [
          { key: "key", label: "Movement" },
          { key: "count", label: "Qty" },
        ],
        rows: x.stockMovements,
      },
      { ...summarySheet([
        { metric: "Previous period", value: `${data.comparison.previousFrom} – ${data.comparison.previousTo}` },
        { metric: "Net-revenue change %", value: data.comparison.revenueChangePct ?? "Unavailable (zero baseline)" },
        { metric: "Paid-order change %", value: data.comparison.orderChangePct ?? "Unavailable (zero baseline)" },
        { metric: "Gross-profit change %", value: data.comparison.profitChangePct ?? "Unavailable / incomplete cost" },
      ]), name: "Period comparison" },
      { ...summarySheet([
        { metric: "Stocked variants", value: data.inventoryAging.stockedVariantCount },
        { metric: "Dormant units (>90 days)", value: data.inventoryAging.deadStockUnits },
        { metric: "Dormant known cost", value: data.inventoryAging.deadStockValue },
        { metric: "Estimated days of cover", value: data.inventoryAging.estimatedDaysCover ?? "Unavailable" },
        { metric: "31–60 day variants", value: data.inventoryAging.age31To60Count },
        { metric: "61–90 day variants", value: data.inventoryAging.age61To90Count },
        { metric: "91–180 day variants", value: data.inventoryAging.age91To180Count },
        { metric: "180+ day variants", value: data.inventoryAging.age180PlusCount },
        { metric: "Method", value: data.inventoryAging.method },
      ]), name: "Inventory aging" },
      { ...summarySheet([
        { metric: "Discounted orders", value: data.discountPerformance.discountedOrderCount },
        { metric: "Discount amount", value: data.discountPerformance.discountAmount },
        { metric: "Discount rate %", value: data.discountPerformance.discountRate },
        { metric: "Sale-time promotion lines", value: data.discountPerformance.promotionLineCount },
      ]), name: "Discount signals" },
    ],
  };
}

export function buildSpecializedReportDoc(data: ManagementReport): ReportDoc {
  const specialist = data.archetype;
  const catalog = specialist.catalog;
  const modules = new Set(specialist.profile.moduleKeys);
  const catalogRows: Array<{ metric: string; value: string | number }> = [
    { metric: "Archetype", value: specialist.profile.archetype ?? "not configured" },
    { metric: "Report group", value: specialist.profile.group },
    { metric: "Enabled report modules", value: specialist.profile.moduleKeys.join(", ") },
  ];
  if (modules.has("VARIANTS") || modules.has("RESTAURANT")) catalogRows.push(
    { metric: "Active variants", value: catalog.activeVariantCount },
    { metric: "Products with multiple variants", value: catalog.multiVariantProductCount }
  );
  if (modules.has("PACKS")) catalogRows.push(
    { metric: "Active selling units", value: catalog.activePackCount },
    { metric: "Alternate packs", value: catalog.alternatePackCount }
  );
  if (modules.has("LOTS_EXPIRY")) catalogRows.push(
    { metric: "Stocked lots", value: catalog.stockedLotCount },
    { metric: "Lots expiring in 30 days", value: catalog.expiringLotCount },
    { metric: "Expired stocked lots", value: catalog.expiredLotCount },
    { metric: "Lots missing expiry", value: catalog.lotsMissingExpiry }
  );
  if (modules.has("SERIALS")) catalogRows.push(
    { metric: "Serial-tracked SKUs", value: catalog.serialTrackedSkuCount },
    { metric: "Serials in stock", value: catalog.serialInStockCount },
    { metric: "Serials returned", value: catalog.serialReturnedCount }
  );
  if (modules.has("WASTAGE")) catalogRows.push(
    { metric: "Wastage units", value: data.controls.wastageQty }
  );
  if (modules.has("ACCOUNTS_RECEIVABLE")) catalogRows.push(
    { metric: "Accounts receivable", value: data.liabilities.arOutstandingAmount },
    { metric: "Overdue receivable", value: data.liabilities.arOverdueAmount }
  );
  const sheets: ReportSheet[] = [summarySheet(catalogRows)];

  if (specialist.restaurant) {
    const x = specialist.restaurant;
    sheets.push({ ...summarySheet([
      { metric: "Checks opened", value: x.checkCount },
      { metric: "Paid checks", value: x.paidCheckCount },
      { metric: "Cancelled checks", value: x.cancelledCheckCount },
      { metric: "Guests", value: x.guestCount },
      { metric: "Average table minutes", value: x.avgTableMinutes },
      { metric: "Kitchen tickets", value: x.kitchenTicketCount },
      { metric: "Tickets served", value: x.servedTicketCount },
      { metric: "Average kitchen minutes", value: x.avgKitchenMinutes },
      { metric: "QR submissions", value: x.qrSubmissionCount },
      { metric: "QR submissions accepted", value: x.qrAcceptedCount },
    ]), name: "Restaurant operations" });
  }
  if (specialist.pharmacy) {
    const x = specialist.pharmacy;
    sheets.push({ ...summarySheet([
      { metric: "Product policies", value: x.policyCount },
      { metric: "Approved policies", value: x.approvedPolicyCount },
      { metric: "Draft policies", value: x.draftPolicyCount },
      { metric: "Policies pending review", value: x.pendingReviewPolicyCount },
      { metric: "Retired policies", value: x.retiredPolicyCount },
      { metric: "Active SKUs missing policy", value: x.missingPolicySkuCount },
      { metric: "Expired stocked lots", value: catalog.expiredLotCount },
      { metric: "Lots expiring in 30 days", value: catalog.expiringLotCount },
      { metric: "Stocked lots missing expiry", value: catalog.lotsMissingExpiry },
    ]), name: "Pharmacy compliance" });
  }
  if (specialist.boardGame) {
    const x = specialist.boardGame;
    sheets.push({ ...summarySheet([
      { metric: "Play sessions", value: x.sessionCount },
      { metric: "Paid sessions", value: x.paidSessionCount },
      { metric: "Cancelled sessions", value: x.cancelledSessionCount },
      { metric: "Players / guests", value: x.guestCount },
      { metric: "Average play minutes", value: x.avgPlayMinutes },
      { metric: "Paid billing groups", value: x.paidBillingGroupCount },
      { metric: "Open billing groups", value: x.openBillingGroupCount },
      { metric: "Settled session amount", value: x.settledAmount },
      { metric: "Game titles", value: x.titleCount },
      { metric: "Game copies", value: x.copyCount },
      { metric: "Available copies", value: x.availableCopyCount },
      { metric: "Copies needing attention", value: x.attentionCopyCount },
      { metric: "Active member passes", value: x.activePassCount },
      { metric: "Unused pass minutes", value: x.remainingPassMinutes },
    ]), name: "Board-game operations" });
  }

  return {
    title: "Store Archetype Specialist Report",
    subtitle: `${data.from} – ${data.to} — ${specialist.profile.archetype ?? "archetype not configured"}`,
    meta: [
      { label: "Report group", value: specialist.profile.group },
      { label: "Included modules", value: specialist.profile.moduleKeys.join(", ") },
      { label: "Privacy boundary", value: "Aggregated operational facts only; no pharmacy patient or clinical-case data" },
    ],
    sheets,
  };
}

// ---- format builders ----

// ---- รายงานภาษีขาย (ประกอบ ภ.พ.30) ----
//
// หัวคอลัมน์เป็นภาษาไทยโดยตั้งใจ — เป็นเอกสารที่ส่งให้นักบัญชีไทย และออกได้เฉพาะ XLSX/CSV
// (reportEngine ปฏิเสธ PDF ของรายงานนี้จนกว่าจะจัด preamble, grouped headers และ totals ครบ)

const SALES_TAX_KIND_LABEL: Record<string, string> = {
  FULL: "ใบกำกับภาษีเต็มรูป",
  ABBREVIATED_DAY: "ใบกำกับภาษีอย่างย่อ (รวมรายวัน)",
  CREDIT_NOTE: "ใบลดหนี้",
  DEBIT_NOTE: "ใบเพิ่มหนี้",
  DOCUMENT_EVENT: "หมายเหตุเอกสาร",
};

const SALES_TAX_EXCEPTION_LABEL: Record<string, string> = {
  PAID_WITHOUT_TAX_DOCUMENT: "ชำระแล้วแต่ไม่มีใบกำกับภาษี",
  RETURN_WITHOUT_CREDIT_NOTE: "รับคืนแล้วแต่ไม่มีใบลดหนี้",
  FULL_REPLACES_OTHER_MONTH: "ใบเต็มออกแทนใบย่อของเดือนอื่น (ข้อมูลเก่า)",
};

function establishmentLabel(e: { isHeadOffice: boolean; branchCode: string; name: string }): string {
  return e.isHeadOffice ? `สำนักงานใหญ่ (${e.branchCode}) — ${e.name}` : `สาขาที่ ${e.branchCode} — ${e.name}`;
}

const THAI_MONTHS = [
  "มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน",
  "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม",
];

function taxPeriodLabel(period: { from: string }, calendarEra: "BE" | "CE"): string {
  const year = Number(period.from.slice(0, 4));
  const month = Number(period.from.slice(5, 7));
  const displayYear = calendarEra === "BE" ? year + 543 : year;
  return `เดือนภาษี ${THAI_MONTHS[month - 1] ?? period.from.slice(5, 7)} ปี ${displayYear}`;
}

function salesTaxNote(row: import("./taxReports").SalesTaxRow): string {
  if (row.note) return row.note;
  if (row.kind === "DEBIT_NOTE") return `ใบเพิ่มหนี้ อ้างอิง ${row.referenceDocNo ?? ""}`;
  if (row.kind === "ABBREVIATED_DAY") {
    return ["ใบกำกับภาษีอย่างย่อรวมรายวัน", row.deviceCode ? `เครื่อง ${row.deviceCode}` : ""]
      .filter(Boolean).join(" · ");
  }
  if (row.kind === "CREDIT_NOTE") {
    return row.referenceDocNo ? `ใบลดหนี้ อ้างอิง ${row.referenceDocNo}` : "ใบลดหนี้";
  }
  return row.referenceDocNo
    ? `ใบกำกับภาษีเต็มรูปออกแทน ${row.referenceDocNo}`
    : "ใบกำกับภาษีเต็มรูป";
}

export function buildSalesTaxReportDoc(
  report: import("./taxReports").SalesTaxReport,
  formatDate: (iso: string) => string,
  options: { includeSellerEstablishment?: boolean } = {}
): ReportDoc {
  // Selection, not number of returned branches: an all-branch user may only be allowed one.
  const includeSeller = options.includeSellerEstablishment === true;
  const byId = new Map(report.establishments.map((e) => [e.locationId, e]));
  const place = (id: string | null) => {
    const e = id ? byId.get(id) : null;
    return e ? establishmentLabel(e) : "";
  };
  const exceptionTotal = Object.values(report.exceptionCounts).reduce((a, b) => a + b, 0);

  const statutoryColumns: ReportColumn[] = [
    { key: "seq", label: "ลำดับที่" },
    { key: "date", label: "วัน เดือน ปี" },
    { key: "docNo", label: "เลขที่" },
    { key: "buyerName", label: "ชื่อผู้ซื้อสินค้า/ผู้รับบริการ" },
    { key: "buyerTaxId", label: "เลขประจำตัวผู้เสียภาษี" },
    { key: "buyerEstablishment", label: includeSeller ? "สถานประกอบการผู้ซื้อ" : "สถานประกอบการ" },
    ...(includeSeller ? [
      { key: "sellerHeadOffice", label: "สำนักงานใหญ่ผู้ขาย (ร้านเรา)" },
      { key: "sellerBranch", label: "สาขาผู้ขาย (ร้านเรา)" },
    ] : []),
    { key: "base", label: "มูลค่าสินค้าหรือบริการ", numberFormat: "#,##0.00" },
    { key: "vat", label: "จำนวนเงินภาษีมูลค่าเพิ่ม", numberFormat: "#,##0.00" },
    { key: "note", label: "หมายเหตุ" },
  ];
  const statutorySheets: ReportSheet[] = report.establishments.map((establishment, index) => {
    const rows = report.rows.filter((row) => row.locationId === establishment.locationId);
    const total = report.totals.find((item) => item.locationId === establishment.locationId);
    return {
      name: `ภาษีขาย-${establishment.branchCode}-${index + 1}`,
      taxPrintIdentity: { title: "รายงานภาษีขาย", period: taxPeriodLabel(report.period, report.seller.calendarEra), name: report.seller.name, taxId: report.seller.taxId ?? "", address: establishment.address ?? "", branchCode: establishment.branchCode, isHeadOffice: establishment.isHeadOffice },
      includeWhenEmpty: true,
      preamble: [
        ["รายงานภาษีขาย"],
        [taxPeriodLabel(report.period, report.seller.calendarEra)],
        ["ชื่อผู้ประกอบการ :", report.seller.name, "", "", "", "เลขประจำตัวผู้เสียภาษีอากร", report.seller.taxId ?? ""],
        [
          "ที่อยู่สถานประกอบการ :", establishment.address ?? "", "", "", "", "สถานประกอบการ",
          establishment.isHeadOffice ? "[X] สำนักงานใหญ่" : "[ ] สำนักงานใหญ่",
          establishment.isHeadOffice ? "[ ] สาขา" : "[X] สาขา",
          establishment.isHeadOffice ? "" : establishment.branchCode,
        ],
      ],
      headerRows: [
        ["ลำดับที่", "ใบกำกับภาษี", "", "ชื่อผู้ซื้อสินค้า/ผู้รับบริการ", "เลขประจำตัวผู้เสียภาษี", includeSeller ? "สถานประกอบการผู้ซื้อ" : "สถานประกอบการ", ...(includeSeller ? ["สถานประกอบการผู้ขาย (ร้านเรา)", ""] : []), "มูลค่าสินค้าหรือบริการ", "จำนวนเงินภาษีมูลค่าเพิ่ม", "หมายเหตุ"],
        ["", "วัน เดือน ปี", "เลขที่", "", "", "", ...(includeSeller ? ["สำนักงานใหญ่", "สาขา"] : []), "", "", ""],
      ],
      headerMerges: [
        { startRow: 0, startColumn: 0, endRow: 1, endColumn: 0 },
        { startRow: 0, startColumn: 1, endRow: 0, endColumn: 2 },
        ...statutoryColumns.flatMap((column, columnIndex) => columnIndex < 3 || column.key === "sellerHeadOffice" || column.key === "sellerBranch" ? [] : [{
          startRow: 0, startColumn: columnIndex, endRow: 1, endColumn: columnIndex,
        }]),
        ...(includeSeller ? [{
          startRow: 0, startColumn: 6, endRow: 0, endColumn: 7,
        }] : []),
      ],
      columns: statutoryColumns,
      rows: rows.map((row, rowIndex) => ({
        seq: rowIndex + 1,
        date: formatDate(row.issueDate),
        docNo: row.docNoFrom === row.docNoTo ? row.docNoFrom : `${row.docNoFrom} – ${row.docNoTo}`,
        buyerName: row.kind === "ABBREVIATED_DAY" ? "ขายปลีก (ใบกำกับภาษีอย่างย่อ)" : row.buyerName ?? "",
        buyerTaxId: row.buyerTaxId ?? "",
        buyerEstablishment: row.buyerBranchCode ?? "",
        ...(includeSeller ? {
          sellerHeadOffice: establishment.isHeadOffice ? establishment.branchCode : "",
          sellerBranch: establishment.isHeadOffice ? "" : establishment.branchCode,
        } : {}),
        base: row.base,
        vat: row.vat,
        note: salesTaxNote(row),
      })),
      footer: [
        [...Array(includeSeller ? 7 : 5).fill(""), "รวม", total?.base ?? 0, total?.vat ?? 0, ""],
        [...Array(includeSeller ? 7 : 5).fill(""), "รวมทั้งสิ้น", total?.base ?? 0, total?.vat ?? 0, ""],
      ],
    };
  });

  return {
    title: "รายงานภาษีขาย",
    subtitle: `${formatDate(report.period.from)} – ${formatDate(report.period.to)}`,
    meta: [
      { label: "ชื่อผู้ประกอบการ", value: report.seller.name },
      { label: "เลขประจำตัวผู้เสียภาษี", value: report.seller.taxId ?? "(ยังไม่ได้ตั้งที่โปรไฟล์ร้าน)" },
      { label: "จดทะเบียนภาษีมูลค่าเพิ่ม", value: report.seller.vatRegistered ? "จด" : "ไม่ได้จด" },
      { label: "มูลค่าที่ต้องเสียภาษี (ก่อน VAT)", value: report.grandTotal.base.toFixed(2) },
      { label: "ยอดขายที่ได้รับยกเว้น", value: report.grandTotal.exempt.toFixed(2) },
      { label: "ภาษีขาย", value: report.grandTotal.vat.toFixed(2) },
      { label: "จำนวนเอกสารที่นับยอด", value: String(report.grandTotal.documentCount) },
      {
        label: "รายการที่ต้องตรวจสอบ",
        value: exceptionTotal === 0 ? "ไม่มี" : `${exceptionTotal} รายการ (ดูแผ่น "ต้องตรวจสอบ")`,
      },
      { label: "หมายเหตุ", value: "รายงานนี้ใช้ประกอบการยื่นภาษี ไม่ใช่แบบ ภ.พ.30 — ให้นักบัญชีตรวจก่อนยื่น" },
    ],
    sheets: [
      {
        name: "สรุปรายสถานประกอบการ",
        columns: [
          { key: "place", label: "สถานประกอบการ" },
          { key: "documentCount", label: "จำนวนเอกสาร" },
          { key: "base", label: "มูลค่าที่ต้องเสียภาษี" },
          { key: "exempt", label: "ยอดขายที่ได้รับยกเว้น" },
          { key: "vat", label: "ภาษีขาย" },
          { key: "total", label: "รวม" },
          { key: "rounding", label: "ปัดเศษเงินสด" },
        ],
        rows: report.totals.map((t) => ({ ...t, place: place(t.locationId) })),
      },
      ...statutorySheets,
      {
        name: "กระทบยอดภายใน",
        columns: [
          { key: "seq", label: "ลำดับ" },
          { key: "date", label: "วันที่" },
          { key: "docNo", label: "เลขที่เอกสาร" },
          { key: "kind", label: "ประเภท" },
          { key: "buyerName", label: "ชื่อผู้ซื้อ" },
          { key: "buyerTaxId", label: "เลขประจำตัวผู้เสียภาษีผู้ซื้อ" },
          { key: "buyerBranch", label: "สถานประกอบการผู้ซื้อ" },
          { key: "place", label: "สถานประกอบการผู้ขาย" },
          { key: "reference", label: "อ้างอิง" },
          { key: "docCount", label: "จำนวนใบ" },
          { key: "cancelledCount", label: "ใบที่ยกเลิกในช่วงเลข" },
          { key: "base", label: "มูลค่าที่ต้องเสียภาษี" },
          { key: "exempt", label: "ยกเว้นภาษี" },
          { key: "vat", label: "ภาษีมูลค่าเพิ่ม" },
          { key: "total", label: "รวม" },
        ],
        rows: report.rows.map((r, i) => ({
          seq: i + 1,
          date: formatDate(r.issueDate),
          docNo: r.docNoFrom === r.docNoTo ? r.docNoFrom : `${r.docNoFrom} – ${r.docNoTo}`,
          kind: SALES_TAX_KIND_LABEL[r.kind] ?? r.kind,
          buyerName: r.kind === "ABBREVIATED_DAY" ? "ขายปลีก (ใบกำกับภาษีอย่างย่อ)" : r.buyerName ?? "",
          buyerTaxId: r.buyerTaxId ?? "",
          buyerBranch: r.buyerBranchCode
            ? r.buyerBranchCode === "00000" ? "สำนักงานใหญ่" : `สาขาที่ ${r.buyerBranchCode}`
            : "",
          place: place(r.locationId),
          reference: r.referenceDocNo ?? (r.deviceCode ? `เครื่อง ${r.deviceCode}` : ""),
          docCount: r.docCount,
          cancelledCount: r.cancelledCount,
          base: r.base,
          exempt: r.exempt,
          vat: r.vat,
          total: r.total,
        })),
      },
      {
        name: "ต้องตรวจสอบ",
        columns: [
          { key: "kind", label: "เรื่อง" },
          { key: "at", label: "วันที่" },
          { key: "place", label: "สถานประกอบการ" },
          { key: "orderId", label: "เลขบิลในระบบ" },
          { key: "reference", label: "อ้างอิง" },
          { key: "amount", label: "ยอดเงิน" },
          { key: "detail", label: "รายละเอียด" },
        ],
        rows: report.exceptions.map((x) => ({
          kind: SALES_TAX_EXCEPTION_LABEL[x.kind] ?? x.kind,
          at: formatDate(x.at.slice(0, 10)),
          place: place(x.locationId),
          orderId: x.orderId,
          reference: x.reference ?? "",
          amount: x.amount,
          detail: x.detail ?? "",
        })),
      },
      {
        name: "เอกสารที่ยกเลิก",
        columns: [
          { key: "date", label: "วันที่ออก" },
          { key: "docNo", label: "เลขที่เอกสาร" },
          { key: "kind", label: "ประเภท" },
          { key: "place", label: "สถานประกอบการ" },
          { key: "reason", label: "เหตุผล" },
          { key: "grandTotal", label: "ยอดเดิม" },
        ],
        rows: report.cancelled.map((c) => ({
          date: formatDate(c.issueDate),
          docNo: c.docNo,
          kind: c.docType === "ABBREVIATED" ? "ใบกำกับภาษีอย่างย่อ" : c.docType === "FULL" ? "ใบกำกับภาษีเต็มรูป" : "ใบลดหนี้",
          place: place(c.locationId),
          reason: c.reason ?? "",
          grandTotal: c.grandTotal,
        })),
      },
    ],
  };
}

// ---- รายงานภาษีซื้อ (ประกอบ ภ.พ.30) ----

export function buildInputVatReportDoc(
  report: import("./expenseDocuments").InputVatReport,
  formatDate: (iso: string) => string,
  options: { includeBuyerEstablishment?: boolean } = {}
): ReportDoc {
  const includeBuyer = options.includeBuyerEstablishment === true;
  const byId = new Map(report.establishments.map((establishment) => [establishment.locationId, establishment]));
  const place = (locationId: string) => {
    const establishment = byId.get(locationId);
    return establishment ? establishmentLabel(establishment) : "";
  };
  const statutoryColumns: ReportColumn[] = [
    { key: "seq", label: "ลำดับที่" },
    { key: "documentDate", label: "วัน เดือน ปี" },
    { key: "documentNo", label: "เลขที่" },
    { key: "payeeName", label: "ชื่อผู้ขายสินค้า/ผู้ให้บริการ" },
    { key: "payeeTaxId", label: "เลขประจำตัวผู้เสียภาษี" },
    { key: "payeeEstablishment", label: includeBuyer ? "สถานประกอบการผู้ขาย" : "สถานประกอบการ" },
    ...(includeBuyer ? [
      { key: "buyerHeadOffice", label: "สำนักงานใหญ่ผู้ซื้อ (ร้านเรา)" },
      { key: "buyerBranch", label: "สาขาผู้ซื้อ (ร้านเรา)" },
    ] : []),
    { key: "amountBeforeVat", label: "มูลค่าสินค้าหรือบริการ", numberFormat: "#,##0.00" },
    { key: "vatAmount", label: "จำนวนเงินภาษีมูลค่าเพิ่ม", numberFormat: "#,##0.00" },
    { key: "note", label: "หมายเหตุ" },
  ];
  const statutorySheets: ReportSheet[] = report.establishments.map((establishment, index) => {
    const rows = report.rows.filter((row) => row.locationId === establishment.locationId);
    const amountBeforeVat = Math.round(rows.reduce((sum, row) => sum + row.amountBeforeVat, 0) * 100) / 100;
    const vatAmount = Math.round(rows.reduce((sum, row) => sum + row.vatAmount, 0) * 100) / 100;
    return {
      name: `ภาษีซื้อ-${establishment.branchCode}-${index + 1}`,
      taxPrintIdentity: { title: "รายงานภาษีซื้อ", period: taxPeriodLabel(report.period, "BE"), name: report.buyer.name, taxId: report.buyer.taxId ?? "", address: establishment.address ?? "", branchCode: establishment.branchCode, isHeadOffice: establishment.isHeadOffice },
      includeWhenEmpty: true,
      preamble: [
        ["รายงานภาษีซื้อ"],
        [taxPeriodLabel(report.period, "BE")],
        ["ชื่อผู้ประกอบการ :", report.buyer.name, "", "", "", "เลขประจำตัวผู้เสียภาษีอากร", report.buyer.taxId ?? ""],
        [
          "ที่อยู่สถานประกอบการ :", establishment.address ?? "", "", "", "", "สถานประกอบการ",
          establishment.isHeadOffice ? "[X] สำนักงานใหญ่" : "[ ] สำนักงานใหญ่",
          establishment.isHeadOffice ? "[ ] สาขา" : "[X] สาขา",
          establishment.isHeadOffice ? "" : establishment.branchCode,
        ],
      ],
      headerRows: [
        ["ลำดับที่", "ใบกำกับภาษี", "", "ชื่อผู้ขายสินค้า/ผู้ให้บริการ", "เลขประจำตัวผู้เสียภาษี", includeBuyer ? "สถานประกอบการผู้ขาย" : "สถานประกอบการ", ...(includeBuyer ? ["สถานประกอบการผู้ซื้อ (ร้านเรา)", ""] : []), "มูลค่าสินค้าหรือบริการ", "จำนวนเงินภาษีมูลค่าเพิ่ม", "หมายเหตุ"],
        ["", "วัน เดือน ปี", "เลขที่", "", "", "", ...(includeBuyer ? ["สำนักงานใหญ่", "สาขา"] : []), "", "", ""],
      ],
      headerMerges: [
        { startRow: 0, startColumn: 0, endRow: 1, endColumn: 0 },
        { startRow: 0, startColumn: 1, endRow: 0, endColumn: 2 },
        ...statutoryColumns.flatMap((column, columnIndex) => columnIndex < 3 || column.key === "buyerHeadOffice" || column.key === "buyerBranch" ? [] : [{
          startRow: 0, startColumn: columnIndex, endRow: 1, endColumn: columnIndex,
        }]),
        ...(includeBuyer ? [{
          startRow: 0, startColumn: 6, endRow: 0, endColumn: 7,
        }] : []),
      ],
      columns: statutoryColumns,
      rows: rows.map((row, rowIndex) => ({
        seq: rowIndex + 1,
        documentDate: formatDate(row.documentDate),
        documentNo: row.documentNo,
        payeeName: row.payeeName,
        payeeTaxId: row.payeeTaxId,
        payeeEstablishment: row.payeeBranchCode,
        ...(includeBuyer ? {
          buyerHeadOffice: establishment.isHeadOffice ? establishment.branchCode : "",
          buyerBranch: establishment.isHeadOffice ? "" : establishment.branchCode,
        } : {}),
        amountBeforeVat: row.amountBeforeVat,
        vatAmount: row.vatAmount,
        note: row.note ?? "",
      })),
      footer: [
        [...Array(includeBuyer ? 7 : 5).fill(""), "รวม", amountBeforeVat, vatAmount, ""],
        [...Array(includeBuyer ? 7 : 5).fill(""), "รวมทั้งสิ้น", amountBeforeVat, vatAmount, ""],
      ],
    };
  });
  return {
    title: "รายงานภาษีซื้อ",
    subtitle: `${formatDate(report.period.from)} – ${formatDate(report.period.to)}`,
    meta: [
      { label: "ชื่อผู้ประกอบการ", value: report.buyer.name },
      { label: "เลขประจำตัวผู้เสียภาษี", value: report.buyer.taxId ?? "(ยังไม่ได้ตั้งที่โปรไฟล์ร้าน)" },
      { label: "จำนวนใบกำกับภาษี", value: String(report.totals.documentCount) },
      { label: "มูลค่าสินค้าหรือบริการ", value: report.totals.amountBeforeVat.toFixed(2) },
      { label: "ภาษีซื้อ", value: report.totals.vatAmount.toFixed(2) },
      { label: "ยอดรวม", value: report.totals.totalAmount.toFixed(2) },
      { label: "หมายเหตุ", value: "ใช้งวดตามเดือนที่บันทึกใช้สิทธิ์ภาษีซื้อ · รายงานนี้ไม่ใช่แบบ ภ.พ.30 และต้องให้นักบัญชีตรวจสอบ" },
    ],
    sheets: [
      ...statutorySheets,
      {
        name: "กระทบยอดภายใน",
        columns: [
          { key: "seq", label: "ลำดับ" },
          { key: "documentDate", label: "วันที่" },
          { key: "documentNo", label: "เลขที่ใบกำกับภาษี" },
          { key: "payeeName", label: "ชื่อผู้ขายสินค้าหรือผู้ให้บริการ" },
          { key: "payeeTaxId", label: "เลขประจำตัวผู้เสียภาษีผู้ขาย" },
          { key: "payeeBranch", label: "สถานประกอบการผู้ขาย" },
          { key: "buyerPlace", label: "สถานประกอบการผู้ซื้อ" },
          { key: "amountBeforeVat", label: "มูลค่าสินค้าหรือบริการ" },
          { key: "vatAmount", label: "ภาษีมูลค่าเพิ่ม" },
          { key: "totalAmount", label: "รวม" },
          { key: "note", label: "หมายเหตุ" },
        ],
        rows: report.rows.map((row, index) => ({
          seq: index + 1,
          documentDate: formatDate(row.documentDate),
          documentNo: row.documentNo,
          payeeName: row.payeeName,
          payeeTaxId: row.payeeTaxId,
          payeeBranch: row.payeeBranchCode === "00000" ? "สำนักงานใหญ่" : `สาขาที่ ${row.payeeBranchCode}`,
          buyerPlace: place(row.locationId),
          amountBeforeVat: row.amountBeforeVat,
          vatAmount: row.vatAmount,
          totalAmount: row.totalAmount,
          note: row.note ?? "",
        })),
      },
    ],
  };
}

// ---- รายงานสินค้าและวัตถุดิบ ----

export function buildStockLedgerReportDoc(
  report: import("./stockLedger").StockLedgerReport,
  formatDate: (iso: string) => string
): ReportDoc {
  const byId = new Map(report.establishments.map((e) => [e.locationId, e]));
  const place = (id: string) => {
    const e = byId.get(id);
    if (!e) return "";
    return establishmentLabel(e);
  };
  const movementLabel: Record<string, string> = {
    OPENING: "ยอดยกมา",
    STOCK_IN: "รับเข้า",
    RETURN: "รับคืน",
    TRANSFER_IN: "รับโอน",
    COUNT_ADJUST: "ปรับจากการตรวจนับ",
    SHIP: "ขาย/จ่ายออก",
    STOCK_OUT: "ปรับลด",
    TRANSFER_OUT: "โอนออก",
    WASTAGE: "ของเสีย",
    PRODUCTION_IN: "รับผลผลิต",
    PRODUCTION_OUT: "ใช้วัตถุดิบผลิต",
  };
  return {
    title: "รายงานสินค้าและวัตถุดิบ",
    subtitle: `${formatDate(report.period.from)} – ${formatDate(report.period.to)}`,
    meta: [
      { label: "ชื่อผู้ประกอบการ", value: report.seller.name },
      { label: "เลขประจำตัวผู้เสียภาษี", value: report.seller.taxId ?? "(ยังไม่ได้ตั้งที่โปรไฟล์ร้าน)" },
      { label: "จำนวนรายการ", value: String(report.rows.length) },
      { label: "หน่วย", value: "หน่วยฐานของสินค้า (ชิ้น/กรัม ฯลฯ) ไม่ใช่หน่วยขาย" },
      { label: "รูปแบบ", value: "แผ่นบัญชีเคลื่อนไหวแสดงใบสำคัญ วันที่ รับ จ่าย และคงเหลือ; แผ่นสรุปยอดใช้ตรวจสอบประกอบ" },
      {
        label: "มูลค่าคงเหลือโดยประมาณ",
        value: report.totalClosingValue == null
          ? `คำนวณไม่ได้ — มี ${report.missingCostCount} รายการที่ยังไม่ได้ตั้งต้นทุน`
          : report.totalClosingValue.toFixed(2),
      },
      { label: "วิธีคิดมูลค่า", value: "ต้นทุนปัจจุบันของสินค้า × จำนวนคงเหลือ (ไม่ใช่ FIFO/ถัวเฉลี่ย)" },
      {
        label: "ยอดยกมาที่ไม่มีหลักฐานการเคลื่อนไหว",
        value: report.unrecordedCount === 0 ? "ไม่มี" : `${report.unrecordedCount} รายการ (ดูคอลัมน์ของแต่ละแถว)`,
      },
      {
        label: "การปรับจากการนับที่ไม่ทราบทิศทาง",
        value: report.unknownDirectionCount === 0 ? "ไม่มี" : `${report.unknownDirectionCount} รายการ (ไม่ถูกนับในยอดรับ/จ่าย)`,
      },
    ],
    sheets: [
      {
        name: "บัญชีเคลื่อนไหว",
        columns: [
          { key: "place", label: "สถานประกอบการ" },
          { key: "sku", label: "รหัสสินค้า" },
          { key: "productName", label: "ชื่อสินค้า/วัตถุดิบ" },
          { key: "size", label: "ชนิด/ขนาด" },
          { key: "unit", label: "ปริมาณนับเป็น" },
          { key: "voucherNo", label: "เลขที่ใบสำคัญ" },
          { key: "movementDate", label: "วัน/เดือน/ปี" },
          { key: "received", label: "รับ" },
          { key: "issued", label: "จ่าย" },
          { key: "balance", label: "คงเหลือ" },
          { key: "movementType", label: "ประเภท" },
          { key: "note", label: "หมายเหตุ" },
        ],
        rows: report.movements.map((movement) => ({
          ...movement,
          place: place(movement.locationId),
          movementDate: formatDate(movement.movementDate),
          received: movement.received ?? "",
          issued: movement.issued ?? "",
          movementType: movementLabel[movement.movementType] ?? movement.movementType,
          note: movement.note ?? "",
        })),
      },
      {
        name: "สรุปยอดสินค้า",
        columns: [
          { key: "place", label: "สถานประกอบการ" },
          { key: "sku", label: "รหัสสินค้า" },
          { key: "size", label: "ขนาด/รุ่น" },
          { key: "productName", label: "ชื่อสินค้า" },
          { key: "unit", label: "หน่วย" },
          { key: "opening", label: "ยอดยกมา" },
          { key: "openingUnrecorded", label: "ในยอดยกมา: ไม่มีหลักฐาน" },
          { key: "purchased", label: "รับ: ซื้อ" },
          { key: "returned", label: "รับ: ลูกค้าคืน" },
          { key: "transferredIn", label: "รับ: โอนเข้า" },
          { key: "producedIn", label: "รับ: ผลผลิต" },
          { key: "countedUp", label: "รับ: นับเพิ่ม" },
          { key: "adjustedIn", label: "รับ: ปรับเพิ่ม" },
          { key: "totalIn", label: "รวมรับ" },
          { key: "sold", label: "จ่าย: ขาย" },
          { key: "transferredOut", label: "จ่าย: โอนออก" },
          { key: "productionUsed", label: "จ่าย: ใช้ผลิต" },
          { key: "wasted", label: "จ่าย: ของเสีย" },
          { key: "countedDown", label: "จ่าย: นับลด" },
          { key: "adjustedOut", label: "จ่าย: ปรับลด" },
          { key: "totalOut", label: "รวมจ่าย" },
          { key: "closing", label: "คงเหลือ" },
          { key: "unitCost", label: "ต้นทุน/หน่วย" },
          { key: "closingValue", label: "มูลค่าคงเหลือ (ประมาณ)" },
        ],
        rows: report.rows.map((r) => ({
          ...r,
          place: place(r.locationId),
          unitCost: r.unitCost ?? "",
          closingValue: r.closingValue ?? "",
        })),
      },
    ],
  };
}

/**
 * Excel sheet names forbid : \ / ? * [ ] and are capped at 31 chars — replace the forbidden
 * characters instead of just truncating, or `book_append_sheet` throws (hit this for real with
 * doc.sheets[].name === "Low / out of stock" — every INVENTORY/XLSX export failed 100% of the time).
 */
function safeSheetName(name: string): string {
  return name.replace(/[:\\/?*[\]]/g, "-").slice(0, 31) || "Sheet1";
}

export function buildXlsx(doc: ReportDoc): Buffer {
  const wb = XLSX.utils.book_new();

  const summaryAoa: any[][] = [[doc.title], [doc.subtitle], [], ...doc.meta.map((m) => [m.label, m.value])];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(summaryAoa), "Summary");

  for (const sheet of doc.sheets) {
    if (sheet.rows.length === 0 && !sheet.includeWhenEmpty) continue;
    const headerRows = sheet.headerRows ?? [sheet.columns.map((c) => c.label)];
    const body = sheet.rows.map((row) => sheet.columns.map((c) => row[c.key] ?? ""));
    const preamble = sheet.preamble ?? [];
    const spacer = preamble.length ? [[]] : [];
    const ws = XLSX.utils.aoa_to_sheet([...preamble, ...spacer, ...headerRows, ...body, ...(sheet.footer ?? [])]);
    // best-effort auto width — spec asks for it, this is the cheap version
    ws["!cols"] = sheet.columns.map((c) => ({ wch: Math.max(c.label.length + 2, 12) }));
    if (preamble.length && sheet.columns.length > 1) {
      ws["!merges"] = preamble.flatMap((row, rowIndex) =>
        row.filter((cell) => cell !== "" && cell != null).length === 1
          ? [{ s: { r: rowIndex, c: 0 }, e: { r: rowIndex, c: sheet.columns.length - 1 } }]
          : []
      );
    }
    const headerStartRow = preamble.length + spacer.length;
    if (sheet.headerMerges?.length) {
      ws["!merges"] = [
        ...(ws["!merges"] ?? []),
        ...sheet.headerMerges.map((merge) => ({
          s: { r: headerStartRow + merge.startRow, c: merge.startColumn },
          e: { r: headerStartRow + merge.endRow, c: merge.endColumn },
        })),
      ];
    }
    const firstBodyRow = headerStartRow + headerRows.length;
    const lastDataOrFooterRow = firstBodyRow + body.length + (sheet.footer?.length ?? 0) - 1;
    sheet.columns.forEach((column, columnIndex) => {
      if (!column.numberFormat) return;
      for (let rowIndex = firstBodyRow; rowIndex <= lastDataOrFooterRow; rowIndex += 1) {
        const cell = ws[XLSX.utils.encode_cell({ r: rowIndex, c: columnIndex })];
        if (cell?.t === "n") cell.z = column.numberFormat;
      }
    });
    XLSX.utils.book_append_sheet(wb, ws, safeSheetName(sheet.name));
  }

  const out = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
  return out as Buffer;
}

function csvEscape(v: unknown): string {
  const raw = v == null ? "" : String(v);
  // ชื่อผู้ซื้อ/สินค้า/เลขเอกสารเป็นข้อมูลภายนอก เมื่อเปิด CSV ด้วย Excel ตัวอักษร
  // = + - @ อาจถูกตีความเป็นสูตร/DDE ได้ · เติม apostrophe เฉพาะค่าที่เดิมเป็น string
  // เพื่อให้ยอดติดลบที่เป็น number ยังเป็นตัวเลขสำหรับนักบัญชี
  const s = typeof v === "string" && /^\s*[=+\-@]/.test(raw) ? `'${raw}` : raw;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/**
 * CSV has no multi-sheet concept, so document identity/metadata is written first,
 * then every sheet is written into the same file one after another. Each sheet is
 * preceded by a "# <sheet name>" marker line and separated by a blank line. Keeping
 * metadata here matters for statutory exports: the seller/buyer tax identity must
 * not disappear merely because the accountant selected CSV instead of XLSX.
 */
export function buildCsv(doc: ReportDoc): Buffer {
  const lines: string[] = [
    ["ชื่อรายงาน", doc.title].map(csvEscape).join(","),
    ["ช่วงเวลา", doc.subtitle].map(csvEscape).join(","),
    ...doc.meta.map((m) => [m.label, m.value].map(csvEscape).join(",")),
  ];
  for (const sheet of doc.sheets) {
    if (sheet.rows.length === 0 && !sheet.includeWhenEmpty) continue;
    lines.push("");
    lines.push(`# ${sheet.name}`);
    for (const row of sheet.preamble ?? []) lines.push(row.map(csvEscape).join(","));
    if (sheet.preamble?.length) lines.push("");
    const headerRows = sheet.headerRows ?? [sheet.columns.map((c) => c.label)];
    for (const row of headerRows) lines.push(row.map(csvEscape).join(","));
    for (const row of sheet.rows) {
      lines.push(sheet.columns.map((c) => csvEscape(row[c.key])).join(","));
    }
    for (const row of sheet.footer ?? []) lines.push(row.map(csvEscape).join(","));
  }
  // UTF-8 BOM กัน Excel เปิดภาษาไทยเพี้ยน
  return Buffer.from("﻿" + lines.join("\n"), "utf8");
}

export function buildPdf(doc: ReportDoc, summary?: string | null): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const rowCount = doc.sheets.reduce((count, sheet) => count + sheet.rows.length, 0);
    if (rowCount > 10_000) {
      throw new Error("PDF รองรับสูงสุด 10,000 แถว กรุณาเลือกช่วงที่สั้นลงหรือใช้ XLSX/CSV");
    }
    // Set the initial font in the constructor: PDFKit may resolve its default
    // Helvetica before a later .font() call, and Helvetica has no Thai glyphs.
    const font = path.join(process.cwd(), "public/fonts/sarabun/Sarabun-Regular.ttf");
    const pdf = new PDFDocument({ margin: 40, font });
    // PDFKit/fontkit splits Thai Sara Am for shaping. Passing U+0E33 directly
    // duplicates the trailing vowel in ToUnicode (copying "กำไร" yields
    // "กำาไร"). The compatibility decomposition preserves the visual glyph and
    // gives text extractors the NFKD-equivalent original instead.
    const pdfText = (value: unknown) => String(value ?? "").replace(/\u0E33/g, "\u0E4D\u0E32");
    const chunks: Buffer[] = [];
    pdf.on("data", (c) => chunks.push(c));
    pdf.on("end", () => resolve(Buffer.concat(chunks)));
    pdf.on("error", reject);

    pdf.fontSize(18).text(pdfText(doc.title));
    pdf.fontSize(10).fillColor("#555").text(pdfText(doc.subtitle));
    pdf.moveDown();

    pdf.fillColor("#000").fontSize(11);
    for (const m of doc.meta) pdf.text(pdfText(`${m.label}: ${m.value}`));
    pdf.moveDown();

    if (summary) {
      pdf.fontSize(12).text("Summary", { underline: true });
      pdf.fontSize(10).text(pdfText(summary));
      pdf.moveDown();
    }

    for (const sheet of doc.sheets) {
      if (sheet.rows.length === 0) continue;
      pdf.fontSize(13).text(pdfText(sheet.name), { underline: true });
      pdf.fontSize(9);
      pdf.text(pdfText(sheet.columns.map((c) => c.label).join("  |  ")));
      for (const row of sheet.rows) {
        pdf.text(pdfText(sheet.columns.map((c) => String(row[c.key] ?? "")).join("  |  ")));
      }
      pdf.moveDown();
    }

    pdf.end();
  });
}
