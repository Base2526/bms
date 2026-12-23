// Rules for a sale or deposit whose answer never arrived (apps/web/lib/pos/pendingAttempt.ts).
//   cd apps/web && npx tsx --test ../../scripts/pos-pending-attempt-contract.test.mts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { clearDesktopSaleAttempt, loadDesktopSaleAttempt, saveDesktopSaleAttempt } from "../apps/web/lib/pos/desktopSaleAttempt";
import { missingAttemptPerson, refusedAttempt, repeatAttemptBody, storableAttemptBody } from "../apps/web/lib/pos/pendingAttempt";

const sent = {
  idempotencyKey: "k1", shiftId: "s1", cashierUserId: "A", pin: "1111",
  manualDiscount: 10, discountApproverUserId: "B", discountApproverPin: "2222",
  pharmacistAuthorizerUserId: "C", pharmacistAuthorizerPin: "3333", pharmacistAuthorizationNote: "checked",
  creditApproverUserId: "D", creditApproverPin: "4444", items: [{ sku: "X", packQty: 1 }],
};
const people = {
  cashierId: "A", pin: "9991", discount: { approverId: "B", approverPin: "9992" },
  pharmacist: { userId: "C", pin: "9993" }, credit: { userId: "D", pin: "9994" },
};

test("no PIN of any person reaches localStorage", () => {
  const stored = storableAttemptBody(sent);
  assert.deepEqual(Object.keys(stored).filter((name) => /pin/i.test(name)), []);
  assert.equal(stored.creditApproverUserId, "D");
  assert.equal(stored.idempotencyKey, "k1");
});

test("a retry repeats the original request; only PINs are new", () => {
  const stored = storableAttemptBody(sent);
  assert.equal(missingAttemptPerson(stored, people), null);
  const again = repeatAttemptBody(stored, people);
  assert.deepEqual(storableAttemptBody(again), stored);
  assert.deepEqual([again.pin, again.discountApproverPin, again.pharmacistAuthorizerPin, again.creditApproverPin],
    ["9991", "9992", "9993", "9994"]);
});

test("a different or absent person is named instead of silently replacing the original", () => {
  const stored = storableAttemptBody(sent);
  const ask = (change: object) => missingAttemptPerson(stored, { ...people, ...change });
  assert.deepEqual(ask({ cashierId: "Z" }), { role: "cashier", userId: "A" });
  assert.deepEqual(ask({ discount: null }), { role: "discount", userId: "B" });
  assert.deepEqual(ask({ pharmacist: { userId: "Z", pin: "1" } }), { role: "pharmacist", userId: "C" });
  assert.deepEqual(ask({ credit: { userId: "D", pin: "" } }), { role: "credit", userId: "D" });
});

test("a plain cash bill needs nobody but its cashier", () => {
  const cash = { idempotencyKey: "k", cashierUserId: "A" };
  assert.equal(missingAttemptPerson(cash, { cashierId: "A", pin: "1" }), null);
});

test("a wrong PIN, permission error or rate limit on a retry never releases the key", () => {
  for (const httpStatus of [400, 401, 403, 429, 500, 502]) {
    assert.equal(refusedAttempt({ httpStatus, repeated: true }), "KEEP", String(httpStatus));
  }
  assert.equal(refusedAttempt({ httpStatus: 403, repeated: false }), "RELEASE");
  assert.equal(refusedAttempt({ httpStatus: 500, repeated: false }), "KEEP");
});

test("a business refusal releases, an unclear one is looked up or kept", () => {
  assert.equal(refusedAttempt({ status: "PAYMENT_MISMATCH", httpStatus: 409, repeated: true }), "RELEASE");
  assert.equal(refusedAttempt({ status: "PAYMENT_FAILED", httpStatus: 409, repeated: true }), "ASK");
  assert.equal(refusedAttempt({ status: "SERVER_ERROR", httpStatus: 500, repeated: false }), "KEEP");
});

test("the sell screen uses these rules for both sales and deposits", () => {
  const page = readFileSync(new URL("../apps/web/app/(pos)/pos/page.tsx", import.meta.url), "utf8");
  for (const [start, end] of [["async function createDepositFromCart()", "async function "], ["async function pay()", "async function returnReceipt("]]) {
    const from = page.indexOf(start);
    assert.ok(from > 0, start);
    const body = page.slice(from, page.indexOf(end, from + start.length));
    const lookup = body.indexOf("lookUpAttempt(savedAttempt.body)");
    assert.ok(lookup > 0 && lookup < body.indexOf('fetch("/api/pos/sale"'), `${start}: ask before resending`);
    assert.match(body, /askForAttemptPerson\(savedAttempt\.body\)/);
    assert.match(body, /repeatAttemptBody\(savedAttempt\.body, attemptPins\(\)\)/);
    assert.match(body, /storableAttemptBody\(body\)/);
  }
});

test("the Desktop attempt survives a reload without a PIN, and only its own key clears it", () => {
  const data = new Map<string, string>();
  const store = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) };
  saveDesktopSaleAttempt({ key: "k1", shiftId: "s1", total: 100, savedAt: 1, input: sent }, store);
  assert.doesNotMatch([...data.values()].join(), /pin"|1111|2222|3333|4444/i);
  assert.deepEqual(loadDesktopSaleAttempt(store)?.input, storableAttemptBody(sent));
  clearDesktopSaleAttempt("older", store);
  assert.ok(loadDesktopSaleAttempt(store));
  clearDesktopSaleAttempt("k1", store);
  assert.equal(loadDesktopSaleAttempt(store), null);
  for (const bad of ["{", "null", '{"key":"x"}', '{"key":"x","input":{"idempotencyKey":"y","cashierUserId":"A"}}']) {
    store.setItem([...data.keys()][0] ?? "bms.pos.desktopPendingSale", bad);
    assert.equal(loadDesktopSaleAttempt(store), null, bad);
  }
});

test("the Desktop checkout stores its key before sending and asks before a retry", () => {
  const source = readFileSync(new URL("../apps/web/components/pos-desktop/DesktopPosRenderer.tsx", import.meta.url), "utf8");
  const from = source.indexOf("const submitSale = async");
  const body = source.slice(from, source.indexOf("const settlePendingSale", from));
  const at = (text: string) => { const i = body.indexOf(text); assert.ok(i > 0, text); return i; };
  assert.ok(at("saveDesktopSaleAttempt(") < at("POS_SALE_RECOVERY_QUERY"));
  assert.ok(at("POS_SALE_RECOVERY_QUERY") < at("POS_SALE_MUTATION"));
  assert.match(source, /<PendingDesktopSale /);
});
