import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createKioskDiagnosticQueue } from "../src/diagnostic-queue.mjs";
import { createKioskDiagnostics, writeCrashMarker } from "../src/diagnostics.mjs";
import { createKioskDeviceApi } from "../src/device-api.mjs";

const MINUTE = 60_000;
const branchA = { origin: "https://bms.jachoei.com", deviceToken: `bmsk_${"a".repeat(43)}` };
const branchB = { origin: "https://jachoei.com", deviceToken: `bmsk_${"b".repeat(43)}` };
const accept = (events) => ({ results: events.map((event, index) => ({ index, eventId: event.eventId, status: "accepted" })) });
const refusal = (reason, extra = {}) => Object.assign(new Error("refused"), { diagnosticReason: reason, ...extra });

/** Timers and the monotonic clock are driven by the test; files are real. */
async function fixture(run) {
  const dir = await fs.mkdtemp(join(tmpdir(), "bms-kiosk-diagnostics-"));
  const filePath = join(dir, "kiosk-diagnostics.json");
  const open = (extra = {}) => {
    const h = { sent: [], timer: null, delays: [], at: 0, respond: accept };
    h.queue = createKioskDiagnosticQueue({ filePath, platform: "win32", appVersion: "0.1.0" });
    h.diagnostics = createKioskDiagnostics({ queue: h.queue, random: () => 0.5, monotonic: () => h.at,
      upload: async (to, events) => { h.sent.push({ to, events }); return h.respond(events, to); },
      setTimer: (callback, delay) => { h.delays.push(delay); return h.timer = { callback, delay }; },
      clearTimer: (timer) => { if (h.timer === timer) h.timer = null; }, ...extra });
    h.settle = async () => { for (let i = 0; i < 3; i++) { await h.queue.summary(); await new Promise(setImmediate); } };
    h.fire = async () => { const timer = h.timer; assert.ok(timer, "a send is scheduled"); h.timer = null; timer.callback(); await h.settle(); };
    h.codes = () => h.sent.flatMap((batch) => batch.events.map((event) => event.context.errorCode));
    return h;
  };
  try { await run({ dir, filePath, open }); } finally { await fs.rm(dir, { recursive: true, force: true }); }
}

test("events recorded before the configuration is read are sent once it is known", () => fixture(async ({ open }) => {
  const h = open();
  h.diagnostics.record("kiosk.connection", "KIOSK_NETWORK");
  await h.settle();
  assert.equal(h.timer, null);
  h.diagnostics.setTarget(branchA);
  await h.fire();
  assert.deepEqual(h.codes(), ["KIOSK_NETWORK"]);
  assert.deepEqual(h.sent[0].to, branchA);
  assert.equal(h.timer, null, "nothing is scheduled when nothing is waiting");
}));

test("a success goes on until the queue is empty, one batch at a time", () => fixture(async ({ open }) => {
  const h = open();
  for (let index = 0; index < 120; index++) await h.queue.append({ action: "kiosk.page", code: "KIOSK_PAGE_BLANK" });
  let active = 0;
  h.respond = async (events) => { active++; assert.equal(active, 1); await new Promise(setImmediate); active--; return accept(events); };
  h.diagnostics.setTarget(branchA);
  await h.fire();
  while (h.sent.length < 3) await h.settle();
  await h.settle();
  assert.deepEqual(h.sent.map((batch) => batch.events.length), [50, 50, 20]);
}));

test("a new pairing never sends what the earlier branch recorded", () => fixture(async ({ open }) => {
  const h = open();
  h.diagnostics.setTarget(branchA);
  h.diagnostics.record("kiosk.connection", "KIOSK_WRONG_BRANCH");
  await h.settle();
  await h.diagnostics.startPairing();
  assert.equal(h.timer, null, "sending is off while the configuration is being replaced");
  h.diagnostics.record("kiosk.page", "KIOSK_PAGE_BLANK");
  await h.settle();
  assert.equal(h.timer, null);
  h.diagnostics.setTarget(branchB);
  await h.fire();
  assert.deepEqual(h.codes(), ["KIOSK_PAGE_BLANK"]);
  assert.deepEqual(h.sent[0].to, branchB);
  const restarted = open();
  restarted.diagnostics.setTarget(branchB);
  await restarted.fire();
  assert.deepEqual(restarted.sent, []);
}));

test("a pairing change while a batch is prepared or sent keeps the two apart", () => fixture(async ({ open }) => {
  const h = open();
  h.diagnostics.setTarget(branchA);
  h.diagnostics.record("kiosk.connection", "KIOSK_NETWORK");
  await h.settle();
  const timer = h.timer;
  h.timer = null;
  timer.callback(); // takes the batch, and the pairing changes before it leaves
  await h.diagnostics.startPairing();
  h.diagnostics.setTarget(branchB);
  await h.settle();
  assert.deepEqual(h.sent, []);

  h.diagnostics.record("kiosk.page", "KIOSK_PAGE_BLANK");
  await h.settle();
  let release;
  h.respond = () => new Promise((_resolve, reject) => { release = () => reject(refusal("token_rejected")); });
  await h.fire();
  await h.diagnostics.startPairing(); // not held up by the request still under way
  h.diagnostics.setTarget(branchA);
  h.diagnostics.record("kiosk.connection", "KIOSK_TIMEOUT");
  release();
  await h.settle();
  h.respond = accept;
  await h.fire();
  assert.deepEqual(h.sent.map((batch) => [batch.to.origin, batch.events.map((event) => event.context.errorCode)]),
    [[branchB.origin, ["KIOSK_PAGE_BLANK"]], [branchA.origin, ["KIOSK_TIMEOUT"]]],
    "the old refusal does not stop the new pairing");
}));

test("401 stops sending and keeps the events until the credential works again", () => fixture(async ({ open }) => {
  const h = open();
  h.respond = () => { throw refusal("token_rejected"); };
  h.diagnostics.setTarget(branchA);
  h.diagnostics.record("kiosk.connection", "KIOSK_REVOKED");
  await h.settle();
  await h.fire();
  assert.equal(h.timer, null);
  h.diagnostics.record("kiosk.page", "KIOSK_PAGE_BLANK");
  h.diagnostics.setTarget({ ...branchA });
  await h.settle();
  assert.equal(h.timer, null, "neither a new event nor the same configuration resumes it");
  assert.equal((await h.diagnostics.summary()).pending, 2);
  h.diagnostics.credentialAccepted();
  assert.equal(h.timer.delay, 30_000, "resumes at the retry pace, not at the health-check pace");
  h.respond = accept;
  await h.fire();
  assert.equal((await h.diagnostics.summary()).pending, 0);
  h.diagnostics.credentialAccepted();
  assert.equal(h.timer, null);
}));

test("failed sends back off from 30 seconds to 15 minutes and honour retry-after", () => fixture(async ({ open }) => {
  const h = open();
  h.respond = () => { throw refusal("network_or_timeout"); };
  h.diagnostics.setTarget(branchA);
  h.diagnostics.record("kiosk.connection", "KIOSK_NETWORK");
  await h.settle();
  const delays = [];
  for (let index = 0; index < 7; index++) {
    await h.fire();
    delays.push(h.timer.delay / 1000);
    h.diagnostics.record("kiosk.page", ["KIOSK_PAGE_BLANK", "KIOSK_PAGE_NETWORK"][index % 2]);
    await h.settle();
    assert.equal(h.timer.delay / 1000, delays.at(-1), "a new event does not shorten the wait");
  }
  assert.deepEqual(delays, [30, 60, 120, 240, 480, 900, 900]);
  h.respond = () => { throw refusal("rate_limited", { retryAfterMs: 40 * MINUTE }); };
  await h.fire();
  assert.equal(h.timer.delay, 40 * MINUTE);
  h.respond = () => ({ results: [] });
  await h.fire();
  assert.equal(h.timer.delay, 15 * MINUTE, "a malformed acknowledgement is a failed send");
  h.respond = accept;
  await h.fire();
  h.respond = () => { throw refusal("server_error"); };
  h.diagnostics.record("kiosk.renderer", "KIOSK_RENDERER_CRASHED");
  await h.settle();
  assert.equal(h.timer.delay, 5_000);
  await h.fire();
  assert.equal(h.timer.delay, 30_000, "a success resets the backoff");
}));

test("the retry delay is spread by jitter", () => fixture(async ({ open }) => {
  const delays = [];
  for (const random of [() => 0, () => 1]) {
    const h = open({ random });
    h.respond = () => { throw refusal("server_error"); };
    await h.queue.append({ action: "kiosk.page", code: "KIOSK_PAGE_BLANK" });
    h.diagnostics.setTarget(branchA);
    await h.fire();
    delays.push(h.timer.delay);
  }
  assert.deepEqual(delays, [24_000, 36_000]);
}));

test("a repeated fault is recorded once per ten minutes and recovers once", () => fixture(async ({ open }) => {
  const h = open();
  const recorded = async () => { await h.settle(); return (await h.queue.takeBatch()).map((event) => event.context.errorCode); };
  h.diagnostics.recovered();
  for (let check = 0; check < 40; check++) { // a health check every 15 seconds for ten minutes
    h.diagnostics.record("kiosk.connection", "KIOSK_NETWORK");
    h.at += 15_000;
  }
  assert.deepEqual(await recorded(), ["KIOSK_NETWORK"]);
  h.diagnostics.record("kiosk.connection", "KIOSK_NETWORK");
  h.diagnostics.record("kiosk.connection", "KIOSK_TIMEOUT");
  h.diagnostics.recovered("kiosk.maintenance");
  h.diagnostics.recovered("kiosk.connection");
  h.diagnostics.recovered("kiosk.connection");
  h.diagnostics.record("kiosk.connection", "KIOSK_NETWORK");
  assert.deepEqual(await recorded(), ["KIOSK_NETWORK", "KIOSK_NETWORK", "KIOSK_TIMEOUT", "KIOSK_RECOVERED", "KIOSK_NETWORK"]);
}));

test("device failures map to event codes; staff mistakes and cancelled checks are not faults", () => fixture(async ({ open }) => {
  const h = open();
  const fail = (action, error) => h.diagnostics.recordFailure(action, error);
  fail("kiosk.maintenance", { code: "LOCKED", httpStatus: 423 });
  fail("kiosk.maintenance", { code: "INVALID_PIN", httpStatus: 403 });
  fail("kiosk.connection", new Error("STALE"));
  fail("kiosk.connection", { code: "REVIEW_REQUIRED" });
  fail("kiosk.connection", new Error("NO_PIN"));
  fail("kiosk.connection", { code: "NETWORK", eventCode: "KIOSK_TLS" });
  fail("kiosk.connection", new TypeError("x is undefined"));
  await h.settle();
  const events = await h.queue.takeBatch();
  assert.deepEqual(events.map((event) => [event.action, event.context.errorCode, event.status, event.context.httpStatus]), [
    ["kiosk.maintenance", "KIOSK_PIN_LOCKED", "warning", 423],
    ["kiosk.connection", "KIOSK_NO_PIN", "warning", undefined],
    ["kiosk.connection", "KIOSK_TLS", "error", undefined],
    ["kiosk.unknown_operation", "KIOSK_UNKNOWN_ERROR", "error", undefined],
  ]);
}));

test("a crash marker is reported once at the next start with the time of the crash", () => fixture(async ({ dir, open }) => {
  const marker = join(dir, "kiosk-crash.json");
  writeCrashMarker(marker);
  const written = JSON.parse(await fs.readFile(marker, "utf8"));
  assert.deepEqual(Object.keys(written).sort(), ["code", "occurredAt"]);
  const h = open();
  await h.diagnostics.reportCrash(marker);
  await h.diagnostics.reportCrash(marker);
  const events = await h.queue.takeBatch();
  assert.deepEqual(events.map((event) => [event.action, event.context.errorCode, event.occurredAt]),
    [["kiosk.app", "KIOSK_APP_CRASHED", written.occurredAt]]);
  await fs.writeFile(marker, "{torn");
  await h.diagnostics.reportCrash(marker);
  assert.equal((await h.queue.takeBatch()).length, 2);
  writeCrashMarker(join(marker, "not-a-directory", "x")); // must not throw
}));

test("the upload request goes to the fixed route and names why a batch was kept", async () => {
  const seen = [];
  const json = (status, body, headers = {}) => new Response(JSON.stringify(body),
    { status, headers: { "content-type": "application/json", ...headers } });
  const upload = (response) => createKioskDeviceApi(async (url, options) => {
    seen.push({ url: String(url), options });
    return response();
  }).uploadDiagnostics(branchA.origin, branchA.deviceToken, [{ eventId: "x" }]);
  assert.deepEqual(await upload(() => json(200, { results: [] })), { results: [] });
  assert.equal(seen[0].url, "https://bms.jachoei.com/api/bms/kiosk-diagnostics/events");
  assert.equal(seen[0].options.method, "POST");
  assert.equal(seen[0].options.redirect, "manual");
  assert.equal(seen[0].options.headers["x-kiosk-device-token"], branchA.deviceToken);
  assert.equal(seen[0].options.body, "{\"events\":[{\"eventId\":\"x\"}]}");
  for (const [status, reason] of [[302, "transport_failure"], [400, "payload_rejected"], [401, "token_rejected"],
    [403, "permission_denied"], [413, "payload_rejected"], [429, "rate_limited"], [503, "server_error"]]) {
    await assert.rejects(upload(() => json(status, {})), { diagnosticReason: reason, httpStatus: status });
  }
  await assert.rejects(upload(() => json(429, {}, { "retry-after": "90" })), { retryAfterMs: 90_000 });
  await assert.rejects(upload(() => json(503, {}, { "retry-after": new Date(Date.now() + 120_000).toUTCString() })),
    (error) => error.retryAfterMs > 100_000 && error.retryAfterMs <= 120_000);
  await assert.rejects(upload(() => json(429, {}, { "retry-after": "-5" })), { retryAfterMs: undefined });
  await assert.rejects(upload(() => new Response("<html>")), { diagnosticReason: "invalid_acknowledgement" });
  await assert.rejects(upload(() => { throw new Error("net::ERR_CERT_DATE_INVALID"); }),
    { diagnosticReason: "network_or_timeout", code: "NETWORK", eventCode: "KIOSK_TLS" });
  await assert.rejects(createKioskDeviceApi(async () => { throw new Error("net::ERR_SSL_PROTOCOL_ERROR"); })
    .status(branchA.origin, "t"), { code: "NETWORK", eventCode: "KIOSK_TLS" });
});

test("hostile text in any input reaches neither the file, the upload nor the export", () => fixture(async ({ dir, filePath, open }) => {
  const secrets = [`bmsk_${"s".repeat(43)}`, "https://bms.jachoei.com/kiosk/PublicTokenValue", "739251",
    "somchai@example.com", "ร้านคุณสมชาย", "Cannot read properties at C:\\Users\\kiosk"];
  const bodies = [];
  const api = createKioskDeviceApi(async (_url, options) => {
    bodies.push(options.body);
    const events = JSON.parse(options.body).events;
    return new Response(JSON.stringify({ results: events.map((event, index) => ({ index, eventId: event.eventId,
      status: "rejected", reason: secrets[index % secrets.length], message: secrets[0] })) }),
    { headers: { "content-type": "application/json" } });
  });
  const hostileEvent = (text, pairingId) => ({ eventId: "6b1f6f0e-52d1-4f0b-8a35-0f8f6a1c2d3e", occurredAt: "2026-12-23T03:00:00.000Z",
    action: "kiosk.page", status: text, correlationId: text, pairingId, delivery: "rejected", rejectReason: text, note: text,
    context: { errorCode: "KIOSK_PAGE_BLANK", appVersion: text, platform: text, message: text, httpStatus: text, nativeCode: text, [text]: text } });
  for (const text of secrets) {
    const queue = createKioskDiagnosticQueue({ filePath, platform: text, appVersion: text });
    const marker = join(dir, "marker.json");
    await queue.append({ action: "kiosk.page", code: "KIOSK_PAGE_BLANK" });
    const state = JSON.parse(await fs.readFile(filePath, "utf8"));
    state.events.push(hostileEvent(text, state.pairingId), { ...hostileEvent(text, text), action: text });
    state.gaps.push({ gapId: text, reason: text, count: 1, from: text, to: text, recordedAt: text });
    Object.assign(state, { lastUploadFailure: text, extra: text });
    await fs.writeFile(filePath, JSON.stringify(state));

    const h = open({ upload: ({ origin, deviceToken }, events) => api.uploadDiagnostics(origin, deviceToken, events) });
    const { diagnostics } = h;
    diagnostics.record(text, text, { httpStatus: text, nativeCode: text });
    diagnostics.record("kiosk.page", "KIOSK_PAGE_NETWORK", { httpStatus: text, nativeCode: text, message: text, url: text });
    diagnostics.recordFailure("kiosk.connection", Object.assign(new Error(text), { code: text, eventCode: text, httpStatus: text }));
    diagnostics.recordFailure(text, { code: "NETWORK", message: text, stack: text });
    diagnostics.recovered(text);
    await fs.writeFile(marker, JSON.stringify({ code: text, occurredAt: text }));
    await diagnostics.reportCrash(marker);
    await h.queue.fail(text);
    diagnostics.setTarget({ origin: branchA.origin, deviceToken: secrets[0] });
    await h.fire();
    while (!(await diagnostics.summary()).rejected) await h.settle();
    await diagnostics.exportTo(join(dir, "export.json"));
    const outputs = { file: await fs.readFile(filePath, "utf8"), upload: bodies.join("\n"),
      export: await fs.readFile(join(dir, "export.json"), "utf8") };
    assert.ok(outputs.upload.includes("KIOSK_PAGE_NETWORK") && outputs.export.includes("KIOSK_PAGE_NETWORK"));
    for (const [name, content] of Object.entries(outputs)) {
      for (const secret of secrets) for (const form of [secret, JSON.stringify(secret).slice(1, -1), encodeURIComponent(secret)]) {
        assert.equal(content.includes(form), false, `${name} leaks an input`);
      }
    }
  }
}));
