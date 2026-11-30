import assert from "node:assert/strict";
import test from "node:test";
import {
  parseRetailKioskLines, retailKioskAcceptDecision, retailKioskOrderLinesMatch,
  retailKioskSaleKey, retailKioskShouldPoll, validRetailKioskKey,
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

test("guest keeps polling accepted proposals until POS records a terminal result", () => {
  assert.equal(retailKioskShouldPoll("PENDING"), true);
  assert.equal(retailKioskShouldPoll("ACCEPTED"), true);
  for (const terminal of ["REJECTED", "EXPIRED", "SOLD"])
    assert.equal(retailKioskShouldPoll(terminal), false);
});
