/**
 * What customers kept of a sold line. A partly returned bill stays COMPLETED, so summing
 * bms_order_items alone counts goods that came back. Join after the alias `oi`.
 */
export const KEPT_JOIN = `LEFT JOIN LATERAL (
    SELECT COALESCE(SUM(ri.qty), 0) AS qty FROM bms_pos_return_items ri
     WHERE ri.tenant_id = oi.tenant_id AND ri.order_item_id = oi.id) back ON TRUE`;
export const KEPT_QTY = "(oi.qty - back.qty)";
export const keptAmount = (column: string) => `(${column} * (oi.qty - back.qty)::numeric / NULLIF(oi.qty, 0))`;
