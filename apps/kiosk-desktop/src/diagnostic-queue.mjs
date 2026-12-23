import { randomUUID } from "node:crypto";
import * as fsPromises from "node:fs/promises";
import { dirname } from "node:path";
import { KIOSK_DIAGNOSTIC_ACTIONS, KIOSK_DIAGNOSTIC_CODES, KIOSK_DIAGNOSTIC_REASONS,
  statusForCode } from "./diagnostic-codes.mjs";

export const MAX_EVENTS = 500;
export const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
export const MAX_GAPS = 100;
export const BATCH_SIZE = 50;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}(?:[-+][A-Za-z0-9][A-Za-z0-9.-]{0,60})?$/;
const PLATFORMS = new Set(["win32", "darwin", "linux"]);

const uuidOrNull = (value) => typeof value === "string" && UUID.test(value) ? value.toLowerCase() : null;
const reasonOr = (value, fallback) => KIOSK_DIAGNOSTIC_REASONS.has(value) ? value : fallback;
function isoOrNull(value) {
  const time = typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

/** Rebuild an event from known codes and bounded integers; nothing else in `input` survives. */
function cleanEvent(input, defaults) {
  if (!KIOSK_DIAGNOSTIC_ACTIONS.has(input?.action) || !KIOSK_DIAGNOSTIC_CODES.has(input?.code)) return null;
  const context = { errorCode: input.code, appVersion: defaults.appVersion, platform: defaults.platform };
  if (Number.isInteger(input.httpStatus) && input.httpStatus >= 100 && input.httpStatus <= 599) {
    context.httpStatus = input.httpStatus;
  }
  if (Number.isInteger(input.nativeCode) && input.nativeCode >= -9999 && input.nativeCode <= 9999) {
    context.nativeCode = String(input.nativeCode); // the server keeps this field only as text
  }
  return { eventId: randomUUID(), occurredAt: isoOrNull(input.occurredAt) ?? defaults.at,
    action: input.action, status: statusForCode(input.code), correlationId: null, context,
    pairingId: defaults.pairingId, delivery: "pending" };
}

function restoreDelivery(target, item) {
  target.delivery = item.delivery === "rejected" ? "rejected" : "pending";
  if (target.delivery === "rejected") target.rejectReason = reasonOr(item.rejectReason, "server_rejected");
  return target;
}

function restoreEvent(item, defaults) {
  const eventId = uuidOrNull(item?.eventId);
  if (!eventId || !isoOrNull(item.occurredAt)) return null;
  const event = cleanEvent({ ...item.context, action: item.action, code: item.context?.errorCode,
    nativeCode: Number(item.context?.nativeCode), occurredAt: item.occurredAt }, { ...defaults, pairingId: uuidOrNull(item.pairingId),
    appVersion: VERSION.test(item.context?.appVersion) ? item.context.appVersion : defaults.appVersion });
  return event && restoreDelivery({ ...event, eventId }, item);
}

function restoreGap(item) {
  const gapId = uuidOrNull(item?.gapId);
  const [from, to, recordedAt] = [isoOrNull(item?.from), isoOrNull(item?.to), isoOrNull(item?.recordedAt)];
  if (!gapId || !from || !to || !recordedAt || !KIOSK_DIAGNOSTIC_REASONS.has(item.reason)
    || !Number.isSafeInteger(item.count) || item.count < 1) return null;
  return restoreDelivery({ gapId, pairingId: uuidOrNull(item.pairingId), reason: item.reason,
    count: item.count, from, to, recordedAt, sealed: item.sealed === true }, item);
}

/**
 * Coded events waiting for the server. The file holds no credential, credential hash, URL or shop
 * name: a random pairingId says which pairing an event belongs to, and only events of the current
 * one are ever handed out for sending.
 */
export function createKioskDiagnosticQueue({ filePath, platform, appVersion, now = Date.now, io = fsPromises }) {
  const asideFile = `${filePath}.unreadable`;
  const identity = { platform: PLATFORMS.has(platform) ? platform : "unknown",
    appVersion: VERSION.test(appVersion) ? appVersion : "unknown" };
  const inFlight = new Set();
  let work = Promise.resolve();
  let state = null;
  let savedText = null;
  let mustSetAside = false;
  let storageError = false;
  const stamp = () => new Date(now()).toISOString();

  function addGap(reason, { pairingId = state.pairingId, at = stamp(), count = 1, to = at } = {}) {
    const last = state.gaps.at(-1);
    // A gap that was already sent keeps its number: the server may have stored it even though the
    // reply was lost, and would answer "duplicate" to a larger count under the same id.
    if (last && !last.sealed && last.delivery === "pending" && last.pairingId === pairingId
      && last.reason === reason) {
      last.count += count;
      if (at < last.from) last.from = at;
      if (to > last.to) last.to = to;
      last.recordedAt = stamp();
    } else {
      state.gaps.push({ gapId: randomUUID(), pairingId, reason, count, from: at, to,
        recordedAt: stamp(), sealed: false, delivery: "pending" });
    }
  }

  function rotate() {
    const cutoff = new Date(now() - MAX_AGE_MS).toISOString();
    const drop = (event, reason) => addGap(reason, { pairingId: event.pairingId, at: event.occurredAt });
    state.events = state.events.filter((event) => {
      if (event.occurredAt >= cutoff || inFlight.has(event.eventId)) return true;
      drop(event, "local_retention");
      return false;
    });
    while (state.events.length > MAX_EVENTS) {
      const index = state.events.findIndex((event) => !inFlight.has(event.eventId));
      if (index < 0) break;
      drop(state.events.splice(index, 1)[0], "local_capacity");
    }
    for (const gap of state.gaps) {
      // The server refuses events older than the retention window, so an unsent gap is renewed.
      if (gap.delivery === "pending" && gap.recordedAt < cutoff && !inFlight.has(gap.gapId)) {
        Object.assign(gap, { gapId: randomUUID(), recordedAt: stamp(), sealed: false });
      }
    }
    if (state.gaps.length > MAX_GAPS) {
      const old = state.gaps.filter((gap) => !inFlight.has(gap.gapId))
        .slice(0, state.gaps.length - MAX_GAPS + 1);
      state.gaps = state.gaps.filter((gap) => !old.includes(gap));
      state.gaps.unshift({ gapId: randomUUID(), reason: "gap_summary_rotated",
        // A sum over several pairings belongs to none of them, so it is only exported.
        pairingId: old.every((gap) => gap.pairingId === old[0].pairingId) ? old[0].pairingId : null,
        count: old.reduce((sum, gap) => sum + gap.count, 0),
        from: old.map((gap) => gap.from).sort()[0], to: old.map((gap) => gap.to).sort().at(-1),
        recordedAt: stamp(), sealed: false, delivery: "pending" });
    }
  }

  async function save() {
    const text = JSON.stringify(state);
    if (text === savedText) return;
    try {
      await io.mkdir(dirname(filePath), { recursive: true });
      if (mustSetAside) {
        await io.rename(filePath, asideFile).catch((error) => { if (error?.code !== "ENOENT") throw error; });
        mustSetAside = false;
      }
      await io.writeFile(`${filePath}.tmp`, text, { encoding: "utf8", mode: 0o600 });
      try { await io.rename(`${filePath}.tmp`, filePath); }
      catch (error) { await io.rm(`${filePath}.tmp`, { force: true }).catch(() => {}); throw error; }
      savedText = text;
      storageError = false;
    } catch (error) { storageError = true; throw error; }
  }

  async function load() {
    if (state) return;
    const fresh = { version: 1, pairingId: randomUUID(), events: [], gaps: [], lastUploadFailure: null };
    let saved = null;
    try {
      saved = JSON.parse(await io.readFile(filePath, "utf8"));
      if (saved?.version !== 1 || !Array.isArray(saved.events) || !Array.isArray(saved.gaps)) {
        throw new Error("format");
      }
    } catch (error) {
      state = fresh;
      if (error?.code !== "ENOENT") { mustSetAside = true; addGap("journal_unreadable"); }
      return;
    }
    state = { ...fresh, pairingId: uuidOrNull(saved.pairingId) ?? fresh.pairingId,
      lastUploadFailure: reasonOr(saved.lastUploadFailure, null) };
    const defaults = { ...identity, at: stamp() };
    const restore = (items, target, restoreItem, reason) => {
      for (const item of items) {
        const clean = restoreItem(item, defaults);
        if (clean) target.push(clean); else addGap(reason);
      }
    };
    restore(saved.gaps, state.gaps, restoreGap, "journal_invalid_gap");
    restore(saved.events, state.events, restoreEvent, "journal_invalid_event");
    rotate();
  }

  /** One change at a time. `operation` never waits for the network, so callers are not held up. */
  function transact(operation) {
    const result = work.then(async () => {
      await load();
      const value = await operation();
      rotate();
      await save();
      return value;
    });
    work = result.catch(() => {});
    return result;
  }

  /** The change holds in memory even when the disk refuses it, so report its value either way. */
  async function attempt(operation) {
    let value;
    await transact(() => { value = operation(); }).catch(() => {});
    return value;
  }

  const gapEvent = (gap) => ({ eventId: gap.gapId, occurredAt: gap.recordedAt,
    action: "kiosk.diagnostic_gap", status: "warning", correlationId: null,
    context: { errorCode: "KIOSK_DIAGNOSTIC_GAP", ...identity, droppedCount: gap.count,
      gapFrom: gap.from, gapTo: gap.to, gapReason: gap.reason } });
  const sendable = (item) => item.delivery === "pending" && item.pairingId === state.pairingId;

  return {
    append(input) {
      return transact(() => {
        const event = cleanEvent(input, { ...identity, pairingId: state.pairingId, at: stamp() });
        if (event) state.events.push(event);
        return Boolean(event);
      });
    },
    /** Everything recorded so far stops being sendable. Resolves even when the disk refuses. */
    async startPairing() {
      try { await transact(() => { state.pairingId = randomUUID(); }); }
      catch {
        // The file still names the old pairing. Were the app to restart now it would send those
        // events with the new credential, so lose them instead; the next save writes the file again.
        if (!mustSetAside) await io.rm(filePath, { force: true }).catch(() => {});
      }
    },
    /** The next events to send, marked in flight until acknowledge(), fail() or release(). */
    async takeBatch() {
      let batch = [];
      try {
        await transact(() => {
          const gaps = state.gaps.filter(sendable);
          batch = [...gaps.map(gapEvent), ...state.events.filter(sendable)
            .map(({ pairingId: _pairing, delivery: _delivery, ...event }) => event)].slice(0, BATCH_SIZE);
          for (const event of batch) inFlight.add(event.eventId);
          for (const gap of gaps) if (inFlight.has(gap.gapId)) gap.sealed = true;
        });
      } catch {
        // A gap whose "already sent" mark is not on disk could grow after a restart (see addGap).
        batch = batch.filter((event) => event.action !== "kiosk.diagnostic_gap");
      }
      return batch;
    },
    release() { inFlight.clear(); },
    fail(reason) {
      inFlight.clear();
      return attempt(() => { state.lastUploadFailure = reasonOr(reason, "transport_failure"); });
    },
    /** Returns false, and keeps every event, unless the reply answers exactly the batch sent. */
    acknowledge(batch, response) {
      return attempt(() => {
        inFlight.clear();
        const results = response?.results;
        const answered = new Map();
        for (const result of Array.isArray(results) ? results : []) {
          if (Number.isInteger(result?.index) && batch[result.index]
            && batch[result.index].eventId === result.eventId
            && ["accepted", "duplicate", "rejected"].includes(result.status)) {
            answered.set(result.eventId, result);
          }
        }
        if (!Array.isArray(results) || results.length !== batch.length || answered.size !== batch.length) {
          state.lastUploadFailure = "invalid_acknowledgement";
          return false;
        }
        state.lastUploadFailure = null;
        const settle = (id) => (item) => {
          const result = answered.get(item[id]);
          if (!result) return true;
          if (result.status !== "rejected") return false;
          item.delivery = "rejected";
          item.rejectReason = reasonOr(result.reason, "server_rejected");
          return true;
        };
        state.events = state.events.filter(settle("eventId"));
        state.gaps = state.gaps.filter(settle("gapId"));
        return true;
      });
    },
    summary() {
      return attempt(() => ({
        pending: state.events.filter(sendable).length,
        rejected: state.events.filter((event) => event.delivery === "rejected").length,
        earlier: state.events.filter((event) => event.delivery === "pending" && !sendable(event)).length,
        dropped: state.gaps.reduce((sum, gap) => sum + gap.count, 0),
      }));
    },
    async exportTo(destination) {
      await attempt(() => {}); // a full system disk must not prevent an export to another one
      await io.writeFile(destination, JSON.stringify({ exportedAt: stamp(), ...identity, storageError,
        ...state }, null, 2), { encoding: "utf8", mode: 0o600 });
      return state.events.length;
    },
  };
}
