// Which modules a shop chose to see, plus which ones it already uses.
//
// Presentation only. Nothing here is read by a stock, order, payment or permission path, and a
// module that already holds data is always reported as effective, so choosing "stock only"
// cannot hide work a shop is in the middle of.
import type { PoolClient } from "pg";
import { getClient } from "@/lib/db";
import { insertAuditInTx, type AuditActorInput } from "./audit";
import { BUSINESS_MODULES, isBusinessModule, normalizeBusinessModules, type BusinessModule } from "./businessModuleCatalog";
import { beginTenantTx } from "./tenant";

export type BusinessModuleState = {
  /** false = the shop never chose; every menu stays as it was. */
  configured: boolean;
  selected: BusinessModule[];
  /** Modules with real data or a live device/channel. They cannot be hidden. */
  inUse: BusinessModule[];
  /** null while not configured. */
  effective: BusinessModule[] | null;
};

// A Retail Local install is provisioned with one POS device nobody has opened yet, so a device
// counts only once it has contacted the server.
const IN_USE_SQL = `
  SELECT 'PROCUREMENT' AS module WHERE EXISTS (SELECT 1 FROM bms_purchase_orders WHERE tenant_id = $1)
     OR EXISTS (SELECT 1 FROM bms_branch_requisitions WHERE tenant_id = $1)
     OR EXISTS (SELECT 1 FROM bms_fish_intakes WHERE tenant_id = $1)
  UNION ALL SELECT 'POS' WHERE EXISTS (SELECT 1 FROM bms_pos_devices WHERE tenant_id = $1 AND last_seen_at IS NOT NULL)
     OR EXISTS (SELECT 1 FROM bms_pos_shifts WHERE tenant_id = $1)
     OR EXISTS (SELECT 1 FROM bms_orders WHERE tenant_id = $1 AND channel = 'pos')
  UNION ALL SELECT 'ORDERS' WHERE EXISTS (SELECT 1 FROM bms_orders WHERE tenant_id = $1 AND channel <> 'pos')
     OR EXISTS (SELECT 1 FROM bms_sales_quotations WHERE tenant_id = $1)
  UNION ALL SELECT 'CRM' WHERE EXISTS (SELECT 1 FROM bms_customers WHERE tenant_id = $1)
     OR EXISTS (SELECT 1 FROM bms_conversations WHERE tenant_id = $1)
     OR EXISTS (SELECT 1 FROM bms_tenant_channels WHERE tenant_id = $1 AND active AND access_token IS NOT NULL)
  UNION ALL SELECT 'PRODUCTION' WHERE EXISTS (SELECT 1 FROM bms_operation_production WHERE tenant_id = $1)
     OR EXISTS (SELECT 1 FROM bms_operation_templates WHERE tenant_id = $1)`;

async function readStateInTx(client: PoolClient, tenantId: string): Promise<BusinessModuleState> {
  const saved = await client.query<{ modules: string[] }>(
    `SELECT modules FROM bms_business_module_settings WHERE tenant_id = $1`, [tenantId]);
  const used = new Set((await client.query<{ module: string }>(IN_USE_SQL, [tenantId])).rows.map((row) => row.module));
  const inUse = BUSINESS_MODULES.filter((module) => used.has(module));
  if (!saved.rows[0]) return { configured: false, selected: [], inUse, effective: null };
  const selected = saved.rows[0].modules.filter(isBusinessModule);
  return {
    configured: true, selected, inUse,
    effective: BUSINESS_MODULES.filter((module) => selected.includes(module) || used.has(module)),
  };
}

export async function getBusinessModules(tenantId: string): Promise<BusinessModuleState> {
  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId);
    const state = await readStateInTx(client, tenantId);
    await client.query("COMMIT");
    return state;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

/** `modules: null` forgets the choice and gives the shop the full menu again. */
export async function setBusinessModules(
  tenantId: string,
  modules: readonly string[] | null,
  actor: AuditActorInput,
): Promise<BusinessModuleState> {
  const wanted = modules === null ? null : normalizeBusinessModules(modules);
  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId, actor.actorUserId ? { editorId: actor.actorUserId } : undefined);
    const tenant = await client.query(`SELECT 1 FROM bms_tenants WHERE id = $1 FOR UPDATE`, [tenantId]);
    if (!tenant.rowCount) throw new Error("ไม่พบร้าน");
    const before = await readStateInTx(client, tenantId);
    if (wanted === null) {
      await client.query(`DELETE FROM bms_business_module_settings WHERE tenant_id = $1`, [tenantId]);
    } else {
      await client.query(
        `INSERT INTO bms_business_module_settings (tenant_id, modules, updated_by)
         VALUES ($1, $2::text[], $3)
         ON CONFLICT (tenant_id) DO UPDATE SET
           modules = EXCLUDED.modules, updated_by = EXCLUDED.updated_by, updated_at = now()`,
        [tenantId, wanted, actor.actorUserId ?? null]);
    }
    const after = await readStateInTx(client, tenantId);
    await insertAuditInTx(client, {
      tenantId, actor: actor.actor, actorKind: "STAFF", actorUserId: actor.actorUserId ?? null,
      action: "store.business_modules", target: tenantId, targetKind: "STORE_PROFILE",
      source: "BUSINESS_MODULE_SERVICE",
      meta: { before: before.configured ? before.selected : null, after: after.configured ? after.selected : null },
    });
    await client.query("COMMIT");
    return after;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
