// Kiosk events: one credential, one screen, codes only.
import assert from "node:assert/strict";
import crypto, { randomUUID } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { promisify } from "node:util";
import { gzip } from "node:zlib";
import test from "node:test";

import * as posDiagnostics from "../packages/pos-client-core/src/diagnosticOperations.ts";
import * as kioskDiagnostics from "../packages/pos-client-core/src/kioskDiagnostics.ts";
import { readBoundedWebhookText } from "../apps/web/lib/bms/webhookBody.ts";
import { loadWithStubs } from "./testing/webhookHarness.mts";

const CREDENTIAL = `bmsk_${"K".repeat(43)}`;
const shop = { tenantId: randomUUID(), locationId: randomUUID(), deviceId: randomUUID() };
const HOSTILE = ["https://jachoei.com/kiosk/secret-token", "482913", "somchai@example.com", "0812345678", "สมชาย ใจดี", CREDENTIAL];

function harness(options: { workflow?: "restaurant" | "retail" | null; admission?: { status: number; retryAfter: number } } = {}) {
  const inserts: any[][] = [];
  const lookups: string[] = [];
  const client = {
    async query(sql: string, params: any[] = []) {
      if (sql.includes("FROM bms_locations")) return { rows: [{ id: shop.locationId }] };
      if (/FROM bms_\w+devices/.test(sql)) { lookups.push(/FROM (bms_\w+devices)/.exec(sql)![1]); return { rows: [{ id: shop.deviceId }] }; }
      if (sql.includes("INSERT INTO bms_support_events")) { inserts.push(params); return { rowCount: 1, rows: [] }; }
      return { rows: [], rowCount: 0 };
    },
    release() {},
  };
  const service = loadWithStubs("apps/web/lib/bms/supportDiagnostics.ts", {
    "server-only": {}, crypto: { ...crypto, default: crypto }, zlib: { gzip }, util: { promisify },
    "@/lib/db": { getClient: async () => client, query: async () => ({ rows: [] }) },
    "@/lib/storage": {}, "@/lib/mailer": {}, "./tenant": { beginTenantTx: async () => {} },
    "@pos-core/diagnosticOperations": posDiagnostics, "@pos-core/kioskDiagnostics": kioskDiagnostics,
    "@/lib/log/deviceAlerts.server": { maybeAlertDeviceFaults: async () => {} },
  });
  let identified = 0;
  const { POST } = loadWithStubs("apps/web/app/api/bms/kiosk-diagnostics/events/route.ts", {
    "next/server": { NextResponse: { json: (body: unknown, init?: ResponseInit) => Response.json(body, init) } },
    "@/lib/bms/kioskDeviceIdentity": { kioskDeviceIdentity: async () => {
      identified++; return options.workflow === null ? null : { ...shop, workflow: options.workflow ?? "restaurant" };
    } },
    "@/lib/bms/restaurantKioskEdge": { checkRestaurantKioskRateLimit: async () => options.admission ?? { status: 200, retryAfter: 0 } },
    "@/lib/bms/supportDiagnostics": service, "@/lib/bms/webhookBody": { readBoundedWebhookText },
    "@/lib/log/routeError": { withRouteErrorLog: (_name: string, handler: unknown) => handler },
  });
  const post = (body: unknown) => POST(new Request("https://x.test/api/bms/kiosk-diagnostics/events", {
    method: "POST", headers: { "x-kiosk-device-token": CREDENTIAL }, body: typeof body === "string" ? body : JSON.stringify(body),
  }));
  return { post, inserts, lookups, service, identified: () => identified };
}

const event = (overrides: Record<string, unknown> = {}) => ({
  eventId: randomUUID(), occurredAt: new Date().toISOString(), action: "kiosk.renderer", status: "error",
  context: { errorCode: "KIOSK_RENDERER_CRASHED", platform: "win32", appVersion: "0.1.0-pilot.17" }, ...overrides,
});

test("shop, branch, device and workflow come from the credential, never from the body", async () => {
  for (const workflow of ["restaurant", "retail"] as const) {
    const h = harness({ workflow });
    const response = await h.post({ tenantId: "forged", events: [event({
      tenantId: randomUUID(), locationId: randomUUID(), deviceId: randomUUID(), category: "pos", sessionId: randomUUID(),
      context: { errorCode: "KIOSK_TIMEOUT", workflow: "forged", source: "desktop-pos", cashierUserId: randomUUID() },
    })] });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).accepted, 1);
    const [row] = h.inserts;
    assert.deepEqual([row[0], row[3], row[4], row[5], row[6], row[8]],
      [shop.tenantId, `kiosk:${shop.deviceId}`, shop.locationId, shop.deviceId, null, "kiosk"]);
    assert.deepEqual(JSON.parse(row[12]), { errorCode: "KIOSK_TIMEOUT", workflow, source: "kiosk" });
    assert.deepEqual(h.lookups, [`bms_${workflow}_kiosk_devices`], "never checked against the POS device table");
  }
});

test("unknown or revoked credentials, throttling and bad bodies store nothing", async () => {
  const revoked = harness({ workflow: null });
  assert.equal((await revoked.post({ events: [event()] })).status, 401);
  assert.equal(revoked.inserts.length, 0);
  for (const [status, answer] of [[410, 401], [429, 429], [503, 503]] as const) {
    const h = harness({ admission: { status, retryAfter: 7 } });
    const response = await h.post({ events: [event()] });
    assert.equal(response.status, answer);
    assert.equal(h.identified(), 0, "refused before the database is asked");
    if (status !== 410) assert.equal(response.headers.get("retry-after"), "7");
  }
  const h = harness();
  assert.equal((await h.post("not json")).status, 400);
  assert.equal((await h.post("null")).status, 400);
  assert.equal((await h.post({ events: [] })).status, 400);
  assert.equal((await h.post({ events: [event()], pad: "x".repeat(300 * 1024) })).status, 413);
  assert.equal(h.inserts.length, 0);
});

test("each item gets its own answer and only listed actions are stored", async () => {
  const h = harness();
  const items = [event(), event({ action: "pos.cashier.verify" }), event({ occurredAt: "2020-01-01T00:00:00Z" }), null,
    ...Array.from({ length: 98 }, () => event())];
  const body = await (await h.post({ events: items })).json();
  assert.equal(body.results.length, items.length);
  assert.deepEqual(body.results.map((row: any) => row.index), items.map((_, index) => index));
  assert.deepEqual(body.results.slice(0, 4).map((row: any) => row.reason ?? row.status), ["accepted", "invalid_action", "event_too_old", "invalid_event_id"]);
  assert.deepEqual([body.results[100].reason, body.results[101].reason], ["batch_limit", "batch_limit"]);
  assert.equal(h.inserts.length, 97);
});

test("no client-controlled field can carry text into the database", async () => {
  const h = harness();
  const keys = ["errorCode", "httpStatus", "durationMs", "appVersion", "platform", "nativeCode", "errorClass", "frame", "droppedCount",
    "gapFrom", "gapTo", "gapReason", "workflow", "source", "route", "message", "url", "pin", "errorName", "errorFrame", "errorDigest", "online"];
  for (const value of HOSTILE) {
    await h.post({ events: [event({ message: value, sessionId: value, correlationId: null, context: Object.fromEntries(keys.map((key) => [key, value])) }),
      event({ action: value }), event({ correlationId: value }), event({ status: value })] });
  }
  assert.equal(h.inserts.length, HOSTILE.length, "the coded part of an event survives, the rest is dropped");
  for (const row of h.inserts) {
    assert.equal(JSON.parse(row[12]).errorCode, "KIOSK_UNKNOWN_ERROR");
    for (const value of HOSTILE) assert.ok(!JSON.stringify(row).includes(value), value);
  }
});

test("an Android crash keeps its class and one position in the shell", async () => {
  const h = harness();
  await h.post({ events: [event({ action: "kiosk.app", context: { errorCode: "KIOSK_APP_CRASHED", errorClass: "IllegalStateException", frame: "KioskActivity.kt:512" } }),
    event({ action: "kiosk.app", context: { errorCode: "KIOSK_APP_CRASHED", errorClass: "SomchaiException", frame: "Kiosk0812345678.kt:1" } })] });
  assert.deepEqual(h.inserts.map((row) => { const { errorClass, frame } = JSON.parse(row[12]); return [errorClass, frame]; }),
    [["IllegalStateException", "KioskActivity.kt:512"], [undefined, undefined]]);
});

test("a native code survives as text or number, and only as a short number", async () => {
  const h = harness();
  const send = (nativeCode: unknown) => event({ context: { errorCode: "KIOSK_PAGE_NETWORK", nativeCode } });
  await h.post({ events: [send(-106), send("-106"), send(812345678), send("0812345678"), send(1.5)] });
  assert.deepEqual(h.inserts.map((row) => JSON.parse(row[12]).nativeCode), ["-106", "-106", undefined, undefined, undefined]);
});

test("the POS endpoint cannot write Kiosk rows and a Kiosk cannot write POS rows", async () => {
  const h = harness();
  const base = { tenantId: shop.tenantId, actorId: `pos:${shop.deviceId}` };
  const asPos = await h.service.recordSupportEventsDetailed({ ...base, events: [event({ category: "kiosk" })] });
  assert.equal(asPos.results[0].reason, "invalid_category");
  const asKiosk = await h.service.recordSupportEventsDetailed({ ...base, kioskWorkflow: "retail", events: [event({ category: "pos", action: "health.failed" })] });
  assert.equal(asKiosk.results[0].reason, "invalid_category");
  const posAuth = readFileSync(new URL("../apps/web/app/api/pos/diagnostics/events/route.ts", import.meta.url), "utf8");
  assert.doesNotMatch(posAuth, /x-kiosk-device-token/);
  assert.deepEqual(readdirSync(new URL("../apps/web/app/api/bms/kiosk-diagnostics/", import.meta.url), { recursive: true }).map(String).filter((f) => f.endsWith(".ts")).length, 1);
  assert.doesNotMatch(readFileSync(new URL("../apps/web/app/api/bms/kiosk-diagnostics/events/route.ts", import.meta.url), "utf8"), /export const GET/);
});

test("every code, action and class a shell can send is one the server knows", () => {
  const literals = (text: string, pattern: RegExp) => new Set(text.match(pattern) ?? []);
  const shells = [new URL("../apps/kiosk-desktop/src/", import.meta.url), new URL("../apps/kiosk-android/app/src/main/java/com/jachoei/bms/kiosk/", import.meta.url)];
  for (const directory of shells) {
    assert.ok(existsSync(directory));
    const text = readdirSync(directory).map((file) => readFileSync(new URL(file, directory), "utf8")).join("\n");
    const codes = literals(text, /(?<=["'])KIOSK_[A-Z_]+(?=["'])/g);
    // Answers of the order API that a shell reads, never codes it reports.
    for (const answer of ["KIOSK_UNAVAILABLE", "KIOSK_PAUSED"]) codes.delete(answer);
    assert.ok(codes.size >= 15, `${directory.pathname} reports its failures`);
    for (const code of codes) assert.ok(kioskDiagnostics.KIOSK_DIAGNOSTIC_CODES.has(code), code);
    const actions = literals(text, /(?<=["'])kiosk\.(?:startup|app|renderer|page|connection|maintenance|submission|printer|diagnostic_gap|unknown_operation)\b[a-z_.]*(?=["'])/g);
    assert.ok(actions.size >= 5);
    for (const action of actions) assert.ok(kioskDiagnostics.KIOSK_DIAGNOSTIC_ACTIONS.has(action), action);
  }
});

test("every Kotlin file of the shell is a frame the server accepts", () => {
  for (const file of readdirSync(new URL("../apps/kiosk-android/app/src/main/java/com/jachoei/bms/kiosk/", import.meta.url)).filter((name) => name.endsWith(".kt"))) {
    assert.equal(kioskDiagnostics.safeKioskFrame(`${file}:12`), `${file}:12`);
  }
});
