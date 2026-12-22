import { getClient } from "@/lib/db";
import type { QueryResultRow } from "pg";
import { beginTenantTx } from "./tenant";

/** Run one tenant-owned read under the same RLS context as service writes. */
export async function queryInTenantTx<T extends QueryResultRow = QueryResultRow>(
  tenantId: string, sql: string, params: unknown[] = [],
) {
  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId);
    const result = await client.query<T>(sql, params);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
