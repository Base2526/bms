// Staff limited to branches see a customer's orders, spending and history of those branches only.
// Run: cd apps/web && npm run test:db:suite -- customer-branch-scope
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";

import { query } from "../apps/web/lib/db.ts";
import { getCustomer360, getCustomerInsights, getCustomerTimeline } from "../apps/web/lib/bms/customer360.ts";
import { customerOrderDetail, customerOrderHistory, customerOrders, getCustomer, listCustomers } from "../apps/web/lib/bms/customers.ts";
import { getTimeline } from "../apps/web/lib/bms/inbox.ts";
import { withCostingFixture } from "./testing/restaurantCostingFixture.mts";

const ids = (rows: any[]) => rows.map((row) => row.id).sort();

test("customer pages follow the staff member's branches", async () => withCostingFixture(async (f) => {
  const customer = randomUUID();
  await query(`INSERT INTO bms_customers (id, tenant_id, name) VALUES ($1, $2, 'FAKE customer')`, [customer, f.tenant]);
  await f.product("FAKE-A"); await f.product("FAKE-B");
  const add = async (location: string, sku: string, amount: number, day: number) => {
    const id = (await query<any>(`INSERT INTO bms_orders (tenant_id, location_id, channel, status, total_amount, customer_id, created_at)
      VALUES ($1, $2, 'web', 'PAID', $3, $4, now() - make_interval(days => $5)) RETURNING id`, [f.tenant, location, amount, customer, day])).rows[0].id;
    await query(`INSERT INTO bms_order_items (tenant_id, order_id, location_id, product_sku, size, qty, unit_price, receipt_unit_price, line_amount)
      VALUES ($1, $2, $3, $4, 'BASE', 1, $5, $5, $5)`, [f.tenant, id, location, sku, amount]);
    return id as string;
  };
  const theirs = await add(f.locations[1], "FAKE-B", 900, 5), mine = await add(f.locations[0], "FAKE-A", 100, 2);
  const only = [f.locations[0]];
  try {
    assert.deepEqual(ids(await customerOrders(f.tenant, customer, only)), [mine]);
    assert.deepEqual(ids(await customerOrders(f.tenant, customer, null)), [mine, theirs].sort());
    assert.equal(await customerOrderDetail(f.tenant, customer, theirs, only), null);
    assert.equal((await customerOrderDetail(f.tenant, customer, mine, only)).id, mine);
    assert.equal((await customerOrderDetail(f.tenant, customer, theirs, null)).id, theirs);
    const history = await customerOrderHistory(f.tenant, customer, 5, 0, only);
    assert.deepEqual([ids(history.orders), history.totalCount, history.successfulCount], [[mine], 1, 1]);
    for (const row of [await getCustomer(f.tenant, customer, only), (await listCustomers(f.tenant, "", 50, 0, null, only))[0]])
      assert.deepEqual([Number(row.order_count), Number(row.total_spent)], [1, 100]);
    assert.equal((await listCustomers(f.tenant, "", 50, 0, null, [])).length, 1, "the customer itself stays findable");

    const seen: any = await getCustomer360(f.tenant, customer, { allowedLocationIds: only });
    assert.deepEqual([ids(seen.recentOrders), seen.stats.totalOrders, seen.stats.lifetimeValue, seen.customer.totalSpent], [[mine], 1, 100, 100]);
    assert.deepEqual(seen.products.topPurchased.map((row: any) => row.sku), ["FAKE-A"]);
    assert.equal(seen.customer.isReturningCustomer, true, "someone who bought at another branch is not a new customer");
    const all: any = await getCustomer360(f.tenant, customer);
    assert.deepEqual([all.stats.totalOrders, all.stats.lifetimeValue], [2, 1000]);

    const text = JSON.stringify(await getCustomerTimeline(f.tenant, customer, undefined, only));
    assert.ok(text.includes(mine.slice(0, 8)) && !text.includes(theirs.slice(0, 8)));
    assert.ok(!text.includes("FIRST_PURCHASE"), "the first purchase may have been at another branch");
    const chat = (await query<any>(`INSERT INTO bms_conversations (tenant_id, channel, customer_id, customer_ref)
      VALUES ($1, 'line', $2, 'FAKE') RETURNING id`, [f.tenant, customer])).rows[0].id;
    const inChat = async (branches: string[] | null) => (await getTimeline(f.tenant, chat, 50, undefined, branches)).map((entry) => entry.entityId).sort();
    assert.deepEqual([await inChat(only), await inChat(null)], [[mine], [mine, theirs].sort()]);
    const own = await getCustomerInsights(f.tenant, customer, only);
    assert.match(own!.summary, /สะสม 100 บาท/);
    const cached = await query(`SELECT 1 FROM bms_customer_ai_summary WHERE tenant_id = $1`, [f.tenant]);
    assert.equal(cached.rowCount, 0, "one branch's numbers never become the summary everybody reads");
  } finally {
    for (const table of ["bms_customer_ai_summary", "bms_conversations"]) await query(`DELETE FROM ${table} WHERE tenant_id = $1`, [f.tenant]);
  }
}));

test("every customer read of the staff adapters passes the branches", () => {
  const read = (path: string) => readFileSync(new URL(`../apps/web/${path}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const calls = (source: string, name: string) => [...source.matchAll(new RegExp(`(?<!function )\\b${name}\\([^;]*;|(?<!function )\\b${name}\\([^\\n]*`, "g"))].map((m) => m[0]);
  for (const [path, names] of [
    ["graphql/bmsCustomers.ts", ["listCustomers", "getCustomer", "customerOrders", "customerOrderDetail"]],
    ["graphql/bmsCustomer360.ts", ["getCustomer360", "getCustomerTimeline", "getCustomerInsights"]],
    ["graphql/bmsInbox.ts", ["getTimeline"]],
    ["lib/bms/tools/catalog.ts", ["listCustomers", "getCustomer", "customerOrderHistory"]],
  ] as const) for (const name of names) {
    const found = calls(read(path), name);
    assert.ok(found.length, `${path}: ${name}`);
    for (const call of found) assert.match(call, /await allowedBranches\(ctx\)|allowedLocationIdsForUser\(/, `${path}: ${call.slice(0, 80)}`);
  }
});
