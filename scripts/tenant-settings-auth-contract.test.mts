import assert from "node:assert/strict";
import test from "node:test";
import { loadWithStubs } from "./testing/webhookHarness.mts";

class FakeGraphQLError extends Error {
  extensions: unknown;
  constructor(message: string, options: { extensions?: unknown } = {}) {
    super(message);
    this.extensions = options.extensions;
  }
}

const requireAuth = (ctx: any) => ({ scope: "admin", author_id: ctx.admin.id });
const settings = loadWithStubs("apps/web/graphql/tenantSettingsAuth.ts", {
  "graphql/error": { GraphQLError: FakeGraphQLError },
  "@/lib/auth": { requireAuth },
  "@/lib/bms/platform": { isPlatformAdmin: async (ctx: any) => ctx.admin.platform === true },
});

test("store configuration requires Administrator or verified platform status", async () => {
  await assert.rejects(
    settings.requireTenantSettingsAdministrator({ admin: { id: "sales-1", role: "Sales" } }),
    (error: any) => error.extensions?.code === "FORBIDDEN",
  );
  await settings.requireTenantSettingsAdministrator({ admin: { id: "admin-1", role: "Administrator" } });
  await settings.requireTenantSettingsAdministrator({ admin: { id: "platform-1", role: "Sales", platform: true } });
});

test("Sales cannot write channel credentials, AI keys or store identity through GraphQL", async () => {
  const calls: string[] = [];
  const common = {
    "graphql/error": { GraphQLError: FakeGraphQLError },
    "./tenantSettingsAuth": settings,
    "@/lib/auth": { requireAuth },
    "@/lib/bms/tenant": { getTenantId: () => "tenant-1" },
    "@/lib/bms/audit": { audit: async () => {} },
  };
  const channels = loadWithStubs("apps/web/graphql/bmsChannels.ts", {
    ...common,
    "./branchGuard": { requireEveryBranch: async () => {} },
    "@/lib/db": {}, "@/lib/pubsub": {}, "@/lib/bms/channelHealth": {},
    "@/lib/bms/channels": { upsertChannel: async () => { calls.push("channel"); return true; } },
    "@/lib/bms/platform": { isPlatformAdmin: async () => false },
    "../../../packages/graphql-core/src/bmsInboxSync": {},
    "@/lib/bms/messengerProfile": {},
    "@/lib/bms/permissions": { requireBusinessModules: async () => {} },
  }).bmsChannelsResolvers;
  const ai = loadWithStubs("apps/web/graphql/bmsAiConfig.ts", {
    ...common,
    "@/lib/bms/aiConfig": { setTenantAiKey: async () => { calls.push("ai"); return true; } },
    "@/lib/bms/aiUsage": {}, "@/lib/bms/aiProviderHealth": {},
    "@/lib/bms/platform": {}, "@/lib/bms/permissions": {}, "@/lib/bms/aiLimitNotices": {},
  }).bmsAiConfigResolvers;
  const profile = loadWithStubs("apps/web/graphql/bmsStoreProfile.ts", {
    ...common,
    "@/lib/bms/permissions": {},
    "@/lib/bms/storeProfile": {}, "@/lib/bms/taxDocuments": {},
    "@/lib/bms/goLiveReadiness": {},
    "@/lib/bms/businessModules": { setBusinessModules: async () => { calls.push("modules"); return {}; },
      setBusinessModuleAccess: async () => { calls.push("module-access"); return {}; } },
    "@/lib/bms/businessModuleCatalog": { isBusinessModule: () => true },
    "@/lib/bms/platform": { updateTenantIdentity: async () => { calls.push("identity"); return { id: "tenant-1" }; } },
    "@/lib/bms/onboarding": {}, "@/lib/bms/locations": {}, "@/lib/bms/emergencyFacilities": {},
  }).bmsStoreProfileResolvers;
  const sales = { admin: { id: "sales-1", role: "Sales" } };
  await assert.rejects(() => channels.Mutation.bmsUpsertChannel(null, { channel: "line" }, sales));
  await assert.rejects(() => ai.Mutation.bmsSetAiKey(null, { apiKey: "FAKE" }, sales));
  await assert.rejects(() => profile.Mutation.bmsUpdateMyTenant(null, { name: "FAKE" }, sales));
  await assert.rejects(() => profile.Mutation.bmsSetBusinessModules(null, { modules: [] }, sales));
  await assert.rejects(() => profile.Mutation.bmsSetBusinessModuleAccess(null, { modules: [], confirmed: true }, sales));
  assert.deepEqual(calls, []);

  const admin = { admin: { id: "admin-1", role: "Administrator" } };
  assert.equal(await channels.Mutation.bmsUpsertChannel(null, { channel: "line" }, admin), true);
  assert.equal(await ai.Mutation.bmsSetAiKey(null, { apiKey: "FAKE" }, admin), true);
  await profile.Mutation.bmsUpdateMyTenant(null, { name: "FAKE" }, admin);
  assert.deepEqual(calls, ["channel", "ai", "identity"]);
});

test("an account limited to branches cannot test or change what every branch shares", async () => {
  const calls: string[] = [];
  let limited = true;
  const locations = { SHOP_WIDE_SETTINGS_MESSAGE: "FAKE shared", userHasLocationScope: async () => limited };
  const guard = loadWithStubs("apps/web/graphql/branchGuard.ts", {
    "graphql/error": { GraphQLError: FakeGraphQLError }, "@/lib/auth": { requireAuth },
    "@/lib/bms/locations": locations, "@/lib/bms/recordBranch": {}, "@/lib/bms/tenant": { getTenantId: () => "tenant-1" },
  });
  const channels = loadWithStubs("apps/web/graphql/bmsChannels.ts", {
    "graphql/error": { GraphQLError: FakeGraphQLError }, "./tenantSettingsAuth": settings, "./branchGuard": guard,
    "@/lib/auth": { requireAuth }, "@/lib/bms/tenant": { getTenantId: () => "tenant-1" }, "@/lib/bms/audit": { audit: async () => {} },
    "@/lib/db": {}, "@/lib/pubsub": {}, "@/lib/bms/platform": {}, "../../../packages/graphql-core/src/bmsInboxSync": {},
    "@/lib/bms/channelHealth": { testChannelConnection: async () => { calls.push("test"); return { ok: true }; } },
    "@/lib/bms/channels": { upsertChannel: async () => { calls.push("save"); return true; } },
    "@/lib/bms/messengerProfile": { publishMessengerProfile: async () => { calls.push("publish"); return {}; } },
    "@/lib/bms/permissions": { requireBusinessModules: async () => {} },
  }).bmsChannelsResolvers.Mutation;
  const delivery = loadWithStubs("apps/web/app/api/bms/delivery/integrations/route.ts", {
    "next/server": { NextResponse: { json: (body: any, options?: { status?: number }) => ({ body, status: options?.status ?? 200 }) } },
    "@/lib/bms/adminRouteAuth": { authorizeAdminRoute: async () => ({ ok: true, tenantId: "tenant-1", adminId: "admin-1" }) },
    "@/lib/bms/deliveryIntegrations": { listDeliveryIntegrations: async () => ["FAKE"],
      testDeliveryIntegration: async () => { calls.push("delivery-test"); return { ok: true }; },
      upsertDeliveryIntegration: async () => { calls.push("delivery-save"); return {}; } },
    "@/lib/bms/locations": locations, "@/lib/log/routeError": { withRouteErrorLog: (_name: string, handler: unknown) => handler },
  });
  const admin = { admin: { id: "admin-1", role: "Administrator" } };
  const writes = [() => channels.bmsUpsertChannel(null, { channel: "line" }, admin), () => channels.bmsTestChannel(null, { channel: "line" }, admin),
    () => channels.bmsPublishMessengerProfile(null, { input: {} }, admin)];
  const post = (body: unknown) => delivery.POST({ json: async () => body });
  const bodies = [{ action: "test", integrationId: "00000000-0000-4000-8000-000000000001" }, { provider: "FOODPANDA" }];
  for (const write of writes) await assert.rejects(write, (error: any) => error.extensions?.code === "FORBIDDEN");
  for (const body of bodies) assert.equal((await post(body)).status, 403);
  assert.equal((await delivery.GET()).status, 200, "reading the masked status stays open");
  assert.deepEqual(calls, []);
  limited = false;
  for (const write of writes) await write();
  for (const body of bodies) assert.equal((await post(body)).status, 200);
  assert.deepEqual(calls, ["save", "test", "publish", "delivery-test", "delivery-save"]);
});

// 2026-11-24 recheck: the emergency directory (10.46) only required an admin-scope login, so any
// staff role could change the emergency phone/address rows that customer emergency replies quote.
// It is store configuration (Settings → store tab), so it follows the Administrator rule.
test("Sales cannot change the emergency directory that customer emergency replies quote", async () => {
  const calls: string[] = [];
  const profile = loadWithStubs("apps/web/graphql/bmsStoreProfile.ts", {
    "graphql/error": { GraphQLError: FakeGraphQLError },
    "@/lib/bms/permissions": {},
    "./tenantSettingsAuth": settings,
    "@/lib/auth": { requireAuth },
    "@/lib/bms/tenant": { getTenantId: () => "tenant-1" },
    "@/lib/bms/audit": { audit: async () => {} },
    "@/lib/bms/storeProfile": {}, "@/lib/bms/taxDocuments": {}, "@/lib/bms/platform": {},
    "@/lib/bms/goLiveReadiness": {}, "@/lib/bms/businessModules": {}, "@/lib/bms/businessModuleCatalog": {},
    "@/lib/bms/onboarding": {}, "@/lib/bms/locations": {},
    "@/lib/bms/emergencyFacilities": {
      EmergencyFacilityError: class extends Error {},
      upsertEmergencyFacility: async () => { calls.push("upsert"); return { id: "FAKE-facility" }; },
      deactivateEmergencyFacility: async () => { calls.push("deactivate"); return true; },
    },
  }).bmsStoreProfileResolvers;
  const input = { locationId: null, name: "FAKE hospital", emergencyPhone: "1669" };
  const sales = { admin: { id: "sales-1", role: "Sales" } };
  await assert.rejects(() => profile.Mutation.bmsUpsertEmergencyFacility(null, { input }, sales),
    (error: any) => error.extensions?.code === "FORBIDDEN");
  await assert.rejects(() => profile.Mutation.bmsDeactivateEmergencyFacility(null, { id: "FAKE-facility", confirmed: true }, sales),
    (error: any) => error.extensions?.code === "FORBIDDEN");
  assert.deepEqual(calls, []);
  const admin = { admin: { id: "admin-1", role: "Administrator" } };
  await profile.Mutation.bmsUpsertEmergencyFacility(null, { input }, admin);
  await profile.Mutation.bmsDeactivateEmergencyFacility(null, { id: "FAKE-facility", confirmed: true }, admin);
  assert.deepEqual(calls, ["upsert", "deactivate"]);
});

test("store branding upload routes reject non-Administrators before reading file bytes", async () => {
  for (const routePath of [
    "apps/web/app/api/bms/store-profile/logo/upload/route.ts",
    "apps/web/app/api/bms/store-profile/customer-display-background/upload/route.ts",
  ]) {
    let formReads = 0;
    const route = loadWithStubs(routePath, {
      "next/server": { NextResponse: { json: (body: unknown, options?: { status?: number }) => ({ body, status: options?.status ?? 200 }) } },
      "@/lib/bms/adminRouteAuth": { authorizeTenantSettingsAdminRoute: async () => ({ ok: false, status: 403 }) },
      "@/lib/log/routeError": { withRouteErrorLog: (_name: string, handler: unknown) => handler },
      "@/lib/storage": {},
      "@/lib/bms/storeLogo": {},
      "@/lib/bms/webhookBody": {},
    });
    const response = await route.POST({ formData: async () => { formReads++; throw new Error("should not read"); } });
    assert.equal(response.status, 403);
    assert.equal(formReads, 0);
  }
});
