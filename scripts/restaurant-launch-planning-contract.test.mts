import assert from "node:assert/strict";
import test from "node:test";
import { calculateRestaurantLaunchProjection, normalizeRestaurantLaunchInput } from "../apps/web/lib/bms/restaurantLaunchPlanning.ts";
import { readFileSync } from "node:fs";

const input = (patch: Record<string, unknown> = {}) => ({
  startMonth: "2027-01", horizonMonths: 3, initialInvestment: "20000.00", workingCapitalTarget: "5000.00",
  averageTicket: "100.00", transactionsPerDay: 10, openDaysPerMonth: 20, monthlyGrowthPercent: "0",
  variableCostPercent: "40", oneTimeCostsReviewed: true, monthlyCostsReviewed: true,
  costs: [
    { label: "Equipment", amount: "10000.00", source: "Owner quote 2026-12-01", monthOffset: 0, repeat: "ONCE" },
    { label: "Rent", amount: "3000.00", source: "Lease estimate", monthOffset: 0, repeat: "MONTHLY" },
  ], otherFlows: [], assumptionSource: "Owner estimate v1", ...patch,
});

test("opening plan cash flow uses exact minor units and keeps one-time and monthly costs separate", () => {
  const result = calculateRestaurantLaunchProjection(input());
  assert.equal(result.status, "COMPLETE");
  assert.equal(result.startupCostTotal, "10000.00");
  assert.equal(result.months[0].estimatedSales, "20000.00");
  assert.equal(result.months[0].estimatedCostOfSales, "8000.00");
  assert.equal(result.months[0].monthlyCosts, "3000.00");
  assert.equal(result.months[0].oneTimeCosts, "10000.00");
  assert.equal(result.months[0].netCashFlow, "-1000.00");
  assert.equal(result.months[0].closingCash, "19000.00");
  assert.equal(result.months[1].openingCash, "19000.00");
  assert.equal(result.months[1].closingCash, "28000.00");
  assert.equal(result.runwayStatus, "WITHIN_HORIZON");
});

test("missing sales, cost, investment and review evidence remain unknown instead of becoming zero", () => {
  const result = calculateRestaurantLaunchProjection(input({
    averageTicket: null, variableCostPercent: null, initialInvestment: null, monthlyCostsReviewed: false,
    costs: [{ label: "Rent", amount: null, source: "Awaiting lease", monthOffset: 0, repeat: "MONTHLY" }],
  }));
  assert.equal(result.status, "INCOMPLETE");
  assert.equal(result.months[0].estimatedSales, null);
  assert.equal(result.months[0].estimatedCostOfSales, null);
  assert.equal(result.months[0].monthlyCosts, null);
  assert.equal(result.months[0].closingCash, null);
  assert.ok(result.incompleteReasons.includes("INITIAL_INVESTMENT_UNKNOWN"));
  assert.ok(result.incompleteReasons.includes("COST_LINE_AMOUNT_UNKNOWN"));
  assert.equal(result.runwayStatus, "UNKNOWN");
});

test("explicit zero demand and zero cash values are known inputs, not missing evidence", () => {
  const result = calculateRestaurantLaunchProjection(input({
    initialInvestment: "0", workingCapitalTarget: "0", transactionsPerDay: 0,
    costs: [], oneTimeCostsReviewed: true, monthlyCostsReviewed: true,
  }));
  assert.equal(result.status, "COMPLETE");
  assert.equal(result.months[0].estimatedSales, "0.00");
  assert.equal(result.months[0].closingCash, "0.00");
  assert.equal(result.runwayStatus, "WITHIN_HORIZON");
});

test("growth and scheduled one-time cash flows are applied by month without using floating money", () => {
  const result = calculateRestaurantLaunchProjection(input({
    monthlyGrowthPercent: "10", costs: [], oneTimeCostsReviewed: true,
    otherFlows: [{ label: "Grant", amount: "1.01", source: "Confirmed grant letter", monthOffset: 1, repeat: "ONCE", direction: "INFLOW" }],
  }));
  assert.equal(result.months[0].estimatedSales, "20000.00");
  assert.equal(result.months[1].estimatedSales, "22000.00");
  assert.equal(result.months[1].otherInflows, "1.01");
  assert.equal(result.months[2].estimatedSales, "24200.00");
});

test("runway reports the first known reserve breach even when later months are unknown", () => {
  const result = calculateRestaurantLaunchProjection(input({
    initialInvestment: "100.00", workingCapitalTarget: "500.00", averageTicket: "0.00",
    transactionsPerDay: 0, variableCostPercent: "0", costs: [], monthlyCostsReviewed: true,
  }));
  assert.equal(result.runwayStatus, "BELOW_AT_OPEN");
  assert.equal(result.runwayMonths, 0);
});

test("invalid money precision, duplicate items and unsafe horizons fail closed", () => {
  assert.throws(() => normalizeRestaurantLaunchInput(input({ initialInvestment: "10.001" })));
  assert.throws(() => normalizeRestaurantLaunchInput(input({ horizonMonths: 37 })));
  assert.throws(() => normalizeRestaurantLaunchInput(input({ costs: [
    { label: "Rent", amount: "1", source: "a", monthOffset: 0, repeat: "ONCE" },
    { label: "rent", amount: "2", source: "b", monthOffset: 0, repeat: "ONCE" },
  ] })));
});

test("launch planning schema and GraphQL contract are tenant-scoped and server-authoritative", () => {
  const migration = readFileSync(new URL("../db/migrations/10.173__bms_restaurant_launch_planning.sql", import.meta.url), "utf8");
  const service = readFileSync(new URL("../apps/web/lib/bms/restaurantLaunchPlans.ts", import.meta.url), "utf8");
  const resolvers = readFileSync(new URL("../apps/web/graphql/bmsRestaurantLaunchPlans.ts", import.meta.url), "utf8");
  assert.match(migration, /NULLIF\(current_setting\(''bms\.tenant_id'', true\), ''''\)::uuid/);
  assert.match(migration, /GRANT SELECT, INSERT ON bms_restaurant_launch_scenario_versions/);
  assert.match(migration, /-- ROLLBACK:/);
  assert.match(service, /beginTenantTx\(client, args\.tenantId, \{ editorId: args\.actorId \}\)/);
  assert.match(service, /pg_advisory_xact_lock\(hashtextextended/);
  // bms_app has no UPDATE on the append-only request table, so a row lock there refuses every save.
  assert.doesNotMatch(service, /FROM bms_restaurant_launch_requests[^`]*FOR (?:NO KEY )?(?:UPDATE|SHARE)/);
  assert.match(service, /bms_audit_log/);
  assert.match(resolvers, /requirePermission\(ctx, "product\.edit"\)/);
  assert.match(resolvers, /requirePermission\(ctx, "report\.view"\)/);
  assert.doesNotMatch(service, /process\.env/);
});
