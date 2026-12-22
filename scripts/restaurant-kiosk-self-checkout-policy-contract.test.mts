import assert from "node:assert/strict";
import test from "node:test";
import { attemptBindingMatches, nextAttemptState, nextPrintJobState,
  type AttemptBinding } from "../apps/web/lib/bms/restaurantKioskSelfCheckoutPolicy.ts";

const expected: AttemptBinding = {
  merchantId: "merchant", tenantId: "tenant", locationId: "branch", checkoutId: "checkout",
  quoteVersion: 2, amountMinor: 18900, currency: "THB", providerReference: "provider-transaction",
};

test("provider observation must match the frozen attempt on every authority field", () => {
  assert.equal(attemptBindingMatches(expected, { ...expected }), true);
  for (const [field, value] of [
    ["merchantId", "other"], ["tenantId", "other"], ["locationId", "other"],
    ["checkoutId", "other"], ["quoteVersion", 3], ["amountMinor", 18901],
    ["currency", "USD"], ["providerReference", "other"],
  ] as const) {
    assert.equal(attemptBindingMatches(expected, { ...expected, [field]: value } as AttemptBinding), false, field);
  }
  assert.equal(attemptBindingMatches({ ...expected, amountMinor: 0 }, expected), false);
  assert.equal(attemptBindingMatches({ ...expected, amountMinor: 18.9 }, expected), false);
  assert.equal(attemptBindingMatches({ ...expected, providerReference: "" }, expected), false);
  assert.equal(attemptBindingMatches(expected, null as unknown as AttemptBinding), false);
  assert.equal(attemptBindingMatches(expected, { ...expected, merchantId: null } as unknown as AttemptBinding), false);
});

test("late success and a different second transaction demand staff review", () => {
  assert.equal(nextAttemptState("CREATED", "QR_ISSUED"), "AWAITING");
  assert.equal(nextAttemptState("AWAITING", "SUCCESS"), "VERIFIED");
  assert.equal(nextAttemptState("AWAITING", "FAILURE"), "FAILED");
  assert.equal(nextAttemptState("AWAITING", "EXPIRE"), "EXPIRED");
  assert.equal(nextAttemptState("EXPIRED", "SUCCESS"), "STAFF_REVIEW");
  assert.equal(nextAttemptState("FAILED", "SUCCESS"), "STAFF_REVIEW");
  assert.equal(nextAttemptState("VERIFIED", "SUCCESS", { sameVerifiedTransaction: true }), "VERIFIED");
  assert.equal(nextAttemptState("VERIFIED", "SUCCESS", { sameVerifiedTransaction: false }), "STAFF_REVIEW");
  assert.equal(nextAttemptState("STAFF_REVIEW", "SUCCESS"), "STAFF_REVIEW");
  assert.throws(() => nextAttemptState("VERIFIED", "EXPIRE"), /INVALID_PAYMENT_TRANSITION/);
  assert.throws(() => nextAttemptState("CREATED", "SUCCESS"), /INVALID_PAYMENT_TRANSITION/);
});

test("uncertain printer output cannot be retried without human tray review", () => {
  assert.equal(nextPrintJobState("PENDING", "CLAIM"), "CLAIMED");
  assert.equal(nextPrintJobState("CLAIMED", "BYTES_SENT"), "SENT");
  assert.equal(nextPrintJobState("CLAIMED", "KNOWN_FAILURE"), "FAILED");
  assert.equal(nextPrintJobState("CLAIMED", "TIMEOUT"), "UNKNOWN");
  assert.equal(nextPrintJobState("UNKNOWN", "ESCALATE"), "STAFF_REVIEW");
  assert.throws(() => nextPrintJobState("UNKNOWN", "CLAIM"), /INVALID_PRINT_TRANSITION/);
  assert.throws(() => nextPrintJobState("STAFF_REVIEW", "STAFF_REPRINT"), /INVALID_PRINT_TRANSITION/);
  assert.equal(nextPrintJobState("STAFF_REVIEW", "STAFF_REPRINT", { trayCheckedByStaff: true }), "PENDING");
  assert.throws(() => nextPrintJobState("SENT", "CLAIM"), /INVALID_PRINT_TRANSITION/);
});
