import "server-only";
import { query } from "@/lib/db";
import { runInTenantTransaction } from "./tenantTx";
import type { AdminRouteAuth } from "./adminRouteAuth";
import { assetPath, validateUiJourneyBundle, UiJourneyValidationError, type PublishInput } from "./uiJourneyBundle";
export { UiJourneyValidationError } from "./uiJourneyBundle";

type PlatformAuth = Extract<AdminRouteAuth, { ok: true }>;
function requirePlatform(auth: PlatformAuth): void {
  if (auth.admin.is_platform_admin !== true) throw new Error("FORBIDDEN");
}

export async function listPublishedUiJourneyReviews(auth: PlatformAuth) {
  requirePlatform(auth);
  const result = await query<{ id: string; flow_id: string; title: string; source_revision: string; published_at: string }>(
    `SELECT id, flow_id, title, source_revision, published_at
       FROM bms_ui_journey_reviews WHERE status = 'PUBLISHED'
      ORDER BY published_at DESC, id DESC LIMIT 100`
  );
  return result.rows;
}

export async function getPublishedUiJourneyReview(auth: PlatformAuth, id: string) {
  requirePlatform(auth);
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const result = await query<{ id: string; manifest: Record<string, unknown>; published_at: string }>(
    `SELECT id, manifest, published_at FROM bms_ui_journey_reviews WHERE id = $1 AND status = 'PUBLISHED'`, [id]
  );
  return result.rows[0] ?? null;
}

export async function getPublishedUiJourneyAsset(auth: PlatformAuth, id: string, path: string) {
  requirePlatform(auth);
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  let safePath: string;
  // A malformed path is a missing asset, not a system failure worth an error log.
  try { safePath = assetPath(path); } catch { return null; }
  const result = await query<{ mime_type: string; bytes: Buffer; sha256: string }>(
    `SELECT a.mime_type, a.bytes, a.sha256 FROM bms_ui_journey_assets a
       JOIN bms_ui_journey_reviews r ON r.id = a.review_id
      WHERE r.id = $1 AND r.status = 'PUBLISHED' AND a.asset_path = $2`, [id, safePath]
  );
  return result.rows[0] ?? null;
}

export async function publishUiJourneyReview(auth: PlatformAuth, input: PublishInput) {
  requirePlatform(auth);
  let checked: ReturnType<typeof validateUiJourneyBundle>;
  try { checked = validateUiJourneyBundle(input); }
  catch { throw new UiJourneyValidationError("Invalid review bundle or missing confirmation"); }
  const { assets, total } = checked;
  const actor = String(auth.adminId);
  const manifest: Record<string, unknown> = { ...checked.manifest, reviewer: actor };
  const auditTenantId = auth.admin.tenant_id || auth.tenantId;
  const { result } = await runInTenantTransaction(auditTenantId, actor, async client => {
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO bms_ui_journey_reviews (flow_id, title, source_revision, manifest, published_by, total_bytes)
       VALUES ($1,$2,$3,$4::jsonb,$5,$6) RETURNING id`,
      [manifest.flowId, manifest.title, manifest.revision, JSON.stringify(manifest), actor, total]
    );
    const id = inserted.rows[0].id;
    for (const asset of assets) {
      await client.query(
        `INSERT INTO bms_ui_journey_assets (review_id, asset_path, mime_type, sha256, bytes)
         VALUES ($1,$2,$3,$4,$5)`, [id, asset.path, asset.mime, asset.sha256, asset.bytes]
      );
    }
    await client.query(
      `INSERT INTO bms_audit_log (tenant_id, actor, action, target, meta)
       VALUES ($1,$2,'ui_journey.publish',$3,$4::jsonb)`,
      [auditTenantId, actor, id, JSON.stringify({ flowId: manifest.flowId, revision: manifest.revision, assetCount: assets.length })]
    );
    return id;
  });
  return result;
}

export async function revokeUiJourneyReview(auth: PlatformAuth, id: string, confirm: boolean) {
  requirePlatform(auth);
  if (!confirm || !/^[0-9a-f-]{36}$/i.test(id)) throw new UiJourneyValidationError("Invalid revocation confirmation");
  const actor = String(auth.adminId);
  const auditTenantId = auth.admin.tenant_id || auth.tenantId;
  const { result } = await runInTenantTransaction(auditTenantId, actor, async client => {
    const updated = await client.query(
      `UPDATE bms_ui_journey_reviews SET status = 'REVOKED', revoked_by = $2, revoked_at = now()
        WHERE id = $1 AND status = 'PUBLISHED' RETURNING id`, [id, actor]
    );
    if (!updated.rowCount) return false;
    await client.query(
      `INSERT INTO bms_audit_log (tenant_id, actor, action, target, meta)
       VALUES ($1,$2,'ui_journey.revoke',$3,'{}'::jsonb)`, [auditTenantId, actor, id]
    );
    return true;
  });
  return result;
}
