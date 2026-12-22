import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";

const require = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const ts = require("typescript") as typeof import("typescript");

function loadLogoutRoute(mocks: Record<string, unknown>) {
  const file = path.resolve(import.meta.dirname, "../../apps/web/app/api/auth/logout-admin/route.ts");
  const js = ts.transpileModule(readFileSync(file, "utf8"), { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true,
  } }).outputText;
  const module = { exports: {} as Record<string, any> };
  new Function("require", "module", "exports", js)((name: string) => {
    assert.ok(name in mocks, `Unexpected dependency: ${name}`);
    return mocks[name];
  }, module, module.exports);
  return module.exports;
}

function loadServerAuth(mocks: Record<string, unknown>) {
  const file = path.resolve(import.meta.dirname, "../../apps/web/lib/auth/server.ts");
  const js = ts.transpileModule(readFileSync(file, "utf8"), { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true,
  } }).outputText;
  const module = { exports: {} as Record<string, any> };
  new Function("require", "module", "exports", js)((name: string) => {
    assert.ok(name in mocks, `Unexpected dependency: ${name}`);
    return mocks[name];
  }, module, module.exports);
  return module.exports;
}

test("server-rendered admin pages require a live revocation registry entry", async () => {
  let active = false;
  let jti: string | undefined = "session-jti";
  const auth = loadServerAuth({
    "server-only": {},
    "next/headers": { cookies: async () => ({ get: () => ({ value: "signed-test-token" }) }) },
    "./token": {
      ADMIN_COOKIE: "ADMIN_COOKIE", USER_COOKIE: "USER_COOKIE",
      verifyTokenString: () => ({ id: "123", role: "Administrator", jti }),
    },
    "@/lib/redisSession": { isAdminSessionActive: async (id: string | undefined) => active && id === "session-jti" },
  });
  assert.equal(await auth.verifyAdminSession(), null);
  active = true;
  assert.equal((await auth.verifyAdminSession())?.id, "123");
  jti = undefined;
  assert.equal(await auth.verifyAdminSession(), null);
});

test("tenant admin page denies an invalidated session version", async () => {
  const file = path.resolve(import.meta.dirname, "../../apps/web/lib/auth/tenant-admin-page.ts");
  const js = ts.transpileModule(readFileSync(file, "utf8"), { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true,
  } }).outputText;
  const module = { exports: {} as Record<string, any> };
  let refreshed: { role: string; is_platform_admin: boolean } | null = null;
  const mocks: Record<string, unknown> = {
    "server-only": {},
    "next/navigation": { redirect: (url: string) => { throw new Error(`redirect:${url}`); } },
    "@/lib/auth/server": { verifyAdminSession: async () => ({ id: "admin-1" }) },
    "@/lib/auth/adminIdentity": { refreshAdminIdentity: async () => refreshed },
  };
  new Function("require", "module", "exports", js)((name: string) => {
    assert.ok(name in mocks, `Unexpected dependency: ${name}`);
    return mocks[name];
  }, module, module.exports);
  const gate = module.exports.requireTenantAdministratorPage as () => Promise<void>;
  await assert.rejects(gate(), /redirect:\/admin$/);
  refreshed = { role: "Sales", is_platform_admin: false };
  await assert.rejects(gate(), /redirect:\/admin$/);
  refreshed = { role: "Administrator", is_platform_admin: false };
  await assert.doesNotReject(gate());
});

test("admin sessions deny login and reuse when Redis cannot verify revocation", async () => {
  const previous = process.env.REDIS_URL;
  process.env.REDIS_URL = "redis://127.0.0.1:1";
  try {
    const sessions = await import(`../../apps/web/lib/redisSession.ts?outage=${randomUUID()}`);
    const jti = randomUUID();
    await assert.rejects(() => sessions.createAdminSession(jti, "123", 60));
    assert.equal(await sessions.isAdminSessionActive(jti), false);
    assert.equal(await sessions.isAdminSessionActive(null), false);
    await assert.rejects(() => sessions.revokeAdminSession(jti));
  } finally {
    if (previous === undefined) delete process.env.REDIS_URL;
    else process.env.REDIS_URL = previous;
  }
});

test("admin logout never reports success or clears the retriable cookie when revocation fails", async () => {
  const cleared: unknown[] = [];
  const events: unknown[] = [];
  const reported: unknown[] = [];
  const route = loadLogoutRoute({
    "next/server": { NextResponse: { json: (body: unknown, options?: { status?: number }) => ({
      body, status: options?.status ?? 200, cookies: { set: (...args: unknown[]) => cleared.push(args) },
    }) } },
    "next/headers": { cookies: async () => ({ get: () => ({ value: "signed-test-token" }) }) },
    "@/lib/auth/token": { ADMIN_COOKIE: "ADMIN_COOKIE", verifyTokenString: () => ({ id: "123", jti: "jti-test" }) },
    "@/lib/redisSession": { revokeAdminSession: async () => { throw new Error("Redis unavailable"); } },
    "@/lib/log/routeError": { withRouteErrorLog: (_name: string, handler: unknown) => handler,
      reportRouteFailure: (name: unknown) => { reported.push(name); } },
    "@/lib/bms/securityEvents": { recordSecurityEventBestEffort: async (event: unknown) => { events.push(event); } },
    "@/lib/auth/sessionCookie": { secureSessionCookie: () => true },
  });
  const response = await route.POST();
  assert.equal(response.status, 503);
  assert.deepEqual(reported, ["POST /api/auth/logout-admin"]);
  assert.deepEqual(cleared, []);
  assert.deepEqual(events, []);
});

test("production session cookies stay Secure unless explicitly running Retail Local over HTTP", async () => {
  const { secureSessionCookie } = await import("../../apps/web/lib/auth/sessionCookie.ts");
  const previous = {
    nodeEnv: process.env.NODE_ENV,
    deployment: process.env.BMS_DEPLOYMENT_MODE,
    cookie: process.env.COOKIE_SECURE,
  };
  try {
    process.env.NODE_ENV = "production";
    process.env.BMS_DEPLOYMENT_MODE = "cloud";
    delete process.env.COOKIE_SECURE;
    assert.equal(secureSessionCookie(), true);
    process.env.COOKIE_SECURE = "0";
    assert.equal(secureSessionCookie(), true);
    process.env.BMS_DEPLOYMENT_MODE = "retail-local";
    assert.equal(secureSessionCookie(), false);
    delete process.env.COOKIE_SECURE;
    assert.equal(secureSessionCookie(), true);
    process.env.NODE_ENV = "development";
    assert.equal(secureSessionCookie(), false);
  } finally {
    for (const [key, value] of [
      ["NODE_ENV", previous.nodeEnv],
      ["BMS_DEPLOYMENT_MODE", previous.deployment],
      ["COOKIE_SECURE", previous.cookie],
    ] as const) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("production database connections reject missing credentials before using defaults", async () => {
  const { requireProductionDatabaseConfig, databaseEnv } = await import("../../apps/web/lib/dbConfig.ts");
  const keys = ["NODE_ENV", "POSTGRES_HOST", "POSTGRES_DB", "POSTGRES_USER", "POSTGRES_PASSWORD"] as const;
  const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  try {
    process.env.NODE_ENV = "production";
    for (const key of keys.slice(1)) delete process.env[key];
    assert.throws(() => requireProductionDatabaseConfig(), /POSTGRES_HOST/);
    assert.equal(databaseEnv("POSTGRES_PASSWORD", "app"), undefined);
    const db = await import(`../../apps/web/lib/db.ts?missing=${randomUUID()}`);
    await assert.rejects(() => db.query("SELECT 1"), /POSTGRES_HOST/);
    await assert.rejects(() => db.getClient(), /POSTGRES_HOST/);
    for (const key of keys.slice(1)) process.env[key] = "test-only";
    assert.doesNotThrow(() => requireProductionDatabaseConfig());
    process.env.POSTGRES_PASSWORD = " test-only ";
    assert.equal(databaseEnv("POSTGRES_PASSWORD", "app"), " test-only ");
    delete process.env.POSTGRES_PASSWORD;
    assert.throws(() => requireProductionDatabaseConfig(), /POSTGRES_PASSWORD/);
    process.env.NODE_ENV = "test";
    assert.doesNotThrow(() => requireProductionDatabaseConfig());
    assert.equal(databaseEnv("POSTGRES_PASSWORD", "app"), "app");
  } finally {
    for (const key of keys) {
      const value = previous[key];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
