/**
 * What customers kept of a sold line. A partly returned bill stays COMPLETED, so summing
 * bms_order_items alone counts goods that came back. Join after the alias `oi`.
 */
export const KEPT_JOIN = `LEFT JOIN LATERAL (
    SELECT COALESCE(SUM(ri.qty), 0) AS qty FROM bms_pos_return_items ri
     WHERE ri.tenant_id = oi.tenant_id AND ri.order_item_id = oi.id) back ON TRUE`;
export const KEPT_QTY = "(oi.qty - back.qty)";
export const keptAmount = (column: string) => `(${column} * (oi.qty - back.qty)::numeric / NULLIF(oi.qty, 0))`;
/**
 * Stock lines of an order without dishes cancelled before it left the shop. Cancelling such a line releases
 * its stock at once, so shipping or cancelling the rest from bms_order_stock_lines would move it again.
 */
export const LIVE_ORDER_STOCK = `(
    SELECT v.order_item_id, v.tenant_id, v.order_id, v.location_id, v.product_sku, v.size,
           (v.qty - v.qty::bigint * gone.qty / oi.qty)::integer AS qty
      FROM bms_order_stock_lines v
      JOIN bms_order_items oi ON oi.tenant_id = v.tenant_id AND oi.id = v.order_item_id
      CROSS JOIN LATERAL (
        SELECT COALESCE(SUM(ri.qty), 0)::bigint AS qty FROM bms_pos_return_items ri
         WHERE ri.tenant_id = oi.tenant_id AND ri.order_item_id = oi.id AND ri.cancellation_cause IS NOT NULL) gone
     WHERE gone.qty < oi.qty)`;
