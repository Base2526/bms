import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { selectedReturnLines } from "../apps/web/lib/pos/returnDraft.ts";

const posPagePath = fileURLToPath(
  new URL("../apps/web/app/(pos)/pos/page.tsx", import.meta.url)
);
const mobileSaleDetailPath = fileURLToPath(
  new URL(
    "../apps/mobile/src/screens/sell/SaleDetailScreen.tsx",
    import.meta.url
  )
);
const mobileOperationsPath = fileURLToPath(
  new URL("../apps/mobile/src/graphql/operations.graphql", import.meta.url)
);
const mobileCartPath = fileURLToPath(
  new URL("../apps/mobile/src/state/CartContext.tsx", import.meta.url)
);

function functionSource(
  source: string,
  startMarker: string,
  endMarker: string
) {
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start);
  assert.ok(start >= 0 && end > start, `${startMarker} must exist`);
  return source.slice(start, end);
}

test("exchange selection stays scoped to the exact sold variant and caps at refundable quantity", () => {
  const lines = [
    { orderItemId: 101, refundablePackQty: 2 },
    { orderItemId: 102, refundablePackQty: 1 },
    // SKU/variant rows without a server order-item identity are never return authority.
    { refundablePackQty: 5 },
    { orderItemId: 103, refundablePackQty: Number.NaN },
  ];

  assert.deepEqual(selectedReturnLines(lines, { 101: 9, 102: 0 }), [
    { orderItemId: "101", packQty: 2 },
  ]);
  assert.deepEqual(selectedReturnLines([{ orderItemId: "9007199254740993", refundablePackQty: 2 }],
    { "9007199254740993": 1 }), [{ orderItemId: "9007199254740993", packQty: 1 }]);
});

test("exchange commits the receipt return before replacing the sale cart", () => {
  const source = readFileSync(posPagePath, "utf8");
  const handler = functionSource(
    source,
    "async function startExchangeFromReceipt",
    "const activeReceiptRefundSummary"
  );

  const returnCall = handler.indexOf('fetch("/api/pos/return"');
  const successGuard = handler.indexOf('data.status !== "PARTIAL_RETURNED"');
  const cartWrite = handler.indexOf("setCart(refreshedCart)");
  const sellTab = handler.indexOf('setTab("sell")');

  assert.ok(
    returnCall >= 0,
    "exchange must use the permission/idempotency-gated return route"
  );
  assert.ok(
    successGuard > returnCall,
    "exchange must verify the committed return result"
  );
  assert.ok(
    cartWrite > successGuard,
    "the new sale cart must appear only after return success"
  );
  assert.ok(
    sellTab > cartWrite,
    "the cashier must be taken to the visible sale workflow"
  );
  assert.match(
    handler,
    /clearBillCustomerState\(\)/,
    "old customer/discount/approval state must not leak into the replacement sale"
  );
  assert.match(
    handler,
    /returnIdempotencyKey\(row, "PARTIAL", lines, preferredRefundMethod\)/
  );
});

test("all three return actions report missing operator credentials instead of silently doing nothing", () => {
  const source = readFileSync(posPagePath, "utf8");
  const full = functionSource(
    source,
    "async function returnReceipt",
    "async function partialReturnReceipt"
  );
  const partial = functionSource(
    source,
    "async function partialReturnReceipt",
    "async function completeRefundSettlement"
  );
  const exchange = functionSource(
    source,
    "async function startExchangeFromReceipt",
    "const activeReceiptRefundSummary"
  );

  assert.match(
    source,
    /function ensureReturnOperatorReady\(actionLabel: string\)/
  );
  assert.match(source, /posText\("เลือกพนักงานและใส่ PIN ก่อน\{v0\}", \{ v0: actionLabel \}\)/);
  assert.match(full, /ensureReturnOperatorReady\(posText\("คืนทั้งบิล"\)\)/);
  assert.match(partial, /ensureReturnOperatorReady\(posText\("คืนบางรายการ"\)\)/);
  assert.match(exchange, /ensureReturnOperatorReady\(posText\("ทำบิลเปลี่ยนสินค้า"\)\)/);
});

test("partial and full return buttons send the correct modes and show the committed return receipt", () => {
  const source = readFileSync(posPagePath, "utf8");
  const full = functionSource(
    source,
    "async function returnReceipt",
    "async function partialReturnReceipt"
  );
  const partial = functionSource(
    source,
    "async function partialReturnReceipt",
    "async function completeRefundSettlement"
  );

  assert.match(
    full,
    /async function returnReceipt\(row: Receipt\)/,
    "full return must use the exact row the cashier clicked"
  );
  assert.match(full, /mode: "FULL"/);
  assert.match(
    full,
    /returnIdempotencyKey\(row, "FULL", \[\], preferredRefundMethod\)/
  );
  assert.match(full, /data\.status === "RETURNED"/);
  assert.match(full, /setReceiptModalOpen\(true\)/);
  assert.match(
    full,
    /setReturnDrafts\(\(cur\) => \(\{ \.\.\.cur, \[orderId\]: \{\} \}\)\)/
  );
  assert.match(full, /กดซ้ำได้ ระบบใช้คีย์เดิมและไม่คืนซ้ำ/);

  assert.match(partial, /mode: "PARTIAL"/);
  assert.match(
    partial,
    /selectedReturnLines\(row\.lines, returnDrafts\[row\.orderId\] \?\? \{\}\)/
  );
  assert.match(
    partial,
    /returnIdempotencyKey\(row, "PARTIAL", lines, preferredRefundMethod\)/
  );
  assert.match(partial, /data\.status === "PARTIAL_RETURNED"/);
  assert.match(partial, /setReceiptModalOpen\(true\)/);
  assert.match(partial, /กดซ้ำได้ ระบบใช้คีย์เดิมและไม่คืนซ้ำ/);
});

test("exchange action cannot overwrite a pending sale or start without a selected refund path", () => {
  const source = readFileSync(posPagePath, "utf8");
  assert.match(
    source,
    /disabled=\{busy \|\| hasPendingOrderWrite \|\| getPartialRefundPreview\(row\) <= 0 \|\| needsRefundMethodChoice\}/
  );
  assert.match(
    source,
    /posText\("ตะกร้าขายปัจจุบันมี \{v0\} รายการและจะถูกแทนที่[^"\n]+", \{ v0: cart\.length \+ openItems\.length \+ extraLines\.length \}\)/
  );
});

test("mobile exchange commits the return before replacing the cart and navigates to sale", () => {
  const source = readFileSync(mobileSaleDetailPath, "utf8");
  const operations = readFileSync(mobileOperationsPath, "utf8");
  const cartSource = readFileSync(mobileCartPath, "utf8");
  const returnCall = source.indexOf("await returnMutation({");
  const successGuard = source.indexOf("result?.status !== successStatus");
  assert.match(source, /action === 'RETURN_FULL' \? 'RETURNED' : 'PARTIAL_RETURNED'/);
  assert.match(source, /if \(!result\?\.status\)/, "missing server decisions retain the original operation for retry");
  const serverSeed = source.indexOf("result.returnedItems ?? []");
  const cartWrite = source.indexOf(
    "cart.replaceForExchange(replacementLines, replacementMember)"
  );
  const saleNavigation = source.indexOf("navigation.popToTop()");

  assert.ok(
    returnCall >= 0,
    "mobile exchange must use the guarded return mutation"
  );
  assert.ok(
    successGuard > returnCall,
    "mobile exchange must verify the committed return"
  );
  assert.ok(
    serverSeed > successGuard,
    "replacement quantities must come from the server result"
  );
  assert.ok(
    cartWrite > serverSeed,
    "the current cart must only be replaced after return success"
  );
  assert.ok(
    saleNavigation > cartWrite,
    "the cashier must be returned to the sale screen"
  );
  assert.match(source, /refundOptions\.length > 1 && !selectedRefundMethod/);
  assert.match(source, /cart\.lines\.length > 0/);
  assert.match(cartSource, /replaceForExchange[\s\S]*setCoupon\(null\)/);
  assert.match(operations, /mutation MobilePosReturn[\s\S]*returnedItems\s*\{/);
});
