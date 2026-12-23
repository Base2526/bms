import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import * as connection from "../packages/pos-client-core/src/connectionFailure.ts";
import * as operations from "../packages/pos-client-core/src/diagnosticOperations.ts";
import { loadWithStubs } from "./testing/webhookHarness.mts";

const TOKEN = "pos_secret-device-token-one";
const KEY = "bms.pos.deviceToken";
type Sent = { url: string; headers: Record<string, string>; events: any[] };

/** One browser with real modules; only storage, timers and the network are simulated. */
function browser(t: any, options: { path?: string; token?: string; desktop?: any; disk?: Map<string, string> } = {}) {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.parse("2026-12-23T03:00:00Z") });
  const disk = options.disk ?? new Map<string, string>();
  if (options.token !== undefined) disk.set(KEY, options.token);
  const listeners = new Map<string, (event: any) => void>();
  const session = new Map<string, string>();
  // Object.keys(localStorage) lists the stored keys, as in a browser.
  const localStorage = new Proxy({
    getItem: (key: string) => disk.get(key) ?? null,
    setItem: (key: string, value: string) => { disk.set(key, value); },
    removeItem: (key: string) => { disk.delete(key); },
  } as any, { ownKeys: () => [...disk.keys()], getOwnPropertyDescriptor: (_target, key) =>
    ({ configurable: true, enumerable: true, value: disk.get(String(key)) }) });
  const sent: Sent[] = [];
  const server = { status: 200, calls: 0, sale: (async () => { throw new TypeError("Failed to fetch https://shop/?pin=1234"); }) as (init?: any) => Promise<Response> };
  const previous = { window: (globalThis as any).window, fetch: globalThis.fetch };
  (globalThis as any).window = {
    localStorage, sessionStorage: { getItem: (key: string) => session.get(key) ?? null, setItem: (key: string, value: string) => session.set(key, value) },
    location: { pathname: options.path ?? "/pos", origin: "https://shop.example", href: `https://shop.example${options.path ?? "/pos"}` },
    navigator: { onLine: true }, ...(options.desktop ? { bmsDesktop: options.desktop } : {}),
    addEventListener: (name: string, listener: any) => listeners.set(name, listener),
    removeEventListener: (name: string) => listeners.delete(name),
  };
  globalThis.fetch = (async (url: any, init: any) => {
    if (!String(url).endsWith("/api/pos/diagnostics/events")) return server.sale(init);
    server.calls += 1;
    if (server.status !== 200) return new Response("{}", { status: server.status });
    const events = JSON.parse(init.body).events;
    sent.push({ url: String(url), headers: init.headers, events });
    return Response.json({ results: events.map((event: any, index: number) => ({ index, eventId: event.eventId, status: "accepted" })) });
  }) as typeof fetch;
  t.after(() => { (globalThis as any).window = previous.window; globalThis.fetch = previous.fetch; });
  const stubs = { "@pos-core/connectionFailure": connection, "@pos-core/diagnosticOperations": operations };
  const report = loadWithStubs("apps/web/lib/pos/posDiagnosticReport.ts",
    { ...stubs, "@/lib/supportActivity": loadWithStubs("apps/web/lib/supportActivity.ts", stubs,
      (url: any, init: any) => globalThis.fetch(url, init)) });
  const posFetch = loadWithStubs("apps/web/lib/pos/diagnosticFetch.ts",
    { ...stubs, "./posDiagnosticReport": report }, (url: any, init: any) => globalThis.fetch(url, init)).posDiagnosticFetch as typeof fetch;
  const settle = async () => { for (let turn = 0; turn < 30; turn += 1) await Promise.resolve(); await new Promise((resolve) => setImmediate(resolve)); };
  return { disk, listeners, sent, server, report, posFetch, settle,
    tick: async (ms: number) => { t.mock.timers.tick(ms); await settle(); } };
}

const sale = (posFetch: typeof fetch) => posFetch("/api/pos/sale?phone=0812345678", { method: "POST",
  headers: { "x-pos-device-token": TOKEN }, body: JSON.stringify({ pin: "1234", idempotencyKey: "original" }) });

test("a sale that fails in a normal browser is queued, then sent with the device token", async (t) => {
  const b = browser(t, { token: TOKEN });
  let calls = 0;
  const network = new TypeError("Failed to fetch https://shop/?pin=1234");
  b.server.sale = async () => { calls += 1; throw network; };
  await assert.rejects(sale(b.posFetch), (error) => error === network);
  await b.settle();
  assert.equal(calls, 1, "money requests are never retried by the diagnostics");
  assert.equal(b.report.pendingBrowserPosDiagnostics(), 1);
  const queued = [...b.disk].filter(([key]) => key !== KEY).flat().join("\n");
  assert.doesNotMatch(queued, /secret-device|1234|0812345678|original|Failed to fetch/);
  assert.equal(b.sent.length, 0, "the upload does not compete with the sale");
  await b.tick(3_000);
  assert.equal(b.sent.length, 1);
  assert.equal(b.sent[0].headers["x-pos-device-token"], TOKEN);
  const [event] = b.sent[0].events;
  assert.equal(event.category, "pos");
  assert.equal(event.action, "browser.api.request");
  assert.deepEqual([event.context.source, event.context.errorCode, event.context.outcome, event.context.route],
    ["browser-pos", "POS_NETWORK", "unknown", "/api/pos/sale"]);
  assert.equal(b.report.pendingBrowserPosDiagnostics(), 0);
});

test("the restaurant POS is named as such, and evidence survives a closed tab", async (t) => {
  const first = browser(t, { token: TOKEN, path: "/pos/restaurant" });
  await assert.rejects(sale(first.posFetch));
  await first.settle();
  t.mock.timers.reset();
  const second = browser(t, { path: "/pos/restaurant", disk: first.disk });
  second.report.startPosDiagnostics();
  await second.settle();
  assert.equal(second.sent[0].events[0].context.source, "restaurant-pos");
});

test("Desktop keeps its own journal: the browser queue is not used as well", async (t) => {
  const recorded: any[] = [];
  const b = browser(t, { token: TOKEN, desktop: { recordDiagnostic: async (event: any) => { recorded.push(event); }, getDeviceToken: async () => TOKEN } });
  await assert.rejects(sale(b.posFetch));
  b.report.reportPosScreenError("POS_SCREEN_CRASHED", new TypeError("x"));
  await b.settle();
  await b.tick(60_000);
  assert.deepEqual(recorded.map((event) => event.action).sort(), ["desktop.api.request", "pos.screen.crash"]);
  assert.deepEqual([...b.disk.keys()], [KEY]);
  assert.equal(b.server.calls, 0);
});

test("evidence never moves to another pairing", async (t) => {
  const b = browser(t, { token: TOKEN });
  await assert.rejects(sale(b.posFetch));
  await b.settle();
  b.disk.set(KEY, "pos_token-of-another-shop");
  await b.tick(60_000);
  assert.equal(b.server.calls, 0);
  await b.report.reportPosDiagnostic({ action: "browser.api.request", code: "POS_NETWORK" }, TOKEN);
  assert.equal(b.report.pendingBrowserPosDiagnostics(), 0, "an answer for the old pairing arrived late");
  b.report.startPosDiagnostics();
  assert.deepEqual([...b.disk.keys()], [KEY], "the old pairing's queue is removed");
});

test("a refused token stops uploads and an outage backs off", async (t) => {
  const b = browser(t, { token: TOKEN });
  b.server.status = 503;
  await assert.rejects(sale(b.posFetch));
  await b.settle();
  await b.tick(3_000);
  assert.equal(b.server.calls, 1);
  await b.tick(29_000);
  assert.equal(b.server.calls, 1);
  await b.tick(1_000);
  assert.equal(b.server.calls, 2);
  await b.tick(59_000);
  assert.equal(b.server.calls, 2);
  b.server.status = 401;
  await b.tick(1_000);
  assert.equal(b.server.calls, 3);
  await b.tick(3_600_000);
  assert.equal(b.server.calls, 3);
  assert.equal(b.report.pendingBrowserPosDiagnostics(), 1, "nothing is lost without an acknowledgement");
});

test("a failed screen is reported once with a safe position and no message", async (t) => {
  const b = browser(t, { token: TOKEN });
  b.report.startPosDiagnostics();
  const error = Object.assign(new TypeError("customer 0812345678"), { digest: "123456789" });
  error.stack = "TypeError: customer 0812345678\n    at pay (https://shop.example/_next/static/chunks/app/page-150bc79800d6fd8d.js:1:2345)";
  for (let count = 0; count < 5; count += 1) b.report.reportPosScreenError("POS_SCREEN_CRASHED", error);
  b.listeners.get("error")!({ error: null, message: "Script error." });
  b.listeners.get("unhandledrejection")!({ reason: Object.assign(new Error("x"), { name: "AbortError" }) });
  await b.settle();
  assert.equal(b.report.pendingBrowserPosDiagnostics(), 1);
  for (let line = 1; line <= 40; line += 1) {
    const other = new Error("noise");
    other.stack = `Error: noise\n    at f (https://shop.example/_next/static/chunks/150bc79800d6fd8d.js:${line}:1)`;
    b.listeners.get("error")!({ error: other });
  }
  await b.settle();
  assert.equal(b.report.pendingBrowserPosDiagnostics(), 10, "a loop of errors cannot flood the queue");
  await b.tick(3_000);
  const [event] = b.sent[0].events;
  assert.deepEqual([event.action, event.context.errorCode, event.context.errorName, event.context.errorFrame, event.context.errorDigest],
    ["pos.screen.crash", "POS_SCREEN_CRASHED", "TypeError", "page-150bc79800d6fd8d.js:1:2345", "123456789"]);
  assert.doesNotMatch(JSON.stringify(b.sent), /0812345678|noise|shop\.example/);
});

test("broken storage or an unpaired browser changes nothing for the cashier", async (t) => {
  const b = browser(t, {});
  await assert.rejects(sale(b.posFetch), /Failed to fetch/);
  b.report.reportPosScreenError("POS_SCRIPT_ERROR", new Error("x"));
  await b.settle();
  assert.equal(b.disk.size, 0);
  (globalThis as any).window.localStorage = { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("blocked"); } };
  b.report.startPosDiagnostics();
  await assert.rejects(sale(b.posFetch), /Failed to fetch/);
});

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8")
  .replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

test("every code and action a POS app can send is one the server knows", async () => {
  // Desktop: its own allowlist is what may leave the machine.
  const desktop = read("apps/desktop/src/connection-diagnostics.mjs");
  const list = (name: string) => {
    const body = new RegExp(`const ${name} = new Set\\(\\[([\\s\\S]*?)\\]\\)`).exec(desktop)![1];
    return [...body.matchAll(/'([^']+)'/g)].map((match) => match[1]);
  };
  const codes = new Set(list("VALID_CODES"));
  const actions = new Set(list("POS_ACTIONS"));
  assert.ok(codes.size > 20 && actions.size > 10);
  for (const name of list("ERROR_NAMES")) assert.equal(operations.safePosErrorName(name), name);
  for (const path of ["apps/desktop/src/main.mjs", "apps/desktop/src/print-diagnostics.mjs",
    "apps/mobile/src/lib/supportDiagnostics.ts", "apps/mobile/src/lib/crashReport.ts", "apps/mobile/src/lib/networkPrinter.ts",
    "apps/mobile/src/state/PrinterContext.tsx", "apps/mobile/src/state/ServerHealthContext.tsx",
    "apps/mobile/src/state/DeviceContext.tsx", "apps/mobile/src/graphql/realtimeDiagnosticTracker.ts",
    "apps/web/lib/pos/posDiagnosticReport.ts", "apps/web/lib/pos/diagnosticFetch.ts", "apps/web/lib/pos/response.ts",
    "apps/web/lib/pos/mobileFlowGraphql.ts", "packages/pos-client-core/src/connectionFailure.ts"]) {
    const source = read(path);
    for (const match of source.matchAll(/["'](POS_[A-Z][A-Z_]+)["']/g)) codes.add(match[1]);
    for (const match of source.matchAll(/action: *(?:[^"',\n]*\? *)?["']([a-z]+\.[a-z_.]+)["'](?: *: *["']([a-z_.]+)["'])?/g)) {
      actions.add(match[1]);
      if (match[2]) actions.add(match[2]);
    }
  }
  for (const known of ["POS_UI_NOT_READY", "POS_APP_CRASHED", "POS_PRINT_UNREACHABLE", "POS_SCREEN_CRASHED"]) assert.ok(codes.has(known), known);
  assert.deepEqual([...codes].filter((code) => operations.safePosDiagnosticErrorCode(code) !== code), []);
  assert.deepEqual([...actions].filter((action) => !operations.isAllowedPosDiagnosticAction(action)), []);
});

test("the server keeps a bundle position and nothing that only looks like one", async () => {
  const { safePosErrorFrame, safePosErrorDigest } = await import("../packages/pos-client-core/src/diagnosticOperations.ts");
  for (const frame of ["page-150bc79800d6fd8d.js:1:2345", "10587-95def20b1933f829.js:1:2345", "123.95def20b1933f829.js:1:9",
    "index.android.bundle:812:44", "main.jsbundle:1:0"]) assert.equal(safePosErrorFrame(frame), frame);
  for (const value of ["0890000000", "leak@example.com", "somchai.js:1:1", "page-0890000000.js:1:1", "/home/shop/page-150bc79800d6fd8d.js:1:2345",
    "page-150bc79800d6fd8d.js:1:2345 PIN 1234", "page-150bc79800d6fd8d.js:1:2345\nPIN", "https://shop.example/k/secret:1:1", 1234, null, {}]) {
    assert.equal(safePosErrorFrame(value), null, String(value));
  }
  for (const value of ["0890000000", "4111111111111111", "12a", -1]) assert.equal(safePosErrorDigest(value), null, String(value));
});
