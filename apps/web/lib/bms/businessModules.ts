// Module display preferences, opt-in server-side module access, and deployment profile.
// Display settings never grant access. Tenants without an explicit entitlement row keep legacy
// behavior; enrolled tenants use both the entitlement and the existing RBAC permission.
import type { PoolClient } from "pg";
import { getClient } from "@/lib/db";
import { insertAuditInTx, type AuditActorInput } from "./audit";
import {
  BUSINESS_MODULES, isBusinessModule,
  normalizeBusinessModules, type BusinessModule,
} from "./businessModuleCatalog";
import { beginTenantTx } from "./tenant";
import { isRetailLocalDeployment } from "./deploymentMode";

export class BusinessModuleAccessError extends Error {
  readonly code = "BUSINESS_MODULE_ACCESS";
  constructor(readonly reason: "MIGRATION_REQUIRED" | "MODULE_IN_USE" | "MODULES_CANNOT_BE_DISABLED" | "MODULE_NOT_ENABLED",
    readonly modules: readonly BusinessModule[] = []) {
    super(reason === "MIGRATION_REQUIRED"
      ? "ติดตั้ง migration 10.179 ก่อนเปิดใช้สิทธิ์โมดูล"
      : reason === "MODULE_IN_USE"
        ? `ต้องเปิดโมดูลที่ร้านมีข้อมูลหรือใช้งานอยู่: ${modules.join(", ")}`
        : reason === "MODULES_CANNOT_BE_DISABLED"
          ? `ปิดโมดูลที่เปิดแล้วไม่ได้: ${modules.join(", ")}`
          : `ร้านนี้ยังไม่ได้เปิดโมดูล: ${modules.join(", ")}`);
  }
}

export type BusinessModuleAccess = {
  available: boolean;
  enforced: boolean;
  modules: BusinessModule[];
};

export type TenantDeploymentProfile = {
  deploymentMode: "ONLINE_CLOUD" | "OFFLINE_LOCAL";
  branchPolicy: "MULTI_BRANCH" | "SINGLE_MAIN";
  branchPolicyEnforced: boolean;
};

export type BusinessModuleState = {
  /** false = the shop never chose; every menu stays as it was. */
  configured: boolean;
  selected: BusinessModule[];
  /** Modules with real data or a live device/channel. They cannot be hidden. */
  inUse: BusinessModule[];
  /** null while not configured. */
  effective: BusinessModule[] | null;
  /** 10.179: a separate server-side module gate; no row means legacy behavior. */
  accessAvailable: boolean;
  accessEnforced: boolean;
  accessModules: BusinessModule[];
  deploymentMode: "ONLINE_CLOUD" | "OFFLINE_LOCAL";
  branchPolicy: "MULTI_BRANCH" | "SINGLE_MAIN";
  branchPolicyEnforced: boolean;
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
  { tables: ["bms_report_subscriptions"], modules: ["INSIGHTS"] },
  { tables: ["bms_report_subscriptions"], modules: ["POS", "ORDERS"] },
  { tables: ["bms_coupons", "bms_followup_rules", "bms_retention_campaigns"], modules: ["CRM"] },
  { tables: ["bms_payroll_employee_rates", "bms_payroll_runs", "bms_payroll_time_entries"], modules: ["PRODUCTION", "POS"] },
  { tables: ["bms_factory_demands"], modules: ["PRODUCTION"] },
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

/** Modules the shop's records need, given the ones that are open or about to be. */
async function usedModulesInTx(client: PoolClient, tenantId: string, open: readonly BusinessModule[]): Promise<Set<string>> {
  const used = new Set((await client.query<{ module: string }>(IN_USE_SQL, [tenantId])).rows.map((row) => row.module));
  const withRows = await tablesWithRowsInTx(client, tenantId);
  for (const { tables, modules } of OWN_DATA) {
    if (tables.some((table) => withRows.has(table))
      && !modules.some((module) => used.has(module) || open.includes(module))) used.add(modules[0]);
  }
  return used;
}

async function readStateInTx(client: PoolClient, tenantId: string): Promise<BusinessModuleState> {
  const saved = await client.query<{ modules: string[] }>(
    `SELECT modules FROM bms_business_module_settings WHERE tenant_id = $1`, [tenantId]);
  const selected = (saved.rows[0]?.modules ?? []).filter(isBusinessModule);
  const used = await usedModulesInTx(client, tenantId, selected);
  const access = await readBusinessModuleAccessInTx(client, tenantId);
  const deployment = await readTenantDeploymentProfileInTx(client, tenantId);
  const accessFields = {
    accessAvailable: access.available,
    accessEnforced: access.enforced,
    accessModules: access.modules,
  };
  const inUse = BUSINESS_MODULES.filter((module) => used.has(module));
  if (!saved.rows[0]) return {
    configured: false, selected: [], inUse, effective: null,
    ...accessFields, ...deployment,
  };
  return {
    configured: true, selected, inUse,
    effective: BUSINESS_MODULES.filter((module) => selected.includes(module) || used.has(module)),
    ...accessFields, ...deployment,
  };
}

async function hasTableInTx(client: PoolClient, table: string): Promise<boolean> {
  const result = await client.query<{ present: boolean }>("SELECT to_regclass($1) IS NOT NULL AS present", [`public.${table}`]);
  return result.rows[0]?.present === true;
}

export async function readBusinessModuleAccessInTx(client: PoolClient, tenantId: string): Promise<BusinessModuleAccess> {
  if (!(await hasTableInTx(client, "bms_tenant_module_entitlements"))) {
    return { available: false, enforced: false, modules: [] };
  }
  const saved = await client.query<{ modules: string[] }>(
    `SELECT modules FROM bms_tenant_module_entitlements WHERE tenant_id = $1`, [tenantId]);
  return {
    available: true,
    enforced: saved.rows.length > 0,
    modules: normalizeBusinessModules(saved.rows[0]?.modules ?? []),
  };
}

export async function readTenantDeploymentProfileInTx(client: PoolClient, tenantId: string): Promise<TenantDeploymentProfile> {
  if (await hasTableInTx(client, "bms_tenant_deployment_profiles")) {
    const saved = await client.query<{ deployment_mode: TenantDeploymentProfile["deploymentMode"];
      branch_policy: TenantDeploymentProfile["branchPolicy"] }>(
      `SELECT deployment_mode, branch_policy FROM bms_tenant_deployment_profiles WHERE tenant_id = $1`, [tenantId]);
    if (saved.rows[0]) return {
      deploymentMode: saved.rows[0].deployment_mode,
      branchPolicy: saved.rows[0].branch_policy,
      branchPolicyEnforced: saved.rows[0].deployment_mode === "OFFLINE_LOCAL" && saved.rows[0].branch_policy === "SINGLE_MAIN",
    };
  }
  return isRetailLocalDeployment()
    ? { deploymentMode: "OFFLINE_LOCAL", branchPolicy: "SINGLE_MAIN", branchPolicyEnforced: false }
    : { deploymentMode: "ONLINE_CLOUD", branchPolicy: "MULTI_BRANCH", branchPolicyEnforced: false };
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

export async function getBusinessModuleAccess(tenantId: string): Promise<BusinessModuleAccess> {
  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId);
    const access = await readBusinessModuleAccessInTx(client, tenantId);
    await client.query("COMMIT");
    return access;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

/** A missing 10.179 table/row means the tenant remains on legacy behavior. */
export async function isBusinessModuleAccessAllowedInTx(
  client: PoolClient, tenantId: string, required: readonly BusinessModule[],
): Promise<boolean> {
  if (!required.length) return true;
  const access = await readBusinessModuleAccessInTx(client, tenantId);
  return !access.enforced || required.some((module) => access.modules.includes(module));
}

export async function isBusinessModuleAccessAllowed(
  tenantId: string, required: readonly BusinessModule[],
): Promise<boolean> {
  if (!required.length) return true;
  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId);
    const allowed = await isBusinessModuleAccessAllowedInTx(client, tenantId, required);
    await client.query("COMMIT");
    return allowed;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

export async function assertBusinessModuleEnabledInTx(
  client: PoolClient, tenantId: string, module: BusinessModule,
): Promise<void> {
  if (!(await isBusinessModuleAccessAllowedInTx(client, tenantId, [module]))) {
    throw new BusinessModuleAccessError("MODULE_NOT_ENABLED", [module]);
  }
}

export async function setBusinessModuleAccess(
  tenantId: string, modules: readonly string[], actor: AuditActorInput & { actorUserId: string },
): Promise<BusinessModuleState> {
  const wanted = normalizeBusinessModules(modules);
  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId, { editorId: actor.actorUserId });
    const tenant = await client.query(`SELECT 1 FROM bms_tenants WHERE id = $1 FOR UPDATE`, [tenantId]);
    if (!tenant.rowCount) throw new Error("ไม่พบร้าน");
    const access = await readBusinessModuleAccessInTx(client, tenantId);
    if (!access.available) throw new BusinessModuleAccessError("MIGRATION_REQUIRED");
    const before = await readStateInTx(client, tenantId);
    // Decide from the records and the modules asked for, not from `inUse`: that list leaves out a
    // menu the shop chose to show, and names ORDERS for records that POS alone would keep open.
    const used = await usedModulesInTx(client, tenantId, wanted);
    const missingInUse = BUSINESS_MODULES.filter((module) => used.has(module) && !wanted.includes(module));
    if (missingInUse.length) throw new BusinessModuleAccessError("MODULE_IN_USE", missingInUse);
    const missingPreviouslyEnabled = access.modules.filter((module) => !wanted.includes(module));
    if (access.enforced && missingPreviouslyEnabled.length) {
      throw new BusinessModuleAccessError("MODULES_CANNOT_BE_DISABLED", missingPreviouslyEnabled);
    }
    await client.query(
      `INSERT INTO bms_tenant_module_entitlements (tenant_id, modules, created_by, updated_by)
       VALUES ($1, $2::text[], $3::uuid, $3::uuid)
       ON CONFLICT (tenant_id) DO UPDATE SET
         modules = EXCLUDED.modules, updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [tenantId, wanted, actor.actorUserId]);
    await insertAuditInTx(client, {
      tenantId, actor: actor.actor, actorKind: "STAFF", actorUserId: actor.actorUserId,
      action: "store.business_module_entitlements", target: tenantId, targetKind: "STORE_PROFILE",
      source: "BUSINESS_MODULE_SERVICE",
      meta: { before: access.enforced ? access.modules : null, after: wanted },
    });
    const after = await readStateInTx(client, tenantId);
    await client.query("COMMIT");
    return after;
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
