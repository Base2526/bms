// Planner actual-sales baseline against a real schema (throwaway DB only).
// Run: node scripts/run-contract-tests.mjs db restaurant-planning-baseline
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { getClient, query } from "../apps/web/lib/db.ts";
import { restaurantPlanningBaseline } from "../apps/web/lib/bms/restaurantPlanningBaseline.ts";

async function cleanup(tenant: string) {
  const client = await getClient();
  try {
    await client.query("BEGIN");
    for (const table of ["bms_order_items", "bms_orders", "bms_inventory", "bms_product_variants", "bms_products", "bms_restaurant_checks", "bms_pos_shifts", "bms_pos_devices",
      "bms_restaurant_tables", "bms_restaurant_areas", "bms_user_allowed_locations", "bms_store_profile", "bms_audit_log", "users", "bms_locations"])
      await client.query(`DELETE FROM ${table} WHERE tenant_id=$1`, [tenant]);
    await client.query("DELETE FROM bms_tenants WHERE id=$1", [tenant]);
    await client.query("COMMIT");
  } catch (error) { await client.query("ROLLBACK"); throw error; }
  finally { client.release(); }
}

test("baseline reads paid sales, cost, dine-in checks and seats per allowed branch", async () => {
  assert.ok(["localhost", "127.0.0.1", "::1"].includes(process.env.POSTGRES_HOST ?? ""));
  assert.match(process.env.POSTGRES_DB ?? "", /(?:^|_)(?:test|fixture|qa)(?:_|$)/);
  const tag = randomUUID().slice(0, 8);
  const tenant = (await query<{ id: string }>(`INSERT INTO bms_tenants(name,slug) VALUES ($1,$2) RETURNING id`,
    [`FAKE baseline ${tag}`, `fake-baseline-${tag}`])).rows[0].id;
  try {
    await query(`INSERT INTO bms_store_profile(tenant_id,business_archetype,timezone) VALUES ($1,'restaurant','Asia/Bangkok')`, [tenant]);
    const main = (await query<{ id: string }>(`INSERT INTO bms_locations(tenant_id,code,name,branch_code) VALUES ($1,'A-MAIN',$2,'00000') RETURNING id`,
      [tenant, `FAKE main ${tag}`])).rows[0].id;
    const second = (await query<{ id: string }>(`INSERT INTO bms_locations(tenant_id,code,name,branch_code,is_head_office) VALUES ($1,'B-TWO',$2,'00002',FALSE) RETURNING id`,
      [tenant, `FAKE second ${tag}`])).rows[0].id;
    const user = async (name: string) => (await query<{ id: string }>(`INSERT INTO users(name,username,email,role,role_id,tenant_id,password_hash,fake_test)
      SELECT $2,$2,$2,'Administrator',id,$1,'x',TRUE FROM roles WHERE name='Administrator' ORDER BY id LIMIT 1 RETURNING id`,
      [tenant, `${name}-${tag}@example.invalid`])).rows[0].id;
    const owner = await user("owner"), restricted = await user("restricted");
    await query(`INSERT INTO bms_user_allowed_locations(tenant_id,user_id,location_id) VALUES ($1,$2,$3)`, [tenant, restricted, second]);

    // Seats: 4 + 2 count; a blocked 6-seat table and an inactive 8-seat table do not.
    const area = (await query<{ id: string }>(`INSERT INTO bms_restaurant_areas(tenant_id,location_id,name) VALUES ($1,$2,'Hall') RETURNING id`, [tenant, main])).rows[0].id;
    const tables: string[] = [];
    for (const [code, seats, active, blocked] of [["T1", 4, true, false], ["T2", 2, true, false], ["T3", 6, true, true], ["T4", 8, false, false]] as const)
      tables.push((await query<{ id: string }>(`INSERT INTO bms_restaurant_tables(tenant_id,location_id,area_id,code,name,seats,active,blocked)
        VALUES ($1,$2,$3,$4,$4,$5,$6,$7) RETURNING id`, [tenant, main, area, code, seats, active, blocked])).rows[0].id);
    const device = (await query<{ id: string }>(`INSERT INTO bms_pos_devices(tenant_id,location_id,code,name) VALUES ($1,$2,'BASE',$3) RETURNING id`,
      [tenant, main, `FAKE ${tag}`])).rows[0].id;
    const shift = (await query<{ id: string }>(`INSERT INTO bms_pos_shifts(tenant_id,location_id,device_id,opened_by,opening_float) VALUES ($1,$2,$3,$4,0) RETURNING id`,
      [tenant, main, device, owner])).rows[0].id;
    // Two paid dine-in checks (60 and 90 minutes, 2 and 4 guests), one cancelled check that must not count.
    for (const [status, guests, opened, minutes, table] of [["PAID", 2, "2026-11-03T12:00:00+07:00", 60, tables[0]],
      ["PAID", 4, "2026-11-04T18:00:00+07:00", 90, tables[1]], ["CANCELLED", 9, "2026-11-04T19:00:00+07:00", 10, tables[0]]] as const)
      await query(`INSERT INTO bms_restaurant_checks(tenant_id,location_id,table_id,pos_device_id,pos_shift_id,opened_by,guest_count,status,opened_at,closed_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::timestamptz,$9::timestamptz + make_interval(mins => $10))`,
        [tenant, main, table, device, shift, owner, guests, status, opened, minutes]);

    // Paid orders on two local days (one at 00:30 local on 2026-11-05 = previous UTC day), a cancelled
    // order and an order after the range; only the first two count. Cost snapshots: 100 + 200.
    await query(`INSERT INTO bms_products(tenant_id,sku,name,price) VALUES ($1,'FAKE-SKU','FAKE dish',100)`, [tenant]);
    await query(`INSERT INTO bms_inventory(tenant_id,location_id,product_sku,size) VALUES ($1,$2,'FAKE-SKU','-')`, [tenant, main]);
    const order = async (status: string, total: string, paidAt: string, cost: string) => {
      const id = (await query<{ id: string }>(`INSERT INTO bms_orders(tenant_id,location_id,channel,status,total_amount,paid_at,created_at)
        VALUES ($1,$2,'pos',$3,$4,$5::timestamptz,$5::timestamptz) RETURNING id`, [tenant, main, status, total, paidAt])).rows[0].id;
      await query(`INSERT INTO bms_order_items(tenant_id,location_id,order_id,product_sku,size,qty,unit_price,receipt_unit_price,line_amount,cost_amount_snapshot)
        VALUES ($1,$2,$3,'FAKE-SKU','-',1,$4,$4,$4,$5)`, [tenant, main, id, total, cost]);
    };
    await order("COMPLETED", "300.00", "2026-11-03T13:00:00+07:00", "100.00");
    await order("PAID", "500.00", "2026-11-05T00:30:00+07:00", "200.00");
    await order("CANCELLED", "999.00", "2026-11-05T12:00:00+07:00", "1.00");
    await order("COMPLETED", "777.00", "2026-11-08T00:30:00+07:00", "1.00");

    const all = await restaurantPlanningBaseline(tenant, owner, { fromDate: "2026-11-01", toDate: "2026-11-07" });
    assert.equal(all.branchScope, "ALL");
    assert.equal(all.periodDays, 7);
    assert.equal(all.truncated, false);
    assert.deepEqual(all.branches.map(b => b.code), ["A-MAIN", "B-TWO"]);
    const m = all.branches[0];
    assert.deepEqual({ orders: m.orders, salesDays: m.salesDays, netRevenue: m.netRevenue, costOfSales: m.costOfSales, costComplete: m.costComplete,
      paidChecks: m.paidChecks, guests: m.guests, avgTableMinutes: m.avgTableMinutes, activeSeats: m.activeSeats },
      { orders: 2, salesDays: 2, netRevenue: "800.00", costOfSales: "300.00", costComplete: true,
        paidChecks: 2, guests: 6, avgTableMinutes: 75, activeSeats: 6 });
    assert.equal(m.suggestion.averageTicket, "400.00");
    assert.equal(m.suggestion.transactionsPerDay, 1);
    assert.equal(m.suggestion.variableCostPercent, "37.50");
    assert.equal(m.suggestion.seats, 6);
    assert.equal(m.suggestion.averageDiningMinutes, 75);
    assert.equal(m.suggestion.guestsPerTransaction, "3.00");
    assert.deepEqual(m.suggestion.reasons, []);
    const empty = all.branches[1];
    assert.equal(empty.orders, 0);
    assert.equal(empty.netRevenue, "0.00");
    assert.deepEqual(empty.suggestion.reasons, ["NO_ACTIVE_TABLES", "NO_DINE_IN_CHECKS", "NO_PAID_SALES_IN_PERIOD"]);

    const limited = await restaurantPlanningBaseline(tenant, restricted, { fromDate: "2026-11-01", toDate: "2026-11-07" });
    assert.equal(limited.branchScope, "RESTRICTED");
    assert.deepEqual(limited.branches.map(b => b.locationId), [second]);

    await assert.rejects(() => restaurantPlanningBaseline(tenant, owner, { fromDate: "2026-11-01", toDate: "2026-11-03" }), /RESTAURANT_BASELINE_INVALID_RANGE/);
    await assert.rejects(() => restaurantPlanningBaseline(tenant, owner, { fromDate: "2025-01-01", toDate: "2026-11-03" }), /RESTAURANT_BASELINE_INVALID_RANGE/);
  } finally {
    await cleanup(tenant);
  }
});
