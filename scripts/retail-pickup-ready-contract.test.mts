import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const orders = read("apps/web/lib/bms/orders.ts");
const resolvers = read("apps/web/graphql/bmsOrders.ts");
const route = read("apps/web/app/api/bms/order/[id]/retail-pickup-handover/route.ts");
const page = read("apps/web/app/(admin)/admin/orders/page.tsx");

test("retail pickup ready and handover are separate attributed transitions", () => {
  const migration = read("db/migrations/10.160__bms_retail_pickup_ready_handover.sql");
  assert.match(migration, /retail_pickup_ready_at/);
  assert.match(migration, /retail_pickup_handover_proof/);
  assert.match(orders, /export async function markRetailPickupReady/);
  assert.match(orders, /order\.retail_pickup_ready/);
  assert.match(orders, /if \(retailPickupHandover && !info\.rows\[0\]\.retail_pickup_ready_at\) return false/);
  assert.match(orders, /retail_pickup_handover_proof = \$3/);
  assert.match(orders, /proofMethod !== "ORDER_CODE"/);
  assert.match(resolvers, /async bmsMarkRetailPickupReady/);
  assert.match(resolvers, /requirePermission\(ctx, "order\.ship"\)/);
  assert.match(resolvers, /assertOrderBranchAccess/);
  assert.match(route, /proofMethod/);
  assert.match(page, /retailPickupReadyAt/);
});

test("ready locks each reserved stock row before claiming goods are available", () => {
  const ready = orders.split("export async function markRetailPickupReady(")[1]?.split("export async function handoverRetailPickup(", 1)[0] ?? "";
  assert.match(ready, /FROM \$\{LIVE_ORDER_STOCK\} live WHERE tenant_id=\$1 AND order_id=\$2[\s\S]*?ORDER BY location_id,product_sku,size/);
  assert.match(ready, /FROM bms_inventory[\s\S]*?FOR UPDATE/);
  assert.ok(ready.indexOf("FOR UPDATE") < ready.indexOf("retail_pickup_ready_at=now()"));
});
