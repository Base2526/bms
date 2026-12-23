import { createHash } from "crypto";
import type { PoolClient } from "pg";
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

/**
 * AI history is best effort, so its row may be missing, unfinished or expired. That must not stop an
 * e-mail a person confirmed; the attempt table alone prevents a second send. A live request that
 * belongs to another file or person is still refused.
 */
async function linkHistory(client: PoolClient, input: { tenantId: string; requestId: string; actorId: string | null;
  fileId: number; from: string; to: string }): Promise<boolean> {
  await client.query("SAVEPOINT ai_history_link");
  try {
    const linked = await client.query(`UPDATE bms_ai_request_history SET proposal_state=$5
      WHERE tenant_id=$1 AND id=$2 AND actor_user_id=$3 AND proposal_file_id=$4 AND proposal_state=$6 AND expires_at>now()`,
      [input.tenantId, input.requestId, input.actorId, input.fileId, input.to, input.from]);
    if (linked.rowCount === 1) return true;
    const other = await client.query(`SELECT 1 FROM bms_ai_request_history WHERE tenant_id=$1 AND id=$2 AND expires_at>now()
      AND (actor_user_id IS DISTINCT FROM $3::uuid OR (proposal_file_id IS NOT NULL AND proposal_file_id<>$4))`,
      [input.tenantId, input.requestId, input.actorId, input.fileId]);
    if (other.rowCount) throw new Error("ไม่พบคำขอ AI ที่รอยืนยันสำหรับไฟล์นี้");
    return false;
  } catch (error) {
    if ((error as { code?: string }).code !== "42P01") throw error;
    await client.query("ROLLBACK TO SAVEPOINT ai_history_link");
    return false;
  }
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
    const linked = historyRequestId ? await linkHistory(client, { tenantId, requestId: historyRequestId, actorId, fileId,
      from: "PENDING", to: status === "NEW" ? "CONFIRMED" : status === "SENT" ? "SENT" : "UNKNOWN" }) : false;
    if (status === "NEW") {
      await insertAuditInTx(client, {
        tenantId, actor: actor.actor, actorUserId: actorId,
        actorKind: actorId ? "STAFF" : undefined,
        action: "report.email.claim", target: String(fileId),
        targetKind: "generated_report", source: "STAFF_ASSISTANT",
        meta: { recipientHash: hash },
        requestId: linked ? historyRequestId : null,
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
    const linked = input.historyRequestId ? await linkHistory(client, { tenantId: input.tenantId,
      requestId: input.historyRequestId, actorId, fileId: input.fileId, from: "CONFIRMED", to: input.status }) : false;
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
      requestId: linked ? input.historyRequestId : null,
    });
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
