// =============================================================
// POST /api/pos/sale/recover — what happened to a sale whose answer never arrived
// -------------------------------------------------------------
// Read-only for money and stock. The register asks this before it resends anything, because the
// answer does not depend on who is at the till now or on whether that shift is still open. Any
// cashier who may sell can ask; the sale is found by this register's own key only.
// =============================================================
import { NextResponse, type NextRequest } from "next/server";
import { authenticatePosDevice, cashierHasPermission, findPosSaleAttempt, verifyCashierPin } from "@/lib/bms/pos";
import { posPermissionDeniedMessage } from "@/lib/bms/posApprovals";
import { issuePickupQueueAfterSale } from "@/lib/bms/pickupQueue";
import { withRouteErrorLog } from "@/lib/log/routeError";
import { readSmallJson } from "@/lib/bms/webhookBody";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function handlePOST(req: NextRequest) {
  const device = await authenticatePosDevice(req.headers.get("x-pos-device-token") ?? "");
  if (!device) return NextResponse.json({ error: "device token ไม่ถูกต้องหรือถูกยกเลิกแล้ว" }, { status: 401 });

  const body = await readSmallJson(req);
  if (!body) return NextResponse.json({ error: "ข้อมูลที่ส่งมามีขนาดใหญ่เกินไป" }, { status: 413 });
  const text = (value: unknown) => typeof value === "string" ? value.trim() : "";
  const key = text(body.idempotencyKey);
  const cashierUserId = text(body.cashierUserId);
  if (!cashierUserId || !key || key.length > 240) {
    return NextResponse.json({ error: "cashierUserId และ idempotencyKey จำเป็นทั้งหมด" }, { status: 400 });
  }

  const auth = await verifyCashierPin(device.tenantId, cashierUserId, typeof body.pin === "string" ? body.pin : "");
  if (!auth.ok) {
    return NextResponse.json({
      error: auth.reason === "NO_PIN" ? "พนักงานคนนี้ยังไม่ได้ตั้ง PIN — ตั้งจากหน้าแอดมินก่อน"
        : auth.reason === "LOCKED" ? "ใส่ PIN ผิดหลายครั้ง ถูกล็อกชั่วคราว" : "PIN ไม่ถูกต้อง",
      reason: auth.reason, lockedUntil: auth.lockedUntil,
    }, { status: 403 });
  }
  if (!(await cashierHasPermission(device.tenantId, auth.userId, "pos.sell"))) {
    return NextResponse.json({ error: await posPermissionDeniedMessage(device.tenantId, "pos.sell") }, { status: 403 });
  }

  const result = await findPosSaleAttempt(device.tenantId, device.id, key);
  if (result.status !== "SOLD" || !("orderId" in result)) return NextResponse.json(result);
  // The original request may have died between the sale and its queue number. One number per order.
  const queue = await issuePickupQueueAfterSale({
    tenantId: device.tenantId, locationId: device.locationId, deviceId: device.id,
    orderId: String(result.orderId), actorUserId: auth.userId,
    requested: body.pickupQueue === true, allowBranchDefault: true,
  });
  return NextResponse.json({ ...result, ...(queue.pickupQueue || queue.pickupQueueError ? queue : {}) });
}

export const POST = withRouteErrorLog("POST /api/pos/sale/recover", handlePOST);
