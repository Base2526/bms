import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as crypto from "node:crypto";
import test from "node:test";
import { loadWithStubs } from "./testing/webhookHarness.mts";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const cart = read("apps/web/lib/bms/retailCart.ts");
const orders = read("apps/web/lib/bms/orders.ts");
const route = read("apps/web/app/api/bms/retail-cart/route.ts");
const view = read("apps/web/app/(main)/shop/[tenantSlug]/cart/CartView.tsx");

test("public cart binds reviewed pickup branch and fulfillment into its signed quote", () => {
  assert.match(route, /body\.fulfillmentType, body\.locationId/);
  assert.match(cart, /getPublicRetailPickupBranches/);
  assert.match(cart, /fulfillmentType, locationId, nonce, fingerprint/);
  assert.match(cart, /token\.fulfillmentType/);
  assert.match(cart, /retailPickup: fulfillmentType === "PICKUP"/);
  assert.match(orders, /input\.retailPickup === true/);
  assert.match(orders, /retailFulfillmentType:[^;]+ = retailPickup \? "PICKUP" : null/);
  assert.match(view, /fulfillmentType/);
  assert.match(view, /locationId/);
});

test("pickup preview and confirmation preserve branch, then replay the same signed order", async () => {
  const tenant = "11111111-1111-4111-8111-111111111111";
  const branch = "22222222-2222-4222-8222-222222222222";
  let signed: Record<string, unknown> | null = null;
  let created = false;
  let amount = 100;
  const orderCalls: any[] = [];
  const client = {
    release() {},
    async query(sql: string) {
      if (sql.includes("SELECT name FROM bms_locations")) return { rows: [{ name: "FAKE branch" }] };
      if (sql.includes("SELECT p.sku")) return { rows: [{ sku: "FAKE-SKU" }] };
      if (sql.includes("SELECT id FROM bms_orders")) return { rows: created ? [{ id: "FAKE-order" }] : [] };
      if (sql === "COMMIT") created = true;
      return { rows: [] };
    },
  };
  const cart = loadWithStubs("apps/web/lib/bms/retailCart.ts", {
    "node:crypto": crypto,
    "@/lib/db": { getClient: async () => client, query: async () => ({ rows: [{ id: tenant }] }) },
    "./tenant": { beginTenantTx: async () => undefined },
    "./orders": { createOrderInTx: async (_client: unknown, input: any) => {
      orderCalls.push(input);
      return { status: "CREATED", orderId: "FAKE-order", items: [{
        sku: "FAKE-SKU", name: "FAKE item", size: "BASE", qty: 1,
        unitPrice: amount, lineAmount: amount,
      }], subtotal: amount, discount: 0, shippingFee: 0, amountDue: amount };
    } },
    "./checkout": { createCheckoutUrl: () => "https://example.invalid/checkout?t=FAKE" },
    "./customerSecurityToken": {
      signCustomerToken: (_kind: string, payload: Record<string, unknown>) => { signed = payload; return "FAKE-signed"; },
      readCustomerToken: () => signed,
    },
    "./orderActionNotify": { notifyOrderActionCommitted: async () => undefined },
  });
  const line = [{ sku: "FAKE-SKU", size: "BASE", qty: 1 }];
  assert.equal((await cart.previewRetailCart("fake-shop", line, "PICKUP", null)).status, "INVALID");
  const preview = await cart.previewRetailCart("fake-shop", line, "PICKUP", branch);
  assert.equal(preview.status, "READY");
  assert.equal(preview.review.locationName, "FAKE branch");
  assert.equal(preview.review.shippingFee, 0);
  assert.equal(signed?.fulfillmentType, "PICKUP");
  assert.equal(signed?.locationId, branch);
  assert.equal(orderCalls[0].retailPickup, true);
  assert.equal(orderCalls[0].locationId, branch);
  amount = 120;
  assert.equal((await cart.confirmRetailCart("FAKE-signed")).status, "REVIEW_REQUIRED");
  amount = 100;
  const confirmed = await cart.confirmRetailCart("FAKE-signed");
  assert.equal(confirmed.status, "CREATED");
  assert.equal(confirmed.replayed, false);
  const count = orderCalls.length;
  const replay = await cart.confirmRetailCart("FAKE-signed");
  assert.equal(replay.status, "CREATED");
  assert.equal(replay.replayed, true);
  assert.equal(orderCalls.length, count);
});
