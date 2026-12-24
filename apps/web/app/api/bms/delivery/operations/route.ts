import { NextResponse, type NextRequest } from "next/server";

import { authorizeAdminRoute } from "@/lib/bms/adminRouteAuth";
import { listDeliveryOperations, retryDeliveryCommand, retryDeliveryEvent } from "@/lib/bms/deliveryOperations";
import { allowedLocationIdsForUser } from "@/lib/bms/locations";
import { withRouteErrorLog } from "@/lib/log/routeError";
import { readSmallJson } from "@/lib/bms/webhookBody";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function handleGET(req: NextRequest) {
  const auth = await authorizeAdminRoute("delivery.integration.view");
  if (!auth.ok) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: auth.status });
  const limit = Number(new URL(req.url).searchParams.get("limit") ?? 100);
  const allowed = await allowedLocationIdsForUser(auth.tenantId, String(auth.adminId));
  return NextResponse.json(await listDeliveryOperations(auth.tenantId, Number.isFinite(limit) ? limit : 100, allowed));
}

async function handlePOST(req: NextRequest) {
  const body = await readSmallJson(req, 1024 * 1024);
  if (!body) return NextResponse.json({ error: "ข้อมูลที่ส่งมามีขนาดใหญ่เกินไป" }, { status: 413 });
  const action = String(body.action ?? "");
  const permission = action === "retry_event" ? "restaurant.delivery.review" : "delivery.integration.manage";
  const auth = await authorizeAdminRoute(permission as "restaurant.delivery.review" | "delivery.integration.manage");
  if (!auth.ok) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: auth.status });
  try {
    const allowed = await allowedLocationIdsForUser(auth.tenantId, String(auth.adminId));
    if (action === "retry_event") {
      return NextResponse.json(await retryDeliveryEvent(auth.tenantId, String(auth.adminId), String(body.eventId ?? ""), allowed));
    }
    if (action === "retry_command") {
      return NextResponse.json(await retryDeliveryCommand(auth.tenantId, String(auth.adminId), String(body.commandId ?? ""), allowed));
    }
    return NextResponse.json({ error: "INVALID_ACTION" }, { status: 400 });
  } catch (error) {
    const code = error instanceof Error ? error.message : "DELIVERY_OPERATION_INVALID";
    return NextResponse.json({ error: code }, { status: code.includes("NOT_RETRYABLE") ? 409 : 400 });
  }
}

export const GET = withRouteErrorLog("GET /api/bms/delivery/operations", handleGET);
export const POST = withRouteErrorLog("POST /api/bms/delivery/operations", handlePOST);
