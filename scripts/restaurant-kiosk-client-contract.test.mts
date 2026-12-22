import assert from "node:assert/strict";
import test from "node:test";
import {
  parseRestaurantKioskMenu, parseRestaurantKioskDetail, parseRestaurantKioskSubmission,
  restaurantKioskMayApplyStatus, readKioskGuestJson,
  restaurantKioskSubmitFailure,
} from "../apps/web/lib/bms/restaurantKioskClient.ts";

const id = "12345678-1234-4123-8123-123456789abc";
const menu = { storeName: "Shop", locationName: "Branch", readiness: "READY", items: [{
  sku: "MEAL", name: "Meal", category: null, price: 80, imageUrl: null, sellable: true,
  availability: "AVAILABLE", availableSizes: [{ size: "L", available: true }],
}] };
const detail = { sku: "MEAL", productName: "Meal", size: "L", packCode: null,
  unitName: "dish", packPrice: 80, modifiers: [{ code: "EGG", name: "Egg", priceDelta: 10,
    groupCode: "EXTRA", groupName: "Extra", selectionType: "MULTIPLE", minSelect: 0,
    maxSelect: 2, defaultSelected: false }] };

test("restaurant guest refuses malformed successful menu and detail replies", () => {
  assert.deepEqual(parseRestaurantKioskMenu(menu), menu);
  for (const bad of [{ ...menu, items: null }, { ...menu, readiness: "PAID" },
    { ...menu, items: [{ ...menu.items[0], availableSizes: null }] },
    { ...menu, items: [{ ...menu.items[0], price: "80" }] }])
    assert.equal(parseRestaurantKioskMenu(bad), null);
  assert.deepEqual(parseRestaurantKioskDetail(detail), detail);
  for (const bad of [{ ...detail, packPrice: "80" }, { ...detail, modifiers: null },
    { ...detail, modifiers: [{ ...detail.modifiers[0], selectionType: "UNKNOWN" }] }])
    assert.equal(parseRestaurantKioskDetail(bad), null);
});

test("restaurant submit clears a key only after a verified no-proposal refusal", () => {
  assert.equal(restaurantKioskSubmitFailure(409, { code: "QUOTE_CHANGED" }), "REJECTED");
  assert.equal(restaurantKioskSubmitFailure(409, { code: "KIOSK_PAUSED" }), "PAUSED");
  assert.equal(restaurantKioskSubmitFailure(410, { code: "KIOSK_UNAVAILABLE" }), "UNAVAILABLE");
  for (const [status, body] of [[409, { code: "IDEMPOTENCY_MISMATCH" }],
    [409, { code: "OTHER" }], [409, {}], [400, { error: "bad" }],
    [410, null], [429, { code: "RATE_LIMITED" }], [503, {}]] as const)
    assert.equal(restaurantKioskSubmitFailure(status, body), "UNCERTAIN");
});

test("guest JSON reader rejects HTML and bounded responses before parsing", async () => {
  await assert.rejects(readKioskGuestJson(new Response("{}", { status: 200,
    headers: { "content-type": "text/html" } })));
  await assert.rejects(readKioskGuestJson(new Response(JSON.stringify({ padding: "x".repeat(1_048_576) }),
    { status: 200, headers: { "content-type": "application/json" } })));
  assert.deepEqual(await readKioskGuestJson(new Response('{"ok":true}', { status: 200,
    headers: { "content-type": "application/json" } })), { ok: true });
});

test("restaurant guest requires valid status and payment fields before showing payment", () => {
  const pending = { submissionId: id, status: "PENDING" };
  assert.deepEqual(parseRestaurantKioskSubmission(pending), pending);
  assert.equal(parseRestaurantKioskSubmission({ ...pending, status: "PAID" }), null);
  assert.equal(parseRestaurantKioskSubmission({ ...pending, submissionId: "bad" }), null);
  const paid = { status: "ACCEPTED", payment: { state: "PAID", pickupNumber: "A-007",
    pickupStatus: "READY" } };
  assert.deepEqual(parseRestaurantKioskSubmission(paid, id), { ...paid, submissionId: id });
  assert.equal(parseRestaurantKioskSubmission({ ...paid, payment: { state: "PAID",
    pickupStatus: "UNKNOWN" } }, id), null);
  assert.equal(parseRestaurantKioskSubmission({ ...paid, status: "REJECTED" }, id), null);
  assert.equal(parseRestaurantKioskSubmission({ status: "ACCEPTED", payment: {
    state: "READY", amountDue: "80", methods: ["CASH"], lines: [] } }, id), null);
  assert.equal(restaurantKioskMayApplyStatus("ACCEPTED", "PENDING"), false);
  assert.equal(restaurantKioskMayApplyStatus("ACCEPTED", "ACCEPTED"), true);
  assert.equal(restaurantKioskMayApplyStatus("PENDING", "ACCEPTED"), true);
});
