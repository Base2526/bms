import { createHash } from "crypto";
import { getClient } from "@/lib/db";
import { auditActorFromCtx, insertAuditInTx } from "./audit";
import { beginTenantTx } from "./tenant";

export type ReportEmailClaim = "NEW" | "CLAIMED" | "SENT" | "UNKNOWN";

function recipientHash(to: string): string {
  return createHash("sha256").update(to.trim().toLowerCase()).digest("hex");
}

function validActorId(value: string | null | undefined): string | null {
  return value && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value) ? value : null;
}

/** A unique database claim closes concurrent clicks and retries across web instances. */
export async function claimReportEmailAttempt(
  tenantId: string, fileId: number, to: string, ctx: any, historyRequestId: string | null = null,
): Promise<ReportEmailClaim> {
  const client = await getClient();
  const hash = recipientHash(to);
  const actor = auditActorFromCtx(ctx);
  const actorId = validActorId(actor.actorUserId);
  try {
    await beginTenantTx(client, tenantId, { editorId: actorId });
    if (historyRequestId && !validActorId(historyRequestId)) throw new Error("รหัสคำขอ AI ไม่ถูกต้อง");
    const inserted = await client.query(
      `INSERT INTO bms_report_email_attempts (tenant_id, file_id, recipient_hash, requested_by)
       VALUES ($1,$2,$3,$4) ON CONFLICT (tenant_id, file_id, recipient_hash) DO NOTHING
       RETURNING status`,
      [tenantId, fileId, hash, actorId],
    );
    const status: ReportEmailClaim = inserted.rowCount
      ? "NEW"
      : (await client.query<{ status: ReportEmailClaim }>(
          `SELECT status FROM bms_report_email_attempts
            WHERE tenant_id=$1 AND file_id=$2 AND recipient_hash=$3`,
          [tenantId, fileId, hash],
        )).rows[0]?.status ?? "UNKNOWN";
    if (historyRequestId) {
      const linked = await client.query(`UPDATE bms_ai_request_history
        SET proposal_state=$5 WHERE tenant_id=$1 AND id=$2 AND actor_user_id=$3
        AND proposal_file_id=$4 AND proposal_state='PENDING' AND expires_at>now()`,
        [tenantId,historyRequestId,actorId,fileId,
          status === "NEW" ? "CONFIRMED" : status === "SENT" ? "SENT" : "UNKNOWN"]);
      if (linked.rowCount !== 1) throw new Error("ไม่พบคำขอ AI ที่รอยืนยันสำหรับไฟล์นี้");
    }
    if (status === "NEW") {
      await insertAuditInTx(client, {
        tenantId, actor: actor.actor, actorUserId: actorId,
        actorKind: actorId ? "STAFF" : undefined,
        action: "report.email.claim", target: String(fileId),
        targetKind: "generated_report", source: "STAFF_ASSISTANT",
        meta: { recipientHash: hash },
        requestId: historyRequestId,
      });
    }
    await client.query("COMMIT");
    return status;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

/** A provider failure is uncertain: the same file/recipient must not be sent again blindly. */
export async function resolveReportEmailAttempt(input: {
  tenantId: string; fileId: number; to: string; status: "SENT" | "UNKNOWN";
  reportType: string; format: string; ctx: any;
  historyRequestId?: string | null;
}): Promise<void> {
  const client = await getClient();
  const actor = auditActorFromCtx(input.ctx);
  const actorId = validActorId(actor.actorUserId);
  try {
    await beginTenantTx(client, input.tenantId, { editorId: actorId });
    const updated = await client.query(
      `UPDATE bms_report_email_attempts SET status=$4, resolved_at=now()
        WHERE tenant_id=$1 AND file_id=$2 AND recipient_hash=$3 AND status='CLAIMED'`,
      [input.tenantId, input.fileId, recipientHash(input.to), input.status],
    );
    if (updated.rowCount !== 1) throw new Error("ไม่พบคำขอส่งรายงานที่รอยืนยันผล");
    if (input.historyRequestId) {
      await client.query(`UPDATE bms_ai_request_history SET proposal_state=$3
        WHERE tenant_id=$1 AND id=$2 AND proposal_file_id=$4 AND proposal_state='CONFIRMED'`,
        [input.tenantId,input.historyRequestId,input.status,input.fileId]);
    }
    await insertAuditInTx(client, {
      tenantId: input.tenantId,
      actor: actor.actor,
      actorUserId: actorId,
      actorKind: actorId ? "STAFF" : undefined,
      action: input.status === "SENT" ? "report.email" : "report.email.uncertain",
      target: String(input.fileId),
      targetKind: "generated_report",
      source: "STAFF_ASSISTANT",
      meta: { recipientHash: recipientHash(input.to), reportType: input.reportType, format: input.format },
      requestId: input.historyRequestId ?? null,
    });
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
