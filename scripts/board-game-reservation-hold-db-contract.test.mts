/**
 * Reserved tables, reservation deposits and session timing against a real Postgres.
 *
 * Writes only to its own throwaway tenant. Run: `npm run test:db:suite -- board-game-reservation-hold`.
 */
import assert from "node:assert/strict";
import test, { after, before, beforeEach } from "node:test";
import { query } from "../apps/web/lib/db.ts";
import {
  adjustBoardGameSessionTiming, BoardGameReservationConflictError, cancelBoardGameSession, closeBoardGameSessionForBilling,
  detachBoardGameBillingGroupToTable, getBoardGameSession, leaveBoardGameParticipant, mergeBoardGameSeating,
  moveBoardGameSeating, openBoardGameSession,
} from "../apps/web/lib/bms/boardGameCafe.ts";
import {
  expireOverdueBoardGameReservations, seatBoardGameWaitlistEntry,
} from "../apps/web/lib/bms/boardGameWaitlist.ts";
import { refundPayment } from "../apps/web/lib/bms/payments.ts";
import { makeBoardGameShop, removeBoardGameShop, type BoardGameShop } from "./testing/boardGameShop.mts";

let shop: BoardGameShop;
before(async () => { shop = await makeBoardGameShop("bg-hold", 4); });
after(async () => { if (shop) await removeBoardGameShop(shop.tenantId); });
/** Every test starts with empty tables and no booking. */
beforeEach(async () => {
  await query("UPDATE bms_board_game_waitlist SET deposit_payment_id = NULL WHERE tenant_id=$1", [shop.tenantId]);
  for (const table of ["bms_board_game_reservation_deposit_applications", "bms_payments", "bms_board_game_waitlist",
    "bms_board_game_session_participants", "bms_board_game_billing_groups", "bms_board_game_sessions", "bms_board_game_seatings"])
    await query(`DELETE FROM ${table} WHERE tenant_id=$1`, [shop.tenantId]);
});

/** A confirmed two-hour booking that starts `inMinutes` from now, optionally with a deposit. */
async function booking(tableId: string, inMinutes: number, deposit: "NONE" | "PAID" | "SUBMITTED" = "NONE") {
  const id = (await query<{ id: string }>(`INSERT INTO bms_board_game_waitlist
      (tenant_id, location_id, kind, service_date, status, party_size, guest_name, guest_phone, reserved_for,
       reserved_duration_minutes, reserved_table_id, confirmed_at, created_by, deposit_policy_snapshot, deposit_amount, deposit_status)
    VALUES ($1,$2,'RESERVATION',current_date,'CONFIRMED',2,'FAKE guest','0800000000',
      now() + make_interval(mins => $3),120,$4,now(),$5,$6,$7,$8) RETURNING id`,
  [shop.tenantId, shop.locationId, inMinutes, tableId, shop.staffId,
    ...(deposit === "NONE" ? ["NONE", 0, "NOT_REQUIRED"] : ["FIXED", 200, deposit])])).rows[0].id;
  if (deposit === "NONE") return { id, paymentId: "" };
  const paymentId = (await query<{ id: string }>(`INSERT INTO bms_payments
      (tenant_id, payable_type, board_game_reservation_id, method, amount, status)
    VALUES ($1,'BOARD_GAME_RESERVATION',$2,'BANK_TRANSFER',200,$3) RETURNING id`,
  [shop.tenantId, id, deposit === "PAID" ? "CONFIRMED" : "PENDING"])).rows[0].id;
  await query("UPDATE bms_board_game_waitlist SET deposit_payment_id=$3 WHERE tenant_id=$1 AND id=$2", [shop.tenantId, id, paymentId]);
  return { id, paymentId };
}
const reservation = async (id: string) => (await query<any>(
  "SELECT status, deposit_status FROM bms_board_game_waitlist WHERE tenant_id=$1 AND id=$2", [shop.tenantId, id])).rows[0];
const audits = async (action: string, target: string) => (await query<any>(
  "SELECT meta FROM bms_audit_log WHERE tenant_id=$1 AND action=$2 AND target=$3", [shop.tenantId, action, target])).rows;
const open = (tableId: string, minutes: number | null, extra: Record<string, unknown> = {}) => openBoardGameSession(shop.tenantId, {
  idempotencyKey: shop.key("open"), locationId: shop.locationId, tableId,
  billingMode: minutes ? "FIXED_DURATION" : "OPEN_ENDED", expectedDurationMinutes: minutes,
  posDeviceId: shop.deviceId, posShiftId: shop.shiftId, participants: shop.players(2), ...extra,
} as any, shop.staffId) as Promise<any>;
const seat = (entryId: string, tableId: string, extra: Record<string, unknown> = {}) => seatBoardGameWaitlistEntry({
  tenantId: shop.tenantId, locationId: shop.locationId, deviceId: shop.deviceId, shiftId: shop.shiftId,
  actorUserId: shop.staffId, entryId, tableId, idempotencyKey: shop.key("seat"), participants: shop.players(2), ...extra,
} as any);
const conflicts = (work: () => Promise<unknown>) =>
  assert.rejects(work, (error: any) => error instanceof BoardGameReservationConflictError && !Number.isNaN(Date.parse(error.reservedFor)));

test("a walk-in is not seated over a booking unless staff confirm it, and the confirmation is recorded", async () => {
  const [table] = shop.tables;
  const { id } = await booking(table, 60);
  await conflicts(() => open(table, 120));
  await conflicts(() => open(table, null));
  await conflicts(() => open(table, 120, { allowReservationConflict: "yes" }));
  assert.equal((await query("SELECT 1 FROM bms_board_game_sessions WHERE tenant_id=$1", [shop.tenantId])).rowCount, 0);
  const session = await open(table, 120, { allowReservationConflict: true });
  assert.ok(session.id);
  const recorded = await audits("board_game.reservation_conflict_override", table);
  assert.equal(recorded.length, 1);
  assert.deepEqual(recorded[0].meta.reservationIds, [id]);
  assert.equal(recorded[0].meta.sessionId, session.id);
});

test("a visit that ends before the booking needs no confirmation", async () => {
  const [table] = shop.tables;
  await booking(table, 60);
  await open(table, 45);
  assert.equal((await audits("board_game.reservation_conflict_override", table)).length, 1, "only the row of the test above");
});

test("a retry cannot turn a refusal into a confirmation", async () => {
  const [, , table] = shop.tables;
  await booking(table, 60);
  const idempotencyKey = shop.key("retry");
  const first = await open(table, 120, { idempotencyKey, allowReservationConflict: true });
  assert.equal((await open(table, 120, { idempotencyKey, allowReservationConflict: true })).id, first.id);
  await assert.rejects(open(table, 120, { idempotencyKey }), /คีย์|คำขอ|รายการ/);
});

test("the party that booked the table is seated without any confirmation", async () => {
  const [table, other] = shop.tables;
  const { id } = await booking(table, 10);
  const seated = await seat(id, table);
  assert.equal(seated.entry!.status, "SEATED");
  const next = await booking(other, 30);
  const walkIn = await booking(shop.tables[2], 10);
  await conflicts(() => seat(walkIn.id, other));
  await seat(walkIn.id, other, { allowReservationConflict: true });
  assert.deepEqual((await audits("board_game.reservation_conflict_override", other))[0].meta.reservationIds, [next.id]);
});

test("moving, merging or splitting onto a booked table asks for the same confirmation", async () => {
  const [from, booked, third, free] = shop.tables;
  const session = await open(from, null, { participants: [...shop.players(1), { ...shop.players(1)[0], billingGroupNo: 2 }] });
  await booking(booked, 60);
  const move = (extra: object) => moveBoardGameSeating(shop.tenantId, session.id, booked, { idempotencyKey: shop.key("move"), ...extra }, shop.staffId);
  const group = (await getBoardGameSession(shop.tenantId, session.id)).billingGroups.find((row) => row.groupNo === 2)!;
  const detach = (extra: object) => detachBoardGameBillingGroupToTable(shop.tenantId,
    { billingGroupId: group.id, targetTableId: booked, idempotencyKey: shop.key("detach"), ...extra }, shop.staffId);
  await conflicts(() => detach({}));
  await conflicts(() => move({}));
  await moveBoardGameSeating(shop.tenantId, session.id, free, { idempotencyKey: shop.key("move-free") }, shop.staffId);
  await move({ allowReservationConflict: true });
  // Another case confirmed this same table for another session; only this move is counted.
  const overrides = async () => (await audits("board_game.reservation_conflict_override", booked))
    .filter((row) => row.meta.action === "move" && row.meta.sessionIds?.includes(session.id));
  assert.equal((await overrides()).length, 1);

  const arriving = await open(third, null);
  const merge = (extra: object) => mergeBoardGameSeating(shop.tenantId, arriving.id, booked, { idempotencyKey: shop.key("merge"), ...extra }, shop.staffId);
  await conflicts(() => merge({}));
  await merge({ allowReservationConflict: true });
});

test("cancelling a seated booking makes its deposit refundable exactly once", async () => {
  const [table] = shop.tables;
  const { id, paymentId } = await booking(table, 10, "PAID");
  const seated = await seat(id, table);
  assert.equal(await refundPayment(shop.tenantId, paymentId, null, shop.staffId), false, "the party is still playing");
  const sessionId = String((seated.session as any).id);
  const cancel = { idempotencyKey: shop.key("cancel"), reason: "FAKE power cut" };
  await cancelBoardGameSession(shop.tenantId, sessionId, cancel, shop.staffId);
  assert.deepEqual(await reservation(id), { status: "SEATED", deposit_status: "REFUND_PENDING" });
  const [recorded] = await audits("board_game.reservation_deposit_release", id);
  assert.equal(recorded.meta.refundableAmount, 200);
  assert.equal(recorded.meta.sessionId, sessionId);
  await cancelBoardGameSession(shop.tenantId, sessionId, cancel, shop.staffId);
  assert.equal(await refundPayment(shop.tenantId, paymentId, null, shop.staffId), true);
  assert.equal(await refundPayment(shop.tenantId, paymentId, null, shop.staffId), false);
  assert.equal((await reservation(id)).deposit_status, "REFUNDED");
});

test("a deposit already used on a bill is not offered back when the table is cancelled", async () => {
  const [table] = shop.tables;
  const { id, paymentId } = await booking(table, 10, "PAID");
  const seated = await seat(id, table);
  const sessionId = String((seated.session as any).id);
  const group = (await query<{ id: string }>("SELECT id FROM bms_board_game_billing_groups WHERE tenant_id=$1 AND session_id=$2",
    [shop.tenantId, sessionId])).rows[0].id;
  const order = (await query<{ id: string }>(`INSERT INTO bms_orders (tenant_id, location_id, channel, status, total_amount)
    VALUES ($1,$2,'pos','CANCELLED',150) RETURNING id`, [shop.tenantId, shop.locationId])).rows[0].id;
  const applied = (await query<{ id: string }>(`INSERT INTO bms_payments (tenant_id, order_id, payable_type, source_payment_id, method, amount, status)
    VALUES ($1,$2,'ORDER',$3,'RESERVATION_DEPOSIT',150,'CONFIRMED') RETURNING id`, [shop.tenantId, order, paymentId])).rows[0].id;
  await query(`INSERT INTO bms_board_game_reservation_deposit_applications
      (tenant_id, reservation_id, source_payment_id, billing_group_id, order_id, applied_payment_id, amount)
    VALUES ($1,$2,$3,$4,$5,$6,150)`, [shop.tenantId, id, paymentId, group, order, applied]);
  await cancelBoardGameSession(shop.tenantId, sessionId, { idempotencyKey: shop.key("cancel"), reason: "FAKE" }, shop.staffId);
  assert.equal((await audits("board_game.reservation_deposit_release", id))[0].meta.refundableAmount, 50);
  assert.equal(await refundPayment(shop.tenantId, paymentId, null, shop.staffId), true);
  assert.equal(Number((await query<any>("SELECT refunded_amount FROM bms_payments WHERE id=$1", [paymentId])).rows[0].refunded_amount), 50);
  assert.equal(await refundPayment(shop.tenantId, paymentId, null, shop.staffId), false);
});

test("a booking whose slip waits for review is left to a person, not closed as a no-show", async () => {
  const waiting = await booking(shop.tables[0], -7 * 60, "SUBMITTED");
  const paid = await booking(shop.tables[1], -7 * 60, "PAID");
  await expireOverdueBoardGameReservations();
  assert.deepEqual(await reservation(waiting.id), { status: "CONFIRMED", deposit_status: "SUBMITTED" });
  assert.deepEqual(await reservation(paid.id), { status: "NO_SHOW", deposit_status: "FORFEITED" });
});

// ---------- Session timing ----------
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000);
const players = async (sessionId: string) => (await query<any>(`SELECT display_name, time_mode, joined_at, planned_end_at,
    round(extract(epoch FROM planned_end_at - joined_at) / 60)::int AS planned
  FROM bms_board_game_session_participants WHERE tenant_id=$1 AND session_id=$2 ORDER BY display_name`, [shop.tenantId, sessionId])).rows;
const adjust = (sessionId: string, input: Record<string, unknown>) =>
  adjustBoardGameSessionTiming(shop.tenantId, sessionId, { idempotencyKey: shop.key("timing"), ...input } as any, shop.staffId);
const billed = async (sessionId: string) => {
  await closeBoardGameSessionForBilling(shop.tenantId, sessionId, { idempotencyKey: shop.key("close") }, shop.staffId);
  const groups = (await query<any>("SELECT charge_snapshot FROM bms_board_game_billing_groups WHERE tenant_id=$1 AND session_id=$2",
    [shop.tenantId, sessionId])).rows;
  return Object.fromEntries(groups.flatMap((row) => (Array.isArray(row.charge_snapshot) ? row.charge_snapshot : row.charge_snapshot.lines) as any[])
    .map((line) => [line.displayName, line.billableMinutes]));
};

test("selling a fixed time to an open-ended table bills that time even when the party leaves early", async () => {
  const session = await open(shop.tables[0], null, { startedAt: minutesAgo(60), participants: [
    { ...shop.players(1)[0], displayName: "FAKE actual" },
    { ...shop.players(1)[0], displayName: "FAKE bought", timeMode: "DURATION", purchasedDurationMinutes: 180 },
    { ...shop.players(1)[0], displayName: "FAKE left" },
  ] });
  const left = (await query<{ id: string }>(`SELECT id FROM bms_board_game_session_participants
    WHERE tenant_id=$1 AND session_id=$2 AND display_name='FAKE left'`, [shop.tenantId, session.id])).rows[0].id;
  await leaveBoardGameParticipant(shop.tenantId, { sessionId: session.id, participantId: left,
    idempotencyKey: shop.key("leave"), leftAt: minutesAgo(1) }, shop.staffId);
  await adjust(session.id, { billingMode: "FIXED_DURATION", expectedDurationMinutes: 120 });
  assert.deepEqual((await players(session.id)).map((row) => [row.display_name, row.time_mode, row.planned]),
    [["FAKE actual", "SESSION_END", 120], ["FAKE bought", "DURATION", 180], ["FAKE left", "ACTUAL", null]]);
  assert.deepEqual(await billed(session.id), { "FAKE actual": 120, "FAKE bought": 180, "FAKE left": 60 });
});

test("fixed, then open-ended, then fixed again still bills the fixed time", async () => {
  const session = await open(shop.tables[0], 120, { startedAt: minutesAgo(30) });
  await adjust(session.id, { billingMode: "OPEN_ENDED" });
  assert.deepEqual((await players(session.id)).map((row) => row.time_mode), ["ACTUAL", "ACTUAL"]);
  await adjust(session.id, { billingMode: "FIXED_DURATION", expectedDurationMinutes: 180 });
  assert.deepEqual(Object.values(await billed(session.id)), [180, 180]);
});

test("changing the length of a fixed table leaves a player on actual time alone", async () => {
  const session = await open(shop.tables[0], 120, { startedAt: minutesAgo(30), participants: [
    { ...shop.players(1)[0], displayName: "FAKE actual", timeMode: "ACTUAL" }, { ...shop.players(1)[0], displayName: "FAKE fixed" }] });
  await adjust(session.id, { expectedDurationMinutes: 180 });
  assert.deepEqual((await players(session.id)).map((row) => row.time_mode), ["ACTUAL", "SESSION_END"]);
});

test("moving the start keeps the minutes a player bought, and a start in the future is refused", async () => {
  const session = await open(shop.tables[0], null, { startedAt: minutesAgo(10), participants: [
    { ...shop.players(1)[0], displayName: "FAKE bought", timeMode: "DURATION", purchasedDurationMinutes: 60 }] });
  await adjust(session.id, { startedAt: minutesAgo(40).toISOString() });
  assert.equal((await players(session.id))[0].planned, 60);
  await assert.rejects(adjust(session.id, { startedAt: new Date(Date.now() + 10 * 60_000).toISOString() }), /อนาคต/);
  assert.deepEqual(await billed(session.id), { "FAKE bought": 60 });
});
