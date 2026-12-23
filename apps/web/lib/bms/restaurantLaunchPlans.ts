import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import { getClient } from "@/lib/db";
import { beginTenantTx } from "./tenant";
import { calculateRestaurantLaunchProjection, normalizeRestaurantLaunchInput } from "./restaurantLaunchPlanning";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const title = (value: unknown, min: number, max: number) => {
  if (typeof value !== "string" || value.trim().length < min || value.trim().length > max) throw new Error("RESTAURANT_LAUNCH_INVALID_INPUT");
  return value.trim();
};

async function permittedLocations(client: PoolClient, tenantId: string, actorId: string): Promise<string[]> {
  const rows = await client.query<{ location_id: string }>(
    "SELECT location_id FROM bms_user_allowed_locations WHERE tenant_id=$1 AND user_id=$2 ORDER BY location_id", [tenantId, actorId]);
  return rows.rows.map(row => row.location_id);
}

async function assertLocation(client: PoolClient, tenantId: string, actorId: string, locationId: string | null, allowed: string[]) {
  if (locationId != null && !UUID.test(locationId)) throw new Error("RESTAURANT_LAUNCH_INVALID_INPUT");
  if (allowed.length && (locationId == null || !allowed.includes(locationId))) throw new Error("RESTAURANT_LAUNCH_BRANCH_FORBIDDEN");
  if (locationId != null) {
    const found = await client.query("SELECT 1 FROM bms_locations WHERE tenant_id=$1 AND id=$2 AND active", [tenantId, locationId]);
    if (!found.rowCount) throw new Error("RESTAURANT_LAUNCH_BRANCH_NOT_FOUND");
  }
  void actorId;
}

function asJson(value: unknown) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

// The API declares these as String; a pg Date would otherwise be serialised as epoch milliseconds.
const iso = (value: Date | string) => new Date(value).toISOString();

export async function previewRestaurantLaunchScenario(input: unknown) {
  try {
    const normalized = normalizeRestaurantLaunchInput(input);
    return { status: "OK", input: normalized, projection: calculateRestaurantLaunchProjection(normalized) };
  } catch (error) {
    if (error instanceof Error && error.message === "RESTAURANT_LAUNCH_INVALID_INPUT") return { status: "INVALID_INPUT", input: null, projection: null };
    throw error;
  }
}

export async function saveRestaurantLaunchScenario(args: {
  tenantId: string; actorId: string; planId?: string | null; scenarioId?: string | null; locationId?: string | null;
  planTitle: string; scenarioTitle: string; expectedVersion: number; requestId: string; input: unknown; confirmed: boolean;
}) {
  if (args.confirmed !== true || !UUID.test(args.requestId) || !Number.isSafeInteger(args.expectedVersion) || args.expectedVersion < 0
    || (args.planId != null && !UUID.test(args.planId)) || (args.scenarioId != null && !UUID.test(args.scenarioId))) {
    return { status: "CONFIRMATION_REQUIRED", planId: null, scenarioId: null, version: null, replayed: false };
  }
  let normalized;
  try { normalized = normalizeRestaurantLaunchInput(args.input); }
  catch (error) {
    if (error instanceof Error && error.message === "RESTAURANT_LAUNCH_INVALID_INPUT") return { status: "INVALID_INPUT", planId: null, scenarioId: null, version: null, replayed: false };
    throw error;
  }
  const planTitle = title(args.planTitle, 3, 120), scenarioTitle = title(args.scenarioTitle, 2, 80);
  if ((args.planId == null && args.scenarioId != null) || (args.planId == null && args.expectedVersion !== 0)
    || (args.scenarioId == null && args.expectedVersion !== 0)) {
    return { status: "VERSION_CONFLICT", planId: null, scenarioId: null, version: null, replayed: false };
  }
  const locationId = args.locationId ?? null;
  const inputHash = hash({ planId: args.planId ?? null, scenarioId: args.scenarioId ?? null, locationId, planTitle, scenarioTitle,
    expectedVersion: args.expectedVersion, input: normalized });
  const client = await getClient();
  try {
    await beginTenantTx(client, args.tenantId, { editorId: args.actorId });
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 1743))", [JSON.stringify([args.tenantId, args.requestId])]);
    // No row lock: bms_app may only SELECT/INSERT this append-only table, and the advisory lock
    // above already serialises retries of the same request.
    const previous = await client.query<any>(`SELECT payload_hash,plan_id,scenario_id,version FROM bms_restaurant_launch_requests
      WHERE tenant_id=$1 AND request_id=$2`, [args.tenantId, args.requestId]);
    if (previous.rows[0]) {
      if (previous.rows[0].payload_hash !== inputHash) throw new Error("RESTAURANT_LAUNCH_IDEMPOTENCY_CONFLICT");
      await client.query("COMMIT");
      return { status: "SAVED", planId: previous.rows[0].plan_id, scenarioId: previous.rows[0].scenario_id,
        version: Number(previous.rows[0].version), replayed: true };
    }

    const allowed = await permittedLocations(client, args.tenantId, args.actorId);
    await assertLocation(client, args.tenantId, args.actorId, locationId, allowed);
    const currencyRow = await client.query<{ currency: string | null }>("SELECT currency FROM bms_store_profile WHERE tenant_id=$1", [args.tenantId]);
    const currency = currencyRow.rows[0]?.currency?.toUpperCase() ?? null;
    if (!currency || !/^[A-Z]{3}$/.test(currency)) throw new Error("RESTAURANT_LAUNCH_CURRENCY_NOT_CONFIGURED");
    const projection = calculateRestaurantLaunchProjection(normalized);
    let planId = args.planId ?? null;
    let scenarioId = args.scenarioId ?? null;
    let version = 1;
    let previousPlanTitle: string | null = null;
    if (planId == null) {
      const plan = await client.query<{ id: string }>(`INSERT INTO bms_restaurant_launch_plans
        (tenant_id,location_id,title,created_by) VALUES($1,$2,$3,$4) RETURNING id`,
      [args.tenantId, locationId, planTitle, args.actorId]);
      planId = plan.rows[0].id;
    } else {
      const foundPlan = await client.query<any>(`SELECT id,location_id,title,archived_at FROM bms_restaurant_launch_plans
        WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [args.tenantId, planId]);
      const plan = foundPlan.rows[0];
      if (!plan || plan.archived_at) throw new Error("RESTAURANT_LAUNCH_PLAN_NOT_FOUND");
      if ((plan.location_id ?? null) !== locationId) throw new Error("RESTAURANT_LAUNCH_BRANCH_CONFLICT");
      previousPlanTitle = plan.title;
      if (plan.title !== planTitle) await client.query("UPDATE bms_restaurant_launch_plans SET title=$3,updated_at=now() WHERE tenant_id=$1 AND id=$2", [args.tenantId, planId, planTitle]);
    }
    if (scenarioId == null) {
      const created = await client.query<{ id: string }>(`INSERT INTO bms_restaurant_launch_scenarios
        (tenant_id,plan_id,title,created_by) VALUES($1,$2,$3,$4) RETURNING id`, [args.tenantId, planId, scenarioTitle, args.actorId]);
      scenarioId = created.rows[0].id;
    } else {
      const found = await client.query<any>(`SELECT id,plan_id,title,current_version,archived_at FROM bms_restaurant_launch_scenarios
        WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [args.tenantId, scenarioId]);
      const scenario = found.rows[0];
      if (!scenario || scenario.archived_at || scenario.plan_id !== planId) throw new Error("RESTAURANT_LAUNCH_SCENARIO_NOT_FOUND");
      if (Number(scenario.current_version) !== args.expectedVersion) {
        await client.query("ROLLBACK");
        return { status: "VERSION_CONFLICT", planId, scenarioId, version: Number(scenario.current_version), replayed: false };
      }
      version = Number(scenario.current_version) + 1;
      await client.query(`UPDATE bms_restaurant_launch_scenarios SET title=$3,current_version=$4,updated_at=now()
        WHERE tenant_id=$1 AND id=$2`, [args.tenantId, scenarioId, scenarioTitle, version]);
    }
    await client.query(`INSERT INTO bms_restaurant_launch_scenario_versions
      (tenant_id,scenario_id,version,currency,input_snapshot,projection_snapshot,created_by)
      VALUES($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7)`,
    [args.tenantId, scenarioId, version, currency, JSON.stringify(normalized), JSON.stringify(projection), args.actorId]);
    if (args.scenarioId == null) await client.query(`UPDATE bms_restaurant_launch_scenarios SET current_version=1 WHERE tenant_id=$1 AND id=$2`, [args.tenantId, scenarioId]);
    await client.query(`INSERT INTO bms_restaurant_launch_requests(tenant_id,request_id,payload_hash,plan_id,scenario_id,version)
      VALUES($1,$2,$3,$4,$5,$6)`, [args.tenantId, args.requestId, inputHash, planId, scenarioId, version]);
    await client.query(`INSERT INTO bms_audit_log(tenant_id,actor,action,target,meta) VALUES($1,$2,'restaurant.launch_plan_saved',$3,$4::jsonb)`,
      [args.tenantId, args.actorId, scenarioId, JSON.stringify({ planId, version, planTitleChanged: previousPlanTitle != null && previousPlanTitle !== planTitle })]);
    await client.query("COMMIT");
    return { status: "SAVED", planId, scenarioId, version, replayed: false };
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch {}
    throw error;
  } finally { client.release(); }
}

export async function listRestaurantLaunchPlans(tenantId: string, actorId: string, locationId?: string | null) {
  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId);
    const allowed = await permittedLocations(client, tenantId, actorId);
    if (allowed.length && locationId != null && !allowed.includes(locationId)) throw new Error("RESTAURANT_LAUNCH_BRANCH_FORBIDDEN");
    const filter = locationId ? "AND p.location_id=$2" : allowed.length ? "AND p.location_id=ANY($2::uuid[])" : "";
    const params = locationId ? [tenantId, locationId] : allowed.length ? [tenantId, allowed] : [tenantId];
    const plans = await client.query<any>(`SELECT p.id,p.location_id,p.title,p.created_at,p.updated_at,
        s.id scenario_id,s.title scenario_title,s.current_version,v.currency,v.input_snapshot,v.projection_snapshot,v.created_at version_created_at
      FROM (SELECT * FROM bms_restaurant_launch_plans p WHERE p.tenant_id=$1 AND p.archived_at IS NULL ${filter}
        ORDER BY p.updated_at DESC,p.id LIMIT 100) p
      LEFT JOIN bms_restaurant_launch_scenarios s ON s.tenant_id=p.tenant_id AND s.plan_id=p.id AND s.archived_at IS NULL
      LEFT JOIN bms_restaurant_launch_scenario_versions v ON v.tenant_id=s.tenant_id AND v.scenario_id=s.id AND v.version=s.current_version
      ORDER BY p.updated_at DESC,p.id,s.updated_at DESC,s.id`, params);
    await client.query("COMMIT");
    const mapped = new Map<string, any>();
    for (const row of plans.rows) {
      let plan = mapped.get(row.id);
      if (!plan) { plan = { id: row.id, locationId: row.location_id, title: row.title, createdAt: iso(row.created_at),
        updatedAt: iso(row.updated_at), scenarios: [] }; mapped.set(row.id, plan); }
      if (row.scenario_id) plan.scenarios.push({ id: row.scenario_id, title: row.scenario_title, currentVersion: Number(row.current_version),
        currency: row.currency, input: asJson(row.input_snapshot), projection: asJson(row.projection_snapshot), updatedAt: iso(row.version_created_at) });
    }
    return [...mapped.values()];
  } catch (error) { try { await client.query("ROLLBACK"); } catch {} throw error; }
  finally { client.release(); }
}

export async function listRestaurantLaunchScenarioHistory(tenantId: string, actorId: string, scenarioId: string) {
  if (!UUID.test(scenarioId)) throw new Error("RESTAURANT_LAUNCH_INVALID_INPUT");
  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId);
    const allowed = await permittedLocations(client, tenantId, actorId);
    const rows = await client.query<any>(`SELECT v.id,v.scenario_id,v.version,v.currency,v.input_snapshot,v.projection_snapshot,v.created_by,v.created_at
      FROM bms_restaurant_launch_scenario_versions v JOIN bms_restaurant_launch_scenarios s
        ON s.tenant_id=v.tenant_id AND s.id=v.scenario_id
      JOIN bms_restaurant_launch_plans p ON p.tenant_id=s.tenant_id AND p.id=s.plan_id
      WHERE v.tenant_id=$1 AND s.id=$2 AND ($3::uuid[] IS NULL OR p.location_id=ANY($3::uuid[]))
      ORDER BY v.version DESC LIMIT 50`, [tenantId, scenarioId, allowed.length ? allowed : null]);
    await client.query("COMMIT");
    return rows.rows.map(row => ({ id: row.id, scenarioId: row.scenario_id, version: Number(row.version), currency: row.currency,
      input: asJson(row.input_snapshot), projection: asJson(row.projection_snapshot), createdBy: row.created_by, createdAt: iso(row.created_at) }));
  } catch (error) { try { await client.query("ROLLBACK"); } catch {} throw error; }
  finally { client.release(); }
}
