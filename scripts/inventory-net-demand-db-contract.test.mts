import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { query } from "../apps/web/lib/db.ts";
import { evaluateDueInventoryForecasts, getInventoryIntelligence, recordInventoryForecastSnapshot }
  from "../apps/web/lib/bms/inventoryIntelligence.ts";
import { makeBoardGameShop, removeBoardGameShop, type BoardGameShop } from "./testing/boardGameShop.mts";

/** Demand is what customers kept, and goods on their way to a branch are not ordered again. Synthetic shop. */
let shop: BoardGameShop;
let other = "";
const SKU = "FAKE-DEMAND-ITEM", SET = "FAKE-DEMAND-SET";
before(async () => {
  shop = await makeBoardGameShop("net-demand", 1);
  other = (await query<{ id: string }>(`INSERT INTO bms_locations (tenant_id, code, name, branch_code)
    VALUES ($1,'SECOND','FAKE second branch','00001') RETURNING id`, [shop.tenantId])).rows[0].id;
  await query(`INSERT INTO bms_products (tenant_id, sku, name, price, is_bundle) VALUES
    ($1,$2,'FAKE item',10,FALSE),($1,$3,'FAKE set',50,TRUE)`, [shop.tenantId, SKU, SET]);
  await query(`INSERT INTO bms_product_bundle_items (tenant_id, bundle_sku, component_sku, component_size, qty)
    VALUES ($1,$2,$3,'M',3)`, [shop.tenantId, SET, SKU]);
  for (const location of [shop.locationId, other])
    await query(`INSERT INTO bms_inventory (tenant_id, location_id, product_sku, size, current_stock, reserved_stock)
      VALUES ($1,$2,$3,'M',0,0),($1,$2,$4,'M',0,0)`, [shop.tenantId, location, SKU, SET]);
});
after(async () => {
  if (!shop) return;
  for (const table of ["bms_inventory_forecast_items", "bms_inventory_forecast_runs", "bms_stock_transfer_items",
    "bms_stock_transfers", "bms_pos_return_items", "bms_pos_returns", "bms_order_items", "bms_orders",
    "bms_product_bundle_items", "bms_inventory", "bms_products"])
    await query(`DELETE FROM ${table} WHERE tenant_id=$1`, [shop.tenantId]);
  await removeBoardGameShop(shop.tenantId);
});

async function sell(location: string, sku: string, qty: number, daysAgo: number, returned = 0, packQty = qty, note = "[CUSTOMER_CHANGE] FAKE", status = "COMPLETED") {
  const order = (await query<{ id: string }>(`INSERT INTO bms_orders (tenant_id, location_id, channel, status, total_amount, paid_at, created_at)
    VALUES ($1,$2,'pos',$4,0,now()-make_interval(days=>$3),now()-make_interval(days=>$3)) RETURNING id`,
  [shop.tenantId, location, daysAgo, status])).rows[0].id;
  const item = (await query<{ id: string }>(`INSERT INTO bms_order_items (tenant_id, order_id, location_id, product_sku, size, qty, pack_qty, unit_price, receipt_unit_price, line_amount)
    VALUES ($1,$2,$3,$4,'M',$5,$6,10,10,10) RETURNING id`, [shop.tenantId, order, location, sku, qty, packQty])).rows[0].id;
  if (!returned) return;
  const posReturn = (await query<{ id: string }>(`INSERT INTO bms_pos_returns (tenant_id, order_id, pos_device_id, returned_by, note)
    VALUES ($1,$2,$3,$4,$5) RETURNING id`, [shop.tenantId, order, shop.deviceId, shop.staffId, note])).rows[0].id;
  await query(`INSERT INTO bms_pos_return_items (tenant_id, pos_return_id, order_item_id, qty) VALUES ($1,$2,$3,$4)`,
    [shop.tenantId, posReturn, item, returned]);
}
const branch = async (location: string) => (await getInventoryIntelligence({ tenantId: shop.tenantId, locationId: location, sku: SKU })).items[0];

test("returned singles, packs and sets leave the demand they were counted in", async () => {
  await sell(shop.locationId, SKU, 10, 1, 9);
  await sell(shop.locationId, SKU, 12, 2, 6, 2); // two packs of six, one back
  await sell(shop.locationId, SET, 3, 3, 1);     // three sets of three pieces, one set back
  for (let day = 4; day <= 8; day += 1) await sell(shop.locationId, SKU, 1, day);
  await sell(shop.locationId, SKU, 8, 40, 2);
  const item = await branch(shop.locationId);
  assert.equal(item.soldInWindow, 1 + 6 + 6 + 5);
  assert.equal(item.soldPreviousWindow, 6);
});

test("goods that came back damaged were still wanted", async () => {
  const before = (await branch(shop.locationId)).soldInWindow;
  await sell(shop.locationId, SKU, 5, 1, 2, 5, "[DAMAGED] FAKE broken");
  assert.equal((await branch(shop.locationId)).soldInWindow, before + 5, "part of a bill");
  await sell(shop.locationId, SKU, 4, 1, 4, 4, "[DAMAGED] FAKE broken", "RETURNED");
  assert.equal((await branch(shop.locationId)).soldInWindow, before + 9, "a whole bill");
  await sell(shop.locationId, SKU, 6, 1, 6, 6, "[WRONG_ITEM] FAKE", "RETURNED");
  await sell(shop.locationId, SKU, 6, 1, 0, 6, "", "RETURNED");
  assert.equal((await branch(shop.locationId)).soldInWindow, before + 9, "any other full return is no demand");
});

test("goods in transit count once: on the way, then on the shelf", async () => {
  for (let day = 1; day <= 8; day += 1) await sell(other, SKU, 5, day);
  const needed = (await branch(other)).suggestedQty;
  assert.ok(needed > 0);
  const transfer = (await query<{ id: string }>(`INSERT INTO bms_stock_transfers (tenant_id, transfer_no, from_location, to_location, status, created_by, sent_at)
    VALUES ($1,'FAKE-TR-1',$2,$3,'DRAFT',$4,now()) RETURNING id`, [shop.tenantId, shop.locationId, other, shop.staffId])).rows[0].id;
  await query(`INSERT INTO bms_stock_transfer_items (tenant_id, transfer_id, product_sku, size, qty) VALUES ($1,$2,$3,'M',$4)`,
    [shop.tenantId, transfer, SKU, needed]);
  assert.equal((await branch(other)).suggestedQty, needed, "a draft has not left the other branch");
  await query("UPDATE bms_stock_transfers SET status='IN_TRANSIT' WHERE id=$1", [transfer]);
  const sent = await branch(other);
  assert.equal(sent.allocatedIncoming, needed);
  assert.equal(sent.suggestedQty, 0);
  assert.equal((await branch(shop.locationId)).allocatedIncoming, 0, "the sender is not expecting anything");
  await query("UPDATE bms_stock_transfers SET status='RECEIVED', received_at=now() WHERE id=$1", [transfer]);
  await query("UPDATE bms_inventory SET current_stock=$3 WHERE tenant_id=$1 AND location_id=$2 AND product_sku=$4", [shop.tenantId, other, needed, SKU]);
  const received = await branch(other);
  assert.equal(received.allocatedIncoming, 0);
  assert.equal(received.suggestedQty, 0);
});

test("forecast accuracy compares with what customers kept", async () => {
  const snapshot = await recordInventoryForecastSnapshot({ tenantId: shop.tenantId, windowDays: 30, coverageDays: 30, horizonDays: 7 });
  await query("UPDATE bms_inventory_forecast_runs SET generated_at=now()-interval '20 days' WHERE id=$1", [snapshot.runId]);
  await sell(shop.locationId, SKU, 10, 15, 9);
  await sell(shop.locationId, SKU, 3, 15, 3, 3, "[DAMAGED] FAKE broken", "RETURNED");
  await evaluateDueInventoryForecasts(shop.tenantId);
  const actual = (await query<{ actual_qty: string }>(`SELECT actual_qty FROM bms_inventory_forecast_items
    WHERE run_id=$1 AND location_id=$2 AND product_sku=$3`, [snapshot.runId, shop.locationId, SKU])).rows[0];
  assert.equal(Number(actual.actual_qty), 1 + 3);
});
