import type { PoolClient } from "pg";
import { retailKioskOrderLinesMatch } from "./retailKioskPolicy";

/** Called inside finalizePosSale's money/stock transaction, after PAID and before COMMIT. */
export async function linkRetailKioskSaleInTx(client: PoolClient, input: {
  tenantId: string; locationId: string; submissionId: string; orderId: string; cashierUserId: string;
}) {
  const rows = await client.query<{ status: string; order_id: string | null;
    items: Array<{ sku: string; size: string; qty: number }> }>(
    `SELECT status,order_id,items FROM bms_retail_kiosk_submissions
      WHERE tenant_id=$1 AND location_id=$2 AND id=$3 FOR UPDATE`,
    [input.tenantId, input.locationId, input.submissionId]);
  const row = rows.rows[0];
  if (!row || !(row.status === "ACCEPTED" || (row.status === "SOLD" && row.order_id === input.orderId)))
    throw new Error("คำขอ Kiosk ไม่อยู่สถานะรับขาย หรือถูกผูกกับบิลอื่นแล้ว");
  if (row.status === "SOLD") return;
  const actual = await client.query<{ product_sku: string; size: string; pack_qty: string;
    pack_code: string | null }>(`SELECT product_sku,size,COALESCE(pack_qty,qty) AS pack_qty,pack_code FROM bms_order_items
      WHERE tenant_id=$1 AND order_id=$2 ORDER BY product_sku,size`, [input.tenantId, input.orderId]);
  if (!retailKioskOrderLinesMatch(row.items, actual.rows)) {
    throw new Error("รายการในบิลไม่ตรงกับคำขอ Kiosk; ห้ามผูกที่มาของยอดขาย");
  }
  await client.query(`UPDATE bms_retail_kiosk_submissions SET status='SOLD',order_id=$4,updated_at=now()
    WHERE tenant_id=$1 AND location_id=$2 AND id=$3`,
    [input.tenantId, input.locationId, input.submissionId, input.orderId]);
  await client.query(`INSERT INTO bms_audit_log(tenant_id,actor,action,target,meta)
    VALUES ($1,$2,'retail.kiosk.sold',$3,$4::jsonb)`, [input.tenantId, input.cashierUserId,
      input.submissionId, JSON.stringify({ locationId: input.locationId, orderId: input.orderId })]);
}
