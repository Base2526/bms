import assert from "node:assert/strict";
import test from "node:test";
import { getClient, query } from "../apps/web/lib/db.ts";
import { previewRetailCart, confirmRetailCart } from "../apps/web/lib/bms/retailCart.ts";
import { verifyCheckoutToken } from "../apps/web/lib/bms/checkoutToken.ts";
import { cancelOrder, handoverRetailPickup, markRetailPickupReady, packOrder, shipOrder } from "../apps/web/lib/bms/orders.ts";
import { getPublicProduct, getPublicShop, listPublicProducts } from "../apps/web/lib/bms/products.ts";
import { withCostingFixture } from "./testing/restaurantCostingFixture.mts";
import { beginTenantTx } from "../apps/web/lib/bms/tenant.ts";

test("pickup readiness waits for a concurrent stock loss and does not announce stale availability", async () =>
  withCostingFixture(async (f) => {
    const sku = "FAKE-PICKUP-RACE";
    await f.product(sku, 40, 107);
    await query(`INSERT INTO bms_product_sales_surfaces(tenant_id,product_sku,surface,enabled)
      VALUES ($1,$2,'PUBLIC_STOREFRONT',TRUE),($1,$2,'ONLINE_ORDER',TRUE)`, [f.tenant, sku]);
    const branch = f.locations[1];
    const preview = await previewRetailCart(`fake-costing-${f.tenant}`, [{ sku, size: "BASE", qty: 1 }], "PICKUP", branch);
    assert.equal(preview.status, "READY");
    if (preview.status !== "READY") return;
    const confirmed = await confirmRetailCart(preview.quoteToken);
    assert.equal(confirmed.status, "CREATED");
    if (confirmed.status !== "CREATED") return;
    const id = verifyCheckoutToken(new URL(confirmed.checkoutUrl).searchParams.get("t") || "")?.orderId;
    assert.ok(id);
    await query("UPDATE bms_orders SET status='PAID' WHERE tenant_id=$1 AND id=$2", [f.tenant, id]);
    assert.equal(await packOrder(f.tenant, id!, f.actor), true);

    const blocker = await getClient();
    let committed = false;
    let pending: Promise<boolean> | undefined;
    try {
      await beginTenantTx(blocker, f.tenant);
      // Fault injection: hold an uncommitted loss of this reservation while readiness starts.
      await blocker.query(`UPDATE bms_inventory SET reserved_stock=0
        WHERE tenant_id=$1 AND location_id=$2 AND product_sku=$3 AND size='BASE'`, [f.tenant, branch, sku]);
      let resolved = false;
      pending = markRetailPickupReady(f.tenant, id!, f.actor).then((result) => { resolved = true; return result; });
      await new Promise((resolve) => setTimeout(resolve, 750));
      assert.equal(resolved, false, "readiness must wait on the stock row lock");
      await blocker.query("COMMIT");
      committed = true;
      assert.equal(await pending, false, "committed stock loss denies readiness");
      const row = await query<{ retail_pickup_ready_at: Date | null }>(
        "SELECT retail_pickup_ready_at FROM bms_orders WHERE tenant_id=$1 AND id=$2", [f.tenant, id]);
      assert.equal(row.rows[0].retail_pickup_ready_at, null);
    } finally {
      if (!committed) await blocker.query("ROLLBACK");
      blocker.release();
      await pending?.catch(() => {});
    }
  }));

test("retail pickup requires ready and verified handover, consumes reserved stock once, and rolls back missing stock", async () =>
  withCostingFixture(async (f) => {
    await f.product("FAKE-PICKUP-LIFE", 40, 107);
    await query(`INSERT INTO bms_product_sales_surfaces(tenant_id,product_sku,surface,enabled)
      VALUES ($1,'FAKE-PICKUP-LIFE','PUBLIC_STOREFRONT',TRUE),($1,'FAKE-PICKUP-LIFE','ONLINE_ORDER',TRUE)`, [f.tenant]);
    const branch = f.locations[1];
    const slug = `fake-costing-${f.tenant}`;
    const make = async () => {
      const preview = await previewRetailCart(slug, [{ sku: "FAKE-PICKUP-LIFE", size: "BASE", qty: 1 }], "PICKUP", branch);
      assert.equal(preview.status, "READY", JSON.stringify(preview));
      if (preview.status !== "READY") throw new Error("pickup quote unavailable");
      const confirmed = await confirmRetailCart(preview.quoteToken);
      assert.equal(confirmed.status, "CREATED", JSON.stringify(confirmed));
      if (confirmed.status !== "CREATED") throw new Error("pickup order unavailable");
      const orderId = verifyCheckoutToken(new URL(confirmed.checkoutUrl).searchParams.get("t") || "")?.orderId;
      if (!orderId) throw new Error("signed pickup checkout unavailable");
      return orderId;
    };
    const id = await make();
    // A synthetic paid state isolates the pickup transition; payment confirmation has its own DB contract.
    await query("UPDATE bms_orders SET status='PAID' WHERE tenant_id=$1 AND id=$2", [f.tenant, id]);
    assert.equal(await packOrder(f.tenant, id, f.actor), true);
    assert.equal(await shipOrder(f.tenant, id, f.actor), false);
    assert.equal(await handoverRetailPickup(f.tenant, id, f.actor, "ORDER_CODE"), false);
    assert.equal(await markRetailPickupReady(f.tenant, id, f.actor), true);
    assert.equal(await markRetailPickupReady(f.tenant, id, f.actor), true);
    assert.equal(await handoverRetailPickup(f.tenant, id, f.actor, "ORDER_CODE"), true);
    assert.equal(await handoverRetailPickup(f.tenant, id, f.actor, "ORDER_CODE"), true);
    const evidence = await query<{ status: string; retail_pickup_ready_at: Date; retail_pickup_handover_at: Date; retail_pickup_handover_proof: string }>(
      `SELECT status,retail_pickup_ready_at,retail_pickup_handover_at,retail_pickup_handover_proof
         FROM bms_orders WHERE tenant_id=$1 AND id=$2`, [f.tenant, id]);
    assert.equal(evidence.rows[0].status, "SHIPPED");
    assert.ok(evidence.rows[0].retail_pickup_ready_at);
    assert.ok(evidence.rows[0].retail_pickup_handover_at);
    assert.equal(evidence.rows[0].retail_pickup_handover_proof, "ORDER_CODE");
    const stock = async () => (await query<{ current_stock: number; reserved_stock: number }>(
      `SELECT current_stock,reserved_stock FROM bms_inventory
        WHERE tenant_id=$1 AND location_id=$2 AND product_sku='FAKE-PICKUP-LIFE' AND size='BASE'`,
      [f.tenant, branch])).rows[0];
    assert.equal(Number((await stock()).reserved_stock), 0);
    assert.equal(Number((await stock()).current_stock), 999);
    const audits = await query<{ action: string; n: number }>(
      `SELECT action,count(*)::int AS n FROM bms_audit_log WHERE tenant_id=$1 AND target=$2
        AND action IN ('order.retail_pickup_ready','order.retail_pickup_handover') GROUP BY action`, [f.tenant, id]);
    assert.deepEqual(new Map(audits.rows.map((row) => [row.action, Number(row.n)])),
      new Map([["order.retail_pickup_ready", 1], ["order.retail_pickup_handover", 1]]));

    const lost = await make();
    await query("UPDATE bms_orders SET status='PAID' WHERE tenant_id=$1 AND id=$2", [f.tenant, lost]);
    assert.equal(await packOrder(f.tenant, lost, f.actor), true);
    assert.equal(await markRetailPickupReady(f.tenant, lost, f.actor), true);
    await query(`UPDATE bms_inventory SET reserved_stock=0 WHERE tenant_id=$1 AND location_id=$2
      AND product_sku='FAKE-PICKUP-LIFE'`, [f.tenant, branch]);
    await assert.rejects(handoverRetailPickup(f.tenant, lost, f.actor, "ORDER_CODE"), /STOCK_REVIEW_REQUIRED/);
    const rolled = await query<{ status: string; handover: Date | null }>(
      `SELECT status,retail_pickup_handover_at AS handover FROM bms_orders WHERE tenant_id=$1 AND id=$2`, [f.tenant, lost]);
    assert.equal(rolled.rows[0].status, "PACKING");
    assert.equal(rolled.rows[0].handover, null);
    // Repair the injected reservation corruption before testing ordinary cancellation.
    await query(`UPDATE bms_inventory SET reserved_stock=1 WHERE tenant_id=$1 AND location_id=$2
      AND product_sku='FAKE-PICKUP-LIFE'`, [f.tenant, branch]);
    assert.equal(await cancelOrder(f.tenant, lost, f.actor), true);
    assert.equal(Number((await stock()).reserved_stock), 0);
  }));

test("retail cart pickup reserves only the chosen branch and stays separate from restaurant fulfillment", async () =>
  withCostingFixture(async (f) => {
    await f.product("FAKE-CART-PICKUP", 40, 107);
    await query(`INSERT INTO bms_product_sales_surfaces(tenant_id,product_sku,surface,enabled)
      VALUES ($1,'FAKE-CART-PICKUP','PUBLIC_STOREFRONT',TRUE),($1,'FAKE-CART-PICKUP','ONLINE_ORDER',TRUE)`, [f.tenant]);
    const slug = `fake-costing-${f.tenant}`;
    const branch = f.locations[1];
    const lines = [{ sku: "FAKE-CART-PICKUP", size: "BASE", qty: 1 }];
    assert.equal((await previewRetailCart(slug, lines, "PICKUP", "bad-branch")).status, "INVALID");
    const reviewed = await previewRetailCart(slug, lines, "PICKUP", branch);
    assert.equal(reviewed.status, "READY", JSON.stringify(reviewed));
    if (reviewed.status !== "READY") return;
    assert.equal(reviewed.review.locationId, branch);
    assert.equal(reviewed.review.fulfillmentType, "PICKUP");
    assert.equal(reviewed.review.shippingFee, 0);
    const confirmed = await confirmRetailCart(reviewed.quoteToken);
    assert.equal(confirmed.status, "CREATED", JSON.stringify(confirmed));
    const rows = await query<{ location_id: string; retail_fulfillment_type: string; fulfillment_type: string | null }>(
      `SELECT location_id, retail_fulfillment_type, fulfillment_type FROM bms_orders
        WHERE tenant_id=$1 AND idempotency_key LIKE 'retail-cart:%'`, [f.tenant]
    );
    assert.deepEqual(rows.rows, [{ location_id: branch, retail_fulfillment_type: "PICKUP", fulfillment_type: null }]);
    const stock = await query<{ location_id: string; reserved_stock: string }>(
      `SELECT location_id, reserved_stock FROM bms_inventory
        WHERE tenant_id=$1 AND product_sku='FAKE-CART-PICKUP' ORDER BY location_id`, [f.tenant]
    );
    assert.equal(Number(stock.rows.find((row) => row.location_id === branch)?.reserved_stock), 1);
    assert.equal(Number(stock.rows.find((row) => row.location_id === f.location)?.reserved_stock), 0);
  }));

test("retail cart review rolls back, stale quotes fail, and repeated confirmation reuses one order", async () =>
  withCostingFixture(async (f) => {
    await f.product("FAKE-CART", 40, 107);
    await query(`INSERT INTO bms_product_sales_surfaces(tenant_id,product_sku,surface,enabled)
      VALUES ($1,'FAKE-CART','PUBLIC_STOREFRONT',TRUE),($1,'FAKE-CART','ONLINE_ORDER',TRUE)`, [f.tenant]);
    await query(`INSERT INTO bms_product_packs(tenant_id,product_sku,pack_code,unit_name,base_qty,price,active)
      VALUES($1,'FAKE-CART','BOX','box',2,190,TRUE)`, [f.tenant]);
    const slug = `fake-costing-${f.tenant}`;
    const lines = [{ sku: "FAKE-CART", size: "BASE", qty: 2 }];
    const first = await previewRetailCart(slug, lines);
    assert.equal(first.status, "READY", JSON.stringify(first));
    if (first.status !== "READY") return;
    assert.equal(first.review.lines[0].qty, 2);
    assert.equal((await query("SELECT count(*)::int AS n FROM bms_orders WHERE tenant_id=$1", [f.tenant])).rows[0].n, 0);
    assert.equal((await query("SELECT count(*)::int AS n FROM bms_customers WHERE tenant_id=$1", [f.tenant])).rows[0].n, 0);
    assert.equal(Number((await query("SELECT reserved_stock FROM bms_inventory WHERE tenant_id=$1 AND product_sku='FAKE-CART' AND location_id=$2", [f.tenant, f.location])).rows[0].reserved_stock), 0);

    await query("UPDATE bms_products SET price=150 WHERE tenant_id=$1 AND sku='FAKE-CART'", [f.tenant]);
    assert.equal((await confirmRetailCart(first.quoteToken)).status, "REVIEW_REQUIRED");
    assert.equal((await query("SELECT count(*)::int AS n FROM bms_orders WHERE tenant_id=$1", [f.tenant])).rows[0].n, 0);

    const fresh = await previewRetailCart(slug, lines);
    assert.equal(fresh.status, "READY", JSON.stringify(fresh));
    if (fresh.status !== "READY") return;
    const created = await confirmRetailCart(fresh.quoteToken);
    assert.equal(created.status, "CREATED", JSON.stringify(created));
    if (created.status !== "CREATED") return;
    assert.equal(created.replayed, false);
    const payload = verifyCheckoutToken(new URL(created.checkoutUrl).searchParams.get("t") || "");
    assert.equal(payload?.tenantId, f.tenant);
    const replay = await confirmRetailCart(fresh.quoteToken);
    assert.equal(replay.status, "CREATED");
    if (replay.status === "CREATED") {
      assert.equal(replay.replayed, true);
      assert.equal(verifyCheckoutToken(new URL(replay.checkoutUrl).searchParams.get("t") || "")?.orderId, payload?.orderId);
    }
    assert.equal((await query("SELECT count(*)::int AS n FROM bms_orders WHERE tenant_id=$1", [f.tenant])).rows[0].n, 1);
    assert.equal(Number((await query("SELECT reserved_stock FROM bms_inventory WHERE tenant_id=$1 AND product_sku='FAKE-CART' AND location_id=$2", [f.tenant, f.location])).rows[0].reserved_stock), 2);

    assert.equal((await previewRetailCart(slug, [{ ...lines[0], qty: 1, packCode: "FORGED" }])).status, "ORDER_REJECTED");
    const pack = await previewRetailCart(slug, [{ ...lines[0], qty: 1, packCode: "BOX" }]);
    assert.equal(pack.status, "READY", JSON.stringify(pack));
    if (pack.status === "READY") {
      assert.equal(pack.review.lines[0].packQty, 1);
      assert.equal(pack.review.lines[0].qty, 2);
      assert.equal(pack.review.lines[0].lineAmount, 190);
    }

    await query(`UPDATE bms_product_sales_surfaces SET enabled=FALSE
      WHERE tenant_id=$1 AND product_sku='FAKE-CART' AND surface='PUBLIC_STOREFRONT'`, [f.tenant]);
    assert.equal((await previewRetailCart(slug, lines)).status, "ORDER_REJECTED");
  }));

test("retail cart hides restaurant ordering and shows stock from the actual order branch", async () =>
  withCostingFixture(async (f) => {
    await query(`INSERT INTO bms_products(tenant_id,sku,name,price,cost_price,active,vat_category)
      VALUES ($1,'FAKE-VIEW','FAKE View',107,40,TRUE,'V')`, [f.tenant]);
    for (const [index, location] of f.locations.entries()) await query(`INSERT INTO bms_inventory
      (tenant_id,location_id,product_sku,size,current_stock,reserved_stock)
      VALUES ($1,$2,'FAKE-VIEW','BASE',$3,0)`, [f.tenant, location, index === 0 ? 0 : 10]);
    await query(`INSERT INTO bms_product_sales_surfaces(tenant_id,product_sku,surface,enabled)
      VALUES ($1,'FAKE-VIEW','PUBLIC_STOREFRONT',TRUE),($1,'FAKE-VIEW','ONLINE_ORDER',TRUE)`, [f.tenant]);
    const slug = `fake-costing-${f.tenant}`;
    const product = await getPublicProduct(slug, "FAKE-VIEW");
    assert.equal(product?.product.orderable, true);
    assert.deepEqual(product?.product.variants.map((variant) => variant.available), [0]);
    assert.equal((await listPublicProducts(slug)).find((card) => card.sku === "FAKE-VIEW")?.available, 0);
    assert.equal((await previewRetailCart(slug, [{ sku: "FAKE-VIEW", size: "BASE", qty: 1 }])).status, "ORDER_REJECTED");

    await query(`UPDATE bms_store_profile SET business_archetype='restaurant' WHERE tenant_id=$1`, [f.tenant]);
    assert.equal((await getPublicShop(slug))?.retailCartEnabled, false);
    assert.equal((await getPublicProduct(slug, "FAKE-VIEW"))?.product.orderable, false);
    assert.equal((await previewRetailCart(slug, [{ sku: "FAKE-VIEW", size: "BASE", qty: 1 }])).status, "SHOP_UNAVAILABLE");

    await query(`UPDATE bms_store_profile SET business_archetype=NULL WHERE tenant_id=$1`, [f.tenant]);
    await query(`UPDATE bms_locations SET active=FALSE WHERE tenant_id=$1`, [f.tenant]);
    assert.equal((await getPublicShop(slug))?.retailCartEnabled, false);
    assert.equal((await getPublicProduct(slug, "FAKE-VIEW"))?.product.orderable, false);
  }));
