import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { getClient, query } from "../apps/web/lib/db.ts";
import { beginTenantTx } from "../apps/web/lib/bms/tenant.ts";
import { saveRestaurantLaunchScenario, listRestaurantLaunchPlans, listRestaurantLaunchScenarioHistory } from "../apps/web/lib/bms/restaurantLaunchPlans.ts";
import { withCostingFixture, withAuditFailure, assertCostingTestDatabase } from "./testing/restaurantCostingFixture.mts";

async function applyLaunchMigration() {
  await assertCostingTestDatabase();
  const sql = readFileSync(new URL("../db/migrations/10.173__bms_restaurant_launch_planning.sql", import.meta.url), "utf8");
  const client = await getClient();
  try { await client.query(sql); await client.query(sql); }
  finally { client.release(); }
}

const input = {
  startMonth: "2027-01", horizonMonths: 2, initialInvestment: "20000.00", workingCapitalTarget: "5000.00",
  averageTicket: "100.00", transactionsPerDay: 10, openDaysPerMonth: 20, monthlyGrowthPercent: "0", variableCostPercent: "40",
  oneTimeCostsReviewed: true, monthlyCostsReviewed: true,
  costs: [{ label: "Equipment", amount: "10000.00", source: "FAKE supplier quote", monthOffset: 0, repeat: "ONCE" }],
  otherFlows: [], assumptionSource: "FAKE owner estimate",
};

test("restaurant launch migration is idempotent and planning versions, RLS, branch scope and audit are enforced", async () => {
  await applyLaunchMigration();
  await withCostingFixture(async fixture => {
    const args = { tenantId: fixture.tenant, actorId: fixture.actor, locationId: fixture.location,
      planTitle: "FAKE opening plan", scenarioTitle: "Base", expectedVersion: 0, requestId: randomUUID(), input, confirmed: true };
    const saved = await saveRestaurantLaunchScenario(args);
    assert.equal(saved.status, "SAVED");
    assert.equal(saved.version, 1);
    const replay = await saveRestaurantLaunchScenario(args);
    assert.equal(replay.status, "SAVED");
    assert.equal(replay.replayed, true);
    const plans = await listRestaurantLaunchPlans(fixture.tenant, fixture.actor, fixture.location);
    assert.equal(plans.length, 1);
    assert.equal(plans[0].scenarios[0].projection.months[0].netCashFlow, "2000.00");
    const history = await listRestaurantLaunchScenarioHistory(fixture.tenant, fixture.actor, saved.scenarioId!);
    assert.equal(history.length, 1);
    assert.equal(history[0].version, 1);
    // String fields must be ISO text, never a pg Date (which GraphQL would send as epoch milliseconds).
    for (const at of [history[0].createdAt, plans[0].createdAt, plans[0].updatedAt, plans[0].scenarios[0].updatedAt])
      assert.match(String(at), /^\d{4}-\d{2}-\d{2}T/);

    const conflict = await saveRestaurantLaunchScenario({ ...args, scenarioId: saved.scenarioId, planId: saved.planId, expectedVersion: 0, requestId: randomUUID() });
    assert.equal(conflict.status, "VERSION_CONFLICT");

    await query("INSERT INTO bms_user_allowed_locations(tenant_id,user_id,location_id) VALUES($1,$2,$3)",
      [fixture.tenant, fixture.actor, fixture.locations[1]]);
    await assert.rejects(saveRestaurantLaunchScenario({ ...args, requestId: randomUUID(), planTitle: "FAKE denied plan" }), /RESTAURANT_LAUNCH_BRANCH_FORBIDDEN/);

    await withAuditFailure(fixture.tenant, "restaurant.launch_plan_saved", async () => {
      await assert.rejects(saveRestaurantLaunchScenario({ ...args, locationId: fixture.locations[1], requestId: randomUUID(), planTitle: "FAKE rollback plan" }), /TEST_COST_AUDIT_FAILURE/);
    });
    const remaining = await query("SELECT count(*)::int AS n FROM bms_restaurant_launch_plans WHERE tenant_id=$1", [fixture.tenant]);
    assert.equal(remaining.rows[0].n, 1);

    const otherTenant = randomUUID();
    const client = await getClient();
    try {
      await beginTenantTx(client, otherTenant);
      const visible = await client.query("SELECT count(*)::int AS n FROM bms_restaurant_launch_plans WHERE tenant_id=$1", [fixture.tenant]);
      assert.equal(visible.rows[0].n, 0);
      await client.query("COMMIT");
    } catch (error) { try { await client.query("ROLLBACK"); } catch {} throw error; }
    finally { client.release(); }
  });
});
