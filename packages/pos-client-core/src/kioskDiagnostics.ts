// What a customer Kiosk shell may report about itself. Codes only: no message, URL, PIN, cart,
// customer or printer address has a field here, and the server drops anything not listed.
// apps/kiosk-desktop and apps/kiosk-android cannot import this package (their builds pack only
// their own sources), so each keeps a copy that scripts/kiosk-diagnostics-contract checks.

export const KIOSK_DIAGNOSTIC_ACTIONS: ReadonlySet<string> = new Set([
  'kiosk.startup',        // the shell itself could not open
  'kiosk.app',            // the shell process crashed (reported on the next start)
  'kiosk.renderer',       // the customer page's process died
  'kiosk.page',           // the customer page did not load, stayed blank or timed out
  'kiosk.connection',     // device status, binding and menu checks
  'kiosk.maintenance',    // staff PIN screen
  'kiosk.submission',     // an order request whose result is not known
  'kiosk.printer',        // LAN receipt printer (Android)
  'kiosk.diagnostic_gap',
  'kiosk.unknown_operation',
]);

export const KIOSK_DIAGNOSTIC_CODES: ReadonlySet<string> = new Set([
  'KIOSK_STARTUP_FAILED', 'KIOSK_STORAGE', 'KIOSK_LOCK_TASK_REQUIRED', 'KIOSK_APP_CRASHED',
  'KIOSK_RENDERER_CRASHED',
  'KIOSK_PAGE_NETWORK', 'KIOSK_PAGE_UNAVAILABLE', 'KIOSK_PAGE_BLANK', 'KIOSK_PAGE_TIMEOUT', 'KIOSK_PAGE_BLOCKED',
  'KIOSK_NETWORK', 'KIOSK_DNS', 'KIOSK_TIMEOUT', 'KIOSK_TLS', 'KIOSK_SERVER',
  'KIOSK_REDIS_UNAVAILABLE', 'KIOSK_RATE_LIMITED', 'KIOSK_INVALID_RESPONSE', 'KIOSK_REDIRECT',
  'KIOSK_BINDING', 'KIOSK_URL_UNAVAILABLE', 'KIOSK_WRONG_BRANCH', 'KIOSK_PIN_CHANGED',
  'KIOSK_NO_PIN', 'KIOSK_REVOKED', 'KIOSK_PIN_LOCKED',
  'KIOSK_SUBMISSION_UNKNOWN',
  'KIOSK_PRINTER_NOT_CONFIGURED', 'KIOSK_PRINTER_UNREACHABLE', 'KIOSK_PRINTER_TIMEOUT',
  'KIOSK_PRINTER_NOT_READY', 'KIOSK_PRINT_UNKNOWN',
  'KIOSK_RECOVERED', 'KIOSK_DIAGNOSTIC_GAP', 'KIOSK_UNKNOWN_ERROR',
]);

/** Codes that mean a customer was looking at a screen that stopped working. */
export const KIOSK_SCREEN_FAILURE_CODES: readonly string[] = [
  'KIOSK_STARTUP_FAILED', 'KIOSK_APP_CRASHED', 'KIOSK_RENDERER_CRASHED', 'KIOSK_PAGE_BLANK',
];

const KIOSK_ERROR_CLASSES: ReadonlySet<string> = new Set([
  'NullPointerException', 'IllegalStateException', 'IllegalArgumentException',
  'IndexOutOfBoundsException', 'ArrayIndexOutOfBoundsException', 'StringIndexOutOfBoundsException',
  'ClassCastException', 'ConcurrentModificationException', 'NoSuchElementException',
  'NumberFormatException', 'ArithmeticException', 'UnsupportedOperationException',
  'SecurityException', 'RuntimeException', 'OutOfMemoryError', 'StackOverflowError',
  'BadTokenException', 'NetworkOnMainThreadException', 'RejectedExecutionException',
  'JSONException', 'IOException', 'ActivityNotFoundException',
  'UninitializedPropertyAccessException', 'KotlinNullPointerException',
]);
const KIOSK_SOURCE_FRAME = /^(?:Kiosk|Restaurant|Retail|Secure|Guest|Url)[A-Za-z]{0,40}\.kt:[1-9][0-9]{0,4}$/;

export function safeKioskErrorCode(value: unknown): string {
  return typeof value === 'string' && KIOSK_DIAGNOSTIC_CODES.has(value) ? value : 'KIOSK_UNKNOWN_ERROR';
}

export function isAllowedKioskAction(value: unknown): value is string {
  return typeof value === 'string' && KIOSK_DIAGNOSTIC_ACTIONS.has(value);
}

export function safeKioskErrorClass(value: unknown): string | null {
  return typeof value === 'string' && KIOSK_ERROR_CLASSES.has(value) ? value : null;
}

/** `KioskActivity.kt:512`: a file of the Android shell and a line, never a full stack. */
export function safeKioskFrame(value: unknown): string | null {
  return typeof value === 'string' && KIOSK_SOURCE_FRAME.test(value) ? value : null;
}
