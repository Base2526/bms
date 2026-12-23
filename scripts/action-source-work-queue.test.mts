import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { buildSchema, parse, validate } from "../apps/web/node_modules/graphql/index.js";
import { listActionSourceWorkQueue, transitionAction } from "../apps/web/lib/bms/actionCenter.ts";
import { loadWithStubs } from "./testing/webhookHarness.mts";

const tenant = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const branchA = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
const branchB = "cccccccc-cccc-cccc-cccc-cccccccccccc";
const action = "dddddddd-dddd-dddd-dddd-dddddddddddd";
const pool = (globalThis as any).__bmsPostgresPool;

test("source queue UI query validates against the exported schema", () => {
  const source = readFileSync(new URL("../apps/web/components/dashboard/SourceActionQueue.tsx", import.meta.url), "utf8");
  const query = source.match(/export const Q_SOURCE_ACTION_QUEUE = gql`([\s\S]*?)`/)?.[1];
  assert.ok(query);
  const schema = buildSchema(readFileSync(new URL("../schema.graphql", import.meta.url), "utf8"));
  assert.deepEqual(validate(schema, parse(query)), []);
  assert.match(source, /dueBefore, offset: \(page - 1\) \* 20/);
});

test("source queue filters every read by the server-approved branch and source permissions", async () => {
  const originalConnect = pool.connect;
  const calls: Array<{ sql: string; args: unknown[] }> = [];
  pool.connect = async () => ({ release() {}, async query(sql: string, args: unknown[] = []) {
    calls.push({ sql, args });
    if (sql.includes("AS total_count")) return { rows: [{ total_count: 1, pending_count: 1 }], rowCount: 1 };
    if (sql.includes("SELECT a.*,u.name")) return { rows: [{ id: action, title: "FAKE", title_en: "FAKE",
      evidence: {}, expected_impact: "FAKE", expected_impact_en: "FAKE", confidence: 1,
      status: "NEW", source_type: "PAYMENT_SLIP", source_id: action, source_location_id: branchA }], rowCount: 1 };
    if (sql.includes("SELECT DISTINCT a.owner_id")) return { rows: [], rowCount: 0 };
    return { rows: [], rowCount: 1 };
  } });
  try {
    const result = await listActionSourceWorkQueue({ tenantId: tenant, allowedLocationIds: [branchA],
      allowedSourceTypes: ["PAYMENT_SLIP"], group: "NEW", locationId: branchA, dueBefore: "2026-12-14" });
    assert.equal(result.totalCount, 1);
    assert.equal(result.pendingCount, 1);
    assert.equal(result.items[0].sourceLocationId, branchA);
    for (const call of calls.filter(call => call.sql.includes("FROM bms_action_source_items s"))) {
      assert.match(call.sql, /s\.location_id=ANY\(\$2::uuid\[\]\)/);
      assert.match(call.sql, /s\.source_type=ANY\(\$3::text\[\]\)/);
      assert.deepEqual(call.args[1], [branchA]);
      assert.deepEqual(call.args[2], ["PAYMENT_SLIP"]);
    }
    assert.match(calls.find(call => call.sql.includes("SELECT a.*,u.name"))!.sql, /a\.due_at/);
    calls.length = 0;
    await assert.rejects(listActionSourceWorkQueue({ tenantId: tenant, allowedLocationIds: [branchA],
      allowedSourceTypes: ["PAYMENT_SLIP"], locationId: branchB }), /BRANCH_FORBIDDEN/);
    await assert.rejects(listActionSourceWorkQueue({ tenantId: tenant, allowedLocationIds: [branchA],
      allowedSourceTypes: ["PAYMENT_SLIP"], dueBefore: "2026-02-31" }), /INVALID_ACTION_FILTER/);
    assert.equal(calls.length, 0);
  } finally { pool.connect = originalConnect; }
});

test("a branch-restricted action transition rolls back before action, event or audit writes", async () => {
  const originalConnect = pool.connect;
  const statements: string[] = [];
  pool.connect = async () => ({ release() {}, async query(sql: string) {
    statements.push(sql);
    if (sql.includes("SELECT * FROM bms_actions")) return { rows: [{ status: "NEW" }], rowCount: 1 };
    if (sql.includes("SELECT location_id FROM bms_action_source_items")) return { rows: [{ location_id: branchB }], rowCount: 1 };
    return { rows: [], rowCount: 1 };
  } });
  try {
    await assert.rejects(transitionAction(tenant, action, "staff", "ACCEPTED", null, null, null,
      { allowedLocationIds: [branchA] }), /BRANCH_FORBIDDEN/);
    assert.equal(statements.some(sql => sql.includes("UPDATE bms_actions SET status")), false);
    assert.equal(statements.some(sql => sql.includes("INSERT INTO bms_action_events")), false);
    assert.equal(statements.some(sql => sql.includes("INSERT INTO bms_audit_log")), false);
    assert.equal(statements.at(-1), "ROLLBACK");
  } finally { pool.connect = originalConnect; }
});

test("a revoked branch grant is rechecked after locking the source action", async () => {
  const originalConnect = pool.connect;
  const statements: string[] = [];
  pool.connect = async () => ({ release() {}, async query(sql: string) {
    statements.push(sql);
    if (sql.includes("SELECT * FROM bms_actions")) return { rows: [{ status: "NEW" }], rowCount: 1 };
    if (sql.includes("SELECT location_id FROM bms_action_source_items")) return { rows: [{ location_id: branchA }], rowCount: 1 };
    if (sql.includes("AS restricted")) return { rows: [{ restricted: true, allowed: false }], rowCount: 1 };
    return { rows: [], rowCount: 1 };
  } });
  try {
    await assert.rejects(transitionAction(tenant, action, "staff", "ACCEPTED", null, null, null,
      { allowedLocationIds: [branchA] }), /BRANCH_FORBIDDEN/);
    assert.equal(statements.some(sql => sql.includes("UPDATE bms_actions SET status")), false);
    assert.equal(statements.at(-1), "ROLLBACK");
  } finally { pool.connect = originalConnect; }
});

test("GraphQL work queue derives branches and source permissions from the staff session", async () => {
  const reads: any[] = [];
  const transitions: any[] = [];
  const module = loadWithStubs("apps/web/graphql/bmsDashboard.ts", {
    "graphql/error": { GraphQLError: Error },
    "@/lib/auth": { requireAuth: (ctx: any) => ({ author_id: ctx.admin.id }) },
    "@/lib/bms/dashboard": {}, "@/lib/bms/inventoryAnomalies": {}, "@/lib/bms/inventoryIntelligence": {},
    "@/lib/bms/locations": {
      allowedLocationIdsForUser: async () => [branchA],
      listLocationsForUser: async () => [{ id: branchA, name: "FAKE branch", branchCode: "FAKE" }],
    },
    "@/lib/bms/aiUsage": {}, "@/lib/bms/tenant": { getTenantId: (ctx: any) => ctx.admin.tenant_id },
    "@/lib/bms/permissions": {
      requirePermission: async (_ctx: any, permission: string) => { if (permission === "order.view") throw new Error("FORBIDDEN"); },
      loadPermissions: async () => new Set(["payment.view"]),
      requireBusinessModules: async () => undefined, hasBusinessModules: async () => true,
    },
    "@/lib/bms/audit": {}, "@/lib/bms/auditTimeline": {}, "@/lib/bms/platform": {},
    "@/lib/bms/actionCenter": {
      listActionSourceWorkQueue: async (input: any) => { reads.push(input); return { items: [], totalCount: 0, pendingCount: 0, owners: [] }; },
      getActionSourceType: async () => "PAYMENT_SLIP",
      transitionAction: async (...args: any[]) => { transitions.push(args); return { id: action, status: "ACCEPTED" }; },
    },
  }).bmsDashboardResolvers;
  const ctx = { admin: { id: "staff-a", tenant_id: tenant } };
  const page = await module.Query.bmsActionSourceWorkQueue(null, { group: "NEW", locationId: branchA }, ctx);
  assert.equal(page.locations[0].id, branchA);
  assert.deepEqual(reads[0].allowedLocationIds, [branchA]);
  assert.deepEqual(reads[0].allowedSourceTypes, ["PAYMENT_SLIP"]);
  await module.Mutation.bmsTransitionActionSource(null, { id: action, status: "ACCEPTED" }, ctx);
  assert.deepEqual(transitions[0].at(-1), { allowedLocationIds: [branchA] });
  assert.equal(transitions[0][0], tenant);
  await assert.rejects(module.Mutation.bmsTransitionActionSource(null,
    { id: action, status: "DISMISSED", reason: "staff override" }, ctx), /invalid source action transition/);
  assert.equal(transitions.length, 1);
});
