import { NextResponse, type NextRequest } from "next/server";
import { openRestaurantCheck } from "@/lib/bms/restaurantPos";
import { withRouteErrorLog } from "@/lib/log/routeError";
import { authenticateRestaurantMutation } from "../routeAuth";
import { readSmallJson } from "@/lib/bms/webhookBody";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function handlePOST(req: NextRequest) {
  const body = await readSmallJson(req);
  if (!body) return NextResponse.json({ error: "ข้อมูลที่ส่งมามีขนาดใหญ่เกินไป" }, { status: 413 });
  const auth = await authenticateRestaurantMutation(req, body, "pos.sell");
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const serviceMode = body.serviceMode === "TAKEAWAY" ? "TAKEAWAY" : "DINE_IN";
  const tableId = typeof body.tableId === "string" ? body.tableId.trim() : "";
  if (serviceMode === "DINE_IN" && !tableId) return NextResponse.json({ error: "ต้องระบุโต๊ะ" }, { status: 400 });
  const check = await openRestaurantCheck({
    tenantId: auth.device.tenantId,
    locationId: auth.device.locationId,
    deviceId: auth.device.id,
    shiftId: auth.shift.id,
    tableId: serviceMode === "DINE_IN" ? tableId : null,
    serviceMode,
    guestCount: Number(body.guestCount ?? 1),
    note: typeof body.note === "string" ? body.note : null,
    actorUserId: auth.actor.userId,
  });
  return NextResponse.json({ check }, { status: 201 });
}

export const POST = withRouteErrorLog("POST /api/pos/restaurant/checks", handlePOST);
