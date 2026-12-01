import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { hasKioskPaidEvidence, isCurrentKioskPaymentConfirmation, isSingleSourceKioskCheck } from
  "../apps/web/lib/bms/restaurantKioskPaymentPolicy.ts";

test("only a complete single-source check can show a POS-confirmed amount", () => {
  const first = { lineNo: 1, orderItemId: "order-line-1" };
  assert.equal(isSingleSourceKioskCheck([first], 1), true);
  assert.equal(isSingleSourceKioskCheck([first, { lineNo: null, orderItemId: "staff-line" }], 1), false);
  assert.equal(isSingleSourceKioskCheck([first], 2), false);
  assert.equal(isSingleSourceKioskCheck([{ ...first, orderItemId: null }], 1), false);
});

test("confirmed display amount expires on time, check/order/version/amount or status change", () => {
  const now = Date.parse("2026-11-29T08:00:00Z");
  const valid = { checkStatus: "OPEN", orderStatus: "PENDING", currentCheckId: "check-a",
    currentOrderId: "order-a", checkVersion: 4, amountDue: 89, orderTotal: 89,
    confirmedCheckId: "check-a", confirmedOrderId: "order-a", confirmedVersion: 4,
    confirmedTotal: 89, confirmedAt: new Date(now - 1000), now };
  assert.equal(isCurrentKioskPaymentConfirmation(valid), true);
  for (const change of [
    { checkStatus: "CLOSING" }, { checkStatus: "CANCELLED" }, { orderStatus: "COMPLETED" },
    { currentCheckId: "split-check" }, { currentOrderId: "new-round" },
    { checkVersion: 5 }, { amountDue: 90 }, { orderTotal: 90 },
    { confirmedTotal: null }, { confirmedAt: new Date(now - 5 * 60_000) },
    { confirmedAt: new Date(now + 1000) },
  ]) assert.equal(isCurrentKioskPaymentConfirmation({ ...valid, ...change }), false,
    JSON.stringify(change));
});

test("paid display requires completed POS order and confirmed payment evidence", () => {
  const paid = { checkStatus: "PAID", orderStatus: "COMPLETED",
    paidAt: new Date(), voidedAt: null, confirmedPaymentCount: 1 };
  assert.equal(hasKioskPaidEvidence(paid), true);
  assert.equal(hasKioskPaidEvidence({ ...paid, checkStatus: "OPEN" }), false);
  assert.equal(hasKioskPaidEvidence({ ...paid, orderStatus: "PENDING" }), false);
  assert.equal(hasKioskPaidEvidence({ ...paid, confirmedPaymentCount: 0 }), false);
  assert.equal(hasKioskPaidEvidence({ ...paid, voidedAt: new Date() }), false);
});

test("private assisted status expires after 24 hours and never reads provider money", async () => {
  const service = await readFile(new URL("../apps/web/lib/bms/restaurantKioskPayment.ts", import.meta.url), "utf8");
  const route = await readFile(new URL("../apps/web/app/api/bms/restaurant-kiosk/[token]/route.ts", import.meta.url), "utf8");
  assert.match(service, /submitted_at > now\(\) - interval '24 hours'/);
  assert.match(service, /constantTimeTextEqual\(row\.idempotency_key, key\)/);
  assert.match(route, /"cache-control": "no-store"/);
  assert.doesNotMatch(service, /providerReference|createAttempt|QR_ISSUED/);
});
