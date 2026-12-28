import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import { resolveWebChatSession } from "../apps/web/lib/bms/webChatSession.ts";
import { signCustomerToken } from "../apps/web/lib/bms/customerSecurityToken.ts";
import { readBoundedWebhookText } from "../apps/web/lib/bms/webhookBody.ts";
import { loadWithStubs } from "./testing/webhookHarness.mts";

test("web sessions are server-issued, tenant-scoped and stable across messages", () => {
  const first = resolveWebChatSession("tenant-a", undefined);
  assert.equal(first.sessionReset, false);
  assert.notEqual(first.sessionId, first.customerRef);
  assert.deepEqual(resolveWebChatSession("tenant-a", first.sessionId), first);
  assert.throws(() => resolveWebChatSession("tenant-b", first.sessionId), /Invalid/);
  assert.throws(() => resolveWebChatSession("tenant-a", `${first.sessionId}x`), /Invalid/);
  assert.throws(() => resolveWebChatSession("tenant-a", `${first.sessionId}.`), /Invalid/);
  assert.throws(() => resolveWebChatSession("tenant-a", {}), /Invalid/);
  assert.throws(() => resolveWebChatSession("tenant-a", "x".repeat(4097)), /Invalid/);
});

test("legacy values and known CRM refs never claim an existing customer", () => {
  const old = "web-known-victim";
  const first = resolveWebChatSession("tenant-a", old);
  const second = resolveWebChatSession("tenant-a", old);
  assert.equal(first.sessionReset, true);
  assert.notEqual(first.customerRef, old);
  assert.notEqual(first.customerRef, second.customerRef);
  assert.notEqual(resolveWebChatSession("tenant-a", first.customerRef).customerRef, first.customerRef);
  assert.equal(resolveWebChatSession("tenant-a", first.sessionId).customerRef, first.customerRef);
});

test("expiry, purpose and production secret fail closed", () => {
  const now = Date.now;
  const keys = ["NODE_ENV", "BMS_CHECKOUT_SECRET", "NEXTAUTH_SECRET", "AUTH_SECRET", "JWT_SECRET"];
  const saved = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  try {
    const start = now();
    Date.now = () => start;
    const session = resolveWebChatSession("tenant-a", null);
    Date.now = () => start + 30 * 86400_000;
    assert.throws(() => resolveWebChatSession("tenant-a", session.sessionId), /Invalid/);
    Date.now = now;
    const other = signCustomerToken("customer-merge-v1", { tenantId: "tenant-a", customerRef: session.customerRef, exp: Math.floor(now()/1000)+60 });
    assert.throws(() => resolveWebChatSession("tenant-a", other.replace("customer-merge-v1", "web-chat-v1")), /Invalid/);
    keys.forEach(key => delete process.env[key]);
    process.env.NODE_ENV = "production";
    assert.throws(() => resolveWebChatSession("tenant-a", null), /secret is not configured/);
  } finally {
    Date.now = now;
    for (const key of keys) saved[key] === undefined ? delete process.env[key] : process.env[key] = saved[key];
  }
});

const TENANT_A = "00000000-0000-4000-8000-00000000000a";
const TENANT_B = "00000000-0000-4000-8000-00000000000b";
const TENANT_INACTIVE = "00000000-0000-4000-8000-0000000000ff";

test("real route keeps reply/sessionId contract, rejects forgery before pipeline, and scopes duplicate messages", async () => {
  const require = createRequire(new URL("../apps/web/package.json", import.meta.url));
  const ts = require("typescript");
  const source = readFileSync(new URL("../apps/web/app/api/bms/web/webhook/[tenantId]/route.ts", import.meta.url), "utf8");
  const calls: any[] = [];
  const claimed = new Set<string>();
  const buckets = new Map<string, number>();
  let crmEnabled = true;
  const mocks: Record<string, any> = {
    "next/server": { NextResponse: { json: (data: unknown, options: unknown) => ({ data, options }) } },
    "crypto": require("node:crypto"),
    "@/lib/bms/webChatSession": await import("../apps/web/lib/bms/webChatSession.ts"),
    "@/lib/bms/pipeline": { runPipeline: async (...args: any[]) => { calls.push(args); return { reply: "FAKE reply", quality: {} }; } },
    "@/lib/bms/channels": { getChannel: async () => null },
    "@/lib/bms/businessModules": { isBusinessModuleAccessAllowed: async (_tenant: string, required: string[]) => {
      assert.equal(required.join(), "CRM"); return crmEnabled;
    } },
    "@/lib/bms/rateLimit": { rateLimit: async (key: string, limit: number) => {
      buckets.set(key, (buckets.get(key) ?? 0) + 1);
      return { ok: buckets.get(key)! <= limit, retryAfter: 7 };
    } },
    "@/lib/bms/webhookRateLimit": loadWithStubs("apps/web/lib/bms/webhookRateLimit.ts",
      { crypto: require("node:crypto"), "./rateLimit": { rateLimit: async () => ({ ok: true }) } }),
    "@/lib/bms/webhookBody": { readBoundedWebhookText },
    "@/lib/bms/inbox": { logConversation: async (...args: any[]) => { calls.push(args); } },
    "@/lib/bms/inboundEvents": { claimInboundEvent: async (_tenant: string, _channel: string, key: string | null) => {
      if (!key) return true;
      const scoped = `${_tenant}:${_channel}:${key}`;
      if (claimed.has(scoped)) return false;
      claimed.add(scoped); return true;
    } },
    "@/lib/log/routeError": { withRouteErrorLog: (_name: string, handler: unknown) => handler },
    "@/lib/bms/publicTenant": {
      isTenantIdShape: (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value),
      isActiveTenantId: async (value: string) => value === TENANT_A || value === TENANT_B,
    },
  };
  const exports: any = {};
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText,
    { exports, require: (name: string) => { assert.ok(name in mocks, name); return mocks[name]; } });
  const post = (body: unknown, tenantId = TENANT_A, headers: Record<string, string> = {}) =>
    exports.POST(new Request("https://example.test/api/bms/web/webhook/tenant-a", {
      method: "POST", headers, body: JSON.stringify(body),
    }), { params: { tenantId } });
  crmEnabled = false;
  const closed = await post({ message: "hello", sessionId: "legacy", messageId: "one" });
  assert.equal(closed.options.status, 404);
  assert.equal(calls.length + claimed.size, 0, "a shop without CRM starts no conversation (10.179)");
  crmEnabled = true;
  const first = await post({ message: "hello", sessionId: "legacy", messageId: "one" });
  assert.equal(first.data.reply, "FAKE reply");
  assert.equal(first.data.sessionReset, true);
  assert.equal(first.options.headers["cache-control"], "no-store");
  assert.match(first.options.headers["access-control-allow-headers"], /idempotency-key/);
  assert.equal(calls.length, 2);
  assert.ok(!JSON.stringify(calls).includes(first.data.sessionId));
  const ref = calls[0][3];
  const bootstrapRetry = await post({ message: "hello", sessionId: "legacy", messageId: "one" });
  assert.equal(bootstrapRetry.data.duplicate, true);
  assert.notEqual(bootstrapRetry.data.sessionId, first.data.sessionId, "a public retry must never reveal the original bearer token");
  assert.equal(calls.length, 2, "first-message retry cannot run the pipeline again");
  const firstSignedRetry = await post({ message: "hello", sessionId: first.data.sessionId, messageId: "one" });
  assert.equal(firstSignedRetry.data.duplicate, true);
  assert.equal(calls.length, 2);
  const again = await post({ message: "next", sessionId: first.data.sessionId, messageId: "two" });
  assert.equal(calls[2][3], ref);
  assert.equal(again.data.sessionId, first.data.sessionId);
  const duplicate = await post({ message: "next", sessionId: first.data.sessionId, messageId: "two" });
  assert.equal(duplicate.data.duplicate, true);
  assert.equal(calls.length, 4);
  const stranger = await post({ message: "next", messageId: "two" });
  assert.equal(stranger.data.reply, "FAKE reply", "one visitor cannot consume another visitor's message ID");
  for (const [sessionId, tenantId] of [[first.data.sessionId + "x", TENANT_A], [first.data.sessionId, TENANT_B]]) {
    const before = calls.length;
    const bad = await post({ message: "history", sessionId }, tenantId);
    assert.equal(bad.options.status, 401);
    assert.equal(calls.length, before);
  }
  const noSession = { message: "FAKE initial order" };
  const header = { "idempotency-key": "FAKE-first-request" };
  const beforeBootstrap = calls.length;
  const newSession = await post(noSession, TENANT_A, header);
  const noSessionRetry = await post(noSession, TENANT_A, header);
  assert.equal(noSessionRetry.data.duplicate, true);
  assert.equal(calls.length, beforeBootstrap + 2);
  assert.notEqual(newSession.data.sessionId, noSessionRetry.data.sessionId);
  const otherTenant = await post(noSession, TENANT_B, header);
  assert.equal(otherTenant.data.reply, "FAKE reply");
  const beforeInvalid = calls.length;
  for (const body of [null, [], "bad", { message: "hello", messageId: "x".repeat(257) }]) {
    const invalid = await post(body);
    assert.equal(invalid.options.status, 400);
  }
  assert.equal((await post({ message: "x".repeat(64 * 1024) })).options.status, 413);
  assert.equal(calls.length, beforeInvalid);

  // A URL tenant that is not a live shop never reaches the AI pipeline or the inbox.
  for (const tenantId of ["tenant-a", "00000000-0000-4000-8000-00000000dead", TENANT_INACTIVE]) {
    const unknown = await post({ message: "FAKE spend your AI budget" }, tenantId);
    assert.equal(unknown.options.status, 404, tenantId);
  }
  assert.equal(calls.length, beforeInvalid, "unknown or inactive shops must not run the pipeline");

  // One noisy caller is stopped before the shop's own budget, whatever it sends.
  buckets.clear();
  const from = (ip: string) => ({ "x-forwarded-for": ip });
  let blocked = 0;
  for (let index = 0; index < 200; index += 1) {
    const answer = await post(index % 2 ? { message: "FAKE spam" } : { message: "x", sessionId: "bad.token" }, TENANT_A, from("203.0.113.9"));
    if (answer.options.status === 429) { blocked += 1; assert.equal(answer.options.headers["retry-after"], "7"); }
  }
  assert.equal(blocked, 140);
  assert.ok(buckets.get(`web:${TENANT_A}`)! <= 60, "refused and invalid requests spend nothing of the shop");
  assert.equal((await post({ message: "FAKE real customer" }, TENANT_A, from("203.0.113.10"))).data.reply, "FAKE reply");
  assert.ok(![...buckets.keys()].some((key) => key.includes("203.0.113")), "an address is never stored as a key");
});
