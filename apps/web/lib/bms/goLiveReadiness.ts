import { getClient } from "@/lib/db";
import { beginTenantTx } from "./tenant";

export type ReadinessStatus = "PASS" | "ACTION_REQUIRED" | "UNKNOWN";
export type ReadinessCheck = {
  code: string;
  status: ReadinessStatus;
  source: string;
  checkedAt: string;
  detail: string;
  href: string;
};

type CheckDefinition = {
  code: string;
  permission: string;
  source: string;
  href: string;
  sql: string;
  ready: (row: Record<string, unknown>) => boolean;
  detail: (row: Record<string, unknown>) => string;
};

const checks: CheckDefinition[] = [
  {
    code: "SHOP_BRANCH", permission: "", source: "bms_store_profile, bms_locations", href: "/admin/settings",
    sql: `SELECT EXISTS(SELECT 1 FROM bms_store_profile p JOIN bms_tenants t ON t.id=p.tenant_id
            WHERE p.tenant_id=$1 AND NULLIF(trim(t.name),'') IS NOT NULL
              AND p.country IS NOT NULL AND p.currency IS NOT NULL
              AND (p.business_hours IS NOT NULL OR p.phone IS NOT NULL OR p.contact_email IS NOT NULL)) AS profile_ok,
                 (SELECT count(*)::int FROM bms_locations WHERE tenant_id=$1 AND active) AS branches`,
    ready: r => r.profile_ok === true && Number(r.branches) > 0,
    detail: r => `profile=${Boolean(r.profile_ok)}; active_branches=${Number(r.branches)}`,
  },
  {
    code: "PAYMENT_METHOD", permission: "payment.view", source: "bms_store_profile.payment_accounts", href: "/admin/settings",
    sql: `SELECT EXISTS(SELECT 1 FROM bms_store_profile p, jsonb_array_elements(p.payment_accounts) a
            WHERE p.tenant_id=$1 AND a->>'type' IN ('BANK','PROMPTPAY')
              AND (NULLIF(a->>'accountNo','') IS NOT NULL OR NULLIF(a->>'promptpayId','') IS NOT NULL)) AS ready`,
    ready: r => r.ready === true,
    detail: r => `configured_receiving_method=${Boolean(r.ready)}`,
  },
  {
    code: "CATALOG", permission: "product.view", source: "bms_products, bms_product_packs", href: "/admin/products",
    sql: `SELECT count(*)::int AS total,
                 count(*) FILTER (WHERE NOT p.active)::int AS drafts,
                 count(*) FILTER (WHERE p.active AND p.price >= 0 AND EXISTS (
                   SELECT 1 FROM bms_product_packs k WHERE k.tenant_id=p.tenant_id AND k.product_sku=p.sku AND k.is_base AND k.active
                 ) AND NOT (p.selling_price_unset AND p.price=0
                   AND EXISTS (SELECT 1 FROM bms_product_sales_surfaces s WHERE s.tenant_id=p.tenant_id AND s.product_sku=p.sku AND s.enabled)
                   AND NOT EXISTS (SELECT 1 FROM bms_product_packs k WHERE k.tenant_id=p.tenant_id AND k.product_sku=p.sku AND k.is_base AND k.active AND k.price > 0)
                 ))::int AS ready,
                 count(*) FILTER (WHERE p.active AND (p.barcode IS NULL OR p.barcode=''))::int AS missing_barcode
            FROM bms_products p WHERE p.tenant_id=$1`,
    ready: r => Number(r.ready) > 0 && Number(r.total) === Number(r.ready),
    detail: r => `total=${Number(r.total)}; drafts=${Number(r.drafts)}; ready=${Number(r.ready)}; missing_barcode=${Number(r.missing_barcode)}`,
  },
  {
    code: "POS_CASHIER", permission: "pos.device.manage", source: "bms_pos_devices, bms_role_permissions", href: "/admin/pos-devices",
    sql: `SELECT EXISTS(SELECT 1 FROM bms_pos_devices d JOIN bms_locations l ON l.tenant_id=d.tenant_id AND l.id=d.location_id
            WHERE d.tenant_id=$1 AND d.active AND l.active AND d.token_hash IS NOT NULL) AS device_ready,
                 EXISTS(SELECT 1 FROM bms_role_permissions rp WHERE rp.tenant_id=$1 AND rp.permission='pos.sell') AS cashier_role_ready`,
    ready: r => r.device_ready === true && r.cashier_role_ready === true,
    detail: r => `paired_device=${Boolean(r.device_ready)}; cashier_role=${Boolean(r.cashier_role_ready)}`,
  },
  {
    code: "CHAT_CHANNEL", permission: "", source: "bms_tenant_channels", href: "/admin/settings",
    sql: `SELECT EXISTS(SELECT 1 FROM bms_tenant_channels c WHERE c.tenant_id=$1 AND c.active
            AND (c.channel='web' OR (c.access_token IS NOT NULL AND c.status='connected'))) AS ready`,
    ready: r => r.ready === true,
    detail: r => `active_usable_channel=${Boolean(r.ready)}`,
  },
  {
    code: "OPENING_STOCK", permission: "inventory.count", source: "bms_stock_counts, bms_stock_movements", href: "/admin/stock-counts",
    sql: `SELECT EXISTS(SELECT 1 FROM bms_stock_counts c WHERE c.tenant_id=$1 AND c.status='APPLIED') AS counted,
                 EXISTS(SELECT 1 FROM bms_stock_movements m WHERE m.tenant_id=$1 AND m.type='STOCK_IN'
                   AND m.location_id IN (SELECT id FROM bms_locations WHERE tenant_id=$1 AND active)) AS received`,
    ready: r => r.counted === true || r.received === true,
    detail: r => `applied_count=${Boolean(r.counted)}; stock_receipt=${Boolean(r.received)}`,
  },
];

export async function getGoLiveReadiness(tenantId: string, permissions: ReadonlySet<string>): Promise<ReadinessCheck[]> {
  const checkedAt = new Date().toISOString();
  return Promise.all(checks.map(async check => {
    const base = { code: check.code, source: check.source, href: check.href, checkedAt };
    if (check.permission && !permissions.has(check.permission)) {
      return { ...base, status: "UNKNOWN" as const, detail: "PERMISSION_REQUIRED" };
    }
    let client: Awaited<ReturnType<typeof getClient>> | null = null;
    try {
      client = await getClient();
      await beginTenantTx(client, tenantId);
      const result = await client.query<Record<string, unknown>>(check.sql, [tenantId]);
      await client.query("COMMIT");
      const row = result.rows[0];
      if (!row) return { ...base, status: "UNKNOWN" as const, detail: "NO_RESULT" };
      return { ...base, status: check.ready(row) ? "PASS" as const : "ACTION_REQUIRED" as const, detail: check.detail(row) };
    } catch {
      if (client) try { await client.query("ROLLBACK"); } catch {}
      return { ...base, status: "UNKNOWN" as const, detail: "READ_FAILED" };
    } finally {
      client?.release();
    }
  }));
}
