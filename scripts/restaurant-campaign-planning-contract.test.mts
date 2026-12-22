import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { normalizeRetentionCampaignPlan, resolveRetentionCampaignSegments, resolveRetentionCampaignTiers } from "../apps/web/lib/bms/retentionCampaignPlanning.ts";
import { buildRestaurantLaunchWorkbook } from "../apps/web/lib/bms/restaurantLaunchWorkbook.ts";
import { calculatePricePlan, normalizePricePlan } from "../apps/web/lib/bms/restaurantPricePlanning.ts";
import { readFileSync } from "node:fs";

const requireWeb = createRequire(new URL("../apps/web/package.json", import.meta.url));
const XLSX = requireWeb("xlsx");

test("campaign budget remains exact minor units and approved windows require timezone-aware instants", () => {
  const plan = normalizeRetentionCampaignPlan({ plannedBudget: "1234.56", scheduledStartAt: "2027-02-01T09:00:00+07:00",
    scheduledEndAt: "2027-02-02T18:00:00+07:00", plannedChannels: ["LINE", "IN_STORE"], targetSegments: ["ACTIVE"] });
  assert.equal(plan.plannedBudgetMinor, "123456");
  assert.equal(plan.scheduledStartAt, "2027-02-01T02:00:00.000Z");
  assert.equal(plan.scheduledEndAt, "2027-02-02T11:00:00.000Z");
  assert.deepEqual(plan.plannedChannels, ["LINE", "IN_STORE"]);
});

test("campaign metadata rejects precision, reversed schedules, duplicate segments and guessed channels", () => {
  assert.throws(() => normalizeRetentionCampaignPlan({ plannedBudget: "1.001" }));
  assert.throws(() => normalizeRetentionCampaignPlan({ scheduledStartAt: "2027-02-02T00:00:00Z", scheduledEndAt: "2027-02-01T00:00:00Z" }));
  assert.throws(() => normalizeRetentionCampaignPlan({ targetSegments: ["ACTIVE", "ACTIVE"] }));
  assert.throws(() => normalizeRetentionCampaignPlan({ plannedChannels: ["FACEBOOK"] }));
  assert.throws(() => normalizeRetentionCampaignPlan({ scheduledStartAt: "2027-02-01T09:00" }));
});

test("campaign targeting resolves only segments observed for the current tenant period", () => {
  assert.deepEqual(resolveRetentionCampaignSegments(null, ["AT_RISK", "LOYAL"]), { selected: ["AT_RISK", "LOYAL"], invalid: [] });
  assert.deepEqual(resolveRetentionCampaignSegments(["LOYAL", "GUESSED"], ["AT_RISK", "LOYAL"]), { selected: ["LOYAL"], invalid: ["GUESSED"] });
});

test("campaign planning links tenant-side loyalty tiers and existing promotion references without changing them", () => {
  const couponId = "11111111-1111-4111-8111-111111111111";
  const promotionId = "9223372036854775807";
  const plan = normalizeRetentionCampaignPlan({ targetMembershipTierIds: [couponId], linkedCouponId: couponId,
    linkedPromotionIds: [promotionId], plannedChannels: ["LINE"] });
  assert.deepEqual(plan.targetMembershipTierIds, [couponId]);
  assert.equal(plan.linkedCouponId, couponId);
  assert.deepEqual(plan.linkedPromotionIds, [promotionId]);
  assert.deepEqual(resolveRetentionCampaignTiers([couponId, promotionId], [couponId]), { selected: [couponId], invalid: [promotionId] });
  assert.throws(() => normalizeRetentionCampaignPlan({ linkedPromotionIds: [promotionId, promotionId] }));
  assert.throws(() => normalizeRetentionCampaignPlan({ linkedPromotionIds: ["9223372036854775808"] }));
});

test("restaurant opening workbook includes bilingual inputs and exact server-calculated cash results", () => {
  const input = { startMonth: "2027-01", horizonMonths: 2, initialInvestment: "20000.00", workingCapitalTarget: "5000.00",
    averageTicket: "100.00", transactionsPerDay: 10, openDaysPerMonth: 20, monthlyGrowthPercent: "0", variableCostPercent: "40",
    oneTimeCostsReviewed: true, monthlyCostsReviewed: true,
    costs: [{ label: "Equipment", amount: "10000.00", source: "Supplier quote", monthOffset: 0, repeat: "ONCE" }],
    otherFlows: [], assumptionSource: "Owner estimate" };
  const buffer = buildRestaurantLaunchWorkbook({ input, planTitle: "Opening", scenarioTitle: "Base", currency: "THB", language: "en" });
  const workbook = XLSX.read(buffer, { type: "buffer" });
  assert.ok(workbook.SheetNames.includes("Server cash flow"));
  assert.ok(workbook.SheetNames.includes("Menu cost calculator"));
  assert.ok(workbook.SheetNames.includes("Opening form"));
  const cash = workbook.Sheets["Server cash flow"];
  assert.equal(cash.A9.v, "2027-01");
  assert.equal(cash.B9.v, "20000.00");
  assert.equal(cash.H9.v, "2000.00");
  const calculator = workbook.Sheets["Menu cost calculator"];
  assert.match(calculator.P5.f, /SUM\(B5:E5\)/);
  assert.match(calculator.U5.f, /R5-S5-T5/);
});

test("menu workbook server results match BMS recipe Price Plan values without changing numeric money into new amounts", () => {
  const plan = normalizePricePlan({ recipeId: "33333333-3333-4333-8333-333333333333", assumptionSource: "reviewed labor and energy",
    dailyFixedCost: 100, dailyTargetProfit: 20, scenarios: [{ label: "Base", price: 100, vatMode: "NONE", vatPercent: 0,
      gpPercent: 0, gpBasis: "NET_REVENUE", extraUnitCost: 5, expectedDailyUnits: 3, targetMarginPercent: 20 }] });
  const [server] = calculatePricePlan(plan, 20);
  const buffer = buildRestaurantLaunchWorkbook({ input: { startMonth: "2027-01", horizonMonths: 1, initialInvestment: null,
      workingCapitalTarget: null, averageTicket: null, transactionsPerDay: null, openDaysPerMonth: null, monthlyGrowthPercent: null,
      variableCostPercent: null, oneTimeCostsReviewed: false, monthlyCostsReviewed: false, costs: [], otherFlows: [], assumptionSource: "Unknown" },
    currency: "THB", language: "en", menuResult: { input: plan, result: { estimate: { recipeId: plan.recipeId, recipeVersion: 4,
      calculatedAt: "2027-01-01T00:00:00.000Z", status: "COMPLETE", totalUnitCost: 20, costBasis: "CATALOG" }, scenarios: [server] } } });
  const workbook = XLSX.read(buffer, { type: "buffer" });
  assert.ok(workbook.SheetNames.includes("BMS menu results"));
  const sheet = workbook.Sheets["BMS menu results"];
  assert.equal(sheet.J9.v, "100.00");
  assert.equal(sheet.O9.v, "75.00");
  assert.equal(sheet.Q9.v, server.breakEvenUnits);
  assert.equal(sheet.T9.v, "125.00");
  assert.equal(sheet.U9.v, "31.25");
});

test("campaign and workbook contracts preserve consent, plan-only channels and tenant authorization", () => {
  const service = readFileSync(new URL("../apps/web/lib/bms/retentionCampaigns.ts", import.meta.url), "utf8");
  const route = readFileSync(new URL("../apps/web/app/api/bms/restaurant-planning/workbook/route.ts", import.meta.url), "utf8");
  const migration = readFileSync(new URL("../db/migrations/10.173__bms_restaurant_launch_planning.sql", import.meta.url), "utf8");
  const ui = readFileSync(new URL("../apps/web/app/(admin)/admin/retention-campaigns/page.tsx", import.meta.url), "utf8");
  assert.match(service, /consent_status !== "GRANTED"/);
  assert.match(service, /OUTSIDE_SCHEDULE/);
  assert.match(service, /channel: "line"/);
  assert.match(service, /target_membership_tier_ids/);
  assert.match(service, /linked_coupon_id/);
  assert.match(service, /linked_promotion_ids/);
  assert.match(service, /memberMatchesTargetTier/);
  assert.match(ui, /no other channel is called/);
  assert.match(route, /authorizeAdminRoute\("report\.view"\)/);
  assert.match(route, /authorizeAdminRoute\("product\.view"\)/);
  assert.match(route, /userCanAccessLocation/);
  assert.match(migration, /planned_budget_minor NUMERIC/);
  assert.match(migration, /linked_promotion_ids BIGINT\[\]/);
  assert.match(migration, /planned_channels <@ ARRAY\['LINE','IN_STORE','PUBLIC_STOREFRONT'\]/);
  assert.match(migration, /NULLIF\(current_setting/);
});
