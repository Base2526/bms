// A crashed web process alerts the first time, and the record survives the process that wrote it.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { knownDiagnosticCode } from "../apps/web/scheduler/diagnostics.mjs";
import { loadWithStubs } from "./testing/webhookHarness.mts";

const SECRET = 'duplicate key "somchai@example.com" 0812345678 pin 482913';
const evidence = loadWithStubs("apps/web/lib/log/errorEvidence.ts", { "../../scheduler/diagnostics.mjs": { knownDiagnosticCode } });

function alerts(count = 1, extra: (sql: string, params: unknown[]) => unknown[] | null = () => null) {
  const sent: string[] = [];
  const claimed = new Set<unknown>();
  const module = loadWithStubs("apps/web/lib/log/alertSlackServer.ts", {
    "server-only": {}, crypto: { default: crypto, ...crypto },
    "./errorEvidence": evidence, "./faultEvidence.server": { writeFaultLine: () => {} },
    "@pos-core/diagnosticOperations": { POS_SCREEN_FAILURE_CODES: ["POS_RENDERER_CRASHED"], POS_SALE_OPERATIONS: ["MobilePosSale"] },
    "@pos-core/kioskDiagnostics": { KIOSK_SCREEN_FAILURE_CODES: ["KIOSK_RENDERER_CRASHED"] },
    "@/lib/db": { query: async (sql: string, params: unknown[] = []) => {
      const rows = extra(sql, params);
      if (rows) return { rows };
      if (sql.includes("COUNT(*)")) return { rows: [{ count }] };
      if (sql.includes("INSERT INTO slack_alert_dedupe")) {
        if (claimed.has(params[0])) return { rows: [] };
        claimed.add(params[0]);
        return { rows: [{ last_sent_at: "2026-12-23T00:00:00Z" }] };
      }
      return { rows: [], rowCount: 1 };
    } },
  }, async (_url: string, init: { body: string }) => { sent.push(init.body); return { ok: true, status: 200 }; });
  return { ...module, sent };
}

async function withWebhook(run: () => Promise<void>) {
  const old = process.env.SLACK_WEBHOOK_URL;
  process.env.SLACK_WEBHOOK_URL = "https://example.test/slack";
  try { await run(); } finally {
    if (old === undefined) delete process.env.SLACK_WEBHOOK_URL; else process.env.SLACK_WEBHOOK_URL = old;
  }
}

const crash = { level: "error", category: "process", action: "process.uncaught_exception", message: "uncaught exception", error_message: SECRET };

test("a crashed process alerts on the first occurrence and then stays quiet", () => withWebhook(async () => {
  const { maybeAlertSlackForLog, sent } = alerts(1);
  await maybeAlertSlackForLog(crash);
  assert.equal(sent.length, 1, "one crash is already an outage");
  await maybeAlertSlackForLog(crash);
  assert.equal(sent.length, 1, "a crash loop does not flood the channel");
  assert.match(sent[0], /\/admin\/logs/);
}));

test("everything else still needs three repeats", () => withWebhook(async () => {
  const { maybeAlertSlackForLog, sent } = alerts(2);
  await maybeAlertSlackForLog({ ...crash, action: "process.unhandled_rejection" });
  await maybeAlertSlackForLog({ ...crash, category: "api", action: "api.route.unhandled" });
  assert.equal(sent.length, 0);
}));

test("no alert carries an error message, a person or a session", () => withWebhook(async () => {
  const { maybeAlertSlackForLog, sent } = alerts(3);
  for (const signal of [crash, { ...crash, category: "graphql", action: "graphql.error", message: SECRET },
    { ...crash, category: "chat", action: "MESSAGE_RENDER_ERROR", message: SECRET }]) {
    await maybeAlertSlackForLog({ ...signal, created_by: 77123, session_id: "session-secret-1", correlation_id: "corr-secret-1" });
  }
  assert.equal(sent.length, 3);
  for (const body of sent) {
    for (const value of ["somchai", "0812345678", "482913", "77123", "session-secret-1", "corr-secret-1"]) assert.ok(!body.includes(value), value);
  }
}));

function crashModule(dir: string, options: { saved?: boolean } = {}) {
  const rows: Array<Record<string, unknown>> = [];
  const alerted: Array<Record<string, unknown>> = [];
  const lines: unknown[] = [];
  const module = loadWithStubs("apps/web/lib/log/processCrash.server.ts", {
    "server-only": {}, "node:fs": fs, "node:os": { default: os }, "node:path": { default: path },
    "./errorEvidence": evidence, "./serverRelease": { serverRelease: () => "900a397b8f1e" },
    "./faultEvidence.server": { locateEvidence: async (value: unknown) => value, writeFaultLine: (...args: unknown[]) => lines.push(args) },
    "./writeLog.server": { writeLogServer: async (_l: string, _c: string, message: string, meta: Record<string, unknown>) => {
      rows.push({ message, ...meta }); return options.saved ?? true;
    } },
    "./alertSlackServer": { maybeAlertSlackForLog: async (signal: Record<string, unknown>) => { alerted.push(signal); } },
  });
  return { ...module, rows, alerted, lines, file: path.join(dir, "crash.json") };
}

function thrown() {
  const error = new TypeError(SECRET);
  return Object.assign(error, { code: "23505" });
}

async function inTemp(run: (dir: string) => Promise<void>) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bms-crash-"));
  try { await run(dir); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

test("the crash is on disk before the listener returns, without the message", () => inTemp(async (dir) => {
  const { rememberCrash, file, lines } = crashModule(dir);
  rememberCrash(thrown(), file);
  const stored = fs.readFileSync(file, "utf8");
  assert.match(stored, /TypeError \(23505\)/);
  assert.match(stored, /process-crash-alert-contract\.test\.mts:\d+/);
  for (const value of ["somchai", "0812345678", "482913"]) {
    assert.ok(!stored.includes(value), value);
    assert.ok(!JSON.stringify(lines).includes(value), value);
  }
}));

test("the next process reports a crash the last one could not", () => inTemp(async (dir) => {
  const dying = crashModule(dir);
  dying.rememberCrash(thrown(), dying.file);
  const next = crashModule(dir);
  await next.reportCrash(next.file);
  assert.equal(next.rows.length, 1);
  assert.equal(next.rows[0].action, "process.uncaught_exception");
  assert.equal(next.rows[0].crashedRelease, "900a397b8f1e");
  assert.equal(next.alerted.length, 1);
  assert.ok(!fs.existsSync(next.file));
  await next.reportCrash(next.file);
  assert.equal(next.rows.length, 1, "reported once");
}));

test("a crash that could not be stored is kept for the next attempt", () => inTemp(async (dir) => {
  const broken = crashModule(dir, { saved: false });
  broken.rememberCrash(thrown(), broken.file);
  await broken.reportCrash(broken.file);
  assert.ok(fs.existsSync(broken.file), "database down: the evidence stays on disk");
  const next = crashModule(dir);
  await next.reportCrash(next.file);
  assert.equal(next.rows.length, 1);
}));

test("a damaged marker or an unwritable directory never throws", () => inTemp(async (dir) => {
  const { rememberCrash, reportCrash, file, rows } = crashModule(dir);
  fs.writeFileSync(file, `{"label":"${SECRET.replaceAll('"', "")}","frames":["x"]}`);
  await reportCrash(file);
  assert.ok(!JSON.stringify(rows).includes("somchai"), "a marker is checked again, not trusted");
  rememberCrash(thrown(), path.join(dir, "missing", "deep", "crash.json"));
  rememberCrash(undefined, file);
}));

test("instrumentation only observes: it never becomes the uncaughtException handler", () => {
  const source = fs.readFileSync(new URL("../apps/web/instrumentation.node.ts", import.meta.url), "utf8")
    .split(/\r?\n/).filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line)).join("\n");
  assert.match(source, /process\.on\("uncaughtExceptionMonitor"/);
  assert.doesNotMatch(source, /process\.on\("uncaughtException"/);
  assert.doesNotMatch(source, /console\.|\.message|\.stack/);
});
