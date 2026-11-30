import type { PoolClient } from "pg";

// Both shift transitions and kiosk submissions take this transaction lock. A
// collision only serializes unrelated branches; it cannot grant readiness.
export async function lockKioskShiftReadinessInTx(client: PoolClient, tenantId: string, locationId: string) {
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 9146))", [`${tenantId}:${locationId}`]);
}

export async function kioskOpenShiftCountInTx(client: PoolClient, tenantId: string, locationId: string) {
  const result = await client.query<{ count: string }>(
    `SELECT count(*)::text AS count FROM bms_pos_shifts
      WHERE tenant_id = $1 AND location_id = $2 AND status = 'OPEN'`,
    [tenantId, locationId]
  );
  return Number(result.rows[0]?.count ?? 0);
}
