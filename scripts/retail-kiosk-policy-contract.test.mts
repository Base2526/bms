import assert from "node:assert/strict";
import test from "node:test";
import {
  parseRetailKioskLines, retailKioskAcceptDecision, retailKioskDeviceAction, retailKioskOrderLinesMatch,
  retailKioskReplayMatches, retailKioskSaleKey, retailKioskSaleQuoteStep, retailKioskShouldPoll,
  validRetailKioskKey,
} from "../apps/web/lib/bms/retailKioskPolicy.ts";

test("retail kiosk accepts only bounded catalog identities and quantities", () => {
  assert.deepEqual(parseRetailKioskLines([{ sku: "DRINK", size: "250 ml", qty: 2 }]),
    [{ sku: "DRINK", size: "250 ml", qty: 2 }]);
  assert.equal(parseRetailKioskLines([{ sku: "DRINK", size: "250 ml", qty: 1 },
    { sku: "DRINK", size: "250 ml", qty: 1 }]), null);
  assert.equal(parseRetailKioskLines([{ sku: "DRINK", size: "250 ml", qty: 0 }]), null);
  assert.equal(parseRetailKioskLines([{ sku: "DRINK", size: "250 ml", qty: 1, price: 0 }])?.[0].qty, 1);
  assert.equal(validRetailKioskKey("12345678"), true);
  assert.equal(validRetailKioskKey("x"), false);
});

test("kiosk sale attribution requires the exact base-pack lines regardless of row order", () => {
  const expected = [{ sku: "B", size: "M", qty: 2 }, { sku: "A", size: "S", qty: 1 }];
  const actual = [{ product_sku: "A", size: "S", pack_qty: "1", pack_code: null },
    { product_sku: "B", size: "M", pack_qty: "2", pack_code: "BASE" }];
  assert.equal(retailKioskOrderLinesMatch(expected, actual), true);
  assert.equal(retailKioskOrderLinesMatch(expected, actual.slice(0, 1)), false);
  assert.equal(retailKioskOrderLinesMatch(expected,
    [...actual, { product_sku: "EXTRA", size: "S", pack_qty: "1", pack_code: null }]), false);
  assert.equal(retailKioskOrderLinesMatch(expected,
    [{ ...actual[0], pack_qty: "2" }, actual[1]]), false);
  assert.equal(retailKioskOrderLinesMatch(expected,
    [actual[0], { ...actual[1], pack_code: "BOX" }]), false);
});

test("retail kiosk requires price confirmation and derives one sale key from proposal", () => {
  assert.equal(retailKioskAcceptDecision({ status: "PENDING", expired: false,
    quoteChanged: true, currentFingerprint: "quote-b" }), "PRICE_CONFIRMATION_REQUIRED");
  assert.equal(retailKioskAcceptDecision({ status: "PENDING", expired: false,
    quoteChanged: true, currentFingerprint: "quote-c", confirmedFingerprint: "quote-b" }),
    "PRICE_CONFIRMATION_REQUIRED", "a second quote change must be shown to staff again");
  assert.equal(retailKioskAcceptDecision({ status: "PENDING", expired: false,
    quoteChanged: true, currentFingerprint: "quote-b", confirmedFingerprint: "quote-b" }), "ACCEPT");
  assert.equal(retailKioskAcceptDecision({ status: "PENDING", expired: true,
    quoteChanged: false, currentFingerprint: "quote-b", confirmedFingerprint: "quote-b" }), "EXPIRED");
  assert.equal(retailKioskAcceptDecision({ status: "ACCEPTED", expired: false,
    quoteChanged: false, currentFingerprint: "quote-b", confirmedFingerprint: "quote-b" }), "ALREADY_REVIEWED");
  assert.equal(retailKioskSaleKey("123"), "retail-kiosk:123");
});

test("same-key replay matches stored JSONB lines regardless of object key order", () => {
  const items = parseRetailKioskLines([{ sku: "DRINK", size: "250 ml", qty: 2 },
    { sku: "SNACK", size: "S", qty: 1 }])!;
  // PostgreSQL returns JSONB objects with keys sorted by length then bytes.
  const stored = JSON.parse(`[{"qty": 2, "sku": "DRINK", "size": "250 ml"},
    {"qty": 1, "sku": "SNACK", "size": "S"}]`);
  assert.notEqual(JSON.stringify(stored), JSON.stringify(items), "fixture must reproduce JSONB key order");
  assert.equal(retailKioskReplayMatches(stored, items), true);
  assert.equal(retailKioskReplayMatches([{ ...stored[0], qty: 3 }, stored[1]], items), false);
  assert.equal(retailKioskReplayMatches([stored[1], stored[0]], items), false, "line order is part of the request");
  assert.equal(retailKioskReplayMatches(stored.slice(0, 1), items), false);
  assert.equal(retailKioskReplayMatches(null, items), false);
  assert.equal(retailKioskReplayMatches([{ sku: "DRINK" }], items), false);
});

test("a sale-step price confirmation is persisted before POS creates the pending bill", () => {
  assert.equal(retailKioskSaleQuoteStep({ quoteChanged: false, currentFingerprint: "a" }), "SELL");
  assert.equal(retailKioskSaleQuoteStep({ quoteChanged: true, currentFingerprint: "b" }), "CONFIRM_REQUIRED");
  assert.equal(retailKioskSaleQuoteStep({ quoteChanged: true, currentFingerprint: "c",
    confirmedFingerprint: "b" }), "CONFIRM_REQUIRED", "a further change needs another confirmation");
  assert.equal(retailKioskSaleQuoteStep({ quoteChanged: true, currentFingerprint: "b",
    confirmedFingerprint: "b" }), "RECORD_CONFIRMATION");
});

test("device route admits only known actions before deriving a rate-limit bucket", () => {
  assert.equal(retailKioskDeviceAction("bind"), "bind");
  assert.equal(retailKioskDeviceAction("verifyPin"), "verifyPin");
  for (const bad of ["", "BIND", "verifypin", "x".repeat(500), 1, null, undefined, {}])
    assert.equal(retailKioskDeviceAction(bad), null);
});

test("guest keeps polling accepted proposals until POS records a terminal result", () => {
  assert.equal(retailKioskShouldPoll("PENDING"), true);
  assert.equal(retailKioskShouldPoll("ACCEPTED"), true);
  for (const terminal of ["REJECTED", "EXPIRED", "SOLD"])
    assert.equal(retailKioskShouldPoll(terminal), false);
});
