import { NextResponse, type NextRequest } from "next/server";
import {
  addRestaurantCheckItem,
  cancelRestaurantCheck,
  getRestaurantCheck,
  mergeRestaurantChecks,
  moveRestaurantCheck,
  removeRestaurantCheckItem,
  sendRestaurantKitchenRound,
  settleRestaurantCheck,
  setRestaurantCheckGuestCount,
  splitRestaurantCheck,
} from "@/lib/bms/restaurantPos";
import { addBuffetToCheck } from "@/lib/bms/buffetPos";
import { cashierHasPermission, verifyCashierPin } from "@/lib/bms/pos";
import { posPermissionDeniedMessage } from "@/lib/bms/posApprovals";
import { isDistinctPosApprover, parsePosPayments } from "@/lib/bms/posRouteHelpers";
import { issuePickupQueueAfterSale } from "@/lib/bms/pickupQueue";
import { confirmRestaurantKioskPaymentTotal } from "@/lib/bms/restaurantKioskPayment";
import { withRouteErrorLog } from "@/lib/log/routeError";
import { authenticateRestaurantMutation, authenticateRestaurantRead } from "../../routeAuth";
import { readSmallJson } from "@/lib/bms/webhookBody";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

async function handleGET(req: NextRequest, { params }: RouteContext) {
  const auth = await authenticateRestaurantRead(req);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const check = await getRestaurantCheck(auth.device.tenantId, (await params).id, auth.device.locationId);
  if (!check) return NextResponse.json({ error: "ไม่พบบิลโต๊ะ" }, { status: 404 });
  return NextResponse.json({ check });
}

async function handlePOST(req: NextRequest, { params }: RouteContext) {
  const body = await readSmallJson(req);
  if (!body) return NextResponse.json({ error: "ข้อมูลที่ส่งมามีขนาดใหญ่เกินไป" }, { status: 413 });
  const action = String(body.action ?? "").trim().toLowerCase();
  // คนที่รับออร์เดอร์อยู่แล้วเป็นผู้เริ่มยกเลิกบิลได้ ไม่ต้องรอ Manager มาเป็น operator
  // ของคำขอ แต่บิลที่ส่งครัว/จอง stock แล้วจะยังต้องมีคนที่สองซึ่งถือ pos.void อนุมัติด้านล่าง
  const permission = action === "cancel" ? ["pos.sell", "restaurant.check.cancel"] as const : "pos.sell";
  const auth = await authenticateRestaurantMutation(req, body, permission);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const common = {
    tenantId: auth.device.tenantId,
    locationId: auth.device.locationId,
    checkId: (await params).id,
    actorUserId: auth.actor.userId,
  };

  if (action === "confirm_kiosk_payment_total") {
    const result = await confirmRestaurantKioskPaymentTotal({
      ...common,
      submissionId: typeof body.submissionId === "string" ? body.submissionId : "",
    });
    return NextResponse.json(result);
  }

  if (action === "add_item") {
    const check = await addRestaurantCheckItem({
      ...common,
      sku: String(body.sku ?? "").trim(),
      size: typeof body.size === "string" ? body.size : null,
      packCode: typeof body.packCode === "string" ? body.packCode : null,
      packQty: Number(body.packQty ?? 1),
      modifierCodes: Array.isArray(body.modifierCodes) ? body.modifierCodes.map(String) : [],
      kitchenNote: typeof body.kitchenNote === "string" ? body.kitchenNote : null,
    });
    return NextResponse.json({ check });
  }
  if (action === "add_buffet") {
    const check = await addBuffetToCheck({ ...common, body });
    return NextResponse.json({ check });
  }
  if (action === "remove_item") {
    const check = await removeRestaurantCheckItem({
      ...common,
      itemId: String(body.itemId ?? "").trim(),
    });
    return NextResponse.json({ check });
  }
  if (action === "set_guest_count") {
    const check = await setRestaurantCheckGuestCount({
      ...common,
      guestCount: Number(body.guestCount ?? 0),
    });
    return NextResponse.json({ check });
  }
  if (action === "send_kitchen") {
    const result = await sendRestaurantKitchenRound({
      ...common,
      deviceId: auth.device.id,
      shiftId: auth.shift.id,
    });
    const status = result.status === "SENT" ? 200 : 409;
    return NextResponse.json(result, { status });
  }
  if (action === "move") {
    const check = await moveRestaurantCheck({
      ...common,
      targetTableId: String(body.targetTableId ?? "").trim(),
    });
    return NextResponse.json({ check });
  }
  // แยกบิล/รวมบิลใช้สิทธิ์เดียวกับการย้ายโต๊ะ (`pos.sell`) โดยตั้งใจ — ทั้งสามอย่าง
  // ไม่ทำให้เงินหรืออาหารหายไปจากระบบ แค่ย้ายว่าใครจ่ายใบไหน · การยกเลิกบิลซึ่ง *ทิ้ง*
  // ของจริงยังบังคับผู้อนุมัติคนที่สองอยู่ข้างล่างเหมือนเดิม
  if (action === "split") {
    const itemIds = Array.isArray(body.itemIds) ? body.itemIds.map((id) => String(id ?? "").trim()) : [];
    if (!itemIds.length || itemIds.some((id) => !id)) {
      return NextResponse.json({ error: "เลือกรายการที่จะแยกไปบิลใหม่ก่อน" }, { status: 400 });
    }
    const result = await splitRestaurantCheck({
      ...common,
      deviceId: auth.device.id,
      shiftId: auth.shift.id,
      itemIds,
      guestCount: body.guestCount == null ? null : Number(body.guestCount),
    });
    return NextResponse.json(result);
  }
  if (action === "merge") {
    const targetCheckId = String(body.targetCheckId ?? "").trim();
    if (!targetCheckId) return NextResponse.json({ error: "เลือกบิลปลายทางก่อน" }, { status: 400 });
    const result = await mergeRestaurantChecks({
      tenantId: auth.device.tenantId,
      locationId: auth.device.locationId,
      deviceId: auth.device.id,
      shiftId: auth.shift.id,
      actorUserId: auth.actor.userId,
      sourceCheckId: (await params).id,
      targetCheckId,
    });
    return NextResponse.json(result);
  }
  if (action === "cancel") {
    const reason = String(body.reason ?? "").trim();
    if (!reason) return NextResponse.json({ error: "ต้องระบุ Note ว่ายกเลิกบิลเพราะอะไร" }, { status: 400 });
    const check = await getRestaurantCheck(auth.device.tenantId, (await params).id, auth.device.locationId);
    if (!check) return NextResponse.json({ error: "ไม่พบบิลโต๊ะ" }, { status: 404 });

    // โต๊ะที่ยังว่างหรือมีเฉพาะรายการ NEW ปิดได้โดยผู้ปฏิบัติงานคนเดิม แต่เมื่อส่งครัว
    // หรือจองสต็อกแล้ว การยกเลิกมีผลเทียบเท่า void และต้องมีหลักฐานจากคนที่สอง
    // service ตรวจเงื่อนไขนี้ซ้ำใต้ row lock เพื่อกัน send_kitchen แข่งกับ cancel
    const requiresVoidApproval = ["OPEN", "CLOSING"].includes(check.status)
      && (check.hasCurrentOrder || check.items.some((item) => item.status === "SENT"));
    let approvedByUserId: string | null = null;
    if (requiresVoidApproval) {
      const approverId = typeof body.approverUserId === "string" ? body.approverUserId.trim() : "";
      const approverPin = typeof body.approverPin === "string" ? body.approverPin : "";
      if (!approverId || !approverPin) {
        return NextResponse.json({ error: "บิลที่ส่งครัวแล้วต้องมีผู้อนุมัติกด PIN" }, { status: 400 });
      }
      if (!isDistinctPosApprover(auth.actor.userId, approverId)) {
        return NextResponse.json({ error: "ผู้อนุมัติยกเลิกบิลต้องเป็นคนละคนกับผู้ปฏิบัติงาน" }, { status: 400 });
      }
      const approver = await verifyCashierPin(auth.device.tenantId, approverId, approverPin);
      if (!approver.ok) {
        return NextResponse.json({ error: "PIN ผู้อนุมัติไม่ถูกต้อง", reason: approver.reason }, { status: 403 });
      }
      if (!(await cashierHasPermission(auth.device.tenantId, approver.userId, "pos.void"))) {
        return NextResponse.json({
          error: await posPermissionDeniedMessage(auth.device.tenantId, "pos.void", { secondPerson: true }),
        }, { status: 403 });
      }
      approvedByUserId = approver.userId;
    }
    return NextResponse.json(await cancelRestaurantCheck({
      ...common,
      reason,
      approvedByUserId,
    }));
  }
  if (action === "settle") {
    const parsed = parsePosPayments(body.payments);
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
    let manualApproval: { amount: number; userId: string; reason: string } | null = null;
    const requestedDiscount = Math.round(Number(body.manualDiscount ?? 0) * 100) / 100;
    if (Number.isFinite(requestedDiscount) && requestedDiscount > 0) {
      const reason = typeof body.discountReason === "string" ? body.discountReason.trim() : "";
      if (!reason) return NextResponse.json({ error: "ส่วนลดหน้าร้านต้องระบุเหตุผล" }, { status: 400 });
      if (reason.length > 200) return NextResponse.json({ error: "เหตุผลส่วนลดยาวเกินไป" }, { status: 400 });
      const approverId = typeof body.discountApproverUserId === "string"
        ? body.discountApproverUserId.trim()
        : "";
      const approverPin = typeof body.discountApproverPin === "string"
        ? body.discountApproverPin
        : "";
      if (!approverId || !approverPin) {
        return NextResponse.json({ error: "ส่วนลดหน้าร้านต้องให้ผู้มีสิทธิ์อนุมัติกด PIN" }, { status: 400 });
      }
      if (!isDistinctPosApprover(auth.actor.userId, approverId)) {
        return NextResponse.json({ error: "ผู้อนุมัติส่วนลดต้องเป็นคนละคนกับพนักงานขาย" }, { status: 400 });
      }
      const approver = await verifyCashierPin(auth.device.tenantId, approverId, approverPin);
      if (!approver.ok) {
        return NextResponse.json({ error: "PIN ผู้อนุมัติไม่ถูกต้อง", reason: approver.reason }, { status: 403 });
      }
      if (!(await cashierHasPermission(auth.device.tenantId, approver.userId, "pos.discount.approve"))) {
        return NextResponse.json({
          error: await posPermissionDeniedMessage(auth.device.tenantId, "pos.discount.approve", { secondPerson: true }),
        }, { status: 403 });
      }
      manualApproval = { amount: requestedDiscount, userId: approver.userId, reason };
    }
    const result = await settleRestaurantCheck({
      ...common,
      deviceId: auth.device.id,
      shiftId: auth.shift.id,
      customerId: typeof body.customerId === "string" && body.customerId.trim()
        ? body.customerId.trim()
        : null,
      couponCode: typeof body.couponCode === "string" ? body.couponCode : null,
      pointsToRedeem: Number.isFinite(Number(body.pointsToRedeem)) ? Number(body.pointsToRedeem) : null,
      manualDiscount: manualApproval?.amount ?? null,
      discountApprovedBy: manualApproval?.userId ?? null,
      discountReason: manualApproval?.reason ?? null,
      payments: parsed.payments,
    });
    // เลขคิวรับของ (10.111) — เฉพาะบิลกลับบ้าน และออกหลังรับเงิน commit แล้วเท่านั้น
    // (service ปฏิเสธบิลทานที่ร้านเอง) · ออกเลขไม่ได้ยังตอบ SOLD เพราะเงินเข้าแล้ว
    if (result.status === "SOLD") {
      const queue = await issuePickupQueueAfterSale({
        tenantId: auth.device.tenantId,
        locationId: auth.device.locationId,
        deviceId: auth.device.id,
        orderId: String(result.orderId),
        actorUserId: auth.actor.userId,
        requested: body.pickupQueue === true,
        allowBranchDefault: true,
      });
      if (queue.pickupQueue || queue.pickupQueueError) {
        return NextResponse.json({ ...result, ...queue }, { status: 200 });
      }
    }
    return NextResponse.json(result, { status: result.status === "SOLD" ? 200 : 409 });
  }
  return NextResponse.json({ error: "action ไม่ถูกต้อง" }, { status: 400 });
}

export const GET = withRouteErrorLog("GET /api/pos/restaurant/checks/[id]", handleGET);
export const POST = withRouteErrorLog("POST /api/pos/restaurant/checks/[id]", handlePOST);
