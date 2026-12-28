import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import test from "node:test";
import { hasExplicitRestockConsent } from "../apps/web/lib/bms/restockConsent.ts";

const read = (path: string) => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const require = createRequire(new URL("../apps/web/package.json", import.meta.url));
const ts = require("typescript");

test("restock consent requires a direct request or an affirmative answer to an actual offer", () => {
  assert.equal(hasExplicitRestockConsent("แจ้งเตือนด้วยถ้าของเข้า"), true);
  assert.equal(hasExplicitRestockConsent("ช่วยแจ้งเตือนเมื่อมีสินค้าเข้าให้หน่อย"), true);
  assert.equal(hasExplicitRestockConsent("Please notify me when this is back in stock"), true);
  assert.equal(hasExplicitRestockConsent("Notify me when this is back in stock"), true);
  assert.equal(hasExplicitRestockConsent("ช่วยแจ้งเตือนของเข้าได้ไหม"), true);
  assert.equal(hasExplicitRestockConsent("ช่วยแจ้งเพื่อนถ้าของเข้า"), false);
  assert.equal(hasExplicitRestockConsent("แจ้งเตือนลูกค้าทุกคนเมื่อของเข้า"), false);
  assert.equal(hasExplicitRestockConsent("Notify everyone when the item is back in stock"), false);
  assert.equal(hasExplicitRestockConsent("สมมติว่าแจ้งเตือนของเข้าได้ไหม"), false);
  assert.equal(hasExplicitRestockConsent("I would like you to notify me when it is back in stock"), true);
  assert.equal(hasExplicitRestockConsent("มีระบบแจ้งเตือนของเข้าไหม"), false);
  assert.equal(hasExplicitRestockConsent("Do you notify me when it is back in stock?"), false);
  assert.equal(hasExplicitRestockConsent("ไม่ต้องแจ้งเตือนถ้าของเข้า"), false);
  assert.equal(hasExplicitRestockConsent("Don't notify me when stock is available"), false);
  assert.equal(hasExplicitRestockConsent("ใช่", "ต้องการฝากคำขอแจ้งเมื่อของเข้าหรือไม่คะ"), true);
  assert.equal(hasExplicitRestockConsent("yes", "Request a restock notification?"), true);
  assert.equal(hasExplicitRestockConsent("yes", "If you'd like, I can notify you when it is back in stock."), true);
  assert.equal(hasExplicitRestockConsent("ใช่", "ระบบจะแจ้งเตือนเมื่อมีของเข้า"), false);
});

test("inventory and restock policies fail closed without a tenant GUC", async () => {
  const migration = await read("db/migrations/10.176__bms_inventory_restock_rls_fail_closed.sql");
  for (const table of ["bms_stock_transfers", "bms_stock_transfer_items", "bms_stock_counts",
    "bms_stock_count_items", "bms_stock_transfer_item_lots", "bms_restock_subscriptions", "bms_restock_deliveries"]) {
    assert.ok(migration.includes(`'${table}'`));
  }
  assert.match(migration, /USING \(tenant_id = NULLIF\(current_setting\('bms\.tenant_id', true\), ''\)::uuid\)/);
  assert.match(migration, /WITH CHECK \(tenant_id = NULLIF\(current_setting\('bms\.tenant_id', true\), ''\)::uuid\)/);
  assert.doesNotMatch(migration, /COALESCE/);
});

test("stock disclosures pass authenticated branch scope through GraphQL and staff AI", async () => {
  const [resolver, catalog, products, movements, stock] = await Promise.all([
    read("apps/web/graphql/bmsProducts.ts"), read("apps/web/lib/bms/tools/catalog.ts"),
    read("apps/web/lib/bms/products.ts"), read("apps/web/lib/bms/movements.ts"), read("apps/web/lib/bms/stock.ts"),
  ]);
  assert.match(resolver, /listLowStock\(getTenantId\(ctx\), null, await readLocationScope\(ctx\)\)/);
  assert.match(resolver, /listMovements\(getTenantId\(ctx\), args\.sku, args\.size \?\? null, args\.limit \?\? 50, await readLocationScope\(ctx\)\)/);
  assert.match(resolver, /listVariantReservations\(getTenantId\(ctx\), sku, size, await readLocationScope\(ctx\)\)/);
  assert.match(catalog, /listVariantReservations\(ec\.tenantId, sku, size, allowedLocationIds\)/);
  assert.match(products, /i\.location_id = ANY\(\$3::uuid\[\]\)/);
  assert.match(movements, /m\.location_id = ANY\(\$5::uuid\[\]\)/);
  assert.match(stock, /v\.location_id = ANY\(\$6::uuid\[\]\)/);
});

test("POS REST initiating cashier permissions and return replay identity are enforced", async () => {
  const [cash, voidRoute, blindRoute, pos, migration] = await Promise.all([
    read("apps/web/app/api/pos/cash-movement/route.ts"), read("apps/web/app/api/pos/void/route.ts"),
    read("apps/web/app/api/pos/blind-return/route.ts"), read("apps/web/lib/bms/pos.ts"),
    read("db/migrations/10.171__bms_pos_return_request_hash.sql"),
  ]);
  assert.match(cash, /cashierHasPermission\(device\.tenantId, actor\.userId, "pos\.sell"\)/);
  assert.match(voidRoute, /cashierHasPermission\(device\.tenantId, actor\.userId, "order\.return"\)/);
  assert.match(blindRoute, /cashierHasPermission\(device\.tenantId, actor\.userId, "order\.return"\)/);
  assert.match(pos, /existing\.request_hash !== requestHash/);
  assert.match(pos, /if \(!approverCanApprove && actorCanApprove\) approvedBy = input\.actorUserId/);
  assert.match(migration, /ALTER TABLE bms_pos_returns ADD COLUMN IF NOT EXISTS request_hash/);
  assert.match(migration, /ALTER TABLE bms_pos_blind_returns ADD COLUMN IF NOT EXISTS request_hash/);
});

test("named stock-count creation requires the idempotency key in the GraphQL contract", async () => {
  const [resolverTypeDefs, exportedSchema] = await Promise.all([
    read("apps/web/graphql/bmsMobileOperations.ts"), read("schema.graphql"),
  ]);
  assert.match(resolverTypeDefs, /input BmsCreateStockCountInput\s*\{\s*idempotencyKey: String!/);
  assert.match(exportedSchema, /input BmsCreateStockCountInput\s*\{\s*idempotencyKey: String!/);
});

test("AI delivery update audits before commit and restock stores consent evidence", async () => {
  const [customer, catalog, restock, migration] = await Promise.all([
    read("apps/web/lib/bms/customers.ts"), read("apps/web/lib/bms/tools/catalog.ts"),
    read("apps/web/lib/bms/restockSubscriptions.ts"), read("db/migrations/10.172__bms_restock_consent_evidence.sql"),
  ]);
  const save = customer.slice(customer.indexOf("export async function saveCustomerCheckoutDetails"), customer.indexOf("export async function resolveOrCreateCustomer"));
  assert.ok(save.indexOf("'customer.checkout_update'") < save.indexOf('await client.query("COMMIT")'));
  assert.match(catalog, /if \(!ec\.restockConsentHash\)/);
  assert.match(restock, /consent_message_hash = EXCLUDED\.consent_message_hash/);
  assert.match(migration, /ADD COLUMN IF NOT EXISTS consent_message_hash/);
});

test("AI delivery audit failure rolls back the customer update", async () => {
  const source = await read("apps/web/lib/bms/customers.ts");
  const body = source.slice(source.indexOf("export async function saveCustomerCheckoutDetails"),
    source.indexOf("export async function resolveOrCreateCustomer"));
  for (const failAudit of [false, true]) {
    const calls: string[] = [];
    const client = { release() {}, query: async (sql: string) => {
      calls.push(sql);
      if (sql.includes("INSERT INTO bms_audit_log") && failAudit) throw new Error("audit failed");
      return { rows: [], rowCount: 0 };
    } };
    const deps = {
      cleanOptional: (value: string | null | undefined) => value?.trim() || null,
      normalizeProvince: (value: string | null) => value,
      getClient: async () => client,
      beginTenantTx: async () => {},
      resolveOrCreateCustomer: async () => "customer-1",
      getCustomerCheckoutStatus: async () => ({ complete: false }),
    };
    const exports: any = {};
    new Function("exports", ...Object.keys(deps), ts.transpileModule(body, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText)(exports, ...Object.values(deps));
    const run = () => exports.saveCustomerCheckoutDetails("tenant-1", "line", "ref-1", { phone: "0812345678" }, "ai:customer");
    if (failAudit) {
      await assert.rejects(run(), /audit failed/);
      assert.equal(calls.at(-1), "ROLLBACK");
      assert.ok(!calls.includes("COMMIT"));
    } else {
      assert.equal((await run()).customerId, "customer-1");
      assert.ok(calls.findIndex(sql => sql.includes("UPDATE bms_customers")) < calls.findIndex(sql => sql.includes("INSERT INTO bms_audit_log")));
      assert.equal(calls.at(-1), "COMMIT");
    }
  }
});

test("transfer, count and restock tables are never read without the shop's own transaction", () => {
  // 10.176 returns no rows when bms.tenant_id is unset, so a bare read looks like "nothing in transit".
  const table = /\bbms_(?:stock_transfers|stock_transfer_items|stock_transfer_item_lots|stock_counts|stock_count_items|restock_subscriptions|restock_deliveries)\b/;
  const root = new URL("../apps/web/", import.meta.url);
  const files = ["lib/bms", "graphql", "app/api"].flatMap((dir) => readdirSync(new URL(dir, root), { recursive: true })
    .map((name) => `${dir}/${String(name).replace(/\\/g, "/")}`).filter((name) => /\.tsx?$/.test(name)));
  assert.ok(files.length > 300);
  const bare: string[] = [];
  for (const file of files) {
    const source = readFileSync(new URL(file, root), "utf8");
    for (const call of source.matchAll(/(?<![.\w])query\s*(?:<[^;()]*>)?\(\s*`/g)) {
      const start = call.index! + call[0].length;
      let end = start, depth = 0;
      for (; end < source.length; end++) {
        if (source.startsWith("${", end)) { depth++; end++; }
        else if (depth && source[end] === "}") depth--;
        else if (!depth && source[end] === "`") break;
      }
      if (table.test(source.slice(start, end))) bare.push(`${file}:${source.slice(0, start).split("\n").length}`);
    }
  }
  assert.deepEqual(bare, []);
});
