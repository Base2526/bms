/**
 * Disposable-only trace. The caller discards the entire synthetic clone after verification.
 * See docs/qa/full-system-audit/TRANSACTIONS.md for the marker and upgrade procedure.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { query } from "../apps/web/lib/db.ts";
import { upsertProduct, setProductActive } from "../apps/web/lib/bms/products.ts";
import { createPurchaseOrder, receivePurchaseOrder } from "../apps/web/lib/bms/purchase.ts";
import { createExpenseDocument, getExpenseTaxSummary, getInputVatReport } from "../apps/web/lib/bms/expenseDocuments.ts";
import { createStockTransfer, sendStockTransfer, receiveStockTransfer } from "../apps/web/lib/bms/stockTransfers.ts";
import {
  upsertPosDevice, openPosShift, closePosShift, recordPosSale, getLatestPosSale, getPosShiftReport,
  returnPosSale, completePosRefundAllocation, recoverPosSaleByIdempotencyKey,
} from "../apps/web/lib/bms/pos.ts";
import { getDashboard } from "../apps/web/lib/bms/dashboard.ts";
import { getSalesSummary } from "../apps/web/lib/bms/reports.ts";

const enabled = process.env.BMS_TRACE_DISPOSABLE === "1";
async function assertDisposable(database = "bms_qa_transaction_trace") {
  assert.equal(process.env.POSTGRES_HOST, "127.0.0.1");
  assert.match(process.env.POSTGRES_PORT ?? "", /^\d+$/);
  assert.notEqual(process.env.POSTGRES_PORT, "5432");
  assert.equal(process.env.POSTGRES_DB, database);
  const check = await query(`SELECT current_database() AS db, current_setting('bms.trace_disposable',true) AS marker`);
  assert.equal(check.rows[0].db, process.env.POSTGRES_DB);
  assert.equal(check.rows[0].marker, process.env.POSTGRES_DB);
}

async function createShop(online = false) {
  const tenantId = randomUUID();
  const sku = "FAKE-TRACE";
  const size = online ? "M" : "BASE";
  await query("INSERT INTO bms_tenants(id,name,slug,plan) VALUES ($1,'FAKE trace',$2,'business')",
    [tenantId, "fake-trace-" + tenantId]);
  await query(`INSERT INTO bms_store_profile(tenant_id,currency,vat_registered,price_includes_vat,vat_rate)
    VALUES ($1,'THB',TRUE,TRUE,7)`, [tenantId]);
  const branch = async (code: string, main: boolean) => (await query<{ id: string }>(
    `INSERT INTO bms_locations(tenant_id,code,name,branch_code,is_head_office,active)
     VALUES ($1,$2,$2,$3,$4,TRUE) RETURNING id`, [tenantId, code, main ? "00000" : "00001", main])).rows[0].id;
  const source = await branch("A", true);
  const destination = await branch("B", false);
  const actor = async (role: string) => (await query<{ id: string }>(
    `INSERT INTO users(name,username,email,role,role_id,tenant_id,password_hash,fake_test)
     SELECT $2,$2,$2,'Administrator',id,$1,'!',TRUE FROM roles WHERE name='Administrator'
     ORDER BY id LIMIT 1 RETURNING id`, [tenantId, role + "-" + tenantId + "@example.invalid"])).rows[0].id;
  const cashier = await actor("cashier");
  const approver = await actor("approver");
  const draft = await upsertProduct(tenantId, {
    sku, name: sku, price: 107, cost_price: 50, vat_category: "V",
    variant_codes: [size], sales_surfaces: online ? ["CUSTOMER_AI", "ONLINE_ORDER"] : ["RETAIL_POS"],
  }, cashier);
  assert.equal(draft.active, false);
  assert.ok(await setProductActive(tenantId, sku, true, cashier));
  return { tenantId, source, destination, cashier, approver, sku, size };
}

// Run this entry point only in a temporary copy of the old application at d0de76db5.
// The normal contract runner never creates or alters pre-upgrade sale evidence.
if (enabled && process.env.BMS_TRACE_SEED_LEGACY === "1") {
  test("seed a paid receipt on the pre-10.157 schema", async () => {
    await assertDisposable("bms_qa_trace_base");
    const schema = await query(`SELECT 1 FROM information_schema.columns
      WHERE table_schema='public' AND table_name='bms_orders' AND column_name='pos_sale_request_hash'`);
    assert.equal(schema.rowCount, 0);
    const { tenantId, source, cashier, sku, size } = await createShop();
    await query(`INSERT INTO bms_inventory(tenant_id,location_id,product_sku,size,current_stock,reserved_stock)
      VALUES($1,$2,$3,$4,20,0)`, [tenantId, source, sku, size]);
    const deviceId = (await upsertPosDevice(tenantId,
      { locationId: source, code: "FAKE-LEGACY", active: true })).id;
    const opened = await openPosShift({ tenantId, deviceId, openedBy: cashier, openingFloat: 100 });
    assert.equal(opened.status, "OPENED");
    const sale = await recordPosSale({ tenantId, deviceId, shiftId: opened.shift.id, cashierUserId: cashier,
      lines: [{ sku, size, packQty: 1 }], payments: [{ method: "CASH", amount: 107, cashTendered: 120 }],
      idempotencyKey: "FAKE-trace-legacy" });
    assert.equal(sale.status, "SOLD");
    const receipt = await getLatestPosSale(tenantId, deviceId);
    assert.ok(receipt && receipt.total === 107 && receipt.cashChange === 13);
    assert.equal((await getDashboard(tenantId, [source])).revenueTotal, 107);
    const inventory = await query(`SELECT current_stock FROM bms_inventory
      WHERE tenant_id=$1 AND location_id=$2 AND product_sku=$3 AND size=$4`, [tenantId, source, sku, size]);
    assert.equal(inventory.rows[0].current_stock, 19);
  });
} else {
  registerTraceTests();
}

function registerTraceTests() {
  test("supplier receipt to transfer, split POS tender, merchandise return and day reports reconcile the same SKU", {
    skip: !enabled && "requires a marked, disposable retail trace database",
  }, async () => {
    await assertDisposable();
    const { tenantId, source, destination, cashier, approver, sku, size } = await createShop();
    const lotNo = "FAKE-BATCH";
    const expiryDate = "2099-12-31";
    const today = async () => (await query<{ day: string }>(
      "SELECT to_char(now() AT TIME ZONE 'Asia/Bangkok', 'YYYY-MM-DD') AS day")).rows[0].day;
    const day = await today();
    const stock = async (locationId: string, expected: number) => {
      const keys = [tenantId, locationId, sku, size];
      const rows = await query(`SELECT current_stock,reserved_stock FROM bms_inventory
        WHERE tenant_id=$1 AND location_id=$2 AND product_sku=$3 AND size=$4`, keys);
      assert.equal(Number(rows.rows[0]?.current_stock ?? 0), expected);
      assert.equal(Number(rows.rows[0]?.reserved_stock ?? 0), 0);
      const lots = await query(`SELECT lot_no,expiry_date::text,qty FROM bms_inventory_lots
        WHERE tenant_id=$1 AND location_id=$2 AND product_sku=$3 AND size=$4`, keys);
      assert.equal(lots.rowCount, expected === 0 ? 0 : 1);
      if (expected) assert.deepEqual(lots.rows[0], {lot_no: lotNo, expiry_date: expiryDate, qty: expected});
    };
    const purchase = { tenantId, supplierName: "FAKE vendor", requestId: randomUUID(), audit: { actor: cashier },
      items: [{ sku, size, qty: 20, unitCost: 50, supplierUnitName: "case", supplierUnitQty: 2,
        baseQtyPerSupplierUnit: 10, conversionEvidence: "FAKE packaging label" }] };
    const po = await createPurchaseOrder(purchase);
    assert.ok(po.status === "CREATED" && po.supplierId);
    assert.equal(po.total, 1000);
    const key = randomUUID();
    const receive = () => receivePurchaseOrder(tenantId, po.poId,
      [{ sku, size, qty: 20, supplierQty: 2, lotNo, expiryDate }], cashier, cashier,
      { locationId: source, staffIdempotency: { actorUserId: cashier, key }, audit: { actor: cashier } });
    assert.equal((await receive()).status, "RECEIVED");
    const duplicate = await receive();
    assert.ok(duplicate.status === "RECEIVED" && duplicate.replayed);
    await stock(source, 20);
    const expense = { locationId: source, purchaseOrderId: po.poId, supplierId: po.supplierId,
      category: "INVENTORY" as const, documentKind: "TAX_INVOICE" as const, documentNo: "FAKE-INV-1",
      payeeTaxId: "0105555555554", payeeBranchCode: "00000", payeeType: "JURISTIC" as const,
      documentDate: day, paidAt: day, amountBeforeVat: po.total, vatAmount: 70,
      vatClaimMonth: day.slice(0,7) + "-01", idempotencyKey: randomUUID() };
    const document = await createExpenseDocument(tenantId, cashier, expense);
    assert.equal(document.purchaseOrderId, po.poId);
    assert.equal(document.supplierId, po.supplierId);
    assert.equal((await createExpenseDocument(tenantId, cashier, expense)).id, document.id);
    const period = { from: day, to: day, locationId: source };
    assert.equal((await getExpenseTaxSummary(tenantId, period)).grandTotal.expenseBase, 1000);
    assert.equal((await getInputVatReport(tenantId, period)).totals.vatAmount, 70);
    await stock(source, 20);

    const transfer = await createStockTransfer({ tenantId, fromLocationId: source, toLocationId: destination,
      createdBy: cashier, items: [{ sku, size, qty: 8 }] });
    assert.equal(transfer.status, "CREATED");
    const move = { tenantId, transferId: transfer.transferId, actorUserId: cashier };
    assert.equal((await sendStockTransfer(move)).status, "OK");
    await stock(source, 12);
    await stock(destination, 0);
    assert.equal((await receiveStockTransfer(move)).status, "OK");
    assert.equal((await receiveStockTransfer(move)).status, "WRONG_STATE");
    await stock(destination, 8);
    const trail = await query(`SELECT action FROM bms_audit_log WHERE tenant_id=$1 AND target=$2
      AND actor=$3 AND action LIKE 'inventory.transfer.%' ORDER BY action`, [tenantId, move.transferId, cashier]);
    assert.deepEqual(trail.rows.map(r => r.action),
      ["inventory.transfer.create", "inventory.transfer.receive", "inventory.transfer.send"]);

    const deviceId = (await upsertPosDevice(tenantId,
      { locationId: destination, code: "FAKE-TRACE", active: true })).id;
    const shift = await openPosShift({ tenantId, deviceId, openedBy: cashier, openingFloat: 500 });
    assert.equal(shift.status, "OPENED");
    const shiftId = shift.shift.id;
    const saleRequest: Parameters<typeof recordPosSale>[0] = {
      tenantId, deviceId, shiftId, cashierUserId: cashier, idempotencyKey: randomUUID(),
      lines: [{ sku, size, packQty: 2 }],
      payments: [{ method: "CASH", amount: 100, cashTendered: 120 },
        { method: "CARD", amount: 114, ref: "FAKE-CARD" }],
    };
    const sale = await recordPosSale(saleRequest);
    assert.equal(sale.status, "SOLD", JSON.stringify(sale));
    assert.ok(typeof sale.orderId === "string");
    const saleRetry = await recordPosSale(saleRequest);
    assert.ok(saleRetry.status === "SOLD" && saleRetry.orderId === sale.orderId && saleRetry.replayed);
    await stock(destination, 6);
    const receipt = await getLatestPosSale(tenantId, deviceId);
    assert.ok(receipt && receipt.orderId === sale.orderId && receipt.total === 214);
    const cash = receipt.payments.find(p => p.method === "CASH");
    assert.equal(cash?.cashTendered, 120);
    assert.equal(cash?.cashChange, 20);
    assert.equal(receipt.lines[0].lineTotal, 214);
    const reconcile = async (refund: number) => {
      const summary = await getSalesSummary(tenantId, day, await today(), destination);
      assert.equal(summary.revenue, 214);
      assert.equal(summary.refundTotal, refund);
      assert.equal(summary.netRevenue, 214 - refund);
      assert.equal((await getDashboard(tenantId, [destination])).revenueTotal, 214 - refund);
      assert.equal((await getDashboard(tenantId, [source])).revenueTotal, 0);
    };
    await reconcile(0);

    const request = { tenantId, deviceId, shiftId, orderId: sale.orderId, actorUserId: cashier,
      approvedByUserId: approver, note: "FAKE full return", idempotencyKey: randomUUID() };
    // Inject a one-unit lot discrepancy into this isolated tenant. The return must roll back
    // everything, including its tentative inventory update and idempotency claim.
    const drift = async (before: number, after: number) => {
      const changed = await query(`UPDATE bms_inventory_lots SET qty=$6
        WHERE tenant_id=$1 AND location_id=$2 AND product_sku=$3 AND size=$4 AND lot_no=$5 AND qty=$7`,
      [tenantId, destination, sku, size, lotNo, after, before]);
      assert.equal(changed.rowCount, 1);
    };
    await drift(6, 5);
    try {
      assert.equal((await returnPosSale(request)).status, "STOCK_REVIEW_REQUIRED");
      const untouched = await query(`SELECT status FROM bms_orders WHERE tenant_id=$1 AND id=$2`,
        [tenantId, sale.orderId]);
      assert.equal(untouched.rows[0].status, "COMPLETED");
      const evidence = await query(`SELECT 1 FROM bms_pos_returns WHERE tenant_id=$1 AND order_id=$2
        UNION ALL SELECT 1 FROM bms_pos_refund_allocations WHERE tenant_id=$1
        UNION ALL SELECT 1 FROM bms_stock_movements WHERE tenant_id=$1 AND ref_order_id=$2 AND type='RETURN'`,
      [tenantId, sale.orderId]);
      assert.equal(evidence.rowCount, 0);
      await reconcile(0);
    } finally {
      await drift(5, 6);
    }
    await stock(destination, 6);
    const returned = await returnPosSale(request);
    assert.equal(returned.status, "RETURNED", JSON.stringify(returned));
    assert.equal(returned.settlementStatus, "PENDING");
    assert.equal(returned.refundAmount, 214);
    const refund = returned.refunds.find(r => r.method === "CARD");
    assert.ok(refund && refund.status === "PENDING" && refund.amount === 114);
    const refunded = returned.refunds.find(r => r.method === "CASH");
    assert.ok(refunded && refunded.status === "COMPLETED" && refunded.amount === 100);
    const retry = await returnPosSale(request);
    assert.ok(retry.status === "RETURNED" && retry.replayed && retry.posReturnId === returned.posReturnId);
    await stock(destination, 8);
    await reconcile(100);
    const close = () => closePosShift({ tenantId, shiftId, closedBy: cashier, countedCash: 500 });
    assert.equal((await close()).status, "PENDING_REFUNDS");
    const payment = { tenantId, deviceId, locationId: destination, shiftId, allocationId: refund.id,
      actorUserId: approver, externalRef: "FAKE-REFUND" };
    assert.equal((await completePosRefundAllocation(payment)).status, "COMPLETED");
    assert.equal((await completePosRefundAllocation(payment)).status, "COMPLETED");
    const closed = await close();
    assert.equal(closed.status, "CLOSED");
    assert.equal(closed.shift.cashVariance, 0);
    await reconcile(214);
    await stock(source, 12);
    await stock(destination, 8);
    const report = await getPosShiftReport(tenantId, shiftId, deviceId);
    assert.ok(report && report.status === "CLOSED");
    assert.equal(report.billCount, 1);
    assert.equal(report.salesTotal, 214);
    assert.equal(report.returnTotal, 214);
    assert.equal(report.cashRefunds, 100);
    assert.equal(report.expectedCash, 500);
    const movements = await query(`SELECT type, qty, location_id, ref_order_id FROM bms_stock_movements
      WHERE tenant_id=$1 AND product_sku=$2 AND size=$3 ORDER BY created_at, id`, [tenantId, sku, size]);
    assert.deepEqual(movements.rows.map(row => [row.type, row.qty, row.location_id, row.ref_order_id]), [
      ["STOCK_IN", 20, source, null], ["TRANSFER_OUT", 8, source, null], ["TRANSFER_IN", 8, destination, null],
      ["RESERVE", 2, destination, sale.orderId], ["SHIP", 2, destination, sale.orderId],
      ["RETURN", 2, destination, sale.orderId],
    ]);
    const audit = await query(`SELECT action, actor FROM bms_audit_log
      WHERE tenant_id=$1 AND target=$2 AND action IN ('pos.sale','pos.return','pos.refund.complete')
      ORDER BY action`, [tenantId, sale.orderId]);
    assert.deepEqual(audit.rows.map(row => [row.action, row.actor]), [
      ["pos.refund.complete", approver], ["pos.return", cashier], ["pos.sale", cashier],
    ]);
    const history = await getLatestPosSale(tenantId, deviceId);
    assert.equal(history?.returnEvents.length, 1);
    assert.equal(history?.returnEvents[0].settlementStatus, "COMPLETED");
  });

  test("pre-10.157 sale remains readable after upgrade, but a legacy key cannot pay twice", {
    skip: !enabled || process.env.BMS_TRACE_RESTORED !== "1",
  }, async () => {
    await assertDisposable();
    const original = await query<{ id: string; tenant_id: string; pos_device_id: string;
      pos_shift_id: string; location_id: string; cashier_user_id: string; pos_sale_request_hash: string | null }>(
      `SELECT o.id,o.tenant_id,o.pos_device_id,o.pos_shift_id,o.location_id,o.cashier_user_id,o.pos_sale_request_hash
         FROM bms_orders o JOIN bms_tenants t ON t.id=o.tenant_id
        WHERE t.slug LIKE 'fake-trace-%' AND o.idempotency_key='FAKE-trace-legacy'`);
    assert.equal(original.rowCount, 1);
    const row = original.rows[0];
    assert.equal(row.pos_sale_request_hash, null);
    const idempotencyKey = "FAKE-trace-legacy";
    const sale = await recoverPosSaleByIdempotencyKey(row.tenant_id, row.pos_device_id, idempotencyKey);
    assert.ok(sale.status === "SOLD" && sale.orderId === row.id);
    const attempt = await recordPosSale({ tenantId: row.tenant_id, deviceId: row.pos_device_id,
      shiftId: row.pos_shift_id, cashierUserId: row.cashier_user_id, idempotencyKey,
      lines: [{ sku: "FAKE-TRACE", size: "BASE", packQty: 1 }], payments: [{ method: "CASH", amount: 107, cashTendered: 120 }] });
    assert.equal(attempt.status, "PAYMENT_FAILED");
    const receipt = await getLatestPosSale(row.tenant_id, row.pos_device_id);
    assert.ok(receipt && receipt.orderId === row.id && receipt.total === 107 && receipt.cashChange === 13);
    assert.equal(receipt.payments.length, 1);
    assert.equal((await getDashboard(row.tenant_id, [row.location_id])).revenueTotal, 107);
    const inventory = await query(`SELECT current_stock FROM bms_inventory
      WHERE tenant_id=$1 AND location_id=$2 AND product_sku='FAKE-TRACE' AND size='BASE'`,
      [row.tenant_id, row.location_id]);
    assert.equal(inventory.rows[0].current_stock, 19);
  });

  test("web chat confirmation binds CRM to one paid, shipped and reported online order", {
    skip: !enabled && "requires a marked, disposable retail trace database",
  }, async (t) => {
    await assertDisposable();
    // No model, remote carrier, object store or notification transport participates in this trace.
    const network = t.mock.method(globalThis, "fetch", async () => { throw new Error("Unexpected network call"); });
    const { resolveWebChatSession } = await import("../apps/web/lib/bms/webChatSession.ts");
    const { runPipeline } = await import("../apps/web/lib/bms/pipeline.ts");
    const { logConversation } = await import("../apps/web/lib/bms/inbox.ts");
    const { customerTools } = await import("../apps/web/lib/bms/tools/catalog.ts");
    const { runApprovedTool } = await import("../apps/web/lib/bms/tools/runtime.ts");
    const { createCheckoutUrl, getCheckoutByToken, submitCheckoutPaymentByToken } =
      await import("../apps/web/lib/bms/checkout.ts");
    const { confirmPayment } = await import("../apps/web/lib/bms/payments.ts");
    const { packOrder } = await import("../apps/web/lib/bms/orders.ts");
    const { createShipment, setShipmentStatus } = await import("../apps/web/lib/bms/shipping.ts");
    const { tenantId, source, destination, approver, sku, size } = await createShop(true);
    await query(`UPDATE bms_store_profile SET payment_accounts=$2::jsonb WHERE tenant_id=$1`,
      [tenantId, JSON.stringify([{ type: "BANK", accountNo: "FAKE", accountName: "FAKE test shop" }])]);
    await query(`INSERT INTO bms_inventory(tenant_id,location_id,product_sku,size,current_stock,reserved_stock)
      VALUES($1,$2,$3,$4,10,0)`, [tenantId, source, sku, size]);
    // The migration-only fixture intentionally has no official address import.
    await query(`INSERT INTO bms_master_th_provinces(code,name_th,name_en,source,source_version)
      VALUES ('QA-TRACE','ทดสอบจังหวัด','TraceProvince','fixture','1') ON CONFLICT (code) DO NOTHING`);
    await query(`INSERT INTO bms_master_th_districts(code,province_code,name_th,name_en,source,source_version)
      VALUES ('QA-TRACE-D','QA-TRACE','ทดสอบอำเภอ','TraceDistrict','fixture','1') ON CONFLICT (code) DO NOTHING`);
    await query(`INSERT INTO bms_master_th_subdistricts
      (code,province_code,district_code,name_th,name_en,postcode,source,source_version)
      VALUES ('QA-TRACE-S','QA-TRACE','QA-TRACE-D','ทดสอบตำบล','TraceSubdistrict','00000','fixture','1')
      ON CONFLICT (code) DO NOTHING`);
    const session = resolveWebChatSession(tenantId, null);
    const { customerRef } = resolveWebChatSession(tenantId, session.sessionId);
    assert.equal(customerRef, session.customerRef);
    assert.throws(() => resolveWebChatSession(randomUUID(), session.sessionId));
    const inventory = async (current: number, reserved: number) => {
      const result = await query(`SELECT current_stock,reserved_stock FROM bms_inventory
        WHERE tenant_id=$1 AND location_id=$2 AND product_sku=$3 AND size=$4`, [tenantId, source, sku, size]);
      assert.deepEqual(result.rows, [{ current_stock: current, reserved_stock: reserved }]);
    };
    const turn = async (message: string) => {
      const result = await runPipeline(message, "web", tenantId, customerRef);
      const logged = await logConversation(tenantId, "web", customerRef, message, result.reply, result.quality);
      assert.ok(logged);
      return { conversationId: logged.conversationId, tools: result.trace?.map(entry => entry.tool),
        tool: result.tool, reply: result.reply };
    };
    const quote = await turn(`สั่ง ${sku} ไซซ์ ${size} 2 ชิ้น`);
    assert.ok(quote.tools?.includes("create_order"), JSON.stringify({ tool: quote.tool, tools: quote.tools }));
    assert.match(quote.reply, /ยืนยัน/);
    const orders = async () => (await query<{ id: string; status: string; customer_id: string }>(
      `SELECT id,status,customer_id FROM bms_orders WHERE tenant_id=$1 AND channel='web' AND customer_ref=$2`,
      [tenantId, customerRef])).rows;
    assert.equal((await orders()).length, 0);
    await inventory(10, 0);
    const tools = customerTools(null);
    assert.ok(!tools.some(tool => tool.name === "confirm_payment"));
    const save = tools.find(tool => tool.name === "save_customer_checkout_details");
    assert.ok(save);
    const { result } = await runApprovedTool({ tool: save, input: {
      recipientName: "FAKE buyer", phone: "0000000000", shippingAddress: "FAKE delivery address 123 TraceSubdistrict",
      province: "TraceProvince", postcode: "00000",
    }, execCtx: { tenantId, actor: "ai:customer", channel: "web", customerRef,
      conversationId: quote.conversationId, surface: "customer" } });
    assert.equal(result.ok, true);
    assert.doesNotMatch(JSON.stringify(result), /FAKE buyer|0000000000|FAKE delivery/);
    const confirmed = await turn("ยืนยัน");
    assert.equal(confirmed.conversationId, quote.conversationId);
    const created = await orders();
    assert.equal(created.length, 1, JSON.stringify({ tool: confirmed.tool, tools: confirmed.tools }));
    const { id: orderId, customer_id: customerId } = created[0];
    assert.ok(customerId && created[0].status === "PENDING");
    const linked = await query(`SELECT customer_id FROM bms_customer_identities
      WHERE tenant_id=$1 AND channel='web' AND external_ref=$2`, [tenantId, customerRef]);
    assert.deepEqual(linked.rows, [{ customer_id: customerId }]);
    await inventory(10, 2);
    const token = new URL(createCheckoutUrl(tenantId, orderId)).searchParams.get("t");
    assert.ok(token);
    assert.equal((await getCheckoutByToken(token + "-invalid")).ok, false);
    const checkout = await getCheckoutByToken(token);
    assert.ok(checkout.ok && checkout.checkout.delivery.complete);
    const amount = checkout.checkout.order.total;
    assert.equal(amount, 214 + checkout.checkout.order.shippingFee);
    const submit = () => submitCheckoutPaymentByToken(token,
      { method: "BANK_TRANSFER", slipUrl: "https://example.invalid/FAKE-slip" });
    const submitted = await submit();
    assert.ok(submitted.ok && submitted.result.status === "SUBMITTED");
    const paymentId = submitted.result.paymentId;
    const again = await submit();
    assert.ok(again.ok && again.result.status === "ALREADY_SUBMITTED");
    assert.equal(again.result.paymentId, paymentId);
    assert.equal((await orders())[0].status, "PENDING");
    await inventory(10, 2);
    assert.equal((await getDashboard(tenantId, [source])).revenueTotal, 0);
    for (let attempt = 0; attempt < 2; attempt++) {
      const paid = await confirmPayment(tenantId, paymentId, approver);
      assert.ok(paid.status === "CONFIRMED" && paid.orderPaid);
    }
    assert.equal((await orders())[0].status, "PAID");
    assert.ok(await packOrder(tenantId, orderId, approver));
    const ship = () => createShipment({ tenantId, orderId, actor: approver, carrier: "OTHER", trackingNo: "FAKE-TRACE" });
    const shipped = await ship();
    assert.ok(shipped.status === "CREATED" && shipped.orderShipped, shipped.status);
    const replay = await ship();
    assert.ok(replay.status === "CREATED" && replay.shipmentId === shipped.shipmentId && replay.replayed);
    assert.equal((await orders())[0].status, "SHIPPED");
    await inventory(8, 0);
    assert.ok(await setShipmentStatus(tenantId, shipped.shipmentId, "DELIVERED"));
    const final = await orders();
    assert.equal(final.length, 1);
    assert.equal(final[0].status, "COMPLETED");
    await inventory(8, 0);
    assert.equal((await getDashboard(tenantId, [source])).revenueTotal, 214);
    assert.equal((await getDashboard(tenantId, [destination])).revenueTotal, 0);
    const conversation = await query(`SELECT id FROM bms_conversations
      WHERE tenant_id=$1 AND channel='web' AND customer_ref=$2 AND customer_id=$3`,
      [tenantId, customerRef, customerId]);
    assert.deepEqual(conversation.rows, [{ id: quote.conversationId }]);
    const moves = await query(`SELECT type,qty FROM bms_stock_movements
      WHERE tenant_id=$1 AND ref_order_id=$2 AND location_id=$3 AND product_sku=$4 ORDER BY type`,
      [tenantId, orderId, source, sku]);
    assert.deepEqual(moves.rows, [{ type: "RESERVE", qty: 2 }, { type: "SHIP", qty: 2 }]);
    const payments = await query(`SELECT id,status,amount FROM bms_payments WHERE tenant_id=$1 AND order_id=$2`,
      [tenantId, orderId]);
    assert.equal(payments.rowCount, 1);
    assert.equal(payments.rows[0].id, paymentId);
    assert.equal(payments.rows[0].status, "CONFIRMED");
    assert.equal(Number(payments.rows[0].amount), amount);
    const audit = await query(`SELECT action,target FROM bms_audit_log WHERE tenant_id=$1
      AND action IN ('order.create','payment.submit','payment.confirm','shipping.create') ORDER BY action`,
      [tenantId]);
    assert.deepEqual(audit.rows.map(row => [row.action, row.target]), [
      ["order.create", orderId], ["payment.confirm", paymentId], ["payment.submit", paymentId],
      ["shipping.create", shipped.shipmentId],
    ]);
    const attempts = await query(`SELECT target,meta FROM bms_audit_log
      WHERE tenant_id=$1 AND action='ai.tool_call' ORDER BY target`, [tenantId]);
    assert.deepEqual(attempts.rows.map(row => row.target), [
      "create_order", "create_order", "save_customer_checkout_details", "search_products", "search_products",
    ]);
    for (const attempt of attempts.rows) {
      assert.equal(attempt.meta.outcome, "ok");
      assert.doesNotMatch(JSON.stringify(attempt.meta), /FAKE buyer|0000000000|FAKE delivery|TraceProvince/);
      assert.ok(!JSON.stringify(attempt.meta).includes(customerRef));
    }
    assert.equal(network.mock.callCount(), 0);
  });
}
