import { getClient, query } from "@/lib/db";
import { channelSupportsPush, sendStaffMessage } from "./inbox";
import { usableStockSql } from "./lotQuality";
import { beginTenantTx } from "./tenant";
import { queryInTenantTx as tenantQuery } from "./tenantQuery";

export const RESTOCK_STATUSES = [
  "ACTIVE",
  "READY_TO_NOTIFY",
  "NOTIFIED",
  "ORDERED",
  "PURCHASED",
  "CANCELLED",
  "EXPIRED",
] as const;

export type RestockStatus = (typeof RESTOCK_STATUSES)[number];

const MAX_BODY_LENGTH = 2000;
const SUCCESS_RESEND_COOLDOWN_MS = 5 * 60 * 1000;

const restockAvailableSql = `(SELECT COALESCE(SUM(${usableStockSql("i")}), 0)::int
  FROM bms_inventory i
  JOIN bms_locations l ON l.tenant_id = i.tenant_id AND l.id = i.location_id AND l.active
  WHERE i.tenant_id = s.tenant_id AND i.product_sku = s.product_sku AND upper(i.size) = upper(s.size))`;

function iso(value: Date | string | null): string | null {
  if (value == null) return null;
  return value instanceof Date ? value.toISOString() : String(value);
}

function shapeSubscription(row: any) {
  return {
    id: row.id,
    conversationId: row.conversation_id ?? null,
    customerId: row.customer_id ?? null,
    customerName: row.customer_name ?? null,
    channel: row.channel,
    customerRef: row.customer_ref,
    productSku: row.product_sku,
    productName: row.product_name,
    size: row.size,
    requestedQty: row.requested_qty,
    available: Number(row.available ?? 0),
    status: row.status,
    source: row.source,
    consentedAt: iso(row.consented_at),
    readyAt: iso(row.ready_at),
    lastNotifiedAt: iso(row.last_notified_at),
    orderedAt: iso(row.ordered_at),
    resolvedAt: iso(row.resolved_at),
    resolvedOrderId: row.resolved_order_id ?? null,
    recoveredRevenue: row.recovered_revenue == null ? null : Number(row.recovered_revenue),
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

export async function subscribeToRestock(input: {
  tenantId: string;
  channel: string;
  customerRef: string;
  sku: string;
  size: string;
  requestedQty?: number;
  actor?: string | null;
  consentEvidenceHash: string;
}) {
  const channel = input.channel.trim().toLowerCase();
  if (!channelSupportsPush(channel)) {
    return { status: "UNSUPPORTED_CHANNEL" as const };
  }
  const sku = input.sku.trim();
  const requestedSize = input.size.trim().toUpperCase();
  const requestedQty = input.requestedQty ?? 1;
  if (!Number.isSafeInteger(requestedQty) || requestedQty < 1 || requestedQty > 999 || !sku || !requestedSize || !input.customerRef.trim()) {
    return { status: "INVALID_INPUT" as const };
  }
  if (!/^[0-9a-f]{64}$/.test(input.consentEvidenceHash)) {
    return { status: "INVALID_CONSENT" as const };
  }

  const client = await getClient();
  let clientReleased = false;
  try {
    await beginTenantTx(client, input.tenantId);

    const product = await client.query<{ name: string; size: string; available: number }>(
      `SELECT p.name, upper(v.code) AS size, COALESCE(SUM(${usableStockSql("i")}), 0)::int AS available
         FROM bms_products p
         JOIN bms_product_variants v ON v.tenant_id = p.tenant_id AND v.product_sku = p.sku
                                      AND upper(v.code) = upper($3) AND v.active
         LEFT JOIN bms_product_stock_policies policy
           ON policy.tenant_id = p.tenant_id AND policy.product_sku = p.sku
         LEFT JOIN bms_inventory i ON i.tenant_id = p.tenant_id AND i.product_sku = p.sku
                                    AND upper(i.size) = upper(v.code)
                                    AND EXISTS (SELECT 1 FROM bms_locations l
                                                 WHERE l.tenant_id = i.tenant_id AND l.id = i.location_id AND l.active)
        WHERE p.tenant_id = $1 AND p.sku = $2 AND p.active AND NOT p.is_bundle
          AND COALESCE(policy.stock_policy, 'DIRECT') NOT IN ('BUNDLE', 'RECIPE', 'NON_STOCK')
          AND EXISTS (SELECT 1 FROM bms_product_sales_surfaces s
            WHERE s.tenant_id = p.tenant_id AND s.product_sku = p.sku
              AND s.surface = 'CUSTOMER_AI' AND s.enabled)
          AND EXISTS (SELECT 1 FROM bms_product_sales_surfaces s
            WHERE s.tenant_id = p.tenant_id AND s.product_sku = p.sku
              AND s.surface = 'ONLINE_ORDER' AND s.enabled)
        GROUP BY p.name, v.code`,
      [input.tenantId, sku, requestedSize]
    );
    if (!product.rowCount) { await client.query("ROLLBACK"); return { status: "NOT_FOUND" as const }; }
    const size = product.rows[0].size;
    if (product.rows[0].available > 0) {
      await client.query("ROLLBACK");
      return { status: "IN_STOCK" as const, available: product.rows[0].available, productName: product.rows[0].name };
    }

    const conversation = await client.query<{ id: string; customer_id: string | null }>(
      `INSERT INTO bms_conversations
         (tenant_id, channel, customer_ref, customer_id, status, unread, last_message, last_message_at)
       SELECT $1, $2, $3, ci.customer_id, 'OPEN', 0, NULL, NULL
         FROM (SELECT 1) seed
         LEFT JOIN bms_customer_identities ci
           ON ci.tenant_id = $1 AND ci.channel = $2 AND ci.external_ref = $3
       ON CONFLICT (tenant_id, channel, customer_ref)
       DO UPDATE SET customer_id = COALESCE(bms_conversations.customer_id, EXCLUDED.customer_id), updated_at = now()
       RETURNING id, customer_id`,
      [input.tenantId, channel, input.customerRef]
    );

    const saved = await client.query<{ id: string }>(
      `INSERT INTO bms_restock_subscriptions
         (tenant_id, conversation_id, customer_id, channel, customer_ref, product_sku, size,
          requested_qty, status, source, consented_at, created_by, consent_message_hash)
       VALUES ($1, $8, $9, $2, $3, $4, $5, $6, 'ACTIVE', 'AI_CHAT', now(), $7, $10)
        ON CONFLICT (tenant_id, channel, customer_ref, product_sku, size)
        DO UPDATE SET conversation_id = EXCLUDED.conversation_id,
                      customer_id = COALESCE(EXCLUDED.customer_id, bms_restock_subscriptions.customer_id),
                      requested_qty = EXCLUDED.requested_qty,
                      status = 'ACTIVE', source = 'AI_CHAT', consented_at = now(), ready_at = NULL,
                      resolved_at = NULL, created_by = EXCLUDED.created_by,
                      consent_message_hash = EXCLUDED.consent_message_hash, updated_at = now()
        RETURNING id`,
      [
        input.tenantId, channel, input.customerRef, sku, size, requestedQty,
        input.actor ?? "ai:customer", conversation.rows[0].id, conversation.rows[0].customer_id,
        input.consentEvidenceHash,
      ]
    );

    await client.query(
      `INSERT INTO bms_audit_log (tenant_id, actor, action, target, meta)
       VALUES ($1, $2, 'restock.subscribe', $3, $4::jsonb)`,
      [input.tenantId, input.actor ?? "ai:customer", saved.rows[0].id, JSON.stringify({ sku, size, requestedQty, channel })]
    );
    await client.query("COMMIT");
    client.release();
    clientReleased = true;
    try {
      // Close the race where stock arrived after the initial check but before the subscription commit.
      await markRestockSubscriptionsReady(input.tenantId, sku, size);
    } catch {
      console.error("[BMS] restock readiness recheck failed after subscription");
    }
    return { status: "SUBSCRIBED" as const, id: saved.rows[0].id, productName: product.rows[0].name, sku, size };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    if (!clientReleased) client.release();
  }
}

export async function markRestockSubscriptionsReady(tenantId: string, sku: string, size: string): Promise<number> {
  const result = await tenantQuery(tenantId,
    `UPDATE bms_restock_subscriptions s
        SET status = 'READY_TO_NOTIFY', ready_at = COALESCE(s.ready_at, now()), updated_at = now()
      WHERE s.tenant_id = $1 AND s.product_sku = $2 AND upper(s.size) = upper($3) AND s.status = 'ACTIVE'
        AND EXISTS (
          SELECT 1 FROM bms_inventory i
           JOIN bms_locations l ON l.tenant_id = i.tenant_id AND l.id = i.location_id AND l.active
           WHERE i.tenant_id = s.tenant_id AND i.product_sku = s.product_sku AND upper(i.size) = upper(s.size)
             AND ${usableStockSql("i")} > 0
        )`,
    [tenantId, sku, size.trim().toUpperCase()]
  );
  return result.rowCount ?? 0;
}

export async function markRestockSubscriptionsReadyForOrders(orderIds: string[]): Promise<void> {
  if (!orderIds.length) return;
  try {
    const items = await query<{ tenant_id: string; product_sku: string; size: string }>(
      `SELECT DISTINCT tenant_id, product_sku, size
         FROM bms_order_items WHERE order_id = ANY($1::uuid[])`,
      [orderIds]
    );
    for (const item of items.rows) {
      await markRestockSubscriptionsReady(item.tenant_id, item.product_sku, item.size);
    }
  } catch (error) {
    console.error("[BMS] restock ready hook failed after order stock release:", error);
  }
}

export async function markRestockSubscriptionsOrdered(input: {
  tenantId: string;
  orderId: string;
  channel: string;
  customerRef?: string | null;
  customerId?: string | null;
  items: Array<{ sku: string; size: string }>;
  client?: { query: (text: string, values?: unknown[]) => Promise<any> };
}): Promise<void> {
  const runQuery = input.client ? input.client.query.bind(input.client) : (sql: string, params: unknown[]) => tenantQuery(input.tenantId, sql, params);
  for (const item of input.items) {
    await runQuery(
      `UPDATE bms_restock_subscriptions
          SET status = 'ORDERED', ordered_at = now(), resolved_at = NULL,
              resolved_order_id = $7, recovered_revenue = NULL,
              updated_at = now()
        WHERE tenant_id = $1 AND product_sku = $2 AND upper(size) = upper($3)
          AND status IN ('ACTIVE','READY_TO_NOTIFY','NOTIFIED')
          AND (($4::uuid IS NOT NULL AND customer_id = $4)
               OR (channel = $5 AND customer_ref = $6))`,
      [
        input.tenantId,
        item.sku,
        item.size.trim().toUpperCase(),
        input.customerId ?? null,
        input.channel,
        input.customerRef ?? null,
        input.orderId,
      ]
    );
  }
}

export async function markRestockSubscriptionsPurchasedForOrder(input: {
  tenantId: string;
  orderId: string;
  client: { query: (text: string, values?: unknown[]) => Promise<any> };
}): Promise<number> {
  const result = await input.client.query(
    `UPDATE bms_restock_subscriptions s
        SET status = 'PURCHASED', resolved_at = now(),
            recovered_revenue = ROUND((
              SELECT COALESCE(SUM(oi.line_amount), 0)
                FROM bms_order_items oi
               WHERE oi.tenant_id = s.tenant_id AND oi.order_id = s.resolved_order_id
                 AND oi.product_sku = s.product_sku AND upper(oi.size) = upper(s.size)
            ) * CASE
              WHEN (SELECT SUM(all_oi.line_amount) FROM bms_order_items all_oi
                     WHERE all_oi.tenant_id = s.tenant_id AND all_oi.order_id = s.resolved_order_id) > 0
              THEN (SELECT o.total_amount FROM bms_orders o
                     WHERE o.tenant_id = s.tenant_id AND o.id = s.resolved_order_id) /
                   (SELECT SUM(all_oi.line_amount) FROM bms_order_items all_oi
                     WHERE all_oi.tenant_id = s.tenant_id AND all_oi.order_id = s.resolved_order_id)
              ELSE 0
            END, 2),
            updated_at = now()
      WHERE s.tenant_id = $1 AND s.resolved_order_id = $2 AND s.status = 'ORDERED'`,
    [input.tenantId, input.orderId]
  );
  return result.rowCount ?? 0;
}

export async function reopenRestockSubscriptionsForOrders(input: {
  orderIds: string[];
  client: { query: (text: string, values?: unknown[]) => Promise<any> };
}): Promise<number> {
  if (!input.orderIds.length) return 0;
  const result = await input.client.query(
    `UPDATE bms_restock_subscriptions
        SET status = 'ACTIVE', ordered_at = NULL, resolved_at = NULL,
            resolved_order_id = NULL, recovered_revenue = NULL, updated_at = now()
      WHERE resolved_order_id = ANY($1::uuid[]) AND status IN ('ORDERED','PURCHASED')`,
    [input.orderIds]
  );
  return result.rowCount ?? 0;
}

export async function listRestockSubscriptions(
  tenantId: string,
  options: { status?: string | null; search?: string | null; limit?: number; offset?: number; assignedTo?: string | null } = {}
) {
  const limit = Math.min(Math.max(options.limit ?? 50, 1), 200);
  const offset = Math.max(options.offset ?? 0, 0);
  const status = RESTOCK_STATUSES.includes(options.status as RestockStatus) ? options.status : null;
  const search = options.search?.trim() || null;
  const rows = await tenantQuery(tenantId,
    `SELECT s.*, p.name AS product_name,
            COALESCE(NULLIF(cu.name, s.customer_ref), ci.display_name, s.customer_ref) AS customer_name,
            ${restockAvailableSql} AS available
       FROM bms_restock_subscriptions s
       JOIN bms_products p ON p.tenant_id = s.tenant_id AND p.sku = s.product_sku
       LEFT JOIN bms_customers cu ON cu.id = s.customer_id
       LEFT JOIN bms_customer_identities ci
         ON ci.tenant_id = s.tenant_id AND ci.channel = s.channel AND ci.external_ref = s.customer_ref
      WHERE s.tenant_id = $1
        AND ($2::text IS NULL OR s.status = $2)
        AND ($3::text IS NULL OR p.name ILIKE '%'||$3||'%' OR s.product_sku ILIKE '%'||$3||'%'
             OR cu.name ILIKE '%'||$3||'%' OR ci.display_name ILIKE '%'||$3||'%' OR s.customer_ref ILIKE '%'||$3||'%')
        AND ($6::uuid IS NULL OR EXISTS (
          SELECT 1 FROM bms_conversations c
           WHERE c.tenant_id = s.tenant_id AND c.id = s.conversation_id
             AND (c.assigned_to_user_id = $6 OR EXISTS (
               SELECT 1 FROM bms_conversation_helpers h
                WHERE h.tenant_id = c.tenant_id AND h.conversation_id = c.id AND h.user_id = $6
             ))
        ))
      ORDER BY CASE s.status WHEN 'READY_TO_NOTIFY' THEN 0 WHEN 'ACTIVE' THEN 1 WHEN 'NOTIFIED' THEN 2 ELSE 3 END,
               s.ready_at DESC NULLS LAST, s.created_at DESC
      LIMIT $4 OFFSET $5`,
    [tenantId, status, search, limit, offset, options.assignedTo ?? null]
  );
  const count = await tenantQuery<{ total: string }>(tenantId,
    `SELECT COUNT(*) AS total
       FROM bms_restock_subscriptions s
       JOIN bms_products p ON p.tenant_id = s.tenant_id AND p.sku = s.product_sku
       LEFT JOIN bms_customers cu ON cu.id = s.customer_id
       LEFT JOIN bms_customer_identities ci
         ON ci.tenant_id = s.tenant_id AND ci.channel = s.channel AND ci.external_ref = s.customer_ref
      WHERE s.tenant_id = $1 AND ($2::text IS NULL OR s.status = $2)
        AND ($3::text IS NULL OR p.name ILIKE '%'||$3||'%' OR s.product_sku ILIKE '%'||$3||'%'
             OR cu.name ILIKE '%'||$3||'%' OR ci.display_name ILIKE '%'||$3||'%' OR s.customer_ref ILIKE '%'||$3||'%')
        AND ($4::uuid IS NULL OR EXISTS (
          SELECT 1 FROM bms_conversations c
           WHERE c.tenant_id = s.tenant_id AND c.id = s.conversation_id
             AND (c.assigned_to_user_id = $4 OR EXISTS (
               SELECT 1 FROM bms_conversation_helpers h
                WHERE h.tenant_id = c.tenant_id AND h.conversation_id = c.id AND h.user_id = $4
             ))
        ))`,
    [tenantId, status, search, options.assignedTo ?? null]
  );
  return { items: rows.rows.map(shapeSubscription), total: Number(count.rows[0]?.total ?? 0) };
}

export async function canAccessRestockSubscription(
  tenantId: string,
  subscriptionId: string,
  assignedTo?: string | null
): Promise<boolean> {
  const result = await tenantQuery(tenantId,
    `SELECT 1 FROM bms_restock_subscriptions s
      WHERE s.tenant_id = $1 AND s.id = $2
        AND ($3::uuid IS NULL OR EXISTS (
          SELECT 1 FROM bms_conversations c
           WHERE c.tenant_id = s.tenant_id AND c.id = s.conversation_id
             AND (c.assigned_to_user_id = $3 OR EXISTS (
               SELECT 1 FROM bms_conversation_helpers h
                WHERE h.tenant_id = c.tenant_id AND h.conversation_id = c.id AND h.user_id = $3
             ))
        ))`,
    [tenantId, subscriptionId, assignedTo ?? null]
  );
  return (result.rowCount ?? 0) > 0;
}

// ยอดรวมจริงต่อสถานะ (ไม่ผูกกับ pagination) — ใช้กับ tab บนหน้า /admin/restock-subscriptions
// แทนที่การนับจากแค่ items ของหน้าปัจจุบันที่ผิด scope เดิม
export async function countRestockSubscriptionsByStatus(
  tenantId: string,
  options: { search?: string | null; assignedTo?: string | null } = {}
): Promise<{ total: number; active: number; readyToNotify: number; notified: number }> {
  const search = options.search?.trim() || null;
  const rows = await tenantQuery<{ status: string; count: string }>(tenantId,
    `SELECT s.status, COUNT(*) AS count
       FROM bms_restock_subscriptions s
       JOIN bms_products p ON p.tenant_id = s.tenant_id AND p.sku = s.product_sku
       LEFT JOIN bms_customers cu ON cu.id = s.customer_id
       LEFT JOIN bms_customer_identities ci
         ON ci.tenant_id = s.tenant_id AND ci.channel = s.channel AND ci.external_ref = s.customer_ref
      WHERE s.tenant_id = $1
        AND ($2::text IS NULL OR p.name ILIKE '%'||$2||'%' OR s.product_sku ILIKE '%'||$2||'%'
             OR cu.name ILIKE '%'||$2||'%' OR ci.display_name ILIKE '%'||$2||'%' OR s.customer_ref ILIKE '%'||$2||'%')
        AND ($3::uuid IS NULL OR EXISTS (
          SELECT 1 FROM bms_conversations c
           WHERE c.tenant_id = s.tenant_id AND c.id = s.conversation_id
             AND (c.assigned_to_user_id = $3 OR EXISTS (
               SELECT 1 FROM bms_conversation_helpers h
                WHERE h.tenant_id = c.tenant_id AND h.conversation_id = c.id AND h.user_id = $3
             ))
        ))
      GROUP BY s.status`,
    [tenantId, search, options.assignedTo ?? null]
  );
  const byStatus: Record<string, number> = {};
  let total = 0;
  for (const r of rows.rows) {
    const count = Number(r.count);
    byStatus[r.status] = count;
    total += count;
  }
  return {
    total,
    active: byStatus.ACTIVE ?? 0,
    readyToNotify: byStatus.READY_TO_NOTIFY ?? 0,
    notified: byStatus.NOTIFIED ?? 0,
  };
}

export async function getRestockMetrics(
  tenantId: string,
  options: { search?: string | null; assignedTo?: string | null } = {}
): Promise<{
  total: number;
  active: number;
  readyToNotify: number;
  notified: number;
  ordered: number;
  purchased: number;
  cancelled: number;
  expired: number;
  sentDeliveries: number;
  failedDeliveries: number;
  recoveredSalesCount: number;
  recoveredCustomersCount: number;
  recoveredOrdersCount: number;
  recoveredRevenue: number;
  notifiedSubscriptions: number;
  recoveredFromNotified: number;
  readyRate: number;
  notifyRate: number;
  recoveryRateFromNotified: number;
  recoveryRateOverall: number;
}> {
  const search = options.search?.trim() || null;
  const statusTotals = await tenantQuery<{ status: string; count: string }>(tenantId,
    `SELECT s.status, COUNT(*) AS count
       FROM bms_restock_subscriptions s
       JOIN bms_products p ON p.tenant_id = s.tenant_id AND p.sku = s.product_sku
       LEFT JOIN bms_customers cu ON cu.id = s.customer_id
       LEFT JOIN bms_customer_identities ci
         ON ci.tenant_id = s.tenant_id AND ci.channel = s.channel AND ci.external_ref = s.customer_ref
      WHERE s.tenant_id = $1
        AND ($2::text IS NULL OR p.name ILIKE '%'||$2||'%' OR s.product_sku ILIKE '%'||$2||'%'
             OR cu.name ILIKE '%'||$2||'%' OR ci.display_name ILIKE '%'||$2||'%' OR s.customer_ref ILIKE '%'||$2||'%')
        AND ($3::uuid IS NULL OR EXISTS (
          SELECT 1 FROM bms_conversations c
           WHERE c.tenant_id = s.tenant_id AND c.id = s.conversation_id
             AND (c.assigned_to_user_id = $3 OR EXISTS (
               SELECT 1 FROM bms_conversation_helpers h
                WHERE h.tenant_id = c.tenant_id AND h.conversation_id = c.id AND h.user_id = $3
             ))
        ))
      GROUP BY s.status`,
    [tenantId, search, options.assignedTo ?? null]
  );

  const deliveryTotals = await tenantQuery<{
    sent_deliveries: string;
    failed_deliveries: string;
    notified_subscriptions: string;
    recovered_from_notified: string;
  }>(tenantId,
    `SELECT
        COUNT(DISTINCT CASE WHEN d.status = 'SENT' THEN d.id END) AS sent_deliveries,
        COUNT(DISTINCT CASE WHEN d.status = 'FAILED' THEN d.id END) AS failed_deliveries,
        COUNT(DISTINCT CASE WHEN d.status = 'SENT' THEN s.id END) AS notified_subscriptions,
        COUNT(DISTINCT CASE WHEN d.status = 'SENT' AND s.status = 'PURCHASED'
          AND EXISTS (SELECT 1 FROM bms_orders o
                       WHERE o.tenant_id = s.tenant_id AND o.id = s.resolved_order_id
                         AND o.status IN ('PAID','PACKING','SHIPPED','COMPLETED'))
          AND NOT EXISTS (SELECT 1 FROM bms_payments pay
                           WHERE pay.tenant_id = s.tenant_id AND pay.order_id = s.resolved_order_id
                             AND pay.status = 'REFUNDED') THEN s.id END) AS recovered_from_notified
       FROM bms_restock_subscriptions s
       JOIN bms_products p ON p.tenant_id = s.tenant_id AND p.sku = s.product_sku
       LEFT JOIN bms_customers cu ON cu.id = s.customer_id
       LEFT JOIN bms_customer_identities ci
         ON ci.tenant_id = s.tenant_id AND ci.channel = s.channel AND ci.external_ref = s.customer_ref
       LEFT JOIN bms_restock_deliveries d
         ON d.tenant_id = s.tenant_id AND d.subscription_id = s.id
      WHERE s.tenant_id = $1
        AND ($2::text IS NULL OR p.name ILIKE '%'||$2||'%' OR s.product_sku ILIKE '%'||$2||'%'
             OR cu.name ILIKE '%'||$2||'%' OR ci.display_name ILIKE '%'||$2||'%' OR s.customer_ref ILIKE '%'||$2||'%')
        AND ($3::uuid IS NULL OR EXISTS (
          SELECT 1 FROM bms_conversations c
           WHERE c.tenant_id = s.tenant_id AND c.id = s.conversation_id
             AND (c.assigned_to_user_id = $3 OR EXISTS (
               SELECT 1 FROM bms_conversation_helpers h
                WHERE h.tenant_id = c.tenant_id AND h.conversation_id = c.id AND h.user_id = $3
             ))
        ))`,
    [tenantId, search, options.assignedTo ?? null]
  );

  const recoveryRes = await tenantQuery<{ subscriptions: string; customers: string; orders: string; revenue: string }>(tenantId,
    `SELECT
        COUNT(DISTINCT s.id) AS subscriptions,
        COUNT(DISTINCT COALESCE(s.customer_id::text, s.channel || ':' || s.customer_ref)) AS customers,
        COUNT(DISTINCT s.resolved_order_id) AS orders,
        COALESCE(SUM(s.recovered_revenue), 0)::text AS revenue
       FROM bms_restock_subscriptions s
       JOIN bms_products p ON p.tenant_id = s.tenant_id AND p.sku = s.product_sku
       LEFT JOIN bms_customers cu ON cu.id = s.customer_id
       LEFT JOIN bms_customer_identities ci
         ON ci.tenant_id = s.tenant_id AND ci.channel = s.channel AND ci.external_ref = s.customer_ref
      WHERE s.tenant_id = $1
        AND s.status = 'PURCHASED'
        AND EXISTS (SELECT 1 FROM bms_orders o
                     WHERE o.tenant_id = s.tenant_id AND o.id = s.resolved_order_id
                       AND o.status IN ('PAID','PACKING','SHIPPED','COMPLETED'))
        AND NOT EXISTS (SELECT 1 FROM bms_payments pay
                         WHERE pay.tenant_id = s.tenant_id AND pay.order_id = s.resolved_order_id
                           AND pay.status = 'REFUNDED')
        AND ($2::text IS NULL OR p.name ILIKE '%'||$2||'%' OR s.product_sku ILIKE '%'||$2||'%'
             OR cu.name ILIKE '%'||$2||'%' OR ci.display_name ILIKE '%'||$2||'%' OR s.customer_ref ILIKE '%'||$2||'%')
        AND ($3::uuid IS NULL OR EXISTS (
          SELECT 1 FROM bms_conversations c
           WHERE c.tenant_id = s.tenant_id AND c.id = s.conversation_id
             AND (c.assigned_to_user_id = $3 OR EXISTS (
               SELECT 1 FROM bms_conversation_helpers h
                WHERE h.tenant_id = c.tenant_id AND h.conversation_id = c.id AND h.user_id = $3
             ))
        ))`,
    [tenantId, search, options.assignedTo ?? null]
  );

  const byStatus: Record<string, number> = {};
  let total = 0;
  for (const row of statusTotals.rows) {
    const count = Number(row.count);
    byStatus[row.status] = count;
    total += count;
  }
  const sentDeliveries = Number(deliveryTotals.rows[0]?.sent_deliveries ?? 0);
  const failedDeliveries = Number(deliveryTotals.rows[0]?.failed_deliveries ?? 0);
  const notifiedSubscriptions = Number(deliveryTotals.rows[0]?.notified_subscriptions ?? 0);
  const recoveredFromNotified = Number(deliveryTotals.rows[0]?.recovered_from_notified ?? 0);

  const active = byStatus.ACTIVE ?? 0;
  const readyToNotify = byStatus.READY_TO_NOTIFY ?? 0;
  const notified = byStatus.NOTIFIED ?? 0;
  const ordered = byStatus.ORDERED ?? 0;
  const purchased = byStatus.PURCHASED ?? 0;
  const cancelled = byStatus.CANCELLED ?? 0;
  const expired = byStatus.EXPIRED ?? 0;

  return {
    total,
    active,
    readyToNotify,
    notified,
    ordered,
    purchased,
    cancelled,
    expired,
    sentDeliveries,
    failedDeliveries,
    recoveredSalesCount: Number(recoveryRes.rows[0]?.subscriptions ?? 0),
    recoveredCustomersCount: Number(recoveryRes.rows[0]?.customers ?? 0),
    recoveredOrdersCount: Number(recoveryRes.rows[0]?.orders ?? 0),
    recoveredRevenue: Number(recoveryRes.rows[0]?.revenue ?? 0),
    notifiedSubscriptions,
    recoveredFromNotified,
    readyRate: total ? readyToNotify / total : 0,
    notifyRate: total ? notifiedSubscriptions / total : 0,
    recoveryRateFromNotified: notifiedSubscriptions ? recoveredFromNotified / notifiedSubscriptions : 0,
    recoveryRateOverall: total ? Number(recoveryRes.rows[0]?.subscriptions ?? 0) / total : 0,
  };
}

export async function countReadyRestockSubscriptions(tenantId: string, assignedTo?: string | null): Promise<number> {
  const result = await tenantQuery<{ total: string }>(tenantId,
    `SELECT COUNT(*) AS total FROM bms_restock_subscriptions s
      WHERE s.tenant_id = $1 AND s.status = 'READY_TO_NOTIFY'
        AND ($2::uuid IS NULL OR EXISTS (
          SELECT 1 FROM bms_conversations c
           WHERE c.tenant_id = s.tenant_id AND c.id = s.conversation_id
             AND (c.assigned_to_user_id = $2 OR EXISTS (
               SELECT 1 FROM bms_conversation_helpers h
                WHERE h.tenant_id = c.tenant_id AND h.conversation_id = c.id AND h.user_id = $2
             ))
        ))`,
    [tenantId, assignedTo ?? null]
  );
  return Number(result.rows[0]?.total ?? 0);
}

export async function listRestockDeliveries(tenantId: string, subscriptionId: string) {
  const result = await tenantQuery(tenantId,
    `SELECT id, attempt_no, channel, body, status, inbox_message_id, error, triggered_by, created_at, completed_at
       FROM bms_restock_deliveries
      WHERE tenant_id = $1 AND subscription_id = $2
      ORDER BY attempt_no DESC`,
    [tenantId, subscriptionId]
  );
  return result.rows.map((row: any) => ({
    id: row.id,
    attemptNo: row.attempt_no,
    channel: row.channel,
    body: row.body,
    status: row.status,
    inboxMessageId: row.inbox_message_id == null ? null : String(row.inbox_message_id),
    error: row.error ?? null,
    triggeredBy: row.triggered_by ?? null,
    createdAt: iso(row.created_at),
    completedAt: iso(row.completed_at),
  }));
}

/** Takes the row lock, so two staff pressing send together cannot message the customer twice. */
async function claimRestockAttempt(tenantId: string, subscriptionId: string, channel: string, body: string, actor: string) {
  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId);
    const current = await client.query<{ status: string }>(
      `SELECT status FROM bms_restock_subscriptions WHERE tenant_id = $1 AND id = $2 FOR UPDATE`, [tenantId, subscriptionId]);
    const last = await client.query<{ status: string; recent: boolean }>(
      `SELECT status, COALESCE(completed_at, created_at) > now() - make_interval(secs => $3) AS recent
         FROM bms_restock_deliveries WHERE tenant_id = $1 AND subscription_id = $2 ORDER BY attempt_no DESC LIMIT 1`,
      [tenantId, subscriptionId, SUCCESS_RESEND_COOLDOWN_MS / 1000]);
    const previous = last.rows[0]?.recent ? last.rows[0].status : null;
    const refusal = !["READY_TO_NOTIFY", "NOTIFIED"].includes(current.rows[0]?.status ?? "")
      ? { refused: "INVALID_STATE" as const, message: "สถานะนี้ยังส่งข้อความไม่ได้" }
      : previous === "SENT" ? { refused: "COOLDOWN" as const, message: "เพิ่งส่งสำเร็จ กรุณารอ 5 นาทีก่อนส่งซ้ำ" }
      : previous === "QUEUED" ? { refused: "COOLDOWN" as const, message: "มีคนกำลังส่งข้อความนี้อยู่ กรุณารอ 5 นาทีแล้วตรวจผลก่อนส่งซ้ำ" }
      : null;
    if (refusal) { await client.query("ROLLBACK"); return refusal; }
    const attempt = await client.query<{ id: string; attempt_no: number }>(
      `INSERT INTO bms_restock_deliveries
         (tenant_id, subscription_id, attempt_no, channel, body, status, triggered_by)
       SELECT $1, $2, COALESCE(MAX(attempt_no), 0) + 1, $3, $4, 'QUEUED', $5
         FROM bms_restock_deliveries WHERE tenant_id = $1 AND subscription_id = $2
       RETURNING id, attempt_no`,
      [tenantId, subscriptionId, channel, body, actor]);
    await client.query("COMMIT");
    return attempt.rows[0];
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally { client.release(); }
}

export async function sendRestockNotification(
  tenantId: string,
  subscriptionId: string,
  body: string,
  actor: string
) {
  const text = body.trim();
  if (!text) return { status: "EMPTY" as const, delivered: false, message: "กรุณาระบุข้อความ" };
  if (text.length > MAX_BODY_LENGTH) return { status: "TOO_LONG" as const, delivered: false, message: "ข้อความยาวเกิน 2,000 ตัวอักษร" };

  const subscription = await tenantQuery<any>(tenantId,
    `SELECT s.*, p.name AS product_name,
            ${restockAvailableSql} AS available
       FROM bms_restock_subscriptions s
       JOIN bms_products p ON p.tenant_id = s.tenant_id AND p.sku = s.product_sku
      WHERE s.tenant_id = $1 AND s.id = $2`,
    [tenantId, subscriptionId]
  );
  if (!subscription.rowCount) return { status: "NOT_FOUND" as const, delivered: false, message: "ไม่พบรายการแจ้งเตือน" };
  const row = subscription.rows[0];
  if (!["READY_TO_NOTIFY", "NOTIFIED"].includes(row.status)) {
    return { status: "INVALID_STATE" as const, delivered: false, message: "สถานะนี้ยังส่งข้อความไม่ได้" };
  }
  if (Number(row.available) <= 0) {
    await tenantQuery(tenantId,
      `UPDATE bms_restock_subscriptions SET status = 'ACTIVE', ready_at = NULL, updated_at = now()
        WHERE tenant_id = $1 AND id = $2`,
      [tenantId, subscriptionId]
    );
    return { status: "OUT_OF_STOCK" as const, delivered: false, message: "สินค้าหมดอีกครั้งแล้ว ระบบย้ายกลับไปรอของเข้า" };
  }
  if (!row.conversation_id || !channelSupportsPush(row.channel)) {
    return { status: "UNSUPPORTED_CHANNEL" as const, delivered: false, message: "ช่องทางนี้ยังส่งข้อความเชิงรุกไม่ได้" };
  }

  const claimed = await claimRestockAttempt(tenantId, subscriptionId, row.channel, text, actor);
  if ("refused" in claimed) return { status: claimed.refused, delivered: false, message: claimed.message };
  const attempt = { rows: [claimed] };

  try {
    const sent = await sendStaffMessage(tenantId, row.conversation_id, text, actor);
    const delivered = sent.status === "SENT" && sent.delivered;
    const deliveryStatus = delivered ? "SENT" : "FAILED";
    const error = delivered ? null : "ช่องทางภายนอกไม่ยืนยันการส่ง กรุณาตรวจการเชื่อมต่อแล้วลองใหม่";
    await tenantQuery(tenantId,
      `UPDATE bms_restock_deliveries
          SET status = $3, inbox_message_id = $4, error = $5, completed_at = now()
        WHERE tenant_id = $1 AND id = $2`,
      [tenantId, attempt.rows[0].id, deliveryStatus, sent.status === "SENT" ? sent.messageId ?? null : null, error]
    );
    await tenantQuery(tenantId,
      `UPDATE bms_restock_subscriptions
          SET status = $3, last_notified_at = CASE WHEN $3 = 'NOTIFIED' THEN now() ELSE last_notified_at END,
              updated_at = now()
        WHERE tenant_id = $1 AND id = $2 AND status IN ('READY_TO_NOTIFY','NOTIFIED')`, // ordered or cancelled during the send wins
      [tenantId, subscriptionId, delivered ? "NOTIFIED" : "READY_TO_NOTIFY"]
    );
    return {
      status: delivered ? "SENT" as const : "FAILED" as const,
      delivered,
      message: delivered ? "ส่งข้อความแจ้งลูกค้าแล้ว" : error,
      attemptId: attempt.rows[0].id,
    };
  } catch (error) {
    const detail = error instanceof Error ? error.message.slice(0, 500) : "ส่งข้อความไม่สำเร็จ";
    await tenantQuery(tenantId,
      `UPDATE bms_restock_deliveries SET status = 'FAILED', error = $3, completed_at = now()
        WHERE tenant_id = $1 AND id = $2`,
      [tenantId, attempt.rows[0].id, detail]
    );
    return { status: "FAILED" as const, delivered: false, message: detail, attemptId: attempt.rows[0].id };
  }
}

function buildSuggestedRestockMessage(row: { product_name: string; product_sku: string; size: string; available: number }): string {
  return `${row.product_name} (${row.product_sku}) ไซซ์ ${row.size} เข้ามาแล้วค่ะ ตอนนี้มีพร้อมขาย ${row.available} ชิ้น สนใจให้ทางร้านช่วยสั่งให้ไหมคะ`;
}

// แจ้งลูกค้าที่ READY_TO_NOTIFY ทั้งหมดในครั้งเดียว (ปุ่ม "แจ้งทั้งหมด") ด้วยข้อความ template
// เดียวกับที่ฝั่ง client เสนอไว้ตอนส่งทีละราย — วน sendRestockNotification() ทีละแถวเพื่อใช้
// การเช็ค stock/cooldown/channel เดิมซ้ำ ไม่เขียน logic ส่งคู่ขนาน
export async function sendAllReadyRestockNotifications(
  tenantId: string,
  actor: string,
  assignedTo?: string | null
): Promise<{ attempted: number; sent: number; failed: number }> {
  const ready = await tenantQuery<{ id: string }>(tenantId,
    `SELECT s.id FROM bms_restock_subscriptions s
      WHERE s.tenant_id = $1 AND s.status = 'READY_TO_NOTIFY'
        AND ($2::uuid IS NULL OR EXISTS (
          SELECT 1 FROM bms_conversations c
           WHERE c.tenant_id = s.tenant_id AND c.id = s.conversation_id
             AND (c.assigned_to_user_id = $2 OR EXISTS (
               SELECT 1 FROM bms_conversation_helpers h
                WHERE h.tenant_id = c.tenant_id AND h.conversation_id = c.id AND h.user_id = $2
             ))
        ))
      ORDER BY s.ready_at ASC NULLS LAST, s.created_at ASC LIMIT 100`, // one request sends them one by one; press again for the rest
    [tenantId, assignedTo ?? null]
  );

  let sent = 0;
  let failed = 0;
  for (const row of ready.rows) {
    const ctxRes = await tenantQuery<{ product_sku: string; size: string; product_name: string; available: number }>(tenantId,
      `SELECT s.product_sku, s.size, p.name AS product_name,
              ${restockAvailableSql} AS available
         FROM bms_restock_subscriptions s
         JOIN bms_products p ON p.tenant_id = s.tenant_id AND p.sku = s.product_sku
        WHERE s.tenant_id = $1 AND s.id = $2`,
      [tenantId, row.id]
    );
    if (!ctxRes.rowCount) { failed += 1; continue; }
    const body = buildSuggestedRestockMessage(ctxRes.rows[0]);
    const result = await sendRestockNotification(tenantId, row.id, body, actor);
    if (result.delivered) sent += 1; else failed += 1;
  }
  return { attempted: ready.rows.length, sent, failed };
}

export async function cancelRestockSubscription(tenantId: string, id: string): Promise<boolean> {
  const result = await tenantQuery(tenantId,
    `UPDATE bms_restock_subscriptions
        SET status = 'CANCELLED', resolved_at = now(), updated_at = now()
      WHERE tenant_id = $1 AND id = $2 AND status NOT IN ('PURCHASED','CANCELLED','EXPIRED')`,
    [tenantId, id]
  );
  return (result.rowCount ?? 0) > 0;
}
