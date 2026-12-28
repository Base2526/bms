"use client";

// One way out for every POS diagnostic. BMS POS+ Desktop has its own journal behind the bridge; a
// normal browser keeps the same coded events in localStorage and uploads them with the device token.
// Exactly one of the two is used, so an event is never recorded twice.

import { posErrorEvidence, safePosDiagnosticRoute } from "@pos-core/diagnosticOperations";
import { flushSupportActivity, localSupportEvidenceSummary, recordSupportActivity } from "@/lib/supportActivity";

export type PosDiagnosticInput = Parameters<NonNullable<NonNullable<Window["bmsDesktop"]>["recordDiagnostic"]>>[0];

/** Same key as POS_DEVICE_TOKEN_KEY; importing that module here would make a cycle. */
const TOKEN_KEY = "bms.pos.deviceToken";
const QUEUE_PREFIX = "bms.support.activity.v2.pos-web-";
const SEND_AFTER_MS = 3_000;
const RETRY_BASE_MS = 30_000;
const RETRY_MAX_MS = 15 * 60_000;

let timer: ReturnType<typeof setTimeout> | null = null;
let sending: Promise<void> | null = null;
let failures = 0;
let rejectedToken: string | null = null;

function browserToken(): string {
  if (typeof window === "undefined" || window.bmsDesktop) return "";
  try { return window.localStorage.getItem(TOKEN_KEY) ?? ""; } catch { return ""; }
}

/** Separates one pairing's queue from the next. The token itself never becomes part of a key. */
function scopeOf(token: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let index = 0; index < token.length; index += 1) {
    a = Math.imul(a ^ token.charCodeAt(index), 2654435761);
    b = Math.imul(b ^ token.charCodeAt(index), 1597334677);
  }
  return `pos-web-${(a >>> 0).toString(16)}${(b >>> 0).toString(16)}`;
}

/** True when failures of this page are queued here and uploaded without a staff action. */
export function browserPosDiagnosticsActive(): boolean {
  return Boolean(browserToken());
}

export function posDiagnosticsAvailable(): boolean {
  return typeof window !== "undefined"
    && (window.bmsDesktop ? Boolean(window.bmsDesktop.recordDiagnostic) : browserPosDiagnosticsActive());
}

export function pendingBrowserPosDiagnostics(): number {
  const token = browserToken();
  return token ? localSupportEvidenceSummary(scopeOf(token)).pending : 0;
}

/** `token` is the pairing the event belongs to; an event of an older pairing is dropped. */
export async function reportPosDiagnostic(input: PosDiagnosticInput, token?: string): Promise<void> {
  try {
    if (typeof window === "undefined") return;
    const bridge = window.bmsDesktop;
    if (bridge) {
      if (!bridge.recordDiagnostic) return;
      // Main attributes IPC events to the active pairing, so check it again just before IPC.
      if (token && bridge.getDeviceToken && await bridge.getDeviceToken() !== token) return;
      await bridge.recordDiagnostic(input);
      return;
    }
    const current = browserToken();
    if (!current || (token && token !== current)) return;
    recordSupportActivity(scopeOf(current), {
      category: "pos", action: input.action, status: input.status ?? "error",
      correlationId: input.correlationId ?? null,
      context: {
        source: window.location.pathname.startsWith("/pos/restaurant") ? "restaurant-pos" : "browser-pos",
        errorCode: input.code, route: input.route ?? null, httpStatus: input.httpStatus ?? null,
        durationMs: input.durationMs ?? null, outcome: input.outcome ?? null, online: window.navigator.onLine,
        ...(typeof input.serverResponded === "boolean" ? { serverResponded: input.serverResponded } : {}),
        errorName: input.errorName ?? null, errorFrame: input.errorFrame ?? null, errorDigest: input.errorDigest ?? null,
      },
    });
    schedule(failures ? null : SEND_AFTER_MS);
  } catch { /* Evidence must never change what the till does. */ }
}

function schedule(delay: number | null) {
  if (timer) return;
  timer = setTimeout(() => { timer = null; void flushBrowserPosDiagnostics(); },
    delay ?? Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** Math.min(failures - 1, 10)));
}

/** Never throws. Joins a running upload instead of starting a second one. */
export function flushBrowserPosDiagnostics(): Promise<void> {
  sending ??= (async () => {
    const token = browserToken();
    if (!token || token === rejectedToken) return;
    const scope = scopeOf(token);
    if (!localSupportEvidenceSummary(scope).pending) return;
    try {
      await flushSupportActivity(scope, { url: "/api/pos/diagnostics/events", headers: { "x-pos-device-token": token } });
      failures = 0;
    } catch (error) {
      failures += 1;
      // A cancelled pairing keeps its evidence on this browser; asking again cannot succeed.
      if ((error as { status?: number }).status === 401) { rejectedToken = token; return; }
      schedule(null);
    }
  })().catch(() => undefined).finally(() => { sending = null; });
  return sending;
}

const REPEAT_MS = 5 * 60_000;
const MAX_SCREEN_ERRORS = 10;
const seenErrors = new Map<string, number>();
let screenErrorsInWindow: number[] = [];

/** A failed render, script or promise. Repeats of one fault are one event every five minutes. */
export function reportPosScreenError(code: "POS_SCREEN_CRASHED" | "POS_SCRIPT_ERROR" | "POS_UNHANDLED_REJECTION", error: unknown): void {
  try {
    const evidence = posErrorEvidence(error);
    const now = Date.now();
    const key = `${code}:${evidence.errorName}:${evidence.errorFrame}`;
    if (now - (seenErrors.get(key) ?? -Infinity) < REPEAT_MS) return;
    screenErrorsInWindow = screenErrorsInWindow.filter((at) => now - at < REPEAT_MS);
    if (screenErrorsInWindow.length >= MAX_SCREEN_ERRORS) return;
    screenErrorsInWindow.push(now);
    seenErrors.set(key, now);
    void reportPosDiagnostic({
      action: code === "POS_SCREEN_CRASHED" ? "pos.screen.crash" : "pos.script.error", code, status: "error",
      route: safePosDiagnosticRoute(window.location.pathname) ?? "/pos",
      errorName: evidence.errorName, errorFrame: evidence.errorFrame ?? undefined, errorDigest: evidence.errorDigest ?? undefined,
    });
  } catch { /* Reporting a fault must not cause another one. */ }
}

/** Starts the window handlers and sends what an earlier page load left behind. */
export function startPosDiagnostics(): () => void {
  const onError = (event: ErrorEvent) => {
    // Without an error object this is another origin's script or a browser notice, not our code.
    if (event.error) reportPosScreenError("POS_SCRIPT_ERROR", event.error);
  };
  const onRejection = (event: PromiseRejectionEvent) => {
    if ((event.reason as { name?: unknown } | null)?.name !== "AbortError") reportPosScreenError("POS_UNHANDLED_REJECTION", event.reason);
  };
  const onOnline = () => {
    failures = 0;
    if (timer) { clearTimeout(timer); timer = null; }
    void flushBrowserPosDiagnostics();
  };
  window.addEventListener("error", onError);
  window.addEventListener("unhandledrejection", onRejection);
  window.addEventListener("online", onOnline);
  try {
    // Another pairing's events can neither be sent nor shown any more.
    const token = browserToken();
    const own = token ? `bms.support.activity.v2.${scopeOf(token)}` : null;
    if (own) for (const key of Object.keys(window.localStorage)) {
      if (key.startsWith(QUEUE_PREFIX) && key !== own) window.localStorage.removeItem(key);
    }
  } catch { /* Storage may be blocked. */ }
  void flushBrowserPosDiagnostics();
  return () => {
    window.removeEventListener("error", onError);
    window.removeEventListener("unhandledrejection", onRejection);
    window.removeEventListener("online", onOnline);
  };
}
