// Business planning extension: shop-level break-even, payback, seat utilisation and the
// real-data baseline for the opening/expansion planner. Pure figures plus source rules.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createRequire } from "node:module";
import {
  calculateRestaurantLaunchProjection, normalizeRestaurantLaunchInput, suggestLaunchInputFromActuals,
} from "../apps/web/lib/bms/restaurantLaunchPlanning.ts";
import { createUiTranslator } from "../apps/web/i18n/uiText.ts";
import { operatorMessage, planningExportFailureCode } from "../apps/web/lib/operatorMessage.ts";
import { buildRestaurantLaunchReportDoc, buildRestaurantLaunchWorkbook } from "../apps/web/lib/bms/restaurantLaunchWorkbook.ts";
import { launchLabel } from "../apps/web/lib/bms/restaurantLaunchLabels.ts";

const XLSX = createRequire(new URL("../apps/web/package.json", import.meta.url))("xlsx");
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").split(/\r?\n/).map(l => l.replace(/^\s*\/\/.*$/, "")).join("\n");
const read = (path: string) => strip(readFileSync(new URL(`../${path}`, import.meta.url), "utf8"));
const input = (patch: Record<string, unknown> = {}) => ({
  startMonth: "2027-01", horizonMonths: 3, initialInvestment: "20000.00", workingCapitalTarget: "5000.00",
  averageTicket: "100.00", transactionsPerDay: 10, openDaysPerMonth: 20, monthlyGrowthPercent: "0",
  variableCostPercent: "40", oneTimeCostsReviewed: true, monthlyCostsReviewed: true,
  costs: [
    { label: "Equipment", amount: "10000.00", source: "Owner quote", monthOffset: 0, repeat: "ONCE" },
    { label: "Rent", amount: "3000.00", source: "Lease estimate", monthOffset: 0, repeat: "MONTHLY" },
  ], otherFlows: [], assumptionSource: "Owner estimate v1", ...patch,
});
const capacity = { seats: 20, openHoursPerDay: "10", averageDiningMinutes: 60, guestsPerTransaction: "2.5" };

test("plans saved before the capacity fields normalise exactly as before (request hashes unchanged)", () => {
  const normalized = normalizeRestaurantLaunchInput(input());
  for (const key of ["seats", "openHoursPerDay", "averageDiningMinutes", "guestsPerTransaction"]) assert.equal(key in normalized, false, key);
  const withNulls = normalizeRestaurantLaunchInput(input({ seats: null, openHoursPerDay: null, averageDiningMinutes: null, guestsPerTransaction: null }));
  assert.deepEqual(withNulls, normalized);
  assert.deepEqual(normalizeRestaurantLaunchInput(input(capacity)).guestsPerTransaction, "2.5");
  for (const bad of [{ seats: 0 }, { openHoursPerDay: "24.01" }, { openHoursPerDay: "" }, { averageDiningMinutes: 4 }, { guestsPerTransaction: "0" }, { guestsPerTransaction: "1.234" }])
    assert.throws(() => normalizeRestaurantLaunchInput(input(bad)), /RESTAURANT_LAUNCH_INVALID_INPUT/, JSON.stringify(bad));
});

test("break-even, operating profit and payback use exact minor units", () => {
  const { economics, months } = calculateRestaurantLaunchProjection(input(capacity));
  assert.ok(economics);
  assert.equal(economics.contributionMarginPercent, "60.00");
  assert.equal(economics.openingMonthFixedCosts, "3000.00");
  assert.equal(economics.breakEvenSalesPerMonth, "5000.00");
  assert.equal(economics.breakEvenTransactionsPerDay, 3);
  assert.equal(months[0].operatingProfit, "9000.00");
  assert.equal(economics.firstMonthOperatingProfit, "9000.00");
  assert.equal(economics.paybackBasis, "ONE_TIME_COSTS");
  assert.equal(economics.paybackAmount, "10000.00");
  assert.equal(economics.paybackStatus, "WITHIN_HORIZON");
  assert.equal(economics.paybackMonth, 2);
  assert.equal(economics.status, "COMPLETE");
});

test("seat capacity and utilisation flag plans the room cannot serve", () => {
  const ok = calculateRestaurantLaunchProjection(input(capacity)).economics!;
  assert.equal(ok.seatTurnsPerDay, "10.00");
  assert.equal(ok.guestCapacityPerDay, "200.00");
  assert.equal(ok.openingUtilisationPercent, "12.50");
  assert.equal(ok.breakEvenUtilisationPercent, "3.75");
  assert.equal(ok.capacityStatus, "WITHIN_CAPACITY");
  const growing = calculateRestaurantLaunchProjection(input({ ...capacity, transactionsPerDay: 70, monthlyGrowthPercent: "20" })).economics!;
  assert.equal(growing.openingUtilisationPercent, "87.50");
  assert.equal(growing.peakUtilisationPercent, "126.00");
  assert.equal(growing.capacityStatus, "OVER_CAPACITY");
  const tiny = calculateRestaurantLaunchProjection(input({ seats: 1, openHoursPerDay: "1", averageDiningMinutes: 60, guestsPerTransaction: "1" })).economics!;
  assert.equal(tiny.capacityStatus, "BREAK_EVEN_OVER_CAPACITY");
});

test("unknown inputs stay unknown with a reason instead of becoming zero", () => {
  const e = calculateRestaurantLaunchProjection(input({ variableCostPercent: null, monthlyCostsReviewed: false })).economics!;
  assert.equal(e.breakEvenSalesPerMonth, null);
  assert.equal(e.capacityStatus, "UNKNOWN");
  assert.equal(e.status, "INCOMPLETE");
  assert.deepEqual(e.reasons, ["CAPACITY_ASSUMPTIONS_INCOMPLETE", "CASH_FLOW_INCOMPLETE", "MONTHLY_COSTS_UNKNOWN", "VARIABLE_COST_RATE_UNKNOWN"]);
  const loss = calculateRestaurantLaunchProjection(input({ variableCostPercent: "100" })).economics!;
  assert.ok(loss.reasons.includes("NO_CONTRIBUTION_MARGIN"));
  assert.equal(loss.paybackStatus, "NOT_WITHIN_HORIZON");
  const noCosts = calculateRestaurantLaunchProjection(input({ costs: [{ label: "Rent", amount: "3000.00", source: "Lease", monthOffset: 0, repeat: "MONTHLY" }] })).economics!;
  assert.equal(noCosts.paybackBasis, "INITIAL_INVESTMENT");
  assert.equal(noCosts.paybackAmount, "20000.00");
});

test("actual figures become reviewable suggestions, never invented values", () => {
  const s = suggestLaunchInputFromActuals({ periodDays: 30, salesDays: 25, orders: 500, revenueMinor: 6_250_000n, costOfSalesMinor: 2_500_000n,
    paidChecks: 400, guests: 1000, avgTableMinutes: 47.6, activeSeats: 40 });
  assert.deepEqual(s, { averageTicket: "125.00", transactionsPerDay: 20, openDaysPerMonth: 25, variableCostPercent: "40.00",
    seats: 40, averageDiningMinutes: 48, guestsPerTransaction: "2.50", reasons: [] });
  const none = suggestLaunchInputFromActuals({ periodDays: 30, salesDays: 0, orders: 0, revenueMinor: 0n, costOfSalesMinor: null,
    paidChecks: 0, guests: 0, avgTableMinutes: null, activeSeats: 0 });
  assert.deepEqual([none.averageTicket, none.transactionsPerDay, none.variableCostPercent, none.seats, none.guestsPerTransaction], [null, null, null, null, null]);
  assert.deepEqual(none.reasons, ["COST_OF_SALES_INCOMPLETE", "NO_ACTIVE_TABLES", "NO_DINE_IN_CHECKS", "NO_PAID_SALES_IN_PERIOD"]);
  // The output is always a valid planner input.
  assert.doesNotThrow(() => normalizeRestaurantLaunchInput(input({ ...s, reasons: undefined })));
});

test("the workbook and PDF summary carry the economics with their limits", () => {
  const wb = XLSX.read(buildRestaurantLaunchWorkbook({ input: input(capacity), planTitle: "Open", scenarioTitle: "Base", currency: "THB", language: "en" }), { type: "buffer" });
  assert.ok(wb.SheetNames.includes("Break-even & payback"));
  const rows = XLSX.utils.sheet_to_json(wb.Sheets["Break-even & payback"], { header: 1 });
  assert.ok(rows.some((r: any) => r[0] === "Break-even sales per month" && r[1] === "5000.00"));
  const doc = buildRestaurantLaunchReportDoc({ input: input(capacity), planTitle: "Open", scenarioTitle: "Base", currency: "THB", language: "th" });
  assert.match(doc.meta.map(m => m.value).join(" "), /ไม่ใช่ผลจริงหรือคำแนะนำทางการเงิน/);
  assert.equal(doc.sheets[1].rows.length, 3);
});

test("baseline service is read-only, branch-scoped and gated like the planner", () => {
  const service = read("apps/web/lib/bms/restaurantPlanningBaseline.ts");
  assert.match(service, /allowedLocationIdsForUser\(tenantId, actorId\)/);
  assert.match(service, /\$6::uuid\[\] IS NULL OR l\.id = ANY\(\$6::uuid\[\]\)/);
  assert.match(service, /getProfitSummary\(tenantId, range\.from, range\.to, row\.id\)/);
  assert.equal(/\b(INSERT|UPDATE|DELETE)\s/i.test(service), false);
  const resolver = read("apps/web/graphql/bmsRestaurantLaunchPlans.ts");
  const block = resolver.slice(resolver.indexOf("async bmsRestaurantPlanningBaseline"), resolver.indexOf("async bmsPreviewRestaurantLaunchScenario"));
  assert.ok(block.length > 50);
  assert.match(block, /requirePermission\(ctx, "product\.view"\)/);
  assert.match(block, /requirePermission\(ctx, "report\.view"\)/);
  const route = read("apps/web/app/api/bms/restaurant-planning/workbook/route.ts");
  assert.match(route, /body\.format === "pdf"/);
  assert.match(route, /"Cache-Control": "private, no-store"/);
});

test("tables left open for days are flagged, never suggested as dining time", () => {
  const s = suggestLaunchInputFromActuals({ periodDays: 30, salesDays: 25, orders: 500, revenueMinor: 6_250_000n, costOfSalesMinor: 2_500_000n,
    paidChecks: 400, guests: 1000, avgTableMinutes: 13694, activeSeats: 40 });
  assert.equal(s.averageDiningMinutes, null);
  assert.deepEqual(s.reasons, ["DINING_TIME_IMPLAUSIBLE"]);
});

test("every code the planner emits has Thai and English wording", () => {
  const code = strip(readFileSync(new URL("../apps/web/lib/bms/restaurantLaunchPlanning.ts", import.meta.url), "utf8"));
  const codes = new Set([...code.matchAll(/reasons\.add\("([A-Z_]+)"\)/g)].map(m => m[1]));
  for (const [field, prefix] of [["runwayStatus", ""], ["capacityStatus", ""], ["paybackBasis", ""], ["paybackStatus", "PAYBACK_"]])
    for (const m of (new RegExp(`${field}: ([^;]+);`).exec(code)?.[1] ?? "").matchAll(/"([A-Z_]+)"/g)) codes.add(prefix + m[1]);
  assert.ok(codes.size > 25, `found only ${codes.size} codes`);
  for (const c of codes) {
    assert.match(launchLabel(c, "th"), /[\u0E00-\u0E7F]/, `${c} has no Thai wording`);
    assert.notEqual(launchLabel(c, "en"), c, `${c} has no English wording`);
  }
});

test("a failed planner export explains the cause instead of a protocol code", () => {
  const t = createUiTranslator("en");
  for (const status of [400, 401, 403, 404, 409, 413, 500, 502]) {
    const text = operatorMessage(new Error(planningExportFailureCode(status)), t, "read");
    assert.doesNotMatch(text, /[A-Z]{3,}_[A-Z]|operator_message/, `HTTP ${status} shows a code: ${text}`);
  }
});
