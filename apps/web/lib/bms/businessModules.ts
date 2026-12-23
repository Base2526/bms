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

/**
 * Work with its own data behind a menu that opens with any of `modules`. It keeps that menu by
 * marking the first module as in use, but only when none of them is on already: a shop with
 * payroll and a register is not told that it uses production.
 */
const OWN_DATA: readonly { tables: readonly string[]; modules: readonly BusinessModule[] }[] = [
  { tables: ["bms_suppliers"], modules: ["PROCUREMENT"] },
  { tables: ["bms_inventory_policies", "bms_inventory_location_policies"], modules: ["INSIGHTS"] },
  { tables: ["bms_restaurant_tables", "bms_restaurant_launch_plans", "bms_buffet_packages", "bms_board_game_titles", "bms_clinic_patients"], modules: ["POS"] },
  { tables: ["bms_delivery_integrations"], modules: ["ORDERS"] },
  { tables: ["bms_coupons", "bms_followup_rules", "bms_retention_campaigns"], modules: ["CRM"] },
  { tables: ["bms_payroll_employee_rates", "bms_payroll_runs", "bms_payroll_time_entries"], modules: ["PRODUCTION", "POS"] },
  { tables: ["bms_product_promotions", "bms_commission_rules", "bms_ar_accounts", "bms_bank_accounts"], modules: ["ORDERS", "POS"] },
  { tables: ["bms_expense_documents"], modules: ["PROCUREMENT", "POS", "ORDERS"] },
];

async function tablesWithRowsInTx(client: PoolClient, tenantId: string): Promise<Set<string>> {
  // Flag-off features (clinic, bank reconciliation) may not have their migration yet.
  const present = await client.query<{ name: string }>(
    `SELECT name FROM unnest($1::text[]) AS name WHERE to_regclass(name) IS NOT NULL`, [OWN_DATA.flatMap((entry) => entry.tables)]);
  if (!present.rowCount) return new Set();
  const found = await client.query<{ name: string }>(
    present.rows.map(({ name }) => `SELECT '${name}' AS name WHERE EXISTS (SELECT 1 FROM ${name} WHERE tenant_id = $1)`).join(" UNION ALL "),
    [tenantId]);
  return new Set(found.rows.map((row) => row.name));
}

async function readStateInTx(client: PoolClient, tenantId: string): Promise<BusinessModuleState> {
  const saved = await client.query<{ modules: string[] }>(
    `SELECT modules FROM bms_business_module_settings WHERE tenant_id = $1`, [tenantId]);
  const used = new Set((await client.query<{ module: string }>(IN_USE_SQL, [tenantId])).rows.map((row) => row.module));
  const selected = (saved.rows[0]?.modules ?? []).filter(isBusinessModule);
  const withRows = await tablesWithRowsInTx(client, tenantId);
  for (const { tables, modules } of OWN_DATA) {
    if (tables.some((table) => withRows.has(table))
      && !modules.some((module) => used.has(module) || selected.includes(module))) used.add(modules[0]);
  }
  const inUse = BUSINESS_MODULES.filter((module) => used.has(module));
  if (!saved.rows[0]) return { configured: false, selected: [], inUse, effective: null };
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
