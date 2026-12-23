// Retail growth services on a real schema: purchase suggestions (10.165), customer return requests (10.166)
// and Action Center sources (10.168). The mocked tests prove branching; these prove the SQL, grants, RLS,
// foreign keys and locks those services depend on.
// Run: cd apps/web && npm run test:db:suite -- retail-growth
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { before } from "node:test";
import { getClient, query } from "../apps/web/lib/db.ts";
import { beginTenantTx } from "../apps/web/lib/bms/tenant.ts";
import { confirmPoSuggestionPreview, createPoSuggestionPreview, listPoSuggestionCandidates } from "../apps/web/lib/bms/purchaseSuggestions.ts";
import { getCustomerReturnView, issueCustomerReturnToken, listCustomerReturnRequests, readCustomerReturnEvidence,
  reconcileCustomerReturnRequest, reviewCustomerReturnRequest, revokeCustomerReturnTokens, submitCustomerReturnRequest } from "../apps/web/lib/bms/customerReturnRequests.ts";
import { listActionSourceWorkQueue, refreshActions, transitionAction } from "../apps/web/lib/bms/actionCenter.ts";
import { partiallyReturnPosSale } from "../apps/web/lib/bms/pos.ts";
import { assertCostingTestDatabase, withAuditFailure, withCostingFixture } from "./testing/restaurantCostingFixture.mts";

type F = Parameters<Parameters<typeof withCostingFixture>[0]>[0];
before(assertCostingTestDatabase);

const one = async (sql: string, args: unknown[]) => (await query(sql, args)).rows[0];
const count = async (table: string, tenant: string) => Number((await one(`SELECT count(*) AS n FROM ${table} WHERE tenant_id=$1`, [tenant])).n);

/** The shared fixture deletes its own tables; these hang off them and must go first. */
const withShop = (work: (f: F) => Promise<void>) => withCostingFixture(async f => {
  try { await work(f); } finally {
    for (const table of ["bms_action_source_items", "bms_action_events", "bms_actions", "bms_purchase_suggestion_previews",
      "bms_customer_return_evidence", "bms_customer_return_events", "bms_customer_return_requests", "bms_customer_return_tokens",
      "bms_messages", "bms_conversations"]) await query(`DELETE FROM ${table} WHERE tenant_id=$1`, [f.tenant]);
  }
});
const restrict = (f: F, user: string, location: string) =>
  query("INSERT INTO bms_user_allowed_locations(tenant_id,user_id,location_id) VALUES($1,$2,$3)", [f.tenant, user, location]);

/** Seven paid bills on seven days: the smallest history the forecast accepts. */
async function sellingProduct(f: F, sku = "FAKE-BUY") {
  await f.product(sku, 40);
  await query("INSERT INTO bms_product_variants(tenant_id,product_sku,code,sort_order) VALUES($1,$2,'BASE',0) ON CONFLICT DO NOTHING", [f.tenant, sku]);
  await query("INSERT INTO bms_product_stock_policies(tenant_id,product_sku,stock_policy,base_unit) VALUES($1,$2,'DIRECT','PIECE') ON CONFLICT DO NOTHING", [f.tenant, sku]);
  for (let day = 1; day <= 7; day++) {
    const { orderId } = await f.sale(sku, 2);
    await query("UPDATE bms_orders SET paid_at=now()-make_interval(days=>$3),created_at=now()-make_interval(days=>$3) WHERE tenant_id=$1 AND id=$2", [f.tenant, orderId, day]);
  }
  await query("UPDATE bms_inventory SET current_stock=3 WHERE tenant_id=$1 AND location_id=$2 AND product_sku=$3", [f.tenant, f.location, sku]);
  const supplierId = (await one("INSERT INTO bms_suppliers(tenant_id,name) VALUES($1,'FAKE supplier') RETURNING id", [f.tenant])).id as string;
  await query(`INSERT INTO bms_supplier_products(tenant_id,supplier_id,product_sku,size,supplier_sku,last_unit_cost,min_order_qty)
    VALUES($1,$2,$3,'BASE','FAKE-SUP-1',40,5)`, [f.tenant, supplierId, sku]);
  return { sku, supplierId };
}
const candidate = async (f: F, supplierId: string, sku: string) =>
  (await listPoSuggestionCandidates({ tenantId: f.tenant, actorId: f.actor, locationId: f.location, supplierId })).candidates.find(c => c.evidence.sku === sku);

test("purchase suggestion: reviewed evidence becomes one PO, and that PO is not suggested again", () => withShop(async f => {
  const { sku, supplierId } = await sellingProduct(f);
  const scope = { tenantId: f.tenant, actorId: f.actor, locationId: f.location, supplierId };
  const seen = (await candidate(f, supplierId, sku))!;
  assert.equal(seen.eligible, true); assert.ok(seen.evidence.suggestedQty > 0);
  const qty = seen.evidence.suggestedQty, items = [{ sku, size: "BASE", qty }];
  await assert.rejects(createPoSuggestionPreview({ ...scope, items: [{ sku, size: "BASE", qty: 1 }] }), /BELOW_MOQ/);
  await assert.rejects(createPoSuggestionPreview({ ...scope, items: [{ sku, size: "BASE", qty: qty * 3 }] }), /REASON_REQUIRED/);
  const preview = await createPoSuggestionPreview({ ...scope, items });
  assert.equal(preview.total, qty * 40); assert.equal(await count("bms_purchase_orders", f.tenant), 0, "a preview is not an order");
  const confirm = (actorId = f.actor, tenantId = f.tenant) => confirmPoSuggestionPreview({ tenantId, actorId, previewId: preview.id, confirmed: true });
  assert.equal((await confirm(f.approver)).status, "NOT_FOUND"); assert.equal((await confirm(f.actor, randomUUID())).status, "NOT_FOUND");
  // A double click or a retry after a lost answer must name the same order, never "stale".
  const results = await Promise.all([confirm(), confirm()]);
  assert.deepEqual(results.map(r => r.status), ["CREATED", "CREATED"], JSON.stringify(results));
  assert.equal(results[0].poId, results[1].poId); assert.equal((await confirm()).poId, results[0].poId);
  assert.equal(await count("bms_purchase_orders", f.tenant), 1);
  const line = await one("SELECT qty_ordered,unit_cost::text FROM bms_purchase_order_items WHERE tenant_id=$1", [f.tenant]);
  assert.equal(Number(line.qty_ordered), qty); assert.equal(Number(line.unit_cost), 40);
  assert.equal(Number((await one("SELECT current_stock AS n FROM bms_inventory WHERE tenant_id=$1 AND location_id=$2 AND product_sku=$3", [f.tenant, f.location, sku])).n), 3, "ordering receives nothing");
  // An ordinary PO names no branch: it is not subtracted, but the buyer is told about it.
  assert.equal(seen.openPoWithoutBranch, 0);
  // The goods are on the way to this branch, so the same shortage must not be ordered twice.
  const after = await candidate(f, supplierId, sku);
  assert.equal(after, undefined, `suggested again: ${JSON.stringify(after?.evidence)}`);
}));

test("purchase suggestion: changed stock, expiry, branch limits and audit failure create nothing", () => withShop(async f => {
  const { sku, supplierId } = await sellingProduct(f);
  const scope = { tenantId: f.tenant, actorId: f.actor, locationId: f.location, supplierId };
  const qty = (await candidate(f, supplierId, sku))!.evidence.suggestedQty, items = [{ sku, size: "BASE", qty }];
  const confirm = (previewId: string, actorId = f.actor) => confirmPoSuggestionPreview({ tenantId: f.tenant, actorId, previewId, confirmed: true });
  let preview = await createPoSuggestionPreview({ ...scope, items });
  await query("UPDATE bms_inventory SET current_stock=4 WHERE tenant_id=$1 AND location_id=$2 AND product_sku=$3", [f.tenant, f.location, sku]);
  assert.equal((await confirm(preview.id)).status, "STALE");
  preview = await createPoSuggestionPreview({ ...scope, items });
  await query("UPDATE bms_supplier_products SET last_unit_cost=41 WHERE tenant_id=$1", [f.tenant]);
  assert.equal((await confirm(preview.id)).status, "STALE");
  preview = await createPoSuggestionPreview({ ...scope, items });
  await query("UPDATE bms_purchase_suggestion_previews SET expires_at=now()-interval '1 second' WHERE tenant_id=$1", [f.tenant]);
  assert.equal((await confirm(preview.id)).status, "EXPIRED");
  preview = await createPoSuggestionPreview({ ...scope, items });
  await withAuditFailure(f.tenant, "purchase.suggestion_confirm", async () => { await assert.rejects(confirm(preview.id), /TEST_COST_AUDIT_FAILURE/); });
  assert.equal(await count("bms_purchase_orders", f.tenant), 0);
  const mine = await createPoSuggestionPreview({ ...scope, actorId: f.approver, items });
  await restrict(f, f.approver, f.locations[1]);
  await assert.rejects(listPoSuggestionCandidates({ ...scope, actorId: f.approver }), /BRANCH_FORBIDDEN/);
  await assert.rejects(confirm(mine.id, f.approver), /BRANCH_FORBIDDEN/);
  assert.equal(await count("bms_purchase_orders", f.tenant), 0);
}));

const PNG = `data:image/png;base64,${Buffer.from("89504e470d0a1a0a0000000d49484452", "hex").toString("base64")}`;
async function soldToLineCustomer(f: F, qty = 3) {
  await query("UPDATE bms_store_profile SET business_archetype='mini_mart' WHERE tenant_id=$1", [f.tenant]);
  if (!(await query("SELECT 1 FROM bms_products WHERE tenant_id=$1 AND sku='FAKE-SHIRT'", [f.tenant])).rowCount) await f.product("FAKE-SHIRT", 40);
  const { orderId, device, shift } = await f.sale("FAKE-SHIRT", qty), ref = `U-${randomUUID()}`;
  const customerId = (await one("INSERT INTO bms_customers(tenant_id,name) VALUES($1,'FAKE customer') RETURNING id", [f.tenant])).id;
  await query("INSERT INTO bms_customer_identities(tenant_id,customer_id,channel,external_ref) VALUES($1,$2,'line',$3)", [f.tenant, customerId, ref]);
  await query("UPDATE bms_orders SET customer_id=$3 WHERE tenant_id=$1 AND id=$2", [f.tenant, orderId, customerId]);
  const conversationId = (await one("INSERT INTO bms_conversations(tenant_id,channel,customer_ref,customer_id) VALUES($1,'line',$2,$3) RETURNING id", [f.tenant, ref, customerId])).id;
  const say = async (body: string) => (await one("INSERT INTO bms_messages(tenant_id,conversation_id,direction,body,sender) VALUES($1,$2,'IN',$3,'customer') RETURNING id::text AS id", [f.tenant, conversationId, body])).id as string;
  const evidenceMessageId = await say("ขอลิงก์คืนสินค้า");
  const issue = (patch: object = {}) => issueCustomerReturnToken({ tenantId: f.tenant, actorId: f.actor, orderId, conversationId, evidenceMessageId, ...patch });
  const itemId = (await one("SELECT id::text AS id FROM bms_order_items WHERE tenant_id=$1 AND order_id=$2", [f.tenant, orderId])).id as string;
  return { orderId, device, shift, say, issue, itemId };
}
const key = () => randomUUID();

test("customer return: private link, one request per line, exact retry, no money or stock moved", () => withShop(async f => {
  const s = await soldToLineCustomer(f);
  await assert.rejects(s.issue({ evidenceMessageId: await s.say("สวัสดี") }), /CUSTOMER_VERIFICATION_REQUIRED/);
  const old = await s.issue(), { token } = await s.issue();
  assert.equal(await getCustomerReturnView(old.token), null, "a new link replaces the old one");
  const stored = await one("SELECT token_hash FROM bms_customer_return_tokens WHERE tenant_id=$1 AND revoked_at IS NULL", [f.tenant]);
  assert.ok(!token.includes(stored.token_hash) && !stored.token_hash.includes(token.split(".")[1]));
  assert.equal((await getCustomerReturnView(token))!.lines[0].requestableQty, 3);
  const stockBefore = (await one("SELECT current_stock AS n FROM bms_inventory WHERE tenant_id=$1 AND location_id=$2 AND product_sku='FAKE-SHIRT'", [f.tenant, f.location])).n;
  const input = { token, orderItemId: s.itemId, qty: 1, reason: "FAKE สินค้าชำรุด", imageDataUrl: PNG, idempotencyKey: key() };
  const [a, b] = await Promise.all([submitCustomerReturnRequest(input), submitCustomerReturnRequest(input)]) as any[];
  assert.deepEqual([a.status, b.status], ["REQUESTED", "REQUESTED"]); assert.equal(a.requestId, b.requestId);
  assert.equal((await submitCustomerReturnRequest({ ...input, qty: 2 })).status, "IDEMPOTENCY_CONFLICT");
  // One open request per line: the page must not offer what the database will refuse.
  assert.equal((await getCustomerReturnView(token))!.lines[0].requestableQty, 0);
  assert.equal((await submitCustomerReturnRequest({ ...input, idempotencyKey: key() })).status, "ALREADY_REQUESTED");
  assert.equal(await count("bms_pos_returns", f.tenant), 0);
  assert.equal((await one("SELECT current_stock AS n FROM bms_inventory WHERE tenant_id=$1 AND location_id=$2 AND product_sku='FAKE-SHIRT'", [f.tenant, f.location])).n, stockBefore);
  // The picture opens only with this order's link or an in-branch staff account.
  const evidence = (await one("SELECT id FROM bms_customer_return_evidence WHERE tenant_id=$1", [f.tenant])).id;
  assert.equal((await readCustomerReturnEvidence({ id: evidence, token }))?.mime, "image/png");
  const other = await soldToLineCustomer(f), otherToken = (await other.issue()).token;
  assert.equal(await readCustomerReturnEvidence({ id: evidence, token: otherToken }), null);
  assert.equal(await readCustomerReturnEvidence({ id: evidence }), null);
  await restrict(f, f.approver, f.locations[1]);
  await assert.rejects(readCustomerReturnEvidence({ id: evidence, tenantId: f.tenant, actorId: f.approver }), /BRANCH_FORBIDDEN/);
  assert.equal((await listCustomerReturnRequests({ tenantId: f.tenant, actorId: f.approver })).length, 0);
  assert.equal((await listCustomerReturnRequests({ tenantId: f.tenant, actorId: f.actor })).length, 1);
  assert.equal((await revokeCustomerReturnTokens({ tenantId: f.tenant, actorId: f.actor, orderId: s.orderId })).count, 1);
  assert.equal((await submitCustomerReturnRequest({ ...input, idempotencyKey: key() })).status, "INVALID_TOKEN");
  const c = await getClient();
  try { await beginTenantTx(c, randomUUID()); assert.equal((await c.query("SELECT 1 FROM bms_customer_return_requests")).rowCount, 0); await c.query("ROLLBACK"); } finally { c.release(); }
}));

test("customer return: review is versioned, and closing needs a real return recorded afterwards", () => withShop(async f => {
  const s = await soldToLineCustomer(f), { token } = await s.issue();
  const submit = (patch: object = {}) => submitCustomerReturnRequest({ token, orderItemId: s.itemId, qty: 2, reason: "FAKE ผิดขนาด", idempotencyKey: key(), ...patch });
  await withAuditFailure(f.tenant, "customer_return.request", async () => { await assert.rejects(submit(), /TEST_COST_AUDIT_FAILURE/); });
  assert.equal(await count("bms_customer_return_requests", f.tenant), 0, "no request without its audit row");
  assert.equal((await submit({ qty: 4 })).status, "OVER_REQUEST");
  const id = (await submit() as any).requestId as string;
  const base = { tenantId: f.tenant, actorId: f.actor, id }, review = (status: any, expectedVersion: number) =>
    reviewCustomerReturnRequest({ ...base, status, expectedVersion, note: "FAKE รับเรื่องแล้ว", confirmed: true });
  assert.equal((await reconcileCustomerReturnRequest(base)).status, "INVALID_STATE");
  const both = await Promise.all([review("APPROVED_FOR_PROCESSING", 1), review("REJECTED", 1)]);
  assert.equal(both.filter(r => r.status === "STALE").length, 1, JSON.stringify(both));
  if (both[0].status === "STALE") {
    // Rejected first: the line opens again and a new request can be approved.
    assert.equal((await getCustomerReturnView(token))!.lines[0].requestableQty, 3);
    return;
  }
  assert.equal((await reconcileCustomerReturnRequest(base)).status, "RETURN_NOT_RECORDED");
  const back = await partiallyReturnPosSale({ tenantId: f.tenant, deviceId: s.device, shiftId: s.shift, orderId: s.orderId, actorUserId: f.actor, approvedByUserId: f.approver,
    note: "[CUSTOMER_CHANGE] FAKE", idempotencyKey: key(), lines: [{ orderItemId: Number(s.itemId), packQty: 2 }] });
  assert.equal(back.status, "PARTIAL_RETURNED", JSON.stringify(back));
  assert.deepEqual(await reconcileCustomerReturnRequest(base), { status: "RETURN_RECORDED", refundStatus: "NOT_VERIFIED" });
  assert.equal((await reconcileCustomerReturnRequest(base) as any).replayed, true);
  assert.equal((await getCustomerReturnView(token))!.lines[0].requestableQty, 1);
}));

test("Action Center source: opens once, cannot be closed early, closes from the real record", () => withShop(async f => {
  await f.product("FAKE-PACK");
  const slip = await f.sale("FAKE-PACK"), packing = await f.sale("FAKE-PACK", 1, f.locations[1]);
  await query("UPDATE bms_orders SET status='PENDING' WHERE tenant_id=$1 AND id=$2", [f.tenant, slip.orderId]);
  const paymentId = (await one(`INSERT INTO bms_payments(tenant_id,order_id,method,amount,status,slip_url,created_at)
    VALUES($1,$2,'BANK_TRANSFER',107,'PENDING','/api/files/FAKE',now()-interval '3 hours') RETURNING id`, [f.tenant, slip.orderId])).id;
  await query("UPDATE bms_orders SET status='PACKING',updated_at=now()-interval '25 hours' WHERE tenant_id=$1 AND id=$2", [f.tenant, packing.orderId]);
  await refreshActions(f.tenant); await refreshActions(f.tenant);
  const queue = (allowedLocationIds: string[] | null) => listActionSourceWorkQueue({ tenantId: f.tenant, allowedLocationIds, allowedSourceTypes: ["PAYMENT_SLIP", "PACKING_ORDER"] });
  const all = await queue(null);
  assert.equal(all.pendingCount, 2, JSON.stringify(all.items)); assert.equal((await queue([f.locations[1]])).pendingCount, 1);
  const action = (await one("SELECT action_id FROM bms_action_source_items WHERE tenant_id=$1 AND source_id=$2", [f.tenant, paymentId])).action_id;
  const packed = (await one("SELECT action_id FROM bms_action_source_items WHERE tenant_id=$1 AND source_id=$2", [f.tenant, packing.orderId])).action_id;
  await transitionAction(f.tenant, action, f.actor, "ACCEPTED", null, null, undefined, { allowedLocationIds: null });
  await assert.rejects(transitionAction(f.tenant, action, f.actor, "COMPLETED", null, null, undefined, { allowedLocationIds: null }), /SOURCE_STILL_OPEN/);
  await assert.rejects(transitionAction(f.tenant, action, f.actor, "DISMISSED", "FAKE", null, undefined, { allowedLocationIds: null }), /SOURCE_STILL_OPEN/);
  await assert.rejects(transitionAction(f.tenant, packed, f.actor, "ACCEPTED", null, null, undefined, { allowedLocationIds: [f.location] }), /BRANCH_FORBIDDEN/);
  await query("UPDATE bms_payments SET status='REJECTED' WHERE tenant_id=$1 AND id=$2", [f.tenant, paymentId]);
  await transitionAction(f.tenant, action, f.actor, "COMPLETED", null, null, undefined, { allowedLocationIds: null });
  await query("UPDATE bms_orders SET status='SHIPPED' WHERE tenant_id=$1 AND id=$2", [f.tenant, packing.orderId]);
  await refreshActions(f.tenant);
  assert.equal((await one("SELECT status FROM bms_actions WHERE tenant_id=$1 AND id=$2", [f.tenant, packed])).status, "EXPIRED");
  assert.equal((await one("SELECT status FROM bms_actions WHERE tenant_id=$1 AND id=$2", [f.tenant, action])).status, "COMPLETED");
  assert.equal((await queue(null)).pendingCount, 0);
  assert.equal(Number((await one("SELECT count(*) AS n FROM bms_audit_log WHERE tenant_id=$1 AND action='action.source_resolved'", [f.tenant])).n), 1);
}));

test("purchase suggestion: an ordinary open PO without a branch is shown beside the suggestion", () => withShop(async f => {
  const { sku, supplierId } = await sellingProduct(f);
  const po = (await one("INSERT INTO bms_purchase_orders(tenant_id,supplier_id,status) VALUES($1,$2,'OPEN') RETURNING id", [f.tenant, supplierId])).id;
  await query("INSERT INTO bms_purchase_order_items(tenant_id,po_id,product_sku,size,qty_ordered,qty_received,unit_cost) VALUES($1,$2,$3,'BASE',12,2,40)", [f.tenant, po, sku]);
  const seen = (await candidate(f, supplierId, sku))!;
  assert.equal(seen.openPoWithoutBranch, 10); assert.equal(seen.evidence.allocatedIncoming, 0);
}));
