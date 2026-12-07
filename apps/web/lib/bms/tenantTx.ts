// =============================================================
// runInTenantTransaction — `runInTransaction` with RLS actually enforced.
// -------------------------------------------------------------
// `lib/db.runInTransaction` only sets the revision GUCs, so its work runs as the pool login role
// with no `bms.tenant_id`: the tenant policies fall back to "any tenant" and a missed WHERE writes
// across shops. This wrapper opens the same transaction through beginTenantTx (SET LOCAL ROLE
// bms_app + tenant GUC + editor/revision GUCs) and keeps the `{ revisionId, result }` shape.
// =============================================================

import { randomUUID } from "crypto";
import type { PoolClient } from "pg";
import { getClient } from "@/lib/db";
import { beginTenantTx } from "./tenant";

export async function runInTenantTransaction<T>(
  tenantId: string,
  editorId: string | number | null,
  work: (client: PoolClient, ctx: { revisionId: string }) => Promise<T>,
): Promise<{ revisionId: string; result: T }> {
  const client = await getClient();
  const revisionId = randomUUID();
  try {
    await beginTenantTx(client, tenantId, { editorId, revisionId });
    const result = await work(client, { revisionId });
    await client.query("COMMIT");
    return { revisionId, result };
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch {}
    throw error;
  } finally {
    client.release();
  }
}
