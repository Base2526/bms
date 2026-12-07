// =============================================================
// Public routes that take a tenant id from the URL must prove the shop exists and is active
// before doing any work for it. Otherwise an arbitrary id runs the AI pipeline (spending AI
// budget nobody owns), fills rate-limit and dedupe keys, and only fails later at a foreign key.
// =============================================================

import { query } from "@/lib/db";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Cheap shape check, safe to run before any rate-limit key or database read. */
export function isTenantIdShape(value: string | null | undefined): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

export async function isActiveTenantId(tenantId: string | null | undefined): Promise<boolean> {
  if (!isTenantIdShape(tenantId)) return false;
  const res = await query<{ active: boolean }>(
    `SELECT active FROM bms_tenants WHERE id = $1 LIMIT 1`,
    [tenantId]
  );
  return res.rows[0]?.active === true;
}
