// POST /api/bms/shipment/:id/status — เปลี่ยนสถานะ shipment  [signed admin + RBAC · tenant จาก session]
//   DELIVERED → order SHIPPED → COMPLETED (best-effort)
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { setShipmentStatus, SHIPMENT_STATUSES, type ShipmentStatus } from "@/lib/bms/shipping";
import { authorizeAdminRoute } from "@/lib/bms/adminRouteAuth";
import { canAccessRecordBranch } from "@/lib/bms/recordBranch";
import { withRouteErrorLog } from "@/lib/log/routeError";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function handlePOST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authorizeAdminRoute("shipping.update");
  if (!auth.ok) return NextResponse.json({ error: auth.status === 401 ? "unauthorized" : "forbidden" }, { status: auth.status });
  const id = (await params).id?.trim();
  if (!id) return NextResponse.json({ error: "shipment id required" }, { status: 400 });
  if (!(await canAccessRecordBranch(auth.tenantId, String(auth.adminId), { shipmentId: id }))) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  const body = (await req.json().catch(() => ({}))) as { status?: unknown };
  const status = body.status as ShipmentStatus;
  if (!SHIPMENT_STATUSES.includes(status)) {
    return NextResponse.json({ error: `status must be one of ${SHIPMENT_STATUSES.join(", ")}` }, { status: 400 });
  }
  const ok = await setShipmentStatus(auth.tenantId, id, status, String(auth.adminId));
  if (!ok) return NextResponse.json({ status: "NOT_FOUND", id }, { status: 404 });
  return NextResponse.json({ ok: true, id, status });
}

export const POST = withRouteErrorLog("POST /api/bms/shipment/[id]/status", handlePOST);
