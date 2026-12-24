import { query } from "@/lib/db";
import { allowedLocationIdsForUser } from "./locations";

/** The carrier a customer chose on an earlier order. Ordering again offers it if the shop still uses it. */
export async function orderPreferredCarrier(tenantId: string, orderId: string): Promise<string | null> {
  return (await query<{ preferred_carrier: string | null }>(
    `SELECT preferred_carrier FROM bms_orders WHERE tenant_id = $1 AND id = $2`, [tenantId, orderId]
  )).rows[0]?.preferred_carrier ?? null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Branch of a payment: its order's, or the branch of the board-game booking it is a deposit for. */
const PAYMENT_LOCATION_SQL = `COALESCE(
  (SELECT o.location_id FROM bms_orders o WHERE o.tenant_id = bms_payments.tenant_id AND o.id = bms_payments.order_id),
  (SELECT w.location_id FROM bms_board_game_waitlist w
    WHERE w.tenant_id = bms_payments.tenant_id AND w.id = bms_payments.board_game_reservation_id))`;

export type BranchRecord = { orderId: string } | { paymentId: string } | { shipmentId: string };

/**
 * May this user act on the record's branch? One rule for REST, GraphQL and AI tools.
 * A user without a branch limit always may, and the service then answers for a missing record.
 * A member pass is sold for the whole shop, so its payment has no branch and is open to all.
 */
export async function canAccessRecordBranch(tenantId: string, userId: string, record: BranchRecord): Promise<boolean> {
  const id = "orderId" in record ? record.orderId : "paymentId" in record ? record.paymentId : record.shipmentId;
  if (!UUID.test(id)) return false;
  const allowed = await allowedLocationIdsForUser(tenantId, userId);
  if (allowed === null) return true;
  const sql = "orderId" in record
    ? `SELECT location_id = ANY($3::uuid[]) AS ok FROM bms_orders WHERE tenant_id = $1 AND id = $2`
    : "paymentId" in record
      ? `SELECT ${paymentInBranchesSql("$3")} AS ok FROM bms_payments WHERE tenant_id = $1 AND id = $2`
      : `SELECT o.location_id = ANY($3::uuid[]) AS ok FROM bms_shipments s
           JOIN bms_orders o ON o.tenant_id = s.tenant_id AND o.id = s.order_id
          WHERE s.tenant_id = $1 AND s.id = $2`;
  return (await query<{ ok: boolean | null }>(sql, [tenantId, id, allowed])).rows[0]?.ok === true;
}

/** The same rule for a stored slip image. A slip no payment points at is shown only without a branch limit. */
export async function canAccessPaymentSlip(tenantId: string, userId: string, fileId: number): Promise<boolean> {
  const allowed = await allowedLocationIdsForUser(tenantId, userId);
  if (allowed === null) return true;
  return Boolean((await query(
    `SELECT 1 FROM bms_payments
      WHERE tenant_id = $1 AND slip_url ~ $2 AND ${paymentInBranchesSql("$3")} LIMIT 1`,
    [tenantId, `/api/files/${Number(fileId)}([?#]|$)`, allowed]
  )).rowCount);
}

/** The list form of the same rule; `param` is a uuid[] placeholder such as "$7". */
export function paymentInBranchesSql(param: string): string {
  return `(COALESCE(${PAYMENT_LOCATION_SQL} = ANY(${param}::uuid[]), FALSE)
           OR (order_id IS NULL AND board_game_reservation_id IS NULL))`;
}
