import { query } from "@/lib/db";
import { kioskTenantRead } from "./restaurantKioskTenantRead";

type ListedOrder = { id: string; customer_id: string | null };

/** Read optional list fields in batches; all IDs come from the tenant-scoped order list. */
export async function loadOrderListItems(tenantId: string, orders: readonly ListedOrder[]) {
  const result = new Map<string, Record<string, unknown>[]>();
  if (!orders.length) return result;
  for (const order of orders) result.set(String(order.id), []);
  const rows = await query(
    `SELECT order_id, product_sku, product_name, size, qty, unit_price, line_amount
       FROM bms_order_items
      WHERE tenant_id = $1 AND order_id = ANY($2::uuid[])
      ORDER BY order_id, id`,
    [tenantId, orders.map(order => order.id)]
  );
  for (const row of rows.rows) result.get(String(row.order_id))?.push(row);
  return result;
}

export async function loadOrderListShippingAddresses(tenantId: string, orders: readonly ListedOrder[]) {
  const customerIds = [...new Set(orders.map(order => order.customer_id).filter((id): id is string => Boolean(id)))];
  if (!customerIds.length) return new Set<string>();
  const rows = await query<{ customer_id: string }>(
    `SELECT DISTINCT customer_id FROM bms_customer_addresses
      WHERE tenant_id = $1 AND customer_id = ANY($2::uuid[]) AND address_type = 'shipping'`,
    [tenantId, customerIds]
  );
  return new Set(rows.rows.map(row => String(row.customer_id)));
}

/** Only immutable check-item links prove that an order contains Kiosk items.
 * The order made at acceptance can be replaced after another kitchen round or split.
 */
export async function loadOrderKioskRequestCodes(tenantId: string, orderIds: readonly string[]) {
  const result = new Map<string, string[]>();
  if (!orderIds.length) return result;
  for (const orderId of orderIds) result.set(orderId, []);
  // The Kiosk link table has forced RLS and must be read with the tenant GUC.
  const rows = await kioskTenantRead(tenantId, async (client) => {
    const present = await client.query<{ present: boolean }>(
      "SELECT to_regclass('public.bms_restaurant_kiosk_submission_items') IS NOT NULL AS present"
    );
    if (!present.rows[0]?.present) return [];
    const linked = await client.query<{ order_id: string; submission_id: string }>(
    `SELECT DISTINCT oi.order_id, m.submission_id
       FROM bms_order_items oi
       JOIN bms_orders o ON o.tenant_id = oi.tenant_id AND o.id = oi.order_id
       JOIN bms_restaurant_kiosk_submission_items m
         ON m.tenant_id = oi.tenant_id AND m.location_id = o.location_id
        AND m.check_item_id = oi.restaurant_check_item_id
       JOIN bms_restaurant_kiosk_submissions s
         ON s.tenant_id = m.tenant_id AND s.location_id = m.location_id
        AND s.id = m.submission_id AND s.status = 'ACCEPTED'
      WHERE oi.tenant_id = $1 AND oi.order_id = ANY($2::uuid[])
      ORDER BY oi.order_id, m.submission_id`,
      [tenantId, orderIds]
    );
    return linked.rows;
  });
  for (const row of rows) result.get(String(row.order_id))?.push(String(row.submission_id));
  return result;
}
