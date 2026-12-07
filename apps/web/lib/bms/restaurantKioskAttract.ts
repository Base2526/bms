import type { PoolClient } from "pg";
import { getClient } from "@/lib/db";
import { beginTenantTx } from "./tenant";
import { kioskTenantRead } from "./restaurantKioskTenantRead";
import { restaurantKioskScope } from "./restaurantKiosk";
import { isKioskAttractLocationId, normalizeKioskAttractSchedule } from "@/lib/kioskAttract";

export type AttractImage = {
  id: string; fileId: number; status: "DRAFT" | "PUBLISHED"; sortOrder: number;
  startsAt: string | null; endsAt: string | null; url: string;
};
export class KioskAttractError extends Error {
  constructor(message: string, readonly status: 400 | 403 | 404 | 409 = 400) { super(message); }
}
const iso = (date: Date | string | null) => date ? new Date(date).toISOString() : null;
const adminUrl = (id: string) => `/api/bms/restaurant-kiosk-attract/${id}/image`;
const publicUrl = (token: string, id: string) =>
  `/api/bms/restaurant-kiosk/${encodeURIComponent(token)}/attract/${id}`;

async function assertBranch(client: PoolClient, tenantId: string, locationId: string, actorId: string) {
  // A branch outside this tenant is indistinguishable from a missing branch.
  // A same-tenant active branch denied by the actor's location scope is 403.
  const branch = await client.query<{ active: boolean; restaurant: boolean }>(
    `SELECT l.active, EXISTS (SELECT 1 FROM bms_store_profile p
       WHERE p.tenant_id=$1 AND p.business_archetype='restaurant') AS restaurant
       FROM bms_locations l WHERE l.tenant_id=$1 AND l.id=$2`,
    [tenantId, locationId]);
  if (!branch.rows[0]?.active || !branch.rows[0]?.restaurant) {
    throw new KioskAttractError("location unavailable", 404);
  }
  const access = await client.query<{ allowed: boolean }>(
    `SELECT (NOT EXISTS (SELECT 1 FROM bms_user_allowed_locations a
       WHERE a.tenant_id=$1 AND a.user_id=$3)
      OR EXISTS (SELECT 1 FROM bms_user_allowed_locations a
       WHERE a.tenant_id=$1 AND a.user_id=$3 AND a.location_id=$2)) AS allowed`,
    [tenantId, locationId, actorId]);
  if (!access.rows[0]?.allowed) throw new KioskAttractError("forbidden", 403);
}
async function tx<T>(tenantId: string, actorId: string, work: (client: PoolClient) => Promise<T>) {
  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId, { editorId: actorId });
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) { await client.query("ROLLBACK"); throw error; }
  finally { client.release(); }
}
function mapRow(row: any): AttractImage {
  return { id: row.id, fileId: Number(row.file_id), status: row.status,
    sortOrder: Number(row.sort_order), startsAt: iso(row.starts_at), endsAt: iso(row.ends_at),
    url: adminUrl(row.id) };
}
export async function listKioskAttractImages(tenantId: string, locationId: string, actorId: string) {
  if (!isKioskAttractLocationId(locationId)) throw new KioskAttractError("invalid location");
  return tx(tenantId, actorId, async (client) => {
    await assertBranch(client, tenantId, locationId, actorId);
    const rows = await client.query(`SELECT id,file_id,status,sort_order,starts_at,ends_at
      FROM bms_restaurant_kiosk_attract_media WHERE tenant_id=$1 AND location_id=$2
      ORDER BY sort_order,created_at`, [tenantId, locationId]);
    return rows.rows.map(mapRow);
  });
}
export async function createKioskAttractDraft(tenantId: string, locationId: string, actorId: string, fileId: number) {
  if (!isKioskAttractLocationId(locationId) || !Number.isSafeInteger(fileId) || fileId <= 0) throw new KioskAttractError("invalid image");
  return tx(tenantId, actorId, async (client) => {
    await assertBranch(client, tenantId, locationId, actorId);
    await client.query(`SELECT id FROM bms_locations WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [tenantId, locationId]);
    const count = await client.query(`SELECT count(*)::int AS total FROM bms_restaurant_kiosk_attract_media
      WHERE tenant_id=$1 AND location_id=$2`, [tenantId, locationId]);
    if (count.rows[0].total >= 3) throw new KioskAttractError("สูงสุด 3 ภาพ กรุณาลบภาพเก่าก่อน", 409);
    const valid = await client.query(`SELECT public.bms_kiosk_attract_image_valid($1,$2) AS valid`, [tenantId, fileId]);
    if (valid.rows[0]?.valid !== true) throw new KioskAttractError("ไฟล์ภาพไม่ถูกต้อง");
    const created = await client.query(`INSERT INTO bms_restaurant_kiosk_attract_media
      (tenant_id,location_id,file_id,sort_order) VALUES ($1,$2,$3,$4)
      RETURNING id,file_id,status,sort_order,starts_at,ends_at`, [tenantId, locationId, fileId, count.rows[0].total]);
    await client.query(`INSERT INTO bms_audit_log (tenant_id,actor,action,target,meta)
      VALUES ($1,$2,'restaurant.kiosk.attract_draft',$3,'{}'::jsonb)`, [tenantId, actorId, created.rows[0].id]);
    return mapRow(created.rows[0]);
  });
}
export type AttractChange = { action: "publish" | "unpublish" | "delete";
  startsAt?: string | null; endsAt?: string | null; sortOrder?: number; confirmed: boolean };
export async function changeKioskAttractImage(tenantId: string, locationId: string, actorId: string,
  id: string, change: AttractChange) {
  if (!isKioskAttractLocationId(id) || !isKioskAttractLocationId(locationId) || !change || change.confirmed !== true
    || !["publish", "unpublish", "delete"].includes(change.action))
    throw new KioskAttractError("invalid request");
  let startsAt: string | null, endsAt: string | null;
  try {
    startsAt = change.action === "publish" ? normalizeKioskAttractSchedule(change.startsAt) : null;
    endsAt = change.action === "publish" ? normalizeKioskAttractSchedule(change.endsAt) : null;
  } catch { throw new KioskAttractError("เวลาไม่ถูกต้อง"); }
  if (startsAt && endsAt && endsAt <= startsAt) throw new KioskAttractError("วันสิ้นสุดต้องหลังวันเริ่ม");
  const sortOrder = change.action === "publish" ? change.sortOrder ?? 0 : 0;
  if (!Number.isInteger(sortOrder) || sortOrder < 0 || sortOrder > 2) throw new KioskAttractError("ลำดับภาพไม่ถูกต้อง");
  return tx(tenantId, actorId, async (client) => {
    await assertBranch(client, tenantId, locationId, actorId);
    await client.query(`SELECT id FROM bms_locations WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [tenantId, locationId]);
    const row = await client.query(`SELECT id,file_id FROM bms_restaurant_kiosk_attract_media
      WHERE tenant_id=$1 AND location_id=$2 AND id=$3 FOR UPDATE`, [tenantId, locationId, id]);
    if (!row.rowCount) throw new KioskAttractError("not found", 404);
    if (change.action === "publish") {
      const valid = await client.query(`SELECT public.bms_kiosk_attract_image_valid($1,$2) AS valid`,
        [tenantId, row.rows[0].file_id]);
      if (valid.rows[0]?.valid !== true) throw new KioskAttractError("ไฟล์ภาพไม่พร้อมเผยแพร่", 409);
    }
    if (change.action === "delete") await client.query(`DELETE FROM bms_restaurant_kiosk_attract_media
      WHERE tenant_id=$1 AND location_id=$2 AND id=$3`, [tenantId, locationId, id]);
    else await client.query(`UPDATE bms_restaurant_kiosk_attract_media
      SET status=$4,
        starts_at=CASE WHEN $4='PUBLISHED' THEN $5 ELSE starts_at END,
        ends_at=CASE WHEN $4='PUBLISHED' THEN $6 ELSE ends_at END,
        sort_order=CASE WHEN $4='PUBLISHED' THEN $7 ELSE sort_order END,
        updated_at=now()
      WHERE tenant_id=$1 AND location_id=$2 AND id=$3`,
      [tenantId, locationId, id, change.action === "publish" ? "PUBLISHED" : "DRAFT", startsAt, endsAt, sortOrder]);
    await client.query(`INSERT INTO bms_audit_log (tenant_id,actor,action,target,meta)
      VALUES ($1,$2,$3,$4,'{}'::jsonb)`, [tenantId, actorId, `restaurant.kiosk.attract_${change.action}`, id]);
    return change.action === "delete" ? Number(row.rows[0].file_id) : null;
  });
}
export async function publicKioskAttractImages(token: string) {
  const scope = await restaurantKioskScope(token);
  try {
    return await kioskTenantRead(scope.tenantId, async (client) => {
      const rows = await client.query<{ id: string }>(`SELECT id FROM bms_restaurant_kiosk_attract_media
        WHERE tenant_id=$1 AND location_id=$2 AND status='PUBLISHED'
          AND (starts_at IS NULL OR starts_at<=now()) AND (ends_at IS NULL OR ends_at>now())
        ORDER BY sort_order,created_at LIMIT 3`, [scope.tenantId, scope.locationId]);
      return rows.rows.map((row) => ({ id: row.id, url: publicUrl(token, row.id) }));
    });
  } catch (error) {
    // An unapplied optional media migration must leave ordering available.
    if ((error as { code?: string }).code === "42P01") return [];
    throw error;
  }
}
export async function kioskAttractFile(tenantId: string, locationId: string, id: string,
  publishedOnly: boolean) {
  if (!isKioskAttractLocationId(id)) return null;
  const file = await kioskTenantRead(tenantId, (client) => client.query<{
    relpath: string; mimetype: string; size: number; checksum: string }>(
    `SELECT relpath,mimetype,size,checksum FROM public.bms_kiosk_attract_file($1,$2,$3,$4)`,
    [tenantId, locationId, id, publishedOnly]));
  return file.rows[0] ?? null;
}
