import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { loadWithStubs } from "./testing/webhookHarness.mts";
import { pgDateText } from "../apps/web/lib/bms/pgDate.ts";
import * as keptSaleLines from "../apps/web/lib/bms/keptSaleLines.ts";

const dashboardSource = readFileSync(new URL("../apps/web/lib/bms/dashboard.ts", import.meta.url), "utf8");
const resolverSource = readFileSync(new URL("../apps/web/graphql/bmsDashboard.ts", import.meta.url), "utf8");
const catalogSource = readFileSync(new URL("../apps/web/lib/bms/tools/catalog.ts", import.meta.url), "utf8");
const pageSource = readFileSync(new URL("../apps/web/app/(admin)/admin/dashboard/page.tsx", import.meta.url), "utf8");

test("dashboard sends the server-approved branch set to every business read", async () => {
  const reads: Array<{ sql: string; params: unknown[] }> = [];
  const service = loadWithStubs("apps/web/lib/bms/dashboard.ts", {
    "./pgDate": { pgDateText },
    "@/lib/bms/keptSaleLines": keptSaleLines,
    "@/lib/db": { query: async (sql: string, params: unknown[]) => {
      reads.push({ sql, params });
      if (sql.includes("AS revenue_total")) return { rows: [{ revenue_total: 11, revenue_today: 11, order_count: 1, paid_receipt_count: 1 }] };
      if (sql.includes("GROUP BY status")) return { rows: [{ status: "PAID", count: 1 }] };
      if (sql.includes("AS c")) return { rows: [{ c: 1 }] };
      if (sql.includes("AS sku, p.name")) return { rows: [{ sku: "FAKE-SKU", name: "FAKE item", qty: 1, revenue: 11 }] };
      if (sql.includes("SUM(o.total_amount) AS spent")) return { rows: [{ id: "FAKE-customer", name: "FAKE buyer", tags: [], spent: 11, orders: 1 }] };
      if (sql.includes("generate_series")) return { rows: [{ day: "2026-12-08", revenue: 11, orders: 1 }] };
      if (sql.includes("AS discount_total")) return { rows: [{ discount_total: 0, redemption_count: 0 }] };
      return { rows: [] };
    } },
    "@/lib/bms/inventoryIntelligence": { getInventoryIntelligence: async () => ({}) },
    "@/lib/bms/storeLocale": { resolveStoreTimezone: async () => "Asia/Bangkok" },
    "@/lib/bms/reportRefunds": { getCompletedMerchandiseRefunds: async (_tenant: string, _timezone: string, branches: string[] | null) => {
      reads.push({ sql: "SELECT location_id = ANY($1::uuid[]) FROM refund_events WHERE tenant_id=$2", params: [branches, "FAKE-tenant"] });
      return { total: 3, byDay: new Map([["2026-12-08", 2]]) };
    } },
  });
  const result = await service.getDashboard("FAKE-tenant", ["FAKE-branch-A"]);
  assert.equal(result.revenueTotal, 8);
  assert.equal(result.salesDaily[0].revenue, 9);
  assert.equal(reads.length, 11);
  for (const { sql, params } of reads) {
    assert.ok(params.some((value) => Array.isArray(value) && value.length === 1 && value[0] === "FAKE-branch-A"),
      `branch scope missing from params: ${sql.slice(0, 90)}`);
    assert.match(sql, /location_id\s*=\s*ANY\(/i, `branch scope missing from SQL: ${sql.slice(0, 90)}`);
    assert.ok(params.includes("FAKE-tenant"), "tenant must remain server scoped");
  }
});

test("GraphQL dashboard and assistant derive branch scope from the authenticated staff user", () => {
  assert.match(resolverSource, /allowedLocationIdsForUser\(tenantId, actor\)/);
  assert.match(resolverSource, /getDashboard\(tenantId, allowedLocationIds\)/);
  const tool = catalogSource.slice(catalogSource.indexOf('name: "get_dashboard"'), catalogSource.indexOf('name: "generate_report"'));
  assert.match(tool, /ec\.ctx\?\.admin\?\.id/);
  assert.match(tool, /allowedLocationIdsForUser\(ec\.tenantId/);
  assert.match(tool, /getDashboard\(ec\.tenantId, allowedLocationIds\)/);
  assert.doesNotMatch(tool, /getDashboard\(ec\.tenantId\)/);
  assert.match(dashboardSource, /allowedLocationIds: readonly string\[\] \| null/);
});

test("dashboard resolver preserves owner, one-branch, multi-branch, denial and tenant boundaries", async () => {
  const calls: Array<{ tenant: string; branches: string[] | null }> = [];
  const scopes: Record<string, string[] | null> = {
    owner: null, one: ["FAKE-branch-A"], many: ["FAKE-branch-A", "FAKE-branch-B"], none: [],
  };
  const resolver = loadWithStubs("apps/web/graphql/bmsDashboard.ts", {
    "graphql/error": { GraphQLError: Error },
    "@/lib/auth": { requireAuth: (ctx: any) => ({ author_id: ctx.admin.id }) },
    "@/lib/bms/dashboard": { getDashboard: async (tenant: string, branches: string[] | null) => {
      calls.push({ tenant, branches });
      return { revenueTotal: branches === null ? 100 : branches.length * 11 };
    } },
    "@/lib/bms/inventoryAnomalies": {}, "@/lib/bms/inventoryIntelligence": {},
    "@/lib/bms/locations": { allowedLocationIdsForUser: async (_tenant: string, actor: string) => scopes[actor] },
    "@/lib/bms/aiUsage": {},
    "@/lib/bms/tenant": { getTenantId: (ctx: any) => ctx.admin.tenant_id },
    "@/lib/bms/permissions": { requirePermission: async (ctx: any) => {
      if (ctx.allowed === false) throw new Error("FORBIDDEN");
    } },
    "@/lib/bms/audit": {}, "@/lib/bms/auditTimeline": {}, "@/lib/bms/platform": {},
    "@/lib/bms/actionCenter": {},
  }).bmsDashboardResolvers.Query.bmsDashboard;
  for (const actor of ["owner", "one", "many", "none"]) {
    await resolver(null, null, { admin: { id: actor, tenant_id: "FAKE-tenant-1" }, allowed: true });
  }
  assert.deepEqual(calls, [
    { tenant: "FAKE-tenant-1", branches: null },
    { tenant: "FAKE-tenant-1", branches: ["FAKE-branch-A"] },
    { tenant: "FAKE-tenant-1", branches: ["FAKE-branch-A", "FAKE-branch-B"] },
    { tenant: "FAKE-tenant-1", branches: [] },
  ]);
  await assert.rejects(resolver(null, null, { admin: { id: "owner", tenant_id: "FAKE-tenant-1" }, allowed: false }), /FORBIDDEN/);
  assert.equal(calls.length, 4, "no report read follows permission denial");
  await resolver(null, null, { admin: { id: "one", tenant_id: "FAKE-tenant-2" }, allowed: true });
  assert.deepEqual(calls[4], { tenant: "FAKE-tenant-2", branches: ["FAKE-branch-A"] });
});

test("branch-restricted dashboard omits tenant-wide cards and denies direct shop-wide queries", () => {
  assert.match(dashboardSource, /restrictedToBranches: scope !== null/);
  assert.match(pageSource, /restrictedToBranches/);
  assert.match(pageSource, /DashboardActions enabled=\{[^}]*!d\.restrictedToBranches/);
  for (const field of ["bmsOperationalAlerts", "bmsAiFailureSummary", "bmsActions", "bmsActionMetrics", "bmsRefreshActions", "bmsTransitionAction"]) {
    const block = resolverSource.slice(resolverSource.indexOf(`async ${field}(`), resolverSource.indexOf(`async ${field}(`) + 370);
    assert.match(block, /requireWholeShopDashboard\(ctx\)/, `${field} must reject restricted actors`);
  }
  assert.match(catalogSource.slice(catalogSource.indexOf('name: "get_dashboard"'), catalogSource.indexOf('name: "generate_report"')),
    /couponSummary: crm && perms\.has\("coupon\.view"\) \? \{/);
});

test("direct shop-wide dashboard reads and actions reject a branch-restricted user", async () => {
  const calls: string[] = [];
  const module = loadWithStubs("apps/web/graphql/bmsDashboard.ts", {
    "graphql/error": { GraphQLError: Error },
    "@/lib/auth": { requireAuth: (ctx: any) => ({ author_id: ctx.admin.id }) },
    "@/lib/bms/dashboard": { getOperationalAlerts: async () => { calls.push("alerts"); return {}; } },
    "@/lib/bms/inventoryAnomalies": {}, "@/lib/bms/inventoryIntelligence": {},
    "@/lib/bms/locations": { allowedLocationIdsForUser: async (_tenant: string, actor: string) => actor === "scoped" ? ["FAKE-branch-A"] : null },
    "@/lib/bms/aiUsage": { getAiFailureSummary: async () => { calls.push("ai"); return {}; } },
    "@/lib/bms/tenant": { getTenantId: (ctx: any) => ctx.admin.tenant_id },
    "@/lib/bms/permissions": { requirePermission: async () => undefined, loadPermissions: async () => new Set(["payment.view", "order.view"]),
      requireBusinessModules: async () => undefined, hasBusinessModules: async () => true },
    "@/lib/bms/audit": {}, "@/lib/bms/auditTimeline": {}, "@/lib/bms/platform": {},
    "@/lib/bms/actionCenter": {
      listActions: async () => { calls.push("list"); return []; },
      getActionMetrics: async () => { calls.push("metrics"); return {}; },
      refreshActions: async () => { calls.push("refresh"); return 0; },
      transitionAction: async () => { calls.push("transition"); return {}; },
      getActionSourceType: async () => null,
    },
  }).bmsDashboardResolvers;
  const scoped = { admin: { id: "scoped", tenant_id: "FAKE-tenant" } };
  const owner = { admin: { id: "owner", tenant_id: "FAKE-tenant" } };
  const methods: Array<[string, any, any]> = [
    ["alerts", module.Query.bmsOperationalAlerts, {}],
    ["ai", module.Query.bmsAiFailureSummary, {}],
    ["list", module.Query.bmsActions, {}],
    ["metrics", module.Query.bmsActionMetrics, {}],
    ["refresh", module.Mutation.bmsRefreshActions, {}],
    ["transition", module.Mutation.bmsTransitionAction, { id: "FAKE-action", status: "ACCEPTED" }],
  ];
  for (const [, run, args] of methods) await assert.rejects(run(null, args, scoped), /แยกตามสิทธิ์สาขาไม่ได้/);
  assert.deepEqual(calls, []);
  for (const [, run, args] of methods) await run(null, args, owner);
  assert.deepEqual(calls, methods.map(([name]) => name));
});

test("staff AI low-stock tool respects branch access and numeric dashboard answers omit customer PII", () => {
  const low = catalogSource.slice(catalogSource.indexOf('name: "list_low_stock"'), catalogSource.indexOf('name: "get_inventory_summary"'));
  assert.match(low, /resolveReportLocationScope\(ec\.tenantId, userId, requested\)/);
  assert.match(low, /listLowStock\(ec\.tenantId, scope\.locationId\)/);
  const dashboard = catalogSource.slice(catalogSource.indexOf('name: "get_dashboard"'), catalogSource.indexOf('name: "generate_report"'));
  assert.match(dashboard, /topCustomers: crm \? data\.topCustomers\.map/);
  assert.doesNotMatch(dashboard, /topCustomers: data\.topCustomers\s*[,}]/);
  assert.match(dashboard, /usages: \[\]/);
});
