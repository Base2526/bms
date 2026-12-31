import { buffetHeadSkus } from "./buffetHeadSkus";
import { listVariantBasePrices } from "./productPacks";
import { kioskQuoteChanged } from "./restaurantKioskReview";
import { kioskTenantRead } from "./restaurantKioskTenantRead";
import { usableStockSql } from "./lotQuality";
import { createHash, randomUUID } from "node:crypto";
import { RESERVATION_LOST, RestaurantCheckError } from "./restaurantPosErrors";
// คีย์ล็อกบิลมีสูตรเดียวทั้งระบบ (kitchen.ts ก็ขอล็อกตัวเดียวกันนี้ก่อนแตะแถวตั๋ว)
import { lockRestaurantCheckInTx as lockCheckInTx } from "./restaurantCheckLock";
import type { PoolClient } from "pg";
import { getClient, query } from "@/lib/db";
import { lockKitchenStockInTx, retryOnDeadlock } from "./stockDeadlock";
import { beginTenantTx } from "./tenant";
import { isCapabilityEnabledInTx } from "./storeCapabilities";
import { listPrimaryProductImages } from "./products";
import { kitchenStationColumnsSql } from "./kitchenStations";
import { isMenuSellable, type MenuStockPolicy } from "./menuAvailability";
import { restaurantMenuStartingPrice } from "./restaurantMenuStartingPrice";
import { ensureRestaurantItemSnapshotsInTx } from "./restaurantItemSnapshots";
import {
  afterOrderCancellationCommitted,
  cancelOrderInTx,
  createOrderInTx,
  type CreateOrderResult,
  type OrderItemInput,
} from "./orders";
import { enqueueOrderStatusEmailInTx } from "./orderNotify";
import {
  applyRestaurantPosPricingInTx,
  recordPosSale,
  resolvePosScan,
  type PosPaymentInput,
  type PosSaleLine,
  type PosSaleResult,
} from "./pos";

const OPEN_CHECK_STATUSES = ["OPEN", "CLOSING"] as const;
const SETTLEMENT_LEASE_MINUTES = 5;
export type RestaurantServiceMode = "DINE_IN" | "TAKEAWAY";

function normalizeRestaurantServiceMode(value: unknown): RestaurantServiceMode {
  return value === "TAKEAWAY" ? "TAKEAWAY" : "DINE_IN";
}

function takeawayLabel(id: string) {
  return `Take away #${id.slice(0, 8)}`;
}

type CheckItemRow = {
  id: string;
  product_sku: string;
  product_name: string;
  size: string;
  pack_qty: number;
  pack_code: string | null;
  unit_name: string | null;
  base_qty: number | null;
  pack_price: string | null;
  line_amount?: string | null;
  sent_at?: string | Date | null;
  kitchen_status?: string | null;
  modifier_codes: string[];
  modifier_names: string[];
  kitchen_note: string | null;
  status: "NEW" | "SENT" | "CANCELLED";
  round_no: number | null;
  created_at: Date | string;
};

function iso(value: Date | string | null) {
  if (value == null) return null;
  return value instanceof Date ? value.toISOString() : String(value);
}

function mapCheckItem(row: CheckItemRow) {
  const packPrice = row.pack_price == null ? null : Number(row.pack_price);
  return {
    id: row.id,
    sku: row.product_sku,
    productName: row.product_name,
    size: row.size,
    packQty: Number(row.pack_qty),
    packCode: row.pack_code,
    unitName: row.unit_name,
    baseQty: row.base_qty == null ? null : Number(row.base_qty),
    packPrice,
    // Exact immutable order-line amount (including modifier deltas) for receipt/customer-display
    // rendering. A NEW line has no authoritative order snapshot yet and deliberately stays null.
    lineAmount: row.line_amount == null ? null : Number(row.line_amount),
    modifierCodes: row.modifier_codes ?? [],
    modifierNames: row.modifier_names ?? [],
    kitchenNote: row.kitchen_note,
    status: row.status,
    roundNo: row.round_no == null ? null : Number(row.round_no),
    createdAt: iso(row.created_at),
    // เวลาที่ส่งครัวจริง — หัวข้อ "รอบ N · ส่งครัวแล้ว HH:MM" บนแผงบิลอ่านจากค่านี้
    sentAt: row.sent_at ? iso(row.sent_at) : null,
    // สถานะของตั๋วในครัวสำหรับบรรทัดนี้ (NEW/PREPARING/READY/SERVED/CANCELLED)
    //
    // **ต้องส่งออกไปให้หน้าขายเห็น** เพราะเมื่อบิลยัง OPEN การยกเลิกตั๋วจะตัดบรรทัด
    // ออกจากยอดให้ แต่ถ้าบิลกำลังคิดเงินหรือปิดแล้ว service แตะยอดไม่ได้ ตั๋วยังหายจาก
    // กระดานครัวได้และหน้าขายต้องบอกชัดว่ารายการนั้นยังถูกคิดเงินอยู่
    // ที่ไม่ได้ทำ · ค่านี้เป็น null ได้เมื่อบรรทัดยังไม่ถูกส่งครัว หรือร้านปิดคิวครัวไว้
    kitchenStatus: row.kitchen_status ?? null,
  };
}

/**
 * บิลโต๊ะหนึ่งใบทำทีละคำขอ — แต่ **ห้ามยึด client ของ pool ไว้ระหว่างรอ**
 *
 * เวอร์ชันแรกใช้ `pg_advisory_lock()` แบบ session ซึ่งต้องยืม client จาก pool มาถือไว้
 * ตลอดงานหนึ่งชิ้น แล้วงานข้างในยังต้องยืม client อีกใบเพื่อเปิดทรานแซกชัน · pool ของ
 * แอปตั้ง `POSTGRES_POOL_MAX` ค่าปริยาย 10 ดังนั้นแค่ 5 โต๊ะกดพร้อมกัน = client ครบ 10 ใบ
 * ถูกถือโดยตัวล็อกที่รออีก 5 ใบซึ่งไม่มีวันได้ → ทุก query ของ **ทั้ง instance** (ไม่ใช่แค่
 * ร้านอาหาร) ล้มด้วย connection timeout เป็นช่วง ๆ 10 วินาที
 *
 * ตอนนี้แยกเป็นสองชั้นที่ไม่กิน client:
 *  1. mutex ในโปรเซส เรียงคำขอของบิลเดียวกันใน instance เดียว (กดปุ่มรัว ๆ)
 *  2. `pg_advisory_xact_lock()` **ในทรานแซกชันของงานเอง** กันข้าม instance โดยไม่ต้อง
 *     ยืม connection เพิ่มเลย เพราะล็อกอยู่บน client เดียวกับที่เขียนอยู่แล้ว
 *
 * ความถูกต้องข้าม instance ไม่ได้พึ่งชั้นที่ 1: ทุกเส้นทางมีด่านของตัวเองในฐาน —
 * `status = 'OPEN'` + `FOR UPDATE` ตอนแก้รายการ, `version = $n` ตอนผูกออร์เดอร์,
 * unique index ของโต๊ะที่เปิดอยู่, และคีย์กันบิลซ้ำต่อ (บิล, version) ตอนจองสต็อก
 */
const checkMutexes = new Map<string, Promise<unknown>>();

export async function withCheckLock<T>(tenantId: string, checkId: string, work: () => Promise<T>): Promise<T> {
  const key = `${tenantId}:${checkId}`;
  const previous = checkMutexes.get(key) ?? Promise.resolve();
  const run = previous.catch(() => {}).then(work);
  // เก็บ promise ที่ "ไม่ throw" ไว้เป็นคิว ไม่ให้ error ของคำขอก่อนไปคว่ำคำขอถัดไป
  const queued = run.catch(() => {});
  checkMutexes.set(key, queued);
  try {
    return await run;
  } finally {
    if (checkMutexes.get(key) === queued) checkMutexes.delete(key);
  }
}


async function requireRestaurantTenant(tenantId: string) {
  const result = await query<{ business_archetype: string | null }>(
    `SELECT business_archetype FROM bms_store_profile WHERE tenant_id = $1`,
    [tenantId]
  );
  if (result.rows[0]?.business_archetype !== "restaurant") {
    throw new RestaurantCheckError("ฟังก์ชันนี้ใช้ได้เฉพาะร้านที่ตั้ง Shop archetype เป็น restaurant");
  }
}

export async function listRestaurantFloor(tenantId: string, locationId: string) {
  await requireRestaurantTenant(tenantId);
  const [areas, tables, takeawayChecks, customerSettings] = await Promise.all([
    query<any>(
      `SELECT a.id, a.name, a.sort_order,
              COUNT(t.id) FILTER (WHERE t.active)::integer AS table_count
         FROM bms_restaurant_areas a
         LEFT JOIN bms_restaurant_tables t
           ON t.tenant_id = a.tenant_id AND t.location_id = a.location_id AND t.area_id = a.id
        WHERE a.tenant_id = $1 AND a.location_id = $2 AND a.active
        GROUP BY a.id
        ORDER BY a.sort_order, a.name`,
      [tenantId, locationId]
    ),
    // โต๊ะหนึ่งมีบิลที่เปิดอยู่ได้หลายใบตั้งแต่ `9.63` (แยกบิล) — ต้องรวมเป็น array
    // ต่อโต๊ะ ไม่ใช่ join ตรง ๆ ไม่งั้นโต๊ะที่แยกบิลจะโผล่บนผังสองครั้ง
    query<any>(
      `WITH open_checks AS (
         SELECT c.id, c.table_id, c.status, c.guest_count, c.amount_due, c.opened_at,
                c.version, c.reserved_version, c.split_group_no, c.service_mode,
                COUNT(i.id) FILTER (WHERE i.status <> 'CANCELLED')::integer AS item_count,
                COUNT(i.id) FILTER (WHERE i.status = 'NEW')::integer AS unsent_count
           FROM bms_restaurant_checks c
           LEFT JOIN bms_restaurant_check_items i
             ON i.tenant_id = c.tenant_id AND i.check_id = c.id
          WHERE c.tenant_id = $1 AND c.location_id = $2 AND c.status = ANY($3::text[])
            AND c.service_mode = 'DINE_IN'
          GROUP BY c.id
       )
       SELECT t.id, t.area_id, t.code, t.name, t.seats, t.shape,
              t.position_x, t.position_y, t.sort_order, t.blocked, t.active,
              COALESCE(
                json_agg(
                  json_build_object(
                    'id', oc.id, 'status', oc.status, 'guestCount', oc.guest_count,
                    'amountDue', oc.amount_due, 'openedAt', oc.opened_at,
                    'itemCount', oc.item_count, 'unsentCount', oc.unsent_count,
                    'version', oc.version, 'reservedVersion', oc.reserved_version,
                    'splitGroupNo', oc.split_group_no, 'serviceMode', oc.service_mode
                  ) ORDER BY oc.split_group_no
                ) FILTER (WHERE oc.id IS NOT NULL),
                '[]'::json
              ) AS checks
         FROM bms_restaurant_tables t
         LEFT JOIN open_checks oc ON oc.table_id = t.id
        WHERE t.tenant_id = $1 AND t.location_id = $2 AND t.active
        GROUP BY t.id
        ORDER BY t.sort_order, t.code`,
      [tenantId, locationId, [...OPEN_CHECK_STATUSES]]
    ),
    query<any>(
      `SELECT c.id, c.status, c.guest_count, c.amount_due, c.opened_at,
              c.version, c.reserved_version, c.split_group_no, c.service_mode,
              COUNT(i.id) FILTER (WHERE i.status <> 'CANCELLED')::integer AS item_count,
              COUNT(i.id) FILTER (WHERE i.status = 'NEW')::integer AS unsent_count
         FROM bms_restaurant_checks c
         LEFT JOIN bms_restaurant_check_items i
           ON i.tenant_id = c.tenant_id AND i.check_id = c.id
        WHERE c.tenant_id = $1 AND c.location_id = $2
          AND c.status = ANY($3::text[]) AND c.service_mode = 'TAKEAWAY'
        GROUP BY c.id
        ORDER BY c.opened_at DESC, c.id DESC
        LIMIT 50`,
      [tenantId, locationId, [...OPEN_CHECK_STATUSES]]
    ),
    query<{ publish_restaurant_table_details: boolean }>(
      `SELECT publish_restaurant_table_details
         FROM bms_locations
        WHERE tenant_id = $1 AND id = $2`,
      [tenantId, locationId]
    ),
  ]);
  return {
    publishTableDetails: Boolean(customerSettings.rows[0]?.publish_restaurant_table_details),
    areas: areas.rows.map((row) => ({
      id: row.id,
      name: row.name,
      sortOrder: Number(row.sort_order),
      tableCount: Number(row.table_count),
    })),
    tables: tables.rows.map((row) => {
      const checks = (row.checks as any[]).map((entry) => ({
        id: String(entry.id),
        status: String(entry.status),
        guestCount: Number(entry.guestCount),
        amountDue: Number(entry.amountDue),
        openedAt: iso(entry.openedAt),
        itemCount: Number(entry.itemCount),
        unsentCount: Number(entry.unsentCount),
        version: Number(entry.version),
        reservedVersion: entry.reservedVersion == null ? null : Number(entry.reservedVersion),
        splitGroupNo: Number(entry.splitGroupNo),
        serviceMode: normalizeRestaurantServiceMode(entry.serviceMode),
      }));
      return {
        id: row.id,
        areaId: row.area_id,
        code: row.code,
        name: row.name,
        seats: Number(row.seats),
        shape: row.shape === "rect" ? "rect" : "round",
        positionX: Number(row.position_x),
        positionY: Number(row.position_y),
        blocked: Boolean(row.blocked),
        active: Boolean(row.active),
        status: row.blocked ? "BLOCKED" : checks.length ? "OCCUPIED" : "AVAILABLE",
        // บิลหลักของโต๊ะ = ใบที่เลขน้อยที่สุดที่ยังเปิดอยู่ · ไม่มีธง is_primary ให้ต้องดูแล
        // และเมื่อบิลหลักถูกคิดเงินไป ใบถัดไปเลื่อนขึ้นมาเป็นหลักเอง
        check: checks[0] ?? null,
        checks,
      };
    }),
    takeawayChecks: takeawayChecks.rows.map((row) => ({
      id: row.id,
      status: row.status,
      guestCount: Number(row.guest_count),
      amountDue: Number(row.amount_due),
      openedAt: iso(row.opened_at),
      itemCount: Number(row.item_count),
      unsentCount: Number(row.unsent_count),
      version: Number(row.version),
      reservedVersion: row.reserved_version == null ? null : Number(row.reserved_version),
      splitGroupNo: Number(row.split_group_no ?? 1),
      serviceMode: normalizeRestaurantServiceMode(row.service_mode),
      label: takeawayLabel(row.id),
    })),
  };
}

type RestaurantFloorActor = {
  tenantId: string;
  actorUserId: string;
};

type RestaurantTablePatch = {
  name?: string;
  seats?: number;
  shape?: "round" | "rect";
  blocked?: boolean;
  areaId?: string;
  positionX?: number;
  positionY?: number;
};

/**
 * สาขาเจ้าของโซน/โต๊ะ — ผู้เรียกใช้ตรวจขอบเขตสาขาของคนกด (bms_user_allowed_locations, 9.37)
 *
 * mutation ของผังร้านครึ่งหนึ่งรับมาแค่ `areaId`/`tableId` ไม่มีสาขาในอาร์กิวเมนต์ ถ้าไม่มีทาง
 * แปลงกลับเป็นสาขา ด่านขอบเขตสาขาจะครอบได้แค่ครึ่งเดียว ซึ่งเท่ากับไม่มี
 */
export async function locationOfRestaurantArea(tenantId: string, areaId: string) {
  const result = await query<{ location_id: string }>(
    `SELECT location_id FROM bms_restaurant_areas WHERE tenant_id = $1 AND id = $2`,
    [tenantId, areaId]
  );
  return result.rows[0]?.location_id ?? null;
}

export async function locationOfRestaurantTable(tenantId: string, tableId: string) {
  const result = await query<{ location_id: string }>(
    `SELECT location_id FROM bms_restaurant_tables WHERE tenant_id = $1 AND id = $2`,
    [tenantId, tableId]
  );
  return result.rows[0]?.location_id ?? null;
}

function floorName(value: string, label: string) {
  const name = String(value ?? "").trim();
  if (!name || name.length > 80) {
    throw new RestaurantCheckError(`${label}ต้องมีความยาว 1–80 ตัวอักษร`);
  }
  return name;
}

function floorInteger(value: number, label: string, min: number, max: number) {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new RestaurantCheckError(`${label}ต้องเป็นจำนวนเต็มระหว่าง ${min}–${max}`);
  }
  return value;
}

function duplicateAreaError(error: unknown) {
  const pgError = error as { code?: string; constraint?: string };
  if (pgError?.code === "23505" && pgError.constraint?.includes("restaurant_areas")) {
    return new RestaurantCheckError("มีชื่อโซนนี้ในสาขาแล้ว");
  }
  return error;
}

async function auditFloorInTx(
  client: Pick<PoolClient, "query">,
  input: RestaurantFloorActor,
  action: string,
  target: string,
  meta: Record<string, unknown> = {}
) {
  await client.query(
    `INSERT INTO bms_audit_log (tenant_id, actor, action, target, meta)
     VALUES ($1,$2,$3,$4,$5::jsonb)`,
    [input.tenantId, `user:${input.actorUserId}`, action, target, JSON.stringify(meta)]
  );
}

async function lockFloorConfigInTx(
  client: Pick<PoolClient, "query">,
  tenantId: string,
  locationId: string
) {
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
    `restaurant-floor:${tenantId}:${locationId}`,
  ]);
}

async function withFloorWrite<T>(
  input: RestaurantFloorActor,
  work: (client: PoolClient) => Promise<T>
) {
  await requireRestaurantTenant(input.tenantId);
  const client = await getClient();
  try {
    await beginTenantTx(client, input.tenantId, { editorId: input.actorUserId });
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch {}
    throw duplicateAreaError(error);
  } finally {
    client.release();
  }
}

export async function setRestaurantCustomerTableDetails(input: RestaurantFloorActor & {
  locationId: string;
  publishTableDetails: boolean;
}) {
  return withFloorWrite(input, async (client) => {
    await lockFloorConfigInTx(client, input.tenantId, input.locationId);
    const updated = await client.query(
      `UPDATE bms_locations
          SET publish_restaurant_table_details = $3, updated_at = now()
        WHERE tenant_id = $1 AND id = $2 AND active`,
      [input.tenantId, input.locationId, Boolean(input.publishTableDetails)]
    );
    if (!updated.rowCount) throw new RestaurantCheckError("ไม่พบสาขานี้");
    await auditFloorInTx(
      client,
      input,
      "restaurant.customer_table_details.update",
      input.locationId,
      { publishTableDetails: Boolean(input.publishTableDetails) }
    );
    return Boolean(input.publishTableDetails);
  });
}

export async function createRestaurantArea(input: RestaurantFloorActor & {
  locationId: string;
  name: string;
}) {
  const name = floorName(input.name, "ชื่อโซน");
  const areaId = await withFloorWrite(input, async (client) => {
    await lockFloorConfigInTx(client, input.tenantId, input.locationId);
    const location = await client.query(
      `SELECT 1 FROM bms_locations WHERE tenant_id = $1 AND id = $2 AND active FOR KEY SHARE`,
      [input.tenantId, input.locationId]
    );
    if (!location.rowCount) throw new RestaurantCheckError("ไม่พบสาขานี้");
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO bms_restaurant_areas (tenant_id, location_id, name, sort_order)
       VALUES ($1,$2,$3,COALESCE((
         SELECT MAX(sort_order) + 1 FROM bms_restaurant_areas
          WHERE tenant_id = $1 AND location_id = $2 AND active
       ),0)) RETURNING id`,
      [input.tenantId, input.locationId, name]
    );
    const id = inserted.rows[0].id;
    await auditFloorInTx(client, input, "restaurant.area.create", id, { locationId: input.locationId });
    return id;
  });
  const floor = await listRestaurantFloor(input.tenantId, input.locationId);
  return floor.areas.find((area) => area.id === areaId)!;
}

export async function renameRestaurantArea(input: RestaurantFloorActor & {
  areaId: string;
  name: string;
}) {
  const name = floorName(input.name, "ชื่อโซน");
  const locationId = await withFloorWrite(input, async (client) => {
    const updated = await client.query<{ location_id: string }>(
      `UPDATE bms_restaurant_areas SET name = $3, updated_at = now()
        WHERE tenant_id = $1 AND id = $2 AND active RETURNING location_id`,
      [input.tenantId, input.areaId, name]
    );
    if (!updated.rowCount) throw new RestaurantCheckError("ไม่พบโซนนี้");
    await auditFloorInTx(client, input, "restaurant.area.rename", input.areaId);
    return updated.rows[0].location_id;
  });
  const floor = await listRestaurantFloor(input.tenantId, locationId);
  return floor.areas.find((area) => area.id === input.areaId)!;
}

export async function reorderRestaurantAreas(input: RestaurantFloorActor & {
  locationId: string;
  orderedAreaIds: string[];
}) {
  await withFloorWrite(input, async (client) => {
    await lockFloorConfigInTx(client, input.tenantId, input.locationId);
    const ids = [...new Set(input.orderedAreaIds)];
    if (ids.length !== input.orderedAreaIds.length) {
      throw new RestaurantCheckError("รายการโซนเรียงลำดับมี id ซ้ำ");
    }
    const existing = await client.query<{ id: string }>(
      `SELECT id FROM bms_restaurant_areas
        WHERE tenant_id = $1 AND location_id = $2 AND active FOR UPDATE`,
      [input.tenantId, input.locationId]
    );
    const existingIds = new Set(existing.rows.map((row) => row.id));
    if (ids.length !== existingIds.size || ids.some((id) => !existingIds.has(id))) {
      throw new RestaurantCheckError("รายการโซนไม่ตรงกับโซนของสาขานี้");
    }
    for (const [sortOrder, id] of ids.entries()) {
      await client.query(
        `UPDATE bms_restaurant_areas SET sort_order = $4, updated_at = now()
          WHERE tenant_id = $1 AND location_id = $2 AND id = $3`,
        [input.tenantId, input.locationId, id, sortOrder]
      );
    }
    await auditFloorInTx(client, input, "restaurant.area.reorder", input.locationId, { orderedAreaIds: ids });
  });
  return (await listRestaurantFloor(input.tenantId, input.locationId)).areas;
}

export async function deleteRestaurantArea(input: RestaurantFloorActor & { areaId: string }) {
  return withFloorWrite(input, async (client) => {
    const discovered = await client.query<{ location_id: string }>(
      `SELECT location_id FROM bms_restaurant_areas
        WHERE tenant_id = $1 AND id = $2 AND active`,
      [input.tenantId, input.areaId]
    );
    if (!discovered.rowCount) throw new RestaurantCheckError("ไม่พบโซนนี้");
    const locationId = discovered.rows[0].location_id;
    // Serialize delete against another delete/reorder/create in the same branch. Locking only the
    // area row lets two concurrent requests each observe "two areas" and remove both last areas.
    await lockFloorConfigInTx(client, input.tenantId, locationId);
    const area = await client.query<{ location_id: string }>(
      `SELECT location_id FROM bms_restaurant_areas
        WHERE tenant_id = $1 AND id = $2 AND active FOR UPDATE`,
      [input.tenantId, input.areaId]
    );
    if (!area.rowCount) throw new RestaurantCheckError("ไม่พบโซนนี้");
    const [tables, areas] = await Promise.all([
      client.query(
        `SELECT COUNT(*)::integer AS count FROM bms_restaurant_tables
          WHERE tenant_id = $1 AND area_id = $2 AND active`,
        [input.tenantId, input.areaId]
      ),
      client.query(
        `SELECT COUNT(*)::integer AS count FROM bms_restaurant_areas
          WHERE tenant_id = $1 AND location_id = $2 AND active`,
        [input.tenantId, locationId]
      ),
    ]);
    if (Number(tables.rows[0].count) > 0) throw new RestaurantCheckError("ลบโซนที่ยังมีโต๊ะใช้งานอยู่ไม่ได้");
    if (Number(areas.rows[0].count) <= 1) throw new RestaurantCheckError("ลบโซนสุดท้ายของสาขาไม่ได้");
    await client.query(
      `UPDATE bms_restaurant_areas SET active = FALSE, updated_at = now()
        WHERE tenant_id = $1 AND id = $2`,
      [input.tenantId, input.areaId]
    );
    await auditFloorInTx(client, input, "restaurant.area.delete", input.areaId, { locationId });
    return true;
  });
}

export async function createRestaurantTable(input: RestaurantFloorActor & {
  locationId: string;
  areaId: string;
  name: string;
  seats: number;
  shape: "round" | "rect";
}) {
  const name = floorName(input.name, "ชื่อโต๊ะ");
  const seats = floorInteger(input.seats, "จำนวนที่นั่ง", 1, 100);
  if (input.shape !== "round" && input.shape !== "rect") throw new RestaurantCheckError("รูปทรงโต๊ะไม่ถูกต้อง");
  const tableId = await withFloorWrite(input, async (client) => {
    await lockFloorConfigInTx(client, input.tenantId, input.locationId);
    const area = await client.query(
      `SELECT 1 FROM bms_restaurant_areas
        WHERE tenant_id = $1 AND id = $2 AND location_id = $3 AND active FOR KEY SHARE`,
      [input.tenantId, input.areaId, input.locationId]
    );
    if (!area.rowCount) throw new RestaurantCheckError("ไม่พบโซนในสาขานี้");
    const codeResult = await client.query<{ next_no: number }>(
      `SELECT COALESCE(MAX(substring(code FROM '^T([0-9]+)$')::integer), 0) + 1 AS next_no
         FROM bms_restaurant_tables WHERE tenant_id = $1 AND location_id = $2`,
      [input.tenantId, input.locationId]
    );
    const nextNo = Number(codeResult.rows[0].next_no);
    const code = `T${String(nextNo).padStart(2, "0")}`;
    const sort = await client.query<{ next_order: number }>(
      `SELECT COALESCE(MAX(sort_order), -1) + 1 AS next_order
         FROM bms_restaurant_tables WHERE tenant_id = $1 AND area_id = $2 AND active`,
      [input.tenantId, input.areaId]
    );
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO bms_restaurant_tables
         (tenant_id, location_id, area_id, code, name, seats, shape, sort_order, position_x, position_y)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
      [input.tenantId, input.locationId, input.areaId, code, name, seats, input.shape,
       Number(sort.rows[0].next_order), 40 + (Number(sort.rows[0].next_order) % 4) * 110,
       40 + Math.floor(Number(sort.rows[0].next_order) / 4) * 130]
    );
    const id = inserted.rows[0].id;
    await auditFloorInTx(client, input, "restaurant.table.create", id, { locationId: input.locationId, areaId: input.areaId });
    return id;
  });
  const floor = await listRestaurantFloor(input.tenantId, input.locationId);
  return floor.tables.find((table) => table.id === tableId)!;
}

export async function updateRestaurantTable(input: RestaurantFloorActor & {
  tableId: string;
  patch: RestaurantTablePatch;
}) {
  const patch = input.patch;
  if (patch.name !== undefined) patch.name = floorName(patch.name, "ชื่อโต๊ะ");
  if (patch.seats !== undefined) patch.seats = floorInteger(patch.seats, "จำนวนที่นั่ง", 1, 100);
  if (patch.shape !== undefined && patch.shape !== "round" && patch.shape !== "rect") {
    throw new RestaurantCheckError("รูปทรงโต๊ะไม่ถูกต้อง");
  }
  if (patch.positionX !== undefined) patch.positionX = floorInteger(patch.positionX, "ตำแหน่ง X", 0, 100000);
  if (patch.positionY !== undefined) patch.positionY = floorInteger(patch.positionY, "ตำแหน่ง Y", 0, 100000);
  const result = await withFloorWrite(input, async (client) => {
    const table = await client.query<{ location_id: string; area_id: string }>(
      `SELECT location_id, area_id FROM bms_restaurant_tables
        WHERE tenant_id = $1 AND id = $2 AND active FOR UPDATE`,
      [input.tenantId, input.tableId]
    );
    if (!table.rowCount) throw new RestaurantCheckError("ไม่พบโต๊ะนี้");
    const locationId = table.rows[0].location_id;
    if (patch.areaId !== undefined) {
      const area = await client.query(
        `SELECT 1 FROM bms_restaurant_areas
          WHERE tenant_id = $1 AND id = $2 AND location_id = $3 AND active`,
        [input.tenantId, patch.areaId, locationId]
      );
      if (!area.rowCount) throw new RestaurantCheckError("ไม่พบโซนปลายทางในสาขานี้");
    }
    if (patch.areaId !== undefined || patch.blocked !== undefined) {
      const open = await client.query(
        `SELECT 1 FROM bms_restaurant_checks
          WHERE tenant_id = $1 AND table_id = $2 AND status IN ('OPEN','CLOSING') LIMIT 1`,
        [input.tenantId, input.tableId]
      );
      if (open.rowCount) throw new RestaurantCheckError("ย้ายโซนหรือปิดใช้งานโต๊ะที่มีบิลเปิดอยู่ไม่ได้");
    }
    await client.query(
      `UPDATE bms_restaurant_tables SET
         name = CASE WHEN $3::boolean THEN $4 ELSE name END,
         seats = CASE WHEN $5::boolean THEN $6 ELSE seats END,
         shape = CASE WHEN $7::boolean THEN $8 ELSE shape END,
         blocked = CASE WHEN $9::boolean THEN $10 ELSE blocked END,
         area_id = CASE WHEN $11::boolean THEN $12::uuid ELSE area_id END,
         position_x = CASE WHEN $13::boolean THEN $14 ELSE position_x END,
         position_y = CASE WHEN $15::boolean THEN $16 ELSE position_y END,
         updated_at = now()
       WHERE tenant_id = $1 AND id = $2`,
      [input.tenantId, input.tableId,
       patch.name !== undefined, patch.name ?? "",
       patch.seats !== undefined, patch.seats ?? 1,
       patch.shape !== undefined, patch.shape ?? "round",
       patch.blocked !== undefined, patch.blocked ?? false,
       patch.areaId !== undefined, patch.areaId ?? null,
       patch.positionX !== undefined, patch.positionX ?? 0,
       patch.positionY !== undefined, patch.positionY ?? 0]
    );
    await auditFloorInTx(client, input, "restaurant.table.update", input.tableId, { fields: Object.keys(patch) });
    return { locationId };
  });
  const floor = await listRestaurantFloor(input.tenantId, result.locationId);
  return floor.tables.find((table) => table.id === input.tableId)!;
}

export async function deleteRestaurantTable(input: RestaurantFloorActor & { tableId: string }) {
  return withFloorWrite(input, async (client) => {
    const table = await client.query<{ location_id: string }>(
      `SELECT location_id FROM bms_restaurant_tables
        WHERE tenant_id = $1 AND id = $2 AND active FOR UPDATE`,
      [input.tenantId, input.tableId]
    );
    if (!table.rowCount) throw new RestaurantCheckError("ไม่พบโต๊ะนี้");
    const open = await client.query(
      `SELECT 1 FROM bms_restaurant_checks
        WHERE tenant_id = $1 AND table_id = $2 AND status IN ('OPEN','CLOSING') LIMIT 1`,
      [input.tenantId, input.tableId]
    );
    if (open.rowCount) throw new RestaurantCheckError("ลบโต๊ะที่มีบิลเปิดอยู่ไม่ได้");
    await client.query(
      `UPDATE bms_restaurant_tables SET active = FALSE, updated_at = now()
        WHERE tenant_id = $1 AND id = $2`,
      [input.tenantId, input.tableId]
    );
    await auditFloorInTx(client, input, "restaurant.table.delete", input.tableId, { locationId: table.rows[0].location_id });
    return true;
  });
}

export async function saveRestaurantFloorLayout(input: RestaurantFloorActor & {
  locationId: string;
  positions: Array<{ tableId: string; x: number; y: number }>;
}) {
  const positions = input.positions.map((position) => ({
    tableId: position.tableId,
    x: floorInteger(position.x, "ตำแหน่ง X", 0, 100000),
    y: floorInteger(position.y, "ตำแหน่ง Y", 0, 100000),
  }));
  if (new Set(positions.map((position) => position.tableId)).size !== positions.length) {
    throw new RestaurantCheckError("รายการตำแหน่งมีโต๊ะซ้ำ");
  }
  return withFloorWrite(input, async (client) => {
    if (positions.length) {
      const owned = await client.query<{ id: string }>(
        `SELECT id FROM bms_restaurant_tables
          WHERE tenant_id = $1 AND location_id = $2 AND active AND id = ANY($3::uuid[]) FOR UPDATE`,
        [input.tenantId, input.locationId, positions.map((position) => position.tableId)]
      );
      if (owned.rowCount !== positions.length) {
        throw new RestaurantCheckError("มีโต๊ะที่ไม่อยู่ในสาขานี้");
      }
    }
    for (const position of positions) {
      await client.query(
        `UPDATE bms_restaurant_tables SET position_x = $4, position_y = $5, updated_at = now()
          WHERE tenant_id = $1 AND location_id = $2 AND id = $3`,
        [input.tenantId, input.locationId, position.tableId, position.x, position.y]
      );
    }
    await auditFloorInTx(client, input, "restaurant.floor.layout.update", input.locationId, { tableCount: positions.length });
    return true;
  });
}

// รายการที่ "ขายให้ลูกค้าที่โต๊ะได้" สำหรับกริดเลือกสั่งอาหาร (แทนการพิมพ์ค้นหาทุกครั้ง)
//
// **ห้ามกรองด้วย stock_policy = 'RECIPE'** — เหตุผลเดียวกันกับตั๋วครัวใน
// sendRestaurantKitchenRound: น้ำเปล่า/เบียร์/ของหวานสำเร็จรูปเป็น DIRECT ไม่มีสูตร
// กรอง RECIPE = ของพวกนั้นสั่งไม่ได้เลย และร้านที่ยังไม่ได้ผูกสูตรให้เมนูไหนเลยจะเห็น
// กริดว่างทั้งที่มีของขายอยู่ ซึ่งอ่านได้ว่า "ระบบพัง"
//
// Visibility is explicit. Recipe membership and price are not product roles: an ingredient may
// also be sold, and a newly entered ingredient may not be referenced by a recipe yet.  The old
// inference leaked those rows into the menu or hid legitimate dual-purpose goods.
//
// ไม่ใช้ inStockOnly แบบ listSellableProducts เพราะเมนู RECIPE ไม่ถือสต็อกของตัวเอง
// (แถว bms_inventory ของมันค้างที่ 0 ตลอด — ของจริงเช็คจากวัตถุดิบตอนสั่ง) กรองด้วยจะ
// ทำให้เมนูทุกตัวหายจากกริดเงียบ ๆ
export async function listRestaurantMenu(tenantId: string, locationId: string) {
  await requireRestaurantTenant(tenantId);
  // ⚠️ หมวดหมู่บนจอสั่งอาหารต้องตอบเหมือนกับที่ตั๋วจะถูกส่งจริง — ใช้ตัวตัดสินตัวเดียวกับ
  // การออกตั๋ว ไม่ใช่กรองสาขาที่ ON ของ JOIN
  //
  // ถ้ากรองที่ JOIN แล้ว COALESCE ไปหาชื่อเดิม เมนูที่ผูกกับสถานีของ **อีกสาขา** จะโผล่เป็น
  // หมวด "ครัวสาขาสอง" บนจอของสาขานี้ ทั้งที่พอกดส่งครัวจริง ตั๋วจะไปช่อง "ไม่ระบุสถานี" —
  // จอบอกอย่าง ครัวได้อีกอย่าง
  const menuStation = kitchenStationColumnsSql({ orderLocation: "$2::uuid" });
  const res = await query<{
    sku: string;
    name: string;
    category: string | null;
    price: string;
    kitchen_station: string | null;
    kitchen_station_id: string | null;
    has_modifiers: boolean;
    stock_policy: MenuStockPolicy | null;
    unavailable_resets_at: Date | string | null;
    unavailable_reason: string | null;
    available_total: string;
    sizes: Array<{ size: string; available: number }> | null;
  }>(
    `SELECT p.sku, p.name, p.category, p.price,
            ${menuStation.name} AS kitchen_station,
            ${menuStation.id} AS kitchen_station_id,
            sp.stock_policy,
            unavailable.resets_at AS unavailable_resets_at,
            unavailable.reason AS unavailable_reason,
            COALESCE((
              SELECT SUM(${usableStockSql('i')})
                FROM bms_inventory i
               WHERE i.tenant_id = p.tenant_id AND i.product_sku = p.sku
                 AND i.location_id = $2
            ), 0)::text AS available_total,
            EXISTS (
              SELECT 1 FROM bms_product_modifiers m
               WHERE m.tenant_id = p.tenant_id AND m.product_sku = p.sku AND m.active
            ) AS has_modifiers,
            (SELECT jsonb_agg(jsonb_build_object(
                'size', variant.code,
                'available', ${usableStockSql('i')}
              ) ORDER BY variant.sort_order, variant.code)
               FROM bms_product_variants variant
               LEFT JOIN bms_inventory i
                 ON i.tenant_id = variant.tenant_id
                AND i.product_sku = variant.product_sku
                AND i.size = variant.code
                AND i.location_id = $2
              WHERE variant.tenant_id = p.tenant_id
                AND variant.product_sku = p.sku
                AND variant.active
            ) AS sizes
       FROM bms_products p
       LEFT JOIN bms_product_stock_policies sp
         ON sp.tenant_id = p.tenant_id AND sp.product_sku = p.sku
       LEFT JOIN bms_kitchen_stations st
         ON st.tenant_id = sp.tenant_id AND st.id = sp.kitchen_station_id
       LEFT JOIN bms_product_menu_unavailability unavailable
         ON unavailable.tenant_id = p.tenant_id
        AND unavailable.location_id = $2
        AND unavailable.product_sku = p.sku
        AND unavailable.resets_at > now()
      WHERE p.tenant_id = $1 AND p.active
        AND EXISTS (
          SELECT 1 FROM bms_product_sales_surfaces surface
           WHERE surface.tenant_id = p.tenant_id AND surface.product_sku = p.sku
             AND surface.surface = 'RESTAURANT_POS' AND surface.enabled
        )
      ORDER BY CASE WHEN st.location_id IS NULL OR st.location_id = $2 THEN st.sort_order END
                 NULLS LAST,
               ${menuStation.name} NULLS LAST, p.name`,
    [tenantId, locationId]
  );
  // ค่าหัวบุฟเฟต์ขายผ่านปุ่มบุฟเฟต์เท่านั้น จึงไม่อยู่ในเมนูของทุกจอ (POS, QR โต๊ะ, Kiosk, Mobile)
  const heads = await buffetHeadSkus(tenantId);
  const rows = res.rows.filter((row) => !heads.has(row.sku));
  const images = await listPrimaryProductImages(tenantId, rows.map((row) => row.sku));
  const prices = await listVariantBasePrices(tenantId,
    rows.flatMap((row) => ["STD", ...(row.sizes ?? []).map((variant) => variant.size)].map((size) => ({ sku: row.sku, size }))), locationId);
  const priceOf = (sku: string, size: string, fallback: string) => prices.get(JSON.stringify([sku, size])) ?? Number(fallback);
  return rows.map((row) => {
    const pricedSizes = (row.sizes ?? []).map((variant) => ({ ...variant, price: priceOf(row.sku, variant.size, row.price) }));
    const starting = restaurantMenuStartingPrice({ variants: pricedSizes,
      stockPolicy: row.stock_policy, temporarilyUnavailable: row.unavailable_resets_at != null,
      fallbackPrice: priceOf(row.sku, "STD", row.price) });
    const sellability = isMenuSellable({
      stockPolicy: row.stock_policy,
      temporarilyUnavailable: row.unavailable_resets_at != null,
      available: Number(row.available_total),
    });
    const sellable = starting.choices.length
      ? starting.choices.some((choice) => choice.sellable) : sellability.sellable;
    return {
      sku: row.sku,
      name: row.name,
      category: row.category?.trim() || null,
      price: starting.price,
      kitchenStation: row.kitchen_station,
      kitchenStationId: row.kitchen_station_id ? String(row.kitchen_station_id) : null,
      hasModifiers: row.has_modifiers,
      availableSizes: starting.choices,
      availableTotal: Math.max(0, Number(row.available_total)),
      sellable,
      availability: sellable ? sellability.availability
        : row.unavailable_resets_at != null ? "SOLD_OUT_TODAY" : "OUT_OF_STOCK",
      // เวลาที่เมนูจะกลับมาขายเองมาจาก server เสมอ — จอบอกลูกค้าไม่ได้ถ้าต้องเดาเอง
      // (เวลารีเซ็ตวันบริการตั้งได้รายร้าน ไม่ใช่ 04:00 ตายตัว)
      unavailableResetsAt: iso(row.unavailable_resets_at),
      unavailableReason: row.unavailable_reason,
      imageUrl: images.get(row.sku) ?? null,
    };
  });
}

export async function createDefaultRestaurantFloor(input: {
  tenantId: string;
  locationId: string;
  actorUserId: string;
  tableCount?: number;
}) {
  await requireRestaurantTenant(input.tenantId);
  const tableCount = Math.min(Math.max(Math.trunc(input.tableCount ?? 12), 1), 50);
  const client = await getClient();
  try {
    await beginTenantTx(client, input.tenantId, { editorId: input.actorUserId });
    const area = await client.query<{ id: string }>(
      `INSERT INTO bms_restaurant_areas (tenant_id, location_id, name, sort_order)
       VALUES ($1,$2,'โซนหน้าร้าน',0)
       ON CONFLICT (tenant_id, location_id, name)
       DO UPDATE SET active = TRUE, updated_at = now()
       RETURNING id`,
      [input.tenantId, input.locationId]
    );
    for (let index = 1; index <= tableCount; index += 1) {
      const code = `T${String(index).padStart(2, "0")}`;
      await client.query(
        `INSERT INTO bms_restaurant_tables
           (tenant_id, location_id, area_id, code, name, seats, sort_order, position_x, position_y)
         VALUES ($1,$2,$3,$4,$5,2,$6,$7,$8)
         ON CONFLICT (tenant_id, location_id, code)
         DO UPDATE SET active = TRUE, updated_at = now()`,
        [input.tenantId, input.locationId, area.rows[0].id, code, `โต๊ะ ${index}`, index,
         40 + ((index - 1) % 4) * 110, 40 + Math.floor((index - 1) / 4) * 130]
      );
    }
    await client.query(
      `INSERT INTO bms_audit_log (tenant_id, actor, action, target, meta)
       VALUES ($1,$2,'restaurant.floor_setup',$3,$4::jsonb)`,
      [input.tenantId, `user:${input.actorUserId}`, input.locationId, JSON.stringify({ tableCount })]
    );
    await client.query("COMMIT");
    return listRestaurantFloor(input.tenantId, input.locationId);
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch {}
    throw error;
  } finally {
    client.release();
  }
}

/**
 * ที่นั่งหนึ่งโต๊ะเป็นของลูกค้ากลุ่มเดียว — unique index กันได้แค่ (โต๊ะ, เลขบิลแยก) ซ้ำกัน ดังนั้น
 * เมื่อบิลใบที่ 1 จ่ายแล้วแต่ใบที่ 2 ยังเปิด ช่องที่ 1 จะว่างให้กลุ่มอื่นเข้ามาปนได้ ·
 * บิลที่แยกจากกันมา (สายเดียวกันตาม split_from_check_id) ย้ายตามกันไปโต๊ะเดียวกันได้
 * ผู้เรียกต้องล็อกแถวของโต๊ะก่อน เพื่อให้สองคำขอพร้อมกันเห็นผลของกันและกัน
 */
async function assertTableFreeInTx(
  client: PoolClient, tenantId: string, tableId: string, checkId: string | null, message: string
): Promise<void> {
  const other = await client.query(
    `WITH RECURSIVE party AS (
       SELECT id, split_from_check_id FROM bms_restaurant_checks WHERE tenant_id = $1 AND id = $3
       UNION
       SELECT c.id, c.split_from_check_id FROM bms_restaurant_checks c
         JOIN party p ON c.id = p.split_from_check_id OR c.split_from_check_id = p.id
        WHERE c.tenant_id = $1
     )
     SELECT 1 FROM bms_restaurant_checks
      WHERE tenant_id = $1 AND table_id = $2 AND status IN ('OPEN', 'CLOSING')
        AND id NOT IN (SELECT id FROM party)
      LIMIT 1`,
    [tenantId, tableId, checkId]
  );
  if (other.rowCount) throw new RestaurantCheckError(message);
}

export type OpenRestaurantCheckInput = {
  tenantId: string;
  locationId: string;
  deviceId: string;
  shiftId: string;
  tableId?: string | null;
  serviceMode?: RestaurantServiceMode | null;
  guestCount: number;
  note?: string | null;
  actorUserId: string;
};

/**
 * เปิดบิลโต๊ะภายในทรานแซกชันของผู้เรียก — ผู้เรียกเป็นเจ้าของ BEGIN/COMMIT/ROLLBACK
 *
 * แยกออกมาเพื่อให้ "พาคิวไปนั่ง" (`9.64`) เปิดบิลและผูกคิวกลับมาได้ใน transaction เดียว ·
 * ถ้าปล่อยให้เส้นทางคิวเปิดบิลด้วยทรานแซกชันของตัวเองแล้วค่อยผูก แถวคิวที่ผูกไม่สำเร็จจะ
 * เหลือโต๊ะที่มีบิลเปิดอยู่แต่ไม่มีใครรู้ว่ามาจากคิวไหน และคิวนั้นยังค้างรออยู่บนกระดาน
 */
export async function openRestaurantCheckInTx(
  client: PoolClient,
  input: OpenRestaurantCheckInput
): Promise<string> {
  const shift = await client.query(
    `SELECT 1 FROM bms_pos_shifts
      WHERE tenant_id = $1 AND id = $2 AND device_id = $3 AND location_id = $4 AND status = 'OPEN'
      FOR UPDATE`,
    [input.tenantId, input.shiftId, input.deviceId, input.locationId]
  );
  if (!shift.rowCount) throw new RestaurantCheckError("ต้องเปิดกะของเครื่องนี้ก่อนเปิดโต๊ะ");
  const serviceMode = normalizeRestaurantServiceMode(input.serviceMode);
  const tableId = typeof input.tableId === "string" && input.tableId.trim() ? input.tableId.trim() : null;
  if (serviceMode === "DINE_IN" && !tableId) throw new RestaurantCheckError("ต้องระบุโต๊ะ");
  if (serviceMode === "DINE_IN") {
    const table = await client.query(
      `SELECT 1 FROM bms_restaurant_tables
        WHERE tenant_id = $1 AND id = $2 AND location_id = $3 AND active AND NOT blocked
        FOR UPDATE`,
      [input.tenantId, tableId, input.locationId]
    );
    if (!table.rowCount) throw new RestaurantCheckError("โต๊ะนี้ไม่พร้อมใช้งาน");
    await assertTableFreeInTx(client, input.tenantId, tableId!, null, "โต๊ะนี้มีบิลเปิดอยู่แล้ว");
  }
  const inserted = await client.query<{ id: string }>(
    `INSERT INTO bms_restaurant_checks
       (tenant_id, location_id, table_id, service_mode, pos_device_id, pos_shift_id, guest_count, note, opened_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
     RETURNING id`,
    [input.tenantId, input.locationId, tableId, serviceMode, input.deviceId, input.shiftId,
      Math.min(Math.max(Math.trunc(input.guestCount), 1), 500), input.note?.trim() || null, input.actorUserId]
  );
  await client.query(
    `INSERT INTO bms_audit_log (tenant_id, actor, action, target, meta)
     VALUES ($1,$2,'restaurant.check_open',$3,$4::jsonb)`,
    [input.tenantId, `user:${input.actorUserId}`, inserted.rows[0].id,
      JSON.stringify({ tableId, serviceMode, guestCount: input.guestCount })]
  );
  return inserted.rows[0].id;
}

export async function openRestaurantCheck(input: OpenRestaurantCheckInput) {
  await requireRestaurantTenant(input.tenantId);
  const client = await getClient();
  try {
    await beginTenantTx(client, input.tenantId, { editorId: input.actorUserId });
    const checkId = await openRestaurantCheckInTx(client, input);
    await client.query("COMMIT");
    return getRestaurantCheck(input.tenantId, checkId);
  } catch (error: any) {
    try { await client.query("ROLLBACK"); } catch {}
    if (error?.code === "23505") throw new RestaurantCheckError("โต๊ะนี้มีบิลเปิดอยู่แล้ว");
    throw error;
  } finally {
    client.release();
  }
}

export async function getRestaurantCheck(tenantId: string, checkId: string, locationId?: string | null) {
  const result = await query<any>(
    // สถานะของ "ใบจอง" ต้องมากับบิลเสมอ — LEFT JOIN เพราะโต๊ะที่ยังไม่ส่งครัวไม่มีใบจอง
    // และบิลต้องไม่หายไปเพราะการ join · จอต้องรู้ว่าใบจองยังมีชีวิตไหม ไม่งั้นจะบอก
    // พนักงานได้อย่างเดียวว่า "กดแล้วค่อยรู้ว่าล้ม"
    `SELECT c.*, t.code AS table_code, t.name AS table_name, a.name AS area_name,
            o.status AS reservation_status
       FROM bms_restaurant_checks c
       LEFT JOIN bms_restaurant_tables t ON t.tenant_id = c.tenant_id AND t.id = c.table_id
       LEFT JOIN bms_restaurant_areas a ON a.tenant_id = t.tenant_id AND a.id = t.area_id
       LEFT JOIN bms_orders o ON o.tenant_id = c.tenant_id AND o.id = c.current_order_id
      WHERE c.tenant_id = $1 AND c.id = $2
        AND ($3::uuid IS NULL OR c.location_id = $3)`,
    [tenantId, checkId, locationId ?? null]
  );
  if (!result.rowCount) return null;
  const itemResult = await query<CheckItemRow>(
    `SELECT ci.id, ci.product_sku, ci.product_name, ci.size, ci.pack_qty, ci.pack_code, ci.unit_name,
            ci.base_qty, ci.pack_price, ci.modifier_codes, ci.modifier_names, ci.kitchen_note,
            ci.status, ci.round_no, ci.created_at, ci.sent_at,
            kt.status AS kitchen_status,
            order_line.line_amount
       FROM bms_restaurant_check_items ci
       -- New orders match check-item identity; legacy orders still use the old grouped key.
       -- Receipt display is gross before the separate tier/promotion discount lines.
       LEFT JOIN LATERAL (
         SELECT round(oi.receipt_unit_price * ci.pack_qty, 2) AS line_amount
           FROM bms_restaurant_checks current_check
           JOIN bms_order_items oi
             ON oi.tenant_id = current_check.tenant_id AND oi.order_id = current_check.current_order_id
          WHERE current_check.tenant_id = ci.tenant_id AND current_check.id = ci.check_id
            AND ci.status = 'SENT'
            AND (oi.restaurant_check_item_id = ci.id OR oi.restaurant_check_item_id IS NULL)
            AND oi.product_sku = ci.product_sku
            AND oi.size = ci.size
            AND COALESCE(oi.pack_code, 'BASE') = COALESCE(ci.pack_code, 'BASE')
            AND COALESCE(oi.stock_modifier_codes, ARRAY[]::text[])
                = COALESCE(ci.modifier_codes, ARRAY[]::text[])
          ORDER BY oi.id
          LIMIT 1
       ) order_line ON TRUE
       -- ตั๋วครัวล่าสุดของบรรทัดนี้ · LEFT JOIN เพราะบรรทัดที่ยังไม่ส่งครัว (และร้านที่ปิด
       -- คิวครัว) ไม่มีตั๋ว และต้องไม่หายไปจากบิลเพราะการ join
       LEFT JOIN LATERAL (
         SELECT t.status
           FROM bms_restaurant_kitchen_tickets t
          WHERE t.tenant_id = ci.tenant_id AND t.check_item_id = ci.id
          ORDER BY t.created_at DESC, t.id DESC
          LIMIT 1
       ) kt ON TRUE
      WHERE ci.tenant_id = $1 AND ci.check_id = $2
        -- บรรทัดที่ถูกยกเลิก "หลังส่งครัวแล้ว" ต้องยังโชว์อยู่บนแผงบิล ไม่ใช่หายไปเฉย ๆ
        -- แล้วยอดลดลงโดยไม่มีอะไรอธิบาย · คนที่โต๊ะต้องตอบลูกค้าได้ว่าจานนั้นหายไปไหน
        -- (จอแสดงเป็นขีดฆ่า + ไม่คิดเงิน · ยอดไม่รวมมันอยู่แล้วเพราะออร์เดอร์จองถูกสร้างใหม่)
        --
        -- บรรทัดที่แคชเชียร์ลบเองก่อนส่งครัว (sent_at IS NULL) ยังซ่อนตามเดิม — ไม่เคยถึงครัว
        -- ไม่เคยอยู่ในยอด และคนลบก็รู้อยู่แล้วว่าลบอะไร การโชว์คือ noise
        AND (ci.status <> 'CANCELLED' OR ci.sent_at IS NOT NULL)
      ORDER BY ci.created_at, ci.id`,
    [tenantId, checkId]
  );
  const itemSources = new Map<string, { sourceKind: string; kioskRequestCode: string | null }>();
  if (itemResult.rows.length) {
    const sourceRows = await kioskTenantRead(tenantId, async (client) => {
      const available = await client.query<{ present: boolean }>(
        "SELECT to_regprocedure('public.bms_restaurant_check_item_origin(uuid,uuid)') IS NOT NULL AS present"
      );
      if (!available.rows[0]?.present) return [];
      const result = await client.query<{ id: string; source_kind: string; kiosk_request_code: string | null }>(
        `SELECT ids.id, bms_restaurant_check_item_origin($1::uuid, ids.id) AS source_kind,
                (SELECT km.submission_id::text
                   FROM bms_restaurant_kiosk_submission_items km
                   JOIN bms_restaurant_kiosk_submissions ks
                     ON ks.tenant_id=km.tenant_id AND ks.id=km.submission_id
                    AND ks.location_id=km.location_id AND ks.status='ACCEPTED'
                  WHERE km.tenant_id=$1 AND km.check_item_id=ids.id
                  LIMIT 1) AS kiosk_request_code
           FROM unnest($2::uuid[]) AS ids(id)`,
        [tenantId, itemResult.rows.map((item) => item.id)]
      );
      return result.rows;
    });
    for (const source of sourceRows) itemSources.set(source.id, {
      sourceKind: source.source_kind,
      kioskRequestCode: source.source_kind === "KIOSK" ? source.kiosk_request_code : null,
    });
  }
  // Lines not yet sent to the kitchen have no order snapshot, so `amount_due` ignores them and a
  // bill full of fresh orders read ฿0.00. This is an estimate at list price + modifier deltas
  // (quantity tiers and promotions are applied when the kitchen round reserves the order); it is
  // for display only and is never charged — checkout still uses `amount_due` after sending.
  const unsentResult = await query<{ amount: string; lines: string; unpriced: string }>(
    `SELECT COALESCE(SUM(ci.pack_qty * (ci.pack_price + COALESCE(md.delta, 0))), 0) AS amount,
            COUNT(*) AS lines,
            COUNT(*) FILTER (WHERE ci.pack_price IS NULL) AS unpriced
       FROM bms_restaurant_check_items ci
       LEFT JOIN LATERAL (
         SELECT SUM(m.price_delta) AS delta
           FROM bms_product_modifiers m
          WHERE m.tenant_id = ci.tenant_id AND m.product_sku = ci.product_sku AND m.size = ci.size
            AND m.code = ANY(COALESCE(ci.modifier_codes, ARRAY[]::text[]))
       ) md ON TRUE
      WHERE ci.tenant_id = $1 AND ci.check_id = $2 AND ci.status = 'NEW'`,
    [tenantId, checkId]
  );
  const unsent = unsentResult.rows[0];
  const unsentLines = Number(unsent?.lines ?? 0);
  // One unpriced line makes any sum a lie, so report "unknown" rather than a too-small number.
  const unsentAmount = unsentLines === 0 ? 0
    : Number(unsent?.unpriced ?? 0) > 0 ? null
    : Math.round(Number(unsent.amount) * 100) / 100;
  const row = result.rows[0];
  const serviceMode = normalizeRestaurantServiceMode(row.service_mode);
  const fallbackLabel = serviceMode === "TAKEAWAY" ? takeawayLabel(row.id) : "Table";
  return {
    id: row.id,
    serviceMode,
    tableId: row.table_id,
    tableCode: row.table_code ?? "TAKEAWAY",
    tableName: row.table_name ?? fallbackLabel,
    areaName: row.area_name ?? "Take away",
    status: row.status,
    guestCount: Number(row.guest_count),
    note: row.note,
    amountDue: Number(row.amount_due),
    /** Estimated value of lines not yet sent to the kitchen; `null` when a line has no price. */
    unsentAmount,
    /** `amountDue` + `unsentAmount` — display only, never a checkout amount. */
    estimatedTotal: unsentAmount == null ? null : Math.round((Number(row.amount_due) + unsentAmount) * 100) / 100,
    // บิลใบที่เท่าไรของโต๊ะ (9.63) — จอต้องบอกให้ชัดว่ากำลังยืนอยู่บนบิลไหน ไม่งั้น
    // โต๊ะที่แยกบิลแล้วจะมีสองหน้าจอที่หน้าตาเหมือนกันทุกอย่างแต่คิดเงินคนละก้อน
    splitGroupNo: Number(row.split_group_no ?? 1),
    splitFromCheckId: (row.split_from_check_id as string | null) ?? null,
    mergedIntoCheckId: (row.merged_into_check_id as string | null) ?? null,
    version: Number(row.version),
    reservedVersion: row.reserved_version == null ? null : Number(row.reserved_version),
    hasCurrentOrder: Boolean(row.current_order_id),
    /**
     * `null` = ยังไม่เคยส่งครัว (ปกติ) · `PENDING` = ใบจองมีชีวิต · อย่างอื่นคือหายไปแล้ว
     *
     * `reservationLost` แยกออกมาให้จอใช้ตรง ๆ เพราะการตัดสินว่า "กดปุ่มนี้แล้วจะล้มไหม"
     * ต้องมีสูตรเดียว ไม่ใช่ให้แต่ละหน้าจอเดาจาก status string เอง
     */
    reservationStatus: (row.reservation_status as string | null) ?? null,
    reservationLost: Boolean(row.current_order_id) && row.reservation_status !== "PENDING",
    openedAt: iso(row.opened_at),
    items: itemResult.rows.map((item) => ({ ...mapCheckItem(item),
      sourceKind: itemSources.get(item.id)?.sourceKind ?? "UNKNOWN",
      kioskRequestCode: itemSources.get(item.id)?.kioskRequestCode ?? null,
    })),
  };
}

/**
 * ปล่อยใบจองของบิลโต๊ะให้พร้อมถูกแทนที่ — คำตอบมีสามแบบ ไม่ใช่จริง/เท็จ
 *
 * `cancelOrderInTx()` คืน `false` ทั้งกรณี "ยกเลิกไปแล้ว" และ "อยู่สถานะที่ยกเลิกไม่ได้"
 * ซึ่งเป็นคนละเรื่องกันสำหรับบิลโต๊ะ: ใบที่ถูกยกเลิกไปแล้วแปลว่าของถูกปล่อยคืนหมดแล้ว
 * (ไม่มีอะไรต้องทำต่อ) ส่วนใบที่ COMPLETED แปลว่าบิลนี้เก็บเงินไปแล้วและต้องมีคนดู ·
 * เดิมทั้งสามผู้เรียกแปล `false` เป็น throw เหมือนกันหมด ผลคือโต๊ะที่ใบจองหายไป
 * **ส่งครัวไม่ได้ คิดเงินไม่ได้ และยกเลิกบิลก็ไม่ได้** = ค้างอยู่บนผังโต๊ะตลอดไป
 *
 * ล็อกแถว order ก่อนตัดสินเสมอ และเรียงหลัง lock ของ check เพื่อให้ทุกเส้นทาง
 * (ส่งครัว · ครัวยกเลิกรายการ · ยกเลิกบิล · คิดเงิน) ล็อกลำดับเดียวกัน: กะ → บิล → ใบจอง → สต็อก
 */
async function releaseCheckReservationInTx(
  client: PoolClient,
  tenantId: string,
  orderId: string
): Promise<"RELEASED" | "ALREADY_GONE" | "BLOCKED"> {
  const current = await client.query<{ status: string }>(
    `SELECT status FROM bms_orders WHERE tenant_id = $1 AND id = $2 FOR UPDATE`,
    [tenantId, orderId]
  );
  const status = current.rows[0]?.status ?? null;
  if (status !== null && status !== "CANCELLED" && status !== "PENDING") return "BLOCKED";
  if (status === "PENDING" && !(await cancelOrderInTx(client, tenantId, orderId))) return "BLOCKED";
  // คีย์ผูกกับ check version เดิม ต้องคืนไม่ว่าใบนี้จะถูกยกเลิกโดยเราหรือโดยอย่างอื่น
  // ไม่งั้น createOrderInTx จะชน unique แล้วมองว่าเป็นการยิงซ้ำของใบที่ตายไปแล้ว
  await client.query(
    `UPDATE bms_orders SET idempotency_key = NULL, updated_at = now()
      WHERE tenant_id = $1 AND id = $2 AND status = 'CANCELLED'`,
    [tenantId, orderId]
  );
  return status === "PENDING" ? "RELEASED" : "ALREADY_GONE";
}

export type RestaurantCheckItemRequest = {
  sku: string;
  size?: string | null;
  packCode?: string | null;
  packQty: number;
  modifierCodes?: string[] | null;
  kitchenNote?: string | null;
};

type ResolvedRestaurantCheckItem = {
  sku: string;
  productName: string;
  size: string;
  packQty: number;
  packCode: string | null;
  unitName: string | null;
  baseQty: number | null;
  packPrice: number | null;
  modifierCodes: string[];
  modifierNames: string[];
  selectedModifiers: Array<{ code: string; name: string; priceDelta: number }>;
  modifierCatalogFingerprint: string;
  kitchenNote: string | null;
};

export async function resolveRestaurantCheckItemRequest(
  tenantId: string,
  locationId: string,
  input: RestaurantCheckItemRequest,
  client?: PoolClient,
  /** Only the buffet writer, which records the package and the round with the line, may set this. */
  options: { buffetHead?: boolean } = {}
): Promise<ResolvedRestaurantCheckItem> {
  const hit = await resolvePosScan(tenantId, input.sku, {
    locationId,
    size: input.size ?? null,
    packCode: input.packCode ?? null,
    surface: "RESTAURANT_POS",
    client,
  });
  if (!hit) throw new RestaurantCheckError("ไม่พบเมนูหรือหน่วยขายนี้");
  if (!options.buffetHead && (await buffetHeadSkus(tenantId, client)).has(hit.sku)) {
    throw new RestaurantCheckError(
      `${hit.productName} เป็นค่าหัวบุฟเฟต์ กรุณาเพิ่มจากปุ่มบุฟเฟต์บนหน้าร้านอาหาร / This is a buffet price per person. Add it with the buffet button on the restaurant screen.`
    );
  }
  // ด่าน "หมดวันนี้" (9.55) ของบิลโต๊ะอยู่ตรงนี้ — จุดที่บรรทัดเข้าบิล ไม่ใช่ตอนคิดยอด
  // (createOrderInTx ข้ามการกรองนี้ให้บิลโต๊ะโดยตั้งใจ · เหตุผลอยู่ในคอมเมนต์ที่นั่น)
  // ครอบทั้งพนักงานกดเพิ่มเอง การส่งคำขอจาก QR และการที่พนักงานกดรับคำขอนั้น
  const reader: { query: typeof query } = client
    ? { query: client.query.bind(client) as typeof query } : { query };
  const soldOut = await reader.query<{ reason: string | null }>(
    `SELECT reason FROM bms_product_menu_unavailability
      WHERE tenant_id = $1 AND location_id = $2 AND product_sku = $3 AND resets_at > now()`,
    [tenantId, locationId, hit.sku]
  );
  if (soldOut.rowCount) {
    const reason = String(soldOut.rows[0].reason ?? "").trim();
    throw new RestaurantCheckError(
      `${hit.productName} ถูกตั้งว่าหมดวันนี้${reason ? ` (${reason})` : ""} — เปิดขายอีกครั้งที่แท็บครัวก่อนถึงจะสั่งได้`
    );
  }
  const allowed = new Map(hit.modifiers.map((modifier) => [modifier.code, modifier.name]));
  const modifierCodes = Array.from(new Set((input.modifierCodes ?? []).map((code) => code.trim().toUpperCase()).filter(Boolean))).sort();
  const invalid = modifierCodes.find((code) => !allowed.has(code));
  if (invalid) throw new RestaurantCheckError(`ตัวเลือก ${invalid} ไม่ได้เปิดใช้กับเมนูนี้`);
  const modifierGroups = new Map<string, typeof hit.modifiers>();
  for (const modifier of hit.modifiers) {
    const group = modifierGroups.get(modifier.groupCode) ?? [];
    group.push(modifier);
    modifierGroups.set(modifier.groupCode, group);
  }
  for (const [groupCode, options] of modifierGroups) {
    const first = options[0];
    if (!first) continue;
    const selectedCount = options.filter((option) => modifierCodes.includes(option.code)).length;
    const { groupName, minSelect, maxSelect, selectionType } = first;
    if (selectedCount < minSelect) throw new RestaurantCheckError(`ต้องเลือก ${groupName} อย่างน้อย ${minSelect} รายการ`);
    if (maxSelect != null && selectedCount > maxSelect) throw new RestaurantCheckError(`เลือก ${groupName} ได้ไม่เกิน ${maxSelect} รายการ`);
    if (selectionType === "SINGLE" && selectedCount > 1) throw new RestaurantCheckError(`เลือก ${groupName} ได้เพียง 1 รายการ`);
    if (!groupCode) throw new RestaurantCheckError("กลุ่มตัวเลือกเมนูไม่ถูกต้อง");
  }
  const packQty = Math.min(Math.max(Math.trunc(input.packQty), 1), 9999);

  return {
    sku: hit.sku,
    productName: hit.productName,
    size: hit.size,
    packQty,
    packCode: hit.packCode,
    unitName: hit.unitName,
    baseQty: hit.baseQty,
    packPrice: hit.packPrice,
    modifierCodes,
    modifierNames: modifierCodes.map((code) => allowed.get(code) ?? code),
    selectedModifiers: modifierCodes.map((code) => {
      const option = hit.modifiers.find((modifier) => modifier.code === code)!;
      return { code, name: option.name, priceDelta: option.priceDelta };
    }),
    modifierCatalogFingerprint: createHash("sha256").update(JSON.stringify(hit.modifiers
      .map((option) => ({ code: option.code, name: option.name, priceDelta: option.priceDelta,
        groupCode: option.groupCode, groupName: option.groupName,
        selectionType: option.selectionType, minSelect: option.minSelect,
        maxSelect: option.maxSelect, defaultSelected: option.defaultSelected }))
      .sort((a, b) => a.code.localeCompare(b.code)))).digest("hex"),
    kitchenNote: input.kitchenNote?.trim() || null,
  };
}

/** Resolve each line once, so quote and check snapshot share the same catalog evidence. */
async function resolveRestaurantKioskQuote(
  tenantId: string, locationId: string, requests: RestaurantCheckItemRequest[], client?: PoolClient
) {
  const resolved: ResolvedRestaurantCheckItem[] = [];
  const lines = [] as Array<{
    sku: string; productName: string; size: string; packCode: string | null;
    packQty: number; basePrice: number; modifiers: ResolvedRestaurantCheckItem["selectedModifiers"];
    modifierCatalogFingerprint: string; unitPrice: number; lineAmount: number;
  }>;
  for (const request of requests) {
    const item = await resolveRestaurantCheckItemRequest(tenantId, locationId, request, client);
    if (item.packPrice == null) throw new RestaurantCheckError("ราคาเมนูเปลี่ยน กรุณาตรวจใหม่");
    resolved.push(item);
    const unitPrice = Math.round((item.packPrice + item.selectedModifiers.reduce((sum, option) => sum + option.priceDelta, 0)) * 100) / 100;
    lines.push({
      sku: item.sku, productName: item.productName, size: item.size,
      packCode: item.packCode, packQty: item.packQty, basePrice: item.packPrice,
      modifiers: item.selectedModifiers, modifierCatalogFingerprint: item.modifierCatalogFingerprint,
      unitPrice, lineAmount: Math.round(unitPrice * item.packQty * 100) / 100,
    });
  }
  const total = Math.round(lines.reduce((sum, line) => sum + line.lineAmount, 0) * 100) / 100;
  const fingerprint = createHash("sha256").update(JSON.stringify(lines)).digest("hex");
  return { quote: { lines, total, fingerprint }, resolved };
}

/** Catalog-price evidence for a kiosk review, never the settlement amount. */
export async function quoteRestaurantKioskItems(
  tenantId: string, locationId: string, requests: RestaurantCheckItemRequest[], client?: PoolClient
) {
  return (await resolveRestaurantKioskQuote(tenantId, locationId, requests, client)).quote;
}

/**
 * One line entered by staff at the POS: line, provenance, check version and audit together.
 * The caller holds the check lock and has verified the check is OPEN at this branch.
 */
export async function insertStaffCheckItemInTx(
  client: PoolClient,
  input: { tenantId: string; checkId: string; actorUserId: string },
  resolved: ResolvedRestaurantCheckItem
): Promise<string> {
  const inserted = await client.query<{ id: string }>(
    `INSERT INTO bms_restaurant_check_items
       (tenant_id, check_id, product_sku, product_name, size, pack_qty,
        pack_code, unit_name, base_qty, pack_price, modifier_codes,
        modifier_names, kitchen_note, added_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
     RETURNING id`,
    [input.tenantId, input.checkId, resolved.sku, resolved.productName, resolved.size, resolved.packQty,
      resolved.packCode, resolved.unitName, resolved.baseQty, resolved.packPrice, resolved.modifierCodes,
      resolved.modifierNames, resolved.kitchenNote,
      input.actorUserId]
  );
  // Only this direct POS add path proves that staff entered the line. An
  // accepted Kiosk/QR line also has added_by, so it cannot be inferred later.
  // Before 10.152 is installed, keep the ordering path and leave provenance
  // unknown; once installed, evidence and item commit in the same transaction.
  const originTable = await client.query<{ present: boolean }>(
    "SELECT to_regclass('public.bms_restaurant_staff_item_origins') IS NOT NULL AS present"
  );
  if (originTable.rows[0]?.present) {
    await client.query(`INSERT INTO bms_restaurant_staff_item_origins
      (tenant_id, check_item_id, actor_id) VALUES ($1,$2,$3)`,
      [input.tenantId, inserted.rows[0].id, input.actorUserId]);
  }
  await client.query(
    `UPDATE bms_restaurant_checks
        SET version = version + 1, updated_at = now()
      WHERE tenant_id = $1 AND id = $2`,
    [input.tenantId, input.checkId]
  );
  await client.query(
    `INSERT INTO bms_audit_log (tenant_id, actor, action, target, meta)
     VALUES ($1,$2,'restaurant.item_add',$3,$4::jsonb)`,
    [input.tenantId, `user:${input.actorUserId}`, input.checkId,
      JSON.stringify({ itemId: inserted.rows[0].id, sku: resolved.sku, size: resolved.size,
        packCode: resolved.packCode, packQty: resolved.packQty,
        modifierCount: resolved.modifierCodes.length })]
  );
  return inserted.rows[0].id;
}

export async function addRestaurantCheckItem(input: {
  tenantId: string;
  locationId: string;
  checkId: string;
  actorUserId: string;
} & RestaurantCheckItemRequest) {
  const resolved = await resolveRestaurantCheckItemRequest(input.tenantId, input.locationId, input);

  return withCheckLock(input.tenantId, input.checkId, async () => {
    const client = await getClient();
    try {
      await beginTenantTx(client, input.tenantId, { editorId: input.actorUserId });
      await lockCheckInTx(client, input.tenantId, input.checkId);
      const check = await client.query(
        `SELECT 1 FROM bms_restaurant_checks
          WHERE tenant_id = $1 AND id = $2 AND location_id = $3 AND status = 'OPEN'
          FOR UPDATE`,
        [input.tenantId, input.checkId, input.locationId]
      );
      if (!check.rowCount) throw new RestaurantCheckError("บิลนี้ไม่อยู่ในสถานะที่เพิ่มอาหารได้");
      await insertStaffCheckItemInTx(client, input, resolved);
      await client.query("COMMIT");
      return getRestaurantCheck(input.tenantId, input.checkId);
    } catch (error) {
      try { await client.query("ROLLBACK"); } catch {}
      throw error;
    } finally {
      client.release();
    }
  });
}

/**
 * แก้จำนวนลูกค้าของบิลที่เปิดอยู่ (เช่น กรอกผิดตอนเปิดโต๊ะ หรือมีคนมาเพิ่ม)
 *
 * **ไม่ขยับ `version` โดยตั้งใจ** — version คือ "เนื้อหาที่สั่ง" ซึ่งผูกกับคีย์กันบิลซ้ำ
 * ของออร์เดอร์จอง (`restaurant:<id>:v<version>`) จำนวนคนไม่เปลี่ยนของที่ครัวต้องทำ
 * และไม่เปลี่ยนเงิน การขยับ version จะทำให้รอบที่ส่งครัวไปแล้วถูกมองว่าเก่าโดยไม่มีเหตุ
 */
export async function setRestaurantCheckGuestCount(input: {
  tenantId: string;
  locationId: string;
  checkId: string;
  actorUserId: string;
  guestCount: number;
}) {
  const guestCount = Math.min(Math.max(Math.trunc(input.guestCount), 1), 500);
  return withCheckLock(input.tenantId, input.checkId, async () => {
    const client = await getClient();
    try {
      await beginTenantTx(client, input.tenantId, { editorId: input.actorUserId });
      await lockCheckInTx(client, input.tenantId, input.checkId);
      const updated = await client.query<{ guest_count: number }>(
        `UPDATE bms_restaurant_checks
            SET guest_count = $4, updated_at = now()
          WHERE tenant_id = $1 AND id = $2 AND location_id = $3 AND status IN ('OPEN', 'CLOSING')
        RETURNING guest_count`,
        [input.tenantId, input.checkId, input.locationId, guestCount]
      );
      if (!updated.rowCount) throw new RestaurantCheckError("บิลนี้ไม่อยู่ในสาขาหรือสถานะที่แก้จำนวนคนได้");
      await client.query(
        `INSERT INTO bms_audit_log (tenant_id, actor, action, target, meta)
         VALUES ($1,$2,'restaurant.guest_count',$3,$4::jsonb)`,
        [input.tenantId, `user:${input.actorUserId}`, input.checkId, JSON.stringify({ guestCount })]
      );
      await client.query("COMMIT");
      return getRestaurantCheck(input.tenantId, input.checkId);
    } catch (error) {
      try { await client.query("ROLLBACK"); } catch {}
      throw error;
    } finally {
      client.release();
    }
  });
}

export async function removeRestaurantCheckItem(input: {
  tenantId: string;
  locationId: string;
  checkId: string;
  itemId: string;
  actorUserId: string;
}) {
  return withCheckLock(input.tenantId, input.checkId, async () => {
    const client = await getClient();
    try {
      await beginTenantTx(client, input.tenantId, { editorId: input.actorUserId });
      await lockCheckInTx(client, input.tenantId, input.checkId);
      const removed = await client.query(
        `UPDATE bms_restaurant_check_items i
            SET status = 'CANCELLED', updated_at = now()
           FROM bms_restaurant_checks c
          WHERE i.tenant_id = $1 AND i.id = $2 AND i.check_id = $3 AND i.status = 'NEW'
            AND c.tenant_id = i.tenant_id AND c.id = i.check_id AND c.status = 'OPEN'
            AND c.location_id = $4
          RETURNING i.id`,
        [input.tenantId, input.itemId, input.checkId, input.locationId]
      );
      if (!removed.rowCount) throw new RestaurantCheckError("ลบได้เฉพาะรายการที่ยังไม่ส่งครัว");
      await client.query(
        `UPDATE bms_restaurant_checks SET version = version + 1, updated_at = now()
          WHERE tenant_id = $1 AND id = $2`,
        [input.tenantId, input.checkId]
      );
      await client.query(
        `INSERT INTO bms_audit_log (tenant_id, actor, action, target, meta)
         VALUES ($1,$2,'restaurant.item_remove',$3,$4::jsonb)`,
        [input.tenantId, `user:${input.actorUserId}`, input.checkId,
          JSON.stringify({ itemId: input.itemId })]
      );
      await client.query("COMMIT");
      return getRestaurantCheck(input.tenantId, input.checkId);
    } catch (error) {
      try { await client.query("ROLLBACK"); } catch {}
      throw error;
    } finally {
      client.release();
    }
  });
}

function toOrderItem(row: CheckItemRow): OrderItemInput {
  const baseQty = Math.max(1, Number(row.base_qty ?? 1));
  return {
    sku: row.product_sku,
    size: row.size,
    qty: Number(row.pack_qty) * baseQty,
    packCode: row.pack_code,
    packUnitName: row.unit_name,
    packQty: Number(row.pack_qty),
    packUnitPrice: row.pack_price == null ? null : Number(row.pack_price),
    modifierCodes: row.modifier_codes ?? [],
    restaurantCheckItemId: row.id,
  };
}

function toPosLine(row: CheckItemRow): PosSaleLine {
  return {
    sku: row.product_sku,
    size: row.size,
    packQty: Number(row.pack_qty),
    packCode: row.pack_code,
    unitName: row.unit_name,
    baseQty: row.base_qty == null ? null : Number(row.base_qty),
    packPrice: row.pack_price == null ? null : Number(row.pack_price),
    modifierCodes: row.modifier_codes ?? [],
  };
}

/**
 * ครัวกดยกเลิกตั๋วของบิลโต๊ะ = อาหารจานนั้นไม่ได้ทำ → บรรทัดต้องหลุดออกจากยอดทันที
 *
 * ทำงานใน transaction เดียวกับการเปลี่ยนสถานะตั๋ว (รับ client เข้ามา) เพราะนี่คือการ
 * **ลดเงินในบิลและคืนสต็อกที่จองไว้** ถ้าแยก transaction แล้วครึ่งหลังล้ม ตั๋วจะถูกยกเลิก
 * โดยที่ลูกค้ายังถูกคิดเงินอยู่ ซึ่งเป็นอาการเดิมที่กำลังแก้
 *
 * วิธีคิดยอดใหม่ใช้ **เส้นทางเดียวกับการส่งครัวรอบถัดไป**: ยกเลิก order ที่จองไว้ แล้วสร้าง
 * ใหม่จากบรรทัดที่เหลือด้วย createOrderInTx ตัวเดิม · ห้ามลบราคาบรรทัดออกจาก amount_due
 * ตรง ๆ เพราะจะกลายเป็นสูตรเงินชุดที่สองที่ drift จากตัวจริง (กฎเดียวกับ unitPriceForQty)
 *
 * ลำดับล็อกยึดตาม createOrderInTx/finalizePosSale: **กะ → บิล → สต็อก** ไม่งั้น deadlock
 * กับการส่งครัวที่วิ่งพร้อมกัน
 */
export async function dropKitchenCancelledLineInTx(
  // ต้องเป็น PoolClient เต็มตัว ไม่ใช่ Pick<..,"query"> เพราะ cancelOrderInTx/createOrderInTx
  // รับ client จริง (ทั้งสองเปิด savepoint ภายใน)
  client: PoolClient,
  input: { tenantId: string; checkId: string; checkItemId: string; actorUserId: string }
): Promise<{ dropped: boolean; amountDue: number | null }> {
  // อ่านก่อนแบบไม่ล็อก เพื่อรู้ว่าต้องล็อกกะไหน — ต้องล็อกกะก่อนบิลตามลำดับข้างบน
  const pre = await client.query<{ status: string; pos_shift_id: string | null }>(
    `SELECT status, pos_shift_id FROM bms_restaurant_checks WHERE tenant_id = $1 AND id = $2`,
    [input.tenantId, input.checkId]
  );
  // บิลปิด/จ่ายเงินไปแล้ว: ห้ามแตะยอดที่ออกใบเสร็จไปแล้ว — ตั๋วยังยกเลิกได้ตามที่ครัวกด
  if (!pre.rowCount || pre.rows[0].status !== "OPEN") return { dropped: false, amountDue: null };
  if (pre.rows[0].pos_shift_id) {
    await client.query(
      `SELECT 1 FROM bms_pos_shifts WHERE tenant_id = $1 AND id = $2 FOR KEY SHARE`,
      [input.tenantId, pre.rows[0].pos_shift_id]
    );
  }
  await lockCheckInTx(client, input.tenantId, input.checkId);
  const checkResult = await client.query<any>(
    `SELECT * FROM bms_restaurant_checks
      WHERE tenant_id = $1 AND id = $2 AND status = 'OPEN'
      FOR UPDATE`,
    [input.tenantId, input.checkId]
  );
  if (!checkResult.rowCount) return { dropped: false, amountDue: null };
  const check = checkResult.rows[0];

  await ensureRestaurantItemSnapshotsInTx(client, input.tenantId, input.checkId);
  const cancelled = await client.query(
    `UPDATE bms_restaurant_check_items
        SET status = 'CANCELLED', updated_at = now()
      WHERE tenant_id = $1 AND check_id = $2 AND id = $3 AND status <> 'CANCELLED'
      RETURNING id`,
    [input.tenantId, input.checkId, input.checkItemId]
  );
  if (!cancelled.rowCount) return { dropped: false, amountDue: null };

  const remaining = await client.query<CheckItemRow>(
    `SELECT * FROM bms_restaurant_check_items
      WHERE tenant_id = $1 AND check_id = $2 AND status <> 'CANCELLED'
      ORDER BY created_at, id
      FOR UPDATE`,
    [input.tenantId, input.checkId]
  );

  await lockKitchenStockInTx(client, input.tenantId, check.location_id);
  if (check.current_order_id) {
    // ใบจองที่หายไปแล้วต้องไม่บล็อกครัว — รายการที่ครัวยกเลิกคืออาหารที่ทำไม่ได้จริง
    // การปฏิเสธที่นี่ทำให้จอครัวกดยกเลิกไม่ได้ทั้งที่บิลถูกคิดยอดใหม่ได้อยู่ดี
    if (await releaseCheckReservationInTx(client, input.tenantId, check.current_order_id) === "BLOCKED") {
      throw new RestaurantCheckError("บิลจองเดิมไม่อยู่ในสถานะที่คิดยอดใหม่ได้ — ยกเลิกตั๋วไม่สำเร็จ");
    }
  }

  const nextVersion = Number(check.version) + 1;
  let orderId: string | null = null;
  let amountDue = 0;
  if (remaining.rowCount) {
    const created = await createOrderInTx(client, {
      tenantId: input.tenantId,
      channel: "pos",
      items: remaining.rows.map(toOrderItem),
      locationId: check.location_id,
      posDeviceId: check.pos_device_id,
      posShiftId: check.pos_shift_id,
      cashierUserId: input.actorUserId,
      editorId: input.actorUserId,
      idempotencyKey: `restaurant:${input.checkId}:v${nextVersion}`,
      restaurantCheckId: input.checkId,
      restaurantServiceMode: normalizeRestaurantServiceMode(check.service_mode),
    });
    if (created.status !== "CREATED") {
      throw new RestaurantCheckError(`คิดยอดใหม่หลังครัวยกเลิกไม่สำเร็จ (${created.status}) — ยังไม่ยกเลิกตั๋ว`);
    }
    orderId = created.orderId;
    amountDue = created.amountDue;
  }

  // เหตุผลเดียวกับ repriceCheckAfterItemMoveInTx: ของที่เหลือหลังครัวยกเลิกอาจมีบรรทัดที่
  // ยังไม่ส่งครัวปนอยู่ (ลูกค้าสั่งรอบใหม่ระหว่างที่ครัวกำลังทำรอบก่อน) · เดิมประกาศว่า
  // reserved_version ตามทันเสมอ ซึ่งเปิดให้ settle ผ่านด่านแล้วเก็บเงินตามใบจองที่รวม
  // บรรทัดนั้นไว้ด้วย · และเมื่อไม่เหลือใบจองเลย reserved_version ต้องเป็น NULL ไม่ใช่เลขรุ่น
  await client.query(
    `UPDATE bms_restaurant_checks
        SET version = $3, reserved_version = $6, current_order_id = $4,
            amount_due = $5, updated_at = now()
      WHERE tenant_id = $1 AND id = $2`,
    [input.tenantId, input.checkId, nextVersion, orderId, amountDue,
      orderId == null || remaining.rows.some((row) => row.status === "NEW") ? null : nextVersion]
  );
  await client.query(
    `INSERT INTO bms_audit_log (tenant_id, actor, action, target, meta)
     VALUES ($1,$2,'restaurant.kitchen_cancel_line',$3,$4::jsonb)`,
    [input.tenantId, `user:${input.actorUserId}`, input.checkId,
      JSON.stringify({ checkItemId: input.checkItemId, amountDue, orderId })]
  );
  return { dropped: true, amountDue };
}

type KitchenRoundInput = {
  tenantId: string;
  locationId: string;
  deviceId: string;
  shiftId: string;
  checkId: string;
  actorUserId: string;
};

type KitchenRoundInTxResult = { status: "SENT"; kitchenTickets: number; orderId: string } | CreateOrderResult;

/** Caller owns BEGIN/COMMIT/ROLLBACK. This is shared by staff-entered and QR-accepted rounds. */
async function sendRestaurantKitchenRoundInTx(
  client: PoolClient,
  input: KitchenRoundInput
): Promise<KitchenRoundInTxResult> {
  const shift = await client.query(
    `SELECT 1 FROM bms_pos_shifts
      WHERE tenant_id = $1 AND id = $2 AND device_id = $3 AND location_id = $4
        AND status = 'OPEN'
      FOR KEY SHARE`,
    [input.tenantId, input.shiftId, input.deviceId, input.locationId]
  );
  if (!shift.rowCount) throw new RestaurantCheckError("ต้องเปิดกะของเครื่องนี้ก่อนส่งครัว");
  await lockCheckInTx(client, input.tenantId, input.checkId);
  const checkResult = await client.query<any>(
    `SELECT * FROM bms_restaurant_checks
      WHERE tenant_id = $1 AND id = $2 AND location_id = $3 AND status = 'OPEN'
      FOR UPDATE`,
    [input.tenantId, input.checkId, input.locationId]
  );
  if (!checkResult.rowCount) throw new RestaurantCheckError("บิลนี้ไม่อยู่ในสาขาหรือสถานะที่ส่งครัวได้");
  const check = checkResult.rows[0];
  const items = await client.query<CheckItemRow>(
    `SELECT * FROM bms_restaurant_check_items
      WHERE tenant_id = $1 AND check_id = $2 AND status <> 'CANCELLED'
      ORDER BY created_at, id
      FOR UPDATE`,
    [input.tenantId, input.checkId]
  );
  if (!items.rowCount) throw new RestaurantCheckError("ยังไม่มีรายการอาหารในบิล");
  const unsent = items.rows.filter((item) => item.status === "NEW");
  const reservation = check.current_order_id
    ? await client.query<{ status: string }>(
        `SELECT status FROM bms_orders WHERE tenant_id = $1 AND id = $2 FOR UPDATE`,
        [input.tenantId, check.current_order_id]
      )
    : null;
  const reservationStatus = reservation?.rows[0]?.status ?? null;
  const reservationAlive = reservationStatus === "PENDING";
  if (unsent.length === 0 && reservationAlive
      && Number(check.reserved_version) === Number(check.version)) {
    return { status: "SENT", kitchenTickets: 0, orderId: check.current_order_id };
  }

  await ensureRestaurantItemSnapshotsInTx(client, input.tenantId, input.checkId);
  await lockKitchenStockInTx(client, input.tenantId, input.locationId);
  if (check.current_order_id
      && await releaseCheckReservationInTx(client, input.tenantId, check.current_order_id) === "BLOCKED") {
    throw new RestaurantCheckError(
      `ใบจองของโต๊ะนี้อยู่สถานะ ${reservationStatus ?? "ไม่พบ"} ส่งครัวรอบใหม่ไม่ได้ — ให้ผู้ดูแลตรวจบิลนี้ก่อน`
    );
  }

  const created = await createOrderInTx(client, {
    tenantId: input.tenantId,
    channel: "pos",
    items: items.rows.map(toOrderItem),
    locationId: input.locationId,
    posDeviceId: input.deviceId,
    posShiftId: input.shiftId,
    cashierUserId: input.actorUserId,
    editorId: input.actorUserId,
    idempotencyKey: `restaurant:${input.checkId}:v${check.version}`,
    restaurantCheckId: input.checkId,
    freezeRestaurantItems: true,
    restaurantServiceMode: normalizeRestaurantServiceMode(check.service_mode),
  });
  if (created.status !== "CREATED") return created;

  const round = await client.query<{ next_round: number }>(
    `SELECT COALESCE(MAX(round_no), 0) + 1 AS next_round
       FROM bms_restaurant_check_items
      WHERE tenant_id = $1 AND check_id = $2`,
    [input.tenantId, input.checkId]
  );
  const roundNo = Number(round.rows[0].next_round);
  const sent = await client.query<{ id: string }>(
    `UPDATE bms_restaurant_check_items
        SET status = 'SENT', round_no = $3, sent_by = $4, sent_at = now(), updated_at = now()
      WHERE tenant_id = $1 AND check_id = $2 AND status = 'NEW'
      RETURNING id`,
    [input.tenantId, input.checkId, roundNo, input.actorUserId]
  );
  const kitchenOn = await isCapabilityEnabledInTx(client, input.tenantId, "KITCHEN_WORKFLOW");
  const roundStation = kitchenStationColumnsSql({ policy: "sp", orderLocation: "c.location_id" });
  const tickets = kitchenOn && sent.rowCount
    ? await client.query(
        `INSERT INTO bms_restaurant_kitchen_tickets
           (tenant_id, check_id, check_item_id, station, station_id)
         SELECT i.tenant_id, i.check_id, i.id, ${roundStation.name}, ${roundStation.id}
           FROM bms_restaurant_check_items i
           JOIN bms_restaurant_checks c
             ON c.tenant_id = i.tenant_id AND c.id = i.check_id
           LEFT JOIN bms_product_stock_policies sp
             ON sp.tenant_id = i.tenant_id AND sp.product_sku = i.product_sku
           LEFT JOIN bms_kitchen_stations st
             ON st.tenant_id = sp.tenant_id AND st.id = sp.kitchen_station_id
          WHERE i.tenant_id = $1 AND i.check_id = $2 AND i.id = ANY($3::uuid[])
         ON CONFLICT (tenant_id, check_item_id) DO NOTHING`,
        [input.tenantId, input.checkId, sent.rows.map((row) => row.id)]
      )
    : { rowCount: 0 };
  const linked = await client.query(
    `UPDATE bms_restaurant_checks
        SET current_order_id = $3, reserved_version = version,
            amount_due = $4, pos_device_id = $6, pos_shift_id = $7, updated_at = now()
      WHERE tenant_id = $1 AND id = $2 AND status = 'OPEN' AND version = $5`,
    [input.tenantId, input.checkId, created.orderId, created.amountDue, check.version,
      input.deviceId, input.shiftId]
  );
  if (!linked.rowCount) throw new RestaurantCheckError("บิลเปลี่ยนระหว่างส่งครัว กรุณาลองใหม่");
  await client.query(
    `INSERT INTO bms_audit_log (tenant_id, actor, action, target, meta)
     VALUES ($1,$2,'restaurant.kitchen_send',$3,$4::jsonb)`,
    [input.tenantId, `user:${input.actorUserId}`, input.checkId,
      JSON.stringify({ roundNo, itemCount: sent.rowCount, orderId: created.orderId })]
  );
  return { status: "SENT", kitchenTickets: tickets.rowCount ?? 0, orderId: created.orderId };
}

export async function sendRestaurantKitchenRound(input: KitchenRoundInput): Promise<{
  status: "SENT";
  check: Awaited<ReturnType<typeof getRestaurantCheck>>;
  kitchenTickets: number;
} | CreateOrderResult> {
  return withCheckLock(input.tenantId, input.checkId, () => retryOnDeadlock(async () => {
    const client = await getClient();
    try {
      await beginTenantTx(client, input.tenantId, { editorId: input.actorUserId });
      const result = await sendRestaurantKitchenRoundInTx(client, input);
      if (result.status !== "SENT") {
        await client.query("ROLLBACK");
        return result;
      }
      await client.query("COMMIT");
      return {
        status: "SENT" as const,
        check: await getRestaurantCheck(input.tenantId, input.checkId),
        kitchenTickets: result.kitchenTickets,
      };
    } catch (error) {
      try { await client.query("ROLLBACK"); } catch {}
      throw error;
    } finally {
      client.release();
    }
  }));
}

export async function acceptRestaurantQrSubmission(
  input: Omit<KitchenRoundInput, "checkId"> & { submissionId: string }
) {
  const pending = await query<{
    check_id: string;
    submission_status: string;
    product_sku: string;
    size: string | null;
    pack_code: string | null;
    pack_qty: number;
    modifier_codes: string[];
    kitchen_note: string | null;
    item_id: string;
  }>(
    `SELECT submission.check_id, submission.status AS submission_status,
            item.product_sku, item.size, item.pack_code, item.pack_qty,
            item.modifier_codes, item.kitchen_note, item.id AS item_id
       FROM bms_restaurant_qr_submissions submission
       JOIN bms_restaurant_qr_submission_items item
         ON item.tenant_id = submission.tenant_id AND item.submission_id = submission.id
      WHERE submission.tenant_id = $1 AND submission.location_id = $2
        AND submission.id = $3
      ORDER BY item.sort_order, item.id`,
    [input.tenantId, input.locationId, input.submissionId]
  );
  if (!pending.rowCount) throw new RestaurantCheckError("ไม่พบรายการ QR นี้ในสาขาที่ระบุ");
  const checkId = pending.rows[0].check_id;
  const roundInput: KitchenRoundInput = { ...input, checkId };
  if (pending.rows[0].submission_status === "ACCEPTED") {
    return {
      status: "ACCEPTED" as const,
      replayed: true,
      check: await getRestaurantCheck(input.tenantId, checkId),
    };
  }
  if (pending.rows[0].submission_status !== "PENDING") {
    throw new RestaurantCheckError("รายการนี้ถูกปฏิเสธหรือหมดอายุแล้ว");
  }
  const resolved = await Promise.all(pending.rows.map((row) => resolveRestaurantCheckItemRequest(
    input.tenantId,
    input.locationId,
    {
      sku: row.product_sku,
      size: row.size,
      packCode: row.pack_code,
      packQty: Number(row.pack_qty),
      modifierCodes: row.modifier_codes,
      kitchenNote: row.kitchen_note,
    }
  )));

  return withCheckLock(input.tenantId, checkId, async () => {
    const client = await getClient();
    try {
      await beginTenantTx(client, input.tenantId, { editorId: input.actorUserId });
      const activeShift = await client.query(
        `SELECT 1 FROM bms_pos_shifts
          WHERE tenant_id = $1 AND id = $2 AND device_id = $3 AND location_id = $4 AND status = 'OPEN'
          FOR UPDATE`,
        [input.tenantId, input.shiftId, input.deviceId, input.locationId]
      );
      if (!activeShift.rowCount) throw new RestaurantCheckError("ต้องเปิดกะของเครื่องนี้ก่อนรับออร์เดอร์ QR");
      await lockCheckInTx(client, input.tenantId, checkId);
      const submission = await client.query<{ status: string }>(
        `SELECT submission.status
           FROM bms_restaurant_qr_submissions submission
           JOIN bms_restaurant_checks check_row
             ON check_row.tenant_id = submission.tenant_id AND check_row.id = submission.check_id
          WHERE submission.tenant_id = $1 AND submission.location_id = $2
            AND submission.id = $3 AND submission.check_id = $4
            AND check_row.status = 'OPEN'
          FOR UPDATE OF submission, check_row`,
        [input.tenantId, input.locationId, input.submissionId, checkId]
      );
      if (!submission.rowCount) throw new RestaurantCheckError("บิลโต๊ะปิดแล้วหรือรายการไม่อยู่ในสาขานี้");
      if (submission.rows[0].status === "ACCEPTED") {
        await client.query("COMMIT");
        return { status: "ACCEPTED" as const, replayed: true, check: await getRestaurantCheck(input.tenantId, checkId) };
      }
      if (submission.rows[0].status !== "PENDING") {
        throw new RestaurantCheckError("รายการนี้ถูกปฏิเสธหรือหมดอายุแล้ว");
      }

      const staffDraft = await client.query(
        `SELECT 1 FROM bms_restaurant_check_items
          WHERE tenant_id = $1 AND check_id = $2 AND status = 'NEW'
          LIMIT 1 FOR UPDATE`,
        [input.tenantId, checkId]
      );
      if (staffDraft.rowCount) {
        throw new RestaurantCheckError(
          "บิลนี้มีรายการที่พนักงานยังไม่ส่งครัว กรุณาส่งหรือลบรายการนั้นก่อนรับออร์เดอร์ QR"
        );
      }

      const insertedIds: string[] = [];
      for (const item of resolved) {
        const inserted = await client.query<{ id: string }>(
          `INSERT INTO bms_restaurant_check_items
             (tenant_id, check_id, product_sku, product_name, size, pack_qty,
              pack_code, unit_name, base_qty, pack_price, modifier_codes,
              modifier_names, kitchen_note, added_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
           RETURNING id`,
          [input.tenantId, checkId, item.sku, item.productName, item.size, item.packQty,
            item.packCode, item.unitName, item.baseQty, item.packPrice, item.modifierCodes,
            item.modifierNames, item.kitchenNote, input.actorUserId]
        );
        insertedIds.push(inserted.rows[0].id);
      }
      await client.query(
        `UPDATE bms_restaurant_checks SET version = version + 1, updated_at = now()
          WHERE tenant_id = $1 AND id = $2 AND location_id = $3 AND status = 'OPEN'`,
        [input.tenantId, checkId, input.locationId]
      );
      const sent = await sendRestaurantKitchenRoundInTx(client, roundInput);
      if (sent.status !== "SENT") {
        await client.query("ROLLBACK");
        return sent;
      }
      for (let index = 0; index < pending.rows.length; index += 1) {
        await client.query(
          `UPDATE bms_restaurant_qr_submission_items
              SET accepted_check_item_id = $4
            WHERE tenant_id = $1 AND submission_id = $2 AND id = $3`,
          [input.tenantId, input.submissionId, pending.rows[index].item_id, insertedIds[index]]
        );
      }
      await client.query(
        `UPDATE bms_restaurant_qr_submissions
            SET status = 'ACCEPTED', reviewed_by = $4, reviewed_at = now(), updated_at = now()
          WHERE tenant_id = $1 AND location_id = $2 AND id = $3 AND status = 'PENDING'`,
        [input.tenantId, input.locationId, input.submissionId, input.actorUserId]
      );
      const qrOriginTable = await client.query<{ present: boolean }>(
        "SELECT to_regclass('public.bms_restaurant_qr_item_origins') IS NOT NULL AS present"
      );
      if (qrOriginTable.rows[0]?.present) {
        for (let index = 0; index < pending.rows.length; index += 1) {
          await client.query(
            `INSERT INTO bms_restaurant_qr_item_origins
               (tenant_id, submission_id, submission_item_id, check_item_id)
             VALUES ($1,$2,$3,$4)`,
            [input.tenantId, input.submissionId, pending.rows[index].item_id, insertedIds[index]]
          );
        }
      }
      await client.query(
        `INSERT INTO bms_audit_log (tenant_id, actor, action, target, meta)
         VALUES ($1,$2,'restaurant.qr_submission.accept',$3,$4::jsonb)`,
        [input.tenantId, `user:${input.actorUserId}`, input.submissionId,
          JSON.stringify({ checkId, itemCount: insertedIds.length })]
      );
      await client.query("COMMIT");
      return {
        status: "ACCEPTED" as const,
        replayed: false,
        kitchenTickets: sent.kitchenTickets,
        check: await getRestaurantCheck(input.tenantId, checkId),
      };
    } catch (error) {
      try { await client.query("ROLLBACK"); } catch {}
      throw error;
    } finally {
      client.release();
    }
  });
}

/** Customer kiosk proposals use the same check reservation and kitchen transaction as QR orders. */
export async function acceptRestaurantKioskSubmission(
  input: Omit<KitchenRoundInput, "checkId"> & {
    submissionId: string; checkId?: string | null; quoteFingerprint?: string;
    confirmedPriceChange?: boolean; confirmedTable?: boolean; expectedCheckVersion?: number;
    expectedTableId?: string | null; expectedCheckOpenedAt?: string | null;
  }
) {
  const pending = await kioskTenantRead(input.tenantId, (client) => client.query<{
    service_mode: RestaurantServiceMode; status: string; check_id: string | null;
    items: Array<RestaurantCheckItemRequest & { submittedQuote?: unknown }>;
  }>(
    `SELECT service_mode,
            CASE WHEN status = 'PENDING' AND submitted_at <= now() - interval '30 minutes'
                 THEN 'EXPIRED' ELSE status END AS status,
            check_id, items
       FROM bms_restaurant_kiosk_submissions
      WHERE tenant_id = $1 AND location_id = $2 AND id = $3`,
    [input.tenantId, input.locationId, input.submissionId]
  ));
  const row = pending.rows[0];
  if (!row) throw new RestaurantCheckError("ไม่พบคำขอสั่งอาหารจากจอนี้");
  if (row.status === "ACCEPTED" && row.check_id) {
    return { status: "ACCEPTED" as const, replayed: true,
      check: await getRestaurantCheck(input.tenantId, row.check_id) };
  }
  if (row.status !== "PENDING") throw new RestaurantCheckError("คำขอนี้ถูกรับ ปฏิเสธ หรือหมดอายุแล้ว");
  if (row.service_mode === "DINE_IN" && !input.checkId) {
    throw new RestaurantCheckError("กรุณาเลือกบิลโต๊ะที่เปิดอยู่ก่อนรับคำขอกินในร้าน");
  }
  if (!/^[0-9a-f]{64}$/.test(input.quoteFingerprint ?? "")) {
    throw new RestaurantCheckError("กรุณาตรวจราคาและรายการล่าสุดก่อนกดรับ");
  }
  const work = async () => {
    const client = await getClient();
    try {
      await beginTenantTx(client, input.tenantId, { editorId: input.actorUserId });
      const shift = await client.query(
        `SELECT 1 FROM bms_pos_shifts
          WHERE tenant_id = $1 AND id = $2 AND device_id = $3 AND location_id = $4
            AND status = 'OPEN' FOR UPDATE`,
        [input.tenantId, input.shiftId, input.deviceId, input.locationId]
      );
      if (!shift.rowCount) throw new RestaurantCheckError("ต้องเปิดกะก่อนรับคำขอจากจอ");
      if (row.service_mode === "DINE_IN") await lockCheckInTx(client, input.tenantId, input.checkId!);
      const submission = await client.query<{
        status: string; service_mode: RestaurantServiceMode; check_id: string | null;
      }>(
        `SELECT CASE WHEN status = 'PENDING' AND submitted_at <= now() - interval '30 minutes'
                     THEN 'EXPIRED' ELSE status END AS status,
                service_mode, check_id FROM bms_restaurant_kiosk_submissions
          WHERE tenant_id = $1 AND location_id = $2 AND id = $3 FOR UPDATE`,
        [input.tenantId, input.locationId, input.submissionId]
      );
      const current = submission.rows[0];
      if (!current) throw new RestaurantCheckError("ไม่พบคำขอนี้ในสาขา");
      if (current.status === "ACCEPTED" && current.check_id) {
        await client.query("COMMIT");
        return { status: "ACCEPTED" as const, replayed: true,
          check: await getRestaurantCheck(input.tenantId, current.check_id) };
      }
      if (current.status !== "PENDING" || current.service_mode !== row.service_mode) {
        throw new RestaurantCheckError("คำขอนี้ถูกรับ ปฏิเสธ หรือหมดอายุแล้ว");
      }
      let checkId = "";
      if (current.service_mode === "DINE_IN") {
        if (!input.confirmedTable) throw new RestaurantCheckError("กรุณายืนยันโต๊ะและบิลกับลูกค้าก่อนรับคำขอ");
        const check = await client.query<{
          version: number; table_id: string; opened_at: Date;
        }>(
          `SELECT version, table_id, opened_at FROM bms_restaurant_checks
            WHERE tenant_id = $1 AND location_id = $2 AND id = $3
              AND service_mode = 'DINE_IN' AND status = 'OPEN' FOR UPDATE`,
          [input.tenantId, input.locationId, input.checkId]
        );
        const selected = check.rows[0];
        if (!selected) throw new RestaurantCheckError("บิลโต๊ะนี้ไม่เปิดอยู่ในสาขา");
        if (Number(selected.version) !== input.expectedCheckVersion
          || selected.table_id !== input.expectedTableId
          || selected.opened_at.toISOString() !== input.expectedCheckOpenedAt) {
          throw new RestaurantCheckError("โต๊ะหรือบิลเปลี่ยนหลังตรวจ กรุณาตรวจโต๊ะกับลูกค้าอีกครั้ง");
        }
        checkId = input.checkId!;
        const draft = await client.query(
          `SELECT 1 FROM bms_restaurant_check_items
            WHERE tenant_id = $1 AND check_id = $2 AND status = 'NEW' LIMIT 1 FOR UPDATE`,
          [input.tenantId, checkId]
        );
        if (draft.rowCount) throw new RestaurantCheckError("บิลโต๊ะมีรายการพนักงานค้างส่งครัว กรุณาจัดการก่อน");
      } else {
        if (input.checkId) throw new RestaurantCheckError("คำขอรับกลับต้องไม่ผูกบิลโต๊ะ");
      }
      const { quote, resolved } = await resolveRestaurantKioskQuote(
        input.tenantId, input.locationId, row.items, client);
      if (quote.fingerprint !== input.quoteFingerprint) {
        throw new RestaurantCheckError("ราคาหรือตัวเลือกเปลี่ยนหลังตรวจ กรุณาตรวจและยืนยันกับลูกค้าอีกครั้ง");
      }
      const priceChanged = kioskQuoteChanged(row.items.map((item) => item.submittedQuote ?? null), quote);
      if (priceChanged && !input.confirmedPriceChange) {
        throw new RestaurantCheckError("เมนู ตัวเลือก หรือราคาเปลี่ยนจากตอนลูกค้าส่ง กรุณายืนยันกับลูกค้าก่อนรับ");
      }
      if (current.service_mode === "TAKEAWAY") {
        checkId = await openRestaurantCheckInTx(client, {
          tenantId: input.tenantId, locationId: input.locationId,
          deviceId: input.deviceId, shiftId: input.shiftId,
          serviceMode: "TAKEAWAY", guestCount: 1, actorUserId: input.actorUserId,
        });
      }
      if (!checkId) throw new RestaurantCheckError("ไม่สามารถระบุบิลสำหรับคำขอนี้");
      const insertedIds: string[] = [];
      for (const item of resolved) {
        const inserted = await client.query<{ id: string }>(
          `INSERT INTO bms_restaurant_check_items
             (tenant_id, check_id, product_sku, product_name, size, pack_qty,
              pack_code, unit_name, base_qty, pack_price, modifier_codes,
              modifier_names, kitchen_note, added_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
           RETURNING id`,
          [input.tenantId, checkId, item.sku, item.productName, item.size, item.packQty,
            item.packCode, item.unitName, item.baseQty, item.packPrice, item.modifierCodes,
            item.modifierNames, item.kitchenNote, input.actorUserId]
        );
        insertedIds.push(inserted.rows[0].id);
      }
      await client.query(
        `UPDATE bms_restaurant_checks SET version = version + 1, updated_at = now()
          WHERE tenant_id = $1 AND location_id = $2 AND id = $3 AND status = 'OPEN'`,
        [input.tenantId, input.locationId, checkId]
      );
      const sent = await sendRestaurantKitchenRoundInTx(client, { ...input, checkId });
      if (sent.status !== "SENT") {
        await client.query("ROLLBACK");
        return sent;
      }
      // The order is the money source. Verify its gross receipt prices before making the
      // kitchen work visible; a modifier/catalog race must roll back the entire round.
      const frozen = await client.query<{ restaurant_check_item_id: string; receipt_unit_price: string }>(
        `SELECT oi.restaurant_check_item_id, oi.receipt_unit_price::text
           FROM bms_restaurant_checks c
           JOIN bms_order_items oi
             ON oi.tenant_id = c.tenant_id AND oi.order_id = c.current_order_id
          WHERE c.tenant_id = $1 AND c.location_id = $2 AND c.id = $3
            AND oi.restaurant_check_item_id = ANY($4::uuid[])`,
        [input.tenantId, input.locationId, checkId, insertedIds]
      );
      const byItem = new Map(frozen.rows.map((line) => [line.restaurant_check_item_id, Number(line.receipt_unit_price)]));
      if (byItem.size !== insertedIds.length || insertedIds.some((id, index) =>
        Math.round((byItem.get(id) ?? NaN) * 100) !== Math.round(quote.lines[index].unitPrice * 100))) {
        throw new RestaurantCheckError("ยอดในบิลเปลี่ยนหลังตรวจราคา กรุณาตรวจใหม่ก่อนส่งครัว");
      }
      const finalQuote = await quoteRestaurantKioskItems(input.tenantId, input.locationId, row.items, client);
      if (finalQuote.fingerprint !== quote.fingerprint) {
        throw new RestaurantCheckError("เมนู ราคา หรือตัวเลือกเปลี่ยนระหว่างรับคำขอ กรุณาตรวจและยืนยันกับลูกค้าใหม่");
      }
      await client.query(
        `UPDATE bms_restaurant_kiosk_submissions
            SET status = 'ACCEPTED', check_id = $4, reviewed_by = $5,
                accepted_order_id = $6,
                reviewed_at = now(), updated_at = now()
          WHERE tenant_id = $1 AND location_id = $2 AND id = $3 AND status = 'PENDING'`,
        [input.tenantId, input.locationId, input.submissionId, checkId, input.actorUserId, sent.orderId]
      );
      // Keep the proposal's exact line identities in this transaction. Later
      // rounds replace the order and split/merge can move these check items.
      await client.query(
        `INSERT INTO bms_restaurant_kiosk_submission_items
           (tenant_id, location_id, submission_id, line_no, check_item_id)
         SELECT $1, $2, $3, ordinality::int, check_item_id
           FROM unnest($4::uuid[]) WITH ORDINALITY AS lines(check_item_id, ordinality)`,
        [input.tenantId, input.locationId, input.submissionId, insertedIds]
      );
      await client.query(
        `INSERT INTO bms_audit_log (tenant_id, actor, action, target, meta)
         VALUES ($1,$2,'restaurant.kiosk.accept',$3,$4::jsonb)`,
        [input.tenantId, `user:${input.actorUserId}`, input.submissionId,
          JSON.stringify({ checkId, acceptedOrderId: sent.orderId,
            serviceMode: current.service_mode, itemCount: resolved.length,
            quoteFingerprint: quote.fingerprint, priceChanged,
            tableConfirmed: input.confirmedTable === true, tableId: input.expectedTableId ?? null })]
      );
      await client.query("COMMIT");
      return { status: "ACCEPTED" as const, replayed: false,
        kitchenTickets: sent.kitchenTickets, check: await getRestaurantCheck(input.tenantId, checkId) };
    } catch (error) {
      try { await client.query("ROLLBACK"); } catch {}
      throw error;
    } finally { client.release(); }
  };
  return row.service_mode === "DINE_IN"
    ? withCheckLock(input.tenantId, input.checkId!, work)
    : work();
}

export async function moveRestaurantCheck(input: {
  tenantId: string;
  locationId: string;
  checkId: string;
  targetTableId: string;
  actorUserId: string;
}) {
  return withCheckLock(input.tenantId, input.checkId, async () => {
    const client = await getClient();
    try {
      await beginTenantTx(client, input.tenantId, { editorId: input.actorUserId });
      await lockCheckInTx(client, input.tenantId, input.checkId);
      await client.query(
        `SELECT 1 FROM bms_restaurant_tables WHERE tenant_id = $1 AND id = $2 AND location_id = $3 FOR UPDATE`,
        [input.tenantId, input.targetTableId, input.locationId]
      );
      await assertTableFreeInTx(client, input.tenantId, input.targetTableId, input.checkId, "โต๊ะปลายทางมีบิลเปิดอยู่แล้ว");
      const moved = await client.query<{ previous_table_id: string }>(
        `WITH current AS (
           SELECT table_id AS previous_table_id FROM bms_restaurant_checks
            WHERE tenant_id = $1 AND id = $2 AND location_id = $3
              AND status = 'OPEN' AND service_mode = 'DINE_IN'
            FOR UPDATE
         )
         UPDATE bms_restaurant_checks c
            SET table_id = $4, updated_at = now()
           FROM current
          WHERE c.tenant_id = $1 AND c.id = $2
            AND EXISTS (
              SELECT 1 FROM bms_restaurant_tables t
               WHERE t.tenant_id = $1 AND t.id = $4 AND t.location_id = $3 AND t.active AND NOT t.blocked
            )
          RETURNING current.previous_table_id`,
        [input.tenantId, input.checkId, input.locationId, input.targetTableId]
      );
      if (!moved.rowCount) throw new RestaurantCheckError("ย้ายโต๊ะไม่ได้");
      // Submissions keep their scan-time table snapshot so their session chain stays immutable.
      // The staff inbox resolves the table from the check, so pending proposals visibly follow the
      // party while the old browser session stops matching the check and must rescan at destination.
      await client.query(
        `UPDATE bms_restaurant_qr_sessions
            SET revoked_at = COALESCE(revoked_at, now())
          WHERE tenant_id = $1 AND check_id = $2 AND revoked_at IS NULL`,
        [input.tenantId, input.checkId]
      );
      await client.query(
        `INSERT INTO bms_audit_log (tenant_id, actor, action, target, meta)
         VALUES ($1,$2,'restaurant.check_move',$3,$4::jsonb)`,
        [input.tenantId, `user:${input.actorUserId}`, input.checkId,
          JSON.stringify({ from: moved.rows[0].previous_table_id, to: input.targetTableId })]
      );
      await client.query("COMMIT");
      return getRestaurantCheck(input.tenantId, input.checkId);
    } catch (error: any) {
      try { await client.query("ROLLBACK"); } catch {}
      if (error?.code === "23505") throw new RestaurantCheckError("โต๊ะปลายทางมีบิลเปิดอยู่แล้ว");
      throw error;
    } finally {
      client.release();
    }
  });
}

/**
 * ล็อกบิลหลายใบพร้อมกัน — เรียงตาม id เสมอ
 *
 * การรวมบิลแตะสองใบในทรานแซกชันเดียว ถ้าสองคำขอที่สลับต้นทาง/ปลายทางกันวิ่งพร้อมกัน
 * (A→B กับ B→A) แล้วต่างคนต่างล็อกตามลำดับที่ตัวเองได้รับมา จะได้ deadlock ทันที ·
 * เรียงตาม id ก่อนเสมอทำให้ทุกคำขอไล่ล็อกในลำดับเดียวกัน — กฎเดียวกับที่ทั้งโมดูล
 * ใช้กับลำดับ กะ → บิล → ใบจอง → สต็อก
 */
function withChecksLock<T>(tenantId: string, checkIds: string[], work: () => Promise<T>): Promise<T> {
  const ordered = [...new Set(checkIds)].sort();
  return ordered.reduceRight<() => Promise<T>>(
    (next, checkId) => () => withCheckLock(tenantId, checkId, next),
    work
  )();
}

type CheckMoveContext = {
  tenantId: string;
  locationId: string;
  deviceId: string;
  shiftId: string;
  actorUserId: string;
};

/**
 * คิดยอดและจองสต็อกใหม่ให้บิลหนึ่งใบหลังรายการเปลี่ยนมือ (แยกบิล/รวมบิล)
 *
 * ใช้ **เส้นทางเดียวกับการส่งครัวรอบถัดไป**: ปล่อยใบจองเดิม แล้วสร้างใหม่จากบรรทัดที่
 * เหลือด้วย `createOrderInTx` ตัวเดิม · ห้ามบวก/ลบ `amount_due` เองจากราคาบรรทัดที่ย้าย
 * เพราะจะกลายเป็นสูตรเงินชุดที่สองที่ drift จากตัวจริง (กฎเดียวกับ `unitPriceForQty`
 * และเหตุผลเดียวกับที่ `dropKitchenCancelledLineInTx` สร้างออร์เดอร์ใหม่ทั้งใบ)
 *
 * **จองใหม่เฉพาะบิลที่ "เคยจอง" หรือ "ตอนนี้ถืออาหารที่ส่งครัวไปแล้ว"** — บิลที่มีแต่
 * บรรทัดยังไม่ส่งครัวไม่เคยจองสต็อกมาก่อน ถ้าไปบังคับให้จองตอนแยกบิล การแยกบิลจะล้ม
 * ด้วย `OUT_OF_STOCK` ในสถานการณ์ที่การ "กดเพิ่มรายการ" เมื่อครู่ยังผ่าน ซึ่งอ่านไม่รู้เรื่อง
 * ที่หน้าเคาน์เตอร์และไม่มีทางแก้นอกจากลบรายการทิ้ง
 *
 * ผู้เรียกต้องล็อกกะและบิลใบนี้มาก่อนแล้ว (ลำดับ กะ → บิล → ใบจอง → สต็อก)
 */
async function repriceCheckAfterItemMoveInTx(
  client: PoolClient,
  ctx: CheckMoveContext,
  checkId: string
): Promise<{ orderId: string | null; amountDue: number }> {
  const checkResult = await client.query<any>(
    `SELECT * FROM bms_restaurant_checks
      WHERE tenant_id = $1 AND id = $2 AND location_id = $3 AND status = 'OPEN'
      FOR UPDATE`,
    [ctx.tenantId, checkId, ctx.locationId]
  );
  if (!checkResult.rowCount) throw new RestaurantCheckError("บิลนี้ไม่อยู่ในสาขาหรือสถานะที่แก้ไขได้");
  const check = checkResult.rows[0];
  const items = await client.query<CheckItemRow>(
    `SELECT * FROM bms_restaurant_check_items
      WHERE tenant_id = $1 AND check_id = $2 AND status <> 'CANCELLED'
      ORDER BY created_at, id
      FOR UPDATE`,
    [ctx.tenantId, checkId]
  );
  const hadReservation = Boolean(check.current_order_id);
  const holdsSentFood = items.rows.some((row) => row.status === "SENT");
  // บรรทัดที่ยังไม่ส่งครัวยังอยู่บนบิลได้หลังแยก/รวมบิล (ทั้งสองเส้นย้ายทุกบรรทัดที่ยังไม่ถูก
  // ยกเลิก ไม่ใช่เฉพาะที่ส่งครัวแล้ว) · ใบจองรอบใหม่จึงครอบบรรทัด NEW ไปด้วย แต่ **ห้าม**
  // ประกาศว่า reserved_version ตามทันเนื้อหาบิล เพราะนั่นคือด่านฝั่ง server ด่านเดียวที่กัน
  // "คิดเงินทั้งที่ยังมีของไม่ได้ส่งครัว" (settleRestaurantCheck) · ปล่อยให้เท่ากันแปลว่า
  // เหลือแต่ปุ่มบนจอเป็นตัวกัน แล้วลูกค้าจ่ายค่าอาหารที่ครัวไม่เคยได้รับคำสั่งให้ทำ
  const holdsUnsentFood = items.rows.some((row) => row.status === "NEW");
  await lockKitchenStockInTx(client, ctx.tenantId, ctx.locationId);
  if (hadReservation
      && await releaseCheckReservationInTx(client, ctx.tenantId, check.current_order_id) === "BLOCKED") {
    throw new RestaurantCheckError(
      "บิลจองเดิมไม่อยู่ในสถานะที่คิดยอดใหม่ได้ — ให้ผู้ดูแลตรวจบิลนี้ก่อน"
    );
  }
  const nextVersion = Number(check.version) + 1;
  let orderId: string | null = null;
  let amountDue = 0;
  if (items.rowCount && (hadReservation || holdsSentFood)) {
    const created = await createOrderInTx(client, {
      tenantId: ctx.tenantId,
      channel: "pos",
      items: items.rows.map(toOrderItem),
      locationId: ctx.locationId,
      posDeviceId: ctx.deviceId,
      posShiftId: ctx.shiftId,
      cashierUserId: ctx.actorUserId,
      editorId: ctx.actorUserId,
      idempotencyKey: `restaurant:${checkId}:v${nextVersion}`,
      restaurantCheckId: checkId,
      restaurantServiceMode: normalizeRestaurantServiceMode(check.service_mode),
    });
    if (created.status !== "CREATED") {
      throw new RestaurantCheckError(`คิดยอดใหม่ไม่สำเร็จ (${created.status}) — ยังไม่มีอะไรถูกย้าย`);
    }
    orderId = created.orderId;
    amountDue = created.amountDue;
  }
  await client.query(
    `UPDATE bms_restaurant_checks
        SET version = $3, reserved_version = $4, current_order_id = $5, amount_due = $6,
            pos_device_id = $7, pos_shift_id = $8, updated_at = now()
      WHERE tenant_id = $1 AND id = $2`,
    [ctx.tenantId, checkId, nextVersion,
      orderId == null || holdsUnsentFood ? null : nextVersion, orderId, amountDue,
      ctx.deviceId, ctx.shiftId]
  );
  return { orderId, amountDue };
}

/**
 * ย้ายบรรทัดไปอีกบิล พร้อมเรียงเลขรอบครัวใหม่ให้เป็นของบิลปลายทาง
 *
 * `round_no` คือ "ลำดับที่อาหารถูกส่งครัวสำหรับบิลใบนี้" ไม่ใช่รหัสสากล — ยกเลขเดิมข้ามบิล
 * ไปด้วยจะทำให้บิลปลายทางมีสองกลุ่มที่เขียนว่า "รอบ 1" แล้วแผงบิลจับรวมเป็นกลุ่มเดียว
 * (จอจัดกลุ่มด้วย `roundNo`) · ใช้ DENSE_RANK เพื่อ **รักษาลำดับของรอบเดิม** ไว้แทนที่จะ
 * ยุบทุกอย่างเป็นรอบเดียว — ครัวส่งของมาสามรอบก็ยังเห็นสามกลุ่มบนบิลใหม่
 *
 * `sent_at` ของแต่ละบรรทัดไม่ถูกแตะ เพราะนั่นคือเวลาที่ครัวได้รับจริง
 */
async function moveCheckItemsInTx(
  client: PoolClient,
  input: { tenantId: string; fromCheckId: string; toCheckId: string; itemIds: string[] | null }
): Promise<number> {
  // Capture legacy evidence while each row still belongs to its original order/check.
  for (const checkId of [input.fromCheckId, input.toCheckId].sort()) {
    await ensureRestaurantItemSnapshotsInTx(client, input.tenantId, checkId);
  }
  const base = await client.query<{ base: number }>(
    `SELECT COALESCE(MAX(round_no), 0) AS base
       FROM bms_restaurant_check_items
      WHERE tenant_id = $1 AND check_id = $2`,
    [input.tenantId, input.toCheckId]
  );
  const moved = await client.query<{ id: string }>(
    `WITH picked AS (
       SELECT id, round_no,
              CASE WHEN round_no IS NULL THEN NULL
                   ELSE $5::int + DENSE_RANK() OVER (ORDER BY round_no) END AS next_round
         FROM bms_restaurant_check_items
        WHERE tenant_id = $1 AND check_id = $2 AND status <> 'CANCELLED'
          AND ($4::uuid[] IS NULL OR id = ANY($4::uuid[]))
     )
     UPDATE bms_restaurant_check_items i
        SET check_id = $3, round_no = picked.next_round, updated_at = now()
       FROM picked
      WHERE i.tenant_id = $1 AND i.id = picked.id
      RETURNING i.id`,
    [input.tenantId, input.fromCheckId, input.toCheckId, input.itemIds, Number(base.rows[0].base)]
  );
  if (moved.rowCount) {
    // ตั๋วครัวต้องตามบรรทัดไป ไม่งั้นกระดานครัวจะบอกโต๊ะผิดให้คนยกอาหาร
    // (`bms_restaurant_kitchen_tickets.check_id` เป็นทางเดียวที่ตั๋วรู้ว่าตัวเองอยู่โต๊ะไหน)
    await client.query(
      `UPDATE bms_restaurant_kitchen_tickets
          SET check_id = $3, updated_at = now()
        WHERE tenant_id = $1 AND check_id = $2 AND check_item_id = ANY($4::uuid[])`,
      [input.tenantId, input.fromCheckId, input.toCheckId, moved.rows.map((row) => row.id)]
    );
  }
  return moved.rowCount ?? 0;
}

/**
 * แยกบิล — ย้ายบางรายการออกไปเป็นบิลใบใหม่ของ **โต๊ะเดิม**
 *
 * ทำที่โต๊ะเดิมโดยตั้งใจ เพราะนี่คือสิ่งที่ลูกค้าขอจริง ("โต๊ะนี้ขอแยกจ่าย") ไม่ใช่การย้ายโต๊ะ
 * ซึ่งมีปุ่มของตัวเองอยู่แล้ว · บิลใบใหม่เป็นบิลเต็มใบ (จองสต็อกเอง ออกใบกำกับเอง คิดเงินเอง)
 * จึงเดินเส้นทางเงินเส้นเดิมทั้งหมดโดยไม่ต้องมีกลไก "จ่ายบางส่วน" ซึ่งเครื่องคิดเงินตัวนี้
 * ไม่มีและไม่ควรมี (`recordPosSale` บังคับว่ายอดต้องตรงเป๊ะทั้งใบ)
 *
 * ต้องเหลืออย่างน้อยหนึ่งรายการไว้ที่ใบเดิม — ย้ายออกทั้งหมดคือการเปลี่ยนเลขบิลเปล่า ๆ
 * แล้วทิ้งบิลว่างไว้บนโต๊ะให้คนมาสงสัยทีหลัง
 */
export async function splitRestaurantCheck(input: {
  tenantId: string;
  locationId: string;
  deviceId: string;
  shiftId: string;
  checkId: string;
  itemIds: string[];
  guestCount?: number | null;
  actorUserId: string;
}) {
  const itemIds = [...new Set((input.itemIds ?? []).map((id) => String(id ?? "").trim()).filter(Boolean))];
  if (!itemIds.length) throw new RestaurantCheckError("เลือกรายการที่จะแยกไปบิลใหม่ก่อน");
  return withCheckLock(input.tenantId, input.checkId, async () => {
    const client = await getClient();
    try {
      await beginTenantTx(client, input.tenantId, { editorId: input.actorUserId });
      const shift = await client.query(
        `SELECT 1 FROM bms_pos_shifts
          WHERE tenant_id = $1 AND id = $2 AND device_id = $3 AND location_id = $4 AND status = 'OPEN'
          FOR KEY SHARE`,
        [input.tenantId, input.shiftId, input.deviceId, input.locationId]
      );
      if (!shift.rowCount) throw new RestaurantCheckError("ต้องเปิดกะของเครื่องนี้ก่อนแยกบิล");
      await lockCheckInTx(client, input.tenantId, input.checkId);
      const source = await client.query<{ table_id: string | null; guest_count: number; service_mode: string }>(
        `SELECT table_id, guest_count, service_mode FROM bms_restaurant_checks
          WHERE tenant_id = $1 AND id = $2 AND location_id = $3 AND status = 'OPEN'
          FOR UPDATE`,
        [input.tenantId, input.checkId, input.locationId]
      );
      if (!source.rowCount) throw new RestaurantCheckError("บิลนี้ไม่อยู่ในสาขาหรือสถานะที่แยกบิลได้");
      if (source.rows[0].service_mode !== "DINE_IN" || !source.rows[0].table_id) {
        throw new RestaurantCheckError("แยกบิลได้เฉพาะบิลโต๊ะ");
      }

      const picked = await client.query<{ picked: number; remaining: number }>(
        `SELECT COUNT(*) FILTER (WHERE id = ANY($3::uuid[]))::int AS picked,
                COUNT(*) FILTER (WHERE NOT (id = ANY($3::uuid[])))::int AS remaining
           FROM bms_restaurant_check_items
          WHERE tenant_id = $1 AND check_id = $2 AND status <> 'CANCELLED'`,
        [input.tenantId, input.checkId, itemIds]
      );
      if (Number(picked.rows[0].picked) !== itemIds.length) {
        throw new RestaurantCheckError("มีรายการที่เลือกไม่อยู่ในบิลนี้แล้ว กรุณารีเฟรชแล้วลองใหม่");
      }
      if (Number(picked.rows[0].remaining) < 1) {
        throw new RestaurantCheckError("ต้องเหลืออย่างน้อยหนึ่งรายการไว้ที่บิลเดิม");
      }

      // หา "ช่องว่างที่น้อยที่สุด" ไม่ใช่ MAX+1 — เลขบิลของโต๊ะเป็นช่อง 1..20 ที่ CHECK ของ
      // ตารางบังคับไว้ · MAX+1 เดินหน้าอย่างเดียว ดังนั้นโต๊ะที่ปิดใบเลขน้อยแล้วแยกจากใบเลข
      // มากซ้ำ ๆ จะไต่ชนเพดานทั้งที่เปิดอยู่ใบเดียว แล้วขึ้นข้อความ "ครบเพดาน 20 ใบ" ซึ่งไม่จริง
      // · คืนช่องที่ว่างแล้วมาใช้ใหม่ทำให้ข้อความนั้นเป็นจริงเสมอเมื่อมันขึ้น (ลำดับเวลายังไล่ได้
      // จาก split_from_check_id และ opened_at ไม่ได้พึ่งเลขช่อง)
      const nextGroup = await client.query<{ next_group: number }>(
        `SELECT n AS next_group
           FROM generate_series(1, 20) AS n
          WHERE NOT EXISTS (
            SELECT 1 FROM bms_restaurant_checks c
             WHERE c.tenant_id = $1 AND c.table_id = $2
               AND c.status IN ('OPEN','CLOSING') AND c.split_group_no = n
          )
          ORDER BY n
          LIMIT 1`,
        [input.tenantId, source.rows[0].table_id]
      );
      if (!nextGroup.rowCount) {
        throw new RestaurantCheckError("โต๊ะนี้มีบิลที่เปิดอยู่ครบเพดานแล้ว (20 ใบ)");
      }
      const created = await client.query<{ id: string }>(
        `INSERT INTO bms_restaurant_checks
           (tenant_id, location_id, table_id, pos_device_id, pos_shift_id, guest_count,
            opened_by, split_group_no, split_from_check_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
         RETURNING id`,
        [input.tenantId, input.locationId, source.rows[0].table_id, input.deviceId, input.shiftId,
          Math.min(Math.max(Math.trunc(input.guestCount ?? 1), 1), 500), input.actorUserId,
          Number(nextGroup.rows[0].next_group), input.checkId]
      );
      const targetId = created.rows[0].id;
      const moved = await moveCheckItemsInTx(client, {
        tenantId: input.tenantId,
        fromCheckId: input.checkId,
        toCheckId: targetId,
        itemIds,
      });
      if (moved !== itemIds.length) {
        throw new RestaurantCheckError("ย้ายรายการไม่ครบ กรุณารีเฟรชแล้วลองใหม่");
      }
      // ปล่อยของที่ใบเดิมจองไว้ **ก่อน** ให้ใบใหม่จอง ไม่งั้นสองใบแย่งสต็อกก้อนเดียวกัน
      // แล้วการแยกบิลจะล้มด้วย OUT_OF_STOCK ทั้งที่ของทั้งหมดอยู่บนโต๊ะไปแล้ว
      const ctx: CheckMoveContext = {
        tenantId: input.tenantId,
        locationId: input.locationId,
        deviceId: input.deviceId,
        shiftId: input.shiftId,
        actorUserId: input.actorUserId,
      };
      await repriceCheckAfterItemMoveInTx(client, ctx, input.checkId);
      await repriceCheckAfterItemMoveInTx(client, ctx, targetId);
      await client.query(
        `INSERT INTO bms_audit_log (tenant_id, actor, action, target, meta)
         VALUES ($1,$2,'restaurant.check_split',$3,$4::jsonb)`,
        [input.tenantId, `user:${input.actorUserId}`, input.checkId,
          JSON.stringify({
            targetCheckId: targetId,
            splitGroupNo: Number(nextGroup.rows[0].next_group),
            itemCount: moved,
          })]
      );
      await client.query("COMMIT");
      return {
        status: "SPLIT" as const,
        source: await getRestaurantCheck(input.tenantId, input.checkId),
        target: await getRestaurantCheck(input.tenantId, targetId),
      };
    } catch (error: any) {
      try { await client.query("ROLLBACK"); } catch {}
      if (error?.code === "23505") throw new RestaurantCheckError("โต๊ะนี้เพิ่งมีบิลใหม่เกิดขึ้น กรุณาลองใหม่");
      throw error;
    } finally {
      client.release();
    }
  });
}

/**
 * รวมบิล — ยกทุกรายการของบิลต้นทางไปไว้ที่บิลปลายทาง แล้วปิดต้นทางเป็น `MERGED`
 *
 * **ไม่ใช่การยกเลิกบิล** จึงไม่ผ่าน `cancelRestaurantCheck()` และไม่ต้องมีผู้อนุมัติคนที่สอง:
 * ไม่มีอาหารถูกทิ้ง ไม่มีบรรทัดไหนหลุดออกจากยอด ทุกจานยังถูกเก็บเงินอยู่ที่ใบปลายทาง ·
 * ถ้าบังคับ PIN ผู้อนุมัติทุกครั้งที่ลูกค้าขอรวมบิล ร้านจะเลิกใช้แล้วกลับไปคิดเงินในหัว
 *
 * ปิดต้นทางด้วยสถานะของตัวเองแทน CANCELLED เพื่อไม่ให้ตัวเลข "บิลที่ถูกยกเลิก" พองขึ้น
 * ตามจำนวนครั้งที่ร้านรวมบิล (เหตุผลเต็มอยู่ในหัวไฟล์ migration `9.63`)
 */
export async function mergeRestaurantChecks(input: {
  tenantId: string;
  locationId: string;
  deviceId: string;
  shiftId: string;
  sourceCheckId: string;
  targetCheckId: string;
  actorUserId: string;
}) {
  if (input.sourceCheckId === input.targetCheckId) {
    throw new RestaurantCheckError("เลือกบิลปลายทางที่ไม่ใช่บิลเดียวกัน");
  }
  return withChecksLock(input.tenantId, [input.sourceCheckId, input.targetCheckId], async () => {
    const client = await getClient();
    try {
      await beginTenantTx(client, input.tenantId, { editorId: input.actorUserId });
      const shift = await client.query(
        `SELECT 1 FROM bms_pos_shifts
          WHERE tenant_id = $1 AND id = $2 AND device_id = $3 AND location_id = $4 AND status = 'OPEN'
          FOR KEY SHARE`,
        [input.tenantId, input.shiftId, input.deviceId, input.locationId]
      );
      if (!shift.rowCount) throw new RestaurantCheckError("ต้องเปิดกะของเครื่องนี้ก่อนรวมบิล");
      for (const checkId of [input.sourceCheckId, input.targetCheckId].sort()) {
        await lockCheckInTx(client, input.tenantId, checkId);
      }
      const both = await client.query<{ id: string; status: string; service_mode: string }>(
        `SELECT id, status, service_mode FROM bms_restaurant_checks
          WHERE tenant_id = $1 AND location_id = $2 AND id = ANY($3::uuid[])
          ORDER BY id
          FOR UPDATE`,
        [input.tenantId, input.locationId, [input.sourceCheckId, input.targetCheckId]]
      );
      if (both.rowCount !== 2 || both.rows.some((row) => row.status !== "OPEN" || row.service_mode !== "DINE_IN")) {
        throw new RestaurantCheckError("รวมบิลได้เฉพาะบิลที่เปิดอยู่ในสาขาเดียวกันและยังไม่ได้กดคิดเงิน");
      }
      const moved = await moveCheckItemsInTx(client, {
        tenantId: input.tenantId,
        fromCheckId: input.sourceCheckId,
        toCheckId: input.targetCheckId,
        itemIds: null,
      });
      const ctx: CheckMoveContext = {
        tenantId: input.tenantId,
        locationId: input.locationId,
        deviceId: input.deviceId,
        shiftId: input.shiftId,
        actorUserId: input.actorUserId,
      };
      // ต้นทางว่างแล้ว — คืนใบจองของมันก่อนให้ปลายทางจองรวม ไม่งั้นสองใบแย่งของก้อนเดียวกัน
      await repriceCheckAfterItemMoveInTx(client, ctx, input.sourceCheckId);
      await repriceCheckAfterItemMoveInTx(client, ctx, input.targetCheckId);
      const closed = await client.query(
        `UPDATE bms_restaurant_checks
            SET status = 'MERGED', merged_into_check_id = $3, closed_by = $4, closed_at = now(),
                settlement_attempt_id = NULL, settlement_started_at = NULL, updated_at = now()
          WHERE tenant_id = $1 AND id = $2 AND status = 'OPEN'`,
        [input.tenantId, input.sourceCheckId, input.targetCheckId, input.actorUserId]
      );
      if (!closed.rowCount) throw new RestaurantCheckError("บิลต้นทางเปลี่ยนสถานะระหว่างรวมบิล กรุณาลองใหม่");
      await client.query(
        `INSERT INTO bms_audit_log (tenant_id, actor, action, target, meta)
         VALUES ($1,$2,'restaurant.check_merge',$3,$4::jsonb)`,
        [input.tenantId, `user:${input.actorUserId}`, input.targetCheckId,
          JSON.stringify({ sourceCheckId: input.sourceCheckId, itemCount: moved })]
      );
      await client.query("COMMIT");
      return {
        status: "MERGED" as const,
        movedItems: moved,
        check: await getRestaurantCheck(input.tenantId, input.targetCheckId),
      };
    } catch (error) {
      try { await client.query("ROLLBACK"); } catch {}
      throw error;
    } finally {
      client.release();
    }
  });
}

export async function cancelRestaurantCheck(input: {
  tenantId: string;
  locationId: string;
  checkId: string;
  actorUserId: string;
  reason: string;
  approvedByUserId?: string | null;
}) {
  // Route บังคับช่องนี้อยู่แล้ว แต่ service เป็น boundary ของ business rule และอาจมี caller ใหม่
  // ในอนาคต จึงต้อง fail closed ที่นี่ด้วย ไม่ให้บิล CANCELLED โดยไม่มีคำอธิบายใน note/audit
  const cancellationNote = String(input.reason ?? "").trim().slice(0, 300);
  if (!cancellationNote) throw new RestaurantCheckError("ต้องระบุ Note ว่ายกเลิกบิลเพราะอะไร");
  return withCheckLock(input.tenantId, input.checkId, async () => {
    const client = await getClient();
    let releasedOrderId: string | null = null;
    try {
      await beginTenantTx(client, input.tenantId, { editorId: input.actorUserId });
      await lockCheckInTx(client, input.tenantId, input.checkId);
      // order, reservation, kitchen tickets, check และ audit ต้องยกเลิกพร้อมกัน
      // ไม่เช่นนั้น transaction หลังล้มจะเหลือโต๊ะ OPEN ที่ไม่มี stock reservation รองรับ
      const current = await client.query<{
        current_order_id: string | null;
        requires_void_approval: boolean;
      }>(
        `SELECT c.current_order_id,
                (c.current_order_id IS NOT NULL OR EXISTS (
                  SELECT 1 FROM bms_restaurant_check_items i
                   WHERE i.tenant_id = c.tenant_id AND i.check_id = c.id
                     AND i.status = 'SENT'
                )) AS requires_void_approval
           FROM bms_restaurant_checks c
          WHERE c.tenant_id = $1 AND c.id = $2 AND c.location_id = $3
            AND c.status IN ('OPEN','CLOSING')
            AND (
              c.status = 'OPEN'
              OR COALESCE(c.settlement_started_at, '-infinity'::timestamptz)
                   < now() - ($4::int * interval '1 minute')
            )
            AND NOT EXISTS (
              SELECT 1 FROM bms_orders o
               WHERE o.tenant_id = c.tenant_id AND o.restaurant_check_id = c.id
                 AND o.status NOT IN ('PENDING','CANCELLED')
            )
          FOR UPDATE`,
        [input.tenantId, input.checkId, input.locationId, SETTLEMENT_LEASE_MINUTES]
      );
      if (!current.rowCount) {
        const state = await client.query<{ status: string }>(
          `SELECT status FROM bms_restaurant_checks
            WHERE tenant_id = $1 AND id = $2 AND location_id = $3`,
          [input.tenantId, input.checkId, input.locationId]
        );
        if (state.rows[0]?.status === "CLOSING") {
          throw new RestaurantCheckError("บิลนี้กำลังรับชำระเงิน กรุณารอให้รายการเดิมเสร็จหรือลองใหม่ภายหลัง");
        }
        throw new RestaurantCheckError("บิลนี้ยกเลิกไม่ได้ (ปิดไปแล้วหรือเก็บเงินแล้ว)");
      }
      if (current.rows[0].requires_void_approval && (
        !input.approvedByUserId || input.approvedByUserId === input.actorUserId
      )) {
        throw new RestaurantCheckError("บิลที่ส่งครัวหรือจองสต็อกแล้วต้องให้ผู้มีสิทธิ์ pos.void คนที่สองอนุมัติ");
      }
      const reservationId = current.rows[0].current_order_id;
      if (reservationId) {
        await lockKitchenStockInTx(client, input.tenantId, input.locationId);
        const released = await releaseCheckReservationInTx(client, input.tenantId, reservationId);
        // ใบจองที่หายไปแล้วต้องไม่ทำให้ "ปิดโต๊ะ" เป็นไปไม่ได้ — โต๊ะที่ยกเลิกไม่ได้จะค้าง
        // อยู่บนผังตลอดไปและเปิดบิลใหม่ทับไม่ได้ (unique index กันโต๊ะละหนึ่งบิลที่เปิดอยู่)
        if (released === "BLOCKED") throw new RestaurantCheckError("บิลจองเดิมไม่อยู่ในสถานะที่ยกเลิกได้");
        // งานหลัง commit (แจ้งลูกค้าว่ายกเลิก) ทำเฉพาะใบที่ **เราเป็นคนยกเลิกรอบนี้**
        if (released === "RELEASED") {
          releasedOrderId = reservationId;
          await enqueueOrderStatusEmailInTx(client, input.tenantId, reservationId, "cancelled");
        }
      }
      await client.query(
        `UPDATE bms_restaurant_kitchen_tickets
            SET status = 'CANCELLED', updated_at = now()
          WHERE tenant_id = $1 AND check_id = $2 AND status IN ('NEW','PREPARING','READY')`,
        [input.tenantId, input.checkId]
      );
      await client.query(
        `UPDATE bms_restaurant_checks
            SET status = 'CANCELLED', closed_by = $3, closed_at = now(),
                settlement_attempt_id = NULL, settlement_started_at = NULL,
                note = concat_ws(E'\n', note, $4::text), updated_at = now()
          WHERE tenant_id = $1 AND id = $2 AND status IN ('OPEN','CLOSING')`,
        [input.tenantId, input.checkId, input.actorUserId, `ยกเลิก: ${cancellationNote}`]
      );
      await client.query(
        `INSERT INTO bms_audit_log (tenant_id, actor, action, target, meta)
         VALUES ($1,$2,'restaurant.check_cancel',$3,$4::jsonb)`,
        [input.tenantId, `user:${input.actorUserId}`, input.checkId,
          JSON.stringify({
            reason: cancellationNote,
            approvedByUserId: input.approvedByUserId ?? null,
          })]
      );
      await client.query("COMMIT");
    } catch (error) {
      try { await client.query("ROLLBACK"); } catch {}
      throw error;
    } finally {
      client.release();
    }
    if (releasedOrderId) {
      await afterOrderCancellationCommitted(input.tenantId, releasedOrderId).catch((error) => {
        // transaction ยกเลิกเสร็จแล้ว งานแจ้งเตือนหลัง commit ล้มต้องไม่หลอก POS ว่าบิลยังอยู่
        console.error("[restaurant] งานหลังยกเลิก order ไม่สำเร็จ", {
          checkId: input.checkId,
          orderId: releasedOrderId,
          error: error instanceof Error ? error.message : String(error),
        });
      });
    }
    return { status: "CANCELLED" as const };
  });
}

/** คืนบิลที่ค้างระหว่างเก็บเงินให้กลับมาแก้ไข/ยกเลิกได้ (CLOSING เป็นสถานะชั่วคราวเท่านั้น) */
async function reopenClosingCheck(
  tenantId: string,
  checkId: string,
  actorUserId: string,
  settlementAttemptId: string
) {
  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId, { editorId: actorUserId });
    await lockCheckInTx(client, tenantId, checkId);
    await client.query(
      `UPDATE bms_restaurant_checks c
          SET status = 'OPEN', settlement_attempt_id = NULL,
              settlement_started_at = NULL, updated_at = now()
        WHERE c.tenant_id = $1 AND c.id = $2 AND c.status = 'CLOSING'
          AND c.settlement_attempt_id = $3
          AND EXISTS (
            SELECT 1 FROM bms_orders o
             WHERE o.tenant_id = c.tenant_id AND o.id = c.current_order_id
               AND o.status = 'PENDING'
          )`,
      [tenantId, checkId, settlementAttemptId]
    );
    await client.query("COMMIT");
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch {}
    throw error;
  } finally {
    client.release();
  }
}

export async function settleRestaurantCheck(input: {
  tenantId: string;
  locationId: string;
  deviceId: string;
  shiftId: string;
  checkId: string;
  actorUserId: string;
  customerId?: string | null;
  couponCode?: string | null;
  pointsToRedeem?: number | null;
  manualDiscount?: number | null;
  discountApprovedBy?: string | null;
  discountReason?: string | null;
  payments: PosPaymentInput[];
}): Promise<PosSaleResult> {
  const customerId = String(input.customerId ?? "").trim() || null;
  if (customerId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(customerId)) {
    throw new RestaurantCheckError("สมาชิกที่เลือกไม่ถูกต้อง กรุณาค้นหาและเลือกใหม่");
  }
  return withCheckLock(input.tenantId, input.checkId, async () => {
    // Prepare settlement in one locked tenant transaction. The process mutex above only protects
    // this instance; without the xact advisory lock two registers on different instances could
    // overwrite cashier/shift on the same PENDING order immediately before finalizePosSale locks it.
    const settlementAttemptId = randomUUID();
    let key = "";
    let items: { rows: CheckItemRow[] } = { rows: [] };
    let wasSettlementReplay = false;
    let kitchenTicketCount = 0;
    const prepare = await getClient();
    try {
      await beginTenantTx(prepare, input.tenantId, { editorId: input.actorUserId });
      const shift = await prepare.query(
        `SELECT 1 FROM bms_pos_shifts
          WHERE tenant_id = $1 AND id = $2 AND device_id = $3 AND location_id = $4
            AND status = 'OPEN'
          FOR KEY SHARE`,
        [input.tenantId, input.shiftId, input.deviceId, input.locationId]
      );
      if (!shift.rowCount) throw new RestaurantCheckError("กะของเครื่องนี้ไม่ได้เปิดอยู่");
      await lockCheckInTx(prepare, input.tenantId, input.checkId);
      const checkResult = await prepare.query<any>(
        `SELECT c.*, o.status AS order_status, o.idempotency_key AS order_key,
                o.pos_device_id AS order_device_id, o.pos_shift_id AS order_shift_id,
                o.cashier_user_id AS order_cashier_user_id,
                o.customer_id AS order_customer_id
           FROM bms_restaurant_checks c
           JOIN bms_orders o
             ON o.tenant_id = c.tenant_id AND o.id = c.current_order_id
          WHERE c.tenant_id = $1 AND c.id = $2 AND c.location_id = $3
            AND c.status IN ('OPEN','CLOSING','PAID')
          FOR UPDATE OF c, o`,
        [input.tenantId, input.checkId, input.locationId]
      );
      if (!checkResult.rowCount) throw new RestaurantCheckError("บิลนี้ไม่ได้เปิดอยู่ในสาขาของเครื่องนี้");
      const check = checkResult.rows[0];
      wasSettlementReplay = check.status !== "OPEN";
      if (customerId) {
        const customer = await prepare.query(
          `SELECT 1 FROM bms_customers
            WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL AND member_no IS NOT NULL`,
          [input.tenantId, customerId]
        );
        if (!customer.rowCount) throw new RestaurantCheckError("ไม่พบสมาชิกนี้ในร้าน");
      }
      if (check.status === "PAID" && (check.order_customer_id ?? null) !== customerId) {
        throw new RestaurantCheckError("ข้อมูลสมาชิกไม่ตรงกับบิลที่ปิดไปแล้ว กรุณาเปิดใบเสร็จเดิมจากแท็บบิล");
      }
      if (!check.current_order_id || Number(check.reserved_version) !== Number(check.version)) {
        throw new RestaurantCheckError("มีรายการที่ยังไม่ส่งครัว กรุณาส่งครัวก่อนคิดเงิน");
      }
      key = String(check.order_key ?? "").trim();
      if (!key) throw new RestaurantCheckError("บิลจองนี้ไม่มี idempotency key จึงไม่สามารถเก็บเงินอย่างปลอดภัยได้");

      if ((check.status === "CLOSING" || check.status === "PAID") && (
        check.order_device_id !== input.deviceId
        || check.order_shift_id !== input.shiftId
        || check.order_cashier_user_id !== input.actorUserId
      )) {
        throw new RestaurantCheckError("บิลนี้ถูกคิดเงินที่เครื่องอื่นแล้ว กรุณาเปิดใบเสร็จจากเครื่องเดิม");
      }

      if (
        check.status === "CLOSING"
        && check.settlement_started_at
        && new Date(check.settlement_started_at).getTime()
          >= Date.now() - SETTLEMENT_LEASE_MINUTES * 60_000
      ) {
        throw new RestaurantCheckError("บิลนี้กำลังรับชำระเงิน กรุณารอผลรายการเดิมก่อนลองใหม่");
      }

      if (check.order_status === "PENDING") {
        // CLOSING may be an idempotent retry after a lost response. Only the same register request
        // may continue it; another cashier/device must wait instead of stealing the order identity.
        const restamped = await prepare.query(
          `UPDATE bms_orders
              SET pos_device_id = $3, pos_shift_id = $4, cashier_user_id = $5,
                  idempotency_key = COALESCE(idempotency_key, $7), updated_at = now()
            WHERE tenant_id = $1 AND id = $2 AND status = 'PENDING'
              AND restaurant_check_id = $6`,
          [input.tenantId, check.current_order_id, input.deviceId, input.shiftId,
            input.actorUserId, input.checkId, key]
        );
        if (!restamped.rowCount) throw new RestaurantCheckError("บิลจองเปลี่ยนสถานะระหว่างเริ่มคิดเงิน");
        await applyRestaurantPosPricingInTx(prepare, {
          tenantId: input.tenantId,
          locationId: input.locationId,
          checkId: input.checkId,
          orderId: check.current_order_id,
          actorUserId: input.actorUserId,
          customerId,
          couponCode: input.couponCode ?? null,
          pointsToRedeem: input.pointsToRedeem ?? null,
          manualDiscount: input.manualDiscount ?? null,
          discountApprovedBy: input.discountApprovedBy ?? null,
          discountReason: input.discountReason ?? null,
        });
      } else if (!(
        (check.status === "CLOSING" || check.status === "PAID")
        && check.order_status === "COMPLETED"
      )) {
        // ใบจองถูกยกเลิกไปแล้ว = ของที่กันไว้ถูกปล่อยคืนหมด · ไม่ใช่ทางตัน: ส่งครัวอีกครั้ง
        // จะจองทั้งบิลใหม่แล้วคิดเงินได้ตามปกติ ข้อความจึงต้องพาไปทำสิ่งนั้น ไม่ใช่บอกว่า
        // "คิดเงินซ้ำไม่ได้" ซึ่งอ่านแล้วเหมือนบิลนี้จบไปแล้ว
        if (check.order_status === "CANCELLED") {
          throw new RestaurantCheckError(
            "ใบจองสต็อกของโต๊ะนี้ถูกยกเลิกไปแล้ว — กดส่งครัวอีกครั้งเพื่อจองใหม่ทั้งบิล แล้วค่อยคิดเงิน",
            RESERVATION_LOST
          );
        }
        throw new RestaurantCheckError(`บิลจองของโต๊ะนี้อยู่สถานะ ${check.order_status ?? "ไม่พบ"} คิดเงินซ้ำไม่ได้`);
      }

      items = await prepare.query<CheckItemRow>(
        `SELECT * FROM bms_restaurant_check_items
          WHERE tenant_id = $1 AND check_id = $2 AND status = 'SENT'
          ORDER BY created_at, id`,
        [input.tenantId, input.checkId]
      );
      if (!items.rows.length) throw new RestaurantCheckError("บิลนี้ไม่มีรายการที่ส่งครัวแล้ว");
      // จำนวนตั๋วครัวของบิลนี้ต้องนับจากตั๋วจริง ไม่ใช่จากจำนวนบรรทัดที่ส่งครัว —
      // `sendRestaurantKitchenRound` ออกตั๋วเฉพาะร้านที่เปิดความสามารถ KITCHEN_WORKFLOW
      // ร้านที่ไม่ได้ใช้จอครัวจึงไม่มีตั๋วสักใบ แล้วการรายงานจำนวนบรรทัดแทนคือการบอก
      // แคชเชียร์ว่างานถูกส่งเข้าคิวที่ไม่มีอยู่จริง (ตัวเลขบนใบเสร็จต้องตรวจสอบได้)
      const kitchenTickets = await prepare.query<{ n: string }>(
        `SELECT COUNT(*)::text AS n
           FROM bms_restaurant_kitchen_tickets t
           JOIN bms_restaurant_check_items i
             ON i.tenant_id = t.tenant_id AND i.id = t.check_item_id
          WHERE t.tenant_id = $1 AND t.check_id = $2 AND i.status = 'SENT'`,
        [input.tenantId, input.checkId]
      );
      kitchenTicketCount = Number(kitchenTickets.rows[0]?.n ?? 0);
      if (check.status !== "PAID") {
        const claimed = await prepare.query(
          `UPDATE bms_restaurant_checks
              SET status = 'CLOSING', settlement_idempotency_key = $3,
                  pos_device_id = $4, pos_shift_id = $5,
                  settlement_attempt_id = $7, settlement_started_at = now(), updated_at = now()
            WHERE tenant_id = $1 AND id = $2
              AND (
                status = 'OPEN'
                OR (
                  status = 'CLOSING'
                  AND COALESCE(settlement_started_at, '-infinity'::timestamptz)
                    < now() - ($6::int * interval '1 minute')
                )
              )`,
          [input.tenantId, input.checkId, key, input.deviceId, input.shiftId,
            SETTLEMENT_LEASE_MINUTES, settlementAttemptId]
        );
        if (!claimed.rowCount) throw new RestaurantCheckError("บิลนี้มีรายการรับชำระเงินอื่นกำลังทำงานอยู่");
      }
      await prepare.query("COMMIT");
    } catch (error) {
      try { await prepare.query("ROLLBACK"); } catch {}
      throw error;
    } finally {
      prepare.release();
    }

    // บิลค้างที่ CLOSING แก้รายการไม่ได้และยกเลิกไม่ได้ — ถ้าการเก็บเงิน throw (เน็ต/ฐานล้ม)
    // แล้วไม่คืนสถานะ โต๊ะนั้นจะค้างใช้งานไม่ได้ตลอดไป จึงคืนเป็น OPEN ทุกทางออกที่ไม่ใช่ SOLD
    const result = await recordPosSale({
      tenantId: input.tenantId,
      deviceId: input.deviceId,
      shiftId: input.shiftId,
      cashierUserId: input.actorUserId,
      idempotencyKey: key,
      restaurantCheckId: input.checkId,
      restaurantSettlementAttemptId: settlementAttemptId,
      lines: items.rows.map(toPosLine),
      payments: input.payments,
      customerId,
      couponCode: input.couponCode ?? null,
      pointsToRedeem: input.pointsToRedeem ?? null,
      manualDiscount: input.manualDiscount ?? null,
      discountApprovedBy: input.discountApprovedBy ?? null,
      discountReason: input.discountReason ?? null,
    }).catch(async (error) => {
      await reopenClosingCheck(
        input.tenantId,
        input.checkId,
        input.actorUserId,
        settlementAttemptId
      );
      throw error;
    });
    if (result.status !== "SOLD") {
      await reopenClosingCheck(
        input.tenantId,
        input.checkId,
        input.actorUserId,
        settlementAttemptId
      );
    }
    if (result.status === "SOLD") {
      // recordPosSale sees the kitchen reservation as an existing idempotent order, so its generic
      // result says replayed=true even on the restaurant's first real payment. Translate that flag
      // at this boundary, where the check's pre-claim state tells first settlement from a retry.
      // Kitchen tickets were emitted when the round was sent, not during recordPosSale, so report
      // the tickets this check actually holds instead of the generic settlement's zero.
      return {
        ...result,
        replayed: result.replayed && wasSettlementReplay,
        kitchenTickets: kitchenTicketCount,
      };
    }
    return result;
  });
}
