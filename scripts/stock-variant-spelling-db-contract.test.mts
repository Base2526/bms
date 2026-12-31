// Stock work must land on the catalog's own spelling of a variant ("60 ml"), never on an upper-cased twin.
// Run: cd apps/web && npm run test:db:suite -- stock-variant-spelling
import assert from "node:assert/strict";
import test, { after, before } from "node:test";

import { query } from "../apps/web/lib/db.ts";
import { recordDemandEvent, upsertInventoryPolicy } from "../apps/web/lib/bms/actionCenter.ts";
import { getInventoryIntelligence } from "../apps/web/lib/bms/inventoryIntelligence.ts";
import { createPurchaseOrder, receivePurchaseOrder } from "../apps/web/lib/bms/purchase.ts";
import { adjustStock, setReorderPoint, upsertProduct } from "../apps/web/lib/bms/products.ts";
import { applyStockCount, createStockCount, recordCountItem } from "../apps/web/lib/bms/stockCounts.ts";
import { createStockTransfer, receiveStockTransfer, sendStockTransfer } from "../apps/web/lib/bms/stockTransfers.ts";

const STAMP = `${Date.now()}-${process.pid}`;
let tenantId = "";
let actor = "";
let from = "";
let to = "";
let keyNo = 0;
const key = () => `FAKE-spelling-${++keyNo}`;

const balances = async (sku: string, branch = from) => Object.fromEntries((await query<{ size: string; qty: number }>(
  `SELECT size, current_stock AS qty FROM bms_inventory WHERE tenant_id = $1 AND location_id = $2 AND product_sku = $3`,
  [tenantId, branch, sku])).rows.map((row) => [row.size, Number(row.qty)]));
const sizesIn = async (table: string, column: string, sku: string) => (await query<{ size: string }>(
  `SELECT DISTINCT ${column} AS size FROM ${table} WHERE tenant_id = $1 AND product_sku = $2 ORDER BY 1`,
  [tenantId, sku])).rows.map((row) => row.size);
const adjust = (sku: string, size: string, delta: number, idempotencyKey = key()) =>
  adjustStock(tenantId, sku, size, delta, null, actor, actor, from, idempotencyKey);
const product = (sku: string, variant_codes: string[]) =>
  upsertProduct(tenantId, { sku, name: `FAKE ${sku}`, price: 10, variant_codes } as any, actor);

before(async () => {
  tenantId = (await query<{ id: string }>(
    `INSERT INTO bms_tenants (name, slug, plan) VALUES ('FAKE variant spelling', $1, 'business') RETURNING id`,
    [`fake-variant-spelling-${STAMP}`])).rows[0].id;
  [from, to] = (await query<{ id: string }>(
    `INSERT INTO bms_locations (tenant_id, code, name, branch_code)
     VALUES ($1, 'MAIN', 'FAKE main', '00000'), ($1, 'B1', 'FAKE branch', '00001') RETURNING id`, [tenantId])).rows.map((row) => row.id);
  actor = (await query<{ id: string }>(
    `INSERT INTO users (name, username, email, role, role_id, tenant_id, password_hash, fake_test)
     SELECT 'FAKE spelling', $2, $2, 'Administrator', r.id, $1, 'x', TRUE FROM roles r WHERE r.name = 'Administrator' LIMIT 1
     RETURNING id`, [tenantId, `fake-variant-spelling-${STAMP}@example.invalid`])).rows[0].id;
});
after(() => query(`DELETE FROM users WHERE id = $1`, [actor]).catch(() => {}));

test("adjust, reorder point, count and transfer all keep one balance for one variant", async () => {
  const sku = "FAKE-SYRUP";
  await product(sku, ["60 ml"]);
  await adjust(sku, "60 ml", 10);
  await adjust(sku, "60 ML", -2);
  assert.deepEqual(await balances(sku), { "60 ml": 8 });
  assert.equal((await setReorderPoint(tenantId, sku, "60 ML", 3, actor, from)).size, "60 ml");

  const count = await createStockCount({ tenantId, locationId: from, createdBy: actor, idempotencyKey: key() });
  assert.equal(count.status, "CREATED");
  const countId = (count as any).countId;
  assert.deepEqual(await recordCountItem({ tenantId, countId, sku, size: "60 ML", countedQty: 9, actorUserId: actor }),
    { status: "OK", snapshotQty: 8, variance: 1, openTableQty: 0, restartedAfterCount: null });
  assert.equal((await applyStockCount({ tenantId, countId, actorUserId: actor, idempotencyKey: key() })).status, "APPLIED");
  assert.deepEqual(await balances(sku), { "60 ml": 9 });

  // Two spellings of one variant in one document are one line.
  const transfer = await createStockTransfer({ tenantId, fromLocationId: from, toLocationId: to, createdBy: actor,
    items: [{ sku, size: "60 ML", qty: 1 }, { sku, size: "60 ml", qty: 3 }], idempotencyKey: key() });
  assert.equal(transfer.status, "CREATED");
  const transferId = (transfer as any).transferId;
  assert.equal((await sendStockTransfer({ tenantId, transferId, actorUserId: actor })).status, "OK");
  assert.equal((await receiveStockTransfer({ tenantId, transferId, actorUserId: actor })).status, "OK");
  assert.deepEqual(await balances(sku), { "60 ml": 5 });
  assert.deepEqual(await balances(sku, to), { "60 ml": 4 });

  assert.deepEqual(await sizesIn("bms_product_variants", "code", sku), ["60 ml"], "no twin variant in the catalog");
  assert.deepEqual(await sizesIn("bms_stock_movements", "size", sku), ["60 ml"]);
});

test("planning settings and demand reach the same variant", async () => {
  const sku = "FAKE-PLAN";
  await product(sku, ["60 ml"]);
  await adjust(sku, "60 ml", 4);
  await upsertInventoryPolicy(tenantId, actor, { sku, size: "60 ML", safetyStockDays: 5, leadTimeDays: 6 });
  await upsertInventoryPolicy(tenantId, actor, { locationId: from, sku, size: "60 ML", safetyStockDays: 7, leadTimeDays: 8 });
  await recordDemandEvent(tenantId, actor, { locationId: from, sku, size: "60 ML", kind: "LOST_SALE", qty: 2 });
  for (const table of ["bms_inventory_policies", "bms_inventory_location_policies", "bms_inventory_demand_events"]) {
    assert.deepEqual(await sizesIn(table, "size", sku), ["60 ml"], table);
  }
  await query(`UPDATE bms_products SET active = TRUE WHERE tenant_id = $1 AND sku = $2`, [tenantId, sku]);
  const seen = async (size: string) => JSON.stringify(await getInventoryIntelligence({ tenantId, locationId: from, sku, size }));
  for (const size of ["60 ml", "60 ML"]) assert.match(await seen(size), /"size":"60 ml"/, `filter ${size}`);
  assert.doesNotMatch(await seen("90 ml"), /"size":"60 ml"/);
});

test("a purchase order receives into the catalog's own variant", async () => {
  const sku = "FAKE-PO";
  await product(sku, ["60 ml"]);
  const order = (size: string, extra: Record<string, unknown> = {}, requestId = key()) => createPurchaseOrder({ tenantId, supplierName: "FAKE supplier",
    items: [{ sku, size, qty: 4, unitCost: 2, ...extra }], requestId, actor } as any) as Promise<any>;

  const retry = key();
  const created = await order("60 ML", {}, retry);
  assert.equal(created.status, "CREATED");
  assert.equal(created.items[0].size, "60 ml");
  assert.equal((await order("60 ML", {}, retry)).poId, created.poId, "a retry with the typed spelling is the same order");
  assert.equal((await receivePurchaseOrder(tenantId, created.poId, [{ sku, size: "60 ml", qty: 4, lotNo: "L1",
    expiryDate: (await query<{ day: string }>(`SELECT (now()::date + 30)::text AS day`)).rows[0].day } as any], actor, actor)).status, "RECEIVED");
  assert.deepEqual(await balances(sku), { "60 ml": 4 });
  assert.deepEqual(await sizesIn("bms_product_variants", "code", sku), ["60 ml"]);

  // The supplier's own code was saved under the old spelling by an order made before the fix.
  await query(`INSERT INTO bms_supplier_products (tenant_id, supplier_id, product_sku, size, supplier_sku, last_unit_cost)
               VALUES ($1, $2, $3, '60 ML', 'FAKE-SUP-1', 2)`, [tenantId, created.supplierId, sku]);
  const mapped = await order("60 ML", { supplierSku: "FAKE-SUP-1" });
  assert.equal(mapped.status, "CREATED");
  assert.deepEqual(await sizesIn("bms_supplier_products", "size", sku), ["60 ml"]);

  const twice = await createPurchaseOrder({ tenantId, supplierName: "FAKE supplier", actor, requestId: key(),
    items: [{ sku, size: "60 ml", qty: 1, unitCost: 2 }, { sku, size: "60 ML", qty: 1, unitCost: 2 }] } as any);
  assert.equal(twice.status, "INVALID_INPUT");

  // Filtering advice by either spelling finds the lot, what is on order and what customers asked for.
  await query(`UPDATE bms_products SET active = TRUE WHERE tenant_id = $1 AND sku = $2`, [tenantId, sku]);
  await recordDemandEvent(tenantId, actor, { sku, size: "60 ml", kind: "LOST_SALE", qty: 2 });
  await query(`INSERT INTO bms_inventory_demand_events (tenant_id, product_sku, size, kind, qty) VALUES ($1, $2, '60 ML', 'LOST_SALE', 3)`, [tenantId, sku]);
  for (const size of ["60 ml", "60 ML"]) {
    const seen = await getInventoryIntelligence({ tenantId, sku, size });
    assert.deepEqual([seen.expiringLots.map((lot) => lot.lotNo), seen.unallocatedIncoming, seen.unallocatedDemand],
      [["L1"], [{ sku, size: "60 ml", qty: 4 }], [{ sku, size: "60 ml", qty: 5 }]], size);
  }
});

test("a shop that already has both rows can still reach each one", async () => {
  const sku = "FAKE-SPLIT";
  await product(sku, ["60 ml"]);
  await adjust(sku, "60 ml", 5);
  await query(`INSERT INTO bms_inventory (tenant_id, location_id, product_sku, size, current_stock, reserved_stock)
               VALUES ($1, $2, $3, '60 ML', 7, 0)`, [tenantId, from, sku]);
  await adjust(sku, "60 ML", -7);
  await adjust(sku, "60 ml", 7);
  assert.deepEqual(await balances(sku), { "60 ml": 12, "60 ML": 0 });
});

test("upper-case variants and brand-new codes behave as before, and a retry never moves stock twice", async () => {
  const sku = "FAKE-SHIRT";
  await product(sku, ["M"]);
  const retry = key();
  await adjust(sku, "m", 3, retry);
  await adjust(sku, "M", 3, retry);
  assert.deepEqual(await balances(sku), { M: 3 });
  await adjust(sku, "xl", 1);
  assert.deepEqual(await balances(sku), { M: 3, XL: 1 });
});
