// Print results as fixed codes. "Handed to the driver" is not "paper came out", so a job whose
// result is not known has its own code. No printer name, address, document or driver text is kept.
export const PRINT_FAULT_CODES = new Set([
  "POS_PRINT_NOT_CONFIGURED", "POS_PRINT_NOT_FOUND", "POS_PRINT_NOT_READY",
  "POS_PRINT_TIMEOUT", "POS_PRINT_UNKNOWN", "POS_PRINT_FAILED",
]);
const REPEAT_MS = 5 * 60_000;

export function printFault(code, message) {
  return Object.assign(new Error(message), { printCode: code });
}

/** Why a receipt cannot be printed now; `state` is what printerState() answers. */
export function printBlockCode(state) {
  if (!state?.deviceName) return "POS_PRINT_NOT_CONFIGURED";
  return state.available ? "POS_PRINT_NOT_READY" : "POS_PRINT_NOT_FOUND";
}

/** One event per fault, repeated only after five minutes, and one when printing works again. */
export function createPrintDiagnostics({ record, now = Date.now }) {
  const faults = new Map();
  return function report(kind, result, durationMs) {
    try {
      const action = kind === "kitchen" ? "pos.print.kitchen" : "pos.print.receipt";
      const seen = faults.get(action);
      if (result?.ok) {
        // A skipped or repeated ticket never reached the printer, so it proves nothing.
        if (!seen || result.skipped || result.duplicate) return;
        faults.delete(action);
        record({ action, code: "POS_RECOVERED", status: "success" });
        return;
      }
      const code = result?.printCode;
      if (!PRINT_FAULT_CODES.has(code)) return;
      if (now() - (seen?.get(code) ?? -Infinity) < REPEAT_MS) return;
      faults.set(action, (seen ?? new Map()).set(code, now()));
      record({ action, code, status: "error", durationMs,
        ...(code === "POS_PRINT_UNKNOWN" ? { outcome: "unknown" } : {}) });
    } catch { /* evidence must never change a print result */ }
  };
}
