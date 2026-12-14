import type { PoolClient } from "pg";

type SourceType = "PAYMENT_SLIP" | "PACKING_ORDER";

const SOURCES = [
  {
    type: "PAYMENT_SLIP" as const,
    table: "bms_payments p JOIN bms_orders o ON o.tenant_id=p.tenant_id AND o.id=p.order_id",
    id: "p.id",
    location: "o.location_id",
    active: "p.status='PENDING' AND p.slip_url IS NOT NULL AND p.created_at < now()-interval '2 hours'",
    title: "ตรวจสลิปรออนุมัติ",
    titleEn: "Review a pending payment slip",
    impact: "ตรวจหลักฐานและยืนยันหรือปฏิเสธการชำระผ่านบริการรับเงิน",
    impactEn: "Review the evidence and confirm or reject payment through the payment service",
    link: "'/admin/payment?paymentId=' || p.id::text",
    dueHours: 4,
  },
  {
    type: "PACKING_ORDER" as const,
    table: "bms_orders o",
    id: "o.id",
    location: "o.location_id",
    active: "o.status='PACKING' AND o.updated_at < now()-interval '24 hours'",
    title: "เร่งออร์เดอร์แพ็กเกินกำหนด",
    titleEn: "Resolve an overdue packing order",
    impact: "ตรวจออร์เดอร์และดำเนินการส่งหรือแก้ปัญหาการแพ็ก",
    impactEn: "Review the order and ship it or resolve its packing issue",
    link: "'/admin/orders?orderId=' || o.id::text",
    dueHours: 4,
  },
] as const;

/** Runs inside refreshActions' tenant transaction. The two sources are exact records. */
export async function refreshActionSourceItemsInTx(client: PoolClient, tenantId: string): Promise<number> {
  let seen = 0;
  for (const source of SOURCES) {
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO bms_actions
         (tenant_id,action_key,category,priority,title,title_en,evidence,expected_impact,
          expected_impact_en,confidence,due_at,deep_link)
       SELECT $1, 'source:' || $2::text || ':' || ${source.id}::text, 'OPERATIONS','HIGH',
              $3,$4,jsonb_build_object('sourceType',$2::text),$5,$6,1,
              now()+make_interval(hours=>$7),${source.link}
         FROM ${source.table}
        WHERE ${source.id} IS NOT NULL AND ${source.location} IS NOT NULL
          AND ${source.type === "PAYMENT_SLIP" ? "p.tenant_id=$1" : "o.tenant_id=$1"}
          AND ${source.active}
       ON CONFLICT (tenant_id,action_key) DO UPDATE SET
         last_seen_at=now(), updated_at=now()
       WHERE bms_actions.status IN ('NEW','ACCEPTED')
       RETURNING id`,
      [tenantId, source.type, source.title, source.titleEn, source.impact, source.impactEn, source.dueHours],
    );
    seen += inserted.rowCount ?? 0;
    await client.query(
      `INSERT INTO bms_action_source_items
         (tenant_id,action_id,source_type,source_id,location_id,source_state)
       SELECT $1,a.id,$2::text,${source.id},${source.location},
              ${source.type === "PAYMENT_SLIP" ? "p.status" : "o.status"}
         FROM ${source.table}
         JOIN bms_actions a ON a.tenant_id=$1
           AND a.action_key='source:' || $2::text || ':' || ${source.id}::text
        WHERE ${source.type === "PAYMENT_SLIP" ? "p.tenant_id=$1" : "o.tenant_id=$1"}
          AND ${source.location} IS NOT NULL
          AND a.status IN ('NEW','ACCEPTED')
       ON CONFLICT (tenant_id,source_type,source_id) DO UPDATE SET
         last_seen_at=now(), source_state=EXCLUDED.source_state`,
      [tenantId, source.type],
    );
  }

  // Only a persisted terminal source state proves resolution. A missing row or a failed
  // source read must remain open for a human to investigate.
  await client.query(
    `UPDATE bms_action_source_items s SET source_state=p.status,
        resolution_state='RESOLVED',verified_at=now(),resolved_at=now()
       FROM bms_payments p
      WHERE s.tenant_id=$1 AND s.source_type='PAYMENT_SLIP' AND s.resolution_state='OPEN'
        AND p.tenant_id=s.tenant_id AND p.id=s.source_id AND p.status<>'PENDING'`,
    [tenantId],
  );
  await client.query(
    `UPDATE bms_action_source_items s SET source_state=o.status,
        resolution_state='RESOLVED',verified_at=now(),resolved_at=now()
       FROM bms_orders o
      WHERE s.tenant_id=$1 AND s.source_type='PACKING_ORDER' AND s.resolution_state='OPEN'
        AND o.tenant_id=s.tenant_id AND o.id=s.source_id AND o.status<>'PACKING'`,
    [tenantId],
  );
  const expired = await client.query<{ id: string; from_status: string }>(
    `WITH changed AS (
       UPDATE bms_actions a SET status='EXPIRED',expired_at=now(),updated_at=now(),
         status_reason='source_resolved'
         FROM bms_action_source_items s
        WHERE a.tenant_id=$1 AND s.tenant_id=a.tenant_id AND s.action_id=a.id
          AND s.resolution_state='RESOLVED' AND a.status IN ('NEW','ACCEPTED')
        RETURNING a.id, CASE WHEN a.accepted_at IS NULL THEN 'NEW' ELSE 'ACCEPTED' END AS from_status
     )
     INSERT INTO bms_action_events (tenant_id,action_id,from_status,to_status,reason,meta)
     SELECT $1,id,from_status,'EXPIRED','source_resolved','{"source":"verified_refresh"}'::jsonb
       FROM changed RETURNING action_id AS id,from_status`,
    [tenantId],
  );
  if (expired.rowCount) {
    await client.query(
      `INSERT INTO bms_audit_log (tenant_id,actor,action,target,meta)
       SELECT $1,'system:action-refresh','action.source_resolved',s.action_id::text,
              jsonb_build_object('sourceType',s.source_type,'sourceId',s.source_id)
         FROM bms_action_source_items s
        WHERE s.tenant_id=$1 AND s.action_id=ANY($2::uuid[])`,
      [tenantId, expired.rows.map((item) => item.id)],
    );
  }
  return seen;
}

/** Locks the item and source until the action transition commits. */
export async function verifyActionSourceResolvedInTx(
  client: PoolClient, tenantId: string, actionId: string,
): Promise<{ sourceType: SourceType; sourceId: string; state: string } | null> {
  const item = await client.query<{ source_type: SourceType; source_id: string }>(
    `SELECT source_type,source_id FROM bms_action_source_items
      WHERE tenant_id=$1 AND action_id=$2 FOR UPDATE`,
    [tenantId, actionId],
  );
  if (!item.rowCount) return null;
  const source = item.rows[0];
  const table = source.source_type === "PAYMENT_SLIP" ? "bms_payments" : "bms_orders";
  const current = await client.query<{ status: string }>(
    `SELECT status FROM ${table} WHERE tenant_id=$1 AND id=$2 FOR SHARE`,
    [tenantId, source.source_id],
  );
  if (!current.rowCount) throw new Error("SOURCE_UNAVAILABLE");
  const state = current.rows[0].status;
  if ((source.source_type === "PAYMENT_SLIP" && state === "PENDING") ||
      (source.source_type === "PACKING_ORDER" && state === "PACKING")) {
    throw new Error("SOURCE_STILL_OPEN");
  }
  await client.query(
    `UPDATE bms_action_source_items SET source_state=$3,resolution_state='RESOLVED',
       verified_at=now(),resolved_at=now() WHERE tenant_id=$1 AND action_id=$2`,
    [tenantId, actionId, state],
  );
  return { sourceType: source.source_type, sourceId: source.source_id, state };
}
