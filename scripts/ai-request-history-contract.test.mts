import assert from "node:assert/strict";
import test from "node:test";
import { loadWithStubs } from "./testing/webhookHarness.mts";

class GraphQLError extends Error {
  extensions: any;
  constructor(message: string, options?: any) { super(message); this.extensions = options?.extensions; }
}
const TENANT_A = "11111111-1111-1111-1111-111111111111";
const TENANT_B = "22222222-2222-2222-2222-222222222222";

function historyHarness(dbRole = "Administrator") {
  const queries: Array<{ sql: string; args: any[] }> = [];
  let tenant = TENANT_A;
  const client = { query: async (sql: string, args: any[] = []) => {
    queries.push({ sql, args });
    if (sql.includes("FROM bms_ai_request_history h")) return { rows: [], rowCount: 0 };
    return { rows: [], rowCount: 1 };
  }, release() {} };
  const history = loadWithStubs("apps/web/lib/bms/aiRequestHistory.ts", {
    crypto: { randomUUID: () => "33333333-3333-3333-3333-333333333333" },
    "graphql/error": { GraphQLError },
    "@/lib/db": { getClient: async () => client, query: async () => ({ rows: [{ role: dbRole }] }) },
    "@/lib/auth": { requireAuth: (ctx: any) => {
      if (!ctx?.admin) throw new GraphQLError("unauthenticated", { extensions: { code: "UNAUTHENTICATED" } });
      return { scope: "admin" };
    } },
    "./tenant": { beginTenantTx: async (_client: any, id: string) => { tenant = id; } },
    "./platform": { isPlatformAdmin: async (ctx: any) => !!ctx.admin?.platform },
  });
  return { history, queries, get tenant() { return tenant; } };
}

test("owner history redacts secrets and marks omitted customer text", () => {
  const { history } = historyHarness();
  assert.deepEqual(history.redactAiHistoryText("ส่งไป owner@example.com โทร 0812345678", "staff").capture, "REDACTED");
  assert.doesNotMatch(history.redactAiHistoryText("ส่งไป owner@example.com โทร 0812345678", "staff").text, /owner@|081234/);
  assert.equal(history.redactAiHistoryText("password=hello", "staff").capture, "OMITTED");
  assert.equal(history.redactAiHistoryText("ลูกค้าถามสินค้า", "customer").capture, "OMITTED");
});

test("history requires tenant Administrator or platform acting in that tenant", async () => {
  const { history } = historyHarness();
  await assert.rejects(history.requireAiRequestHistoryAdmin({}), (e: any) => e.extensions.code === "UNAUTHENTICATED");
  for (const role of ["Manager", "Sales", "Cashier"]) {
    await assert.rejects(history.requireAiRequestHistoryAdmin({ admin: { tenant_id: TENANT_A, role } }),
      (e: any) => e.extensions.code === "FORBIDDEN");
  }
  assert.equal(await history.requireAiRequestHistoryAdmin({ admin: { id: TENANT_A, tenant_id: TENANT_A, role: "Administrator" } }), TENANT_A);
  await assert.rejects(historyHarness("Manager").history.requireAiRequestHistoryAdmin({
    admin: { id: TENANT_A, tenant_id: TENANT_A, role: "Administrator" } }),
    (e: any) => e.extensions.code === "FORBIDDEN", "a stale Administrator session must not survive a DB role downgrade");
  await assert.rejects(history.requireAiRequestHistoryAdmin({ admin: { tenant_id: TENANT_A, platform: true, role: "Administrator" } }),
    (e: any) => e.extensions.code === "FORBIDDEN");
  assert.equal(await history.requireAiRequestHistoryAdmin({ admin: { tenant_id: TENANT_B, __actingTenantId: TENANT_B, platform: true } }), TENANT_B);
});

test("history writes and reads bind tenant and never persist raw customer text", async () => {
  const { history, queries } = historyHarness();
  const id = await history.startAiRequest({ tenantId: TENANT_A, surface: "customer", feature: "customer_tool_loop", message: "secret customer address" });
  await history.finishAiRequest({ tenantId: TENANT_A, id, surface: "customer", reply: "reply with phone 0812345678", status: "SUCCESS",
    trace: [{ tool: "get_product", ok: true }] });
  const insert = queries.find(q => q.sql.includes("INSERT INTO bms_ai_request_history"))!;
  const update = queries.find(q => q.sql.includes("UPDATE bms_ai_request_history"))!;
  assert.equal(insert.args[1], TENANT_A);
  assert.equal(insert.args[7], "OMITTED");
  assert.doesNotMatch(JSON.stringify([...insert.args, ...update.args]), /customer address|0812345678/);
  await history.listAiRequestHistory(TENANT_B);
  assert.ok(queries.some(q => q.sql.includes("FROM bms_ai_request_history h") && q.args[0] === TENANT_B));
  assert.equal(await history.getAiRequestHistory(TENANT_B, id), null);
  assert.ok(queries.every(q => !q.sql.includes("FROM bms_ai_request_history h") || q.sql.includes("h.tenant_id=$1")));
});

test("GraphQL list, detail and legacy reads check Administrator before service access", async () => {
  const calls: string[] = [];
  const resolvers = loadWithStubs("apps/web/graphql/bmsAiRequestHistory.ts", {
    "@/lib/bms/aiRequestHistory": {
      requireAiRequestHistoryAdmin: async (ctx: any) => {
        calls.push("auth");
        if (!ctx.allowed) throw new GraphQLError("denied", { extensions: { code: "FORBIDDEN" } });
        return TENANT_A;
      },
      listAiRequestHistory: async (tenant: string) => { calls.push(`list:${tenant}`); return []; },
      getAiRequestHistory: async (tenant: string) => { calls.push(`get:${tenant}`); return null; },
      listLegacyAiUsageEvents: async (tenant: string) => { calls.push(`legacy:${tenant}`); return []; },
    },
  }).bmsAiRequestHistoryResolvers;
  for (const fn of [
    () => resolvers.Query.bmsAiRequestHistory(null, {}, { allowed: false }),
    () => resolvers.Query.bmsAiRequestHistoryItem(null, { id: TENANT_B }, { allowed: false }),
    () => resolvers.Query.bmsAiLegacyUsageEvents(null, {}, { allowed: false }),
  ]) await assert.rejects(fn(), (e: any) => e.extensions.code === "FORBIDDEN");
  assert.deepEqual(calls,["auth","auth","auth"]);
  await resolvers.Query.bmsAiRequestHistory(null, {}, { allowed: true });
  await resolvers.Query.bmsAiRequestHistoryItem(null, { id: TENANT_B }, { allowed: true });
  await resolvers.Query.bmsAiLegacyUsageEvents(null, {}, { allowed: true });
  assert.deepEqual(calls.slice(3),["auth",`list:${TENANT_A}`,"auth",`get:${TENANT_A}`,"auth",`legacy:${TENANT_A}`]);
});

test("staff history omits PINs and masks grouped identifiers before either write", async () => {
  const { history, queries } = historyHarness();
  for (const message of ["PIN: 1234", "รหัสพิน 1234", "รหัส PIN 1234", "PIN1234", "cashier_pin=1234", "cashierPin: 1234"]) {
    assert.equal(history.redactAiHistoryText(message, "staff").capture, "OMITTED");
  }
  assert.equal(history.redactAiHistoryText("shipping report 2026-12-12", "staff").capture, "COMPLETE");
  const id = await history.startAiRequest({ tenantId: TENANT_A, surface: "staff",
    feature: "assistant", message: "ref 1-2345-67890-12-3" });
  await history.finishAiRequest({ tenantId: TENANT_A, id, surface: "staff",
    reply: "ref 4111 1111 1111 1111", status: "SUCCESS" });
  const insert = queries.find(q => q.sql.includes("INSERT INTO bms_ai_request_history"))!;
  const update = queries.find(q => q.sql.includes("UPDATE bms_ai_request_history"))!;
  assert.equal(insert.args[7], "REDACTED");
  assert.equal(update.args[3], "REDACTED");
  assert.doesNotMatch(JSON.stringify([insert.args, update.args]), /2345|67890|4111|1111 1111/);
});
