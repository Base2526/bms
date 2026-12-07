import assert from "node:assert/strict";
import test from "node:test";
import {
  parseRetailKioskMenu, parseRetailKioskRequestStatus, retailKioskMayApplyStatus,
  retailKioskSubmitFailure,
} from "../apps/web/lib/bms/retailKioskClient.ts";

const id = "12345678-1234-4123-8123-123456789abc";
const validMenu = { storeName: "Shop", locationName: "Branch", mode: "TAKEAWAY",
  readiness: "READY", items: [{ sku: "DRINK", name: "Drink", size: "S", price: 40 }] };

test("retail guest refuses malformed successful menu and proposal payloads", () => {
  assert.deepEqual(parseRetailKioskMenu(validMenu), validMenu);
  for (const bad of [{ ...validMenu, items: null }, { ...validMenu, mode: "DINE_IN" },
    { ...validMenu, items: [{ ...validMenu.items[0], price: "40" }] },
    { ...validMenu, items: [{ ...validMenu.items[0], price: Number.NaN }] }]) {
    assert.equal(parseRetailKioskMenu(bad), null);
  }
  const good = { submissionId: id, requestCode: "12345678", status: "PENDING" };
  assert.deepEqual(parseRetailKioskRequestStatus(good, id), good);
  for (const bad of [{ ...good, submissionId: "other" }, { ...good, requestCode: "FAKE1234" },
    { ...good, status: "PAID" }, { ...good, status: undefined }]) {
    assert.equal(parseRetailKioskRequestStatus(bad, id), null);
  }
});

test("retail conflict may already have a proposal and keeps the original key", () => {
  assert.equal(retailKioskSubmitFailure(400, { code: "INVALID" }), "REJECTED");
  assert.equal(retailKioskSubmitFailure(409, { code: "PAUSED" }), "PAUSED");
  assert.equal(retailKioskSubmitFailure(410, { code: "UNAVAILABLE" }), "UNAVAILABLE");
  for (const [status, body] of [[409, { code: "CONFLICT" }], [409, []],
    [400, { error: "bad" }], [410, null], [429, {}], [503, {}]] as const)
    assert.equal(retailKioskSubmitFailure(status, body), "UNCERTAIN");
});

test("retail guest refuses stale and regressive status replies", () => {
  assert.equal(retailKioskMayApplyStatus("ACCEPTED", "SOLD"), true);
  assert.equal(retailKioskMayApplyStatus("SOLD", "ACCEPTED"), false);
  assert.equal(retailKioskMayApplyStatus("REJECTED", "PENDING"), false);
  assert.equal(retailKioskMayApplyStatus("ACCEPTED", "PENDING"), false);
});
