/**
 * Food/beverage counter-pickup kiosk (10.154) on a real database.
 * Run only on an isolated kiosk fixture clone; the suite keeps its FAKE-RK evidence rows:
 * BMS_KIOSK_RESTORED_DB=1 POSTGRES_DB=bms_kiosk_fixture_<...> node scripts/run-contract-tests.mjs db retail-kiosk-db
 */
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import { closeDatabasePool, getClient, query } from "../apps/web/lib/db.ts";
import { cancelOrder } from "../apps/web/lib/bms/orders.ts";
import { openPosShift, recordPosSale, upsertPosDevice } from "../apps/web/lib/bms/pos.ts";
import {
  acceptedRetailKioskSale, cancelAcceptedRetailKiosk, confirmRetailKioskSaleQuote,
  listRetailKioskSubmissions, retailKioskStatus, reviewRetailKiosk, submitRetailKiosk, RetailKioskError,
} from "../apps/web/lib/bms/retailKiosk.ts";
import { hashPosSaleRequest } from "../apps/web/lib/bms/posSaleRequest.ts";
import { retailKioskSaleKey } from "../apps/web/lib/bms/retailKioskPolicy.ts";

const enabled = process.env.BMS_KIOSK_RESTORED_DB === "1" && /^bms_kiosk_fixture_/.test(process.env.POSTGRES_DB ?? "");
const tag = `FAKE-RK-${randomUUID().slice(0, 8)}`;
const SKU = `${tag}-DRINK`;
let tenantId = "", actor = "", branch = "", deviceId = "", shiftId = "", token = "";

test.after(async () => { await closeDatabasePool(); });

async function rejectsWith(promise: Promise<unknown>, code: RetailKioskError["code"]) {
  await assert.rejects(promise, (error: unknown) => error instanceof RetailKioskError && error.code === code);
}
const saleRequest = (submissionId: string, amount: number, packQty = 2): Parameters<typeof recordPosSale>[0] => ({
  tenantId, deviceId, shiftId,
  cashierUserId: actor, idempotencyKey: retailKioskSaleKey(submissionId), retailKioskSubmissionId: submissionId,
  mode: "SALE", salesSurface: "RETAIL_POS", lines: [{ sku: SKU, size: "M", packQty, packCode: "BASE" }],
  payments: [{ method: "CASH", amount, cashTendered: amount }] });
const sale = (submissionId: string, amount: number, packQty = 2) =>
  recordPosSale(saleRequest(submissionId, amount, packQty));
const row = async (id: string) => (await query<{ status: string; accepted_amount: string | null;
  accepted_fingerprint: string | null; order_id: string | null; rejection_reason: string | null }>(
  `SELECT status,accepted_amount,accepted_fingerprint,order_id,rejection_reason
     FROM bms_retail_kiosk_submissions WHERE tenant_id=$1 AND id=$2`, [tenantId, id])).rows[0];
const audits = async (id: string, action: string) => Number((await query<{ n: string }>(
  "SELECT count(*)::text AS n FROM bms_audit_log WHERE tenant_id=$1 AND target=$2 AND action=$3",
  [tenantId, id, action])).rows[0].n);

test("setup an isolated food_beverage branch, opted-in drink, POS device and open shift", { skip: !enabled &&
  "requires BMS_KIOSK_RESTORED_DB=1 and a bms_kiosk_fixture_* database" }, async () => {
  const seed = (await query<{ id: string }>(`SELECT u.id FROM users u JOIN roles r ON r.id=u.role_id
    WHERE r.name='Administrator' AND u.tenant_id IS NOT NULL ORDER BY u.created_at LIMIT 1`)).rows[0];
  assert.ok(seed, "fixture database needs one Administrator to copy a role from");
  tenantId = (await query<{ id: string }>("INSERT INTO bms_tenants(name,slug) VALUES($1,$2) RETURNING id",
    [tag, tag.toLowerCase()])).rows[0].id;
  actor = (await query<{ id: string }>(`INSERT INTO users(name,email,role,password_hash,fake_test,tenant_id,role_id)
    SELECT $2,$3,role,password_hash,TRUE,$4,role_id FROM users WHERE id=$1 RETURNING id`,
    [seed.id, tag, `${tag.toLowerCase()}@example.invalid`, tenantId])).rows[0].id;
  await query(`INSERT INTO bms_store_profile(tenant_id,vat_registered,price_includes_vat,vat_rate,business_archetype)
    VALUES($1,FALSE,TRUE,7,'food_beverage')`, [tenantId]);
  branch = (await query<{ id: string }>(`INSERT INTO bms_locations(tenant_id,code,name,branch_code,active)
    VALUES($1,'RK',$2,'00001',TRUE) RETURNING id`, [tenantId, `${tag}-branch`])).rows[0].id;
  await query(`INSERT INTO bms_products(tenant_id,sku,name,price,active,vat_category)
    VALUES($1,$2,$2,50,TRUE,'N')`, [tenantId, SKU]);
  await query("INSERT INTO bms_product_variants(tenant_id,product_sku,code,active) VALUES($1,$2,'M',TRUE)",
    [tenantId, SKU]);
  await query(`INSERT INTO bms_product_sales_surfaces(tenant_id,product_sku,surface,enabled)
    VALUES($1,$2,'RETAIL_POS',TRUE) ON CONFLICT (tenant_id,product_sku,surface) DO UPDATE SET enabled=TRUE`,
    [tenantId, SKU]);
  await query(`INSERT INTO bms_inventory(tenant_id,location_id,product_sku,size,current_stock,reserved_stock)
    VALUES($1,$2,$3,'M',100,0)`, [tenantId, branch, SKU]);
  await query("INSERT INTO bms_retail_kiosk_products(tenant_id,location_id,product_sku) VALUES($1,$2,$3)",
    [tenantId, branch, SKU]);
  token = randomBytes(32).toString("base64url");
  await query("INSERT INTO bms_retail_kiosks(tenant_id,location_id,token_hash,created_by) VALUES($1,$2,$3,$4)",
    [tenantId, branch, createHash("sha256").update(token).digest("hex"), actor]);
  deviceId = (await upsertPosDevice(tenantId, { locationId: branch, code: `${tag}-POS`, active: true })).id;
  const opened = await openPosShift({ tenantId, deviceId, openedBy: actor, openingFloat: 0 });
  assert.ok("shift" in opened);
  shiftId = opened.shift.id;
});

test("a same-key retry replays the stored proposal; a different payload on that key conflicts", {
  skip: !enabled && "requires kiosk fixture DB" }, async () => {
  const key = `${tag}-replay-key`;
  const items = [{ sku: SKU, size: "M", qty: 2 }];
  const first = await submitRetailKiosk({ token, idempotencyKey: key, items });
  assert.equal(first.status, "PENDING");
  assert.equal(first.replayed, false);
  // JSONB stores {"qty","sku","size"}; the retry must still be recognised as the same request.
  const retry = await submitRetailKiosk({ token, idempotencyKey: key, items });
  assert.equal(retry.replayed, true);
  assert.equal(retry.submissionId, first.submissionId);
  await rejectsWith(submitRetailKiosk({ token, idempotencyKey: key, items: [{ ...items[0], qty: 3 }] }), "CONFLICT");
  assert.equal(Number((await query<{ n: string }>(
    "SELECT count(*)::text AS n FROM bms_retail_kiosk_submissions WHERE tenant_id=$1 AND idempotency_key=$2",
    [tenantId, key])).rows[0].n), 1);
  assert.equal((await retailKioskStatus(token, first.submissionId, key)).status, "PENDING");
  await rejectsWith(retailKioskStatus(token, first.submissionId, `${key}-wrong`), "UNAVAILABLE");
});

test("a sale-step price confirmation survives a cash mismatch and the corrected tender sells once", {
  skip: !enabled && "requires kiosk fixture DB" }, async () => {
  const key = `${tag}-sale-key`;
  const submitted = await submitRetailKiosk({ token, idempotencyKey: key, items: [{ sku: SKU, size: "M", qty: 2 }] });
  const id = submitted.submissionId;
  const accepted = await reviewRetailKiosk({ tenantId, locationId: branch, submissionId: id,
    actorUserId: actor, action: "accept" });
  assert.equal(accepted.status, "ACCEPTED");
  const acceptedFingerprint = (await row(id)).accepted_fingerprint;

  await query("UPDATE bms_products SET price=60 WHERE tenant_id=$1 AND sku=$2", [tenantId, SKU]);
  const changed = await acceptedRetailKioskSale(tenantId, branch, id, deviceId, shiftId);
  assert.equal(changed.status, "ACCEPTED");
  assert.ok(changed.status === "ACCEPTED" && changed.quoteChanged);
  if (changed.status !== "ACCEPTED") return;
  const stale = await confirmRetailKioskSaleQuote({ tenantId, locationId: branch, submissionId: id,
    actorUserId: actor, confirmedFingerprint: "0".repeat(64) });
  assert.equal(stale.status, "PRICE_CONFIRMATION_REQUIRED");
  assert.equal((await row(id)).accepted_fingerprint, acceptedFingerprint, "a stale confirmation writes nothing");
  const confirmed = await confirmRetailKioskSaleQuote({ tenantId, locationId: branch, submissionId: id,
    actorUserId: actor, confirmedFingerprint: changed.quoteFingerprint });
  assert.equal(confirmed.status, "CONFIRMED");
  assert.equal(Number((await row(id)).accepted_amount), 120);
  assert.equal((await row(id)).accepted_fingerprint, changed.quoteFingerprint);
  assert.equal(await audits(id, "retail.kiosk.sale_quote_confirmed"), 1);

  const mismatch = await sale(id, 100);
  assert.equal(mismatch.status, "PAYMENT_MISMATCH");
  // Before the fix this compared the current quote with the older accepted fingerprint and
  // returned CONFLICT for ever, stranding the proposal behind its own PENDING bill.
  const retry = await acceptedRetailKioskSale(tenantId, branch, id, deviceId, shiftId);
  assert.equal(retry.status, "ACCEPTED");
  assert.ok(retry.status === "ACCEPTED" && !retry.quoteChanged);
  assert.equal((await sale(id, 120, 1)).status, "PAYMENT_FAILED", "reservation still binds the basket");
  const sold = await sale(id, 120);
  assert.equal((await sale(id, 120)).status, "SOLD");
  assert.equal((await sale(id, 100)).status, "PAYMENT_FAILED", "completed sale binds the tender");
  assert.equal(sold.status, "SOLD");
  const final = await row(id);
  assert.equal(final.status, "SOLD");
  assert.ok(final.order_id);
  assert.equal(Number((await query<{ n: string }>(
    "SELECT count(*)::text AS n FROM bms_orders WHERE tenant_id=$1 AND idempotency_key=$2",
    [tenantId, retailKioskSaleKey(id)])).rows[0].n), 1);
  await rejectsWith(cancelAcceptedRetailKiosk({ tenantId, locationId: branch, submissionId: id,
    actorUserId: actor, reason: "too late" }), "CONFLICT");
});

test("an accepted proposal reaches a terminal non-sale state only after its POS bill is cancelled", {
  skip: !enabled && "requires kiosk fixture DB" }, async () => {
  const key = `${tag}-cancel-key`;
  const submitted = await submitRetailKiosk({ token, idempotencyKey: key, items: [{ sku: SKU, size: "M", qty: 2 }] });
  const id = submitted.submissionId;
  await reviewRetailKiosk({ tenantId, locationId: branch, submissionId: id, actorUserId: actor, action: "accept" });
  const mismatch = await sale(id, 1);
  assert.equal(mismatch.status, "PAYMENT_MISMATCH");
  await rejectsWith(cancelAcceptedRetailKiosk({ tenantId, locationId: branch, submissionId: id,
    actorUserId: actor, reason: "guest left" }), "CONFLICT");
  await rejectsWith(cancelAcceptedRetailKiosk({ tenantId, locationId: branch, submissionId: id,
    actorUserId: actor, reason: "   " }), "INVALID");
  const pending = (await query<{ id: string }>(
    "SELECT id FROM bms_orders WHERE tenant_id=$1 AND idempotency_key=$2 AND status='PENDING'",
    [tenantId, retailKioskSaleKey(id)])).rows[0];
  assert.ok(pending, "the mismatch keeps one PENDING bill for a corrected tender");
  assert.equal(await cancelOrder(tenantId, pending.id, actor), true);
  const cancelled = await cancelAcceptedRetailKiosk({ tenantId, locationId: branch, submissionId: id,
    actorUserId: actor, reason: "guest left" });
  assert.equal(cancelled.status, "REJECTED");
  const final = await row(id);
  assert.equal(final.status, "REJECTED");
  assert.equal(final.rejection_reason, "guest left");
  assert.equal(final.order_id, null);
  assert.equal(await audits(id, "retail.kiosk.cancel_accepted"), 1);
  assert.equal((await retailKioskStatus(token, id, key)).status, "REJECTED");
  await rejectsWith(acceptedRetailKioskSale(tenantId, branch, id, deviceId, shiftId), "CONFLICT");
});

test("the POS inbox lists open work before newer finished requests and RLS hides rows without a tenant", {
  skip: !enabled && "requires kiosk fixture DB" }, async () => {
  const listed = await listRetailKioskSubmissions(tenantId, branch);
  const firstClosed = listed.findIndex((item) => !["PENDING", "ACCEPTED"].includes(item.status));
  const lastOpen = listed.map((item) => ["PENDING", "ACCEPTED"].includes(item.status)).lastIndexOf(true);
  assert.ok(lastOpen >= 0 && firstClosed > lastOpen, "open requests must precede finished ones");
  const client = await getClient();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL ROLE bms_app");
    const count = async () => Number((await client.query<{ n: string }>(
      "SELECT count(*)::text AS n FROM bms_retail_kiosk_submissions WHERE tenant_id=$1", [tenantId])).rows[0].n);
    assert.equal(await count(), 0, "no tenant GUC must read no proposals");
    await client.query("SELECT set_config('bms.tenant_id',$1,true)", [tenantId]);
    assert.equal(await count(), listed.length);
  } finally {
    try { await client.query("ROLLBACK"); } catch {}
    client.release();
  }
});

test("legacy unpaid kiosk reservations require staff recovery without losing stock or taking payment", {
  skip: !enabled && "requires kiosk fixture DB" }, async () => {
  const stock = async () => (await query<{ current_stock: number; reserved_stock: number }>(
    `SELECT current_stock,reserved_stock FROM bms_inventory
      WHERE tenant_id=$1 AND location_id=$2 AND product_sku=$3 AND size='M'`, [tenantId, branch, SKU])).rows[0];
  for (const legacy of ["missing", "rejected-tender"]) {
    const before = await stock();
    const { submissionId } = await submitRetailKiosk({ token, idempotencyKey: tag + "-" + legacy,
      items: [{ sku: SKU, size: "M", qty: 2 }] });
    await reviewRetailKiosk({ tenantId, locationId: branch, submissionId, actorUserId: actor, action: "accept" });
    const accepted = await acceptedRetailKioskSale(tenantId, branch, submissionId, deviceId, shiftId);
    assert.ok(accepted.status === "ACCEPTED" && !accepted.quoteChanged);
    assert.equal((await sale(submissionId, 1)).status, "PAYMENT_MISMATCH");
    // Simulate the two persisted formats predating the cash-correction digest on this new fixture only.
    const previous = legacy === "missing" ? null : hashPosSaleRequest(saleRequest(submissionId, 1));
    const pending = await query<{ id: string }>(`UPDATE bms_orders SET pos_sale_request_hash=$3
      WHERE tenant_id=$1 AND idempotency_key=$2 AND status='PENDING' RETURNING id`,
      [tenantId, retailKioskSaleKey(submissionId), previous]);
    assert.equal(pending.rowCount, 1);
    const orderId = pending.rows[0].id;
    assert.equal((await sale(submissionId, accepted.currentAmount)).status, "PAYMENT_FAILED");
    assert.deepEqual(await stock(), { ...before, reserved_stock: before.reserved_stock + 2 });
    await rejectsWith(cancelAcceptedRetailKiosk({ tenantId, locationId: branch, submissionId,
      actorUserId: actor, reason: "FAKE retry" }), "CONFLICT");
    assert.equal(await cancelOrder(tenantId, orderId, actor), true);
    const cancelled = await cancelAcceptedRetailKiosk({ tenantId, locationId: branch, submissionId,
      actorUserId: actor, reason: "FAKE legacy recovery" });
    assert.equal(cancelled.status, "REJECTED");
    assert.deepEqual(await stock(), before);
    assert.equal((await query("SELECT 1 FROM bms_payments WHERE tenant_id=$1 AND order_id=$2",
      [tenantId, orderId])).rowCount, 0);
    assert.equal(await audits(submissionId, "retail.kiosk.cancel_accepted"), 1);
  }
});

test("a corrected tender for the last units is not refused by the proposal's own reservation", {
  skip: !enabled && "requires kiosk fixture DB" }, async () => {
  // Exactly two free units are left, and this proposal's own PENDING bill reserves both.
  await query(`UPDATE bms_inventory SET current_stock=reserved_stock+2
    WHERE tenant_id=$1 AND location_id=$2 AND product_sku=$3 AND size='M'`, [tenantId, branch, SKU]);
  const submitAccepted = async (suffix: string) => {
    const { submissionId } = await submitRetailKiosk({ token, idempotencyKey: `${tag}-${suffix}`,
      items: [{ sku: SKU, size: "M", qty: 2 }] });
    await reviewRetailKiosk({ tenantId, locationId: branch, submissionId, actorUserId: actor, action: "accept" });
    return submissionId;
  };
  const own = await submitAccepted("last-units");
  const other = await submitAccepted("last-units-other");
  const first = await acceptedRetailKioskSale(tenantId, branch, own, deviceId, shiftId);
  assert.ok(first.status === "ACCEPTED" && !first.quoteChanged);
  assert.equal((await sale(own, 1)).status, "PAYMENT_MISMATCH");

  const retry = await acceptedRetailKioskSale(tenantId, branch, own, deviceId, shiftId);
  assert.ok(retry.status === "ACCEPTED" && !retry.quoteChanged);
  // The reservation counts for its own bill only: nobody else may take the same two units.
  await rejectsWith(acceptedRetailKioskSale(tenantId, branch, other, deviceId, shiftId), "CONFLICT");
  if (retry.status !== "ACCEPTED") return;
  assert.equal((await sale(own, retry.currentAmount)).status, "SOLD");
});
