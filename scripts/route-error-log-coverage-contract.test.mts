import assert from "node:assert/strict";
import crypto from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { loadWithStubs } from "./testing/webhookHarness.mts";
import { sanitizeLogText } from "../apps/web/lib/log/sanitize.ts";
import { safePosAttemptId } from "../packages/pos-client-core/src/connectionFailure.ts";
import { knownDiagnosticCode } from "../apps/web/scheduler/diagnostics.mjs";

// An unwrapped handler that throws answers an empty 500 and leaves no row in system_logs.
const apiRoot = path.resolve(import.meta.dirname, "../apps/web/app/api");
/** "METHOD path" -> why this handler may stay unwrapped. */
const EXEMPT: Record<string, string> = {
  "POST /api/admin/retail-local/releases": "Constant 410 for old cached admin bundles; it must answer without touching the body.",
  "OPTIONS /api/bms/web/webhook/[tenantId]": "Constant CORS preflight answer with no I/O that could fail.",
};

const routes = (readdirSync(apiRoot, { recursive: true }) as string[])
  .map((file) => file.replaceAll("\\", "/"))
  .filter((file) => /(^|\/)route\.tsx?$/.test(file))
  .map((file) => ({
    route: `/api/${file.replace(/\/route\.tsx?$/, "")}`,
    source: readFileSync(path.join(apiRoot, file), "utf8").replace(/\r\n/g, "\n"),
  }));

const METHODS = "GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS";
function unwrappedMethods(source: string): string[] {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  const wrapped = new Set([...code.matchAll(new RegExp(`export const (${METHODS})\\s*=\\s*withRouteErrorLog\\(`, "g"))].map((m) => m[1]));
  const aliases = [...code.matchAll(/export \{([^}]*)\}/g)].flatMap((m) => m[1].split(","))
    .map((item) => item.trim().split(/\s+as\s+/)).filter((pair) => new RegExp(`^(?:${METHODS})$`).test(pair.at(-1)!));
  const exported = new Set([
    ...[...code.matchAll(new RegExp(`export (?:async )?(?:function|const) (${METHODS})\\b`, "g"))].map((m) => m[1]),
    ...aliases.map(([, method]) => method),
  ]);
  for (const [local, method] of aliases) {
    if (new RegExp(`const ${local}\\s*=\\s*withRouteErrorLog\\(`).test(code)) wrapped.add(method);
  }
  return [...exported].filter((method) => !wrapped.has(method));
}

test("every exported API method is wrapped by withRouteErrorLog or exempt with a reason", () => {
  assert.ok(routes.length >= 285, `route scan found only ${routes.length} files`);
  const missing = routes.flatMap(({ route, source }) => unwrappedMethods(source).map((method) => `${method} ${route}`));
  // Equal, not a subset: an exemption that is no longer needed must be removed.
  assert.deepEqual(missing.sort(), Object.keys(EXEMPT).sort());
  for (const [route, reason] of Object.entries(EXEMPT)) {
    assert.ok(reason.length >= 30, `${route} needs a real reason`);
  }
});

test("the scan recognises every way a route can be exported unwrapped", () => {
  assert.deepEqual(unwrappedMethods("export async function GET() {}"), ["GET"]);
  assert.deepEqual(unwrappedMethods("export const POST = (r) => h(r);"), ["POST"]);
  assert.deepEqual(unwrappedMethods("export { h as GET, h as POST };"), ["GET", "POST"]);
  assert.deepEqual(unwrappedMethods('const h = withRouteErrorLog("/x", r);\nexport { h as GET };'), []);
  assert.deepEqual(unwrappedMethods('// export async function GET() {}\nexport const PUT = withRouteErrorLog("PUT /x", h);'), []);
});

/** Handlers that swallow an error on purpose. The reason is the review; an unused entry fails. */
const SILENT_5XX: Record<string, string> = {
  "/api/pos/server-status": "The 503 is the finding: the token check needs the database, and so would the log row. Tills poll it.",
};

/**
 * Error-handling blocks (every `catch`, and helpers that take the error) that can answer 5xx
 * without reporting it. Kept textual on purpose: the rule is about what a reader sees in the block.
 */
function silentFailures(source: string): string[] {
  const code = source.replace(/\r\n/g, "\n").replace(/^[ \t]*\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
  const block = (from: number) => {
    let depth = 1; let end = from;
    while (depth && end < code.length) { if (code[end] === "{") depth += 1; if (code[end] === "}") depth -= 1; end += 1; }
    return code.slice(from, end);
  };
  const starts = [...code.matchAll(/catch\s*(?:\([^)]*\))?\s*\{|function \w+\((?:e|err|error)\b[^)]*\)[^{]*\{/g)];
  return starts.flatMap((match) => {
    const body = block(match.index + match[0].length);
    const answers = /\breturn\b/.test(body) && /\b5\d\d\b/.test(body);
    // recordOutboundError() is the channel health record an operator already watches.
    if (!answers || /reportRouteFailure\(|recordOutboundError\(|\bthrow\b/.test(body)) return [];
    // recordJobRun() stores and logs what its callback threw, so a job route only has to
    // stay quiet about the reason. Anything awaited before it would still vanish.
    const before = code.slice(0, match.index);
    const attempt = before.slice(before.lastIndexOf("try {"));
    if (/recordJobRun\(/.test(attempt) && !/\bawait\b/.test(attempt.slice(0, attempt.indexOf("recordJobRun(")).replace(/await\s*$/, ""))) {
      return /\.message|String\(/.test(body) ? ["job route returns the raw error"] : [];
    }
    return [body.trim().slice(0, 120)];
  });
}

test("every handler that turns an error into 5xx reports it, or is listed with a reason", () => {
  const silent = routes
    .filter(({ route }) => !route.startsWith("/api/dev/")) // refused in production, and the seeder shows its error
    .flatMap(({ route, source }) => silentFailures(source).map((detail) => ({ route, detail })));
  assert.deepEqual(silent.filter(({ route }) => !(route in SILENT_5XX)), []);
  for (const [route, reason] of Object.entries(SILENT_5XX)) {
    assert.ok(silent.some((item) => item.route === route), `${route} no longer needs its exemption`);
    assert.ok(reason.length >= 40, `${route} needs a real reason`);
  }
});

test("the 5xx scan sees each way an error can disappear", () => {
  const catches = (body: string) => silentFailures(`async function h() { try { await work(); } ${body} }`);
  assert.equal(catches('catch { return json({}, { status: 503 }); }').length, 1);
  assert.equal(catches('catch (error) { console.error(error); return reply("X", 500); }').length, 1);
  assert.equal(catches('catch (error) { const status = error instanceof Known ? error.status : 503; return json({}, { status }); }').length, 1);
  assert.equal(silentFailures('function fail(error: unknown) { return json({}, { status: known(error) ? 409 : 500 }); }').length, 1);
  assert.deepEqual(catches('catch (error) { reportRouteFailure("GET /x", error); return json({}, { status: 500 }); }'), []);
  assert.deepEqual(catches('catch (error) { if (error instanceof Known) return json({}, { status: 503 }); throw error; }'), []);
  assert.deepEqual(catches('catch { return json({}, { status: 400 }); }'), []);
  const job = (attempt: string, answer: string) => silentFailures(`try { ${attempt} } catch (error) { return json(${answer}, { status: 500 }); }`);
  assert.deepEqual(job('return json(await recordJobRun("a", "cron", work));', '{ error: "JOB_FAILED" }'), []);
  assert.equal(job('return json(await recordJobRun("a", "cron", work));', '{ error: error.message }').length, 1);
  assert.equal(job('const x = await load(); await recordJobRun("a", "cron", work);', '{ error: "JOB_FAILED" }').length, 1);
});

function loadRouteError(overrides: Record<string, unknown> = {}) {
  const writes: any[][] = [];
  const lines: unknown[] = [];
  const module = loadWithStubs("apps/web/lib/log/routeError.ts", {
    "server-only": {}, crypto,
    "next/server": { NextResponse: { json: (body: unknown, init: ResponseInit) => Response.json(body, init) } },
    "@/lib/auth/server": { verifyAdminSession: async () => null },
    "@/lib/bms/adminRouteAuth": { authorizeAdminRoute: async () => ({ ok: true, tenantId: "tenant-a" }) },
    "./writeLog.server": { writeLogServer: async (...args: unknown[]) => { writes.push(args); } },
    "./logThrottle": { ERROR_WINDOW_MS: 1000, shouldLog: () => true },
    "@/lib/bms/restaurantPosErrors": { isRestaurantCheckError: () => false },
    "@/lib/bms/scheduledJobTrace": { withScheduledJobTrace: (_req: unknown, run: () => unknown) => run() },
    "@/lib/bms/requestMetrics": { recordRequestMetric: () => {} },
    "@/lib/bms/kioskErrorTenant": { kioskRequestCredential: () => null, kioskErrorTenant: async () => null },
    "./sanitize": { sanitizeLogText },
    "./errorEvidence": loadWithStubs("apps/web/lib/log/errorEvidence.ts", { "../../scheduler/diagnostics.mjs": { knownDiagnosticCode } }),
    "./faultEvidence.server": { locateEvidence: async (value: unknown) => value, writeFaultLine: (...line: unknown[]) => { lines.push(line); } },
    "@pos-core/connectionFailure": { safePosAttemptId },
    ...overrides,
  });
  return { module, writes, lines };
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 10));

test("a self-handled failure logs class, SQLSTATE and frames but no customer value", async () => {
  const { module, writes, lines } = loadRouteError();
  const fault = Object.assign(new Error('duplicate key (tax_id)=(0105551234567) buyer "บริษัท ตัวอย่าง" a@b.co\n    detail token=abc'),
    { name: "DatabaseError", code: "23505", detail: "secret detail" });
  const printed: unknown[] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => { printed.push(args); };
  try {
    module.reportRouteFailure("POST /api/bms/tax-invoice-request", fault, new Request("https://x.test/api?token=abc", { method: "POST" }));
    await settle();
  } finally { console.error = original; }
  assert.equal(writes.length, 1);
  const [level, category, message, meta] = writes[0];
  assert.deepEqual([level, category, message], ["error", "api", "route failed: POST /api/bms/tax-invoice-request"]);
  assert.equal(meta.action, "api.route.failed");
  assert.equal(meta.errorMessage, "DatabaseError (23505)");
  assert.equal(meta.sqlstate, "23505");
  assert.equal(meta.tenantId, "tenant-a");
  assert.match(meta.stack, /route-error-log-coverage-contract/);
  assert.doesNotMatch(JSON.stringify([writes, printed, lines]), /0105551234567|ตัวอย่าง|a@b\.co|token=abc|secret detail|duplicate key/);
});

test("a hostile error shape or a broken log sink never reaches the caller", async () => {
  const { module, writes } = loadRouteError({
    "./writeLog.server": { writeLogServer: async () => { throw new Error("database is down"); } },
  });
  const original = console.error;
  console.error = () => {};
  try {
    for (const value of [null, undefined, "text", { name: "x@y.z secret", code: "customer secret value" }]) {
      assert.equal(module.reportRouteFailure("GET /api/x", value), undefined);
    }
    await settle();
  } finally { console.error = original; }
  assert.equal(writes.length, 0);
});

test("wrapping keeps the route's own response object, headers and stream", async () => {
  const { module } = loadRouteError();
  const response = new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode("chunk")); c.close(); } }),
    { status: 302, headers: { "Set-Cookie": "a=1", Location: "/next", "Cache-Control": "no-store" } });
  const seen: unknown[] = [];
  const wrapped = module.withRouteErrorLog("GET /api/auth/[...nextauth]", (...args: unknown[]) => { seen.push(...args); return response; });
  const request = new Request("https://x.test/api/auth/providers");
  const context = { params: Promise.resolve({ nextauth: ["providers"] }) };
  assert.equal(await wrapped(request, context), response);
  assert.deepEqual(seen, [request, context]);
  assert.equal(await response.text(), "chunk");
});
