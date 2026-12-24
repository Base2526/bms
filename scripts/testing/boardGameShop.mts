/** One throwaway board-game cafe for database contracts. It only ever writes to its own tenant. */
import { randomUUID } from "node:crypto";
import { query } from "../../apps/web/lib/db.ts";

const id = async (sql: string, params: unknown[]) => (await query<{ id: string }>(sql, params)).rows[0].id;

export async function makeBoardGameShop(tag: string, tableCount = 3) {
  const stamp = randomUUID().slice(0, 8);
  const tenantId = await id("INSERT INTO bms_tenants (name, slug) VALUES ($1,$2) RETURNING id",
    [`FAKE ${tag}`, `fake-${tag}-${stamp}`]);
  const locationId = await id(`INSERT INTO bms_locations (tenant_id, code, name, branch_code)
    VALUES ($1,'MAIN',$2,'00000') RETURNING id`, [tenantId, `FAKE ${tag} branch`]);
  await query(`INSERT INTO bms_store_profile (tenant_id, business_archetype, timezone)
    VALUES ($1,'board_game_cafe','Asia/Bangkok')`, [tenantId]);
  const email = `fake-${tag}-${stamp}@example.invalid`;
  const staffId = await id(`INSERT INTO users (name, username, email, role, role_id, tenant_id, password_hash, fake_test)
    SELECT $2, $3, $3, 'Administrator', r.id, $1, 'x', TRUE FROM roles r WHERE r.name = 'Administrator' LIMIT 1
    RETURNING id`, [tenantId, `FAKE ${tag} staff`, email]);
  const deviceId = await id(`INSERT INTO bms_pos_devices (tenant_id, location_id, code, name)
    VALUES ($1,$2,'POS-1',$3) RETURNING id`, [tenantId, locationId, `FAKE ${tag} device`]);
  const shiftId = await id(`INSERT INTO bms_pos_shifts (tenant_id, location_id, device_id, opened_by, opening_float)
    VALUES ($1,$2,$3,$4,0) RETURNING id`, [tenantId, locationId, deviceId, staffId]);
  const areaId = await id(`INSERT INTO bms_board_game_areas (tenant_id, location_id, name)
    VALUES ($1,$2,$3) RETURNING id`, [tenantId, locationId, `FAKE ${tag} zone`]);
  const tables: string[] = [];
  for (let n = 1; n <= tableCount; n += 1) {
    tables.push(await id(`INSERT INTO bms_board_game_tables (tenant_id, location_id, area_id, code, name, seats)
      VALUES ($1,$2,$3,$4,$5,6) RETURNING id`, [tenantId, locationId, areaId, `FAKE-T${n}`, `FAKE ${tag} T${n}`]));
  }
  const rateId = await id(`INSERT INTO bms_board_game_time_rates
      (tenant_id, code, name, customer_type, price_per_hour, minimum_minutes, rounding_minutes, grace_minutes)
    VALUES ($1,'FAKE_GENERAL',$2,'GENERAL',60,60,60,0) RETURNING id`, [tenantId, `FAKE ${tag} rate`]);
  let n = 0;
  return {
    tenantId, locationId, staffId, deviceId, shiftId, tables, rateId,
    key: (label: string) => `fake-${tag}-${label}-${stamp}-${++n}`,
    players: (count: number) => Array.from({ length: count }, (_, index) => ({
      rateId, displayName: `FAKE player ${index + 1}`, participantType: "GENERAL" as const, billingGroupNo: 1,
    })),
  };
}
export type BoardGameShop = Awaited<ReturnType<typeof makeBoardGameShop>>;

/** Children first; the last delete proves nothing of the shop is left behind. */
export async function removeBoardGameShop(tenantId: string) {
  await query("UPDATE bms_board_game_waitlist SET deposit_payment_id = NULL WHERE tenant_id = $1", [tenantId]);
  await query(`UPDATE bms_orders SET board_game_session_id = NULL, board_game_billing_group_id = NULL
    WHERE tenant_id = $1`, [tenantId]);
  await query("UPDATE bms_board_game_member_passes SET renewal_id = NULL WHERE tenant_id = $1", [tenantId]);
  for (const table of [
    "bms_board_game_pass_renewal_runs", "bms_board_game_pass_renewals", "bms_store_credit_ledger",
    "bms_board_game_reservation_deposit_applications", "bms_payments", "bms_store_credits",
    "bms_board_game_pass_ledger", "bms_board_game_member_passes", "bms_board_game_pass_plans",
    "bms_board_game_waitlist", "bms_board_game_session_participants", "bms_board_game_billing_groups",
    "bms_board_game_sessions", "bms_board_game_seatings", "bms_orders", "bms_board_game_tables", "bms_board_game_areas",
    "bms_board_game_time_rates", "bms_board_game_idempotency_results", "bms_pos_shifts", "bms_pos_devices",
    "bms_customers", "bms_store_profile", "bms_locations", "bms_audit_log", "users",
  ]) await query(`DELETE FROM ${table} WHERE tenant_id = $1`, [tenantId]);
  await query("DELETE FROM bms_tenants WHERE id = $1", [tenantId]);
}
