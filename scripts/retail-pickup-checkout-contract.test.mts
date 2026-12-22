import assert from "node:assert/strict";
import test from "node:test";
import { checkoutFixture } from "./testing/restaurantCheckoutHarness.mts";

test("signed checkout recognizes retail quote pickup without reading a saved shipping address", async () => {
  const { service, calls } = checkoutFixture({ retailType: "PICKUP", missing: ["shippingAddress"] });
  const result = await service.getCheckoutByToken("signed-link");
  assert.equal(result.ok, true);
  assert.equal(result.checkout.fulfillment.type, "PICKUP");
  assert.equal(result.checkout.fulfillment.locationName, "FAKE Branch");
  assert.equal(result.checkout.delivery.complete, true);
  assert.deepEqual(result.checkout.delivery.addresses, []);
  assert.ok(!calls.some((sql) => sql.includes("bms_customer_addresses")));
  const paid = await service.submitCheckoutPaymentByToken("signed-link", {
    method: "BANK_TRANSFER", slipUrl: "/api/files/FAKE-slip",
  });
  assert.equal(paid.ok, true);
  assert.ok(calls.includes("payment:PENDING"));
});

test("restaurant pickup and ordinary delivery keep their separate address rules", async () => {
  const restaurant = await checkoutFixture({ type: "PICKUP", missing: ["shippingAddress"] }).service.getCheckoutByToken("signed-link");
  assert.equal(restaurant.checkout.delivery.complete, true);
  const delivery = await checkoutFixture({ retailType: "DELIVERY", missing: ["shippingAddress"] }).service.getCheckoutByToken("signed-link");
  assert.equal(delivery.checkout.delivery.complete, false);
});
