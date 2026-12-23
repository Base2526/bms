import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { loadWithStubs } from "./testing/webhookHarness.mts";
import crypto from "node:crypto";
import { sanitizeLogText } from "../apps/web/lib/log/sanitize.ts";
import { safePosAttemptId } from "../packages/pos-client-core/src/connectionFailure.ts";
import { safePosDiagnosticErrorCode, safePosDiagnosticOperation } from "../packages/pos-client-core/src/diagnosticOperations.ts";
import { knownDiagnosticCode } from "../apps/web/scheduler/diagnostics.mjs";

const evidence = loadWithStubs("apps/web/lib/log/errorEvidence.ts", {
  "../../scheduler/diagnostics.mjs": { knownDiagnosticCode },
});
const settle = () => new Promise((resolve) => setTimeout(resolve, 10));
/** Every stored stack line is one repository position, nothing else. */
const SAFE_STACK = /^(?: {4}at (?:apps|packages|node_modules)\/[\w.()[\]@+/-]+:\d+:\d+(?:\n|$))+$/;
const TRACE = "\n    at settle (/srv/PRIVATE_HOST/apps/web/lib/bms/pos.ts:42:8)\n    at async POST (/srv/PRIVATE_HOST/apps/web/app/api/pos/sale/route.ts:7:3)";
/** The message carries private text and a line forged to look like one of our frames. */
const FORGED = "Customer 0890000000 PIN 1234 customer@example.com Bearer secret\n    at leak (/app/apps/web/lib/PIN1234.ts:1:1)";
const hostileFault = (extra: Record<string, unknown>) => {
  const error = Object.assign(new Error(FORGED), extra);
  error.stack = `Error: ${FORGED}${TRACE}`;
  return error;
};
function loadRouteError(lines: unknown[], writes: any[][], overrides: Record<string, unknown> = {}) {
  return loadWithStubs("apps/web/lib/log/routeError.ts", {
    "server-only": {}, crypto: { default: crypto },
    "next/server": { NextResponse: { json: (body: unknown, init: ResponseInit) => Response.json(body, init) } },
    "@/lib/auth/server": { verifyAdminSession: async () => null },
    "@/lib/bms/adminRouteAuth": { authorizeAdminRoute: async () => ({ ok: false }) },
    "./writeLog.server": { writeLogServer: (...args: unknown[]) => { writes.push(args); } },
    "./logThrottle": { ERROR_WINDOW_MS: 1000, shouldLog: () => true },
    "@/lib/bms/restaurantPosErrors": { isRestaurantCheckError: () => false },
    "@/lib/bms/scheduledJobTrace": { withScheduledJobTrace: (_req: unknown, run: () => unknown) => run() },
    "@/lib/bms/requestMetrics": { recordRequestMetric: () => {} },
    "@/lib/bms/kioskErrorTenant": { kioskRequestCredential: () => null, kioskErrorTenant: async () => null },
    "./sanitize": { sanitizeLogText },
    "./errorEvidence": evidence,
    "./faultEvidence.server": { locateEvidence: async (value: unknown) => value, writeFaultLine: (...args: unknown[]) => { lines.push(args); } },
    "@pos-core/connectionFailure": { safePosAttemptId },
    ...overrides,
  });
}

test("received POS GraphQL failures keep the attempt ID and code position but no client operation or message", async () => {
  const writes: any[][] = [];
  const metrics: any[] = [];
  const lines: any[] = [];
  const plugin = loadWithStubs("apps/web/graphql/metricsPlugin.ts", {
    "@/lib/bms/requestMetrics": { recordRequestMetric: (value: unknown) => metrics.push(value) },
    "@/lib/log/writeLog.server": { writeLogServer: (...args: unknown[]) => writes.push(args) },
    "@/lib/log/logThrottle": { ERROR_WINDOW_MS: 1000, EXPECTED_WINDOW_MS: 1000, shouldLog: () => true },
    "./expectedErrorCodes": { isExpectedGraphqlCode: () => false },
    "@pos-core/connectionFailure": { safePosAttemptId },
    "@pos-core/diagnosticOperations": { safePosDiagnosticErrorCode, safePosDiagnosticOperation },
    "@/lib/log/errorEvidence": evidence,
    "@/lib/log/faultEvidence.server": { locateEvidence: async (value: unknown) => value, writeFaultLine: (...args: unknown[]) => { lines.push(args); } },
  });
  const listener = await plugin.metricsPlugin().requestDidStart();
  const attemptId = "53d0faad-81a4-473c-99c0-28c775abcf27";
  const context = { scope: "pos", posDevice: { tenantId: "tenant" },
    req: { headers: { get: () => attemptId } } };
  const request = { operationName: "PIN1234CustomerSecret", contextValue: context,
    errors: [{ message: "Customer 0890000000 PIN 1234", stack: "Bearer secret", extensions: { code: "customer@example.com" },
      path: ["PIN1234CustomerSecret"], originalError: hostileFault({ name: "error", code: "42703" }) }] };
  await listener.didEncounterErrors(request);
  await listener.willSendResponse(request);
  await settle();
  assert.equal(writes.length, 1);
  const [level, category, message, meta] = writes[0];
  assert.equal(level, "error");
  assert.equal(category, "graphql");
  assert.equal(message, "POS GraphQL Unknown: POS_UNKNOWN_ERROR");
  assert.equal(meta.routeName, "gql:Unknown");
  assert.equal(meta.correlationId, attemptId);
  assert.equal(meta.errorMessage, null);
  assert.match(meta.stack, SAFE_STACK);
  assert.deepEqual([meta.errorName, meta.sqlstate, meta.faultFrame], ["DatabaseError", "42703", "apps/web/lib/bms/pos.ts:42:8"]);
  assert.equal(meta.path, null);
  assert.equal(metrics[0].name, "gql:Unknown");
  assert.deepEqual(lines, [["graphql.failed", { routeName: "gql:Unknown", error: "DatabaseError (42703)",
    trail: "apps/web/lib/bms/pos.ts:42:8 < apps/web/app/api/pos/sale/route.ts:7:3", correlationId: attemptId }]], "the container log has it when Postgres does not");
  assert.doesNotMatch(JSON.stringify({ writes, metrics, lines }), /0890000000|1234|Bearer secret|customer@example.com|PRIVATE_HOST/);
});

test("received POS REST faults keep the code position without persisting exception text", async () => {
  const writes: any[][] = []; const lines: unknown[] = [];
  const module = loadRouteError(lines, writes);
  const attemptId = "53d0faad-81a4-473c-99c0-28c775abcf27";
  const request = { headers: new Headers({ "x-pos-attempt-id": attemptId }) };
  const fault = hostileFault({ name: "PIN1234Error", code: "secret error code", constraint: "Bearer secret" });
  const response = await module.withRouteErrorLog("POST /api/pos/sale", () => { throw fault; })(request);
  assert.equal(response.status, 500);
  assert.equal(response.headers.get("x-pos-attempt-id"), attemptId);
  assert.doesNotMatch(JSON.stringify(await response.json()), /1234|customer@example.com|Bearer secret/);
  await settle();
  assert.equal(writes.length, 1);
  const meta = writes[0][3];
  assert.equal(meta.correlationId, attemptId);
  assert.equal(meta.errorMessage, null);
  assert.match(meta.stack, SAFE_STACK);
  assert.equal(meta.faultFrame, "apps/web/lib/bms/pos.ts:42:8");
  assert.equal(meta.errorName, "Error");
  assert.equal(meta.sqlstate, null);
  assert.equal(meta.constraint, null);
  assert.equal(lines.length, 1, "the process log keeps a line even when the database cannot");
  assert.doesNotMatch(JSON.stringify([writes, lines]), /0890000000|1234|customer@example.com|Bearer secret|secret error code|PRIVATE_HOST/);
});

test("a POS database fault names its SQLSTATE; one without a stack stores no frame", async () => {
  const writes: any[][] = [];
  const module = loadRouteError([], writes);
  await module.withRouteErrorLog("POST /api/pos/sale", () => { throw hostileFault({ name: "error", code: "42703" }); })({ headers: new Headers() });
  await module.withRouteErrorLog("POST /api/pos/sale", () => { throw { message: FORGED, stack: FORGED }; })({ headers: new Headers() });
  await settle();
  assert.deepEqual([writes[0][3].errorName, writes[0][3].sqlstate], ["DatabaseError", "42703"]);
  assert.equal(writes[1][3].stack, null);
  assert.doesNotMatch(JSON.stringify(writes), /0890000000|1234|customer@example.com|Bearer secret/);
});

test("a Kiosk fault is evidence only, attributed by the server and never by the client", async () => {
  const writes: any[][] = []; const lines: unknown[] = [];
  const publicToken = "K".repeat(43);
  const seen: unknown[] = [];
  const module = loadRouteError(lines, writes, {
    "@/lib/bms/kioskErrorTenant": {
      kioskRequestCredential: () => publicToken,
      kioskErrorTenant: async (request: Request) => { seen.push(request); return "tenant-from-server"; },
    },
    // A signed-in administrator of another shop shares this browser.
    "@/lib/bms/adminRouteAuth": { authorizeAdminRoute: async () => ({ ok: true, tenantId: "tenant-of-admin" }) },
  });
  const request = new Request(`https://x.test/api/bms/restaurant-kiosk/${publicToken}`, { headers: { "x-tenant-id": "tenant-from-client" } });
  await module.withRouteErrorLog("POST /api/bms/restaurant-kiosk/[token]", () => { throw hostileFault({ name: "error", code: "23505" }); })(request);
  module.reportRouteFailure("GET /api/bms/retail-kiosk-device", hostileFault({}), request);
  await settle();
  assert.equal(writes.length, 2);
  assert.deepEqual(writes.map((row) => row[3].tenantId), ["tenant-from-server", "tenant-from-server"]);
  assert.equal(writes[0][3].errorMessage, null);
  assert.match(writes[0][3].stack, SAFE_STACK);
  const digest = crypto.createHash("sha256").update(publicToken).digest("hex");
  assert.ok(!JSON.stringify([writes, lines]).includes(publicToken));
  assert.ok(!JSON.stringify([writes, lines]).includes(digest.slice(0, 16)), "not even the hash of the token");
  assert.doesNotMatch(JSON.stringify([writes, lines]), /0890000000|1234|customer@example.com|Bearer secret|tenant-from-client/);
});

test("privacy migration erases historical POS server-log free text", () => {
  const migration = readFileSync(new URL("../db/migrations/10.140__bms_pos_diagnostic_lookup.sql", import.meta.url), "utf8");
  assert.match(migration, /UPDATE system_logs[\s\S]*?stack = NULL/);
  assert.match(migration, /category = 'api' AND route_name/);
  assert.match(migration, /category = 'graphql' AND route_name LIKE 'gql:%'/);
  assert.match(migration, /Mobile\|DesktopPos\|PosBootstrap\|VerifyPosCashier/);
});
