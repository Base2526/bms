/**
 * Provider-neutral guards for a future restaurant kiosk checkout. These pure
 * functions do not authenticate provider data, settle POS or print a receipt.
 * Only a provider adapter with verified evidence may call the payment guard.
 */
export type AttemptBinding = {
  merchantId: string;
  tenantId: string;
  locationId: string;
  checkoutId: string;
  quoteVersion: number;
  amountMinor: number;
  currency: "THB";
  providerReference: string;
};

export function attemptBindingMatches(expected: AttemptBinding, observed: AttemptBinding): boolean {
  if (!Number.isSafeInteger(expected.quoteVersion) || expected.quoteVersion < 1
    || !Number.isSafeInteger(expected.amountMinor) || expected.amountMinor < 1
    || expected.currency !== "THB" || !observed || typeof observed !== "object") return false;
  for (const field of ["merchantId", "tenantId", "locationId", "checkoutId", "providerReference"] as const) {
    if (typeof expected[field] !== "string" || expected[field].length === 0
      || typeof observed[field] !== "string") return false;
  }
  const fields: Array<keyof AttemptBinding> = ["merchantId", "tenantId", "locationId",
    "checkoutId", "quoteVersion", "amountMinor", "currency", "providerReference"];
  return fields.every((field) => expected[field] === observed[field]);
}

export type AttemptState = "CREATED" | "AWAITING" | "VERIFIED" | "FAILED" | "EXPIRED" | "STAFF_REVIEW";
export type AttemptEvent = "QR_ISSUED" | "SUCCESS" | "FAILURE" | "EXPIRE";

/** Call only after authenticating and looking up the provider transaction. */
export function nextAttemptState(current: AttemptState, event: AttemptEvent, options?: {
  sameVerifiedTransaction?: boolean;
}): AttemptState {
  if (current === "CREATED" && event === "QR_ISSUED") return "AWAITING";
  if (current === "AWAITING") {
    if (event === "SUCCESS") return "VERIFIED";
    if (event === "FAILURE") return "FAILED";
    if (event === "EXPIRE") return "EXPIRED";
  }
  if (current === "VERIFIED" && event === "SUCCESS") {
    return options?.sameVerifiedTransaction === true ? "VERIFIED" : "STAFF_REVIEW";
  }
  if ((current === "EXPIRED" || current === "FAILED") && event === "SUCCESS") {
    return "STAFF_REVIEW";
  }
  if (current === "STAFF_REVIEW") return "STAFF_REVIEW";
  throw new Error("INVALID_PAYMENT_TRANSITION");
}

export type PrintJobState = "PENDING" | "CLAIMED" | "SENT" | "FAILED" | "UNKNOWN" | "STAFF_REVIEW";
export type PrintJobEvent = "CLAIM" | "BYTES_SENT" | "KNOWN_FAILURE" | "TIMEOUT"
  | "ESCALATE" | "STAFF_REPRINT";

/** A timeout is uncertain: only a human who checked the paper may retry. */
export function nextPrintJobState(current: PrintJobState, event: PrintJobEvent, options?: {
  trayCheckedByStaff?: boolean;
}): PrintJobState {
  if (current === "PENDING" && event === "CLAIM") return "CLAIMED";
  if (current === "CLAIMED") {
    if (event === "BYTES_SENT") return "SENT";
    if (event === "KNOWN_FAILURE") return "FAILED";
    if (event === "TIMEOUT") return "UNKNOWN";
  }
  if ((current === "UNKNOWN" || current === "FAILED") && event === "ESCALATE") {
    return "STAFF_REVIEW";
  }
  if (current === "STAFF_REVIEW" && event === "STAFF_REPRINT"
    && options?.trayCheckedByStaff === true) return "PENDING";
  throw new Error("INVALID_PRINT_TRANSITION");
}
