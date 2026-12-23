// Copies of the lists in packages/pos-client-core/src/kioskDiagnostics.ts and of VALID_REASONS in
// apps/desktop/src/connection-diagnostics.mjs. The packaged app contains only src/ and renderer/.
export const KIOSK_DIAGNOSTIC_ACTIONS = new Set([
  "kiosk.startup", "kiosk.app", "kiosk.renderer", "kiosk.page", "kiosk.connection",
  "kiosk.maintenance", "kiosk.submission", "kiosk.printer", "kiosk.diagnostic_gap",
  "kiosk.unknown_operation",
]);

export const KIOSK_DIAGNOSTIC_CODES = new Set([
  "KIOSK_STARTUP_FAILED", "KIOSK_STORAGE", "KIOSK_LOCK_TASK_REQUIRED", "KIOSK_APP_CRASHED",
  "KIOSK_RENDERER_CRASHED",
  "KIOSK_PAGE_NETWORK", "KIOSK_PAGE_UNAVAILABLE", "KIOSK_PAGE_BLANK", "KIOSK_PAGE_TIMEOUT", "KIOSK_PAGE_BLOCKED",
  "KIOSK_NETWORK", "KIOSK_DNS", "KIOSK_TIMEOUT", "KIOSK_TLS", "KIOSK_SERVER",
  "KIOSK_REDIS_UNAVAILABLE", "KIOSK_RATE_LIMITED", "KIOSK_INVALID_RESPONSE", "KIOSK_REDIRECT",
  "KIOSK_BINDING", "KIOSK_URL_UNAVAILABLE", "KIOSK_WRONG_BRANCH", "KIOSK_PIN_CHANGED",
  "KIOSK_NO_PIN", "KIOSK_REVOKED", "KIOSK_PIN_LOCKED",
  "KIOSK_SUBMISSION_UNKNOWN",
  "KIOSK_PRINTER_NOT_CONFIGURED", "KIOSK_PRINTER_UNREACHABLE", "KIOSK_PRINTER_TIMEOUT",
  "KIOSK_PRINTER_NOT_READY", "KIOSK_PRINT_UNKNOWN",
  "KIOSK_RECOVERED", "KIOSK_DIAGNOSTIC_GAP", "KIOSK_UNKNOWN_ERROR",
]);

export const KIOSK_DIAGNOSTIC_REASONS = new Set([
  "local_retention", "local_capacity", "gap_summary_rotated", "journal_invalid_event",
  "journal_invalid_gap", "journal_unreadable", "server_rejected", "event_too_old",
  "clock_ahead", "invalid_time", "invalid_event", "invalid_event_id", "invalid_location",
  "invalid_device", "invalid_category", "invalid_action", "invalid_status", "invalid_correlation_id",
  "batch_limit", "token_rejected", "permission_denied", "payload_rejected",
  "invalid_acknowledgement", "rate_limited", "server_error", "network_or_timeout",
  "transport_failure",
]);

const WARNINGS = new Set(["KIOSK_RATE_LIMITED", "KIOSK_PIN_LOCKED", "KIOSK_PIN_CHANGED",
  "KIOSK_NO_PIN", "KIOSK_DIAGNOSTIC_GAP"]);
export function statusForCode(code) {
  return code === "KIOSK_RECOVERED" ? "success" : WARNINGS.has(code) ? "warning" : "error";
}

const DEVICE_FAILURES = new Map([
  ...["NETWORK", "TIMEOUT", "SERVER", "REDIS_UNAVAILABLE", "RATE_LIMITED", "INVALID_RESPONSE",
    "REDIRECT", "BINDING", "URL_UNAVAILABLE", "WRONG_BRANCH", "PIN_CHANGED", "NO_PIN", "REVOKED",
    "STORAGE"].map((code) => [code, `KIOSK_${code}`]),
  ["LOCKED", "KIOSK_PIN_LOCKED"],
]);
// A cancelled check, the normal POS review gate and one mistyped PIN are not faults. Recording
// each wrong PIN would also reveal how many attempts were made.
const NOT_A_FAULT = new Set(["STALE", "REVIEW_REQUIRED", "INVALID_PIN"]);

/** The event code for a failed device call, or null when there is nothing to report. */
export function codeForFailure(error) {
  if (KIOSK_DIAGNOSTIC_CODES.has(error?.eventCode)) return error.eventCode;
  const name = error?.code || error?.message;
  if (NOT_A_FAULT.has(name)) return null;
  return DEVICE_FAILURES.get(name) ?? "KIOSK_UNKNOWN_ERROR";
}
