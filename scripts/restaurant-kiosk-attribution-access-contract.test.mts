import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(new URL("../apps/web/package.json", import.meta.url));
const ts = require("typescript") as typeof import("typescript");
const routeSource = readFileSync(new URL("../apps/web/app/api/bms/reports/kiosk-attribution/route.ts", import.meta.url), "utf8");
const routeJs = ts.transpileModule(routeSource, { compilerOptions: {
  module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
} }).outputText;

test("kiosk attribution limits an omitted branch to the actor's allowed branches", async () => {
  const branchA = "11111111-1111-4111-8111-111111111111";
  const branchB = "22222222-2222-4222-8222-222222222222";
  const calls: unknown[] = [];
  let authorized = true;
  let moduleEnabled = true;
  const mocks: Record<string, unknown> = {
    "next/server": { NextResponse: { json: (body: unknown, options?: { status?: number; headers?: HeadersInit }) =>
      Response.json(body, { status: options?.status ?? 200, headers: options?.headers }) } },
    "@/lib/bms/adminRouteAuth": { authorizeAdminRoute: async (permission: string) => {
      calls.push(["auth", permission]);
      return authorized ? { ok: true, tenantId: "tenant-A", adminId: "actor-A" }
        : { ok: false, status: 403 };
    } },
    "@/lib/bms/permissions": { requireBusinessModules: async (_ctx: unknown, required: string[]) => {
      assert.deepEqual(required, ["POS"]);
      if (!moduleEnabled) throw new Error("module not enabled");
    } },
    "@/lib/bms/locations": {
      userCanAccessLocation: async (_tenant: string, _actor: string, id: string) => id === branchA,
    },
    "@/lib/bms/restaurantKioskAttribution": { getRestaurantKioskAttribution: async (input: unknown) => {
      calls.push(["service", input]); return { requestCount: 1 };
    } },
    "@/lib/log/routeError": { withRouteErrorLog: (_name: string, handler: unknown) => handler },
  };
  const module = { exports: {} as Record<string, any> };
  new Function("require", "module", "exports", routeJs)((name: string) => {
    assert.ok(name in mocks, `unexpected import ${name}`); return mocks[name];
  }, module, module.exports);
  const get = module.exports.GET as (request: { nextUrl: URL }) => Promise<Response>;
  const url = (suffix = "") => ({ nextUrl: new URL(`https://fixture.invalid/api/bms/reports/kiosk-attribution?from=2026-11-01&to=2026-11-29${suffix}`) });

  let response = await get(url());
  assert.equal(response.status, 200);
  assert.deepEqual(calls.at(-1), ["service", { tenantId: "tenant-A", from: "2026-11-01", to: "2026-11-29",
    locationId: null, actorId: "actor-A" }]);
  calls.length = 0;
  response = await get(url(`&locationId=${branchB}`));
  assert.equal(response.status, 403);
  assert.equal(calls.some((call) => Array.isArray(call) && call[0] === "service"), false);
  calls.length = 0;
  response = await get(url(`&locationId=${branchA}`));
  assert.equal(response.status, 200);
  assert.deepEqual(calls.at(-1), ["service", { tenantId: "tenant-A", from: "2026-11-01", to: "2026-11-29",
    locationId: branchA, actorId: "actor-A" }]);
  calls.length = 0;
  response = await get(url("&tenantId=tenant-B"));
  assert.equal(response.status, 200);
  assert.deepEqual(calls.at(-1), ["service", { tenantId: "tenant-A", from: "2026-11-01", to: "2026-11-29",
    locationId: null, actorId: "actor-A" }]);
  calls.length = 0;
  moduleEnabled = false;
  response = await get(url());
  assert.equal(response.status, 403);
  assert.deepEqual(calls, [["auth", "report.view"]], "a shop without POS reads nothing");
  moduleEnabled = true;
  calls.length = 0;
  authorized = false;
  response = await get(url());
  assert.equal(response.status, 403);
  assert.deepEqual(calls, [["auth", "report.view"]]);
  calls.length = 0;
  authorized = false;
  mocks["@/lib/bms/adminRouteAuth"] = { authorizeAdminRoute: async () => ({ ok: false, status: 401 }) };
  // Recompile with the missing-session adapter so 401 and 403 stay distinct.
  const missingSession = { exports: {} as Record<string, any> };
  new Function("require", "module", "exports", routeJs)((name: string) => mocks[name], missingSession, missingSession.exports);
  response = await missingSession.exports.GET(url());
  assert.equal(response.status, 401);
});

test("kiosk attribution SQL scopes every aggregate to the authenticated actor", async () => {
  const source = readFileSync(new URL("../apps/web/lib/bms/restaurantKioskAttribution.ts", import.meta.url), "utf8");
  const js = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText;
  const statements: Array<{ sql: string; args: unknown[] }> = [];
  const rows = [
    { requests: "2", pending: "1", accepted: "1", rejected: "0", expired: "0" },
    { linked_requests: "1", linked_lines: "1", accepted_pieces: "2" },
    { paid_bills: "1", fully_returned: "0", voided_bills: "0", kiosk_only: "1", proven_mixed: "0",
      kiosk_partial: "0", unattributed: "0", paid_kiosk_pieces: "2" },
    { return_events: "1", returned_pieces: "1", void_events: "0", unknown_return_lines: "0" },
  ];
  const mocks: Record<string, unknown> = {
    "./restaurantKioskTenantRead": { kioskTenantRead: async (_tenant: string, work: (client: unknown) => Promise<unknown>) =>
      work({ query: async (sql: string, args: unknown[]) => {
        if (sql.includes("to_regprocedure")) return { rows: [{ present: true }] };
        statements.push({ sql, args }); return { rows: [rows[statements.length - 1]] };
      } }) },
    "./storeLocale": { resolveStoreTimezone: async () => "Asia/Bangkok" },
  };
  const module = { exports: {} as Record<string, any> };
  new Function("require", "module", "exports", js)((name: string) => {
    assert.ok(name in mocks, `unexpected import ${name}`); return mocks[name];
  }, module, module.exports);
  const report = await module.exports.getRestaurantKioskAttribution({
    tenantId: "tenant-A", actorId: "actor-A", from: "2026-11-01", to: "2026-11-29",
  });
  assert.equal(report.requestCount, 2);
  assert.equal(report.pendingRequestCount, 1);
  assert.equal(report.kioskLinkedReturnEventCount, 1);
  assert.equal(report.kioskLinkedReturnedPieces, 1);
  assert.equal(report.voidedPaidBillCount, 0);
  assert.equal(report.revenue, null);
  assert.equal(statements.length, 4);
  for (const { sql, args } of statements) {
    assert.deepEqual(args, ["tenant-A", "2026-11-01", "2026-11-29", null, "Asia/Bangkok", "actor-A"]);
    assert.match(sql, /NOT EXISTS \(SELECT 1 FROM bms_user_allowed_locations al\s+WHERE al\.tenant_id=\$1 AND al\.user_id=\$6\)/);
    assert.match(sql, /OR EXISTS \(SELECT 1 FROM bms_user_allowed_locations al\s+WHERE al\.tenant_id=\$1 AND al\.user_id=\$6 AND al\.location_id=(?:s|m|o)\.location_id\)/);
  }
  assert.match(statements[2].sql, /kiosk_count>0 AND order_status='RETURNED' AND voided_at IS NULL/);
  assert.match(statements[2].sql, /kiosk_count>0 AND voided_at IS NOT NULL\) AS voided_bills/);
  assert.match(statements[3].sql, /COUNT\(DISTINCT pr\.id\) FILTER \(WHERE NOT pr\.is_void\) AS return_events/);
  assert.match(statements[3].sql, /COUNT\(DISTINCT pr\.id\) FILTER \(WHERE pr\.is_void\) AS void_events/);
});
