// Stock-first onboarding on a real schema (10.177).
// Run: cd apps/web && npm run test:db:suite -- stock-first
import assert from "node:assert/strict";
import test, { after, before } from "node:test";

import { getClient, query } from "../apps/web/lib/db.ts";
import { reviewSynonymCandidate } from "../apps/web/lib/bms/aiSynonyms.ts";
import {
  BusinessModuleAccessError, getBusinessModules, isBusinessModuleAccessAllowed,
  setBusinessModuleAccess, setBusinessModules,
} from "../apps/web/lib/bms/businessModules.ts";
import { upsertCustomer } from "../apps/web/lib/bms/customers.ts";
import {
  getOpeningDocumentLines, listOpeningCandidates, listOpeningDocuments, postOpeningStock, previewOpeningStock,
  type OpeningPostResult,
} from "../apps/web/lib/bms/openingStock.ts";
import { resolvePosScan } from "../apps/web/lib/bms/pos.ts";
import { createOrder } from "../apps/web/lib/bms/orders.ts";
import { deleteProductPack, listProductPacks, upsertProductPack } from "../apps/web/lib/bms/productPacks.ts";
import { checkStock } from "../apps/web/lib/bms/stock.ts";
import { getGoLiveReadiness } from "../apps/web/lib/bms/goLiveReadiness.ts";
import { publishProduct } from "../apps/web/lib/bms/productConfiguration.ts";
import { adjustStock, getProductBySku, listLowStock, listProducts, listSellableProducts, resolveSellableProduct, setReorderPoint, upsertProduct } from "../apps/web/lib/bms/products.ts";
import { beginTenantTx } from "../apps/web/lib/bms/tenant.ts";
import { createOrder } from "../apps/web/lib/bms/orders.ts";
import { upsertLocation } from "../apps/web/lib/bms/locations.ts";
import { ALL_TOOLS } from "../apps/web/lib/bms/tools/catalog.ts";

const STAMP = `${Date.now()}-${process.pid}`;
const CUTOFF = "2026-01-31";
const shops: { id: string; branches: string[]; actor: string }[] = [];

async function createShop(label: string, branches: number) {
  const id = (await query<{ id: string }>(
    `INSERT INTO bms_tenants (name, slug, plan) VALUES ($1, $2, 'business') RETURNING id`,
    [`FAKE stock first ${label}`, `fake-stock-first-${label}-${STAMP}`])).rows[0].id;
  await query(`INSERT INTO bms_store_profile (tenant_id, business_archetype) VALUES ($1, 'mini_mart')`, [id]);
  const ids: string[] = [];
  for (let n = 0; n < branches; n++) {
    ids.push((await query<{ id: string }>(
      `INSERT INTO bms_locations (tenant_id, code, name, branch_code) VALUES ($1, $2, $3, $4) RETURNING id`,
      [id, n ? `B${n}` : "MAIN", `FAKE branch ${n}`, String(n).padStart(5, "0")])).rows[0].id);
  }
  const actor = (await query<{ id: string }>(
    `INSERT INTO users (name, username, email, role, role_id, tenant_id, password_hash, fake_test)
     SELECT 'FAKE stock first', $2, $2, 'Administrator', r.id, $1, 'x', TRUE FROM roles r WHERE r.name = 'Administrator' LIMIT 1
     RETURNING id`, [id, `fake-stock-first-${label}-${STAMP}@example.invalid`])).rows[0].id;
  const shop = { id, branches: ids, actor };
  shops.push(shop);
  return shop;
}

let shop: (typeof shops)[number];
let other: (typeof shops)[number];
let keyNo = 0;

const product = (tenant: (typeof shops)[number], sku: string, extra: Record<string, unknown> = {}) =>
  upsertProduct(tenant.id, { sku, name: `FAKE ${sku}`, price: 0, selling_price_unset: true, variant_codes: ["STD"], ...extra } as any, tenant.actor);
const request = (lines: unknown[], extra: Record<string, unknown> = {}) => ({
  tenantId: shop.id, locationId: shop.branches[0], cutoffDate: CUTOFF, evidence: "FAKE count sheet 1", lines,
  actorUserId: shop.actor, actor: shop.actor, allowedLocationIds: null, idempotencyKey: `FAKE-key-${++keyNo}`, ...extra,
}) as any;
const rejected = (result: OpeningPostResult) => {
  assert.equal(result.status, "LINES_REJECTED");
  return (result as any).lines.map((line: any) => line.issue);
};
const stock = async (sku: string, branch = shop.branches[0]) => Number((await query<{ qty: string }>(
  `SELECT COALESCE(SUM(current_stock), 0)::text AS qty FROM bms_inventory WHERE tenant_id = $1 AND location_id = $2 AND product_sku = $3`,
  [shop.id, branch, sku])).rows[0].qty);
const count = async (sql: string, params: unknown[] = [shop.id]) => Number((await query<{ n: string }>(sql, params)).rows[0].n);
const policy = (sku: string, columns: string) =>
  query(`UPDATE bms_product_stock_policies SET ${columns} WHERE tenant_id = $1 AND product_sku = $2`, [shop.id, sku]);

before(async () => {
  shop = await createShop("a", 2);
  other = await createShop("b", 1);
});
after(async () => {
  for (const item of shops) await query(`DELETE FROM users WHERE id = $1`, [item.actor]).catch(() => {});
});

test("a product can exist for stock work without a selling price, and cannot be sold", async () => {
  await product(shop, "FAKE-NOPRICE");
  const saved = await getProductBySku(shop.id, "FAKE-NOPRICE");
  assert.equal(saved?.selling_price_unset, true);
  assert.equal(await count(`SELECT COUNT(*) AS n FROM bms_product_sales_surfaces WHERE tenant_id = $1 AND product_sku = 'FAKE-NOPRICE'`), 0);

  const ready = await publishProduct(shop.id, "FAKE-NOPRICE", shop.actor);
  assert.equal(ready.ready, true, "with no sales channel it can be active for stock work");
  assert.ok(ready.warnings.some((warning) => warning.code === "SELLING_PRICE_UNSET"));
  assert.equal(await resolvePosScan(shop.id, "FAKE-NOPRICE", { locationId: shop.branches[0] }), null);

  await upsertProduct(shop.id, { sku: "FAKE-NOPRICE-2", name: "FAKE", price: 0, selling_price_unset: true, variant_codes: ["STD"], sales_surfaces: ["RETAIL_POS"] } as any, shop.actor);
  const blocked = await publishProduct(shop.id, "FAKE-NOPRICE-2", shop.actor).catch((error: unknown) => error);
  assert.ok(blocked instanceof Error || (blocked as any).ready === false, "a sales channel with no price must not open");
  assert.equal((await getProductBySku(shop.id, "FAKE-NOPRICE-2"))?.active, false);
  assert.equal(await resolvePosScan(shop.id, "FAKE-NOPRICE-2", { locationId: shop.branches[0] }), null);
});

test("price 0, a real price and 'no price' stay three different things", async () => {
  await upsertProduct(shop.id, { sku: "FAKE-ZERO", name: "FAKE", price: 0, variant_codes: ["STD"] } as any, shop.actor);
  assert.equal((await getProductBySku(shop.id, "FAKE-ZERO"))?.selling_price_unset, false);
  await upsertProduct(shop.id, { sku: "FAKE-PRICED", name: "FAKE", price: 25, variant_codes: ["STD"] } as any, shop.actor);
  await product(shop, "FAKE-PRICED");
  const kept = await getProductBySku(shop.id, "FAKE-PRICED");
  assert.equal(Number(kept?.price), 25, "'no price' must not erase a price");
  assert.equal(kept?.selling_price_unset, false);
  await assert.rejects(product(shop, "FAKE-BOTH", { price: 5 }));

  await product(shop, "FAKE-LATER");
  await upsertProduct(shop.id, { sku: "FAKE-LATER", name: "FAKE", price: 12 } as any, shop.actor);
  const later = (await listProducts(shop.id, { search: "FAKE-LATER" } as any)).items[0];
  assert.equal(Number(later.price), 12);
  assert.equal(later.selling_price_unset, false);
});

test("other screens that save or read a product keep 'no price' apart from 0 baht", async () => {
  await product(shop, "FAKE-WORD");
  const candidate = (await query<{ id: string }>(
    `INSERT INTO bms_ai_synonym_candidates (tenant_id, normalized_term, display_term) VALUES ($1, 'fake word', 'FAKE word') RETURNING id`,
    [shop.id])).rows[0].id;
  await reviewSynonymCandidate(shop.id, candidate, "APPROVED", "FAKE-WORD", shop.actor);
  const saved = await getProductBySku(shop.id, "FAKE-WORD");
  assert.ok(saved?.keywords.includes("fake word"));
  assert.equal(saved?.selling_price_unset, true);

  const read = async (sku: string) => (await ALL_TOOLS.find((tool: any) => tool.name === "get_product")!
    .execute({ sku }, { tenantId: shop.id, surface: "staff" } as any) as any).data;
  const unpriced = await read("FAKE-WORD");
  assert.deepEqual([unpriced.price, unpriced.maxPrice, unpriced.priceStatus], [null, null, "NOT_SET"]);
  const priced = await read("FAKE-PRICED");
  assert.deepEqual([priced.price, priced.priceStatus], [25, undefined]);
  assert.equal((await read("FAKE-ZERO")).price, 0, "a price of 0 the shop chose is still a price");
});

test("opening stock posts balance, movement, evidence and audit together", async () => {
  await product(shop, "FAKE-OPEN", { variant_codes: ["S", "60 ml"] });
  const lines = [{ sku: "FAKE-OPEN", size: "s", qty: 12 }, { sku: "FAKE-OPEN", size: "60 ML", qty: 5 }];

  const preview = await previewOpeningStock(request(lines));
  assert.equal(preview.status === "CHECKED" && preview.ready, true);
  assert.equal(await count(`SELECT COUNT(*) AS n FROM bms_inventory WHERE tenant_id = $1 AND product_sku = 'FAKE-OPEN' AND current_stock <> 0`), 0, "preview writes nothing");

  const posted = await postOpeningStock(request(lines)) as Extract<OpeningPostResult, { status: "POSTED" }>;
  assert.equal(posted.status, "POSTED");
  assert.match(posted.openingNo, /^OPN/);
  assert.equal(await stock("FAKE-OPEN"), 17);
  assert.equal(await stock("FAKE-OPEN", shop.branches[1]), 0, "another branch is untouched");
  assert.deepEqual((await query(`SELECT size, current_stock FROM bms_inventory WHERE tenant_id = $1 AND location_id = $2 AND product_sku = 'FAKE-OPEN' ORDER BY current_stock`,
    [shop.id, shop.branches[0]])).rows, [{ size: "60 ml", current_stock: 5 }, { size: "S", current_stock: 12 }], "the catalog's spelling is kept");
  assert.equal(await count(`SELECT COUNT(*) AS n FROM bms_product_variants WHERE tenant_id = $1 AND product_sku = 'FAKE-OPEN'`), 2, "no second variant appears");

  const movements = (await query(
    `SELECT m.type, m.qty, m.note, m.location_id FROM bms_opening_stock_lines l
       JOIN bms_stock_movements m ON m.tenant_id = l.tenant_id AND m.id = l.movement_id
      WHERE l.tenant_id = $1 AND l.document_id = $2 ORDER BY m.qty`, [shop.id, posted.documentId])).rows;
  assert.deepEqual(movements, [5, 12].map((qty) => ({ type: "STOCK_IN", qty, note: `OPENING:${posted.openingNo}`, location_id: shop.branches[0] })));
  assert.equal(await count(`SELECT COUNT(*) AS n FROM bms_audit_log WHERE tenant_id = $1 AND action = 'inventory.opening.post' AND target = $2`, [shop.id, posted.documentId]), 1);
  assert.equal(await count(`SELECT (SELECT COUNT(*) FROM bms_orders WHERE tenant_id = $1) + (SELECT COUNT(*) FROM bms_customers WHERE tenant_id = $1) AS n`), 0);

  assert.equal((await listOpeningDocuments(shop.id, null)).find((doc) => doc.id === posted.documentId)?.units, 17);
  assert.equal((await getOpeningDocumentLines(shop.id, posted.documentId, null))?.length, 2);
  assert.equal(await getOpeningDocumentLines(shop.id, posted.documentId, [shop.branches[1]]), null);
  assert.equal(await getOpeningDocumentLines(other.id, posted.documentId, null), null);
});

test("a retry returns the first result; the same key with other data is refused", async () => {
  await product(shop, "FAKE-RETRY");
  const first = request([{ sku: "FAKE-RETRY", qty: 9 }]);
  const posted = await postOpeningStock(first) as any;
  const replay = await postOpeningStock(first) as any;
  assert.equal(replay.documentId, posted.documentId);
  assert.equal(replay.replayed, true);
  assert.equal(await stock("FAKE-RETRY"), 9);
  assert.equal((await postOpeningStock({ ...first, lines: [{ sku: "FAKE-RETRY", qty: 10 }] })).status, "IDEMPOTENCY_CONFLICT");
  assert.equal((await postOpeningStock({ ...first, idempotencyKey: "" }) as any).reason, "IDEMPOTENCY_KEY_REQUIRED");
  assert.equal(await stock("FAKE-RETRY"), 9);
});

test("two people posting at once cannot open the same variant twice", async () => {
  await product(shop, "FAKE-RACE");
  const results = await Promise.all([4, 6].map((qty) => postOpeningStock(request([{ sku: "FAKE-RACE", qty }]))));
  assert.deepEqual(results.map((result) => result.status).sort(), ["LINES_REJECTED", "POSTED"]);
  assert.ok([4, 6].includes(await stock("FAKE-RACE")));
  assert.equal(await count(`SELECT COUNT(*) AS n FROM bms_stock_movements WHERE tenant_id = $1 AND product_sku = 'FAKE-RACE'`), 1);
});

test("one bad line stops the whole document", async () => {
  await product(shop, "FAKE-GOOD");
  await product(shop, "FAKE-MANY", { variant_codes: ["S", "M"] });
  const before = await count(`SELECT COUNT(*) AS n FROM bms_opening_stock_documents WHERE tenant_id = $1`);
  assert.deepEqual(rejected(await postOpeningStock(request([
    { sku: "FAKE-GOOD", qty: 3 }, { sku: "FAKE-NOPE", qty: 1 }, { sku: "FAKE-MANY", qty: 1 },
    { sku: "FAKE-MANY", size: "XL", qty: 1 }, { sku: "FAKE-MANY", size: "S", qty: 1.5 },
    { sku: "FAKE-MANY", size: "M", qty: 1 }, { sku: "FAKE-MANY", size: "m", qty: 2 }, { sku: "", qty: 1 },
  ]))), [null, "PRODUCT_NOT_FOUND", "VARIANT_REQUIRED", "VARIANT_NOT_FOUND", "QTY_INVALID", null, "DUPLICATE_LINE", "SKU_REQUIRED"]);
  assert.equal(await stock("FAKE-GOOD"), 0);
  assert.equal(await count(`SELECT COUNT(*) AS n FROM bms_opening_stock_documents WHERE tenant_id = $1`), before);
});

test("stock that already has history goes through a count instead", async () => {
  await product(shop, "FAKE-USED");
  await adjustStock(shop.id, "FAKE-USED", "STD", 1, null, shop.actor, shop.actor, shop.branches[0]);
  await adjustStock(shop.id, "FAKE-USED", "STD", -1, null, shop.actor, shop.actor, shop.branches[0]);
  assert.equal(await stock("FAKE-USED"), 0);
  assert.deepEqual(rejected(await postOpeningStock(request([{ sku: "FAKE-USED", qty: 3 }]))), ["ALREADY_HAS_HISTORY"]);
  const other2 = await postOpeningStock(request([{ sku: "FAKE-USED", qty: 3 }], { locationId: shop.branches[1] }));
  assert.equal(other2.status, "POSTED", "each branch opens on its own");
  const candidates = await listOpeningCandidates(shop.id, shop.branches[0], null);
  assert.ok(!candidates?.items.some((item) => item.sku === "FAKE-USED"));
});

test("lot, expiry, serial, bundle and recipe identity is never lost in a total", async () => {
  await product(shop, "FAKE-LOT");
  await policy("FAKE-LOT", "lot_tracking = TRUE, expiry_tracking = TRUE");
  assert.deepEqual(rejected(await postOpeningStock(request([{ sku: "FAKE-LOT", qty: 5 }]))), ["LOT_REQUIRED"]);
  assert.deepEqual(rejected(await postOpeningStock(request([{ sku: "FAKE-LOT", qty: 5, lotNo: "L1" }]))), ["EXPIRY_REQUIRED"]);
  assert.deepEqual(rejected(await postOpeningStock(request([{ sku: "FAKE-LOT", qty: 5, lotNo: "L1", expiryDate: "2027-02-30" }]))), ["EXPIRY_INVALID"]);
  const posted = await postOpeningStock(request([
    { sku: "FAKE-LOT", qty: 5, lotNo: "L1", expiryDate: "2027-05-31" }, { sku: "FAKE-LOT", qty: 7, lotNo: "L2", expiryDate: "2027-08-31" },
  ]));
  assert.equal(posted.status, "POSTED");
  assert.equal(await stock("FAKE-LOT"), 12);
  assert.deepEqual((await query(`SELECT lot_no, qty, expiry_date::text AS expiry FROM bms_inventory_lots WHERE tenant_id = $1 AND product_sku = 'FAKE-LOT' ORDER BY lot_no`, [shop.id])).rows,
    [{ lot_no: "L1", qty: 5, expiry: "2027-05-31" }, { lot_no: "L2", qty: 7, expiry: "2027-08-31" }]);

  await product(shop, "FAKE-SERIAL");
  await query(`UPDATE bms_products SET serial_tracked = TRUE WHERE tenant_id = $1 AND sku = 'FAKE-SERIAL'`, [shop.id]);
  assert.deepEqual(rejected(await postOpeningStock(request([{ sku: "FAKE-SERIAL", qty: 1 }]))), ["SERIAL_NOT_SUPPORTED"]);
  await product(shop, "FAKE-NONSTOCK");
  await policy("FAKE-NONSTOCK", "stock_policy = 'NON_STOCK'");
  assert.deepEqual(rejected(await postOpeningStock(request([{ sku: "FAKE-NONSTOCK", qty: 1 }]))), ["NOT_DIRECT_STOCK"]);
});

test("branch, shop and header checks fail closed", async () => {
  await product(shop, "FAKE-SCOPE");
  const reason = async (extra: Record<string, unknown>) => (await postOpeningStock(request([{ sku: "FAKE-SCOPE", qty: 1 }], extra)) as any).reason;
  assert.equal(await reason({ allowedLocationIds: [shop.branches[1]] }), "BRANCH_FORBIDDEN");
  assert.equal(await reason({ locationId: other.branches[0] }), "LOCATION_NOT_FOUND");
  assert.equal(await reason({ cutoffDate: "2999-01-01" }), "CUTOFF_IN_FUTURE");
  assert.equal(await reason({ evidence: "  " }), "EVIDENCE_REQUIRED");
  assert.equal(await reason({ lines: [] }), "NO_LINES");
  assert.equal(await stock("FAKE-SCOPE"), 0);

  const client = await getClient();
  try {
    await beginTenantTx(client, other.id);
    for (const table of ["bms_opening_stock_documents", "bms_opening_stock_lines", "bms_business_module_settings",
      "bms_tenant_module_entitlements", "bms_tenant_deployment_profiles"]) {
      assert.equal((await client.query(`SELECT 1 FROM ${table}`)).rowCount, 0, `${table} leaked another shop's rows`);
    }
    await assert.rejects(client.query(`UPDATE bms_opening_stock_lines SET qty = 1`), (error: any) => error.code === "42501");
    await client.query("ROLLBACK");
    // Same application role with no shop chosen: no rows, not every row.
    await client.query("BEGIN");
    await client.query("SET LOCAL ROLE bms_app");
    assert.equal((await client.query(`SELECT 1 FROM bms_opening_stock_documents`)).rowCount, 0);
  } finally {
    await client.query("ROLLBACK").catch(() => {});
    client.release();
  }
});

test("reorder points work with no sales history and no price", async () => {
  await product(shop, "FAKE-LOW");
  await publishProduct(shop.id, "FAKE-LOW", shop.actor);
  await postOpeningStock(request([{ sku: "FAKE-LOW", qty: 2 }]));
  await setReorderPoint(shop.id, "FAKE-LOW", "STD", 5, shop.actor, shop.branches[0]);
  assert.ok((await listLowStock(shop.id, shop.branches[0])).some((row: any) => row.sku === "FAKE-LOW"));
});

test("choosing modules changes one settings row and nothing about the shop's stock or access", async () => {
  const snapshot = async () => (await query(
    `SELECT (SELECT md5(string_agg(i::text, '|' ORDER BY i::text)) FROM bms_inventory i WHERE tenant_id = $1) AS stock,
            (SELECT md5(string_agg(m::text, '|' ORDER BY m::text)) FROM bms_stock_movements m WHERE tenant_id = $1) AS movements,
            (SELECT md5(string_agg(p::text, '|' ORDER BY p::text)) FROM bms_products p WHERE tenant_id = $1) AS products,
            (SELECT md5(string_agg(r::text, '|' ORDER BY r::text)) FROM bms_role_permissions r WHERE tenant_id = $1) AS permissions,
            (SELECT md5(string_agg(s::text, '|')) FROM bms_store_profile s WHERE tenant_id = $1) AS profile`, [shop.id])).rows[0];
  const before = await snapshot();
  const initial = await getBusinessModules(shop.id);
  assert.deepEqual([initial.configured, initial.selected, initial.inUse, initial.effective], [false, [], [], null]);
  assert.equal(initial.accessAvailable, true);
  assert.equal(initial.accessEnforced, false);

  const actor = { actor: shop.actor, actorUserId: shop.actor } as any;
  assert.deepEqual((await setBusinessModules(shop.id, [], actor)).effective, []);
  assert.deepEqual((await setBusinessModules(shop.id, ["CRM", "POS"], actor)).effective, ["POS", "CRM"]);
  await assert.rejects(setBusinessModules(shop.id, ["PAYROLL"], actor));
  assert.equal((await getBusinessModules(other.id)).configured, false, "another shop is not affected");
  assert.equal((await setBusinessModules(shop.id, null, actor)).configured, false);
  assert.deepEqual(await snapshot(), before);
  assert.equal(await count(`SELECT COUNT(*) AS n FROM bms_audit_log WHERE tenant_id = $1 AND action = 'store.business_modules'`), 3);
});

test("module access is explicit, additive, dual-gated with RBAC, and legacy-safe", async () => {
  const fresh = await createShop("entitlements", 1);
  const actor = { actor: fresh.actor, actorUserId: fresh.actor } as any;
  assert.equal(await isBusinessModuleAccessAllowed(fresh.id, ["POS"]), true, "no enrollment preserves legacy behavior");

  const enrolled = await setBusinessModuleAccess(fresh.id, [], actor);
  assert.equal(enrolled.accessEnforced, true);
  assert.deepEqual(enrolled.accessModules, []);
  assert.equal(await isBusinessModuleAccessAllowed(fresh.id, ["POS"]), false);
  assert.equal(await isBusinessModuleAccessAllowed(fresh.id, ["POS", "ORDERS"]), false);
  assert.equal(await isBusinessModuleAccessAllowed(fresh.id, []), true, "Stock Core has no optional-module gate");

  const onlineBlocked = await createOrder({ tenantId: fresh.id, channel: "web", items: [{ sku: "FAKE", size: "STD", qty: 1 }] });
  const posBlocked = await createOrder({ tenantId: fresh.id, channel: "pos", items: [{ sku: "FAKE", size: "STD", qty: 1 }] });
  assert.deepEqual([onlineBlocked.status, (onlineBlocked as any).module], ["MODULE_NOT_ENABLED", "ORDERS"]);
  assert.deepEqual([posBlocked.status, (posBlocked as any).module], ["MODULE_NOT_ENABLED", "POS"]);
  assert.equal(await count(`SELECT COUNT(*) AS n FROM bms_orders WHERE tenant_id = $1`, [fresh.id]), 0);

  const added = await setBusinessModuleAccess(fresh.id, ["ORDERS"], actor);
  assert.deepEqual(added.accessModules, ["ORDERS"]);
  assert.equal(await isBusinessModuleAccessAllowed(fresh.id, ["POS", "ORDERS"]), true);
  await assert.rejects(setBusinessModuleAccess(fresh.id, [], actor), (error: any) =>
    error instanceof BusinessModuleAccessError && error.reason === "MODULES_CANNOT_BE_DISABLED");
  assert.deepEqual((await getBusinessModules(fresh.id)).accessModules, ["ORDERS"], "a failed removal leaves the grant intact");
});

test("module enrollment requires modules already represented by tenant data", async () => {
  const usedShop = await createShop("entitlement-use", 1);
  await upsertCustomer(usedShop.id, { name: "FAKE customer" } as any, usedShop.actor);
  await assert.rejects(
    setBusinessModuleAccess(usedShop.id, [], { actor: usedShop.actor, actorUserId: usedShop.actor } as any),
    (error: any) => error instanceof BusinessModuleAccessError
      && error.reason === "MODULE_IN_USE" && error.modules.includes("CRM"),
  );
  const enrolled = await setBusinessModuleAccess(usedShop.id, ["CRM"], { actor: usedShop.actor, actorUserId: usedShop.actor } as any);
  assert.deepEqual(enrolled.accessModules, ["CRM"]);
  assert.equal(await isBusinessModuleAccessAllowed(usedShop.id, ["CRM"]), true);
});

test("new Offline Local profile blocks extra branches while unprofiled Cloud remains multi-branch", async () => {
  const local = await createShop("local-profile", 1);
  await query(`INSERT INTO bms_tenant_deployment_profiles (tenant_id, deployment_mode, branch_policy)
               VALUES ($1, 'OFFLINE_LOCAL', 'SINGLE_MAIN')`, [local.id]);
  const mainId = (await query<{ id: string }>(
    `SELECT id FROM bms_locations WHERE tenant_id = $1 AND code = 'MAIN'`, [local.id])).rows[0].id;
  await assert.rejects(upsertLocation(local.id, { code: "B2", name: "FAKE second", branchCode: "00001" }, local.actor),
    /OFFLINE_LOCAL_SINGLE_MAIN_BRANCH/);
  const main = await upsertLocation(local.id, { id: mainId, code: "MAIN", name: "FAKE main", branchCode: "00000" }, local.actor);
  assert.equal(main.id, mainId);
  const cloud = await createShop("cloud-profile", 1);
  const branch = await upsertLocation(cloud.id, { code: "B2", name: "FAKE second", branchCode: "00001" }, cloud.actor);
  assert.equal(branch.code, "B2");
});

test("work already in use stays visible, and an untouched register does not count as use", async () => {
  const actor = { actor: other.actor, actorUserId: other.actor } as any;
  await query(`INSERT INTO bms_pos_devices (tenant_id, location_id, code, name, token_hash) VALUES ($1, $2, 'POS-01', 'FAKE', $3)`,
    [other.id, other.branches[0], `fake-${STAMP}`]);
  assert.deepEqual((await setBusinessModules(other.id, [], actor)).effective, []);

  const stockBefore = await count(`SELECT COUNT(*) AS n FROM bms_inventory WHERE tenant_id = $1`, [other.id]);
  await upsertCustomer(other.id, { name: "FAKE customer" } as any, other.actor);
  await query(`UPDATE bms_pos_devices SET last_seen_at = now() WHERE tenant_id = $1`, [other.id]);
  const state = await getBusinessModules(other.id);
  assert.deepEqual(state.selected, []);
  assert.deepEqual(state.effective, ["POS", "CRM"]);
  assert.equal(await count(`SELECT COUNT(*) AS n FROM bms_inventory WHERE tenant_id = $1`, [other.id]), stockBefore, "a customer never creates stock");
});

test("work with its own records keeps its menu even with no sale, order or customer", async () => {
  const fresh = await createShop("c", 1);
  const actor = { actor: fresh.actor, actorUserId: fresh.actor } as any;
  const effective = async () => (await getBusinessModules(fresh.id)).effective;
  await setBusinessModules(fresh.id, [], actor);
  assert.deepEqual(await effective(), []);

  await query(`INSERT INTO bms_payroll_employee_rates (tenant_id, user_id, location_id, pay_basis, rate_minor, effective_from, created_by)
               VALUES ($1, $2, $3, 'DAILY', 40000, '2026-01-01', $2)`, [fresh.id, fresh.actor, fresh.branches[0]]);
  assert.deepEqual(await effective(), ["PRODUCTION"], "payroll");
  await setBusinessModules(fresh.id, ["POS"], actor);
  assert.deepEqual(await effective(), ["POS"], "payroll is already reachable, so no other module is claimed");
  await setBusinessModules(fresh.id, [], actor);

  await query(`INSERT INTO bms_coupons (tenant_id, code, type, value) VALUES ($1, 'FAKE', 'FIXED', 10)`, [fresh.id]);
  await query(`INSERT INTO bms_suppliers (tenant_id, name) VALUES ($1, 'FAKE supplier')`, [fresh.id]);
  await product(fresh, "FAKE");
  await query(`INSERT INTO bms_inventory_policies (tenant_id, product_sku, size, safety_stock_days, lead_time_days) VALUES ($1, 'FAKE', 'STD', 5, 5)`, [fresh.id]);
  await query(`INSERT INTO bms_restaurant_launch_plans (tenant_id, title, created_by) VALUES ($1, 'FAKE plan', $2)`, [fresh.id, fresh.actor]);
  assert.deepEqual(await effective(), ["PROCUREMENT", "INSIGHTS", "POS", "CRM"]);
});

const SURFACES = ["RETAIL_POS", "CUSTOMER_AI", "PUBLIC_STOREFRONT", "ONLINE_ORDER"];
/** Two sizes priced only through their own base unit, as the product form saves them. */
async function sizedProduct(sku: string) {
  await upsertProduct(shop.id, { sku, name: `FAKE ${sku}`, price: 0, selling_price_unset: true, variant_codes: ["A", "B"] } as any, shop.actor);
  for (const [size, price] of [["A", 40], ["B", 55]] as const) {
    const base = (await listProductPacks(shop.id, sku)).find((pack) => pack.size === size && pack.isBase);
    await upsertProductPack(shop.id, { id: base?.id, productSku: sku, size, packCode: base?.packCode ?? "BASE", unitName: "ชิ้น", baseQty: 1, price, isBase: true });
    await adjustStock(shop.id, sku, size, 10, "FAKE count", shop.actor, shop.actor, shop.branches[0]);
  }
  await upsertProduct(shop.id, { sku, name: `FAKE ${sku}`, price: 0, selling_price_unset: true, variant_codes: ["A", "B"], sales_surfaces: SURFACES } as any, shop.actor);
  const ready = await publishProduct(shop.id, sku, shop.actor);
  assert.equal(ready.ready, true, JSON.stringify(ready.blockers));
  return async (size: string) => (await listProductPacks(shop.id, sku)).find((pack) => pack.size === size && pack.isBase)!;
}
const order = (channel: string, sku: string, size: string, extra: Record<string, unknown> = {}) => createOrder({
  tenantId: shop.id, channel, customerRef: "FAKE-customer", locationId: shop.branches[0], items: [{ sku, size, qty: 1 }], ...extra } as any);

test("a size on sale cannot lose its price through its unit", async () => {
  const base = await sizedProduct("FAKE-SIZED");
  const pack = await base("A");
  await assert.rejects(upsertProductPack(shop.id, { ...pack, price: null }), /ราคา/);
  await assert.rejects(upsertProductPack(shop.id, { ...pack, active: false }), /ราคา/);
  await assert.rejects(deleteProductPack(shop.id, pack.id), /ราคา/);
  assert.equal((await base("A")).price, 40);
  await upsertProductPack(shop.id, { ...pack, price: 42 });
  assert.equal((await base("A")).price, 42);

  // A product that is not on sale may still be edited freely.
  await query(`UPDATE bms_products SET active = FALSE WHERE tenant_id = $1 AND sku = 'FAKE-SIZED'`, [shop.id]);
  await upsertProductPack(shop.id, { ...pack, price: null });
});

test("a switched-off size is neither quoted nor ordered by a customer", async () => {
  const base = await sizedProduct("FAKE-OFFSIZE");
  await query(`UPDATE bms_product_variants SET active = FALSE WHERE tenant_id = $1 AND product_sku = 'FAKE-OFFSIZE' AND code = 'A'`, [shop.id]);
  await upsertProductPack(shop.id, { ...(await base("A")), price: null });

  const listed = (await listSellableProducts(shop.id, { search: "FAKE-OFFSIZE", locationId: shop.branches[0] })).items[0];
  assert.deepEqual(listed.availableSizes.map((item) => [item.size, item.price]), [["B", 55]]);
  assert.equal(listed.price, 55);
  assert.equal(listed.availableTotal, 10);
  assert.equal(Number((await resolveSellableProduct(shop.id, "FAKE-OFFSIZE"))?.price), 55);
  for (const size of [null, "A"]) {
    const stockAnswer = await checkStock(shop.id, "FAKE-OFFSIZE", size, shop.branches[0]) as any;
    assert.equal(stockAnswer.status, "SIZE_UNKNOWN");
    assert.deepEqual(stockAnswer.sizes.map((item: any) => [item.size, item.price]), [["B", 55]]);
  }
  const read = (await ALL_TOOLS.find((tool: any) => tool.name === "get_product")!
    .execute({ sku: "FAKE-OFFSIZE" }, { tenantId: shop.id, surface: "customer" } as any) as any).data;
  assert.equal(read.price, 55);
  assert.equal((await order("line", "FAKE-OFFSIZE", "A")).status, "NOT_FOUND");
  assert.equal((await order("line", "FAKE-OFFSIZE", "B")).status, "CREATED");
});

test("an order never takes a product with no price as 0 baht, but a branch price of 0 is a price", async () => {
  await product(shop, "FAKE-LEGACY");
  await adjustStock(shop.id, "FAKE-LEGACY", "STD", 5, "FAKE count", shop.actor, shop.actor, shop.branches[0]);
  // Rows saved before the unit check existed: on sale, no price.
  await query(`UPDATE bms_products SET active = TRUE WHERE tenant_id = $1 AND sku = 'FAKE-LEGACY'`, [shop.id]);
  await query(`INSERT INTO bms_product_sales_surfaces (tenant_id, product_sku, surface, enabled) VALUES ($1, 'FAKE-LEGACY', 'CUSTOMER_AI', TRUE), ($1, 'FAKE-LEGACY', 'ONLINE_ORDER', TRUE)
               ON CONFLICT DO NOTHING`, [shop.id]);
  const refused = await order("line", "FAKE-LEGACY", "STD") as any;
  assert.equal(refused.status, "INVALID_ITEM");
  assert.match(refused.reason, /ยังไม่ได้ตั้งราคาขาย/, "staff and customers read this text as it is");
  const catalog = (await getGoLiveReadiness(shop.id, new Set(["product.view"]))).find((check) => check.code === "CATALOG");
  assert.notEqual(catalog?.status, "PASS", "an unpriced product on sale is not ready");

  await query(`UPDATE bms_products SET selling_price_unset = FALSE WHERE tenant_id = $1 AND sku = 'FAKE-LEGACY'`, [shop.id]);
  assert.equal((await order("line", "FAKE-LEGACY", "STD")).status, "CREATED", "0 baht the shop chose is still a price");
});
