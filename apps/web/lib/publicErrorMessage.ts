// =============================================================
// What an anonymous caller may read from a caught error.
// -------------------------------------------------------------
// Public routes (signed checkout, board-game bookings, nearby search) catch every error and used
// to return `error.message`. Their services do throw messages written for customers ("this
// booking has expired"), but the same catch also received PostgreSQL errors (constraint, column and
// type names) and JavaScript runtime errors, which then reached strangers verbatim and bypassed
// withRouteErrorLog's production redaction. Keep the service's own messages; replace everything
// that came from the database, the network stack or a programming error with the route's fallback.
// =============================================================

const RUNTIME_ERROR_NAMES = new Set([
  "TypeError", "ReferenceError", "RangeError", "SyntaxError", "EvalError", "URIError", "AggregateError",
]);

export function publicErrorMessage(error: unknown, fallback: string): string {
  if (!(error instanceof Error)) return fallback;
  const detail = error as Error & { severity?: unknown; routine?: unknown; code?: unknown; syscall?: unknown; errno?: unknown };
  // pg DatabaseError carries severity/routine and a five-character SQLSTATE.
  if (typeof detail.severity === "string" || typeof detail.routine === "string") return fallback;
  if (typeof detail.code === "string" && /^[0-9A-Z]{5}$/.test(detail.code)) return fallback;
  // Node system errors (ECONNREFUSED, ETIMEDOUT, ENOENT ...) carry syscall/errno; a domain code
  // such as "EXPIRED" does not, so it is not mistaken for one.
  if (typeof detail.syscall === "string" || typeof detail.errno === "number") return fallback;
  if (RUNTIME_ERROR_NAMES.has(error.name)) return fallback;
  const message = typeof error.message === "string" ? error.message.trim() : "";
  return message || fallback;
}

/** Postgres' own sentences, for callers that rethrew `error.message` and lost the original error. */
const DATABASE_TEXT = new RegExp([
  "violates (?:check|unique|foreign key|not-null|exclusion) constraint", "violates row-level security policy",
  "^invalid input (?:syntax|value) for ", "^(?:relation|column|function|operator|type|schema) .+ does not exist$",
  "^permission denied for ", "^value too long for type ", "^(?:numeric field overflow|deadlock detected|division by zero)$",
  "^(?:integer|bigint|smallint) out of range$", "out of range for type ", "^could not (?:serialize|determine data type)",
  "^canceling statement due to ", "^current transaction is aborted", "^syntax error at or near ", "^there is no unique or exclusion constraint",
].join("|"), "i");

/**
 * True when showing this error would show the database, the network stack or a programming error.
 * A `RAISE EXCEPTION` in our own migrations is a sentence we wrote, so it is not one of them.
 */
export function isInternalErrorText(message: string, cause?: unknown): boolean {
  if (DATABASE_TEXT.test(message.trim())) return true;
  if (!(cause instanceof Error)) return false;
  const detail = cause as Error & { routine?: unknown };
  if (detail.routine === "exec_stmt_raise" || !cause.message.trim()) return false;
  return message.includes(cause.message.trim()) && publicErrorMessage(cause, "") === "";
}
