import crypto from "crypto";
import type { PosSaleInput } from "./pos";

function stableJsonValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableJsonValue);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)
      .sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)
      .map(([key, item]) => [key, stableJsonValue(item)]));
  }
  return value;
}

/** Persist only a digest. The restaurant claim ID changes across safe retries but not the sale. */
export function hashPosSaleRequest(input: PosSaleInput): string {
  const { restaurantSettlementAttemptId: _claim, ...sale } = input;
  return crypto.createHash("sha256").update(JSON.stringify(stableJsonValue(sale)), "utf8").digest("hex");
}

/** Only an unpaid, cash-only kiosk reservation can correct the tender.
 * Separate this digest from every valid sale, even one with a zero balance.
 */
export function hashKioskReservation(input: PosSaleInput): string {
  const basket = hashPosSaleRequest({
    ...input,
    payments: input.payments.map(({ amount: _amount, cashTendered: _cash, ...payment }) =>
      ({ ...payment, amount: 0 })),
  });
  return crypto.createHash("sha256").update("kiosk-reservation:" + basket).digest("hex");
}

/** Legacy rows have no original request body to compare, so write replay must fail closed. */
export function storedPosSaleHashMatches(stored: string | null, expected: string): boolean {
  return stored !== null && stored === expected;
}
