import assert from "node:assert/strict";
import test from "node:test";
import { loadWithStubs } from "./testing/webhookHarness.mts";

const OWN = "11111111-1111-1111-1111-111111111111";
const SHOP = "22222222-2222-2222-2222-222222222222";

class GraphQLError extends Error {
  extensions: any;
  constructor(message: string, options?: any) { super(message); this.extensions = options?.extensions; }
}

function accessHarness(input: { role?: string; platform?: boolean; active?: boolean;
  cookie?: { actTenantId: string; by: string } | null; tenantExists?: boolean } = {}) {
  const admin = { id: OWN, tenant_id: OWN, role: input.role ?? "Administrator",
    is_platform_admin: input.platform ?? false, jti: "FAKE-active-session" };
  const route = loadWithStubs("apps/web/lib/bms/adminRouteAuth.ts", {
    "next/headers": { cookies: async () => ({ get: () => input.cookie ? { value: "FAKE-signed" } : undefined }) },
    "@/lib/db": { query: async () => ({ rows: input.tenantExists === false ? [] : [{ id: SHOP }] }) },
    "@/lib/auth/server": { verifyAdminSession: async () => admin },
    "@/lib/auth/adminIdentity": { refreshAdminIdentity: async () => admin },
    "@/lib/redisSession": { isAdminSessionActive: async () => input.active !== false },
    "@/lib/auth/token": { ACT_TENANT_COOKIE: "BMS_ACT_TENANT", verifyActTenant: () => input.cookie },
    "./tenant": { DEFAULT_TENANT_ID: OWN },
    "./permissions": { requirePermission: async () => {} },
  });
  const history = loadWithStubs("apps/web/lib/bms/aiRequestHistory.ts", {
    crypto: { randomUUID: () => OWN },
    "graphql/error": { GraphQLError },
    "@/lib/db": { query: async () => ({ rows: [{ role: admin.role }] }), getClient: async () => { throw new Error("unexpected DB read"); } },
    "@/lib/auth": { requireAuth: (ctx: any) => {
      if (!ctx?.admin) throw new GraphQLError("unauthenticated", { extensions: { code: "UNAUTHENTICATED" } });
      return { scope: ctx.scope };
    } },
    "./tenant": { beginTenantTx: async () => {} },
    "./platform": { isPlatformAdmin: async () => admin.is_platform_admin },
  });
  return { route, history };
}

test("history page and direct GraphQL share the fresh session and acting-tenant boundary", async () => {
  const owner = accessHarness();
  const ownAuth = await owner.route.authorizeAdminRoute(null);
  assert.equal(ownAuth.ok, true);
  assert.equal(await owner.history.requireAiRequestHistoryAdmin(ownAuth.ctx), OWN);

  const revoked = await accessHarness({ active: false }).route.authorizeAdminRoute(null);
  assert.deepEqual(revoked, { ok: false, status: 401 });

  const manager = accessHarness({ role: "Manager" });
  const managerAuth = await manager.route.authorizeAdminRoute(null);
  assert.equal(managerAuth.ok, true);
  await assert.rejects(manager.history.requireAiRequestHistoryAdmin(managerAuth.ctx),
    (e: any) => e.extensions.code === "FORBIDDEN");

  const platform = accessHarness({ platform: true });
  const platformAuth = await platform.route.authorizeAdminRoute(null);
  assert.equal(platformAuth.ok, true);
  assert.equal(platformAuth.ctx.admin.__actingTenantId, undefined);
  await assert.rejects(platform.history.requireAiRequestHistoryAdmin(platformAuth.ctx),
    (e: any) => e.extensions.code === "FORBIDDEN");

  const acting = accessHarness({ platform: true, cookie: { actTenantId: SHOP, by: OWN } });
  const actingAuth = await acting.route.authorizeAdminRoute(null);
  assert.equal(actingAuth.ok, true);
  assert.equal(actingAuth.ctx.admin.__actingTenantId, SHOP);
  assert.equal(await acting.history.requireAiRequestHistoryAdmin(actingAuth.ctx), SHOP);

  for (const invalid of [
    { platform: true, cookie: { actTenantId: SHOP, by: SHOP } },
    { platform: true, cookie: { actTenantId: SHOP, by: OWN }, tenantExists: false },
    { platform: false, cookie: { actTenantId: SHOP, by: OWN } },
  ]) {
    const h = accessHarness(invalid);
    const auth = await h.route.authorizeAdminRoute(null);
    assert.equal(auth.ok, true);
    assert.equal(auth.ctx.admin.__actingTenantId, undefined);
    if (invalid.platform) await assert.rejects(h.history.requireAiRequestHistoryAdmin(auth.ctx),
      (e: any) => e.extensions.code === "FORBIDDEN");
  }
});

test("route layout redirects revoked and forbidden sessions before mounting Apollo queries", async () => {
  const REDIRECT = Symbol("redirect");
  let auth: any = { ok: false, status: 401 };
  let checked = 0;
  const destinations: string[] = [];
  const layout = loadWithStubs("apps/web/app/(admin)/admin/ai-history/layout.tsx", {
    "graphql/error": { GraphQLError },
    "next/navigation": { redirect: (path: string) => { destinations.push(path); throw REDIRECT; } },
    "@/lib/bms/adminRouteAuth": { authorizeAdminRoute: async () => auth },
    "@/lib/bms/aiRequestHistory": { requireAiRequestHistoryAdmin: async () => {
      checked++;
      if (auth.forbidden) throw new GraphQLError("Administrator only", { extensions: { code: "FORBIDDEN" } });
    } },
  });
  const render = () => layout.default({ children: "FAKE protected history" });
  await assert.rejects(render, e => e === REDIRECT);
  assert.deepEqual(destinations, ["/admin/login"]);
  assert.equal(checked, 0);
  auth = { ok: true, ctx: { scope: "admin" }, forbidden: true };
  await assert.rejects(render, e => e === REDIRECT);
  assert.equal(destinations.at(-1), "/admin");
  auth = { ok: true, ctx: { scope: "admin" } };
  assert.equal(await render(), "FAKE protected history");
});
