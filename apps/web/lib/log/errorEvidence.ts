// =============================================================
// What may be kept from an exception on a path that handles PINs, tokens and customer text
// -------------------------------------------------------------
// An exception message can quote anything a caller typed or a database bound value, so it is
// never copied. What locates a fault is the error class, the SQLSTATE and our own code
// positions; none of those can carry customer data once they pass the shapes below.
//
// routeError and metricsPlugin share this one definition of "safe".
// =============================================================

import { knownDiagnosticCode } from "../../scheduler/diagnostics.mjs";

const MAX_CAUSES = 6;
const MAX_FRAMES = 12;

/** SQLSTATE always carries a digit; without that rule EPIPE and any five-letter word would pass. */
const SQLSTATE = /^(?=[0-9A-Z]*[0-9])[0-9A-Z]{5}$/;
/**
 * Names that may be stored. A list, not a shape: `name` is an ordinary writable string, so
 * "SomchaiError" looks like a class but can be a customer. An unlisted name becomes "Error".
 * error-evidence-contract fails when server code sets a name that is missing here.
 */
const ERROR_NAMES: ReadonlySet<string> = new Set([
  "TypeError", "RangeError", "ReferenceError", "SyntaxError", "URIError", "EvalError", "AggregateError",
  "AbortError", "TimeoutError", "DatabaseError", "GraphQLError",
  "ReplyError", "MaxRetriesPerRequestError", "ConnectTimeoutError", "HeadersTimeoutError",
  "BodyTimeoutError", "SocketError", "JsonWebTokenError", "TokenExpiredError",
  // Names our own classes set.
  "AiMeteredOutputError", "AiUsageAdmissionError", "BoardGameGuestError", "BoardGamePosError", "BoardGameReservationConflictError",
  "ChatBoardGameReservationRejection", "DeliveryActionRequiredError", "IdempotencyConflictError",
  "OpenDepositRefundError",
  "KioskDesktopReleaseError", "LotQualityHoldError", "ManagedRuntimeReleaseError",
  "PickupQueueError", "PosConnectionError", "PosGraphqlError",
  "PosPairingError", "PosSaleResultError", "PosVariantSelectionRequiredError",
  "QuotationValidationError", "RealtimeEventValidationError", "RealtimeTicketError",
  "RestaurantCheckError", "RestaurantRequestRejection", "RetailLocalLeadError", "StockRuleError", "RetailLocalReleaseError",
  "RetailLocalReleaseUploadError", "SignupRequestTimeout", "SlipReaderError",
]);

/**
 * One V8 position inside our source, a dependency or the built server. The path is cut at the
 * first known repository root, so the machine's own directories never leave the process.
 */
const FRAME_POSITION =
  /((?:apps|packages|scripts|node_modules|\.next)\/[A-Za-z0-9_.()[\]@+/-]{1,240}\.(?:[cm]?[jt]s|[jt]sx)):(\d{1,7}):(\d{1,7})\)?$/;
/** Source maps written by webpack name files relative to apps/web. */
const WEB_SOURCE = /^(?:app|lib|graphql|components|scheduler|instrumentation(?:\.node)?)(?:\/|\.)/;

export type ErrorEvidence = {
  /** Listed error class of the innermost error, otherwise "Error". */
  name: string;
  sqlstate: string | null;
  /** Network, TLS, Redis or filesystem code the scheduler already lists, such as ECONNREFUSED. */
  code: string | null;
  /** `path:line:column`, innermost first. */
  frames: string[];
  /** First position in our own code: what a reader opens first, and what groups repeats. */
  faultFrame: string | null;
};

function read(value: unknown, key: string): unknown {
  // A getter on a hostile or half-built error must not break the handler that reports it.
  try { return (value as Record<string, unknown>)[key]; } catch { return undefined; }
}

/** The error first, then what it wraps. GraphQLError keeps the real fault in originalError. */
function chain(error: unknown): object[] {
  const pending: unknown[] = [error];
  const seen = new Set<object>();
  while (pending.length && seen.size < MAX_CAUSES) {
    const current = pending.shift();
    if (!current || typeof current !== "object" || seen.has(current)) continue;
    seen.add(current);
    pending.push(read(current, "originalError"), read(current, "cause"));
  }
  return [...seen];
}

/**
 * The lines V8 wrote after the message. A message can contain lines that look exactly like
 * frames, so its text is cut off first; when it cannot be found (it was changed after the
 * throw) nothing in the stack can be told apart from it and no frame is kept.
 */
function traceLines(error: object): string[] {
  const stack = read(error, "stack");
  const message = read(error, "message");
  if (typeof stack !== "string" || typeof message !== "string") return [];
  let trace: string;
  if (message) {
    const at = stack.indexOf(message);
    if (at < 0) return [];
    trace = stack.slice(at + message.length);
  } else {
    const end = stack.indexOf("\n");
    if (end < 0 || !/^[\w.$ ]{1,80}:?\s*$/.test(stack.slice(0, end))) return [];
    trace = stack.slice(end);
  }
  return trace.slice(0, 40_000).split(/\r?\n/).slice(1).filter((line) => /^\s+at\s/.test(line));
}

/** Repository position of one stack line or source-map name; null when it is anything else. */
export function framePosition(line: string): string | null {
  let text = line.trim().replace(/\\/g, "/").replace(/\?[A-Za-z0-9]{1,20}(?=:\d+:\d+\)?$)/, "");
  // ".next/server/webpack:/app/api/x/route.ts", "webpack://web/./lib/bms/pos.ts" and, in dev,
  // "webpack-internal:///(rsc)/./lib/bms/pos.ts" all name a file relative to apps/web.
  const bundled = /webpack(?:-internal)?:\/*(?:[A-Za-z0-9_-]{1,60}\/(?=\.))?(?:\([a-z-]{1,30}\)\/)?((?:\.{1,2}\/)*)(?!.*webpack(?:-internal)?:)(.*)$/.exec(text);
  if (bundled) text = WEB_SOURCE.test(bundled[2]) && !bundled[1].includes("..") ? `apps/web/${bundled[2]}` : bundled[2];
  const match = FRAME_POSITION.exec(text);
  if (!match || match[1].includes("..")) return null;
  // The innermost root wins: apps/web/node_modules/pg is a dependency, not our code.
  const dependency = match[1].lastIndexOf("node_modules/");
  const file = dependency >= 0 ? match[1].slice(dependency) : match[1];
  return `${file}:${match[2]}:${match[3]}`;
}

export function safeErrorEvidence(error: unknown): ErrorEvidence {
  const errors = chain(error);
  const codes = errors.map((item) => read(item, "code")).filter((code): code is string => typeof code === "string");
  const sqlstate = codes.find((code) => SQLSTATE.test(code)) ?? null;
  const code = codes.map(knownDiagnosticCode).find((item) => item !== null && item !== sqlstate) ?? null;
  const traces = errors.map((item) => traceLines(item).map(framePosition)
    .filter((frame): frame is string => frame !== null).slice(0, MAX_FRAMES));
  // The innermost error that still knows where it happened; wrappers only show who re-threw it.
  const frames = [...traces].reverse().find((trace) => trace.length) ?? [];
  const innermost = read(errors.at(-1), "name");
  return {
    // node-postgres names its class "error"; the SQLSTATE proves which one it is.
    name: typeof innermost === "string" && ERROR_NAMES.has(innermost) ? innermost : sqlstate ? "DatabaseError" : "Error",
    sqlstate,
    code,
    frames,
    faultFrame: pickFaultFrame(frames),
  };
}

/** Every query() passes through the pool wrapper, so its line names the driver, not the fault. */
const PASS_THROUGH = /^(?:node_modules\/|apps\/web\/lib\/db\.ts:)/;

/** Our own code before any dependency: that is where a reader starts. */
export function pickFaultFrame(frames: readonly string[]): string | null {
  return frames.find((frame) => !PASS_THROUGH.test(frame)) ?? frames[0] ?? null;
}

/**
 * The innermost few positions, before source maps are applied. One position is not enough to tell
 * two faults apart: in a built chunk the pool wrapper cannot be recognised and skipped.
 */
export function errorEvidenceTrail(evidence: Pick<ErrorEvidence, "frames">): string | null {
  return evidence.frames.slice(0, 4).join(" < ") || null;
}

/** "DatabaseError (42703)": enough to group by, with nothing a customer could have typed. */
export function errorEvidenceLabel(evidence: Pick<ErrorEvidence, "name" | "sqlstate" | "code">): string {
  const code = evidence.sqlstate ?? evidence.code;
  return code ? `${evidence.name} (${code})` : evidence.name;
}

/** The shape system_logs.stack already holds, so /admin/logs and the triage report need no change. */
export function errorEvidenceStack(evidence: Pick<ErrorEvidence, "frames">): string | null {
  return evidence.frames.length ? evidence.frames.map((frame) => `    at ${frame}`).join("\n") : null;
}
