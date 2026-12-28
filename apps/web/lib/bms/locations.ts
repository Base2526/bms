// =============================================================
// BMS Locations — สาขา/จุดเก็บสต็อก (migration 7.84)
// -------------------------------------------------------------
// สต็อก ออร์เดอร์ และ movement ทุกแถวผูกกับสาขาแล้ว ตั้งแต่ 7.84
// ร้านที่มีสาขาเดียวไม่ได้รับผลกระทบอะไร — call site ที่ยังไม่รู้จักสาขา
// เรียก resolveDefaultLocationId* เพื่อได้สาขานั้น พฤติกรรมจึงเหมือนเดิมทุกประการ
//
// การโอนย้ายสต็อกข้ามสาขา + นับสต็อกแยกสาขา ต่อเข้ากับของจริงแล้วที่ 7.98
// (ดู checklist ก่อนเปิดสาขาที่สองของร้านไหนก็ตามที่
// docs/business/inventory.md § Go-live checklist multi-branch)
//
// การ "สร้างสาขาใหม่" เอง (upsertLocation) มาเปิดที่ 9.1 — ก่อนหน้านี้ตาราง
// พร้อมมาตั้งแต่ 7.84 แต่ไม่มีทางสร้างจากแอปเลยสักจุด มีแต่ query อ่านอย่างเดียว
// =============================================================

import type { PoolClient } from "pg";
import { requireCapacityForUpsert } from "./entitlements";
import { getClient, query } from "@/lib/db";
import { beginTenantTx } from "./tenant";
import { normalizeLocationParking, publicLocationParking, readLocationParking, type LocationParking } from "./locationParking";
import { resolveThaiAddressCodesInTx, type ThaiAddressCodes } from "./thaiAddress";
import { readTenantDeploymentProfileInTx } from "./businessModules";

export const DEFAULT_LOCATION_CODE = "MAIN";
const defaultLocationSql = `SELECT id FROM bms_locations
      WHERE tenant_id = $1 AND active
      ORDER BY (code = $2) DESC, is_head_office DESC, created_at
      LIMIT 1`;

export type BmsLocation = {
  id: string;
  code: string;
  name: string;
  branchCode: string;
  isHeadOffice: boolean;
  vatCode: string | null;
  address: string | null;
  provinceCode: string | null; districtCode: string | null; subdistrictCode: string | null;
  province: string | null; district: string | null; subdistrict: string | null; postcode: string | null;
  phone: string | null;
  pharmacyLicenseNo: string | null;
  pharmacistName: string | null;
  pharmacistLicenseNo: string | null;
  active: boolean;
  parking: LocationParking;
  pickupQueue: PickupQueueLocationSettings;
};

export type PickupQueueLocationSettings = {
  enabled: boolean;
  autoHideMinutes: number;
  showPreparing: boolean;
  boardMessage: string | null;
  prefix: string;
  startNo: number;
  spotlightSeconds: number;
  voiceMode: "AI_STUDIO" | "VOICE_CHIME" | "CHIME" | "OFF";
  voiceLanguage: "th" | "en";
  voiceRepeat: number;
  voiceVolume: number;
};

function mapRow(r: any): BmsLocation {
  return {
    id: r.id,
    code: r.code,
    name: r.name,
    branchCode: r.branch_code,
    isHeadOffice: r.is_head_office,
    vatCode: r.vat_code ?? null,
    address: r.address ?? null,
    provinceCode:r.province_code??null,districtCode:r.district_code??null,subdistrictCode:r.subdistrict_code??null,
    province:r.province??null,district:r.district??null,subdistrict:r.subdistrict??null,postcode:r.postcode??null,
    phone: r.phone ?? null,
    pharmacyLicenseNo: r.pharmacy_license_no ?? null,
    pharmacistName: r.pharmacist_name ?? null,
    pharmacistLicenseNo: r.pharmacist_license_no ?? null,
    active: r.active,
    parking: readLocationParking(r.parking_info),
    pickupQueue: {
      enabled: r.pickup_queue_enabled === true,
      autoHideMinutes: Number(r.pickup_queue_auto_hide_minutes ?? 30),
      showPreparing: r.pickup_queue_show_preparing !== false,
      boardMessage: r.pickup_queue_board_message ?? null,
      prefix: String(r.pickup_queue_prefix ?? ""),
      startNo: Number(r.pickup_queue_start_no ?? 1),
      spotlightSeconds: Number(r.pickup_queue_spotlight_seconds ?? 12),
      voiceMode: r.pickup_queue_voice_mode ?? "AI_STUDIO",
      voiceLanguage: r.pickup_queue_voice_language ?? "th",
      voiceRepeat: Number(r.pickup_queue_voice_repeat ?? 1),
      voiceVolume: Number(r.pickup_queue_voice_volume ?? 80),
    },
  };
}

/**
 * สาขาเริ่มต้นของร้าน — MAIN ก่อน ถ้าไม่มีก็สำนักงานใหญ่ ถ้าไม่มีอีกก็สาขาที่เก่าสุด
 * throw เมื่อร้านไม่มีสาขาเลย เพราะเขียนสต็อกต่อไม่ได้ (7.84 seed ให้ทุกร้านแล้ว
 * — ถ้าเจอ error นี้แปลว่าร้านถูกสร้างหลัง migration โดยไม่ได้สร้างสาขาให้)
 */
export async function resolveDefaultLocationIdInTx(
  client: PoolClient,
  tenantId: string
): Promise<string> {
  const res = await client.query<{ id: string }>(defaultLocationSql, [tenantId, DEFAULT_LOCATION_CODE]);
  const id = res.rows[0]?.id;
  if (!id) throw new Error(`ร้านนี้ยังไม่มีสาขา (tenant ${tenantId}) — สร้างสาขาก่อนจึงจะบันทึกสต็อกได้`);
  return id;
}

/** Public catalog reads may have no active selling branch; callers then hide checkout. */
export async function findDefaultLocationId(tenantId: string): Promise<string | null> {
  const res = await query<{ id: string }>(defaultLocationSql, [tenantId, DEFAULT_LOCATION_CODE]);
  return res.rows[0]?.id ?? null;
}

export async function resolveDefaultLocationId(tenantId: string): Promise<string> {
  const client = await getClient();
  try {
    return await resolveDefaultLocationIdInTx(client, tenantId);
  } finally {
    client.release();
  }
}

export async function listLocations(tenantId: string): Promise<BmsLocation[]> {
  const res = await query(
    `SELECT * FROM bms_locations WHERE tenant_id = $1 ORDER BY is_head_office DESC, code`,
    [tenantId]
  );
  return res.rows.map(mapRow);
}

export async function userHasLocationScope(tenantId: string, userId: string): Promise<boolean> {
  const res = await query<{ scoped: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM bms_user_allowed_locations
        WHERE tenant_id = $1 AND user_id = $2
     ) AS scoped`,
    [tenantId, userId]
  );
  return Boolean(res.rows[0]?.scoped);
}

/** Channel and delivery accounts serve every branch, so staff limited to branches may not change them. */
export const SHOP_WIDE_SETTINGS_MESSAGE = "การเชื่อมต่อนี้ใช้ร่วมกันทุกสาขา บัญชีที่จำกัดสาขาแก้ไขหรือทดสอบไม่ได้";

export async function listLocationsForUser(tenantId: string, userId: string): Promise<BmsLocation[]> {
  if (!(await userHasLocationScope(tenantId, userId))) return listLocations(tenantId);
  const res = await query(
    `SELECT loc.*
       FROM bms_locations loc
       JOIN bms_user_allowed_locations al
         ON al.tenant_id = loc.tenant_id
        AND al.location_id = loc.id
      WHERE loc.tenant_id = $1 AND al.user_id = $2
      ORDER BY loc.is_head_office DESC, loc.code`,
    [tenantId, userId]
  );
  return res.rows.map(mapRow);
}

/**
 * Branch ids an actor may act on, or `null` when the actor has no branch restriction. Services take
 * this list and filter inside their own SQL so REST and GraphQL cannot drift apart.
 */
export async function allowedLocationIdsForUser(tenantId: string, userId: string): Promise<string[] | null> {
  if (!userId || !(await userHasLocationScope(tenantId, userId))) return userId ? null : [];
  return (await listLocationsForUser(tenantId, userId)).map((location) => location.id);
}

export type ReportLocationScope =
  | { ok: true; locationId: string | null }
  | { ok: false; reason: "OUT_OF_SCOPE" | "PICK_BRANCH" };

/**
 * Which branch a report may read for this user (POS + backend recheck 2026-12-07, K9a).
 * Unrestricted users (and system jobs without a user) keep the requested value, `null` = whole
 * shop. A branch-restricted user may read only one of their branches: an explicit branch must be in
 * scope, and without one a single-branch user gets that branch while anyone else must pick one,
 * because these reports filter by a single location.
 */
export async function resolveReportLocationScope(
  tenantId: string,
  userId: string | null,
  requested: string | null | undefined
): Promise<ReportLocationScope> {
  const wanted = requested || null;
  if (!userId) return { ok: true, locationId: wanted };
  const allowed = await allowedLocationIdsForUser(tenantId, userId);
  if (allowed === null) return { ok: true, locationId: wanted };
  if (wanted) return allowed.includes(wanted) ? { ok: true, locationId: wanted } : { ok: false, reason: "OUT_OF_SCOPE" };
  return allowed.length === 1 ? { ok: true, locationId: allowed[0] } : { ok: false, reason: "PICK_BRANCH" };
}

export const REPORT_SCOPE_MESSAGES = {
  OUT_OF_SCOPE: "ไม่มีสิทธิ์ดูรายงานของสาขานี้",
  PICK_BRANCH: "บัญชีนี้ดูได้เฉพาะบางสาขา — เลือกสาขาก่อนดูรายงาน",
} as const;

/** The same rule decides where staff may create an order; only the wording differs. */
export const ORDER_BRANCH_MESSAGES = {
  OUT_OF_SCOPE: "ไม่มีสิทธิ์สร้างออเดอร์ให้สาขานี้",
  PICK_BRANCH: "ต้องเลือกสาขาก่อนสร้างออเดอร์",
} as const;

export async function userCanAccessLocation(
  tenantId: string,
  userId: string,
  locationId: string | null | undefined
): Promise<boolean> {
  if (!(await userHasLocationScope(tenantId, userId))) return true;
  if (!locationId) return false;
  const res = await query<{ allowed: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM bms_user_allowed_locations
        WHERE tenant_id = $1 AND user_id = $2 AND location_id = $3
     ) AS allowed`,
    [tenantId, userId, locationId]
  );
  return Boolean(res.rows[0]?.allowed);
}

export async function getLocation(tenantId: string, locationId: string): Promise<BmsLocation | null> {
  const res = await query(
    `SELECT * FROM bms_locations WHERE tenant_id = $1 AND id = $2`,
    [tenantId, locationId]
  );
  return res.rowCount ? mapRow(res.rows[0]) : null;
}

/** จำนวนสาขาที่ยังใช้งาน — ใช้เป็น guard ของ call site ที่ยังไม่รองรับหลายสาขา */
export async function countActiveLocations(tenantId: string): Promise<number> {
  const res = await query<{ n: string }>(
    `SELECT count(*) AS n FROM bms_locations WHERE tenant_id = $1 AND active`,
    [tenantId]
  );
  return Number(res.rows[0]?.n ?? 0);
}

export type UpsertLocationInput = ThaiAddressCodes & {
  id?: string | null;
  code: string;
  name: string;
  branchCode: string;
  address?: string | null;
  phone?: string | null;
  active?: boolean | null;
  parking?: LocationParking | null;
  pickupQueue?: Partial<PickupQueueLocationSettings> | null;
};

const HEAD_OFFICE_BRANCH_CODE = "00000";

/**
 * สร้าง/แก้สาขา — รหัส (code) แก้ไม่ได้หลังสร้าง เหมือน upsertPosDevice
 * (ฝั่งฟอร์ม disable ช่องนี้ตอนแก้ไข) เพราะ ON CONFLICT ใช้ (tenant_id, code)
 * เป็น key จับคู่แถวเดิม เปลี่ยน code กลางทางจะกลายเป็นสร้างแถวใหม่แทนแก้ของเดิม
 *
 * ⚠️ is_head_office เป็น FALSE เสมอสำหรับแถวที่สร้างผ่านทางนี้ — คอลัมน์นี้
 * default เป็น TRUE ในตาราง (ออกแบบไว้ตอนร้านมีสาขาเดียว) ถ้าไม่บังคับเป็น FALSE
 * ตรงนี้ สาขาที่สองจะกลายเป็นสำนักงานใหญ่คู่ขนานไปด้วยเงียบ ๆ — แถวสำนักงานใหญ่จริง
 * มีอยู่แล้วจาก seed ตอน 7.84 หน้านี้ไม่มีทางเปลี่ยนธงนี้ได้ (ต้องแก้ตรง DB เท่านั้น)
 */
export async function upsertLocation(tenantId: string, input: UpsertLocationInput, actorId: string): Promise<BmsLocation> {
  const code = input.code.trim();
  const name = input.name.trim();
  const branchCode = input.branchCode.trim();
  if (!code) throw new Error("ต้องระบุรหัสสาขา");
  if (!name) throw new Error("ต้องระบุชื่อสาขา");
  if (!branchCode) throw new Error("ต้องระบุเลขที่สาขา (branch code)");
  if (branchCode === HEAD_OFFICE_BRANCH_CODE && !input.id) {
    throw new Error(`เลขที่สาขา ${HEAD_OFFICE_BRANCH_CODE} สงวนไว้สำหรับสำนักงานใหญ่เท่านั้น — ตั้งเลขอื่นให้สาขาใหม่`);
  }

  if (!actorId) throw new Error("FORBIDDEN");
  const parking = input.parking == null ? null : normalizeLocationParking(input.parking);
  const pickupQueue = input.pickupQueue;
  const autoHideMinutes = Math.trunc(Number(pickupQueue?.autoHideMinutes ?? 30));
  if (!Number.isFinite(autoHideMinutes) || autoHideMinutes < 0 || autoHideMinutes > 1440) {
    throw new Error("เวลาล้างเลขคิวต้องอยู่ระหว่าง 0-1440 นาที");
  }
  const boardMessage = pickupQueue?.boardMessage == null
    ? null
    : String(pickupQueue.boardMessage).trim() || null;
  if (boardMessage && boardMessage.length > 120) throw new Error("ข้อความบนจอคิวยาวเกิน 120 ตัวอักษร");
  const prefix = String(pickupQueue?.prefix ?? "").trim().toUpperCase();
  if (!/^[A-Z]?$/.test(prefix)) throw new Error("คำนำหน้าเลขคิวต้องเป็นอักษร A-Z ได้หนึ่งตัว");
  const startNo = Math.trunc(Number(pickupQueue?.startNo ?? 1));
  if (!Number.isFinite(startNo) || startNo < 1 || startNo > 9999) {
    throw new Error("เลขคิวเริ่มต้องอยู่ระหว่าง 1-9999");
  }
  const spotlightSeconds = Math.trunc(Number(pickupQueue?.spotlightSeconds ?? 12));
  if (!Number.isFinite(spotlightSeconds) || spotlightSeconds < 5 || spotlightSeconds > 60) {
    throw new Error("เวลาไฮไลต์คิวต้องอยู่ระหว่าง 5-60 วินาที");
  }
  const voiceMode = String(pickupQueue?.voiceMode ?? "AI_STUDIO") as PickupQueueLocationSettings["voiceMode"];
  if (!["AI_STUDIO", "VOICE_CHIME", "CHIME", "OFF"].includes(voiceMode)) throw new Error("โหมดเสียงเรียกคิวไม่ถูกต้อง");
  const voiceLanguage = String(pickupQueue?.voiceLanguage ?? "th") as PickupQueueLocationSettings["voiceLanguage"];
  if (!["th", "en"].includes(voiceLanguage)) throw new Error("ภาษาเสียงเรียกคิวไม่ถูกต้อง");
  const voiceRepeat = Math.trunc(Number(pickupQueue?.voiceRepeat ?? 1));
  if (!Number.isFinite(voiceRepeat) || voiceRepeat < 1 || voiceRepeat > 3) throw new Error("จำนวนครั้งที่เรียกต้องอยู่ระหว่าง 1-3");
  const voiceVolume = Math.trunc(Number(pickupQueue?.voiceVolume ?? 80));
  if (!Number.isFinite(voiceVolume) || voiceVolume < 0 || voiceVolume > 100) throw new Error("ระดับเสียงต้องอยู่ระหว่าง 0-100");
  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId, { editorId: actorId });
    await requireCapacityForUpsert(tenantId, "branches", code, client);
    const existing = await client.query(
      `SELECT id, code FROM bms_locations WHERE tenant_id = $1 AND (id = $2::uuid OR code = $3) FOR UPDATE`,
      [tenantId, input.id ?? null, code]
    );
    const current = existing.rows[0];
    if (input.id && (!current || existing.rows.length !== 1 || current.id !== input.id || current.code !== code)) {
      throw new Error("Location id/code mismatch or location not found");
    }
    const deployment = await readTenantDeploymentProfileInTx(client, tenantId);
    if (deployment.branchPolicyEnforced) {
      if (code !== DEFAULT_LOCATION_CODE || (current && current.code !== DEFAULT_LOCATION_CODE)) {
        throw new Error("OFFLINE_LOCAL_SINGLE_MAIN_BRANCH");
      }
      if (input.active === false) throw new Error("OFFLINE_LOCAL_MAIN_BRANCH_REQUIRED");
      if (!current) {
        const count = await client.query<{ n: number }>(
          `SELECT COUNT(*)::int AS n FROM bms_locations WHERE tenant_id = $1`, [tenantId]);
        if (count.rows[0].n > 0) throw new Error("OFFLINE_LOCAL_SINGLE_MAIN_BRANCH");
      }
    }
    const access = await client.query(
      `SELECT EXISTS (SELECT 1 FROM bms_user_allowed_locations WHERE tenant_id = $1 AND user_id = $2) AS scoped,
              EXISTS (SELECT 1 FROM bms_user_allowed_locations WHERE tenant_id = $1 AND user_id = $2 AND location_id = $3) AS allowed`,
      [tenantId, actorId, current?.id ?? null]
    );
    if (access.rows[0]?.scoped && !access.rows[0]?.allowed) throw new Error("FORBIDDEN");
    const structuredAddress = await resolveThaiAddressCodesInTx(client, input);
    const res = await client.query<any>(
      `INSERT INTO bms_locations (id, tenant_id, code, name, branch_code, address, phone, active, is_head_office, parking_info,
        province_code,district_code,subdistrict_code,province,district,subdistrict,postcode,
        pickup_queue_enabled,pickup_queue_auto_hide_minutes,pickup_queue_show_preparing,pickup_queue_board_message,
        pickup_queue_prefix,pickup_queue_start_no,pickup_queue_spotlight_seconds,pickup_queue_voice_mode,
        pickup_queue_voice_language,pickup_queue_voice_repeat,pickup_queue_voice_volume)
       VALUES (COALESCE($1::uuid, gen_random_uuid()), $2, $3, $4, $5, $6, $7, COALESCE($8, TRUE), FALSE,
               COALESCE($9::jsonb, '{"status":"UNKNOWN","published":false}'::jsonb),$10,$11,$12,$13,$14,$15,$16,
               COALESCE($17,FALSE),COALESCE($18::int,30),COALESCE($19,TRUE),$20,
               COALESCE($21,''),COALESCE($22::int,1),COALESCE($23::int,12),COALESCE($24,'AI_STUDIO'),
               COALESCE($25,'th'),COALESCE($26::int,1),COALESCE($27::int,80))
       ON CONFLICT (tenant_id, code)
       DO UPDATE SET name = EXCLUDED.name,
                     branch_code = EXCLUDED.branch_code,
                     address = EXCLUDED.address,
                     phone = EXCLUDED.phone,
                     active = EXCLUDED.active,
                     parking_info = COALESCE($9::jsonb, bms_locations.parking_info),
                     province_code=EXCLUDED.province_code,district_code=EXCLUDED.district_code,
                     subdistrict_code=EXCLUDED.subdistrict_code,province=EXCLUDED.province,
                     district=EXCLUDED.district,subdistrict=EXCLUDED.subdistrict,postcode=EXCLUDED.postcode,
                     pickup_queue_enabled=CASE WHEN $28 THEN EXCLUDED.pickup_queue_enabled ELSE bms_locations.pickup_queue_enabled END,
                     pickup_queue_auto_hide_minutes=CASE WHEN $28 THEN EXCLUDED.pickup_queue_auto_hide_minutes ELSE bms_locations.pickup_queue_auto_hide_minutes END,
                     pickup_queue_show_preparing=CASE WHEN $28 THEN EXCLUDED.pickup_queue_show_preparing ELSE bms_locations.pickup_queue_show_preparing END,
                     pickup_queue_board_message=CASE WHEN $28 THEN EXCLUDED.pickup_queue_board_message ELSE bms_locations.pickup_queue_board_message END,
                     pickup_queue_prefix=CASE WHEN $28 THEN EXCLUDED.pickup_queue_prefix ELSE bms_locations.pickup_queue_prefix END,
                     pickup_queue_start_no=CASE WHEN $28 THEN EXCLUDED.pickup_queue_start_no ELSE bms_locations.pickup_queue_start_no END,
                     pickup_queue_spotlight_seconds=CASE WHEN $28 THEN EXCLUDED.pickup_queue_spotlight_seconds ELSE bms_locations.pickup_queue_spotlight_seconds END,
                     pickup_queue_voice_mode=CASE WHEN $28 THEN EXCLUDED.pickup_queue_voice_mode ELSE bms_locations.pickup_queue_voice_mode END,
                     pickup_queue_voice_language=CASE WHEN $28 THEN EXCLUDED.pickup_queue_voice_language ELSE bms_locations.pickup_queue_voice_language END,
                     pickup_queue_voice_repeat=CASE WHEN $28 THEN EXCLUDED.pickup_queue_voice_repeat ELSE bms_locations.pickup_queue_voice_repeat END,
                     pickup_queue_voice_volume=CASE WHEN $28 THEN EXCLUDED.pickup_queue_voice_volume ELSE bms_locations.pickup_queue_voice_volume END,
                     updated_at = now()
       RETURNING *`,
      [input.id ?? null, tenantId, code, name, branchCode, input.address ?? null, input.phone ?? null, input.active ?? null,
        parking == null ? null : JSON.stringify(parking),structuredAddress?.provinceCode??null,
        structuredAddress?.districtCode??null,structuredAddress?.subdistrictCode??null,
        structuredAddress?.province??null,structuredAddress?.district??null,structuredAddress?.subdistrict??null,
        structuredAddress?.postcode??input.postcode??null,
        pickupQueue?.enabled ?? false, autoHideMinutes, pickupQueue?.showPreparing ?? true, boardMessage,
        prefix, startNo, spotlightSeconds, voiceMode, voiceLanguage, voiceRepeat, voiceVolume,
        pickupQueue != null]
    );
    await client.query("COMMIT");
    return mapRow(res.rows[0]);
  } catch (e: any) {
    await client.query("ROLLBACK");
    if (e?.code === "23505") {
      if (String(e.constraint ?? "").includes("branch_code")) {
        throw new Error(`เลขที่สาขา ${branchCode} ถูกใช้ไปแล้วในร้านนี้`);
      }
      throw new Error(`รหัสสาขา "${code}" ถูกใช้ไปแล้ว`);
    }
    throw e;
  } finally {
    client.release();
  }
}

/** Customer-safe branch facts, independently of restaurant/board-game settings. */
export async function getCustomerBranchParking(tenantId: string, branch?: string) {
  if (branch != null && (typeof branch !== "string" || !branch.trim() || branch.length > 200)) {
    throw new Error("Invalid branch name");
  }
  const res = await query(
    `SELECT location.name, to_jsonb(location)->'parking_info' AS parking_info
       FROM bms_locations location
      WHERE location.tenant_id = $1 AND location.active
        AND ($2::text IS NULL OR location.name = $2)
      ORDER BY location.name, location.id LIMIT 21`,
    [tenantId, branch?.trim() ?? null]
  );
  return {
    branches: res.rows.slice(0, 20).map(row => ({ name: row.name, parking: publicLocationParking(row.parking_info) })),
    truncated: res.rows.length > 20,
  };
}
