// Screens failing on several devices, and a jump in sales nobody knows the result of.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import * as posDiagnostics from "../packages/pos-client-core/src/diagnosticOperations.ts";
import * as kioskDiagnostics from "../packages/pos-client-core/src/kioskDiagnostics.ts";
import { loadWithStubs } from "./testing/webhookHarness.mts";

type Counts = { devices: number; unknown_now: number; unknown_day: number };
function harness(counts: Counts | Error, webhook = true) {
  const sent: Array<{ key: string; text: string }> = [];
  const queries: string[] = [];
  const failures: unknown[] = [];
  const { maybeAlertDeviceFaults } = loadWithStubs("apps/web/lib/log/deviceAlerts.server.ts", {
    "server-only": {}, "@pos-core/diagnosticOperations": posDiagnostics, "@pos-core/kioskDiagnostics": kioskDiagnostics,
    "@/lib/db": { query: async (sql: string) => { queries.push(sql); if (counts instanceof Error) throw counts; return { rows: [counts] }; } },
    "./alertSlackServer": {
      slackWebhook: () => webhook ? "https://example.test" : null,
      sendSlackAlertOnce: async (key: string, title: string, lines: string[]) => { sent.push({ key, text: [title, ...lines].join("\n") }); },
      reportAlertFailure: (error: unknown) => failures.push(error),
    },
  });
  return { run: maybeAlertDeviceFaults as (events: unknown[]) => Promise<void>, sent, queries, failures };
}
const crash = { action: "desktop.renderer_gone", context: { errorCode: "POS_RENDERER_CRASHED" } };
const kioskCrash = { action: "kiosk.renderer", context: { errorCode: "KIOSK_RENDERER_CRASHED" } };
const lostSale = { action: "graphql.MobilePosSale", context: { errorCode: "POS_TIMEOUT", outcome: "unknown" } };
const quiet = { devices: 0, unknown_now: 0, unknown_day: 0 };

test("three devices with a dead screen alert; two do not", async () => {
  for (const event of [crash, kioskCrash]) {
    const h = harness({ ...quiet, devices: 3 });
    await h.run([event]);
    assert.deepEqual(h.sent.map((row) => row.key), ["devices::screen-failure"]);
  }
  const h = harness({ ...quiet, devices: 2 });
  await h.run([crash]);
  assert.equal(h.sent.length, 0);
});

test("unknown sales alert only when there are several and far more than usual", async () => {
  for (const [now, day, alerts] of [[4, 0, 0], [5, 0, 1], [5, 95, 1], [5, 190, 0], [9, 285, 1]] as const) {
    const h = harness({ ...quiet, unknown_now: now, unknown_day: day });
    await h.run([lostSale]);
    assert.equal(h.sent.length, alerts, `${now} now, ${day} in the day before`);
  }
});

test("ordinary events, no webhook, and a second call in the same minute never query", async () => {
  const ordinary = harness(quiet);
  await ordinary.run([{ action: "network.request", context: { errorCode: "POS_NETWORK_OFFLINE" } },
    { action: "graphql.MobilePosProducts", context: { errorCode: "POS_TIMEOUT", outcome: "unknown" } }]);
  assert.equal(ordinary.queries.length, 0);
  const silent = harness(quiet, false);
  await silent.run([crash]);
  assert.equal(silent.queries.length, 0);
  const h = harness(quiet);
  await h.run([crash]);
  await h.run([crash, lostSale]);
  assert.equal(h.queries.length, 1);
});

test("a failed check is swallowed and the message names no shop, device or error", async () => {
  const broken = harness(new Error("db down"));
  await broken.run([crash]);
  assert.equal(broken.failures.length, 1);
  const h = harness({ devices: 9, unknown_now: 9, unknown_day: 0 });
  await h.run([crash]);
  assert.equal(h.sent.length, 2);
  for (const { text } of h.sent) {
    assert.doesNotMatch(text, /[0-9a-f]{8}-|POS_|KIOSK_|tenant/);
    assert.match(text, /\/admin\/pos-devices/);
  }
});

test("the ingest service passes only rows it just stored, after commit", () => {
  const source = readFileSync(new URL("../apps/web/lib/bms/supportDiagnostics.ts", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  assert.match(source, /if \(result\.rowCount\) stored\.push\(\{ action, context \}\);/);
  assert.match(source, /await client\.query\("COMMIT"\);\n\s+void maybeAlertDeviceFaults\(stored\);/);
});
