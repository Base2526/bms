// Which products stand for "one person" in a buffet (10.178). A head carries a price but no ingredients, so
// selling one as an ordinary dish would leave the guest out of the round and its cost out of the report.
import type { PoolClient } from "pg";
import { getClient } from "@/lib/db";
import { beginTenantTx } from "./tenant";

async function read(c: PoolClient, tenantId: string): Promise<Set<string>> {
  // Web can run before 10.178 is applied; the ordinary restaurant POS must not notice.
  if (!(await c.query<{ present: boolean }>("SELECT to_regclass('bms_buffet_requests') IS NOT NULL AS present")).rows[0]?.present) return new Set();
  const rows = await c.query<{ sku: string }>(
    // Products made by "create price per head" are heads for good; a product the shop already had
    // is one only while a package on sale uses it.
    `SELECT result->>'sku' AS sku FROM bms_buffet_requests WHERE tenant_id=$1 AND action='head.create' AND result->>'sku' IS NOT NULL
     UNION
     SELECT tier->>'sku' FROM bms_buffet_packages p
       JOIN bms_buffet_package_versions v ON v.tenant_id=p.tenant_id AND v.package_id=p.id AND v.version=p.current_version
       CROSS JOIN LATERAL jsonb_array_elements(v.definition->'tiers') tier
      WHERE p.tenant_id=$1 AND p.status='ACTIVE'`, [tenantId]);
  return new Set(rows.rows.map(r => r.sku));
}

/** Pass the client of an open tenant transaction, or none to read in a transaction of its own. */
export async function buffetHeadSkus(tenantId: string, client?: PoolClient): Promise<Set<string>> {
  if (client) return read(client, tenantId);
  const c = await getClient();
  try {
    await beginTenantTx(c, tenantId);
    const skus = await read(c, tenantId);
    await c.query("COMMIT");
    return skus;
  } catch (error) { try { await c.query("ROLLBACK"); } catch {} throw error; } finally { c.release(); }
}
