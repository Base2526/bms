// The shop's storefront colour from the settings service to the public shop page, on a real schema.
// Run: cd apps/web && npm run test:db:suite -- storefront-theme
import assert from "node:assert/strict";
import test, { before } from "node:test";

import { getClient, query } from "../apps/web/lib/db.ts";
import { getPublicShop, listPublicShops } from "../apps/web/lib/bms/products.ts";
import { upsertStoreProfile } from "../apps/web/lib/bms/storeProfile.ts";
import { beginTenantTx } from "../apps/web/lib/bms/tenant.ts";

const STAMP = `${Date.now()}-${process.pid}`;
type Shop = { id: string; slug: string };
let shop: Shop;
let other: Shop;

async function createShop(label: string): Promise<Shop> {
  const slug = `fake-theme-${label}-${STAMP}`;
  const id = (await query<{ id: string }>(
    `INSERT INTO bms_tenants (name, slug, plan) VALUES ($1, $2, 'business') RETURNING id`, [`FAKE theme ${label}`, slug])).rows[0].id;
  // The public pages list a shop only once it publishes a product.
  await query(`INSERT INTO bms_products (tenant_id, sku, name, price, active) VALUES ($1, 'THEME-1', 'FAKE theme item', 10, TRUE)`, [id]);
  await query(`INSERT INTO bms_product_sales_surfaces (tenant_id, product_sku, surface, enabled)
               VALUES ($1, 'THEME-1', 'PUBLIC_STOREFRONT', TRUE)
               ON CONFLICT (tenant_id, product_sku, surface) DO UPDATE SET enabled = TRUE`, [id]);
  return { id, slug };
}
const colour = async (item: Shop) => (await getPublicShop(item.slug))?.storefrontThemeColor;

before(async () => { shop = await createShop("a"); other = await createShop("b"); });

test("a saved colour reaches the public shop page and list of that shop only", async () => {
  assert.equal(await colour(shop), null, "no colour until the shop picks one");
  assert.equal((await upsertStoreProfile(shop.id, { storefrontThemeColor: " #1a2B3c " })).storefrontThemeColor, "#1a2B3c");
  assert.equal(await colour(shop), "#1a2B3c");
  assert.equal((await listPublicShops(60)).find((item) => item.slug === shop.slug)?.storefrontThemeColor, "#1a2B3c");
  assert.equal(await colour(other), null);
});

test("anything that is not #RRGGBB is refused by the service and by the table", async () => {
  await upsertStoreProfile(shop.id, { storefrontThemeColor: "#112233" });
  for (const value of ["red", "#fff", "#1122334", "#11223g", "#112233;background:url(x)"]) {
    await assert.rejects(upsertStoreProfile(shop.id, { storefrontThemeColor: value }), /#RRGGBB/, value);
  }
  const client = await getClient();
  try {
    await beginTenantTx(client, shop.id);
    await assert.rejects(client.query(`UPDATE bms_store_profile SET storefront_theme_color = 'red' WHERE tenant_id = $1`, [shop.id]),
      (error: any) => error.code === "23514");
  } finally {
    await client.query("ROLLBACK").catch(() => {});
    client.release();
  }
  assert.equal(await colour(shop), "#112233", "a refused value changes nothing");
});

test("other settings keep the colour, and an empty value clears it", async () => {
  await upsertStoreProfile(shop.id, { storefrontThemeColor: "#445566" });
  await upsertStoreProfile(shop.id, { emailThemeColor: "#010203" });
  assert.equal(await colour(shop), "#445566");
  await upsertStoreProfile(shop.id, { storefrontThemeColor: "" });
  assert.equal(await colour(shop), null);
});
