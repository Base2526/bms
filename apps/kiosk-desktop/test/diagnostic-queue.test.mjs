import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createKioskDiagnosticQueue, BATCH_SIZE, MAX_EVENTS, MAX_GAPS } from "../src/diagnostic-queue.mjs";

const DAY = 24 * 60 * 60 * 1000;
const START = Date.parse("2026-12-23T03:00:00.000Z");
const fault = { action: "kiosk.connection", code: "KIOSK_NETWORK" };

async function fixture(run) {
  const dir = await fs.mkdtemp(join(tmpdir(), "bms-kiosk-queue-"));
  const filePath = join(dir, "kiosk-diagnostics.json");
  const clock = { at: START };
  const open = (extra = {}) => createKioskDiagnosticQueue({ filePath, platform: "win32",
    appVersion: "0.1.0-pilot.17", now: () => clock.at, ...extra });
  const saved = async () => JSON.parse(await fs.readFile(filePath, "utf8"));
  try { await run({ dir, filePath, clock, open, saved }); }
  finally { await fs.rm(dir, { recursive: true, force: true }); }
}
const reply = (batch, status = () => "accepted", extra = {}) => ({ results: batch.map((event, index) => ({
  index, eventId: event.eventId, status: status(event, index), ...extra })) });

test("an event survives a restart and is deleted only when the server has it", () => fixture(async ({ open, saved }) => {
  const queue = open();
  await queue.append({ ...fault, httpStatus: 503 });
  await queue.append(fault);
  await queue.append(fault);
  const reopened = open();
  const batch = await reopened.takeBatch();
  assert.equal(batch.length, 3);
  assert.deepEqual(batch[0], { eventId: batch[0].eventId, occurredAt: "2026-12-23T03:00:00.000Z",
    action: "kiosk.connection", status: "error", correlationId: null,
    context: { errorCode: "KIOSK_NETWORK", appVersion: "0.1.0-pilot.17", platform: "win32", httpStatus: 503 } });
  assert.match(batch[0].eventId, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  const status = ["accepted", "duplicate", "rejected"];
  assert.equal(await reopened.acknowledge(batch, reply(batch, (_event, index) => status[index],
    { reason: "event_too_old" })), true);
  const { events } = await saved();
  assert.deepEqual(events.map((event) => event.eventId), [batch[2].eventId], "accepted and duplicate are gone");
  assert.equal(events[0].delivery, "rejected");
  assert.equal(events[0].rejectReason, "event_too_old");
  assert.deepEqual(await reopened.takeBatch(), [], "a rejected event is kept for export, not sent again");
}));

test("an acknowledgement that does not answer the exact batch deletes nothing", () => fixture(async ({ open, saved }) => {
  const queue = open();
  await queue.append(fault);
  await queue.append(fault);
  const malformed = [
    () => null, () => ({}), () => ({ results: "accepted" }), () => ({ accepted: 2, results: [] }),
    (batch) => ({ results: reply(batch).results.slice(0, 1) }),
    (batch) => ({ results: [...reply(batch).results, { index: 2, eventId: batch[0].eventId, status: "accepted" }] }),
    (batch) => ({ results: [reply(batch).results[0], reply(batch).results[0]] }),
    (batch) => ({ results: batch.map((event) => ({ eventId: event.eventId, status: "accepted" })) }),
    (batch) => ({ results: batch.map((_event, index) => ({ index, status: "accepted" })) }),
    (batch) => ({ results: batch.map((event, index) => ({ index: 1 - index, eventId: event.eventId, status: "accepted" })) }),
    (batch) => reply(batch, () => "ok"),
    (batch) => ({ results: [null, reply(batch).results[1]] }),
  ];
  for (const [index, build] of malformed.entries()) {
    const batch = await queue.takeBatch();
    assert.equal(batch.length, 2, `case ${index}`);
    assert.equal(await queue.acknowledge(batch, build(batch)), false, `case ${index}`);
    const state = await saved();
    assert.equal(state.events.length, 2, `case ${index}`);
    assert.equal(state.lastUploadFailure, "invalid_acknowledgement");
  }
}));

test("events of an earlier pairing are never handed out, also after a restart", () => fixture(async ({ open, saved }) => {
  const queue = open();
  await queue.append(fault);
  await queue.startPairing();
  await queue.append({ action: "kiosk.page", code: "KIOSK_PAGE_BLANK" });
  for (const reader of [queue, open()]) {
    assert.deepEqual((await reader.takeBatch()).map((event) => event.context.errorCode), ["KIOSK_PAGE_BLANK"]);
    reader.release();
  }
  assert.equal((await saved()).events.length, 2, "the earlier event is still there to export");
  assert.deepEqual(await queue.summary(), { pending: 1, rejected: 0, earlier: 1, dropped: 0 });
}));

test("a gap of an earlier pairing is not reported under the new one", () => fixture(async ({ open, clock }) => {
  const queue = open();
  await queue.append(fault);
  await queue.startPairing();
  clock.at += 31 * DAY;
  await queue.append(fault);
  const batch = await queue.takeBatch();
  assert.deepEqual(batch.map((event) => event.action), ["kiosk.connection"]);
  assert.equal((await queue.summary()).dropped, 1);
}));

test("when the new pairing cannot be saved, a restart must not send the old events", () => fixture(async ({ open, filePath }) => {
  let full = false;
  const queue = open({ io: { ...fs, writeFile: (...args) => full
    ? Promise.reject(Object.assign(new Error("full"), { code: "ENOSPC" })) : fs.writeFile(...args) } });
  await queue.append(fault);
  full = true;
  await queue.startPairing();
  await assert.rejects(fs.readFile(filePath), { code: "ENOENT" });
  assert.deepEqual(await open().takeBatch(), []);
  full = false;
  await queue.append(fault);
  assert.equal((await queue.takeBatch()).length, 1);
  assert.equal((await queue.summary()).earlier, 1, "nothing was lost while the app kept running");
}));

test("a full disk does not stop sending, and a failed append says so", () => fixture(async ({ open }) => {
  const queue = open({ io: { ...fs, writeFile: () => Promise.reject(new Error("disk full")) } });
  await assert.rejects(queue.append(fault));
  const batch = await queue.takeBatch();
  assert.equal(batch.length, 1);
  assert.equal(await queue.acknowledge(batch, reply(batch)), true);
  assert.deepEqual(await queue.takeBatch(), []);
}));

test("over the limit the oldest events become one counted gap", () => fixture(async ({ open, clock, saved }) => {
  const queue = open();
  for (let index = 0; index < MAX_EVENTS + 3; index++) {
    clock.at = START + index * 1000;
    await queue.append(fault);
  }
  const state = await saved();
  assert.equal(state.events.length, MAX_EVENTS);
  assert.deepEqual(state.gaps.map(({ reason, count, from, to }) => ({ reason, count, from, to })),
    [{ reason: "local_capacity", count: 3, from: "2026-12-23T03:00:00.000Z", to: "2026-12-23T03:00:02.000Z" }]);
  const batch = await queue.takeBatch();
  assert.equal(batch.length, BATCH_SIZE);
  assert.equal(batch[0].action, "kiosk.diagnostic_gap");
  assert.equal(batch[0].status, "warning");
  assert.deepEqual(batch[0].context, { errorCode: "KIOSK_DIAGNOSTIC_GAP", platform: "win32",
    appVersion: "0.1.0-pilot.17", droppedCount: 3, gapFrom: "2026-12-23T03:00:00.000Z",
    gapTo: "2026-12-23T03:00:02.000Z", gapReason: "local_capacity" });
  // The reply is lost, then more is dropped: the sent gap keeps its number and the rest is new.
  await queue.fail("network_or_timeout");
  await queue.append(fault);
  assert.deepEqual((await saved()).gaps.map((gap) => gap.count), [3, 1]);
  const again = await queue.takeBatch();
  assert.equal(again[0].eventId, batch[0].eventId);
  assert.equal(again[0].context.droppedCount, 3);
  assert.equal(await queue.acknowledge(again, reply(again)), true);
  assert.deepEqual((await saved()).gaps, [], "a gap goes away only once acknowledged");
}));

test("events being sent are not dropped to make room", () => fixture(async ({ open }) => {
  const queue = open();
  for (let index = 0; index < MAX_EVENTS; index++) await queue.append(fault);
  const batch = await queue.takeBatch();
  await queue.append(fault);
  assert.equal(await queue.acknowledge(batch, reply(batch)), true);
  assert.deepEqual(await queue.summary(), { pending: MAX_EVENTS - BATCH_SIZE, rejected: 0, earlier: 0, dropped: 1 });
}));

test("after 30 days an event becomes a gap that the server can still accept", () => fixture(async ({ open, clock }) => {
  await open().append(fault);
  clock.at += 30 * DAY + 1000;
  const [gap, ...others] = await open().takeBatch();
  assert.deepEqual(others, []);
  assert.equal(gap.context.gapReason, "local_retention");
  assert.equal(gap.context.gapFrom, "2026-12-23T03:00:00.000Z");
  assert.equal(gap.occurredAt, new Date(clock.at).toISOString(), "the gap itself is recent");
  // Still unsent a month later: renewed instead of being refused as too old.
  clock.at += 31 * DAY;
  const [renewed] = await open().takeBatch();
  assert.notEqual(renewed.eventId, gap.eventId);
  assert.equal(renewed.occurredAt, new Date(clock.at).toISOString());
  assert.equal(renewed.context.droppedCount, 1);
}));

test("the list of gaps is bounded without losing the count", () => fixture(async ({ open, saved, filePath }) => {
  const queue = open();
  await queue.append(fault);
  const state = await saved();
  state.gaps = Array.from({ length: MAX_GAPS + 20 }, (_, index) => ({ gapId: randomUUID(),
    pairingId: state.pairingId, reason: index % 2 ? "local_capacity" : "local_retention", count: 2,
    from: "2026-12-20T00:00:00.000Z", to: "2026-12-21T00:00:00.000Z", recordedAt: "2026-12-21T00:00:00.000Z",
    sealed: false, delivery: "pending" }));
  await fs.writeFile(filePath, JSON.stringify(state));
  const reopened = open();
  assert.equal((await reopened.summary()).dropped, (MAX_GAPS + 20) * 2);
  const { gaps } = await saved();
  assert.equal(gaps.length, MAX_GAPS);
  assert.equal(gaps[0].reason, "gap_summary_rotated");
}));

test("a damaged file is set aside and reported, and recording goes on", () => fixture(async ({ open, filePath, saved }) => {
  for (const damaged of ["{\"version\":1,\"events\":[", "null", "[]", "{\"version\":2,\"events\":[],\"gaps\":[]}", ""]) {
    await fs.writeFile(filePath, damaged);
    const queue = open();
    await queue.append(fault);
    assert.equal(await fs.readFile(`${filePath}.unreadable`, "utf8"), damaged);
    const state = await saved();
    assert.equal(state.events.length, 1);
    assert.deepEqual(state.gaps.map((gap) => [gap.reason, gap.count]), [["journal_unreadable", 1]]);
    assert.equal((await queue.takeBatch()).length, 2);
  }
}));

test("an unreadable file is not overwritten while it cannot be set aside", () => fixture(async ({ open, filePath }) => {
  await fs.writeFile(filePath, "damaged");
  const queue = open({ io: { ...fs, rename: () => Promise.reject(Object.assign(new Error("busy"), { code: "EBUSY" })) } });
  await assert.rejects(queue.append(fault));
  await queue.startPairing();
  assert.equal(await fs.readFile(filePath, "utf8"), "damaged");
  assert.equal((await queue.summary()).earlier, 1);
}));

test("single damaged entries are dropped as gaps and the rest is kept", () => fixture(async ({ open, filePath, saved }) => {
  const queue = open();
  await queue.append(fault);
  const state = await saved();
  state.events.push(null, { ...state.events[0], eventId: "not-a-uuid" }, { ...state.events[0], action: "kiosk.other" });
  state.gaps.push({ reason: "local_capacity", count: -1 });
  await fs.writeFile(filePath, JSON.stringify(state));
  assert.equal((await open().summary()).pending, 1);
  assert.deepEqual((await saved()).gaps.map((gap) => [gap.reason, gap.count]),
    [["journal_invalid_gap", 1], ["journal_invalid_event", 3]]);
}));

test("unknown codes are refused and context numbers are bounded", () => fixture(async ({ open }) => {
  const queue = open();
  assert.equal(await queue.append({ action: "kiosk.page", code: "KIOSK_MADE_UP" }), false);
  assert.equal(await queue.append({ action: "kiosk.made_up", code: "KIOSK_NETWORK" }), false);
  await queue.append({ action: "kiosk.page", code: "KIOSK_PAGE_NETWORK", nativeCode: -106, httpStatus: 1234 });
  await queue.append({ action: "kiosk.page", code: "KIOSK_PAGE_NETWORK", nativeCode: "-106", httpStatus: "503" });
  const [first, second] = await open().takeBatch();
  assert.equal(first.context.nativeCode, "-106", "text, as the server stores it, also after a restart");
  assert.equal("httpStatus" in first.context, false);
  assert.equal("nativeCode" in second.context || "httpStatus" in second.context, false);
}));
