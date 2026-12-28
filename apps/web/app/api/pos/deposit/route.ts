// =============================================================
// /api/pos/deposit — มัดจำ / ค้างชำระ (9.0)
// -------------------------------------------------------------
// GET   รายการมัดจำที่ยังเปิดอยู่ (ของที่ถูกจองค้าง = ขายให้คนอื่นไม่ได้)
// POST  {action:"take"}     รับมัดจำของบิลที่สร้างไว้แล้ว (PENDING)
//       {action:"add"}      จ่ายเพิ่มแต่ยังไม่ครบ
//       {action:"settle"}   จ่ายส่วนที่เหลือ = รับของ → บิลเดินเส้นทางปิดการขายปกติ
//       {action:"close"}    ยกเลิก/ยึดมัดจำ (ต้องมี pos.deposit.cancel)
// =============================================================

import { NextResponse } from "next/server";
import { posPermissionDeniedMessage } from "@/lib/bms/posApprovals";
import type { NextRequest } from "next/server";
import {
  authenticatePosDevice,
  cashierHasPermission,
  getOpenPosShift,
  settleDepositSale,
  verifyCashierPin,
} from "@/lib/bms/pos";
import {
  addToDeposit,
  closeDeposit,
  listDepositCandidateOrders,
  listDeposits,
  searchDeposits,
  takeDeposit,
} from "@/lib/bms/deposits";
import { isPosUuid, parsePosPayments } from "@/lib/bms/posRouteHelpers";
import { withRouteErrorLog } from "@/lib/log/routeError";
import { readSmallJson } from "@/lib/bms/webhookBody";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function handleGET(req: NextRequest) {
  const device = await authenticatePosDevice(req.headers.get("x-pos-device-token") ?? "");
  if (!device) return NextResponse.json({ error: "device token ไม่ถูกต้องหรือถูกยกเลิกแล้ว" }, { status: 401 });
  // ?q= ค้นทั้งร้าน (รวมสาขาอื่น) — ลูกค้าถือใบเสร็จมาแล้วพนักงานต้องหาใบนั้นให้เจอ
  // ส่วนรายการปกติยังเป็นของสาขาเครื่องนี้เท่านั้น เพราะนั่นคือของที่ทำรายการได้จริง
  const q = (req.nextUrl.searchParams.get("q") ?? "").trim();
  const [deposits, candidateOrders, searchResults] = await Promise.all([
    listDeposits(device.tenantId, "OPEN", { locationId: device.locationId }),
    listDepositCandidateOrders(device.tenantId, device.locationId),
    q ? searchDeposits(device.tenantId, q, { locationId: device.locationId }) : Promise.resolve([]),
  ]);
  return NextResponse.json({
    deposits,
    candidateOrders,
    searchResults,
    searchQuery: q || null,
  });
}

async function handlePOST(req: NextRequest) {
  const device = await authenticatePosDevice(req.headers.get("x-pos-device-token") ?? "");
  if (!device) return NextResponse.json({ error: "device token ไม่ถูกต้องหรือถูกยกเลิกแล้ว" }, { status: 401 });
  const shift = await getOpenPosShift(device.tenantId, device.id);
  if (!shift) return NextResponse.json({ error: "ยังไม่ได้เปิดกะ" }, { status: 409 });

  const body = await readSmallJson(req);
  if (!body) return NextResponse.json({ error: "ข้อมูลที่ส่งมามีขนาดใหญ่เกินไป" }, { status: 413 });
  const action = String(body.action ?? "");
  const cashierUserId = typeof body.cashierUserId === "string" ? body.cashierUserId.trim() : "";
  const pin = typeof body.pin === "string" ? body.pin : "";
  const orderId = typeof body.orderId === "string" ? body.orderId.trim() : "";
  const idempotencyKey = typeof body.idempotencyKey === "string" ? body.idempotencyKey.trim() : "";
  if (!cashierUserId || !pin) return NextResponse.json({ error: "ต้องระบุพนักงานและ PIN" }, { status: 400 });
  if (!orderId) return NextResponse.json({ error: "ต้องระบุบิล" }, { status: 400 });
  if (!isPosUuid(orderId)) {
    return NextResponse.json({ error: "เลขนี้ไม่ใช่บิลในระบบ กรุณาเลือกบิลจากรายการ ไม่ใช่เลขบาร์โค้ดสินค้า" }, { status: 400 });
  }

  const auth = await verifyCashierPin(device.tenantId, cashierUserId, pin);
  if (!auth.ok) return NextResponse.json({ error: "PIN ไม่ถูกต้อง", reason: auth.reason }, { status: 403 });

  // ยกเลิก/ยึดมัดจำเป็นการตัดสินใจเรื่องเงินของลูกค้า จึงใช้สิทธิ์ที่สูงกว่าการรับเงิน
  const needed = action === "close" ? "pos.deposit.cancel" : "pos.deposit.take";
  if (!(await cashierHasPermission(device.tenantId, auth.userId, needed))) {
    return NextResponse.json({ error: await posPermissionDeniedMessage(device.tenantId, needed) }, { status: 403 });
  }

  if (action === "take" || action === "add") {
    if (!idempotencyKey) return NextResponse.json({ error: "ต้องมี idempotencyKey" }, { status: 400 });
    const amount = Number(body.amount ?? 0);
    const method = String(body.method ?? "CASH").toUpperCase();
    const parsedPayment = parsePosPayments([{ method, amount }]);
    if (!parsedPayment.ok) return NextResponse.json({ error: parsedPayment.error }, { status: 400 });
    // เครดิตร้านต้องล็อกและหักยอดใน transaction เดียวกับการรับเงิน แต่ deposit
    // service ยังไม่มีขั้นนั้น จึงห้ามรับไว้เป็น payment เปล่า ๆ จนกว่าจะรองรับจริง
    if (method === "STORE_CREDIT") {
      return NextResponse.json({ error: "ยังไม่รองรับเครดิตร้านสำหรับเงินมัดจำ" }, { status: 400 });
    }
    const result = action === "take"
      ? await takeDeposit({
          tenantId: device.tenantId, orderId, amount, method,
          deviceId: device.id, shiftId: shift.id,
          expectedLocationId: device.locationId,
          customerNote: typeof body.customerNote === "string" ? body.customerNote : null,
          dueAt: typeof body.dueAt === "string" ? body.dueAt : null,
          createdBy: auth.userId,
          idempotencyKey,
        })
      : await addToDeposit({
          tenantId: device.tenantId, orderId, amount, method, actorUserId: auth.userId,
          locationId: device.locationId, shiftId: shift.id,
          idempotencyKey,
        });
    return NextResponse.json(result, { status: result.status === "TAKEN" ? 200 : 400 });
  }

  if (action === "settle") {
    const parsed = parsePosPayments(body.payments);
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
    const result = await settleDepositSale({
      tenantId: device.tenantId, deviceId: device.id, shiftId: shift.id,
      cashierUserId: auth.userId, orderId, payments: parsed.payments,
      serialLines: Array.isArray(body.lines) ? (body.lines as any[]).map((line) => ({
        sku: String(line?.sku ?? "").trim(),
        size: String(line?.size ?? "").trim(),
        serials: Array.isArray(line?.serials)
          ? line.serials.map((value: unknown) => String(value ?? "").trim()).filter(Boolean)
          : [],
      })) : [],
    });
    const status = result.status === "SOLD" ? 200
      : result.status === "DEPOSIT_NOT_FOUND" ? 404
      : result.status === "SHIFT_NOT_OPEN" ? 409
      : 400;
    return NextResponse.json(result, { status });
  }

  if (action === "close") {
    const outcome = body.outcome === "FORFEITED" ? "FORFEITED" as const : "CANCELLED" as const;
    const result = await closeDeposit({
      tenantId: device.tenantId, orderId, outcome,
      reason: typeof body.reason === "string" ? body.reason : "",
      actorUserId: auth.userId,
      locationId: device.locationId,
      register: { deviceId: device.id, shiftId: shift.id },
      cashRefundFrom: body.cashRefundFrom === "OTHER" ? "OTHER" : "DRAWER",
    });
    return NextResponse.json(result, { status: result.status === "INVALID" ? 400 : 200 });
  }

  return NextResponse.json({ error: "action ไม่ถูกต้อง" }, { status: 400 });
}

export const GET = withRouteErrorLog("GET /api/pos/deposit", handleGET);
export const POST = withRouteErrorLog("POST /api/pos/deposit", handlePOST);
