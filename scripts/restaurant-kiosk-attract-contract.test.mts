import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { canShowKioskAttract, isKioskAttractLocationId, normalizeKioskAttractSchedule, type KioskAttractState } from "../apps/web/lib/kioskAttract";
import { prepareCustomerDisplayBackground } from "../apps/web/lib/bms/storeLogo";

const require = createRequire(new URL("../apps/web/package.json", import.meta.url));
const ts = require("typescript") as typeof import("typescript");

const ready = (): KioskAttractState => ({ readiness: "READY", screen: "HOME", imageCount: 1,
  cartCount: 0, menuError: false, selected: false, helpOpen: false, keyboardOpen: false,
  busy: false, hasSubmission: false, hasSubmitAttempt: false, submissionUncertain: false,
  unavailable: false, broken: false });

test("attract is opt-in and only an idle ready empty browsing screen is eligible", () => {
  assert.equal(canShowKioskAttract(ready()), true);
  assert.equal(canShowKioskAttract({ ...ready(), screen: "MENU" }), true);
  for (const patch of [
    { imageCount: 0 }, { readiness: "PAUSED" as const }, { readiness: null },
    { screen: "CART" as const }, { screen: "STATUS" as const }, { screen: "UNAVAILABLE" as const },
    { cartCount: 1 }, { menuError: true }, { selected: true }, { helpOpen: true },
    { keyboardOpen: true }, { busy: true }, { hasSubmission: true }, { hasSubmitAttempt: true },
    { submissionUncertain: true }, { unavailable: true }, { broken: true },
  ]) assert.equal(canShowKioskAttract({ ...ready(), ...patch }), false, JSON.stringify(patch));
});

test("attract media migration keeps rows tenant and branch scoped with private-file validation", () => {
  const migration = readFileSync(new URL("../db/migrations/10.151__bms_restaurant_kiosk_attract_media.sql", import.meta.url), "utf8");
  assert.match(migration, /FORCE ROW LEVEL SECURITY/);
  assert.match(migration, /FOREIGN KEY \(tenant_id, location_id\)/);
  assert.match(migration, /FOREIGN KEY \(tenant_id, file_id\)/);
  assert.match(migration, /visibility='private'/);
  assert.match(migration, /mimetype='image\/webp'/);
});

test("promotion image decoder accepts a still PNG and rejects disguised or oversized input", async () => {
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADklEQVQImWP4DwYMEAoAU7oL9W/sIDEAAAAASUVORK5CYII=", "base64");
  const normalized = await prepareCustomerDisplayBackground(png);
  assert.equal(normalized.subarray(0, 4).toString(), "RIFF");
  assert.match(normalized.subarray(8, 12).toString(), /WEBP/);
  await assert.rejects(() => prepareCustomerDisplayBackground(Buffer.from("<svg><script>alert(1)</script></svg>")));
  await assert.rejects(() => prepareCustomerDisplayBackground(Buffer.alloc(5 * 1024 * 1024 + 1)));
});

test("promotion schedule normalizes Bangkok offset and rejects impossible dates", () => {
  assert.equal(normalizeKioskAttractSchedule("2026-11-29T17:00:00+07:00"), "2026-11-29T10:00:00.000Z");
  assert.equal(normalizeKioskAttractSchedule(null), null);
  assert.throws(() => normalizeKioskAttractSchedule("2026-02-30T10:00:00+07:00"));
  assert.throws(() => normalizeKioskAttractSchedule("tomorrow"));
});

test("attract read distinguishes malformed, missing and unauthorized branch before media access", async () => {
  const source = readFileSync(new URL("../apps/web/lib/bms/restaurantKioskAttract.ts", import.meta.url), "utf8");
  const js = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText;
  const branchId = "11111111-1111-4111-8111-111111111111";
  let branch: "missing" | "inactive" | "denied" | "allowed" = "missing";
  const statements: string[] = [];
  const client = {
    query: async (sql: string) => {
      statements.push(sql);
      if (sql.includes("FROM bms_locations")) return { rows: branch === "missing" ? [] : [{ active: branch !== "inactive", restaurant: true }], rowCount: branch === "missing" ? 0 : 1 };
      if (sql.includes("bms_user_allowed_locations")) return { rows: [{ allowed: branch === "allowed" }], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    },
    release: () => {},
  };
  const mocks: Record<string, unknown> = {
    "@/lib/db": { getClient: async () => client },
    "./tenant": { beginTenantTx: async () => {} },
    "./restaurantKioskTenantRead": {},
    "./restaurantKiosk": {},
    "@/lib/kioskAttract": { isKioskAttractLocationId },
  };
  const module = { exports: {} as Record<string, any> };
  new Function("require", "module", "exports", js)((name: string) => {
    assert.ok(name in mocks, `unexpected import ${name}`); return mocks[name];
  }, module, module.exports);
  const list = module.exports.listKioskAttractImages as (tenant: string, location: string, actor: string) => Promise<unknown>;
  await assert.rejects(list("tenant-A", "FAKE-branch", "actor-A"), (error: any) => error.status === 400);
  assert.deepEqual(statements, [], "malformed ID must fail before any DB read");
  await assert.rejects(list("tenant-A", branchId, "actor-A"), (error: any) => error.status === 404);
  branch = "inactive";
  await assert.rejects(list("tenant-A", branchId, "actor-A"), (error: any) => error.status === 404);
  branch = "denied";
  await assert.rejects(list("tenant-A", branchId, "actor-A"), (error: any) => error.status === 403);
  branch = "allowed";
  assert.deepEqual(await list("tenant-A", branchId, "actor-A"), []);
});

test("attract GET keeps admin auth and tenant scope ahead of branch input", async () => {
  const source = readFileSync(new URL("../apps/web/app/api/bms/restaurant-kiosk-attract/route.ts", import.meta.url), "utf8");
  const js = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText;
  const branchId = "11111111-1111-4111-8111-111111111111";
  const calls: unknown[] = [];
  let authStatus: 401 | 403 | null = null;
  let serviceStatus: 403 | 404 | null = null;
  class KioskAttractError extends Error {
    constructor(message: string, readonly status: number) { super(message); }
  }
  const mocks: Record<string, unknown> = {
    "next/server": { NextResponse: { json: (body: unknown, options?: { status?: number }) =>
      new Response(JSON.stringify(body), { status: options?.status ?? 200 }) } },
    "@/lib/bms/adminRouteAuth": { authorizeAdminRoute: async (permission: string) => {
      calls.push(["auth", permission]);
      return authStatus ? { ok: false, status: authStatus } : { ok: true, tenantId: "tenant-A", adminId: "actor-A" };
    } },
    "@/lib/bms/restaurantKioskAttract": { KioskAttractError,
      listKioskAttractImages: async (...args: unknown[]) => {
        calls.push(["list", ...args]);
        if (serviceStatus) throw new KioskAttractError(serviceStatus === 404 ? "location unavailable" : "forbidden", serviceStatus);
        return [];
      },
      changeKioskAttractImage: async (...args: unknown[]) => { calls.push(["change", ...args]); return null; } },
    "@/lib/log/routeError": { withRouteErrorLog: (_name: string, handler: unknown) => handler },
    "@/lib/db": {}, "@/lib/storage": {},
    "@/lib/kioskAttract": { isKioskAttractLocationId },
  };
  const module = { exports: {} as Record<string, any> };
  new Function("require", "module", "exports", js)((name: string) => {
    assert.ok(name in mocks, `unexpected import ${name}`); return mocks[name];
  }, module, module.exports);
  const get = module.exports.GET as (request: { nextUrl: URL }) => Promise<Response>;
  const request = (id: string) => ({ nextUrl: new URL(`https://fixture.invalid/api/bms/restaurant-kiosk-attract?locationId=${id}&tenantId=tenant-B`) });
  authStatus = 401;
  assert.equal((await get(request("FAKE-branch"))).status, 401);
  authStatus = 403;
  assert.equal((await get(request(branchId))).status, 403);
  assert.equal(calls.filter((call) => Array.isArray(call) && call[0] === "list").length, 0);
  authStatus = null;
  assert.equal((await get(request("FAKE-branch"))).status, 400);
  assert.equal((await get(request(branchId))).status, 200);
  assert.deepEqual(calls.at(-1), ["list", "tenant-A", branchId, "actor-A"]);
  serviceStatus = 404;
  assert.equal((await get(request(branchId))).status, 404);
  serviceStatus = 403;
  assert.equal((await get(request(branchId))).status, 403);
  serviceStatus = null;
  const post = module.exports.POST as (request: { json: () => Promise<unknown> }) => Promise<Response>;
  const change = (locationId: string, id: string) => ({ json: async () => ({ locationId, id, tenantId: "tenant-B",
    change: { action: "publish", confirmed: true } }) });
  const callsBeforeBadPost = calls.length;
  assert.equal((await post(change("FAKE-branch", branchId))).status, 400);
  assert.equal(calls.length, callsBeforeBadPost + 1, "only authorization runs for malformed POST");
  assert.equal((await post(change(branchId, branchId))).status, 200);
  assert.deepEqual(calls.at(-1), ["change", "tenant-A", branchId, "actor-A", branchId,
    { action: "publish", confirmed: true }]);
});

test("attract upload accepts a valid branch ID before validating fixture file bytes", async () => {
  const source = readFileSync(new URL("../apps/web/app/api/bms/restaurant-kiosk-attract/upload/route.ts", import.meta.url), "utf8");
  const js = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText;
  const branchId = "11111111-1111-4111-8111-111111111111";
  const calls: unknown[] = [];
  const mocks: Record<string, unknown> = {
    "next/server": { NextResponse: { json: (body: unknown, options?: { status?: number }) =>
      new Response(JSON.stringify(body), { status: options?.status ?? 200 }) } },
    "@/lib/bms/adminRouteAuth": { authorizeAdminRoute: async () => ({ ok: true, tenantId: "tenant-A", adminId: "actor-A" }) },
    "@/lib/bms/restaurantKioskAttract": { KioskAttractError: class extends Error {},
      listKioskAttractImages: async (...args: unknown[]) => { calls.push(args); return []; } },
    "@/lib/bms/storeLogo": {}, "@/lib/storage": {}, "@/lib/db": {},
    "@/lib/bms/webhookBody": { readBoundedFormData: async () => ({ ok: true, form: new FormData() }) },
    "@/lib/log/routeError": { withRouteErrorLog: (_name: string, handler: unknown) => handler },
    "@/lib/kioskAttract": { isKioskAttractLocationId },
  };
  const module = { exports: {} as Record<string, any> };
  new Function("require", "module", "exports", js)((name: string) => {
    assert.ok(name in mocks, `unexpected import ${name}`); return mocks[name];
  }, module, module.exports);
  const post = module.exports.POST as (request: { nextUrl: URL }) => Promise<Response>;
  const request = (id: string) => ({ nextUrl: new URL(`https://fixture.invalid/api/bms/restaurant-kiosk-attract/upload?locationId=${id}`) });
  assert.equal((await post(request("FAKE-branch"))).status, 400);
  assert.deepEqual(calls, []);
  assert.equal((await post(request(branchId))).status, 400, "the empty fixture file is invalid, not the branch ID");
  assert.deepEqual(calls, [["tenant-A", branchId, "actor-A"]]);
});
