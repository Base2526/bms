import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createConnectionJournal } from "../src/connection-diagnostics.mjs";
import { createKitchenPrinter } from "../src/kitchen-printer.mjs";
import { createPrintDiagnostics, PRINT_FAULT_CODES, printBlockCode } from "../src/print-diagnostics.mjs";
import { createReceiptPrinter } from "../src/receipt-printer.mjs";

const ready = process.platform === "win32" ? 0 : 3;
const blocked = process.platform === "win32" ? 0x10 : 5;
const windowWith = (print) => ({ loadURL: async () => {}, isDestroyed: () => false, destroy() {},
  webContents: { executeJavaScript: async () => 500, print } });
const receipt = (overrides = {}, print = (_options, done) => done(true)) => createReceiptPrinter({
  createWindow: () => windowWith(print), getConfig: () => ({ deviceName: "SECRET-PRINTER", paperWidth: 80 }),
  getPrinters: async () => [{ name: "SECRET-PRINTER", status: ready }], timeoutMs: 40, ...overrides,
})({ executeJavaScript: async () => "<div>receipt</div>" });

test("each receipt failure has its own code", async () => {
  assert.equal((await receipt({ getConfig: () => ({ deviceName: "", paperWidth: 80 }) })).printCode, "POS_PRINT_NOT_CONFIGURED");
  assert.equal((await receipt({ getPrinters: async () => [] })).printCode, "POS_PRINT_NOT_FOUND");
  assert.equal((await receipt({ getPrinters: async () => [{ name: "SECRET-PRINTER", status: blocked }] })).printCode, "POS_PRINT_NOT_READY");
  assert.equal((await receipt({ getPrinters: () => new Promise(() => {}) })).printCode, "POS_PRINT_TIMEOUT");
  // The driver has the job but never answered: paper may or may not have come out.
  assert.equal((await receipt({}, () => {})).printCode, "POS_PRINT_UNKNOWN");
  assert.equal((await receipt({}, (_options, done) => done(false))).printCode, "POS_PRINT_FAILED");
});

test("a kitchen ticket already handed over is unknown, and an unused station is not a fault", async () => {
  const ticket = { jobId: "j1", stationName: "Grill", label: "A1", items: [{ name: "Rice", qty: 1 }] };
  const kitchen = (routes, print) => {
    const journal = {};
    return createKitchenPrinter({ createWindow: () => windowWith(print), getConfig: () => ({ routes }),
      getPrinters: async () => [{ name: "K", status: ready }], getJournal: () => journal,
      setJournal: async (key, value) => { journal[key] = value; }, timeoutMs: 40 });
  };
  const route = { stationKey: "name:Grill", deviceName: "K", paperWidth: 80, autoPrint: true };
  assert.equal((await kitchen([route], (_options, done) => done(false))(ticket)).printCode, "POS_PRINT_UNKNOWN");
  assert.equal((await kitchen([], () => {})(ticket, { auto: true })).printCode, null);
  assert.equal((await kitchen([], () => {})(ticket)).printCode, "POS_PRINT_NOT_CONFIGURED");
});

test("the same fault is one event until it recovers, and only a real print is a recovery", () => {
  const events = [];
  let at = 0;
  const report = createPrintDiagnostics({ record: (event) => events.push(event), now: () => at });
  const failed = { ok: false, printCode: "POS_PRINT_NOT_READY", error: "driver SECRET-PRINTER 10.0.0.9" };
  report("receipt", { ok: true });
  report("receipt", failed); report("receipt", failed);
  report("kitchen", { ok: false, printCode: null });
  report("kitchen", { ok: false, printCode: "POS_PRINT_UNKNOWN" }, 30);
  report("kitchen", { ok: true, duplicate: true });
  report("receipt", { ok: true });
  assert.deepEqual(events.map((event) => [event.action, event.code]), [
    ["pos.print.receipt", "POS_PRINT_NOT_READY"], ["pos.print.kitchen", "POS_PRINT_UNKNOWN"],
    ["pos.print.receipt", "POS_RECOVERED"]]);
  assert.equal(events[1].outcome, "unknown");
  at = 5 * 60_000; report("receipt", failed); at *= 2; report("receipt", failed);
  assert.equal(events.length, 5);
  assert.doesNotMatch(JSON.stringify(events), /SECRET|10\.0\.0\.9|driver/);
  createPrintDiagnostics({ record: () => { throw new Error("disk"); } })("receipt", failed); // must not throw
});

test("why printing is blocked", () => {
  assert.equal(printBlockCode({ deviceName: "" }), "POS_PRINT_NOT_CONFIGURED");
  assert.equal(printBlockCode({ deviceName: "x", available: false }), "POS_PRINT_NOT_FOUND");
  assert.equal(printBlockCode({ deviceName: "x", available: true }), "POS_PRINT_NOT_READY");
});

test("the journal keeps print codes and screen evidence across a restart, and nothing else", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "bms-print-diagnostic-"));
  const options = { filePath: path.join(dir, "journal.json"), platform: "win32", appVersion: "0.2.14" };
  const targetKey = "a".repeat(64);
  try {
    const journal = createConnectionJournal(options);
    for (const code of PRINT_FAULT_CODES) assert.ok(await journal.append({ action: "pos.print.receipt", code, targetKey }));
    await journal.append({ action: "pos.screen.crash", code: "POS_SCREEN_CRASHED", targetKey, errorName: "TypeError",
      errorFrame: "page-150bc79800d6fd8d.js:1:2345", errorDigest: "123456" });
    await journal.append({ action: "pos.script.error", code: "POS_SCRIPT_ERROR", targetKey, errorName: "Customer 0812345678",
      errorFrame: "https://shop.example/?pin=1234", errorDigest: "0812345678" });
    const sent = [];
    await createConnectionJournal(options).flush(targetKey, async (events) => {
      sent.push(...events);
      return { results: events.map((event, index) => ({ index, eventId: event.eventId, status: "accepted" })) };
    });
    const crash = sent.find((event) => event.action === "pos.screen.crash");
    assert.equal(crash.context.errorName, "TypeError");
    assert.equal(crash.context.errorFrame, "page-150bc79800d6fd8d.js:1:2345");
    assert.equal(crash.context.errorDigest, "123456");
    const script = sent.find((event) => event.action === "pos.script.error");
    for (const key of ["errorName", "errorFrame", "errorDigest"]) assert.equal(key in script.context, false);
    assert.doesNotMatch(await readFile(options.filePath, "utf8"), /0812345678|1234|shop\.example/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
