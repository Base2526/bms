import { mkdirSync, writeFileSync } from "node:fs";
import { readFile, rm } from "node:fs/promises";
import { dirname } from "node:path";
import { performance } from "node:perf_hooks";
import { codeForFailure } from "./diagnostic-codes.mjs";

const SEND_DELAY_MS = 5_000;
const BACKOFF_MIN_MS = 30_000;
const BACKOFF_MAX_MS = 15 * 60_000;
const RETRY_AFTER_MAX_MS = 24 * 60 * 60_000;
const REPEAT_MS = 10 * 60_000;

/**
 * Records coded events and sends them in the background. Nothing here is awaited by a screen,
 * and no failure leaves this module: ordering must not depend on it.
 */
export function createKioskDiagnostics({ queue, upload, monotonic = () => performance.now(),
  random = Math.random, setTimer = setTimeout, clearTimer = clearTimeout }) {
  const unrecovered = new Map(); // action -> Map(code -> when it was last recorded)
  let target = null;
  let refused = false;
  let failures = 0;
  let timer = null;
  let flushing = false;
  let flushAgain = false;

  function cancelTimer() {
    if (timer !== null) clearTimer(timer);
    timer = null;
  }
  // An armed timer is never brought forward, so new events cannot shorten a backoff.
  function schedule(delay = SEND_DELAY_MS) {
    if (timer !== null || !target || refused) return;
    timer = setTimer(() => { timer = null; void flush(); }, delay);
  }
  function backOff(retryAfterMs = 0) {
    cancelTimer();
    const base = Math.min(BACKOFF_MAX_MS, BACKOFF_MIN_MS * 2 ** Math.max(0, failures - 1));
    schedule(Math.max(Math.round(base * (0.8 + 0.4 * random())),
      Math.min(RETRY_AFTER_MAX_MS, Number.isFinite(retryAfterMs) ? retryAfterMs : 0)));
  }

  async function flush() {
    if (flushing) { flushAgain = true; return; }
    flushing = true;
    const to = target;
    try {
      while (to && target === to && !refused) {
        const batch = await queue.takeBatch();
        // The pairing may have changed meanwhile; these events must not go out with either credential.
        if (!batch.length || target !== to) { queue.release(); break; }
        let failure = null;
        let answered = false;
        try { answered = await queue.acknowledge(batch, await upload(to, batch)); }
        catch (error) {
          failure = error;
          await queue.fail(error?.diagnosticReason);
        }
        if (target !== to) break;
        if (answered) { failures = 0; continue; }
        failures++;
        if (failure?.diagnosticReason === "token_rejected") { refused = true; cancelTimer(); }
        else backOff(failure?.retryAfterMs);
        break;
      }
    } catch { queue.release(); }
    finally {
      flushing = false;
      if (flushAgain) { flushAgain = false; schedule(); }
    }
  }

  function append(event) {
    return queue.append(event).finally(() => schedule());
  }

  const diagnostics = {
    /** The same fault is recorded again only after it recovered, or after ten minutes. */
    record(action, code, details = {}) {
      const seen = unrecovered.get(action) ?? new Map();
      const at = monotonic();
      if (seen.has(code) && at - seen.get(code) < REPEAT_MS) return;
      seen.set(code, at);
      unrecovered.set(action, seen);
      append({ action, code, httpStatus: details.httpStatus, nativeCode: details.nativeCode }).catch(() => {});
    },
    recordFailure(action, error) {
      const code = codeForFailure(error);
      if (!code) return;
      diagnostics.record(code === "KIOSK_UNKNOWN_ERROR" ? "kiosk.unknown_operation" : action, code,
        { httpStatus: error?.httpStatus });
    },
    /** One KIOSK_RECOVERED per action that had failed; without arguments, for all of them. */
    recovered(...actions) {
      for (const action of actions.length ? actions : [...unrecovered.keys()]) {
        if (unrecovered.delete(action)) append({ action, code: "KIOSK_RECOVERED" }).catch(() => {});
      }
    },
    /** Send with this configuration. A repeated call with the same one changes nothing. */
    setTarget(next) {
      if (target && next && target.origin === next.origin && target.deviceToken === next.deviceToken) return;
      cancelTimer();
      target = next ? { origin: next.origin, deviceToken: next.deviceToken } : null;
      refused = false;
      failures = 0;
      schedule();
    },
    /** Call before a different configuration is written; sending stays off until setTarget(). */
    startPairing() {
      diagnostics.setTarget(null);
      return queue.startPairing();
    },
    /** The server accepted this credential again after it had refused an upload. */
    credentialAccepted() {
      if (!refused) return;
      refused = false;
      backOff();
    },
    async reportCrash(markerFile) {
      try {
        let text;
        try { text = await readFile(markerFile, "utf8"); }
        catch (error) { if (error?.code === "ENOENT") return; }
        let occurredAt;
        try { occurredAt = JSON.parse(text).occurredAt; } catch { /* a torn marker is still a crash */ }
        if (!(Date.parse(occurredAt) <= Date.now())) occurredAt = undefined;
        unrecovered.set("kiosk.app", new Map([["KIOSK_APP_CRASHED", monotonic()]]));
        await append({ action: "kiosk.app", code: "KIOSK_APP_CRASHED", occurredAt });
        await rm(markerFile, { force: true });
      } catch { /* the marker stays for the next start */ }
    },
    summary: () => queue.summary(),
    exportTo: (destination) => queue.exportTo(destination),
    stop() { diagnostics.setTarget(null); },
  };
  return diagnostics;
}

/** Synchronous, because the process is about to end. Holds a time only: never the error itself. */
export function writeCrashMarker(markerFile) {
  try {
    mkdirSync(dirname(markerFile), { recursive: true });
    writeFileSync(markerFile, JSON.stringify({ code: "KIOSK_APP_CRASHED",
      occurredAt: new Date().toISOString() }), { mode: 0o600 });
  } catch { /* the original crash must stay the only failure */ }
}
