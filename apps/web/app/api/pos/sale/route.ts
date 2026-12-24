// =============================================================
// POST /api/pos/sale — ขาย 1 บิลจากเครื่องหน้าร้าน
// -------------------------------------------------------------
// auth: header `x-pos-device-token` เท่านั้น — เครื่องหน้าร้านเปิดค้างทั้งวัน
// จะใช้ session cookie ของ admin ไม่ได้ · tenant มาจากตัวเครื่อง ไม่ใช่จาก body
// (ห้ามให้ client บอกว่าตัวเองเป็นร้านไหน)
//
// idempotencyKey เครื่องเป็นคนสร้าง: {device}-{shift}-{seq}
// ยิงซ้ำเพราะ response หายกลางทาง → ได้บิลเดิม ไม่ใช่บิลใหม่
// =============================================================

import { NextResponse } from "next/server";
import { posPermissionDeniedMessage } from "@/lib/bms/posApprovals";
import type { NextRequest } from "next/server";
import { authenticatePosDevice, cashierHasPermission, recordPosSale, verifyCashierPin } from "@/lib/bms/pos";
import { isDistinctPosApprover, isPosUuid, parsePosExtraLines, parsePosPayments, parsePosSaleLines } from "@/lib/bms/posRouteHelpers";
import { parsePosOpenItems } from "@/lib/bms/posOpenItems";
import { issuePickupQueueAfterSale } from "@/lib/bms/pickupQueue";
import { withRouteErrorLog } from "@/lib/log/routeError";
import { readSmallJson } from "@/lib/bms/webhookBody";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function badRequest(error: string) {
  return NextResponse.json({ error }, { status: 400 });
}

// exception ที่หลุดออกจากตรงนี้ถูก withRouteErrorLog จับ → log ลง system_logs
// แล้วตอบ { status: "SERVER_ERROR" } · จอ POS ถือว่า "ไม่รู้ผล" ไม่ใช่ "ขายไม่สำเร็จ"
// จึงคงคีย์ idempotency ไว้ให้กดซ้ำ เพราะบิลอาจ commit ไปแล้วก่อนพัง
async function handlePOST(req: NextRequest) {
  const token = req.headers.get("x-pos-device-token") ?? "";
  const device = await authenticatePosDevice(token);
  if (!device) {
    return NextResponse.json({ error: "device token ไม่ถูกต้องหรือถูกยกเลิกแล้ว" }, { status: 401 });
  }

  const body = await readSmallJson(req, 1024 * 1024);
  if (!body) return NextResponse.json({ error: "ข้อมูลที่ส่งมามีขนาดใหญ่เกินไป" }, { status: 413 });

  const shiftId = typeof body.shiftId === "string" ? body.shiftId.trim() : "";
  const cashierUserId = typeof body.cashierUserId === "string" ? body.cashierUserId.trim() : "";
  const idempotencyKey = typeof body.idempotencyKey === "string" ? body.idempotencyKey.trim() : "";
  if (!shiftId || !cashierUserId || !idempotencyKey) {
    return badRequest("shiftId, cashierUserId, idempotencyKey จำเป็นทั้งหมด");
  }

  // PIN ตรวจทุกบิล ไม่ใช่ครั้งเดียวตอนเปิดกะ — จอเก็บไว้ในหน่วยความจำหลังพนักงาน
  // พิมพ์ครั้งแรก แล้วส่งมาด้วยทุกครั้ง ถูกกว่าการออก token อายุสั้นแล้วต้องดูแลอายุ
  // พนักงานที่ยังไม่ตั้ง PIN ขายไม่ได้ (ไม่ปล่อยผ่านเป็นค่า default)
  const pin = typeof body.pin === "string" ? body.pin : "";
  const auth = await verifyCashierPin(device.tenantId, cashierUserId, pin);
  if (!auth.ok) {
    const message =
      auth.reason === "NO_PIN" ? "พนักงานคนนี้ยังไม่ได้ตั้ง PIN — ตั้งจากหน้าแอดมินก่อน"
      : auth.reason === "LOCKED" ? "ใส่ PIN ผิดหลายครั้ง ถูกล็อกชั่วคราว"
      : "PIN ไม่ถูกต้อง";
    return NextResponse.json({ error: message, reason: auth.reason, lockedUntil: auth.lockedUntil }, { status: 403 });
  }
  if (!(await cashierHasPermission(device.tenantId, auth.userId, "pos.sell"))) {
    return NextResponse.json({ error: await posPermissionDeniedMessage(device.tenantId, "pos.sell") }, { status: 403 });
  }
  const mode = body.mode === "DEPOSIT" ? "DEPOSIT" : "SALE";
  if (mode === "DEPOSIT" && !(await cashierHasPermission(device.tenantId, auth.userId, "pos.deposit.take"))) {
    return NextResponse.json({ error: await posPermissionDeniedMessage(device.tenantId, "pos.deposit.take") }, { status: 403 });
  }

  const lines = parsePosSaleLines(body.lines);
  const parsedOpenItems = parsePosOpenItems(body.openItems);
  if (!parsedOpenItems.ok) return badRequest(parsedOpenItems.reason);
  const openItems = parsedOpenItems.items;
  if (openItems.length && !(await cashierHasPermission(device.tenantId, auth.userId, "pos.open_item.sell"))) {
    return NextResponse.json({ error: await posPermissionDeniedMessage(device.tenantId, "pos.open_item.sell") }, { status: 403 });
  }
  const boardGameBillingGroupId = typeof body.boardGameBillingGroupId === "string"
    ? body.boardGameBillingGroupId.trim()
    : "";
  if (lines.length === 0 && !boardGameBillingGroupId && !openItems.length) {
    return badRequest("ต้องมีรายการสินค้าหรือ session บอร์ดเกมอย่างน้อย 1 รายการ");
  }
  if (mode === "DEPOSIT" && boardGameBillingGroupId) {
    return badRequest("ค่าเล่นบอร์ดเกมต้องชำระเต็มจำนวน");
  }
  // id ที่ไม่ใช่ uuid เคยตกด่าน "ต้องระบุการชำระเงิน" ไปก่อนเสมอ · พอบิล ฿0 ผ่านด่านนั้นได้
  // มันจะเดินต่อไปถึง `WHERE id = $2` ของ Postgres แล้วได้ 22P02 เป็น 500 ที่ข้อความจริง
  // ถูก errorResponse() ลบทิ้งบน production · ตรวจรูปทรงที่นี่ให้เท่ากับ adapter ของ GraphQL
  if (boardGameBillingGroupId && !isPosUuid(boardGameBillingGroupId)) {
    return badRequest("บิลบอร์ดเกมไม่ถูกต้อง");
  }

  // บิลบอร์ดเกมที่แพ็กเกจสมาชิกครอบคลุมเต็มจำนวนมียอด ฿0 จริง จึงไม่มีอะไรให้รับ (`9.92`)
  //
  // ⚠️ ข้อยกเว้นนี้ต้องอยู่ที่ **ทุกขอบของ adapter** ไม่ใช่เฉพาะใน `recordPosSale()` — service
  // ยกเว้นให้ตั้งแต่ `9.92` แต่ตัวแยก payload ของ route ยังปฏิเสธก่อนถึง service ผลคือเบราว์เซอร์
  // ซึ่งส่ง `payments: []` เมื่อยอดเป็นศูนย์ เก็บบิลที่แพ็กเกจจ่ายให้ครบไม่ได้เลยสักใบ
  //
  // กว้างแค่ไหน: เฉพาะคำขอที่พก `boardGameBillingGroupId` มา · `recordPosSale()` ยังล็อกกลุ่ม
  // ในสาขาของกะ อ่านยอดที่แช่ไว้ แล้วเทียบกับผลรวมที่ส่งมา — ส่งศูนย์มากับบิลที่ยังค้างเงิน
  // จึงจบที่ `PAYMENT_MISMATCH` ตามความจริง ไม่ใช่ขายฟรี
  const paymentParse = parsePosPayments(body.payments, {
    allowEmpty: Boolean(boardGameBillingGroupId),
  });
  if (!paymentParse.ok) return badRequest(paymentParse.error);
  const payments = paymentParse.payments;

  // ---- ส่วนลดมือ: ต้องมีหัวหน้ากด PIN อนุมัติทุกครั้ง ----------------
  // ผู้อนุมัติต้องเป็นคนละคนกับคนขาย แม้คนขายจะถือ permission นี้อยู่ก็ตาม
  let approval: { amount: number; userId: string; reason: string } | null = null;
  const requestedDiscount = Math.round(Number(body.manualDiscount ?? 0) * 100) / 100;
  if (Number.isFinite(requestedDiscount) && requestedDiscount > 0) {
    const reason = typeof body.discountReason === "string" ? body.discountReason.trim() : "";
    const approverId = typeof body.discountApproverUserId === "string" ? body.discountApproverUserId.trim() : "";
    const approverPin = typeof body.discountApproverPin === "string" ? body.discountApproverPin : "";
    if (!reason) return badRequest("ส่วนลดหน้าร้านต้องระบุเหตุผล");
    if (reason.length > 200) return badRequest("เหตุผลส่วนลดยาวเกินไป");
    if (!approverId || !approverPin) return badRequest("ส่วนลดหน้าร้านต้องให้ผู้มีสิทธิ์อนุมัติกด PIN");
    if (!isDistinctPosApprover(auth.userId, approverId)) {
      return badRequest("ผู้อนุมัติส่วนลดต้องเป็นคนละคนกับพนักงานขาย");
    }

    const approver = await verifyCashierPin(device.tenantId, approverId, approverPin);
    if (!approver.ok) {
      const message =
        approver.reason === "NO_PIN" ? "ผู้อนุมัติยังไม่ได้ตั้ง PIN"
        : approver.reason === "LOCKED" ? "ผู้อนุมัติใส่ PIN ผิดหลายครั้ง ถูกล็อกชั่วคราว"
        : "PIN ผู้อนุมัติไม่ถูกต้อง";
      return NextResponse.json({ error: message, reason: approver.reason }, { status: 403 });
    }
    if (!(await cashierHasPermission(device.tenantId, approver.userId, "pos.discount.approve"))) {
      return NextResponse.json({ error: await posPermissionDeniedMessage(device.tenantId, "pos.discount.approve", { secondPerson: true }) }, { status: 403 });
    }
    approval = { amount: requestedDiscount, userId: approver.userId, reason };
  }

  // ---- ขายเชื่อ: ต้องมีคนที่ถือ ar.sell รับผิดชอบเสมอ (9.30) ------------
  //
  // ต่างจากผู้อนุมัติส่วนลดโดยตั้งใจ: **เป็นคนขายเองได้** ถ้าคนขายมีสิทธิ์อยู่แล้ว
  // ร้านค้าส่งที่เปิดบิลเชื่อเป็นสิบใบต่อวัน ถ้าต้องตามคนที่สองมากดทุกใบจะเลิกใช้ระบบ
  // แล้วกลับไปจดสมุด — ซึ่งแย่กว่าการบันทึกว่าใครเป็นคนตัดสินใจ (กฎเดียวกับ 9.29)
  //
  // แคชเชียร์ที่ไม่มีสิทธิ์ยังขายเชื่อได้ ถ้าหัวหน้าที่มีสิทธิ์เดินมากด PIN
  let creditApprovedBy: string | null = null;
  const wantsCredit = payments.some((payment) => payment.method === "CREDIT");
  if (wantsCredit) {
    if (mode === "DEPOSIT") return badRequest("มัดจำเป็นการรับเงิน ไม่ใช่การขายเชื่อ");
    const sellerMaySell = await cashierHasPermission(device.tenantId, auth.userId, "ar.sell");
    if (sellerMaySell) {
      creditApprovedBy = auth.userId;
    } else {
      const approverId = typeof body.creditApproverUserId === "string" ? body.creditApproverUserId.trim() : "";
      const approverPin = typeof body.creditApproverPin === "string" ? body.creditApproverPin : "";
      if (!approverId || !approverPin) {
        return NextResponse.json(
          { error: await posPermissionDeniedMessage(device.tenantId, "ar.sell", { secondPerson: true }), code: "AR_APPROVAL_REQUIRED" },
          { status: 403 }
        );
      }
      const approver = await verifyCashierPin(device.tenantId, approverId, approverPin);
      if (!approver.ok) {
        const message =
          approver.reason === "NO_PIN" ? "ผู้อนุมัติยังไม่ได้ตั้ง PIN"
          : approver.reason === "LOCKED" ? "ผู้อนุมัติใส่ PIN ผิดหลายครั้ง ถูกล็อกชั่วคราว"
          : "PIN ผู้อนุมัติไม่ถูกต้อง";
        return NextResponse.json({ error: message, reason: approver.reason }, { status: 403 });
      }
      if (!(await cashierHasPermission(device.tenantId, approver.userId, "ar.sell"))) {
        return NextResponse.json({ error: await posPermissionDeniedMessage(device.tenantId, "ar.sell", { secondPerson: true }) }, { status: 403 });
      }
      creditApprovedBy = approver.userId;
    }
  }

  // ---- เภสัชกรอนุมัติจ่ายยาที่เครื่อง (9.29) --------------------------
  // ต่างจากผู้อนุมัติส่วนลดตรงที่ **ไม่บังคับว่าต้องเป็นคนละคนกับคนขาย** — ร้านยา
  // เล็กมีเภสัชกรคนเดียวที่ยืนขายเองด้วย บังคับสองคนคือบังคับให้ร้านโกงระบบตัวเอง
  // สิ่งที่บังคับคือ "คนนี้มีใบอนุญาตจริง" ซึ่งเป็นข้อเท็จจริงเรื่องคน ไม่ใช่ permission
  // (`is_licensed_pharmacist` — Administrator ไม่ได้มาฟรีเหมือน permission อื่น)
  let pharmacistAuthorization: { pharmacistUserId: string; note?: string | null } | null = null;
  const pharmacistId =
    typeof body.pharmacistAuthorizerUserId === "string" ? body.pharmacistAuthorizerUserId.trim() : "";
  const pharmacistPin =
    typeof body.pharmacistAuthorizerPin === "string" ? body.pharmacistAuthorizerPin : "";
  if (pharmacistId) {
    if (!pharmacistPin) return badRequest("การอนุมัติของเภสัชกรต้องกด PIN");
    const note = typeof body.pharmacistAuthorizationNote === "string"
      ? body.pharmacistAuthorizationNote.trim()
      : "";
    if (note.length > 500) return badRequest("บันทึกของเภสัชกรยาวเกินไป");
    // ผู้อนุมัติคือคนขายเอง = ใช้ PIN ที่ตรวจไปแล้วได้ ไม่ต้องให้พิมพ์ซ้ำ
    const authorizer = pharmacistId === auth.userId
      ? auth
      : await verifyCashierPin(device.tenantId, pharmacistId, pharmacistPin);
    if (!authorizer.ok) {
      const message =
        authorizer.reason === "NO_PIN" ? "เภสัชกรยังไม่ได้ตั้ง PIN — ตั้งจากหน้าแอดมินก่อน"
        : authorizer.reason === "LOCKED" ? "เภสัชกรใส่ PIN ผิดหลายครั้ง ถูกล็อกชั่วคราว"
        : "PIN ของเภสัชกรไม่ถูกต้อง";
      return NextResponse.json({ error: message, reason: authorizer.reason }, { status: 403 });
    }
    if (!authorizer.isPharmacist) {
      return NextResponse.json(
        { error: "คนนี้ไม่ได้บันทึกว่าเป็นเภสัชกรผู้มีใบอนุญาต — ตั้งค่าที่หน้าผู้ใช้ก่อน" },
        { status: 403 }
      );
    }
    pharmacistAuthorization = { pharmacistUserId: authorizer.userId, note: note || null };
  }

  const result = await recordPosSale({
    tenantId: device.tenantId,
    deviceId: device.id,
    shiftId,
    cashierUserId: auth.userId,
    idempotencyKey,
    mode,
    lines,
    openItems,
    boardGameBillingGroupId: boardGameBillingGroupId || null,
    payments,
    couponCode: typeof body.couponCode === "string" ? body.couponCode : null,
    // ป้ายชี้ตัวของบิลมัดจำ — เป็นข้อความที่พนักงานพิมพ์เพื่อหาใบนี้เจอทีหลัง ไม่ใช่ค่า
    // ที่ตัดสินเงินหรือสิทธิ์ จึงเชื่อจาก body ได้ · ตัดความยาวกัน payload บวม
    depositCustomerNote: typeof body.depositCustomerNote === "string"
      ? body.depositCustomerNote.trim().slice(0, 200) || null
      : null,
    depositDueAt: typeof body.depositDueAt === "string" && body.depositDueAt.trim()
      ? body.depositDueAt.trim()
      : null,
    // สมาชิก (7.96): id ถูกตรวจว่าเป็นลูกค้าของร้านนี้ใน createOrder อีกชั้น
    // แต้มที่ขอแลกเชื่อจาก body ได้ เพราะยอดที่ใช้ได้จริงถูกล็อกและตรวจใน tx
    customerId: typeof body.customerId === "string" && body.customerId.trim() ? body.customerId.trim() : null,
    pointsToRedeem: Number.isFinite(Number(body.pointsToRedeem)) ? Number(body.pointsToRedeem) : null,
    // ส่วนลดมือ: จำนวนเงินเชื่อจาก body ได้ (createOrder บังคับเพดานเองอีกชั้น) แต่
    // "ใครอนุมัติ" ต้องพิสูจน์ด้วย PIN ที่ตรวจกับฐานข้อมูลข้างบน ห้ามเชื่อ id จาก body
    // ค่าบริการ/ค่าถุง (8.6) — เชื่อจาก body ได้ เพราะเป็น "เก็บเงินเพิ่ม" ไม่ใช่ลดยอด
    // เงินเข้าลิ้นชักซึ่งถูกนับตอนปิดกะ และป้ายรายการโผล่บนใบเสร็จให้ลูกค้าเห็น
    extraLines: parsePosExtraLines(body.extraLines),
    manualDiscount: approval?.amount ?? null,
    discountApprovedBy: approval?.userId ?? null,
    discountReason: approval?.reason ?? null,
    // ผ่านการตรวจสิทธิ์/PIN ข้างบนแล้วเท่านั้น — ห้ามส่ง id ดิบจาก body ลงไป
    creditApprovedBy,
    // อนุญาตเฉพาะ assessment id ที่ผูกมากับ flow POS ร้านยาแล้ว — createOrder
    // ตรวจซ้ำจากฐานข้อมูลอีกชั้นว่าเคสนี้ APPROVED จริงและครอบคลุม SKU/qty ชุดนี้
    pharmacyApprovedAssessmentId:
      typeof body.pharmacyApprovedAssessmentId === "string" && body.pharmacyApprovedAssessmentId.trim()
        ? body.pharmacyApprovedAssessmentId.trim()
        : null,
    // ผ่านการตรวจ PIN + ใบอนุญาตข้างบนแล้วเท่านั้น (ห้ามส่ง id ดิบจาก body ลงไป)
    pharmacistCounterAuthorization: pharmacistAuthorization,
    // เคสในคิวที่ถูกแทนด้วยการอนุมัติที่เคาน์เตอร์ — ปิดหลังขายจบ · เชื่อจาก body ได้
    // เพราะใช้เมื่อมีการอนุมัติของเภสัชกรที่ผ่าน PIN แล้วเท่านั้น และปิดได้แค่เคสของร้านนี้
    pharmacyReviewAssessmentId:
      typeof body.pharmacyReviewAssessmentId === "string" && body.pharmacyReviewAssessmentId.trim()
        ? body.pharmacyReviewAssessmentId.trim()
        : null,
  });

  // เลขคิวรับของ (10.111) — ออก **หลัง** บิล commit แล้วในทรานแซกชันของตัวเอง เมื่อเครื่อง
  // ขอเองหรือสาขาเปิดให้ทุกเครื่อง · ออกเลขไม่ได้ต้องไม่ทำให้การขายดูเหมือนล้ม: เงินเข้า
  // แล้ว จึงตอบ SOLD พร้อม `pickupQueueError` ให้แคชเชียร์กดออกเลขซ้ำจากแผงคิวได้ · บิลที่
  // ยิงซ้ำได้เลขเดิม (หนึ่งบิลหนึ่งเลข)
  if (result.status === "SOLD") {
    const queue = await issuePickupQueueAfterSale({
      tenantId: device.tenantId,
      locationId: device.locationId,
      deviceId: device.id,
      orderId: String(result.orderId),
      actorUserId: auth.userId,
      requested: body.pickupQueue === true,
      allowBranchDefault: true,
    });
    if (queue.pickupQueue || queue.pickupQueueError) {
      return NextResponse.json({ ...result, ...queue }, { status: 200 });
    }
  }

  // ขายซ้ำด้วยคีย์เดิม → 200 พร้อม replayed: true (ไม่ใช่ error — เครื่องแค่ยิงซ้ำ)
  if (result.status === "SOLD" || result.status === "DEPOSIT_TAKEN") {
    return NextResponse.json(result, { status: 200 });
  }

  const httpStatus =
    result.status === "SHIFT_NOT_OPEN" ? 409
    : result.status === "EMPTY" ? 400
    : result.status === "PAYMENT_MISMATCH" ? 400
    : result.status === "DEPOSIT_INVALID" ? 400
    : result.status === "LOT_EXPIRED_OR_SHORT" ? 409
    : result.status === "INVALID_PACK" ? 409
    : result.status === "INSUFFICIENT" ? 409
    : result.status === "POINTS_INVALID" ? 400
    : result.status === "NOT_FOUND" ? 404
    // ขายเชื่อไม่ผ่านคือ "ทำไม่ได้ตามกติกา" ไม่ใช่ผู้เรียกส่งข้อมูลผิด → 409
    : result.status === "AR_NOT_ALLOWED" ? 409
    : String(result.status).startsWith("PHARMACY_") ? 403
    : 409;

  return NextResponse.json(result, { status: httpStatus });
}

export const POST = withRouteErrorLog("POST /api/pos/sale", handlePOST);
