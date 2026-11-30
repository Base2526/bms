import { NextResponse, type NextRequest } from "next/server";
import { authenticateRestaurantMutation, authenticateRestaurantRead } from "../restaurant/routeAuth";
import { recordPosSale } from "@/lib/bms/pos";
import { acceptedRetailKioskSale, listRetailKioskSubmissions, reviewRetailKiosk, withRetailKioskSaleLock,
  RetailKioskError } from "@/lib/bms/retailKiosk";
import { retailKioskSaleKey } from "@/lib/bms/retailKioskPolicy";
import { withRouteErrorLog } from "@/lib/log/routeError";
import { readRestaurantKioskJson } from "@/lib/bms/restaurantKioskRequestBody";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
function failed(error: unknown) {
  if (!(error instanceof RetailKioskError)) throw error;
  return NextResponse.json({ code: error.code, error: error.message },
    { status: error.code === "INVALID" ? 400 : error.code === "UNAVAILABLE" ? 404 : 409 });
}
async function handleGET(req: NextRequest) {
  const auth = await authenticateRestaurantRead(req);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  try { return NextResponse.json({ submissions: await listRetailKioskSubmissions(
    auth.device.tenantId, auth.device.locationId, req.nextUrl.searchParams.get("requestCode") ?? undefined) }); }
  catch (error) { return failed(error); }
}
async function handlePOST(req: NextRequest) {
  let body: Record<string, unknown>;
  try { body = await readRestaurantKioskJson(req); }
  catch (error) { return NextResponse.json({ error: "ข้อมูลไม่ถูกต้อง" },
    { status: error instanceof Error && error.message === "BODY_TOO_LARGE" ? 413 : 400 }); }
  if (!["accept", "reject", "sell"].includes(String(body.action)))
    return NextResponse.json({ error: "คำสั่งไม่ถูกต้อง" }, { status: 400 });
  const auth = await authenticateRestaurantMutation(req, body, "pos.sell");
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const submissionId = typeof body.submissionId === "string" ? body.submissionId : "";
  try {
    if (body.action === "accept" || body.action === "reject") {
      const result = await reviewRetailKiosk({ tenantId: auth.device.tenantId,
        locationId: auth.device.locationId, submissionId, actorUserId: auth.actor.userId,
        action: body.action, reason: typeof body.reason === "string" ? body.reason : undefined,
        confirmedFingerprint: typeof body.confirmedFingerprint === "string" ? body.confirmedFingerprint : undefined });
      return NextResponse.json(result, { status: result.status === "PRICE_CONFIRMATION_REQUIRED" ? 409 : 200 });
    }
    return await withRetailKioskSaleLock(auth.device.tenantId, submissionId, async () => {
      const proposal = await acceptedRetailKioskSale(auth.device.tenantId, auth.device.locationId,
        submissionId, auth.device.id, auth.shift.id);
      if (proposal.status === "SOLD") return NextResponse.json({ status: "SOLD", orderId: proposal.orderId,
        replayed: true });
      if (proposal.quoteChanged && body.confirmedFingerprint !== proposal.quoteFingerprint)
        return NextResponse.json({ status: "PRICE_CONFIRMATION_REQUIRED",
          previousAmount: proposal.acceptedAmount, currentAmount: proposal.currentAmount,
          lines: proposal.currentLines, quoteFingerprint: proposal.quoteFingerprint }, { status: 409 });
      const cashTendered = Number(body.cashTendered);
      const amount = Number(body.amount);
      if (!Number.isFinite(amount) || amount <= 0 || !Number.isFinite(cashTendered) || cashTendered < amount)
        return NextResponse.json({ error: "ยอดชำระเงินสดไม่ถูกต้อง" }, { status: 400 });
      const result = await recordPosSale({ tenantId: auth.device.tenantId,
        deviceId: auth.device.id, shiftId: auth.shift.id, cashierUserId: auth.actor.userId,
        idempotencyKey: retailKioskSaleKey(submissionId), retailKioskSubmissionId: submissionId,
        mode: "SALE", salesSurface: "RETAIL_POS", lines: proposal.lines,
        payments: [{ method: "CASH", amount, cashTendered }] });
      return NextResponse.json(result, { status: result.status === "SOLD" ? 200 : 409 });
    });
  } catch (error) { return failed(error); }
}
export const GET = withRouteErrorLog("GET /api/pos/retail-kiosk", handleGET);
export const POST = withRouteErrorLog("POST /api/pos/retail-kiosk", handlePOST);
