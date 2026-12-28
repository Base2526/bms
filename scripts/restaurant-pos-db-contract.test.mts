/**
 * Restaurant POS (`9.44`) against a real Postgres.
 *
 * The retail register and the dine-in surface share one settlement engine, and every bug this
 * suite pins down came from the seams between them — not from the happy path:
 *
 *  - a check is opened on a waiter's tablet and paid at the counter, by a different person, often
 *    after the shift changed. `finalizePosSale()` locks a bill by (order, shift, device, cashier),
 *    so without a re-stamp that is "บิลไม่ตรงกับเครื่อง กะ หรือพนักงานผู้ขาย" in front of a customer,
 *    with the food already eaten and the ingredients reserved forever.
 *  - the reservation order carries an idempotency key derived from the check version. An abandoned
 *    order that keeps its key makes the *next* send at that version collide, and a stale stored key
 *    at settlement makes `recordPosSale()` open a **second** order and reserve the food twice.
 *  - `CLOSING` blocks edits and cancellation, so a failed payment must always put the check back.
 *  - dine-in tickets exist before any sale, which is why the board's `orderId` is nullable and why
 *    settlement must not enqueue a second copy of them.
 *
 * ⚠️ เขียนจริงลงฐาน — สร้าง tenant ของตัวเองแล้วลบทิ้ง **ห้ามรันกับ production** · ต้องสร้าง tenant
 * เองเพราะชุดนี้ตั้ง `business_archetype = 'restaurant'` ซึ่งเปลี่ยนพฤติกรรมของทุกบิลในร้านนั้น
 * (โน้ตใน CLAUDE.local.md: การยืมร้านจริงมาสลับ archetype ทำร้านค้างเป็นร้านยาจนเทส POS แดง 10 ตัว)
 */
import assert from "node:assert/strict";
import test from "node:test";

import { query } from "../apps/web/lib/db.ts";
import { upsertProductRecipe } from "../apps/web/lib/bms/productRecipes.ts";
import {
  KITCHEN_BULK_LIMIT,
  listKitchenTickets,
  updateKitchenTicketStatus,
  updateKitchenTicketsStatus,
} from "../apps/web/lib/bms/kitchen.ts";
import {
  clearKitchenStationSla,
  getKitchenStationSlaMap,
  listKitchenStationSlas,
  upsertKitchenStationSla,
} from "../apps/web/lib/bms/kitchenSla.ts";
import { cancelOrder, cancelOrderInTx, createOrder, releaseExpiredOrders } from "../apps/web/lib/bms/orders.ts";
import { getClient } from "../apps/web/lib/db.ts";
import { beginTenantTx } from "../apps/web/lib/bms/tenant.ts";
import { RESERVATION_LOST } from "../apps/web/lib/bms/restaurantPosErrors.ts";
import { closePosShift, openPosShift, listRecentPosSales, resolvePosScan, previewRestaurantPosPricing, partiallyReturnPosSale, returnPosSale, voidPosSale } from "../apps/web/lib/bms/pos.ts";
import { customerOrderDetail } from "../apps/web/lib/bms/customers.ts";
import { setMenuTemporarilyUnavailable } from "../apps/web/lib/bms/menuAvailability.ts";
import { acceptRestaurantQrSubmission } from "../apps/web/lib/bms/restaurantPos.ts";
import { listRestaurantKioskTrace } from "../apps/web/lib/bms/restaurantKioskTrace.ts";
import { confirmRestaurantKioskPaymentTotal, restaurantKioskPrivateStatus } from "../apps/web/lib/bms/restaurantKioskPayment.ts";
import { getRestaurantKioskAttribution } from "../apps/web/lib/bms/restaurantKioskAttribution.ts";
import { issueRestaurantKiosk, restaurantKioskMenu, restaurantKioskReviewQuote,
  listRestaurantKioskSubmissions, previewRestaurantKioskSubmission,
  restaurantKioskSubmissionStatus, submitRestaurantKioskOrder } from "../apps/web/lib/bms/restaurantKiosk.ts";
import {
  addRestaurantWaitlistEntry,
  callRestaurantWaitlistEntry,
  closeRestaurantWaitlistEntry,
  getRestaurantWaitlistEntry,
  listRestaurantWaitlist,
  seatRestaurantWaitlistEntry,
} from "../apps/web/lib/bms/restaurantWaitlist.ts";
import {
  issueRestaurantTableQr, openRestaurantQrSession, submitRestaurantQrOrder,
} from "../apps/web/lib/bms/restaurantQrOrdering.ts";
import {
  addRestaurantCheckItem,
  acceptRestaurantKioskSubmission,
  cancelRestaurantCheck,
  createDefaultRestaurantFloor,
  getRestaurantCheck,
  listRestaurantFloor,
  listRestaurantMenu,
  moveRestaurantCheck,
  openRestaurantCheck,
  removeRestaurantCheckItem,
  sendRestaurantKitchenRound,
  settleRestaurantCheck,
  splitRestaurantCheck,
  mergeRestaurantChecks,
  dropKitchenCancelledLineInTx,
} from "../apps/web/lib/bms/restaurantPos.ts";

const TAG = "restaurant-test";
const SIZE = "BASE";
const FOOD = `FAKE-${TAG}-PADTHAI`;
const DRINK = `FAKE-${TAG}-WATER`;

let tenantId = "";
let locationId = "";
let otherLocationId = "";
let deviceId = "";
let shiftA = "";
let shiftB = "";
let waiterId = "";
let cashierId = "";
let tables: Array<{ id: string; code: string }> = [];
let paidCheckId = "";
let memberId = "";
let foreignTenantId = "";
let foreignCustomerId = "";

const stock = async (sku: string, location = locationId) =>
  (await query<{ current_stock: string; reserved_stock: string }>(
    `SELECT current_stock::text, reserved_stock::text FROM bms_inventory
      WHERE tenant_id = $1 AND location_id = $2 AND product_sku = $3 AND size = $4`,
    [tenantId, location, sku, SIZE]
  )).rows[0];

// 9.51 made a declared sales surface a precondition for selling. These fixtures write
// bms_products directly, so nothing else declares one and every sale returns NOT_FOUND.
// The rows cascade away with the product on teardown.
const declareSalesSurfaces = async (sku: string, surfaces: string[]) => {
  const present = (await query<{ reg: string | null }>(
    `SELECT to_regclass('bms_product_sales_surfaces')::text AS reg`
  )).rows[0]?.reg;
  if (!present) return; // database predates 9.51
  for (const surface of surfaces) {
    await query(
      `INSERT INTO bms_product_sales_surfaces (tenant_id, product_sku, surface)
       VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`,
      [tenantId, sku, surface]
    );
  }
};
const ALL_SURFACES = ["RETAIL_POS", "RESTAURANT_POS", "ONLINE_ORDER", "PUBLIC_STOREFRONT", "CUSTOMER_AI"];

async function makeUser(name: string) {
  return (await query<{ id: string }>(
    `INSERT INTO users (name, username, email, role, role_id, tenant_id, password_hash, fake_test)
     SELECT $2, $3, $3, 'Administrator', r.id, $1, 'x', TRUE
       FROM roles r WHERE r.name = 'Administrator' LIMIT 1
     RETURNING id`,
    [tenantId, `FAKE ${TAG} ${name}`, `fake-${TAG}-${name}-${Date.now()}@example.invalid`]
  )).rows[0].id;
}

/**
 * จำลอง "ใบจองหายไปจากทางอื่น" — เดิมเทสเรียก cancelOrder() ตรง ๆ ซึ่งตอนนี้ถูกปิดสำหรับ
 * ใบจองของโต๊ะที่ยังเปิดอยู่ (ดูเทสด้านล่าง) · ทางที่ยังเกิดได้จริงคือระบบอื่นที่ทำใน
 * ทรานแซกชันของตัวเอง เช่น cron ปล่อยบิลหมดอายุก่อนถูกแก้
 */
const cancelReservationOutside = async (orderId: string) => {
  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId);
    const ok = await cancelOrderInTx(client, tenantId, orderId);
    await client.query(ok ? "COMMIT" : "ROLLBACK");
    return ok;
  } finally {
    client.release();
  }
};

/**
 * สร้าง QR โต๊ะ + session + คำขอที่ยังไม่ได้ตรวจ ด้วย SQL ตรง ๆ
 *
 * เส้นทางสาธารณะ (`openRestaurantQrSession` / `submitRestaurantQrOrder`) ต้องมี HTTP + cookie
 * ซึ่งชุดนี้ไม่มี · สิ่งที่เทสพวกนี้ตรึงคือ **สิ่งที่เกิดกับคำขอที่มีอยู่แล้ว** เมื่อบิลเดินไป
 * ตามสถานะต่าง ๆ จึงป้อนแถวให้ตรงรูปทรงที่ service เขียนก็พอ
 */
async function seedQrSubmission(tableId: string, checkId: string, sku: string) {
  const tokenId = (await query<{ id: string }>(
    `INSERT INTO bms_restaurant_table_qr_tokens
       (tenant_id, location_id, table_id, public_token, public_token_hash, created_by)
     VALUES ($1,$2,$3,$4, encode(digest($4,'sha256'),'hex'), $5)
     ON CONFLICT (tenant_id, table_id) WHERE active DO NOTHING
     RETURNING id`,
    [tenantId, locationId, tableId, `faketoken${tableId.replace(/-/g, "")}`, waiterId]
  )).rows[0]?.id ?? (await query<{ id: string }>(
    `SELECT id FROM bms_restaurant_table_qr_tokens
      WHERE tenant_id = $1 AND table_id = $2 AND active`, [tenantId, tableId]
  )).rows[0].id;
  const sessionId = (await query<{ id: string }>(
    `INSERT INTO bms_restaurant_qr_sessions
       (tenant_id, location_id, table_id, check_id, qr_token_id, session_token_hash, expires_at)
     VALUES ($1,$2,$3,$4,$5, encode(digest($6,'sha256'),'hex'), now() + interval '12 hours')
     RETURNING id`,
    [tenantId, locationId, tableId, checkId, tokenId, `fakesession${checkId}${Date.now()}`]
  )).rows[0].id;
  const submissionId = (await query<{ id: string }>(
    `INSERT INTO bms_restaurant_qr_submissions
       (tenant_id, location_id, table_id, check_id, session_id, idempotency_key)
     VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [tenantId, locationId, tableId, checkId, sessionId, `fake-idem-${Date.now()}-${Math.random()}`]
  )).rows[0].id;
  await query(
    `INSERT INTO bms_restaurant_qr_submission_items
       (tenant_id, submission_id, product_sku, size, pack_qty, modifier_codes, sort_order)
     VALUES ($1,$2,$3,$4,1,'{}',0)`,
    [tenantId, submissionId, sku, SIZE]
  );
  return { tokenId, sessionId, submissionId };
}

test("setup: a throwaway restaurant with a register, an open shift and two plain menu items", async () => {
  tenantId = (await query<{ id: string }>(
    `INSERT INTO bms_tenants (name, slug) VALUES ($1,$2) RETURNING id`,
    [`FAKE ${TAG}`, `fake-${TAG}-${Date.now()}`]
  )).rows[0].id;
  locationId = (await query<{ id: string }>(
    `INSERT INTO bms_locations (tenant_id, code, name, branch_code)
     VALUES ($1,'MAIN',$2,'00000') RETURNING id`, [tenantId, `FAKE ${TAG} branch`]
  )).rows[0].id;
  otherLocationId = (await query<{ id: string }>(
    `INSERT INTO bms_locations (tenant_id, code, name, branch_code, is_head_office)
     VALUES ($1,'B2',$2,'00002',FALSE) RETURNING id`, [tenantId, `FAKE ${TAG} branch 2`]
  )).rows[0].id;
  await query(
    `INSERT INTO bms_store_profile (tenant_id, business_archetype) VALUES ($1,'restaurant')`,
    [tenantId]
  );
  await query(
    `INSERT INTO bms_loyalty_settings (tenant_id, enabled, earn_mode, earn_points_per_baht, earn_min_spend)
     VALUES ($1,TRUE,'SPEND',1,0)`,
    [tenantId]
  );
  memberId = (await query<{ id: string }>(
    `INSERT INTO bms_customers (tenant_id, name, phone, member_no, member_since)
     VALUES ($1,$2,$3,$4,now()) RETURNING id`,
    [tenantId, `FAKE ${TAG} member`, "0800000001", `FAKE-${TAG}-MEMBER`]
  )).rows[0].id;
  foreignTenantId = (await query<{ id: string }>(
    `INSERT INTO bms_tenants (name, slug) VALUES ($1,$2) RETURNING id`,
    [`FAKE ${TAG} foreign`, `fake-${TAG}-foreign-${Date.now()}`]
  )).rows[0].id;
  foreignCustomerId = (await query<{ id: string }>(
    `INSERT INTO bms_customers (tenant_id, name, phone, member_no, member_since)
     VALUES ($1,$2,$3,$4,now()) RETURNING id`,
    [foreignTenantId, `FAKE ${TAG} foreign member`, "0800000002", `FAKE-${TAG}-FOREIGN`]
  )).rows[0].id;
  // เมนูทั้งสองตัวเป็น DIRECT (ไม่มีสูตร) โดยตั้งใจ — นี่คือร้านที่ยังไม่ได้ผูกสูตรให้เมนูไหนเลย
  // ซึ่งเป็นสภาพจริงของร้านที่เพิ่งเปิดใช้ระบบ · ตั๋วครัวต้องเกิดอยู่ดี
  for (const [sku, price] of [[FOOD, 60], [DRINK, 15]] as const) {
    await query(
      `INSERT INTO bms_products (tenant_id, sku, name, price, active, vat_category)
       VALUES ($1,$2,$2,$3,TRUE,'V')`, [tenantId, sku, price]
    );
    await query(
      `INSERT INTO bms_inventory (tenant_id, location_id, product_sku, size, current_stock, reserved_stock)
       VALUES ($1,$2,$3,$4,100,0)`, [tenantId, locationId, sku, SIZE]
    );
    await declareSalesSurfaces(sku, ALL_SURFACES);
  }
  const modifierGroupId = (await query<{ id: string }>(
    `INSERT INTO bms_product_modifier_groups
       (tenant_id, product_sku, size, code, name, selection_type, min_select, max_select)
     VALUES ($1,$2,$3,'ICE','ระดับน้ำแข็ง','MULTIPLE',0,NULL) RETURNING id`,
    [tenantId, DRINK, SIZE]
  )).rows[0].id;
  await query(
    `INSERT INTO bms_product_modifiers
       (tenant_id, product_sku, size, group_id, code, name, price_delta, active)
     VALUES ($1,$2,$3,$4,'EXTRA_ICE','เพิ่มน้ำแข็ง',5,TRUE)`,
    [tenantId, DRINK, SIZE, modifierGroupId]
  );
  waiterId = await makeUser("waiter");
  cashierId = await makeUser("cashier");
  deviceId = (await query<{ id: string }>(
    `INSERT INTO bms_pos_devices (tenant_id, location_id, code, name)
     VALUES ($1,$2,'POS-1',$3) RETURNING id`, [tenantId, locationId, `FAKE ${TAG} device`]
  )).rows[0].id;
  shiftA = (await query<{ id: string }>(
    `INSERT INTO bms_pos_shifts (tenant_id, location_id, device_id, opened_by, opening_float)
     VALUES ($1,$2,$3,$4,0) RETURNING id`, [tenantId, locationId, deviceId, waiterId]
  )).rows[0].id;
});

test("a default floor is idempotent and every table starts free", async () => {
  const floor = await createDefaultRestaurantFloor({
    tenantId, locationId, actorUserId: waiterId, tableCount: 4,
  });
  assert.equal(floor.areas.length, 1);
  assert.equal(floor.tables.length, 4);
  assert.ok(floor.tables.every((t) => t.status === "AVAILABLE" && t.check === null));
  // กดปุ่มสองครั้งต้องไม่ได้ผังซ้อน
  const again = await createDefaultRestaurantFloor({
    tenantId, locationId, actorUserId: waiterId, tableCount: 4,
  });
  assert.equal(again.areas.length, 1);
  assert.equal(again.tables.length, 4);
  tables = again.tables.map((t) => ({ id: t.id, code: t.code }));
});

test("the database rejects a table whose area belongs to another branch", async () => {
  const area = (await query<{ id: string }>(
    `SELECT id FROM bms_restaurant_areas WHERE tenant_id = $1 AND location_id = $2 LIMIT 1`,
    [tenantId, locationId]
  )).rows[0];
  await assert.rejects(
    () => query(
      `INSERT INTO bms_restaurant_tables
         (tenant_id, location_id, area_id, code, name, seats)
       VALUES ($1,$2,$3,'CROSS-BRANCH','must fail',2)`,
      [tenantId, otherLocationId, area.id]
    ),
    (error: any) => error?.code === "23503"
  );
});

test("the database rejects a restaurant check using another branch's device and shift", async () => {
  const otherDevice = (await query<{ id: string }>(
    `INSERT INTO bms_pos_devices (tenant_id, location_id, code, name)
     VALUES ($1,$2,'POS-B2',$3) RETURNING id`,
    [tenantId, otherLocationId, `FAKE ${TAG} branch 2 device`]
  )).rows[0].id;
  const otherShift = (await query<{ id: string }>(
    `INSERT INTO bms_pos_shifts (tenant_id, location_id, device_id, opened_by, opening_float)
     VALUES ($1,$2,$3,$4,0) RETURNING id`,
    [tenantId, otherLocationId, otherDevice, waiterId]
  )).rows[0].id;
  await assert.rejects(
    () => query(
      `INSERT INTO bms_restaurant_checks
         (tenant_id, location_id, table_id, pos_device_id, pos_shift_id, guest_count, opened_by)
       VALUES ($1,$2,$3,$4,$5,1,$6)`,
      [tenantId, locationId, tables[0].id, otherDevice, otherShift, waiterId]
    ),
    (error: any) => error?.code === "23503"
  );
});

test("takeaway is a tableless restaurant check in the branch queue", async () => {
  const before = await listRestaurantFloor(tenantId, locationId);
  const availableTables = before.tables.filter((table) => table.status === "AVAILABLE").length;
  const check = await openRestaurantCheck({
    tenantId,
    locationId,
    deviceId,
    shiftId: shiftA,
    tableId: null,
    serviceMode: "TAKEAWAY",
    guestCount: 1,
    note: "รับกลับบ้าน",
    actorUserId: waiterId,
  });

  assert.equal(check?.serviceMode, "TAKEAWAY");
  assert.equal(check?.tableId, null);
  assert.equal(check?.tableCode, "TAKEAWAY");

  const opened = await listRestaurantFloor(tenantId, locationId);
  assert.equal(opened.tables.filter((table) => table.status === "AVAILABLE").length, availableTables);
  assert.equal(opened.takeawayChecks.some((entry) => entry.id === check?.id), true);

  await cancelRestaurantCheck({
    tenantId,
    locationId,
    checkId: check!.id,
    actorUserId: waiterId,
    reason: "ปิดหลังทดสอบ Takeaway",
  });
  assert.equal(
    (await listRestaurantFloor(tenantId, locationId)).takeawayChecks.some((entry) => entry.id === check?.id),
    false
  );
});

test("one table holds at most one open check", async () => {
  const first = await openRestaurantCheck({
    tenantId, locationId, deviceId, shiftId: shiftA,
    tableId: tables[0].id, guestCount: 2, actorUserId: waiterId,
  });
  assert.equal(first?.status, "OPEN");
  await assert.rejects(
    () => openRestaurantCheck({
      tenantId, locationId, deviceId, shiftId: shiftA,
      tableId: tables[0].id, guestCount: 2, actorUserId: waiterId,
    }),
    /มีบิลเปิดอยู่แล้ว/
  );
  paidCheckId = first!.id;
});

test("sending a round reserves the ingredients and tickets every line, recipe or not", async () => {
  await addRestaurantCheckItem({
    tenantId, locationId, checkId: paidCheckId, actorUserId: waiterId,
    sku: FOOD, size: SIZE, packQty: 2, kitchenNote: "ไม่เผ็ด",
  });
  await addRestaurantCheckItem({
    tenantId, locationId, checkId: paidCheckId, actorUserId: waiterId,
    sku: DRINK, size: SIZE, packQty: 1,
  });
  const before = await getRestaurantCheck(tenantId, paidCheckId);
  assert.equal(before?.items.length, 2);
  assert.ok(before!.version > 0 && before!.reservedVersion === null, "ยังไม่ส่งครัว = ยังไม่จอง");

  const sent = await sendRestaurantKitchenRound({
    tenantId, locationId, deviceId, shiftId: shiftA, checkId: paidCheckId, actorUserId: waiterId,
  });
  assert.equal(sent.status, "SENT");
  assert.equal((sent as any).kitchenTickets, 2, "ทั้งอาหารและน้ำต้องขึ้นจอครัว");
  const check = (sent as any).check;
  assert.equal(check.version, check.reservedVersion);
  assert.equal(check.amountDue, 2 * 60 + 15);
  assert.ok(check.items.every((i: any) => i.status === "SENT" && i.roundNo === 1));
  assert.equal(Number((await stock(FOOD)).reserved_stock), 2);
  assert.equal(Number((await stock(DRINK)).reserved_stock), 1);
  assert.equal(Number((await stock(FOOD)).current_stock), 100, "จองไม่ใช่ตัดสต็อก");
});

test("a failed later round keeps the reservation for food already sent to the kitchen", async () => {
  const before = await getRestaurantCheck(tenantId, paidCheckId);
  const previousReservedVersion = before!.reservedVersion!;
  await addRestaurantCheckItem({
    tenantId, locationId, checkId: paidCheckId, actorUserId: waiterId,
    sku: DRINK, size: SIZE, packQty: 999,
  });

  const failed = await sendRestaurantKitchenRound({
    tenantId, locationId, deviceId, shiftId: shiftA, checkId: paidCheckId, actorUserId: waiterId,
  });
  assert.equal(failed.status, "INSUFFICIENT");
  const snapshotState = await query<{ status: string; stock_snapshot: unknown }>(
    `SELECT status, stock_snapshot FROM bms_restaurant_check_items WHERE tenant_id=$1 AND check_id=$2`,
    [tenantId, paidCheckId]);
  assert.ok(snapshotState.rows.filter(r => r.status === "SENT").every(r => r.stock_snapshot != null));
  assert.ok(snapshotState.rows.filter(r => r.status === "NEW").every(r => r.stock_snapshot == null),
    "failed send must not freeze unsent lines");
  assert.equal(Number((await stock(FOOD)).reserved_stock), 2,
    "อาหารรอบเดิมอยู่ในครัวแล้วจึงต้องยังถูกจอง");
  assert.equal(Number((await stock(DRINK)).reserved_stock), 1,
    "ของรอบเดิมต้องไม่ถูกปล่อยเพราะรอบสั่งเพิ่มล้ม");

  const restored = await getRestaurantCheck(tenantId, paidCheckId);
  assert.equal(restored!.reservedVersion, previousReservedVersion);
  assert.notEqual(restored!.version, restored!.reservedVersion,
    "รายการใหม่ยังไม่ส่งครัว จึงยังห้ามคิดเงิน");
  assert.equal(restored!.hasCurrentOrder, true, "ต้องผูก reservation ของรายการ SENT กลับเข้าบิล");

  const unsent = restored!.items.find((item) => item.status === "NEW");
  assert.ok(unsent);
  await removeRestaurantCheckItem({
    tenantId, locationId, checkId: paidCheckId, itemId: unsent.id, actorUserId: waiterId,
  });
  const resynced = await sendRestaurantKitchenRound({
    tenantId, locationId, deviceId, shiftId: shiftA, checkId: paidCheckId, actorUserId: waiterId,
  });
  assert.equal(resynced.status, "SENT");
  assert.equal((resynced as any).kitchenTickets, 0, "การ sync reservation ไม่สร้างตั๋วครัวซ้ำ");
});

test("a later round replaces the reservation, renumbers the round and frees the old key", async () => {
  const firstOrder = (await query<{ current_order_id: string }>(
    `SELECT current_order_id FROM bms_restaurant_checks WHERE tenant_id = $1 AND id = $2`,
    [tenantId, paidCheckId]
  )).rows[0].current_order_id;

  // ส่งซ้ำโดยไม่มีอะไรใหม่ = ไม่มีอะไรเกิด (กดปุ่มรัว ๆ)
  const noop = await sendRestaurantKitchenRound({
    tenantId, locationId, deviceId, shiftId: shiftA, checkId: paidCheckId, actorUserId: waiterId,
  });
  assert.equal(noop.status, "SENT");
  assert.equal((noop as any).kitchenTickets, 0);
  assert.equal(
    (await query<{ id: string }>(
      `SELECT current_order_id AS id FROM bms_restaurant_checks WHERE tenant_id = $1 AND id = $2`,
      [tenantId, paidCheckId])).rows[0].id,
    firstOrder,
    "ส่งซ้ำต้องไม่สร้างการจองใบใหม่"
  );

  await addRestaurantCheckItem({
    tenantId, locationId, checkId: paidCheckId, actorUserId: waiterId,
    sku: DRINK, size: SIZE, packQty: 3,
  });
  const pending = await getRestaurantCheck(tenantId, paidCheckId);
  assert.notEqual(pending!.version, pending!.reservedVersion);
  await assert.rejects(
    () => settleRestaurantCheck({
      tenantId, locationId, deviceId, shiftId: shiftA, checkId: paidCheckId,
      actorUserId: cashierId, payments: [{ method: "CASH", amount: 1 }],
    }),
    /ยังไม่ส่งครัว/,
    "ของที่ครัวยังไม่รับต้องไม่หลุดไปเป็นเงิน"
  );

  // ทำให้รอบใหม่จองทั้งบิลไม่พอ หลัง order เดิมถูกคืนชั่วคราวภายใน transaction
  // ผลล้มต้อง rollback กลับไปหา reservation เดิม ไม่ปล่อยให้อาหารรอบแรกทำต่อแบบไม่มีของจอง
  await query(
    `UPDATE bms_inventory SET current_stock = reserved_stock
      WHERE tenant_id = $1 AND location_id = $2 AND product_sku = $3 AND size = $4`,
    [tenantId, locationId, DRINK, SIZE]
  );
  const refused = await sendRestaurantKitchenRound({
    tenantId, locationId, deviceId, shiftId: shiftA, checkId: paidCheckId, actorUserId: waiterId,
  });
  assert.equal(refused.status, "INSUFFICIENT");
  const preserved = await getRestaurantCheck(tenantId, paidCheckId);
  assert.equal(preserved!.hasCurrentOrder, true);
  assert.notEqual(preserved!.version, preserved!.reservedVersion,
    "รอบใหม่ยังไม่ถูกส่ง แต่ reservation รุ่นก่อนต้องยังผูกอยู่");
  assert.equal(
    (await query<{ id: string }>(
      `SELECT current_order_id AS id FROM bms_restaurant_checks WHERE tenant_id = $1 AND id = $2`,
      [tenantId, paidCheckId])).rows[0].id,
    firstOrder
  );
  assert.deepEqual(preserved!.items.map((item) => item.status), ["SENT", "SENT", "NEW"]);
  assert.equal(Number((await stock(DRINK)).reserved_stock), 1,
    "จองใหม่ไม่ผ่านต้องไม่คืน reservation ของรอบที่ครัวรับแล้ว");
  assert.equal(
    (await query<{ status: string }>(
      `SELECT status FROM bms_orders WHERE tenant_id = $1 AND id = $2`,
      [tenantId, firstOrder])).rows[0].status,
    "PENDING"
  );
  await query(
    `UPDATE bms_inventory SET current_stock = 100
      WHERE tenant_id = $1 AND location_id = $2 AND product_sku = $3 AND size = $4`,
    [tenantId, locationId, DRINK, SIZE]
  );

  const second = await sendRestaurantKitchenRound({
    tenantId, locationId, deviceId, shiftId: shiftA, checkId: paidCheckId, actorUserId: waiterId,
  });
  assert.equal(second.status, "SENT");
  assert.equal((second as any).kitchenTickets, 1, "ตั๋วเดิมต้องไม่ถูกสร้างซ้ำ");
  const check = (second as any).check;
  assert.equal(check.amountDue, 2 * 60 + 15 + 3 * 15);
  assert.deepEqual(
    [...new Set(check.items.map((i: any) => i.roundNo))].sort(),
    [1, 2]
  );
  assert.equal(Number((await stock(DRINK)).reserved_stock), 4, "การจองต้องครอบทั้งบิลใหม่");

  const abandoned = (await query<{ status: string; idempotency_key: string | null }>(
    `SELECT status, idempotency_key FROM bms_orders WHERE tenant_id = $1 AND id = $2`,
    [tenantId, firstOrder]
  )).rows[0];
  assert.equal(abandoned.status, "CANCELLED");
  assert.equal(abandoned.idempotency_key, null,
    "ออร์เดอร์ที่ถูกทิ้งต้องคืนคีย์ ไม่งั้นส่งครัวที่ version เดิมชน unique index ตลอดไป");
});

test("moving a check to a free table keeps the same bill", async () => {
  const moved = await moveRestaurantCheck({
    tenantId, locationId, checkId: paidCheckId, targetTableId: tables[1].id, actorUserId: waiterId,
  });
  assert.equal(moved?.tableCode, tables[1].code);
  const floor = await listRestaurantFloor(tenantId, locationId);
  assert.equal(floor.tables.find((t) => t.id === tables[0].id)?.status, "AVAILABLE");
  assert.equal(floor.tables.find((t) => t.id === tables[1].id)?.check?.id, paidCheckId);
});

test("the register's kitchen queue is scoped to its own branch", async () => {
  const mine = await listKitchenTickets(tenantId, null, 200, locationId);
  assert.equal(mine.length, 3);
  assert.ok(mine.every((t) => t.source === "RESTAURANT_CHECK" && t.orderId === null && t.checkId));
  assert.ok(mine.some((t) => t.kitchenNote === "ไม่เผ็ด"));
  assert.ok(mine.every((t) => t.tableCode === tables[1].code), "ตั๋วต้องตามโต๊ะที่ย้ายไปแล้ว");
  assert.equal((await listKitchenTickets(tenantId, null, 200, otherLocationId)).length, 0);
  assert.equal((await listKitchenTickets(tenantId, null, 200)).length, 3, "กระดานหลังบ้านดูทั้งร้าน");
});

test("a ticket only moves for the branch that owns it", async () => {
  const ticket = (await listKitchenTickets(tenantId, "NEW", 200, locationId))[0];
  await assert.rejects(
    () => updateKitchenTicketStatus({
      onRestaurantCheckLineCancelled: dropKitchenCancelledLineInTx,
      tenantId, ticketId: ticket.id, status: "PREPARING",
      actorUserId: waiterId, expectedLocationId: otherLocationId,
    }),
    /ไม่พบ Kitchen ticket/
  );
  const moved = await updateKitchenTicketStatus({
    onRestaurantCheckLineCancelled: dropKitchenCancelledLineInTx,
    tenantId, ticketId: ticket.id, status: "PREPARING",
    actorUserId: waiterId, expectedLocationId: locationId,
  });
  assert.equal(moved.status, "PREPARING");
  assert.equal(moved.tableCode, tables[1].code);
  await assert.rejects(
    () => updateKitchenTicketStatus({
      onRestaurantCheckLineCancelled: dropKitchenCancelledLineInTx,
      tenantId, ticketId: ticket.id, status: "SERVED", actorUserId: waiterId,
    }),
    /เปลี่ยนสถานะ/,
    "ข้ามขั้นไม่ได้"
  );
});

/**
 * จอครัวรวมตั๋วของ (โต๊ะ + รอบ + สถานี) เป็นใบเดียว ปุ่มเดียวจึงขยับหลายแถว — ต้องเป็น
 * "ทั้งหมดหรือไม่เลื่อนเลย" ในทรานแซกชันเดียว · ถ้าปล่อยให้ครึ่งหนึ่งผ่าน งานเดียวกันจะโผล่
 * สองช่องบนกระดานพร้อมกันโดยไม่มีใครอธิบายได้ และคนครัวจะทำซ้ำหรือข้ามไปเลย
 */
test("เลื่อนทั้งใบเป็นทั้งหมดหรือไม่เลื่อนเลย", async () => {
  const stuck = (await listKitchenTickets(tenantId, "PREPARING", 200, locationId))[0];
  const fresh = await listKitchenTickets(tenantId, "NEW", 200, locationId);
  assert.ok(stuck && fresh.length >= 2, "ต้องมีทั้งใบที่ขยับแล้วและใบที่ยังใหม่ไว้ทดสอบ");

  // ใบที่ขยับไม่ได้ (PREPARING → PREPARING) ปนอยู่ในชุด = ทั้งชุดต้อง rollback
  await assert.rejects(
    () => updateKitchenTicketsStatus({
      onRestaurantCheckLineCancelled: dropKitchenCancelledLineInTx,
      tenantId, ticketIds: [fresh[0].id, stuck.id], status: "PREPARING",
      actorUserId: waiterId, expectedLocationId: locationId,
    }),
    /เปลี่ยนสถานะ/
  );
  const afterFailure = await listKitchenTickets(tenantId, "NEW", 200, locationId);
  assert.ok(afterFailure.some((row) => row.id === fresh[0].id),
    "ใบที่ดีต้องไม่ถูกเลื่อนทิ้งไว้ครึ่งทางเมื่อเพื่อนร่วมชุดล้ม");

  // ชุดที่ถูกต้องเลื่อนครบทุกแถวในครั้งเดียว
  const ids = fresh.slice(0, 2).map((row) => row.id);
  const moved = await updateKitchenTicketsStatus({
    onRestaurantCheckLineCancelled: dropKitchenCancelledLineInTx,
    tenantId, ticketIds: [...ids, ids[0]], status: "PREPARING",
    actorUserId: waiterId, expectedLocationId: locationId,
  });
  assert.equal(moved.length, ids.length, "id ซ้ำในคำขอต้องถูกยุบ ไม่ใช่เลื่อนสองรอบ");
  assert.ok(moved.every((row) => row.status === "PREPARING"));
  const stillNew = await listKitchenTickets(tenantId, "NEW", 200, locationId);
  assert.ok(ids.every((id) => !stillNew.some((row) => row.id === id)));

  // สาขาอื่นเลื่อนไม่ได้ แม้รู้ id (ด่านเดียวกับ route ทีละใบ)
  await assert.rejects(
    () => updateKitchenTicketsStatus({
      onRestaurantCheckLineCancelled: dropKitchenCancelledLineInTx,
      tenantId, ticketIds: [ids[0]], status: "READY",
      actorUserId: waiterId, expectedLocationId: otherLocationId,
    }),
    /ไม่พบ Kitchen ticket/
  );
  await assert.rejects(
    () => updateKitchenTicketsStatus({
      onRestaurantCheckLineCancelled: dropKitchenCancelledLineInTx,
      tenantId, ticketIds: [], status: "PREPARING", actorUserId: waiterId,
    }),
    /ต้องระบุตั๋ว/
  );
  await assert.rejects(
    () => updateKitchenTicketsStatus({
      onRestaurantCheckLineCancelled: dropKitchenCancelledLineInTx,
      tenantId, ticketIds: Array.from({ length: KITCHEN_BULK_LIMIT + 1 }, (_, i) => `id-${i}`),
      status: "PREPARING", actorUserId: waiterId,
    }),
    /สูงสุด/
  );
});

test("only NEW lines can be pulled off a check, and only from its own branch", async () => {
  const sentItemId = (await getRestaurantCheck(tenantId, paidCheckId))!.items[0].id;
  await assert.rejects(
    () => removeRestaurantCheckItem({
      tenantId, locationId, checkId: paidCheckId, actorUserId: waiterId, itemId: sentItemId,
    }),
    /ยังไม่ส่งครัว/
  );
  const other = await openRestaurantCheck({
    tenantId, locationId, deviceId, shiftId: shiftA,
    tableId: tables[2].id, guestCount: 1, actorUserId: waiterId,
  });
  await addRestaurantCheckItem({
    tenantId, locationId, checkId: other!.id, actorUserId: waiterId,
    sku: DRINK, size: SIZE, packQty: 1,
  });
  const itemId = (await getRestaurantCheck(tenantId, other!.id))!.items[0].id;
  await assert.rejects(
    () => removeRestaurantCheckItem({
      tenantId, locationId: otherLocationId, checkId: other!.id, actorUserId: waiterId, itemId,
    }),
    /ยังไม่ส่งครัว/,
    "เครื่องของสาขาอื่นต้องแก้บิลนี้ไม่ได้"
  );
  const after = await removeRestaurantCheckItem({
    tenantId, locationId, checkId: other!.id, actorUserId: waiterId, itemId,
  });
  assert.equal(after?.items.length, 0);
  await cancelRestaurantCheck({
    tenantId, locationId, checkId: other!.id, actorUserId: waiterId, reason: "เทสเก็บกวาด",
  });
});

test("⚠️ a check survives a shift change and a different cashier closing it", async () => {
  // นี่คือกรณีปกติของร้านอาหาร: เด็กเสิร์ฟเปิดโต๊ะในกะบ่าย ลูกค้าจ่ายเงินกับแคชเชียร์กะเย็น
  await query(
    `UPDATE bms_pos_shifts SET status = 'CLOSED', closed_at = now(), closed_by = $3
      WHERE tenant_id = $1 AND id = $2`,
    [tenantId, shiftA, waiterId]
  );
  shiftB = (await query<{ id: string }>(
    `INSERT INTO bms_pos_shifts (tenant_id, location_id, device_id, opened_by, opening_float)
     VALUES ($1,$2,$3,$4,0) RETURNING id`, [tenantId, locationId, deviceId, cashierId]
  )).rows[0].id;

  const due = (await getRestaurantCheck(tenantId, paidCheckId))!.amountDue;
  const result = await settleRestaurantCheck({
    tenantId, locationId, deviceId, shiftId: shiftB, checkId: paidCheckId,
    actorUserId: cashierId,
    payments: [{ method: "CASH", amount: due, cashTendered: due }],
  });
  assert.equal(result.status, "SOLD", `คิดเงินต้องผ่าน แต่ได้ ${JSON.stringify(result)}`);
  assert.equal((result as any).total, due);
  const replay = (cashTendered: number) => settleRestaurantCheck({
    tenantId, locationId, deviceId, shiftId: shiftB, checkId: paidCheckId, actorUserId: cashierId,
    payments: [{ method: "CASH", amount: due, cashTendered }],
  });
  const same = await replay(due);
  assert.ok(same.status === "SOLD" && same.orderId === (result as any).orderId);
  assert.equal((await replay(due + 10)).status, "PAYMENT_FAILED");

  const order = (await query<{ status: string; pos_shift_id: string; cashier_user_id: string; restaurant_check_id: string }>(
    `SELECT status, pos_shift_id, cashier_user_id, restaurant_check_id FROM bms_orders
      WHERE tenant_id = $1 AND id = $2`, [tenantId, (result as any).orderId]
  )).rows[0];
  assert.equal(order.pos_shift_id, shiftB, "ยอดขายต้องเป็นของกะที่รับเงินจริง");
  assert.equal(order.cashier_user_id, cashierId);
  assert.equal(order.restaurant_check_id, paidCheckId);

  const check = await getRestaurantCheck(tenantId, paidCheckId);
  assert.equal(check?.status, "PAID");
  const settlementState = (await query<{
    settlement_attempt_id: string | null;
    settlement_started_at: Date | null;
    paid_audits: string;
  }>(
    `SELECT c.settlement_attempt_id, c.settlement_started_at,
            (SELECT count(*)::text FROM bms_audit_log a
              WHERE a.tenant_id = c.tenant_id AND a.target = c.id::text
                AND a.action = 'restaurant.check_paid') AS paid_audits
       FROM bms_restaurant_checks c
      WHERE c.tenant_id = $1 AND c.id = $2`,
    [tenantId, paidCheckId]
  )).rows[0];
  assert.equal(settlementState.settlement_attempt_id, null);
  assert.equal(settlementState.settlement_started_at, null);
  assert.equal(Number(settlementState.paid_audits), 1,
    "check-paid audit ต้อง commit พร้อม POS sale ไม่ใช่งานตามหลัง");
  assert.equal(Number((await stock(FOOD)).current_stock), 98, "จบบิลแล้วต้องตัดสต็อกจริง");
  assert.equal(Number((await stock(FOOD)).reserved_stock), 0);
  assert.equal(Number((await stock(DRINK)).current_stock), 96);
  assert.equal(Number((await stock(DRINK)).reserved_stock), 0);

  const floor = await listRestaurantFloor(tenantId, locationId);
  assert.equal(floor.tables.find((t) => t.id === tables[1].id)?.status, "AVAILABLE");
});

test("settlement never enqueues a second copy of the dine-in tickets", async () => {
  const retail = await query<{ n: string }>(
    `SELECT count(*)::text AS n FROM bms_kitchen_tickets WHERE tenant_id = $1`, [tenantId]
  );
  assert.equal(Number(retail.rows[0].n), 0, "ตั๋วของบิลโต๊ะต้องไม่ถูกสร้างซ้ำตอนปิดการขาย");
  assert.equal(
    Number((await query<{ n: string }>(
      `SELECT count(*)::text AS n FROM bms_restaurant_kitchen_tickets WHERE tenant_id = $1`,
      [tenantId])).rows[0].n),
    3
  );
});

test("a paid check cannot be cancelled, and a stuck CLOSING one always can", async () => {
  await assert.rejects(
    () => cancelRestaurantCheck({
      tenantId, locationId, checkId: paidCheckId, actorUserId: cashierId, reason: "ไม่ควรได้",
    }),
    /ยกเลิกไม่ได้/
  );

  const fresh = await openRestaurantCheck({
    tenantId, locationId, deviceId, shiftId: shiftB,
    tableId: tables[3].id, guestCount: 4, actorUserId: cashierId,
  });
  await addRestaurantCheckItem({
    tenantId, locationId, checkId: fresh!.id, actorUserId: cashierId,
    sku: FOOD, size: SIZE, packQty: 1,
  });
  await sendRestaurantKitchenRound({
    tenantId, locationId, deviceId, shiftId: shiftB, checkId: fresh!.id, actorUserId: cashierId,
  });
  assert.equal(Number((await stock(FOOD)).reserved_stock), 1);

  // จำลองการเก็บเงินที่ล้มกลางทางจนบิลค้างที่ CLOSING (โปรเซสตาย/เน็ตหลุด)
  await query(
    `UPDATE bms_restaurant_checks
        SET status = 'CLOSING', settlement_attempt_id = gen_random_uuid(),
            settlement_started_at = now()
      WHERE tenant_id = $1 AND id = $2`,
    [tenantId, fresh!.id]
  );
  await assert.rejects(
    () => cancelRestaurantCheck({
      tenantId, locationId, checkId: fresh!.id, actorUserId: cashierId, reason: "ห้ามชน payment",
    }),
    /กำลังรับชำระ/,
    "active settlement lease ต้องกันอีกเครื่องยกเลิกบิลกลางการรับเงิน"
  );
  await query(
    `UPDATE bms_restaurant_checks SET settlement_started_at = now() - interval '6 minutes'
      WHERE tenant_id = $1 AND id = $2`,
    [tenantId, fresh!.id]
  );
  await assert.rejects(
    () => cancelRestaurantCheck({
      tenantId, locationId, checkId: fresh!.id, actorUserId: cashierId, reason: "ไม่มีหัวหน้า",
    }),
    /คนที่สอง/,
    "บิลที่ส่งครัวแล้วต้องปฏิเสธแม้ lease หมด ถ้าไม่มีหลักฐานผู้อนุมัติ"
  );
  await assert.rejects(
    () => cancelRestaurantCheck({
      tenantId, locationId, checkId: fresh!.id, actorUserId: cashierId,
      approvedByUserId: cashierId, reason: "อนุมัติตัวเอง",
    }),
    /คนที่สอง/,
    "ผู้ปฏิบัติงานอนุมัติ void ให้ตัวเองไม่ได้"
  );
  const cancelled = await cancelRestaurantCheck({
    tenantId, locationId, checkId: fresh!.id, actorUserId: cashierId,
    approvedByUserId: waiterId, reason: "ลูกค้าเดินออก",
  });
  assert.equal(cancelled.status, "CANCELLED");
  assert.equal(Number((await stock(FOOD)).reserved_stock), 0, "ยกเลิกต้องปล่อยของคืนชั้น");
  assert.equal(Number((await stock(FOOD)).current_stock), 98, "ยกเลิกไม่ใช่การขาย");
  const tickets = await listKitchenTickets(tenantId, "CANCELLED", 200, locationId);
  assert.ok(tickets.length >= 1, "ตั๋วของบิลที่ยกเลิกต้องหยุด ไม่ใช่ให้ครัวทำต่อ");
  const cancelAudit = (await query<{ meta: { approvedByUserId?: string | null } }>(
    `SELECT meta FROM bms_audit_log
      WHERE tenant_id = $1 AND action = 'restaurant.check_cancel' AND target = $2
      ORDER BY created_at DESC LIMIT 1`,
    [tenantId, fresh!.id]
  )).rows[0];
  assert.equal(cancelAudit.meta.approvedByUserId, waiterId,
    "audit ต้องระบุคนที่สองซึ่งอนุมัติการยกเลิกอาหารที่ส่งครัวแล้ว");
  assert.equal(
    (await listRestaurantFloor(tenantId, locationId)).tables.find((t) => t.id === tables[3].id)?.status,
    "AVAILABLE"
  );
});

test("ย้อนสถานะได้ทีละขั้น แต่ใบที่ยกเลิกแล้วย้อนไม่ได้", async () => {
  const ticket = (await listKitchenTickets(tenantId, "PREPARING", 200, locationId))[0];
  assert.ok(ticket, "ต้องมีใบที่กำลังทำอยู่");
  const back = await updateKitchenTicketStatus({
    onRestaurantCheckLineCancelled: dropKitchenCancelledLineInTx,
    tenantId, ticketId: ticket.id, status: "NEW",
    actorUserId: waiterId, expectedLocationId: locationId,
  });
  assert.equal(back.status, "NEW", "กดผิดแล้วต้องถอยได้");

  // ข้ามขั้นถอยสองทียังไม่ได้เหมือนเดิม
  await assert.rejects(
    () => updateKitchenTicketStatus({
      onRestaurantCheckLineCancelled: dropKitchenCancelledLineInTx,
      tenantId, ticketId: ticket.id, status: "SERVED",
      actorUserId: waiterId, expectedLocationId: locationId,
    }),
    /เปลี่ยนสถานะ/
  );

  // ยกเลิกแล้วเป็นปลายทางถาวร — บรรทัดหลุดจากบิลไปแล้ว การย้อนคือการแก้บิล
  await updateKitchenTicketStatus({
    tenantId, ticketId: ticket.id, status: "CANCELLED",
    actorUserId: waiterId, expectedLocationId: locationId,
    onRestaurantCheckLineCancelled: dropKitchenCancelledLineInTx,
  });
  await assert.rejects(
    () => updateKitchenTicketStatus({
      onRestaurantCheckLineCancelled: dropKitchenCancelledLineInTx,
      tenantId, ticketId: ticket.id, status: "NEW",
      actorUserId: waiterId, expectedLocationId: locationId,
    }),
    /เปลี่ยนสถานะ/
  );
});

test("เกณฑ์เวลาต่อสถานีเก็บได้ ลบแล้วกลับไปใช้ค่าปริยาย และค่าที่ผิดถูกปฏิเสธ", async () => {
  await upsertKitchenStationSla(tenantId, { station: "บาร์เครื่องดื่ม", warnMinutes: 2, lateMinutes: 4 }, waiterId);
  const map = await getKitchenStationSlaMap(tenantId);
  assert.deepEqual(map["บาร์เครื่องดื่ม"], { warnMinutes: 2, lateMinutes: 4 });

  // เหลืองต้องมาก่อนแดง ไม่งั้นใบกระโดดเป็นแดงโดยไม่มีขั้นเตือน
  await assert.rejects(
    () => upsertKitchenStationSla(tenantId, { station: "บาร์เครื่องดื่ม", warnMinutes: 9, lateMinutes: 3 }, waiterId),
    /น้อยกว่า/
  );
  await assert.rejects(
    () => upsertKitchenStationSla(tenantId, { station: "บาร์เครื่องดื่ม", warnMinutes: 1, lateMinutes: 900 }, waiterId),
    /0 ถึง 600/
  );
  await assert.rejects(
    () => upsertKitchenStationSla(tenantId, { station: "   ", warnMinutes: 1, lateMinutes: 2 }, waiterId),
    /ชื่อสถานี/
  );

  // แก้ค่าเดิมทับได้ (ไม่ใช่สร้างแถวที่สอง)
  await upsertKitchenStationSla(tenantId, { station: "บาร์เครื่องดื่ม", warnMinutes: 3, lateMinutes: 6 }, waiterId);
  assert.deepEqual((await getKitchenStationSlaMap(tenantId))["บาร์เครื่องดื่ม"], { warnMinutes: 3, lateMinutes: 6 });

  // หน้าตั้งค่าเห็นสถานีที่ยังไม่เคยตั้งด้วย ไม่งั้นร้านต้องเดาชื่อให้ตรงเป๊ะเอง
  const listed = await listKitchenStationSlas(tenantId);
  const bar = listed.find((row) => row.station === "บาร์เครื่องดื่ม");
  assert.equal(bar?.configured, true);
  assert.ok(listed.every((row) => row.warnMinutes < row.lateMinutes));

  assert.equal(await clearKitchenStationSla(tenantId, "บาร์เครื่องดื่ม", waiterId), true);
  assert.equal((await getKitchenStationSlaMap(tenantId))["บาร์เครื่องดื่ม"], undefined);
  assert.equal(await clearKitchenStationSla(tenantId, "บาร์เครื่องดื่ม", waiterId), false, "ลบซ้ำต้องไม่ล้ม");
});

/**
 * ⚠️ เคสจริงจาก production (2026-09-05): โต๊ะที่นั่งกินเกิน 30 นาทีถูก cron ปล่อยบิลหมดอายุ
 * ยกเลิกใบจองทิ้ง แล้วโต๊ะนั้นทั้งส่งครัวและคิดเงินไม่ได้อีกเลย โดยหน้าจอขึ้นแค่
 * "เซิร์ฟเวอร์ผิดพลาด" · ใบจองของบิลโต๊ะไม่หมดอายุตามเวลา — มันจบเมื่อคิดเงินหรือยกเลิกบิล
 */
test("cron ปล่อยบิลหมดอายุต้องไม่แตะใบจองของโต๊ะ แต่ยังปล่อยบิลออนไลน์ตามเดิม", async () => {
  const table = tables[2];
  const check = await openRestaurantCheck({
    tenantId, locationId, deviceId, shiftId: shiftB, tableId: table.id, guestCount: 2,
    actorUserId: cashierId,
  });
  assert.ok(check);
  await addRestaurantCheckItem({
    tenantId, locationId, checkId: check.id, actorUserId: cashierId,
    sku: FOOD, size: SIZE, packQty: 1,
  });
  const sent = await sendRestaurantKitchenRound({
    tenantId, locationId, deviceId, shiftId: shiftB, checkId: check.id, actorUserId: cashierId,
  });
  assert.equal(sent.status, "SENT");
  const reservationId = (await query<{ id: string }>(
    `SELECT current_order_id AS id FROM bms_restaurant_checks WHERE tenant_id = $1 AND id = $2`,
    [tenantId, check.id])).rows[0].id;

  // ลูกค้านั่งกินสองชั่วโมง — เวลาเดียวที่ cron ใช้ตัดสิน
  await query(`UPDATE bms_orders SET created_at = now() - interval '2 hours' WHERE id = $1`, [reservationId]);
  // บิลออนไลน์เก่าในร้านเดียวกัน เพื่อพิสูจน์ว่า job ยังทำงาน ไม่ใช่ถูกปิดไปทั้งตัว
  const abandoned = (await query<{ id: string }>(
    `INSERT INTO bms_orders (tenant_id, location_id, channel, status, total_amount, created_at)
     VALUES ($1,$2,'web','PENDING',0, now() - interval '2 hours') RETURNING id`,
    [tenantId, locationId])).rows[0].id;

  const result = await releaseExpiredOrders(30, tenantId);
  assert.deepEqual(result.failed, []);
  assert.ok(result.orderIds.includes(abandoned), "บิลออนไลน์ที่ถูกทิ้งต้องยังถูกปล่อยเหมือนเดิม");
  assert.ok(!result.orderIds.includes(reservationId), "ใบจองของโต๊ะที่ยังนั่งอยู่ต้องไม่ถูกแตะ");

  assert.equal(
    (await query<{ status: string }>(`SELECT status FROM bms_orders WHERE id = $1`, [reservationId])).rows[0].status,
    "PENDING"
  );
  assert.equal(Number((await stock(FOOD)).reserved_stock), 1, "อาหารที่ครัวทำไปแล้วต้องยังถูกจองอยู่");
  const alive = await getRestaurantCheck(tenantId, check.id);
  assert.equal(alive?.reservationLost, false);
  await cancelRestaurantCheck({
    tenantId, locationId, checkId: check.id, actorUserId: cashierId,
    reason: "ปิดหลังเทส", approvedByUserId: waiterId,
  });
});

/**
 * ใบจองอาจหายได้จากทางอื่นอีก (คนไปยกเลิกออร์เดอร์จากหลังบ้าน, สคริปต์ซ่อมข้อมูล) การกัน
 * cron อย่างเดียวจึงไม่พอ — โต๊ะต้อง "กู้เองได้" ด้วยการส่งครัวอีกครั้ง ไม่ใช่เป็นทางตัน
 */
test("ใบจองที่หายไปกู้ได้ด้วยการส่งครัวอีกครั้ง แล้วคิดเงินได้ตามปกติ", async () => {
  const table = tables[3];
  const check = await openRestaurantCheck({
    tenantId, locationId, deviceId, shiftId: shiftB, tableId: table.id, guestCount: 1,
    actorUserId: cashierId,
  });
  assert.ok(check);
  await addRestaurantCheckItem({
    tenantId, locationId, checkId: check.id, actorUserId: cashierId,
    sku: DRINK, size: SIZE, packQty: 2,
  });
  const sent = await sendRestaurantKitchenRound({
    tenantId, locationId, deviceId, shiftId: shiftB, checkId: check.id, actorUserId: cashierId,
  });
  assert.equal(sent.status, "SENT");
  const lostOrder = (await query<{ id: string }>(
    `SELECT current_order_id AS id FROM bms_restaurant_checks WHERE tenant_id = $1 AND id = $2`,
    [tenantId, check.id])).rows[0].id;
  const drinkBefore = Number((await stock(DRINK)).reserved_stock);

  // ยกเลิกใบจองจากนอกเส้นทางของบิลโต๊ะ = สภาพที่ production เจอ
  assert.equal(await cancelReservationOutside(lostOrder), true);
  assert.equal(Number((await stock(DRINK)).reserved_stock), drinkBefore - 2, "ของถูกปล่อยคืนไปแล้วจริง");

  const broken = await getRestaurantCheck(tenantId, check.id);
  assert.equal(broken?.reservationLost, true, "จอต้องรู้ได้ก่อนกดปุ่ม ไม่ใช่รู้ตอนล้ม");
  assert.equal(broken?.reservationStatus, "CANCELLED");

  // คิดเงินตอนนี้ต้องบอกทางไปต่อ ไม่ใช่ 500 ที่อ่านไม่รู้เรื่อง
  await assert.rejects(
    () => settleRestaurantCheck({
      tenantId, locationId, deviceId, shiftId: shiftB, checkId: check.id,
      actorUserId: cashierId, payments: [{ method: "CASH", amount: 30, cashTendered: 30 }],
    }),
    (error: any) => {
      assert.equal(error.code, RESERVATION_LOST);
      assert.match(error.message, /ส่งครัวอีกครั้ง/);
      return true;
    }
  );

  const ticketsBefore = Number((await query<{ n: string }>(
    `SELECT count(*)::text AS n FROM bms_restaurant_kitchen_tickets t
       JOIN bms_restaurant_check_items i ON i.tenant_id = t.tenant_id AND i.id = t.check_item_id
      WHERE t.tenant_id = $1 AND i.check_id = $2`, [tenantId, check.id])).rows[0].n);

  const recovered = await sendRestaurantKitchenRound({
    tenantId, locationId, deviceId, shiftId: shiftB, checkId: check.id, actorUserId: cashierId,
  });
  assert.equal(recovered.status, "SENT", `กู้ต้องผ่าน แต่ได้ ${JSON.stringify(recovered)}`);
  assert.equal((recovered as any).kitchenTickets, 0, "ครัวต้องไม่ได้รายการซ้ำจากการกู้");
  assert.equal(Number((await query<{ n: string }>(
    `SELECT count(*)::text AS n FROM bms_restaurant_kitchen_tickets t
       JOIN bms_restaurant_check_items i ON i.tenant_id = t.tenant_id AND i.id = t.check_item_id
      WHERE t.tenant_id = $1 AND i.check_id = $2`, [tenantId, check.id])).rows[0].n), ticketsBefore);
  assert.equal(Number((await stock(DRINK)).reserved_stock), drinkBefore, "ของต้องถูกจองคืนให้ครบ");

  const fixed = await getRestaurantCheck(tenantId, check.id);
  assert.equal(fixed?.reservationLost, false);
  const due = fixed!.amountDue;
  const paid = await settleRestaurantCheck({
    tenantId, locationId, deviceId, shiftId: shiftB, checkId: check.id,
    actorUserId: cashierId, payments: [{ method: "CASH", amount: due, cashTendered: due }],
  });
  assert.equal(paid.status, "SOLD", `หลังกู้ต้องคิดเงินได้ แต่ได้ ${JSON.stringify(paid)}`);
});

/**
 * ใบจองที่หายไปต้องไม่ทำให้ "ปิดโต๊ะ" เป็นไปไม่ได้ — โต๊ะที่ยกเลิกไม่ได้จะค้างบนผังตลอดไป
 * และเปิดบิลใหม่ทับไม่ได้เพราะ unique index กันโต๊ะละหนึ่งบิลที่เปิดอยู่
 *
 * แยกจากเทส "ครัวยกเลิกรายการ" โดยตั้งใจ: การยกเลิกรายการสร้างใบจองใบใหม่ให้ทันที
 * เส้นทางยกเลิกบิลจึงไม่มีวันเจอใบจองที่ตายแล้วถ้าเขียนรวมเป็นเทสเดียว (พิสูจน์ด้วย
 * mutation แล้วว่าเทสรวมไม่แดง)
 */
test("ใบจองที่หายไปยังยกเลิกบิลได้ โต๊ะไม่ค้างบนผัง", async () => {
  const table = tables[2];
  const check = await openRestaurantCheck({
    tenantId, locationId, deviceId, shiftId: shiftB, tableId: table.id, guestCount: 2,
    actorUserId: cashierId,
  });
  assert.ok(check);
  await addRestaurantCheckItem({
    tenantId, locationId, checkId: check.id, actorUserId: cashierId,
    sku: FOOD, size: SIZE, packQty: 1,
  });
  assert.equal((await sendRestaurantKitchenRound({
    tenantId, locationId, deviceId, shiftId: shiftB, checkId: check.id, actorUserId: cashierId,
  })).status, "SENT");
  const lost = (await query<{ id: string }>(
    `SELECT current_order_id AS id FROM bms_restaurant_checks WHERE tenant_id = $1 AND id = $2`,
    [tenantId, check.id])).rows[0].id;
  assert.equal(await cancelReservationOutside(lost), true);
  assert.equal((await getRestaurantCheck(tenantId, check.id))!.reservationLost, true);

  const cancelled = await cancelRestaurantCheck({
    tenantId, locationId, checkId: check.id, actorUserId: cashierId,
    reason: "ลูกค้ากลับก่อน", approvedByUserId: waiterId,
  });
  assert.equal(cancelled.status, "CANCELLED");
  assert.equal(
    (await listRestaurantFloor(tenantId, locationId)).tables.find((t) => t.id === table.id)?.status,
    "AVAILABLE",
    "โต๊ะต้องกลับมาว่าง ไม่ค้างอยู่บนผัง"
  );
  assert.equal(Number((await stock(FOOD)).reserved_stock), 0);
});

/** จอครัวต้องยกเลิกจานที่ทำไม่ได้ ถึงใบจองของโต๊ะจะหายไปแล้วก็ตาม */
test("ครัวยกเลิกรายการได้แม้ใบจองหาย และการคิดยอดใหม่สร้างใบจองใบใหม่ให้", async () => {
  const table = tables[0];
  const check = await openRestaurantCheck({
    tenantId, locationId, deviceId, shiftId: shiftB, tableId: table.id, guestCount: 2,
    actorUserId: cashierId,
  });
  assert.ok(check);
  for (const [sku, qty] of [[FOOD, 1], [DRINK, 1]] as const) {
    await addRestaurantCheckItem({
      tenantId, locationId, checkId: check.id, actorUserId: cashierId,
      sku, size: SIZE, packQty: qty,
    });
  }
  assert.equal((await sendRestaurantKitchenRound({
    tenantId, locationId, deviceId, shiftId: shiftB, checkId: check.id, actorUserId: cashierId,
  })).status, "SENT");
  const lost = (await query<{ id: string }>(
    `SELECT current_order_id AS id FROM bms_restaurant_checks WHERE tenant_id = $1 AND id = $2`,
    [tenantId, check.id])).rows[0].id;
  assert.equal(await cancelReservationOutside(lost), true);

  const drinkLine = (await getRestaurantCheck(tenantId, check.id))!
    .items.find((item) => item.sku === DRINK)!;
  const drinkTicket = (await query<{ id: string }>(
    `SELECT id FROM bms_restaurant_kitchen_tickets WHERE tenant_id = $1 AND check_item_id = $2`,
    [tenantId, drinkLine.id])).rows[0].id;
  // เดินผ่านเส้นทางเดียวกับจอครัวจริง ไม่ใช่เรียก in-tx helper ตรง ๆ
  await updateKitchenTicketStatus({
    tenantId, ticketId: drinkTicket, status: "CANCELLED",
    actorUserId: cashierId, expectedLocationId: locationId,
    onRestaurantCheckLineCancelled: dropKitchenCancelledLineInTx,
  });

  const afterDrop = await getRestaurantCheck(tenantId, check.id);
  assert.equal(afterDrop!.amountDue, 60, "ยอดต้องถูกคิดใหม่จากรายการที่เหลือ");
  assert.equal(afterDrop!.reservationLost, false, "การคิดยอดใหม่ต้องสร้างใบจองใหม่ให้ด้วย");
  assert.equal(Number((await stock(FOOD)).reserved_stock), 1, "จานที่ครัวยังทำอยู่ต้องถูกจองคืน");
  assert.equal(Number((await stock(DRINK)).reserved_stock), 0, "ของที่ครัวยกเลิกต้องไม่ถูกจองต่อ");

  await cancelRestaurantCheck({
    tenantId, locationId, checkId: check.id, actorUserId: cashierId,
    reason: "ปิดหลังเทส", approvedByUserId: waiterId,
  });
});

/**
 * ใบจองที่ **เก็บเงินไปแล้ว** ต่างจากใบจองที่หายไป: มันไม่ใช่ของที่หลุดไป แต่เป็นบิลที่จบแล้ว
 * ถ้าปล่อยให้ส่งครัวรอบใหม่เขียนทับ ยอดขายที่ออกใบกำกับไปแล้วจะถูกแทนที่เงียบ ๆ
 * (สภาพนี้เกิดจากข้อมูลไม่สอดคล้อง จึงต้องหยุดให้คนดู ไม่ใช่ซ่อมเอง)
 */
test("ใบจองที่เก็บเงินไปแล้วต้องไม่ถูกส่งครัวรอบใหม่เขียนทับ", async () => {
  const table = tables[3];
  const check = await openRestaurantCheck({
    tenantId, locationId, deviceId, shiftId: shiftB, tableId: table.id, guestCount: 1,
    actorUserId: cashierId,
  });
  assert.ok(check);
  await addRestaurantCheckItem({
    tenantId, locationId, checkId: check.id, actorUserId: cashierId,
    sku: DRINK, size: SIZE, packQty: 1,
  });
  assert.equal((await sendRestaurantKitchenRound({
    tenantId, locationId, deviceId, shiftId: shiftB, checkId: check.id, actorUserId: cashierId,
  })).status, "SENT");
  const due = (await getRestaurantCheck(tenantId, check.id))!.amountDue;
  assert.equal((await settleRestaurantCheck({
    tenantId, locationId, deviceId, shiftId: shiftB, checkId: check.id,
    actorUserId: cashierId, payments: [{ method: "CASH", amount: due, cashTendered: due }],
  })).status, "SOLD");

  // ผ่าตัดข้อมูลให้ไม่สอดคล้อง: บิลจ่ายแล้วแต่โต๊ะกลับมา OPEN
  // closed_at ต้องหลุดไปด้วย — CHECK ของตารางผูก status กับ closed_at ไว้ (9.44)
  await query(
    `UPDATE bms_restaurant_checks
        SET status = 'OPEN', closed_at = NULL, closed_by = NULL
      WHERE tenant_id = $1 AND id = $2`,
    [tenantId, check.id]
  );
  await addRestaurantCheckItem({
    tenantId, locationId, checkId: check.id, actorUserId: cashierId,
    sku: DRINK, size: SIZE, packQty: 1,
  });
  await assert.rejects(
    () => sendRestaurantKitchenRound({
      tenantId, locationId, deviceId, shiftId: shiftB, checkId: check.id, actorUserId: cashierId,
    }),
    /ให้ผู้ดูแลตรวจบิลนี้ก่อน/
  );
  assert.equal(
    (await query<{ status: string }>(
      `SELECT status FROM bms_orders WHERE tenant_id = $1 AND restaurant_check_id = $2`,
      [tenantId, check.id])).rows.map((row) => row.status).sort().join(","),
    "COMPLETED",
    "ต้องไม่มีใบจองใบใหม่งอกมาทับบิลที่ออกใบกำกับไปแล้ว"
  );
});

/**
 * ยกเลิกใบจองของโต๊ะจากหลังบ้าน = ปล่อยของคืนขณะครัวทำอยู่ และเป็นการ void บิลโต๊ะที่ข้าม
 * ด่าน PIN ผู้อนุมัติคนที่สองซึ่งหน้าร้านอาหารบังคับไว้
 */
test("แอดมินยกเลิกใบจองของโต๊ะที่ยังเปิดอยู่จากหลังบ้านไม่ได้", async () => {
  const table = tables[1];
  const check = await openRestaurantCheck({
    tenantId, locationId, deviceId, shiftId: shiftB, tableId: table.id, guestCount: 1,
    actorUserId: cashierId,
  });
  assert.ok(check);
  await addRestaurantCheckItem({
    tenantId, locationId, checkId: check.id, actorUserId: cashierId,
    sku: DRINK, size: SIZE, packQty: 1,
  });
  assert.equal((await sendRestaurantKitchenRound({
    tenantId, locationId, deviceId, shiftId: shiftB, checkId: check.id, actorUserId: cashierId,
  })).status, "SENT");
  const reservationId = (await query<{ id: string }>(
    `SELECT current_order_id AS id FROM bms_restaurant_checks WHERE tenant_id = $1 AND id = $2`,
    [tenantId, check.id])).rows[0].id;
  const reservedBefore = Number((await stock(DRINK)).reserved_stock);

  await assert.rejects(
    () => cancelOrder(tenantId, reservationId),
    /ยกเลิกที่หน้าร้านอาหาร/
  );
  assert.equal(
    (await query<{ status: string }>(`SELECT status FROM bms_orders WHERE id = $1`, [reservationId])).rows[0].status,
    "PENDING",
    "ใบจองต้องไม่ถูกแตะ"
  );
  assert.equal(Number((await stock(DRINK)).reserved_stock), reservedBefore, "ของต้องยังถูกจองไว้");

  // ปิดโต๊ะด้วยทางที่ถูกต้อง แล้วใบจองใบเดิมยกเลิกจากหลังบ้านได้ (บิลไม่เปิดอยู่แล้ว)
  await cancelRestaurantCheck({
    tenantId, locationId, checkId: check.id, actorUserId: cashierId,
    reason: "ปิดหลังเทส", approvedByUserId: waiterId,
  });
  assert.equal(await cancelOrder(tenantId, reservationId), false, "ใบจองถูกยกเลิกไปพร้อมบิลแล้ว");
});

async function openSentMemberCheck(tableId: string) {
  const check = await openRestaurantCheck({
    tenantId, locationId, deviceId, shiftId: shiftB, tableId, guestCount: 1,
    actorUserId: cashierId,
  });
  assert.ok(check);
  await addRestaurantCheckItem({
    tenantId, locationId, checkId: check.id, actorUserId: cashierId,
    sku: DRINK, size: SIZE, packQty: 1,
  });
  assert.equal((await sendRestaurantKitchenRound({
    tenantId, locationId, deviceId, shiftId: shiftB, checkId: check.id, actorUserId: cashierId,
  })).status, "SENT");
  return (await getRestaurantCheck(tenantId, check.id))!;
}

test("check receipt line uses the immutable order price including modifier deltas", async () => {
  const check = await openRestaurantCheck({
    tenantId, locationId, deviceId, shiftId: shiftB, tableId: tables[0].id, guestCount: 1,
    actorUserId: cashierId,
  });
  assert.ok(check);
  await addRestaurantCheckItem({
    tenantId, locationId, checkId: check.id, actorUserId: cashierId,
    sku: DRINK, size: SIZE, packQty: 2, modifierCodes: ["EXTRA_ICE"],
  });
  await sendRestaurantKitchenRound({
    tenantId, locationId, deviceId, shiftId: shiftB, checkId: check.id, actorUserId: cashierId,
  });
  const sent = (await getRestaurantCheck(tenantId, check.id))!;
  assert.equal(sent.amountDue, 40);
  assert.equal(sent.items[0].packPrice, 15, "ราคา base ที่แสดงแยกยังคงเดิม");
  assert.equal(sent.items[0].lineAmount, 40, "ยอดบรรทัดต้องรวม modifier จาก order snapshot");
  await cancelRestaurantCheck({
    tenantId, locationId, checkId: check.id, actorUserId: cashierId,
    reason: "ปิดหลังเทส", approvedByUserId: waiterId,
  });
});

test("เมนูเดิมสั่งซ้ำคนละรอบ ยอดบรรทัดบนใบเสร็จต้องกระจายตามบรรทัด ไม่ใช่ยอดเต็มของกลุ่ม", async () => {
  // createOrderInTx รวม check line ที่ sku/size/pack/modifier เดียวกันเป็น order line เดียว
  // (mergeItems) — โต๊ะที่สั่งชาเย็นรอบแรก 1 แก้ว แล้วสั่งเพิ่มอีก 2 แก้ว มี order line เดียว
  // pack_qty = 3 · ถ้าใบเสร็จคูณ receipt_unit_price ด้วยจำนวนของ order line ทั้งสองบรรทัด
  // จะพิมพ์ 45 + 45 = 90 ออกมาให้ลูกค้าดู ทั้งที่เก็บเงินจริง 45
  const check = await openRestaurantCheck({
    tenantId, locationId, deviceId, shiftId: shiftB, tableId: tables[0].id, guestCount: 1,
    actorUserId: cashierId,
  });
  assert.ok(check);
  await addRestaurantCheckItem({
    tenantId, locationId, checkId: check.id, actorUserId: cashierId,
    sku: DRINK, size: SIZE, packQty: 1,
  });
  assert.equal((await sendRestaurantKitchenRound({
    tenantId, locationId, deviceId, shiftId: shiftB, checkId: check.id, actorUserId: cashierId,
  })).status, "SENT");
  await addRestaurantCheckItem({
    tenantId, locationId, checkId: check.id, actorUserId: cashierId,
    sku: DRINK, size: SIZE, packQty: 2,
  });
  assert.equal((await sendRestaurantKitchenRound({
    tenantId, locationId, deviceId, shiftId: shiftB, checkId: check.id, actorUserId: cashierId,
  })).status, "SENT");

  const sent = (await getRestaurantCheck(tenantId, check.id))!;
  const lines = sent.items.filter((item) => item.status === "SENT");
  assert.equal(lines.length, 2, "สองรอบยังเป็นสองบรรทัดบนบิล แม้ order จะรวมเป็นบรรทัดเดียว");
  assert.deepEqual(lines.map((item) => item.lineAmount), [15, 30]);
  // ผลรวมบรรทัดที่พิมพ์ต้องเท่ากับฐานเดียวกับที่ loadPosReceiptDiscountLines ใช้ตั้งบรรทัดส่วนลด
  const receiptGross = Number((await query<{ gross: string }>(
    `SELECT COALESCE(SUM(COALESCE(oi.pack_qty, oi.qty) * oi.receipt_unit_price), 0)::text AS gross
       FROM bms_order_items oi
       JOIN bms_restaurant_checks c
         ON c.tenant_id = oi.tenant_id AND c.current_order_id = oi.order_id
      WHERE c.tenant_id = $1 AND c.id = $2`,
    [tenantId, check.id]
  )).rows[0].gross);
  assert.equal(lines.reduce((sum, item) => sum + (item.lineAmount ?? 0), 0), receiptGross);
  assert.equal(sent.amountDue, receiptGross);

  await cancelRestaurantCheck({
    tenantId, locationId, checkId: check.id, actorUserId: cashierId,
    reason: "ปิดหลังเทส", approvedByUserId: waiterId,
  });
});

test("restaurant points quote follows discounts and saved service charges, matching payment and customer history", async () => {
  const check = await openSentMemberCheck(tables[0].id);
  const threshold = check.amountDue;
  await query(`UPDATE bms_loyalty_settings SET earn_min_spend=$2, max_discount_pct=100 WHERE tenant_id=$1`, [tenantId, threshold]);
  try {
    const discounted = await previewRestaurantPosPricing({ tenantId, locationId, checkId: check.id, customerId: memberId, manualDiscount: 5 });
    assert.equal(discounted.pointsWillEarn, 0);
    assert.equal(discounted.pointsEarnBlock, "BELOW_MIN_SPEND");
    const orderId = (await query(`SELECT current_order_id FROM bms_restaurant_checks WHERE tenant_id=$1 AND id=$2`, [tenantId, check.id])).rows[0].current_order_id;
    await query(`INSERT INTO bms_order_extra_lines (tenant_id,order_id,label,qty,unit_amount,vat_category)
      VALUES ($1,$2,'FAKE service',1,10,'V')`, [tenantId, orderId]);
    await query(`UPDATE bms_orders SET total_amount=total_amount+10 WHERE tenant_id=$1 AND id=$2`, [tenantId, orderId]);
    await query(`UPDATE bms_restaurant_checks SET amount_due=amount_due+10 WHERE tenant_id=$1 AND id=$2`, [tenantId, check.id]);
    const withService = await previewRestaurantPosPricing({ tenantId, locationId, checkId: check.id, customerId: memberId, manualDiscount: 5 });
    assert.equal(withService.pointsWillEarn, check.amountDue + 5);
    assert.equal(withService.pointsEarnBlock, null);
    assert.equal(withService.manualDiscount, 5, "service charge is not discounted");
    const preview = await previewRestaurantPosPricing({ tenantId, locationId, checkId: check.id, customerId: memberId });
    const result = await settleRestaurantCheck({ tenantId, locationId, deviceId, shiftId: shiftB, checkId: check.id,
      actorUserId: cashierId, customerId: memberId, payments: [{ method: "CASH", amount: preview.amountDue! }] });
    assert.equal(result.status, "SOLD");
    if (result.status !== "SOLD") return;
    assert.equal(result.pointsEarned, preview.pointsWillEarn);
    assert.ok(typeof result.orderId === "string");
    const detail = await customerOrderDetail(tenantId, memberId, result.orderId);
    assert.ok(detail.lines.some((line: any) => line.sku === DRINK));
    assert.ok(detail.lines.some((line: any) => line.kind === "SERVICE" && line.label === "FAKE service"));
    assert.deepEqual(detail.points, [{ kind: "EARN", points: result.pointsEarned }]);
  } finally {
    await query(`UPDATE bms_loyalty_settings SET earn_min_spend=0 WHERE tenant_id=$1`, [tenantId]);
  }
});

test("ปิดบิลโต๊ะพร้อมสมาชิกต้องประทับ customer และให้แต้มใน transaction เดียวกัน", async () => {
  const check = await openSentMemberCheck(tables[0].id);
  const result = await settleRestaurantCheck({
    tenantId, locationId, deviceId, shiftId: shiftB, checkId: check.id,
    actorUserId: cashierId, customerId: memberId,
    payments: [{ method: "CASH", amount: check.amountDue, cashTendered: check.amountDue }],
  });
  assert.equal(result.status, "SOLD");
  if (result.status !== "SOLD") return;
  assert.equal(result.replayed, false, "รับเงินจริงครั้งแรกไม่ใช่ replay ของใบเสร็จเดิม");
  assert.equal(result.kitchenTickets, 1, "ใบเสร็จร้านอาหารนับตั๋วที่ออกตอนส่งครัว");
  const order = (await query<{ customer_id: string | null; earned: string }>(
    `SELECT o.customer_id, COUNT(l.id)::text AS earned
       FROM bms_orders o
       LEFT JOIN bms_loyalty_ledger l
         ON l.tenant_id = o.tenant_id AND l.order_id = o.id AND l.kind = 'EARN'
      WHERE o.tenant_id = $1 AND o.id = $2
      GROUP BY o.id`,
    [tenantId, result.orderId]
  )).rows[0];
  assert.equal(order.customer_id, memberId);
  assert.equal(Number(order.earned), 1);
  assert.ok(typeof result.orderId === "string");
  assert.ok(typeof result.pointsEarned === "number" && result.pointsEarned > 0);

  const replay = await settleRestaurantCheck({
    tenantId, locationId, deviceId, shiftId: shiftB, checkId: check.id,
    actorUserId: cashierId, customerId: memberId,
    payments: [{ method: "CASH", amount: check.amountDue, cashTendered: check.amountDue }],
  });
  assert.equal(replay.status, "SOLD");
  assert.equal((replay as any).replayed, true);
  assert.equal((replay as any).kitchenTickets, 1);
  await assert.rejects(
    () => settleRestaurantCheck({
      tenantId, locationId, deviceId, shiftId: shiftB, checkId: check.id,
      actorUserId: cashierId,
      payments: [{ method: "CASH", amount: check.amountDue, cashTendered: check.amountDue }],
    }),
    /ข้อมูลสมาชิกไม่ตรงกับบิลที่ปิดไปแล้ว/
  );

  const paidAt = (await query<{ paid_at: Date }>(
    `UPDATE bms_orders SET created_at = paid_at - interval '3 hours'
      WHERE tenant_id = $1 AND id = $2 RETURNING paid_at`,
    [tenantId, result.orderId]
  )).rows[0].paid_at;
  const recent = await listRecentPosSales(tenantId, deviceId, 20, { deviceOnly: true });
  const receipt = recent.find((row) => row.orderId === result.orderId);
  assert.ok(receipt);
  assert.equal(new Date(receipt!.soldAt).getTime(), new Date(paidAt).getTime(),
    "ประวัติบิลร้านอาหารต้องใช้เวลารับเงินจริง ไม่ใช่เวลาส่งครัวรอบแรก");

  const otherRegisterId = (await query<{ id: string }>(
    `INSERT INTO bms_pos_devices (tenant_id, location_id, code, name)
     VALUES ($1,$2,$3,$3) RETURNING id`,
    [tenantId, locationId, `FAKE-${TAG}-OTHER-REGISTER`]
  )).rows[0].id;
  await query(`UPDATE bms_orders SET pos_device_id = $3 WHERE tenant_id = $1 AND id = $2`,
    [tenantId, result.orderId, otherRegisterId]);
  assert.ok((await listRecentPosSales(tenantId, deviceId, 20, {
    query: result.orderId, locationId, deviceOnly: false,
  })).some((row) => row.orderId === result.orderId), "ค้นหาแบบ retail ยังขยายไปเครื่องอื่นได้");
  assert.equal((await listRecentPosSales(tenantId, deviceId, 20, {
    query: result.orderId, locationId, deviceOnly: true,
  })).length, 0, "สมุดบิลร้านอาหารต้อง scope ที่เครื่องใน SQL แม้มีคำค้น");
  await query(`UPDATE bms_orders SET pos_device_id = $3 WHERE tenant_id = $1 AND id = $2`,
    [tenantId, result.orderId, deviceId]);
});

test("ลูกค้าของร้านอื่นถูกปฏิเสธโดยไม่ประทับและไม่ปิดบิล", async () => {
  const check = await openSentMemberCheck(tables[0].id);
  await assert.rejects(
    () => settleRestaurantCheck({
      tenantId, locationId, deviceId, shiftId: shiftB, checkId: check.id,
      actorUserId: cashierId, customerId: "not-a-uuid",
      payments: [{ method: "CASH", amount: check.amountDue, cashTendered: check.amountDue }],
    }),
    /สมาชิกที่เลือกไม่ถูกต้อง/
  );
  await query(`UPDATE bms_customers SET deleted_at = now() WHERE tenant_id = $1 AND id = $2`,
    [tenantId, memberId]);
  await assert.rejects(
    () => settleRestaurantCheck({
      tenantId, locationId, deviceId, shiftId: shiftB, checkId: check.id,
      actorUserId: cashierId, customerId: memberId,
      payments: [{ method: "CASH", amount: check.amountDue, cashTendered: check.amountDue }],
    }),
    /ไม่พบสมาชิกนี้ในร้าน/
  );
  await query(`UPDATE bms_customers SET deleted_at = NULL WHERE tenant_id = $1 AND id = $2`,
    [tenantId, memberId]);
  await assert.rejects(
    () => settleRestaurantCheck({
      tenantId, locationId, deviceId, shiftId: shiftB, checkId: check.id,
      actorUserId: cashierId, customerId: foreignCustomerId,
      payments: [{ method: "CASH", amount: check.amountDue, cashTendered: check.amountDue }],
    }),
    /ไม่พบสมาชิกนี้ในร้าน/
  );
  const state = (await query<{ check_status: string; order_status: string; customer_id: string | null }>(
    `SELECT c.status AS check_status, o.status AS order_status, o.customer_id
       FROM bms_restaurant_checks c
       JOIN bms_orders o ON o.tenant_id = c.tenant_id AND o.id = c.current_order_id
      WHERE c.tenant_id = $1 AND c.id = $2`,
    [tenantId, check.id]
  )).rows[0];
  assert.deepEqual(state, { check_status: "OPEN", order_status: "PENDING", customer_id: null });
  await cancelRestaurantCheck({
    tenantId, locationId, checkId: check.id, actorUserId: cashierId,
    reason: "ปิดหลังเทส", approvedByUserId: waiterId,
  });
});

test("ร้านที่ปิดคิวครัวต้องรายงานตั๋วครัวเป็น 0 ไม่ใช่จำนวนบรรทัดที่ส่งครัว", async () => {
  // `sendRestaurantKitchenRound` ออกตั๋วเฉพาะร้านที่เปิด KITCHEN_WORKFLOW — ร้านอาหารที่ยังไม่
  // ใช้จอครัว (รับออร์เดอร์ด้วยกระดาษ) จึงไม่มีตั๋วสักใบ · ใบเสร็จที่บอกว่า "ตั๋วครัว N"
  // ในร้านแบบนั้นคือตัวเลขที่ตรวจสอบไม่ได้ ซึ่งเป็นสิ่งเดียวกับที่ทำให้คนเลิกเชื่อทั้งหน้าจอ
  await query(
    `INSERT INTO bms_store_capabilities (tenant_id, capability, enabled, source)
     VALUES ($1,'KITCHEN_WORKFLOW',FALSE,'MANUAL')
     ON CONFLICT (tenant_id, capability) DO UPDATE SET enabled = FALSE`,
    [tenantId]
  );
  try {
    const check = await openSentMemberCheck(tables[0].id);
    assert.equal(check.items.filter((item) => item.status === "SENT").length, 1,
      "บิลยังมีบรรทัดที่ส่งครัวแล้วจริง — ต่างกันแค่ว่าไม่มีตั๋ว");
    assert.equal(
      Number((await query<{ n: string }>(
        `SELECT COUNT(*)::text AS n FROM bms_restaurant_kitchen_tickets
          WHERE tenant_id = $1 AND check_id = $2`,
        [tenantId, check.id]
      )).rows[0].n),
      0
    );
    const result = await settleRestaurantCheck({
      tenantId, locationId, deviceId, shiftId: shiftB, checkId: check.id,
      actorUserId: cashierId,
      payments: [{ method: "CASH", amount: check.amountDue, cashTendered: check.amountDue }],
    });
    assert.equal(result.status, "SOLD");
    if (result.status !== "SOLD") return;
    assert.equal(result.kitchenTickets, 0);
  } finally {
    await query(
      `DELETE FROM bms_store_capabilities WHERE tenant_id = $1 AND capability = 'KITCHEN_WORKFLOW'`,
      [tenantId]
    );
  }
});

test("ปิดบิลโต๊ะโดยไม่ส่ง customerId ยังทำงานเดิมและไม่สร้างแต้ม", async () => {
  const check = await openSentMemberCheck(tables[0].id);
  const result = await settleRestaurantCheck({
    tenantId, locationId, deviceId, shiftId: shiftB, checkId: check.id,
    actorUserId: cashierId,
    payments: [{ method: "CASH", amount: check.amountDue, cashTendered: check.amountDue }],
  });
  assert.equal(result.status, "SOLD");
  if (result.status !== "SOLD") return;
  const order = (await query<{ customer_id: string | null; earned: string }>(
    `SELECT o.customer_id, COUNT(l.id)::text AS earned
       FROM bms_orders o
       LEFT JOIN bms_loyalty_ledger l
         ON l.tenant_id = o.tenant_id AND l.order_id = o.id AND l.kind = 'EARN'
      WHERE o.tenant_id = $1 AND o.id = $2
      GROUP BY o.id`,
    [tenantId, result.orderId]
  )).rows[0];
  assert.equal(order.customer_id, null);
  assert.equal(Number(order.earned), 0);
  assert.equal(result.pointsEarned, null);
});

test("⚠️ เมนูหลายไซซ์ที่ยังไม่มีแถวสต็อก ต้องขายไซซ์ที่เลือกได้จริง ไม่ใช่ไซซ์แรกตามตัวอักษร", async () => {
  // `upsertProduct` เขียน `bms_product_variants` แต่ **ไม่เคยสร้างแถว `bms_inventory`**
  // เมนูที่ร้านเพิ่งพิมพ์เข้าไปเองจึงมีไซซ์ในแคตตาล็อกโดยไม่มีแถวสต็อกสักไซซ์ —
  // ซึ่งเป็นเคสที่ตัวเลือกไซซ์บนกล่องเพิ่มเมนูมีไว้เพื่อ
  const sku = `FAKE-${TAG}-TOMYUM`;
  await query(
    `INSERT INTO bms_products (tenant_id, sku, name, price, active, vat_category)
     VALUES ($1,$2,$2,149,TRUE,'V')`, [tenantId, sku]
  );
  await query(
    `INSERT INTO bms_product_stock_policies (tenant_id, product_sku, stock_policy)
     VALUES ($1,$2,'NON_STOCK')`, [tenantId, sku]
  );
  // ⚠️ ไซซ์ที่เทสขอต้องไม่ใช่ min(code) ไม่งั้นเทสจะเขียวด้วยกิ่งที่ผิด: 'XL' เรียงหลัง 'S'
  // (รอบแรกใช้ 'L' ซึ่ง ASCII น้อยกว่า 'S' เทสจึงผ่านแม้ถอดกิ่งที่กำลังตรึงออกไปแล้ว)
  for (const [code, sortOrder, price] of [["S", 0, 149], ["XL", 1, 299]] as const) {
    await query(
      `INSERT INTO bms_product_variants (tenant_id, product_sku, code, sort_order)
       VALUES ($1,$2,$3,$4)`, [tenantId, sku, code, sortOrder]
    );
    await query(
      `INSERT INTO bms_product_packs
         (tenant_id, product_sku, size, pack_code, unit_name, base_qty, price, is_base, active)
       VALUES ($1,$2,$3,'BASE','ถ้วย',1,$4,TRUE,TRUE)`, [tenantId, sku, code, price]
    );
  }
  await declareSalesSurfaces(sku, ALL_SURFACES);

  const row = (await listRestaurantMenu(tenantId, locationId)).find((item) => item.sku === sku);
  assert.ok(row, "เมนูต้องขึ้นบนจอสั่งอาหาร");
  assert.deepEqual(row!.availableSizes.map((variant) => variant.size), ["S", "XL"],
    "ไซซ์บนจอมาจากแคตตาล็อก (9.51) ไม่ใช่ตารางสต็อก");
  assert.ok(row!.sellable, "NON_STOCK ขายได้แม้สต็อกของตัวเองเป็น 0 ตามดีไซน์ (9.52)");

  const hit = await resolvePosScan(tenantId, sku, {
    size: "XL", locationId, surface: "RESTAURANT_POS",
  });
  assert.equal(hit?.size, "XL", "ขอไซซ์ XL ต้องได้ XL — ตกไป min(code) = ขายไซซ์อื่นไม่ได้เลย");
  assert.equal(hit?.packPrice, 299, "ราคาต้องเป็นของไซซ์ที่ขอ");

  // add_item resolve ใหม่ด้วยเส้นทางเดียวกัน — บรรทัดในบิลต้องเป็นไซซ์ที่เลือก
  const free = (await listRestaurantFloor(tenantId, locationId)).tables
    .find((table) => table.status === "AVAILABLE");
  assert.ok(free, "ต้องมีโต๊ะว่างสำหรับเทสนี้");
  const check = await openRestaurantCheck({
    tenantId, locationId, deviceId, shiftId: shiftB, tableId: free!.id, guestCount: 1,
    actorUserId: cashierId,
  });
  assert.ok(check);
  await addRestaurantCheckItem({
    tenantId, locationId, checkId: check.id, actorUserId: cashierId, sku, size: "XL", packQty: 1,
  });
  const saved = (await getRestaurantCheck(tenantId, check.id))!;
  assert.equal(saved.items[0].size, "XL");
  assert.equal(saved.items[0].packPrice, 299);
  await cancelRestaurantCheck({
    tenantId, locationId, checkId: check.id, actorUserId: cashierId,
    reason: "ปิดหลังเทส", approvedByUserId: waiterId,
  });
});

/**
 * ⚠️ "หมดวันนี้" (9.55) ต้องเป็นด่านตอนรับออร์เดอร์ ไม่ใช่ตอนคิดยอดใหม่
 *
 * เคสจริง: ครัวทำผัดไทยจานสุดท้ายเสิร์ฟไปแล้ว แล้วกดว่าหมด · ลูกค้าโต๊ะนั้นสั่งน้ำเพิ่ม
 * ถ้า createOrderInTx ยังกรอง SKU ที่หมดออกจาก "ทุกบรรทัดบนบิล" การส่งครัวรอบใหม่จะล้ม
 * → version ค้างไม่เท่า reserved_version → **คิดเงินไม่ได้** และผัดไทยที่ส่งครัวไปแล้ว
 * ก็ลบไม่ได้ ทางออกเดียวคือ void ทั้งบิลที่ลูกค้ากินไปแล้ว
 */
test("⚠️ เมนูที่หมดหลังเสิร์ฟไปแล้วต้องไม่ทำให้โต๊ะสั่งเพิ่มและคิดเงินไม่ได้", async () => {
  const free = (await listRestaurantFloor(tenantId, locationId)).tables
    .find((table) => table.status === "AVAILABLE");
  assert.ok(free, "ต้องมีโต๊ะว่างสำหรับเทสนี้");
  const check = await openRestaurantCheck({
    tenantId, locationId, deviceId, shiftId: shiftB, tableId: free!.id, guestCount: 2,
    actorUserId: waiterId,
  });
  assert.ok(check);
  await addRestaurantCheckItem({
    tenantId, locationId, checkId: check.id, actorUserId: waiterId, sku: FOOD, packQty: 1,
  });
  const round1 = await sendRestaurantKitchenRound({
    tenantId, locationId, deviceId, shiftId: shiftB, checkId: check.id, actorUserId: waiterId,
  });
  assert.equal(round1.status, "SENT", "รอบแรกต้องส่งครัวได้ตามปกติ");

  // ครัวหมดหลังจากอาหารจานนั้นออกไปแล้ว
  await setMenuTemporarilyUnavailable({
    tenantId, locationId, productSku: FOOD, unavailable: true,
    actorUserId: waiterId, reason: "วัตถุดิบหมด",
  });

  try {
    // สั่งเมนูที่หมด "เพิ่ม" ต้องถูกปฏิเสธตั้งแต่ตอนเข้าบิล พร้อมเหตุผลที่อ่านรู้เรื่อง
    await assert.rejects(
      addRestaurantCheckItem({
        tenantId, locationId, checkId: check.id, actorUserId: waiterId, sku: FOOD, packQty: 1,
      }),
      /หมดวันนี้/,
      "เมนูที่หมดต้องเข้าบิลไม่ได้"
    );

    // ...แต่โต๊ะเดิมต้องยังสั่งของอื่น ส่งครัว และคิดเงินได้ทั้งที่บิลยังถือเมนูที่หมดอยู่
    await addRestaurantCheckItem({
      tenantId, locationId, checkId: check.id, actorUserId: waiterId, sku: DRINK, packQty: 1,
    });
    const round2 = await sendRestaurantKitchenRound({
      tenantId, locationId, deviceId, shiftId: shiftB, checkId: check.id, actorUserId: waiterId,
    });
    assert.equal(round2.status, "SENT",
      `รอบถัดไปต้องส่งครัวได้ ไม่ใช่ ${round2.status} — บิลที่เดินต่อไม่ได้คือโต๊ะที่จ่ายเงินไม่ได้`);

    const due = (await getRestaurantCheck(tenantId, check.id))!.amountDue;
    const paid = await settleRestaurantCheck({
      tenantId, locationId, deviceId, shiftId: shiftB, checkId: check.id, actorUserId: cashierId,
      payments: [{ method: "CASH", amount: due, cashTendered: due }],
    });
    assert.equal(paid.status, "SOLD", "โต๊ะต้องปิดบิลได้ตามปกติ");

    // ...และครึ่งที่ต้องไม่หายไปกับการแก้: ช่องทางที่ "รับออร์เดอร์ใหม่" ยังต้องถูกกันเหมือนเดิม
    const online = await createOrder({
      tenantId, channel: "web", locationId, fulfillmentType: "PICKUP",
      items: [{ sku: FOOD, size: SIZE, qty: 1 }],
    } as any);
    assert.equal(online.status, "SOLD_OUT_TODAY",
      `ออนไลน์ยังต้องถูกกันด้วย SOLD_OUT_TODAY ไม่ใช่ ${online.status}`);
  } finally {
    await setMenuTemporarilyUnavailable({
      tenantId, locationId, productSku: FOOD, unavailable: false, actorUserId: waiterId,
    });
  }
});

/**
 * ⚠️ trigger ของ 9.60 นับ "ออกจาก OPEN" ว่าเป็นการปิดบิล ซึ่งกิน CLOSING (การกดคิดเงินที่
 * ย้อนกลับได้ 9.48) เข้าไปด้วย · 9.62 แก้ให้หมดอายุเฉพาะสถานะปลายทาง เทสนี้เดินเส้นจริง:
 * คิดเงินด้วยยอดผิด (เรื่องปกติที่เคาน์เตอร์) แล้วคำขอของลูกค้าต้องยังอยู่ในคิว
 */
test("⚠️ คิดเงินพลาดหนึ่งครั้งต้องไม่ทำลายออร์เดอร์ QR ที่ลูกค้าส่งเข้ามา", async () => {
  const free = (await listRestaurantFloor(tenantId, locationId)).tables
    .find((table) => table.status === "AVAILABLE");
  assert.ok(free, "ต้องมีโต๊ะว่างสำหรับเทสนี้");
  const check = await openRestaurantCheck({
    tenantId, locationId, deviceId, shiftId: shiftB, tableId: free!.id, guestCount: 2,
    actorUserId: waiterId,
  });
  assert.ok(check);
  await addRestaurantCheckItem({
    tenantId, locationId, checkId: check.id, actorUserId: waiterId, sku: FOOD, packQty: 1,
  });
  assert.equal((await sendRestaurantKitchenRound({
    tenantId, locationId, deviceId, shiftId: shiftB, checkId: check.id, actorUserId: waiterId,
  })).status, "SENT");

  const { submissionId } = await seedQrSubmission(free!.id, check.id, DRINK);
  const status = async () => (await query<{ status: string }>(
    `SELECT status FROM bms_restaurant_qr_submissions WHERE id = $1`, [submissionId]
  )).rows[0].status;
  const liveSessions = async () => Number((await query<{ n: string }>(
    `SELECT COUNT(*)::text AS n FROM bms_restaurant_qr_sessions
      WHERE check_id = $1 AND revoked_at IS NULL`, [check.id]
  )).rows[0].n);

  assert.equal(await status(), "PENDING");
  assert.equal(await liveSessions(), 1);

  // ยอดไม่ตรง — บิลถูก claim เป็น CLOSING แล้วคืนกลับเป็น OPEN
  const mismatch = await settleRestaurantCheck({
    tenantId, locationId, deviceId, shiftId: shiftB, checkId: check.id, actorUserId: cashierId,
    payments: [{ method: "CASH", amount: 1, cashTendered: 1 }],
  });
  assert.equal(mismatch.status, "PAYMENT_MISMATCH", "เทสนี้ต้องเดินผ่านทางที่ CLOSING เกิดจริง");
  assert.equal((await getRestaurantCheck(tenantId, check.id))!.status, "OPEN",
    "บิลต้องกลับมาเปิดหลังคิดเงินไม่สำเร็จ");
  assert.equal(await status(), "PENDING",
    "คำขอที่ลูกค้าส่งเข้ามาต้องยังอยู่ในคิว — EXPIRED กู้ไม่ได้และหายจากกล่องขาเข้า");
  assert.equal(await liveSessions(), 1, "โทรศัพท์ลูกค้าต้องไม่ถูกตัดเพราะแคชเชียร์กดพลาด");

  // พนักงานรับออร์เดอร์นั้นแล้วคิดเงินจริง — ตอนบิลปิด ทุกอย่างต้องหมดอายุตามเจตนาเดิมของ 9.60
  const accepted = await acceptRestaurantQrSubmission({
    tenantId, locationId, deviceId, shiftId: shiftB, submissionId, actorUserId: cashierId,
  });
  assert.equal(accepted.status, "ACCEPTED");
  assert.ok(
    accepted.check!.items.some((item) => item.sku === DRINK && item.status === "SENT"),
    "รายการที่รับต้องเข้าบิลและถูกส่งครัวในทรานแซกชันเดียวกัน"
  );
  assert.equal(await status(), "ACCEPTED");

  // ลูกค้าสั่งอีกรอบระหว่างที่แคชเชียร์กำลังปิดบิล — รอบนี้ต้องหมดอายุตอนบิลปิดจริง
  const late = await seedQrSubmission(free!.id, check.id, DRINK);
  const due = (await getRestaurantCheck(tenantId, check.id))!.amountDue;
  assert.equal((await settleRestaurantCheck({
    tenantId, locationId, deviceId, shiftId: shiftB, checkId: check.id, actorUserId: cashierId,
    payments: [{ method: "CASH", amount: due, cashTendered: due }],
  })).status, "SOLD");
  assert.equal(await liveSessions(), 0, "ปิดบิลแล้วโทรศัพท์เก่าต้องสั่งต่อไม่ได้");
  assert.equal((await query<{ status: string }>(
    `SELECT status FROM bms_restaurant_qr_submissions WHERE id = $1`, [late.submissionId]
  )).rows[0].status, "EXPIRED",
    "เจตนาเดิมของ 9.60 ต้องยังอยู่: ปิดบิลแล้วคำขอที่ค้างต้องออกจากคิว");
  assert.equal(await status(), "ACCEPTED", "คำขอที่รับไปแล้วต้องไม่ถูกเขียนทับเป็น EXPIRED");
});

/** พนักงานกดรับคำขอ QR ของเมนูที่เพิ่งหมดต้องถูกปฏิเสธ ไม่ใช่ส่งงานให้ครัวที่ทำไม่ได้ */
test("รับออร์เดอร์ QR ของเมนูที่หมดวันนี้ไม่ได้ และคำขอยังคงรอให้ตัดสินใจ", async () => {
  const free = (await listRestaurantFloor(tenantId, locationId)).tables
    .find((table) => table.status === "AVAILABLE");
  assert.ok(free, "ต้องมีโต๊ะว่างสำหรับเทสนี้");
  const check = await openRestaurantCheck({
    tenantId, locationId, deviceId, shiftId: shiftB, tableId: free!.id, guestCount: 1,
    actorUserId: waiterId,
  });
  assert.ok(check);
  const { submissionId } = await seedQrSubmission(free!.id, check.id, FOOD);
  await setMenuTemporarilyUnavailable({
    tenantId, locationId, productSku: FOOD, unavailable: true, actorUserId: waiterId,
  });
  try {
    await assert.rejects(acceptRestaurantQrSubmission({
      tenantId, locationId, deviceId, shiftId: shiftB, submissionId, actorUserId: cashierId,
    }), /หมดวันนี้/);
    assert.equal((await query<{ status: string }>(
      `SELECT status FROM bms_restaurant_qr_submissions WHERE id = $1`, [submissionId]
    )).rows[0].status, "PENDING", "คำขอต้องยังรออยู่ ไม่ใช่ถูกกลืนไป");
    assert.equal((await getRestaurantCheck(tenantId, check.id))!.items.length, 0,
      "ต้องไม่มีบรรทัดไหนหลุดเข้าบิลจากการรับที่ล้ม");
  } finally {
    await setMenuTemporarilyUnavailable({
      tenantId, locationId, productSku: FOOD, unavailable: false, actorUserId: waiterId,
    });
    await cancelRestaurantCheck({
      tenantId, locationId, checkId: check.id, actorUserId: cashierId, reason: "ปิดหลังเทส",
    });
  }
});

// ---------------------------------------------------------------------------
// 9.63 — แยกบิล / รวมบิล
//
// ทั้งสองอย่างย้าย "บรรทัดที่ลูกค้ากินไปแล้ว" ข้ามบิล ซึ่งแปลว่ามันแตะสามอย่างพร้อมกัน:
// ยอดที่ต้องจ่าย, สต็อกที่จองไว้, และตั๋วที่ครัวถืออยู่ · เทสชุดนี้จึงตรึงทั้งสามเสมอ ไม่ใช่
// แค่ "ย้ายแถวสำเร็จ" เพราะการย้ายที่ทำให้ของถูกจองสองรอบหรือครัวยกอาหารผิดโต๊ะ
// จะดูเหมือนสำเร็จทุกประการจนกว่าจะมีคนไปนับของจริงตอนปิดร้าน
// ---------------------------------------------------------------------------

/** โต๊ะของชุดแยกบิล/รวมบิลโดยเฉพาะ — ผังเริ่มต้นในชุดนี้มีแค่ 4 โต๊ะและถูกใช้หมดแล้ว */
async function makeSplitTable(code: string) {
  const areaId = (await query<{ id: string }>(
    `SELECT id FROM bms_restaurant_areas WHERE tenant_id = $1 AND location_id = $2 LIMIT 1`,
    [tenantId, locationId]
  )).rows[0].id;
  return (await query<{ id: string; code: string }>(
    `INSERT INTO bms_restaurant_tables (tenant_id, location_id, area_id, code, name, seats, sort_order)
     VALUES ($1,$2,$3,$4,$4,4,90) RETURNING id, code`,
    [tenantId, locationId, areaId, code]
  )).rows[0];
}

let splitTable: { id: string; code: string };
let splitSourceId = "";
let splitTargetId = "";

test("แยกบิล: ยอด สต็อกที่จอง และตั๋วครัว ต้องย้ายตามบรรทัดไปบิลใหม่ของโต๊ะเดิม", async () => {
  splitTable = await makeSplitTable(`T-SPLIT-${Date.now()}`);
  const reservedBefore = {
    food: Number((await stock(FOOD)).reserved_stock),
    drink: Number((await stock(DRINK)).reserved_stock),
  };
  const check = await openRestaurantCheck({
    tenantId, locationId, deviceId, shiftId: shiftB,
    tableId: splitTable.id, guestCount: 4, actorUserId: cashierId,
  });
  splitSourceId = check!.id;
  for (const sku of [FOOD, DRINK]) {
    await addRestaurantCheckItem({
      tenantId, locationId, checkId: splitSourceId, actorUserId: cashierId,
      sku, size: SIZE, packQty: 1,
    });
  }
  assert.equal((await sendRestaurantKitchenRound({
    tenantId, locationId, deviceId, shiftId: shiftB, checkId: splitSourceId, actorUserId: cashierId,
  })).status, "SENT");
  const beforeSplit = (await getRestaurantCheck(tenantId, splitSourceId))!;
  assert.equal(beforeSplit.amountDue, 75, "ผัดไทย 60 + น้ำ 15");
  const drinkLine = beforeSplit.items.find((item) => item.sku === DRINK)!;

  const result = await splitRestaurantCheck({
    tenantId, locationId, deviceId, shiftId: shiftB, checkId: splitSourceId,
    itemIds: [drinkLine.id], actorUserId: cashierId,
  });
  splitTargetId = result.target!.id;

  // 1. ยอดถูกคิดใหม่ทั้งสองใบจากออร์เดอร์จริง ไม่ใช่การลบราคาบรรทัดออกจากยอดเดิม
  assert.equal(result.source!.amountDue, 60);
  assert.equal(result.target!.amountDue, 15);
  assert.equal(result.target!.splitGroupNo, 2, "บิลใหม่เป็นใบที่สองของโต๊ะเดิม");
  assert.equal(result.target!.splitFromCheckId, splitSourceId);
  assert.equal(result.target!.tableId, splitTable.id, "แยกบิลอยู่ที่โต๊ะเดิม ไม่ใช่การย้ายโต๊ะ");

  // 2. ของที่จองไว้ต้องเท่าเดิมทั้งก้อน — ย้ายเจ้าของ ไม่ใช่จองเพิ่มหรือปล่อยทิ้ง
  assert.equal(Number((await stock(FOOD)).reserved_stock), reservedBefore.food + 1);
  assert.equal(Number((await stock(DRINK)).reserved_stock), reservedBefore.drink + 1);

  // 3. ตั๋วครัวของน้ำต้องตามไปบิลใหม่ ไม่งั้นกระดานครัวบอกโต๊ะ/บิลผิดให้คนยกอาหาร
  const ticketCheck = (await query<{ check_id: string }>(
    `SELECT check_id FROM bms_restaurant_kitchen_tickets
      WHERE tenant_id = $1 AND check_item_id = $2`,
    [tenantId, drinkLine.id]
  )).rows[0];
  assert.equal(ticketCheck.check_id, splitTargetId);

  // 4. ผังโต๊ะต้องไม่โผล่โต๊ะซ้ำ และบิลหลักยังเป็นใบเดิม
  const floor = await listRestaurantFloor(tenantId, locationId);
  const row = floor.tables.filter((t) => t.id === splitTable.id);
  assert.equal(row.length, 1, "โต๊ะที่แยกบิลต้องมีแถวเดียวบนผัง");
  assert.equal(row[0].checks.length, 2);
  assert.equal(row[0].check?.id, splitSourceId, "บิลหลัก = เลขน้อยสุดที่ยังเปิดอยู่");
  assert.deepEqual(row[0].checks.map((c) => c.splitGroupNo), [1, 2]);
});

test("แยกบิลแล้วสองใบเก็บเงินแยกกันได้จริง และโต๊ะว่างเมื่อจ่ายครบทุกใบ", async () => {
  const paidTarget = await settleRestaurantCheck({
    tenantId, locationId, deviceId, shiftId: shiftB, checkId: splitTargetId,
    actorUserId: cashierId, payments: [{ method: "CASH", amount: 15 }],
  });
  assert.equal(paidTarget.status, "SOLD");
  // โต๊ะยังไม่ว่าง เพราะบิลหลักยังเปิดอยู่
  const midway = (await listRestaurantFloor(tenantId, locationId)).tables
    .find((t) => t.id === splitTable.id)!;
  assert.equal(midway.status, "OCCUPIED");
  assert.equal(midway.checks.length, 1);
  assert.equal(midway.check?.id, splitSourceId);

  const paidSource = await settleRestaurantCheck({
    tenantId, locationId, deviceId, shiftId: shiftB, checkId: splitSourceId,
    actorUserId: cashierId, payments: [{ method: "CASH", amount: 60 }],
  });
  assert.equal(paidSource.status, "SOLD");
  assert.notEqual(paidSource.orderId, paidTarget.orderId, "สองใบต้องเป็นคนละออร์เดอร์");
  const done = (await listRestaurantFloor(tenantId, locationId)).tables
    .find((t) => t.id === splitTable.id)!;
  assert.equal(done.status, "AVAILABLE");
  assert.equal(done.checks.length, 0);
});

test("โต๊ะที่ยังมีบิลแยกค้างอยู่ รับลูกค้ากลุ่มอื่นไม่ได้ ทั้งเปิดใหม่และย้ายเข้า", async () => {
  const busy = await makeSplitTable(`T-SPLIT-BUSY-${Date.now()}`), other = await makeSplitTable(`T-SPLIT-OTHER-${Date.now()}`);
  const open = (tableId: string) => openRestaurantCheck({
    tenantId, locationId, deviceId, shiftId: shiftB, tableId, guestCount: 2, actorUserId: cashierId,
  });
  const move = (checkId: string, targetTableId: string) =>
    moveRestaurantCheck({ tenantId, locationId, checkId, targetTableId, actorUserId: cashierId });
  const cancel = (checkId: string) =>
    cancelRestaurantCheck({ tenantId, locationId, checkId, actorUserId: cashierId, reason: "ปิดหลังเทส" });
  const first = (await open(busy.id))!;
  for (const sku of [FOOD, DRINK]) await addRestaurantCheckItem({
    tenantId, locationId, checkId: first.id, actorUserId: cashierId, sku, size: SIZE, packQty: 1,
  });
  const line = (await getRestaurantCheck(tenantId, first.id))!.items[0].id;
  const second = (await splitRestaurantCheck({
    tenantId, locationId, deviceId, shiftId: shiftB, checkId: first.id, itemIds: [line], actorUserId: cashierId,
  })).target!;
  await cancel(first.id); // ช่องที่ 1 ว่าง แต่กลุ่มเดิมยังนั่งอยู่กับบิลใบที่สอง

  await assert.rejects(open(busy.id), /มีบิลเปิดอยู่แล้ว/);
  const stranger = (await open(other.id))!;
  await assert.rejects(move(stranger.id, busy.id), /มีบิลเปิดอยู่แล้ว/);
  await assert.rejects(move(second.id, other.id), /มีบิลเปิดอยู่แล้ว/, "ใบที่สองก็ห้ามไปนั่งทับกลุ่มอื่น");
  await cancel(stranger.id);

  // กลุ่มเดียวกันที่แยกบิลไว้ ยังย้ายตามกันไปโต๊ะใหม่ได้ครบทุกใบ
  await addRestaurantCheckItem({
    tenantId, locationId, checkId: second.id, actorUserId: cashierId, sku: DRINK, size: SIZE, packQty: 1,
  });
  const third = (await splitRestaurantCheck({
    tenantId, locationId, deviceId, shiftId: shiftB, checkId: second.id,
    itemIds: [(await getRestaurantCheck(tenantId, second.id))!.items[0].id], actorUserId: cashierId,
  })).target!;
  await move(second.id, other.id);
  assert.equal((await move(third.id, other.id))?.tableId, other.id);
  const race = await Promise.allSettled([open(busy.id), open(busy.id)]);
  assert.equal(race.filter((item) => item.status === "fulfilled").length, 1, "เปิดพร้อมกันได้ใบเดียว");
  const winner = race.find((item) => item.status === "fulfilled") as PromiseFulfilledResult<any>;
  for (const id of [second.id, third.id, winner.value.id]) await cancel(id);
});

test("a guest ordering by QR while staff move the table never deadlocks", async () => {
  const table = await makeSplitTable(`T-QR-LOCK-${Date.now()}`);
  const check = (await openRestaurantCheck({
    tenantId, locationId, deviceId, shiftId: shiftB, tableId: table.id, guestCount: 2, actorUserId: cashierId,
  }))!;
  const publicToken = (await issueRestaurantTableQr({ tenantId, tableId: table.id, actorUserId: cashierId })).token;
  const opened = await openRestaurantQrSession(publicToken) as { sessionToken?: string };
  // The table move, one step at a time: it holds the check, then revokes that check's QR sessions.
  const mover = await getClient();
  try {
    await beginTenantTx(mover, tenantId);
    await mover.query("SELECT 1 FROM bms_restaurant_checks WHERE tenant_id=$1 AND id=$2 FOR UPDATE", [tenantId, check.id]);
    const order = submitRestaurantQrOrder({ sessionToken: opened.sessionToken, publicToken,
      idempotencyKey: `qr-lock-${check.id}`, items: [{ sku: FOOD, size: SIZE, packQty: 1 }] })
      .then((value) => ({ value, error: null }), (error) => ({ value: null, error }));
    let waiting = false;
    for (let i = 0; i < 100 && !waiting; i += 1) {
      waiting = ((await query(`SELECT 1 FROM pg_stat_activity WHERE datname = current_database()
        AND wait_event_type = 'Lock' AND query LIKE '%bms_restaurant_checks%'`)).rowCount ?? 0) > 0;
      if (!waiting) await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.ok(waiting, "the guest's order must be waiting for the check");
    await mover.query(`UPDATE bms_restaurant_qr_sessions SET revoked_at = now()
      WHERE tenant_id=$1 AND check_id=$2 AND revoked_at IS NULL`, [tenantId, check.id]);
    await mover.query("COMMIT");
    const result = await order;
    assert.match(String(result.error?.message), /บิลโต๊ะปิดแล้ว/, "the revoked session must rescan, not fail with a server error");
  } finally {
    await mover.query("ROLLBACK").catch(() => undefined);
    mover.release();
  }
  await cancelRestaurantCheck({ tenantId, locationId, checkId: check.id, actorUserId: cashierId, reason: "ปิดหลังเทส" });
});

test("แยกบิลต้องเหลืออย่างน้อยหนึ่งรายการไว้ที่ใบเดิม และย้ายของที่ไม่ได้อยู่ในบิลไม่ได้", async () => {
  const table = await makeSplitTable(`T-SPLIT-GUARD-${Date.now()}`);
  const check = await openRestaurantCheck({
    tenantId, locationId, deviceId, shiftId: shiftB,
    tableId: table.id, guestCount: 2, actorUserId: cashierId,
  });
  await addRestaurantCheckItem({
    tenantId, locationId, checkId: check!.id, actorUserId: cashierId,
    sku: DRINK, size: SIZE, packQty: 1,
  });
  const only = (await getRestaurantCheck(tenantId, check!.id))!.items[0];

  await assert.rejects(
    () => splitRestaurantCheck({
      tenantId, locationId, deviceId, shiftId: shiftB, checkId: check!.id,
      itemIds: [only.id], actorUserId: cashierId,
    }),
    /เหลืออย่างน้อยหนึ่งรายการ/
  );
  await assert.rejects(
    () => splitRestaurantCheck({
      tenantId, locationId, deviceId, shiftId: shiftB, checkId: check!.id,
      itemIds: ["00000000-0000-4000-8000-000000000000"], actorUserId: cashierId,
    }),
    /ไม่อยู่ในบิลนี้/
  );
  // ล้มแล้วต้องไม่ทิ้งบิลใบที่สองไว้บนโต๊ะ
  assert.equal(
    (await listRestaurantFloor(tenantId, locationId)).tables.find((t) => t.id === table.id)!.checks.length,
    1
  );
  await cancelRestaurantCheck({
    tenantId, locationId, checkId: check!.id, actorUserId: cashierId, reason: "ปิดหลังเทส",
  });
});

test("รวมบิล: ทุกบรรทัดย้ายไปใบปลายทาง ต้นทางปิดเป็น MERGED ไม่ใช่ CANCELLED และไม่ต้องมีผู้อนุมัติ", async () => {
  const tableA = await makeSplitTable(`T-MERGE-A-${Date.now()}`);
  const tableB = await makeSplitTable(`T-MERGE-B-${Date.now()}`);
  const reservedBefore = Number((await stock(FOOD)).reserved_stock);

  const target = await openRestaurantCheck({
    tenantId, locationId, deviceId, shiftId: shiftB,
    tableId: tableA.id, guestCount: 2, actorUserId: cashierId,
  });
  const source = await openRestaurantCheck({
    tenantId, locationId, deviceId, shiftId: shiftB,
    tableId: tableB.id, guestCount: 2, actorUserId: cashierId,
  });
  for (const checkId of [target!.id, source!.id]) {
    await addRestaurantCheckItem({
      tenantId, locationId, checkId, actorUserId: cashierId, sku: FOOD, size: SIZE, packQty: 1,
    });
    assert.equal((await sendRestaurantKitchenRound({
      tenantId, locationId, deviceId, shiftId: shiftB, checkId, actorUserId: cashierId,
    })).status, "SENT");
  }
  const sourceOrderId = (await query<{ id: string }>(
    `SELECT current_order_id AS id FROM bms_restaurant_checks WHERE tenant_id = $1 AND id = $2`,
    [tenantId, source!.id]
  )).rows[0].id;
  const sourceItemId = (await getRestaurantCheck(tenantId, source!.id))!.items[0].id;

  // ไม่ส่ง approvedBy อะไรเลย — การรวมบิลไม่ใช่ void จึงต้องผ่านได้ด้วยคนคนเดียว
  const merged = await mergeRestaurantChecks({
    tenantId, locationId, deviceId, shiftId: shiftB,
    sourceCheckId: source!.id, targetCheckId: target!.id, actorUserId: cashierId,
  });
  assert.equal(merged.status, "MERGED");
  assert.equal(merged.movedItems, 1);
  assert.equal(merged.check!.amountDue, 120, "สองจานมารวมอยู่ใบเดียว");

  const closed = (await query<{ status: string; merged_into_check_id: string | null; closed_at: string | null }>(
    `SELECT status, merged_into_check_id, closed_at::text FROM bms_restaurant_checks
      WHERE tenant_id = $1 AND id = $2`,
    [tenantId, source!.id]
  )).rows[0];
  assert.equal(closed.status, "MERGED", "ต้นทางต้องไม่ถูกนับเป็นบิลที่ถูกยกเลิก");
  assert.equal(closed.merged_into_check_id, target!.id);
  assert.ok(closed.closed_at, "สถานะปลายทางต้องมี closed_at เสมอ");

  // ใบจองของต้นทางถูกคืน ปลายทางจองรวม — ของที่จองทั้งก้อนเท่าเดิม ไม่ใช่จองซ้ำสองใบ
  assert.equal(
    (await query<{ status: string }>(`SELECT status FROM bms_orders WHERE tenant_id = $1 AND id = $2`,
      [tenantId, sourceOrderId])).rows[0].status,
    "CANCELLED"
  );
  assert.equal(Number((await stock(FOOD)).reserved_stock), reservedBefore + 2);

  // ตั๋วครัวของโต๊ะต้นทางต้องตามไปบิลปลายทาง
  assert.equal(
    (await query<{ check_id: string }>(
      `SELECT check_id FROM bms_restaurant_kitchen_tickets
        WHERE tenant_id = $1 AND check_item_id = $2`, [tenantId, sourceItemId])).rows[0].check_id,
    target!.id
  );
  // เลขรอบต้องเรียงใหม่เป็นของบิลปลายทาง ไม่ใช่ "รอบ 1" ซ้ำสองกลุ่มบนบิลเดียว
  const rounds = (await getRestaurantCheck(tenantId, target!.id))!.items
    .filter((item) => item.status === "SENT").map((item) => item.roundNo);
  assert.deepEqual([...rounds].sort(), [1, 2]);

  // โต๊ะต้นทางว่างทันที ปลายทางยังมีบิลเดียว
  const floor = await listRestaurantFloor(tenantId, locationId);
  assert.equal(floor.tables.find((t) => t.id === tableB.id)!.status, "AVAILABLE");
  assert.equal(floor.tables.find((t) => t.id === tableA.id)!.checks.length, 1);

  await cancelRestaurantCheck({
    tenantId, locationId, checkId: target!.id, actorUserId: cashierId,
    reason: "ปิดหลังเทส", approvedByUserId: waiterId,
  });
});

test("รวมบิลแล้ว QR ของโต๊ะต้นทางต้องหมดอายุเหมือนบิลที่ปิดจริง", async () => {
  const tableA = await makeSplitTable(`T-MERGE-QR-A-${Date.now()}`);
  const tableB = await makeSplitTable(`T-MERGE-QR-B-${Date.now()}`);
  const target = await openRestaurantCheck({
    tenantId, locationId, deviceId, shiftId: shiftB,
    tableId: tableA.id, guestCount: 2, actorUserId: cashierId,
  });
  const source = await openRestaurantCheck({
    tenantId, locationId, deviceId, shiftId: shiftB,
    tableId: tableB.id, guestCount: 2, actorUserId: cashierId,
  });
  await addRestaurantCheckItem({
    tenantId, locationId, checkId: source!.id, actorUserId: cashierId,
    sku: DRINK, size: SIZE, packQty: 1,
  });
  const seeded = await seedQrSubmission(tableB.id, source!.id, DRINK);

  await mergeRestaurantChecks({
    tenantId, locationId, deviceId, shiftId: shiftB,
    sourceCheckId: source!.id, targetCheckId: target!.id, actorUserId: cashierId,
  });

  assert.equal(
    (await query<{ status: string }>(
      `SELECT status FROM bms_restaurant_qr_submissions WHERE tenant_id = $1 AND id = $2`,
      [tenantId, seeded.submissionId])).rows[0].status,
    "EXPIRED",
    "คำขอที่ยังไม่ได้ตรวจของบิลที่ถูกรวมไปแล้วต้องออกจากคิว"
  );
  assert.ok(
    (await query<{ revoked_at: string | null }>(
      `SELECT revoked_at::text FROM bms_restaurant_qr_sessions WHERE tenant_id = $1 AND id = $2`,
      [tenantId, seeded.sessionId])).rows[0].revoked_at,
    "โทรศัพท์ที่โต๊ะต้นทางต้องยิงเข้าบิลที่ปิดไปแล้วไม่ได้อีก"
  );
  await cancelRestaurantCheck({
    tenantId, locationId, checkId: target!.id, actorUserId: cashierId, reason: "ปิดหลังเทส",
  });
});

test("⚠️ แยกบิล/รวมบิลของเมนูที่เหลือชิ้นสุดท้าย ต้องไม่ล้มเพราะแย่งของกับใบจองของตัวเอง", async () => {
  // ของถูกยกไปเสิร์ฟบนโต๊ะแล้ว การย้ายว่า "ใครจ่าย" จึงต้องไม่ต้องใช้สต็อกเพิ่มอีกชิ้น ·
  // ถ้าคิดยอดใบปลายทาง **ก่อน** คืนใบจองของใบต้นทาง สองใบจะแย่งของก้อนเดียวกัน แล้ว
  // การแยกบิลจะล้มด้วย OUT_OF_STOCK เฉพาะเมนูที่ใกล้หมด — ซึ่งเป็นเมนูที่ร้านขายดีที่สุด
  const SCARCE = `FAKE-${TAG}-LASTONE`;
  await query(
    `INSERT INTO bms_products (tenant_id, sku, name, price, active, vat_category)
     VALUES ($1,$2,$2,90,TRUE,'V')`, [tenantId, SCARCE]
  );
  await query(
    `INSERT INTO bms_inventory (tenant_id, location_id, product_sku, size, current_stock, reserved_stock)
     VALUES ($1,$2,$3,$4,1,0)`, [tenantId, locationId, SCARCE, SIZE]
  );
  await declareSalesSurfaces(SCARCE, ALL_SURFACES);

  const table = await makeSplitTable(`T-SCARCE-${Date.now()}`);
  const check = await openRestaurantCheck({
    tenantId, locationId, deviceId, shiftId: shiftB,
    tableId: table.id, guestCount: 2, actorUserId: cashierId,
  });
  for (const sku of [SCARCE, DRINK]) {
    await addRestaurantCheckItem({
      tenantId, locationId, checkId: check!.id, actorUserId: cashierId, sku, size: SIZE, packQty: 1,
    });
  }
  assert.equal((await sendRestaurantKitchenRound({
    tenantId, locationId, deviceId, shiftId: shiftB, checkId: check!.id, actorUserId: cashierId,
  })).status, "SENT");
  assert.equal(Number((await stock(SCARCE)).reserved_stock), 1, "ชิ้นสุดท้ายถูกจองไปแล้ว");

  const scarceLine = (await getRestaurantCheck(tenantId, check!.id))!
    .items.find((item) => item.sku === SCARCE)!;
  const split = await splitRestaurantCheck({
    tenantId, locationId, deviceId, shiftId: shiftB, checkId: check!.id,
    itemIds: [scarceLine.id], actorUserId: cashierId,
  });
  assert.equal(split.target!.amountDue, 90);
  assert.equal(Number((await stock(SCARCE)).reserved_stock), 1, "ยังจองชิ้นเดียวเท่าเดิม ไม่ใช่สองชิ้น");

  // รวมกลับเข้าใบเดิมก็ต้องผ่านด้วยเหตุผลเดียวกัน (ปลายทางจะถือของชิ้นเดียวกันนั้น)
  const merged = await mergeRestaurantChecks({
    tenantId, locationId, deviceId, shiftId: shiftB,
    sourceCheckId: split.target!.id, targetCheckId: check!.id, actorUserId: cashierId,
  });
  assert.equal(merged.check!.amountDue, 105, "90 + 15 กลับมาอยู่ใบเดียว");
  assert.equal(Number((await stock(SCARCE)).reserved_stock), 1);

  await cancelRestaurantCheck({
    tenantId, locationId, checkId: check!.id, actorUserId: cashierId,
    reason: "ปิดหลังเทส", approvedByUserId: waiterId,
  });
});

test("รวมบิลเข้าตัวเอง หรือรวมกับบิลที่ปิดไปแล้ว ต้องถูกปฏิเสธ", async () => {
  const table = await makeSplitTable(`T-MERGE-GUARD-${Date.now()}`);
  const open = await openRestaurantCheck({
    tenantId, locationId, deviceId, shiftId: shiftB,
    tableId: table.id, guestCount: 1, actorUserId: cashierId,
  });
  await assert.rejects(
    () => mergeRestaurantChecks({
      tenantId, locationId, deviceId, shiftId: shiftB,
      sourceCheckId: open!.id, targetCheckId: open!.id, actorUserId: cashierId,
    }),
    /ไม่ใช่บิลเดียวกัน/
  );
  await assert.rejects(
    () => mergeRestaurantChecks({
      tenantId, locationId, deviceId, shiftId: shiftB,
      sourceCheckId: open!.id, targetCheckId: paidCheckId, actorUserId: cashierId,
    }),
    /บิลที่เปิดอยู่/
  );
  await cancelRestaurantCheck({
    tenantId, locationId, checkId: open!.id, actorUserId: cashierId, reason: "ปิดหลังเทส",
  });
});

// ---------------------------------------------------------------------------
// 9.64 — บัตรคิวหน้าร้าน + จองโต๊ะ
//
// สิ่งที่ตรึงไว้คือ **จุดที่คิวต่อกับของจริง** ไม่ใช่การเขียนแถวสำเร็จ: พาไปนั่งต้องเปิดบิล
// จริงในทรานแซกชันเดียวกัน และเมื่อเปิดบิลไม่ได้ คิวต้องยังรออยู่บนกระดานเหมือนไม่มีอะไรเกิด
// (คิวที่หายไปพร้อมกับบิลที่ไม่เกิด = ลูกค้าที่ยืนรออยู่แต่ไม่มีใครเห็น)
// ---------------------------------------------------------------------------

let queueTable: { id: string; code: string };

test("บัตรคิว: เลขคิวเดินต่อในวันบริการเดียวกัน และการจองไม่ได้เลขคิว", async () => {
  const first = await addRestaurantWaitlistEntry({
    tenantId, locationId, actorUserId: cashierId, kind: "WALK_IN", partySize: 2, guestName: "ก",
  });
  const second = await addRestaurantWaitlistEntry({
    tenantId, locationId, actorUserId: cashierId, kind: "WALK_IN", partySize: 4,
  });
  assert.equal(second!.queueNo, (first!.queueNo ?? 0) + 1);
  assert.equal(second!.status, "WAITING");
  assert.equal(second!.serviceDate, first!.serviceDate);

  const booked = await addRestaurantWaitlistEntry({
    tenantId, locationId, actorUserId: cashierId, kind: "RESERVATION", partySize: 6,
    guestName: "คุณจอง", guestPhone: "0800000009",
    reservedFor: new Date(Date.now() + 3_600_000).toISOString(),
  });
  assert.equal(booked!.queueNo, null, "การจองไม่ใช่คิวเดินเข้า จึงไม่กินเลขคิว");
  assert.ok(booked!.reservedFor);

  await assert.rejects(
    () => addRestaurantWaitlistEntry({
      tenantId, locationId, actorUserId: cashierId, kind: "RESERVATION", partySize: 2,
    }),
    /วันเวลาที่จอง/
  );

  const board = await listRestaurantWaitlist(tenantId, locationId);
  assert.equal(board.waitingCount, 3);
  assert.equal(board.waitingGuests, 12, "กระดานต้องบอกจำนวนคน ไม่ใช่จำนวนคิว");
});

test("ฐานข้อมูลบังคับรูปทรงของคิว: WALK_IN ต้องมีเลขคิว และ SEATED ต้องมีบิล", async () => {
  await assert.rejects(
    () => query(
      `INSERT INTO bms_restaurant_waitlist
         (tenant_id, location_id, kind, service_date, party_size, created_by)
       VALUES ($1,$2,'WALK_IN',current_date,2,$3)`,
      [tenantId, locationId, cashierId]
    ),
    (error: any) => error?.code === "23514"
  );
  await assert.rejects(
    () => query(
      `INSERT INTO bms_restaurant_waitlist
         (tenant_id, location_id, kind, service_date, queue_no, party_size, created_by,
          status, seated_at, closed_at)
       VALUES ($1,$2,'WALK_IN',current_date,9001,2,$3,'SEATED',now(),now())`,
      [tenantId, locationId, cashierId]
    ),
    (error: any) => error?.code === "23514"
  );
});

test("เรียกคิวแล้วไม่มา กับลูกค้ายกเลิกเอง ต้องเป็นคนละสถานะ", async () => {
  const entry = await addRestaurantWaitlistEntry({
    tenantId, locationId, actorUserId: cashierId, kind: "WALK_IN", partySize: 2,
  });
  const called = await callRestaurantWaitlistEntry({
    tenantId, locationId, entryId: entry!.id, actorUserId: cashierId,
  });
  assert.equal(called!.status, "CALLED");
  assert.ok(called!.calledAt);
  await assert.rejects(
    () => callRestaurantWaitlistEntry({
      tenantId, locationId, entryId: entry!.id, actorUserId: cashierId,
    }),
    /คิวที่ยังรออยู่/
  );

  const noShow = await closeRestaurantWaitlistEntry({
    tenantId, locationId, entryId: entry!.id, actorUserId: cashierId,
    status: "NO_SHOW", reason: "เรียกสามรอบ",
  });
  assert.equal(noShow!.status, "NO_SHOW");
  assert.ok(noShow!.closedAt);
  assert.match(noShow!.note ?? "", /เรียกสามรอบ/);

  const other = await addRestaurantWaitlistEntry({
    tenantId, locationId, actorUserId: cashierId, kind: "WALK_IN", partySize: 2,
  });
  assert.equal((await closeRestaurantWaitlistEntry({
    tenantId, locationId, entryId: other!.id, actorUserId: cashierId, status: "CANCELLED",
  }))!.status, "CANCELLED");
  await assert.rejects(
    () => closeRestaurantWaitlistEntry({
      tenantId, locationId, entryId: other!.id, actorUserId: cashierId, status: "CANCELLED",
    }),
    /ปิดไปแล้ว/
  );
});

test("พาคิวไปนั่งต้องเปิดบิลจริงและผูกกลับมาที่คิวในทรานแซกชันเดียว", async () => {
  queueTable = await makeSplitTable(`T-QUEUE-${Date.now()}`);
  const entry = await addRestaurantWaitlistEntry({
    tenantId, locationId, actorUserId: cashierId, kind: "WALK_IN", partySize: 5,
    guestName: "โต๊ะห้าคน",
  });
  const seated = await seatRestaurantWaitlistEntry({
    tenantId, locationId, deviceId, shiftId: shiftB,
    entryId: entry!.id, tableId: queueTable.id, actorUserId: cashierId,
  });
  assert.equal(seated.status, "SEATED");
  assert.equal(seated.entry!.status, "SEATED");
  assert.equal(seated.entry!.seatedTableId, queueTable.id);
  assert.equal(seated.entry!.checkId, seated.check!.id);
  assert.ok(seated.entry!.seatedAt && seated.entry!.closedAt);
  // จำนวนลูกค้าของบิลมาจากขนาดปาร์ตี้ที่จดไว้ตอนรับคิว ไม่ต้องถามซ้ำตอนโต๊ะว่างพอดี
  assert.equal(seated.check!.guestCount, 5);
  assert.equal(
    (await listRestaurantFloor(tenantId, locationId)).tables.find((t) => t.id === queueTable.id)!.status,
    "OCCUPIED"
  );
  // คิวที่ได้โต๊ะแล้วต้องออกจากยอด "กำลังรอ" ทันที
  assert.equal(
    (await listRestaurantWaitlist(tenantId, locationId)).entries
      .find((row) => row.id === entry!.id)!.status,
    "SEATED"
  );
  // กดพาไปนั่งซ้ำ (แตะสองครั้งเพราะจอไม่ตอบสนอง) ต้องไม่เปิดบิลใบที่สองให้คิวเดิม
  await assert.rejects(
    () => seatRestaurantWaitlistEntry({
      tenantId, locationId, deviceId, shiftId: shiftB,
      entryId: entry!.id, tableId: queueTable.id, actorUserId: cashierId,
    }),
    /ปิดไปแล้วหรือได้โต๊ะไปแล้ว/
  );
});

test("⚠️ พาไปนั่งโต๊ะที่มีบิลอยู่แล้วต้องล้มทั้งก้อน — คิวยังรออยู่ ไม่ใช่หายไปพร้อมบิลที่ไม่เกิด", async () => {
  const entry = await addRestaurantWaitlistEntry({
    tenantId, locationId, actorUserId: cashierId, kind: "WALK_IN", partySize: 2,
  });
  await assert.rejects(
    () => seatRestaurantWaitlistEntry({
      tenantId, locationId, deviceId, shiftId: shiftB,
      entryId: entry!.id, tableId: queueTable.id, actorUserId: cashierId,
    }),
    /มีบิลเปิดอยู่แล้ว/
  );
  const after = await getRestaurantWaitlistEntry(tenantId, entry!.id);
  assert.equal(after!.status, "WAITING", "คิวต้องยังรออยู่เหมือนไม่มีอะไรเกิดขึ้น");
  assert.equal(after!.checkId, null);
  assert.equal(after!.seatedTableId, null);

  // ปิดบิลของโต๊ะนั้นแล้วพาไปนั่งได้จริง
  const occupying = (await listRestaurantFloor(tenantId, locationId)).tables
    .find((t) => t.id === queueTable.id)!.check!.id;
  await cancelRestaurantCheck({
    tenantId, locationId, checkId: occupying, actorUserId: cashierId, reason: "ปิดหลังเทส",
  });
  const seated = await seatRestaurantWaitlistEntry({
    tenantId, locationId, deviceId, shiftId: shiftB,
    entryId: entry!.id, tableId: queueTable.id, actorUserId: cashierId,
  });
  assert.equal(seated.entry!.status, "SEATED");
  await cancelRestaurantCheck({
    tenantId, locationId, checkId: seated.check!.id, actorUserId: cashierId, reason: "ปิดหลังเทส",
  });
});

test("คิวของสาขาอื่นไม่โผล่บนกระดานของสาขานี้", async () => {
  const board = await listRestaurantWaitlist(tenantId, otherLocationId);
  assert.equal(board.entries.length, 0);
  assert.equal(board.waitingCount, 0);
});

test("recipe/cost snapshots survive rounds, split, merge, kitchen cancellation and settlement", async () => {
  const menu = `FAKE-${TAG}-SNAPSHOT-MENU`;
  const a = `FAKE-${TAG}-SNAPSHOT-A`;
  const b = `FAKE-${TAG}-SNAPSHOT-B`;
  for (const sku of [menu, a, b]) {
    await query(`INSERT INTO bms_products(tenant_id,sku,name,price,active,vat_category) VALUES($1,$2,$2,60,true,'V')`, [tenantId, sku]);
    await query(`INSERT INTO bms_inventory(tenant_id,location_id,product_sku,size,current_stock,reserved_stock)
      VALUES($1,$2,$3,$4,100,0)`, [tenantId, locationId, sku, SIZE]);
    await declareSalesSurfaces(sku, ALL_SURFACES);
  }
  await query(`UPDATE bms_products SET cost_price=CASE WHEN sku=$2 THEN 0.50 ELSE 0.80 END
    WHERE tenant_id=$1 AND sku=ANY($3::text[])`, [tenantId, a, [a, b]]);
  await query(`INSERT INTO bms_product_stock_policies(tenant_id,product_sku,stock_policy) VALUES($1,$2,'RECIPE')
    ON CONFLICT(tenant_id,product_sku) DO UPDATE SET stock_policy='RECIPE'`, [tenantId, menu]);
  await query(`INSERT INTO bms_store_capabilities(tenant_id,capability,enabled) VALUES($1,'RECIPE',true)
    ON CONFLICT(tenant_id,capability) DO UPDATE SET enabled=true`, [tenantId]);
  const saveRecipe = async (ingredient: string, qty: number, id?: string) => {
    await query(`UPDATE bms_products SET active=false WHERE tenant_id=$1 AND sku=$2`, [tenantId, menu]);
    const recipe = await upsertProductRecipe(tenantId, { id, productSku: menu, size: SIZE,
      outputQty: 1, active: true, items: [{ sku: ingredient, size: SIZE, qty }] });
    await query(`UPDATE bms_products SET active=true WHERE tenant_id=$1 AND sku=$2`, [tenantId, menu]);
    return recipe;
  };
  const v1 = await saveRecipe(a, 2);
  const table = await makeSplitTable(`T-SNAPSHOT-${Date.now()}`);
  const check = await openRestaurantCheck({ tenantId, locationId, deviceId, shiftId: shiftB,
    tableId: table.id, guestCount: 2, actorUserId: cashierId });
  assert.ok(check);
  const input = { tenantId, locationId, deviceId, shiftId: shiftB, checkId: check.id, actorUserId: cashierId };
  const add = () => addRestaurantCheckItem({ ...input, sku: menu, size: SIZE, packQty: 1 });
  const evidence = async (checkId: string) => (await query(`SELECT ci.id, ci.stock_snapshot, oi.id AS order_item_id,
      oi.cost_amount_snapshot, oi.stock_consumption_version, ci.status
    FROM bms_restaurant_check_items ci JOIN bms_restaurant_checks c ON c.tenant_id=ci.tenant_id AND c.id=ci.check_id
    LEFT JOIN bms_order_items oi ON oi.tenant_id=c.tenant_id AND oi.order_id=c.current_order_id AND oi.restaurant_check_item_id=ci.id
    WHERE ci.tenant_id=$1 AND ci.check_id=$2 AND ci.status <> 'CANCELLED' ORDER BY ci.created_at, ci.id`, [tenantId, checkId])).rows;
  await add(); assert.equal((await sendRestaurantKitchenRound(input)).status, "SENT");
  const first = (await evidence(check.id))[0];
  assert.equal(first.stock_snapshot.consumption.lines[0].sourceRef, v1.id);
  assert.equal(first.stock_snapshot.costAmount, 1);
  const v2 = await saveRecipe(b, 3, v1.id);
  await query(`UPDATE bms_products SET cost_price=99 WHERE tenant_id=$1 AND sku=$2`, [tenantId, a]);
  await add(); assert.equal((await sendRestaurantKitchenRound(input)).status, "SENT");
  const rounds = await evidence(check.id);
  assert.equal(rounds.length, 2);
  assert.notEqual(rounds[0].order_item_id, rounds[1].order_item_id);
  assert.deepEqual(rounds[0].stock_snapshot, first.stock_snapshot);
  assert.equal(rounds[1].stock_snapshot.consumption.lines[0].sourceRef, v2.id);
  assert.equal(rounds[1].stock_snapshot.costAmount, 2.4);
  assert.equal(Number((await stock(a)).reserved_stock), 2);
  assert.equal(Number((await stock(b)).reserved_stock), 3);
  const split = await splitRestaurantCheck({ ...input, itemIds: [first.id] });
  assert.ok(split.target);
  assert.deepEqual((await evidence(split.target.id))[0].stock_snapshot, first.stock_snapshot);
  await mergeRestaurantChecks({ ...input, sourceCheckId: split.target.id, targetCheckId: check.id });
  assert.deepEqual((await evidence(check.id)).map(r => r.stock_snapshot), rounds.map(r => r.stock_snapshot));
  assert.equal(Number((await stock(a)).reserved_stock), 2);
  assert.equal(Number((await stock(b)).reserved_stock), 3);
  const tickets = await query<{ id: string }>(`SELECT id FROM bms_restaurant_kitchen_tickets WHERE tenant_id=$1 AND check_item_id=$2`, [tenantId, rounds[1].id]);
  await updateKitchenTicketStatus({ tenantId, ticketId: tickets.rows[0].id,
    status: "CANCELLED", actorUserId: cashierId, onRestaurantCheckLineCancelled: dropKitchenCancelledLineInTx });
  assert.equal(Number((await stock(b)).reserved_stock), 0);
  assert.deepEqual((await evidence(check.id))[0].stock_snapshot, first.stock_snapshot);
  const paid = await settleRestaurantCheck({ ...input, payments: [{ method: "CASH", amount: 60 }] });
  assert.equal(paid.status, "SOLD");
  assert.equal(Number((await stock(a)).current_stock), 98);
  assert.equal(Number((await stock(a)).reserved_stock), 0);
  assert.equal(Number((await evidence(check.id))[0].cost_amount_snapshot), 1);
});

test("kiosk proposals map two takeaway requests to distinct reserved bills and reject a 20-line partial round", async () => {
  await query(`UPDATE bms_store_profile SET vat_registered=TRUE, price_includes_vat=TRUE,
    vat_rate=7, abbreviated_tax_invoice_approved=TRUE, tax_id='0105555555554',
    address='FAKE kiosk tax fixture' WHERE tenant_id=$1`, [tenantId]);
  const sku = `FAKE-KIOSK-${Date.now()}`;
  const lastSku = `${sku}-LAST`;
  for (const [productSku, stockQty] of [[sku, 100], [lastSku, 1]] as const) {
    await query(`INSERT INTO bms_products (tenant_id, sku, name, price, active, vat_category)
      VALUES ($1,$2,$2,50,TRUE,'V')`, [tenantId, productSku]);
    await query(`INSERT INTO bms_inventory
      (tenant_id, location_id, product_sku, size, current_stock, reserved_stock)
      VALUES ($1,$2,$3,'BASE',$4,0)`, [tenantId, locationId, productSku, stockQty]);
    await declareSalesSurfaces(productSku, ALL_SURFACES);
  }
  await query(`INSERT INTO bms_store_capabilities (tenant_id, capability, enabled, source)
    VALUES ($1,'KITCHEN_WORKFLOW',TRUE,'MANUAL')
    ON CONFLICT (tenant_id, capability) DO UPDATE SET enabled = TRUE`, [tenantId]);
  const kioskDevice = await query<{ id: string }>(
    `INSERT INTO bms_pos_devices (tenant_id, location_id, code, name)
      VALUES ($1,$2,'POS-KIOSK','FAKE kiosk register') RETURNING id`, [tenantId, locationId]);
  const kioskShift = await query<{ id: string }>(
    `INSERT INTO bms_pos_shifts (tenant_id, location_id, device_id, opened_by, opening_float)
      VALUES ($1,$2,$3,$4,0) RETURNING id`, [tenantId, locationId, kioskDevice.rows[0].id, waiterId]);
  const device = kioskDevice.rows[0].id, shift = kioskShift.rows[0].id;
  const issued = await issueRestaurantKiosk({ tenantId, locationId, actorUserId: waiterId });
  assert.ok(issued.token);
  const token = issued.token!;
  const inputs = [1, 2].map((packQty, index) => ({ token, serviceMode: "TAKEAWAY" as const,
    idempotencyKey: `fake-kiosk-${index}-${Date.now()}`,
    items: [{ sku, size: "BASE", packQty }] }));
  const [first, concurrentDuplicate] = await Promise.all([
    submitRestaurantKioskOrder(inputs[0]), submitRestaurantKioskOrder(inputs[0])]);
  assert.equal(first.submissionId, concurrentDuplicate.submissionId);
  assert.notEqual(first.replayed, concurrentDuplicate.replayed);
  const submissions = [first, await submitRestaurantKioskOrder(inputs[1])];
  const duplicate = await submitRestaurantKioskOrder(inputs[0]);
  assert.equal(duplicate.submissionId, submissions[0].submissionId);
  assert.equal(duplicate.replayed, true);
  await assert.rejects(submitRestaurantKioskOrder({ ...inputs[0],
    items: [{ sku, size: "BASE", packQty: 3 }] }), /รหัสคำขอนี้ใช้กับรายการอื่น/);
  const reviewed = await restaurantKioskReviewQuote({ token, serviceMode: "TAKEAWAY",
    items: inputs[0].items });
  await assert.rejects(submitRestaurantKioskOrder({ ...inputs[0],
    expectedQuoteVersion: reviewed.version,
    expectedQuoteFingerprint: reviewed.fingerprint }), /รหัสคำขอนี้ใช้กับรายการอื่น/);
  await assert.rejects(submitRestaurantKioskOrder({ ...inputs[0],
    expectedQuoteVersion: 2, expectedQuoteFingerprint: reviewed.fingerprint }), /รุ่นข้อมูลราคา/);
  const reviews = await Promise.all(submissions.map((submission) => previewRestaurantKioskSubmission({
    tenantId, locationId, submissionId: submission.submissionId,
  })));
  const acceptInput = (index: number) => ({ tenantId, locationId, deviceId: device, shiftId: shift,
    actorUserId: waiterId, submissionId: submissions[index].submissionId,
    quoteFingerprint: reviews[index].quote.fingerprint });
  const concurrent = await Promise.all([acceptRestaurantKioskSubmission(acceptInput(0)),
    acceptRestaurantKioskSubmission(acceptInput(0))]);
  const firstTwo = concurrent.map(result => {
    assert.ok("check" in result && result.check && "replayed" in result);
    return result;
  });
  assert.ok(firstTwo.some((result) => result.replayed === false));
  assert.ok(firstTwo.some((result) => result.replayed === true));
  assert.equal(firstTwo[0].check?.id, firstTwo[1].check?.id);
  const second = await acceptRestaurantKioskSubmission(acceptInput(1));
  assert.ok("check" in second && second.check);
  assert.notEqual(firstTwo[0].check?.id, second.check.id);
  const firstCheck = await getRestaurantCheck(tenantId, firstTwo[0].check!.id);
  const secondCheck = await getRestaurantCheck(tenantId, second.check!.id);
  const reserved = await query<{ id: string; current_order_id: string }>(
    `SELECT id, current_order_id FROM bms_restaurant_checks
      WHERE tenant_id = $1 AND id = ANY($2::uuid[])`,
    [tenantId, [firstCheck!.id, secondCheck!.id]]);
  const orderByCheck = new Map(reserved.rows.map((row) => [row.id, row.current_order_id]));
  assert.notEqual(orderByCheck.get(firstCheck!.id), orderByCheck.get(secondCheck!.id));
  assert.equal(firstCheck?.tableId, null);
  assert.equal(secondCheck?.tableId, null);
  const kioskStock = async (productSku: string) => (await query<{ reserved_stock: string }>(
    `SELECT reserved_stock::text FROM bms_inventory
      WHERE tenant_id = $1 AND location_id = $2 AND product_sku = $3 AND size = 'BASE'`,
    [tenantId, locationId, productSku])).rows[0];
  assert.equal(Number((await kioskStock(sku)).reserved_stock), 3);
  const mapped = await listRestaurantKioskSubmissions(tenantId, locationId, submissions[0].submissionId.slice(0, 8));
  assert.equal(mapped.length, 1);
  assert.equal(mapped[0].checkId, firstCheck?.id);
  assert.equal(mapped[0].orderId, orderByCheck.get(firstCheck!.id));
  assert.equal(mapped[0].acceptedOrderId, orderByCheck.get(firstCheck!.id));
  const acceptedRows = await query<{ id: string; accepted_order_id: string }>(
    `SELECT id, accepted_order_id FROM bms_restaurant_kiosk_submissions
      WHERE tenant_id=$1 AND id=ANY($2::uuid[])`,
    [tenantId, submissions.map((entry) => entry.submissionId)]);
  assert.equal(acceptedRows.rowCount, 2);
  for (const accepted of acceptedRows.rows) assert.ok(accepted.accepted_order_id);
  const lineLinks = await query<{ submission_id: string; check_item_id: string; line_no: number }>(
    `SELECT submission_id, check_item_id, line_no
       FROM bms_restaurant_kiosk_submission_items
      WHERE tenant_id = $1 AND location_id = $2 AND submission_id = ANY($3::uuid[])
      ORDER BY submission_id, line_no`,
    [tenantId, locationId, submissions.map((entry) => entry.submissionId)]);
  assert.equal(lineLinks.rowCount, 2);
  assert.equal(new Set(lineLinks.rows.map((entry) => entry.check_item_id)).size, 2);
  assert.ok(lineLinks.rows.every((entry) => Number(entry.line_no) === 1));
  await assert.rejects(query(
    `INSERT INTO bms_restaurant_kiosk_submission_items
       (tenant_id, location_id, submission_id, line_no, check_item_id)
     VALUES ($1,$2,$3,1,$4)`,
    [tenantId, locationId, submissions[0].submissionId,
      lineLinks.rows.find((entry) => entry.submission_id === submissions[1].submissionId)!.check_item_id]),
  (error: unknown) => (error as { code?: string }).code === "P0001",
  "a line from another accepted check must not be re-linked by direct SQL");
  const firstTrace = await listRestaurantKioskTrace(tenantId, locationId, submissions[0].submissionId.slice(0, 8));
  assert.equal(firstTrace.length, 1);
  assert.equal(firstTrace[0].lineTraceComplete, true);
  assert.equal(firstTrace[0].lines[0].currentCheckId, firstCheck!.id);
  assert.equal(firstTrace[0].settlement, "UNPAID");
  assert.equal((await restaurantKioskSubmissionStatus(token, submissions[0].submissionId)).status, "ACCEPTED");
  assert.equal((await restaurantKioskPrivateStatus(token, submissions[0].submissionId,
    inputs[0].idempotencyKey)).payment.state, "COUNTER_ONLY");
  await assert.rejects(restaurantKioskPrivateStatus(token, submissions[0].submissionId,
    "fake-wrong-private-key"));
  await assert.rejects(confirmRestaurantKioskPaymentTotal({ tenantId, locationId: otherLocationId,
    checkId: firstCheck!.id, submissionId: submissions[0].submissionId, actorUserId: waiterId }));
  await assert.rejects(confirmRestaurantKioskPaymentTotal({ tenantId: foreignTenantId, locationId,
    checkId: firstCheck!.id, submissionId: submissions[0].submissionId, actorUserId: waiterId }));
  const firstConfirmed = await confirmRestaurantKioskPaymentTotal({ tenantId, locationId,
    checkId: firstCheck!.id, submissionId: submissions[0].submissionId, actorUserId: waiterId });
  assert.equal(firstConfirmed.status, "CONFIRMED");
  const firstPrivate = await restaurantKioskPrivateStatus(token, submissions[0].submissionId,
    inputs[0].idempotencyKey);
  assert.equal(firstPrivate.payment.state, "READY");
  assert.equal(firstPrivate.payment.state === "READY" ? firstPrivate.payment.amountDue : null,
    firstConfirmed.amountDue);
  assert.equal((await confirmRestaurantKioskPaymentTotal({ tenantId, locationId,
    checkId: secondCheck!.id, submissionId: submissions[1].submissionId, actorUserId: waiterId })).status,
  "CONFIRMED");
  assert.equal((await restaurantKioskPrivateStatus(token, submissions[1].submissionId,
    inputs[1].idempotencyKey)).payment.state, "READY");
  assert.equal((await query<{ n: string }>(
    `SELECT COUNT(*)::text AS n FROM bms_restaurant_kitchen_tickets
      WHERE tenant_id = $1 AND check_id = ANY($2::uuid[])`,
    [tenantId, [firstCheck!.id, secondCheck!.id]])).rows[0].n, "2");
  assert.equal((await query<{ n: string }>(
    `SELECT COUNT(*)::text AS n FROM bms_audit_log
      WHERE tenant_id = $1 AND action = 'restaurant.kiosk.accept'
        AND target = ANY($2::text[])`,
    [tenantId, submissions.map((row) => row.submissionId)])).rows[0].n, "2");

  const twenty = await submitRestaurantKioskOrder({ token, serviceMode: "TAKEAWAY",
    idempotencyKey: `fake-kiosk-20-${Date.now()}`,
    items: [...Array.from({ length: 19 }, () => ({ sku, size: "BASE", packQty: 1 })),
      { sku: lastSku, size: "BASE", packQty: 2 }] });
  const quote = await previewRestaurantKioskSubmission({ tenantId, locationId, submissionId: twenty.submissionId });
  const before = await query<{ n: string }>(`SELECT COUNT(*)::text AS n FROM bms_restaurant_checks
    WHERE tenant_id = $1 AND location_id = $2 AND service_mode = 'TAKEAWAY'`, [tenantId, locationId]);
  const failed = await acceptRestaurantKioskSubmission({ tenantId, locationId, deviceId: device,
    shiftId: shift, actorUserId: waiterId, submissionId: twenty.submissionId,
    quoteFingerprint: quote.quote.fingerprint });
  assert.notEqual(failed.status, "SENT");
  assert.equal((await query<{ n: string }>(`SELECT COUNT(*)::text AS n FROM bms_restaurant_checks
    WHERE tenant_id = $1 AND location_id = $2 AND service_mode = 'TAKEAWAY'`, [tenantId, locationId])).rows[0].n,
    before.rows[0].n);
  assert.equal(Number((await kioskStock(sku)).reserved_stock), 3);
  assert.equal(Number((await kioskStock(lastSku)).reserved_stock), 0);
  assert.equal((await restaurantKioskSubmissionStatus(token, twenty.submissionId)).status, "PENDING");
  assert.equal((await query<{ n: string }>(
    `SELECT count(*)::text AS n FROM bms_restaurant_kiosk_submission_items
      WHERE tenant_id = $1 AND submission_id = $2`,
    [tenantId, twenty.submissionId])).rows[0].n, "0");
  await addRestaurantCheckItem({ tenantId, locationId, checkId: firstCheck!.id,
    actorUserId: waiterId, sku, size: "BASE", packQty: 1 });
  const laterRound = await sendRestaurantKitchenRound({ tenantId, locationId, deviceId: device,
    shiftId: shift, checkId: firstCheck!.id, actorUserId: waiterId });
  assert.equal(laterRound.status, "SENT");
  const afterRound = await listRestaurantKioskSubmissions(tenantId, locationId,
    submissions[0].submissionId.slice(0, 8));
  assert.equal(afterRound[0].acceptedOrderId, mapped[0].acceptedOrderId);
  assert.notEqual(afterRound[0].orderId, mapped[0].acceptedOrderId);
  const laterTrace = await listRestaurantKioskTrace(tenantId, locationId, submissions[0].submissionId.slice(0, 8));
  assert.equal(laterTrace[0].lines[0].checkItemId, firstTrace[0].lines[0].checkItemId);
  assert.equal(laterTrace[0].lines[0].currentOrderId, afterRound[0].orderId);
  assert.equal(laterTrace[0].settlement, "UNPAID");
  assert.equal((await restaurantKioskPrivateStatus(token, submissions[0].submissionId,
    inputs[0].idempotencyKey)).payment.state, "COUNTER_ONLY");
  await assert.rejects(confirmRestaurantKioskPaymentTotal({ tenantId, locationId,
    checkId: firstCheck!.id, submissionId: submissions[0].submissionId, actorUserId: waiterId }),
  "a staff-added round must not be re-confirmed as a single-source kiosk bill");

  const table = await makeSplitTable(`T-KIOSK-${Date.now()}`);
  const dineIn = await openRestaurantCheck({ tenantId, locationId, deviceId: device,
    shiftId: shift, tableId: table.id, guestCount: 2, actorUserId: waiterId });
  const dineRequest = await submitRestaurantKioskOrder({ token, serviceMode: "DINE_IN",
    idempotencyKey: `fake-kiosk-dine-${Date.now()}`,
    items: [{ sku, size: "BASE", packQty: 1 }, { sku, size: "BASE", packQty: 1 }] });
  const dineQuote = await previewRestaurantKioskSubmission({ tenantId, locationId,
    submissionId: dineRequest.submissionId, checkId: dineIn!.id });
  const acceptedDine = await acceptRestaurantKioskSubmission({ tenantId, locationId,
    deviceId: device, shiftId: shift, actorUserId: waiterId,
    submissionId: dineRequest.submissionId, checkId: dineIn!.id,
    quoteFingerprint: dineQuote.quote.fingerprint, confirmedTable: true,
    expectedCheckVersion: dineIn!.version, expectedTableId: dineIn!.tableId,
    expectedCheckOpenedAt: dineIn!.openedAt });
  assert.equal(acceptedDine.status, "ACCEPTED");
  const beforeSplitTrace = (await listRestaurantKioskTrace(tenantId, locationId,
    dineRequest.submissionId.slice(0, 8)))[0];
  assert.equal(beforeSplitTrace.lines.length, 2);
  const split = await splitRestaurantCheck({ tenantId, locationId, deviceId: device,
    shiftId: shift, checkId: dineIn!.id, actorUserId: waiterId,
    itemIds: [beforeSplitTrace.lines[0].checkItemId] });
  const afterSplitTrace = (await listRestaurantKioskTrace(tenantId, locationId,
    dineRequest.submissionId.slice(0, 8)))[0];
  assert.equal(afterSplitTrace.lines[0].currentCheckId, split.target!.id);
  assert.equal(afterSplitTrace.lines[1].currentCheckId, dineIn!.id);
  assert.equal(afterSplitTrace.lines[0].kitchenStatus, "NEW");
  assert.equal(afterSplitTrace.settlement, "UNPAID");
  const paidOriginal = await settleRestaurantCheck({ tenantId, locationId, deviceId: device,
    shiftId: shift, checkId: dineIn!.id, actorUserId: waiterId,
    payments: [{ method: "CASH", amount: split.source!.amountDue }] });
  assert.equal(paidOriginal.status, "SOLD");
  const partiallyPaidTrace = (await listRestaurantKioskTrace(tenantId, locationId,
    dineRequest.submissionId.slice(0, 8)))[0];
  assert.equal(partiallyPaidTrace.settlement, "REVIEW");
  assert.deepEqual(partiallyPaidTrace.lines.map((entry) => entry.settlement), ["UNPAID", "PAID"]);
  const paidMoved = await settleRestaurantCheck({ tenantId, locationId, deviceId: device,
    shiftId: shift, checkId: split.target!.id, actorUserId: waiterId,
    payments: [{ method: "CASH", amount: split.target!.amountDue }] });
  assert.equal(paidMoved.status, "SOLD");
  const fullyPaidTrace = (await listRestaurantKioskTrace(tenantId, locationId,
    dineRequest.submissionId.slice(0, 8)))[0];
  assert.equal(fullyPaidTrace.settlement, "PAID");
  assert.notEqual(fullyPaidTrace.lines[0].currentOrderId, fullyPaidTrace.lines[1].currentOrderId);

  const firstDue = (await getRestaurantCheck(tenantId, firstCheck!.id))!.amountDue;
  const secondDue = (await getRestaurantCheck(tenantId, secondCheck!.id))!.amountDue;
  assert.equal((await settleRestaurantCheck({ tenantId, locationId, deviceId: device,
    shiftId: shift, checkId: firstCheck!.id, actorUserId: waiterId,
    payments: [{ method: "CASH", amount: firstDue }] })).status, "SOLD");
  assert.equal((await settleRestaurantCheck({ tenantId, locationId, deviceId: device,
    shiftId: shift, checkId: secondCheck!.id, actorUserId: waiterId,
    payments: [{ method: "CASH", amount: secondDue }] })).status, "SOLD");
  assert.equal((await restaurantKioskPrivateStatus(token, submissions[1].submissionId,
    inputs[1].idempotencyKey)).payment.state, "PAID");
  const reportDay = new Date();
  const day = (offset: number) => new Date(reportDay.getTime() + offset * 86_400_000).toISOString().slice(0, 10);
  const attribution = await getRestaurantKioskAttribution({ tenantId, actorId: waiterId,
    locationId, from: day(-2), to: day(2) });
  assert.equal(attribution.requestCount, 4);
  assert.equal(attribution.acceptedRequestCount, 3);
  assert.equal(attribution.pendingRequestCount, 1);
  assert.equal(attribution.linkedRequestCount, 3);
  assert.equal(attribution.linkedLineCount, 4);
  assert.equal(attribution.acceptedPiecesWithEvidence, 5);
  assert.equal(attribution.kioskOnlyBillCount, 3);
  const originFunctionInstalled = (await query<{ present: boolean }>(
    "SELECT to_regprocedure('public.bms_order_origin_kind(uuid,uuid)') IS NOT NULL AS present"
  )).rows[0]?.present;
  assert.equal(attribution.mixedBillCount, originFunctionInstalled ? 1 : null);
  assert.equal(attribution.paidKioskPiecesBeforeReturns, 5);
  assert.equal(attribution.revenue, null);

  const paidOrders = await query<{ id: string; channel: string; vat_amount: string }>(
    `SELECT o.id, o.channel, o.vat_amount::text FROM bms_orders o
      WHERE o.tenant_id=$1 AND o.restaurant_check_id=ANY($2::uuid[])
        AND o.status IN ('PAID','PACKING','SHIPPED','COMPLETED')`,
    [tenantId, [firstCheck!.id, secondCheck!.id, dineIn!.id, split.target!.id]]);
  assert.equal(paidOrders.rowCount, 4);
  assert.ok(paidOrders.rows.every((row) => row.channel === "pos" && Number(row.vat_amount) > 0));
  const taxDocs = await query<{ order_id: string; doc_type: string }>(
    `SELECT order_id,doc_type FROM bms_tax_documents
      WHERE tenant_id=$1 AND order_id=ANY($2::uuid[]) AND cancelled_at IS NULL`,
    [tenantId, paidOrders.rows.map((row) => row.id)]);
  assert.equal(taxDocs.rowCount, 4);
  assert.ok(taxDocs.rows.every((row) => row.doc_type === "ABBREVIATED"));

  const firstOrderId = paidOrders.rows.find((row) => row.id === afterRound[0].orderId)!.id;
  const firstKioskLine = (await query<{ id: number }>(
    `SELECT id FROM bms_order_items WHERE tenant_id=$1 AND order_id=$2
      AND restaurant_check_item_id=$3`,
    [tenantId, firstOrderId, lineLinks.rows.find((row) => row.submission_id === submissions[0].submissionId)!.check_item_id])).rows[0];
  const partialInput = { tenantId, deviceId: device, shiftId: shift, orderId: firstOrderId,
    actorUserId: waiterId, approvedByUserId: cashierId,
    idempotencyKey: `fake-kiosk-return-${Date.now()}`,
    lines: [{ orderItemId: Number(firstKioskLine.id), packQty: 1 }] };
  const partial = await partiallyReturnPosSale(partialInput);
  assert.equal(partial.status, "PARTIAL_RETURNED", JSON.stringify(partial));
  const partialReplay = await partiallyReturnPosSale(partialInput);
  assert.equal(partialReplay.status, "PARTIAL_RETURNED");
  assert.equal(partialReplay.replayed, true);
  const returned = await returnPosSale({ tenantId, deviceId: device, shiftId: shift,
    orderId: orderByCheck.get(secondCheck!.id)!,
    actorUserId: waiterId, approvedByUserId: cashierId,
    idempotencyKey: `fake-kiosk-full-return-${Date.now()}` });
  assert.equal(returned.status, "RETURNED", JSON.stringify(returned));
  assert.ok(partial.status === "PARTIAL_RETURNED" && partial.creditNoteNo);
  assert.ok(returned.status === "RETURNED" && returned.creditNoteNo);
  const creditNotes = await query<{ order_id: string; references_document_id: string | null;
    grand_total: string; vat_amount: string }>(
    `SELECT order_id,references_document_id,grand_total::text,vat_amount::text
       FROM bms_tax_documents WHERE tenant_id=$1 AND doc_type='CREDIT_NOTE'
         AND order_id=ANY($2::uuid[]) AND cancelled_at IS NULL`,
    [tenantId, [firstOrderId, orderByCheck.get(secondCheck!.id)!]]);
  assert.equal(creditNotes.rowCount, 2);
  assert.ok(creditNotes.rows.every((row) => row.references_document_id
    && Number(row.grand_total) > 0 && Number(row.vat_amount) > 0));
  const afterReturns = await getRestaurantKioskAttribution({ tenantId, actorId: waiterId,
    locationId, from: day(-2), to: day(2) });
  assert.equal(afterReturns.paidRestaurantBillCount, attribution.paidRestaurantBillCount);
  assert.equal(afterReturns.kioskLinkedReturnEventCount, 2);
  assert.equal(afterReturns.kioskLinkedReturnedPieces, 3);
  assert.equal(afterReturns.fullyReturnedPaidBillCount, 1);
  assert.equal(afterReturns.revenue, null);
  const voidOrderId = fullyPaidTrace.lines[0].currentOrderId!;
  const voided = await voidPosSale({ tenantId, deviceId: device, shiftId: shift,
    orderId: voidOrderId, actorUserId: waiterId, approvedByUserId: cashierId,
    reason: "FAKE duplicate kiosk fixture", idempotencyKey: `fake-kiosk-void-${Date.now()}` });
  assert.equal(voided.status, "VOIDED", JSON.stringify(voided));
  const afterVoid = await getRestaurantKioskAttribution({ tenantId, actorId: waiterId,
    locationId, from: day(-2), to: day(2) });
  assert.equal(afterVoid.paidRestaurantBillCount, attribution.paidRestaurantBillCount);
  assert.equal(afterVoid.voidedPaidBillCount, 1);
  assert.equal(afterVoid.kioskLinkedVoidEventCount, 1);
  assert.equal(afterVoid.revenue, null);
  const voidedDoc = await query<{ cancelled_at: Date | null }>(
    `SELECT cancelled_at FROM bms_tax_documents
      WHERE tenant_id=$1 AND order_id=$2 AND doc_type='ABBREVIATED'`, [tenantId, voidOrderId]);
  assert.equal(voidedDoc.rowCount, 1);
  assert.ok(voidedDoc.rows[0].cancelled_at);
  const voidedTrace = (await listRestaurantKioskTrace(tenantId, locationId,
    dineRequest.submissionId.slice(0, 8)))[0];
  assert.notEqual(voidedTrace.settlement, "PAID");
  assert.equal(voidedTrace.pickupStatus, null);

  // Run the extra pending race after report assertions so it cannot change
  // their request counts; one key must never create two different proposals.
  const raceKey = `fake-kiosk-mismatch-${Date.now()}`;
  const race = await Promise.allSettled([1, 2].map((packQty) => submitRestaurantKioskOrder({
    token, serviceMode: "TAKEAWAY", idempotencyKey: raceKey,
    items: [{ sku, size: "BASE", packQty }],
  })));
  assert.equal(race.filter((outcome) => outcome.status === "fulfilled").length, 1);
  assert.equal(race.filter((outcome) => outcome.status === "rejected").length, 1);
  assert.match(String((race.find((outcome) => outcome.status === "rejected") as PromiseRejectedResult).reason),
    /รหัสคำขอนี้ใช้กับรายการอื่น/);
  const raceRows = await query<{ n: string }>(
    `SELECT COUNT(*)::text AS n FROM bms_restaurant_kiosk_submissions
      WHERE tenant_id=$1 AND idempotency_key=$2`, [tenantId, raceKey]);
  assert.equal(raceRows.rows[0].n, "1");
  await query(`UPDATE bms_restaurant_kiosk_submissions
    SET submitted_at=now() - interval '25 hours'
    WHERE tenant_id=$1 AND id=$2`, [tenantId, submissions[0].submissionId]);
  await assert.rejects(restaurantKioskSubmissionStatus(token, submissions[0].submissionId),
    /ไม่พบคำขอ/);
  await assert.rejects(restaurantKioskPrivateStatus(token, submissions[0].submissionId,
    inputs[0].idempotencyKey), /ไม่พบคำขอ/);
  assert.equal((await listRestaurantKioskTrace(tenantId, locationId,
    submissions[0].submissionId.slice(0, 8)))[0].requestCode, submissions[0].submissionId);
});

test("kiosk shift handoff follows every open POS shift without changing its URL or pending proposals", async () => {
  const tag = Date.now();
  const branch = (await query<{ id: string }>(
    `INSERT INTO bms_locations (tenant_id, code, name, branch_code, is_head_office)
     VALUES ($1,$2,$2,$3,FALSE) RETURNING id`, [tenantId, `KSH-${tag}`, String(tag).slice(-5)]
  )).rows[0].id;
  const sku = `FAKE-KSH-${tag}`;
  await query(`INSERT INTO bms_products (tenant_id, sku, name, price, active, vat_category)
    VALUES ($1,$2,$2,50,TRUE,'V')`, [tenantId, sku]);
  await query(`INSERT INTO bms_inventory
    (tenant_id, location_id, product_sku, size, current_stock, reserved_stock)
    VALUES ($1,$2,$3,'BASE',100,0)`, [tenantId, branch, sku]);
  await declareSalesSurfaces(sku, ALL_SURFACES);
  const devices = [];
  for (const n of [1, 2]) {
    const device = (await query<{ id: string }>(
      `INSERT INTO bms_pos_devices (tenant_id, location_id, code, name)
       VALUES ($1,$2,$3,$3) RETURNING id`, [tenantId, branch, `KSH-${tag}-${n}`]
    )).rows[0].id;
    devices.push(device);
  }
  const first = await openPosShift({ tenantId, deviceId: devices[0], openedBy: waiterId });
  const second = await openPosShift({ tenantId, deviceId: devices[1], openedBy: waiterId });
  assert.equal(first.status, "OPENED");
  assert.equal(second.status, "OPENED");
  if (first.status !== "OPENED" || second.status !== "OPENED") return;
  const issued = await issueRestaurantKiosk({ tenantId, locationId: branch, actorUserId: waiterId });
  const token = issued.token!;
  const input = (key: string) => ({ token, serviceMode: "TAKEAWAY" as const,
    idempotencyKey: `ksh-${tag}-${key}`, items: [{ sku, size: "BASE", packQty: 1 }] });
  assert.equal((await restaurantKioskMenu(token)).readiness, "READY");
  const pending = await submitRestaurantKioskOrder(input("pending"));
  assert.equal((await closePosShift({ tenantId, shiftId: first.shift.id, closedBy: waiterId, countedCash: 0 })).status, "CLOSED");
  assert.equal((await restaurantKioskMenu(token)).readiness, "READY");
  await submitRestaurantKioskOrder(input("other-open"));
  assert.equal((await closePosShift({ tenantId, shiftId: second.shift.id, closedBy: waiterId, countedCash: 0 })).status, "CLOSED");
  assert.equal((await restaurantKioskMenu(token)).readiness, "PAUSED");
  await assert.rejects(submitRestaurantKioskOrder(input("paused")),
    (error: unknown) => (error as { code?: string }).code === "KIOSK_PAUSED");
  assert.equal((await restaurantKioskSubmissionStatus(token, pending.submissionId)).status, "PENDING");
  const reopened = await openPosShift({ tenantId, deviceId: devices[1], openedBy: waiterId });
  assert.equal(reopened.status, "OPENED");
  assert.equal((await restaurantKioskMenu(token)).readiness, "READY");
  await submitRestaurantKioskOrder(input("reopened"));
  const stillSame = await query<{ token_hash: string }>(
    `SELECT token_hash FROM bms_restaurant_kiosks WHERE tenant_id=$1 AND location_id=$2 AND active`,
    [tenantId, branch]);
  assert.equal(stillSame.rowCount, 1);
  assert.equal((await listRestaurantKioskSubmissions(tenantId, branch, pending.submissionId.slice(0, 8)))[0].status, "PENDING");
  if (reopened.status !== "OPENED") return;
  const raceKey = `ksh-${tag}-race`;
  const raced = await Promise.allSettled([
    submitRestaurantKioskOrder(input("race")),
    closePosShift({ tenantId, shiftId: reopened.shift.id, closedBy: waiterId, countedCash: 0 }),
  ]);
  assert.equal(raced[1].status, "fulfilled");
  if (raced[1].status === "fulfilled") assert.equal(raced[1].value.status, "CLOSED");
  if (raced[0].status === "rejected") {
    assert.equal((raced[0].reason as { code?: string }).code, "KIOSK_PAUSED");
  } else {
    assert.equal(raced[0].value.status, "PENDING");
  }
  assert.equal((await restaurantKioskMenu(token)).readiness, "PAUSED");
  const raceRows = await query<{ n: string }>(
    `SELECT count(*)::text AS n FROM bms_restaurant_kiosk_submissions
      WHERE tenant_id=$1 AND location_id=$2 AND idempotency_key=$3`,
    [tenantId, branch, raceKey]);
  assert.equal(Number(raceRows.rows[0].n), raced[0].status === "fulfilled" ? 1 : 0);

  const openingKey = `ksh-${tag}-opening-race`;
  const opening = await Promise.allSettled([
    submitRestaurantKioskOrder(input("opening-race")),
    openPosShift({ tenantId, deviceId: devices[0], openedBy: waiterId }),
  ]);
  assert.equal(opening[1].status, "fulfilled");
  if (opening[1].status === "fulfilled") assert.equal(opening[1].value.status, "OPENED");
  if (opening[0].status === "rejected") {
    assert.equal((opening[0].reason as { code?: string }).code, "KIOSK_PAUSED");
  } else assert.equal(opening[0].value.status, "PENDING");
  assert.equal((await restaurantKioskMenu(token)).readiness, "READY");
  const openingRows = await query<{ n: string }>(
    `SELECT count(*)::text AS n FROM bms_restaurant_kiosk_submissions
      WHERE tenant_id=$1 AND location_id=$2 AND idempotency_key=$3`,
    [tenantId, branch, openingKey]);
  assert.equal(Number(openingRows.rows[0].n), opening[0].status === "fulfilled" ? 1 : 0);

  const rotatingKey = `ksh-${tag}-rotation-race`;
  const rotating = await Promise.allSettled([
    submitRestaurantKioskOrder(input("rotation-race")),
    issueRestaurantKiosk({ tenantId, locationId: branch, actorUserId: waiterId, rotate: true }),
  ]);
  assert.equal(rotating[1].status, "fulfilled");
  if (rotating[1].status === "fulfilled") {
    const newToken = rotating[1].value.token!;
    assert.notEqual(newToken, token);
    assert.equal((await restaurantKioskMenu(newToken)).readiness, "READY");
  }
  if (rotating[0].status === "rejected") {
    assert.equal((rotating[0].reason as { code?: string }).code, "KIOSK_UNAVAILABLE");
  } else {
    assert.equal((await query<{ status: string }>(
      `SELECT status FROM bms_restaurant_kiosk_submissions
        WHERE tenant_id=$1 AND location_id=$2 AND idempotency_key=$3`,
      [tenantId, branch, rotatingKey])).rows[0].status, "EXPIRED");
  }
  const rotatingRows = await query<{ n: string }>(
    `SELECT count(*)::text AS n FROM bms_restaurant_kiosk_submissions
      WHERE tenant_id=$1 AND location_id=$2 AND idempotency_key=$3`,
    [tenantId, branch, rotatingKey]);
  assert.equal(Number(rotatingRows.rows[0].n), rotating[0].status === "fulfilled" ? 1 : 0);
});

test("teardown: drop the throwaway tenant and everything under it", async () => {
  const stale = await query<{ id: string }>(
    `SELECT id FROM bms_tenants WHERE slug LIKE $1`, [`fake-${TAG}-%`]
  );
  const ids = [...new Set([tenantId, foreignTenantId, ...stale.rows.map((r) => r.id)].filter(Boolean))];
  if (ids.length === 0) return;
  // bms_orders.restaurant_check_id และ bms_restaurant_checks.current_order_id ชี้กันไปกลับ
  // ต้องตัดขาหนึ่งก่อน ไม่งั้นลบอะไรก่อนก็ชน FK (teardown ที่ throw = teardown ที่ไม่มีใครรู้ว่าไม่ทำงาน)
  await query(
    `UPDATE bms_restaurant_checks SET current_order_id = NULL WHERE tenant_id = ANY($1::uuid[])`,
    [ids]
  );
  for (const table of [
    "bms_restaurant_kiosk_submission_items",
    "bms_restaurant_kiosk_submissions",
    "bms_restaurant_kiosks",
    // QR (9.60) ต้องมาก่อน check_items และ products — FK ของ accepted_check_item_id และ
    // product_sku ไม่ใช่ CASCADE, teardown ที่ลบผิดลำดับจะ throw แล้วทิ้งร้านทดสอบไว้ในฐาน
    "bms_restaurant_qr_submission_items",
    "bms_restaurant_qr_submissions",
    "bms_restaurant_qr_sessions",
    "bms_restaurant_table_qr_tokens",
    "bms_product_menu_unavailability",
    // คิวอ้างทั้งโต๊ะและบิล (SET NULL) แต่ลบก่อนเสมอเพื่อไม่ต้องพึ่งลำดับของ FK
    "bms_restaurant_waitlist",
    "bms_restaurant_kitchen_tickets",
    // checks ต้องไปหลัง orders เพราะ bms_orders.restaurant_check_id เป็น FK ปกติ (NO ACTION)
    "bms_kitchen_station_slas", "bms_kitchen_tickets",
    "bms_pos_refund_allocations",
    "bms_pos_return_item_lots",
    "bms_pos_return_items",
    "bms_pos_return_open_items",
    "bms_pos_returns",
    "bms_payments",
    "bms_loyalty_ledger",
    "bms_order_items",
    "bms_restaurant_check_items", // 10.61 order lines reference check-item identity
    "bms_order_discounts",
    "bms_tax_document_actions",
    "bms_etax_submissions",
    "bms_tax_documents",
    "bms_pos_cash_movements",
    "bms_orders",
    "bms_restaurant_checks",
    "bms_restaurant_tables",
    "bms_restaurant_areas",
    "bms_pos_shifts",
    "bms_pos_devices",
    "bms_stock_movements",
    "bms_inventory",
    "bms_product_recipes", // recipe components must go before their ingredient products
    "bms_product_modifiers",
    "bms_product_modifier_groups",
    "bms_products",
    "bms_customers",
    "bms_loyalty_settings",
    "bms_store_capabilities",
    "bms_store_profile",
    "bms_locations",
    "bms_audit_log",
    "users",
  ]) {
    await query(`DELETE FROM ${table} WHERE tenant_id = ANY($1::uuid[])`, [ids]);
  }
  await query(`DELETE FROM bms_tenants WHERE id = ANY($1::uuid[])`, [ids]);
  assert.equal(
    Number((await query<{ n: string }>(
      `SELECT COUNT(*)::text AS n FROM bms_tenants WHERE id = ANY($1::uuid[])`, [ids])).rows[0].n),
    0,
    "ร้านทดสอบต้องไม่เหลือค้างในฐาน"
  );
});
