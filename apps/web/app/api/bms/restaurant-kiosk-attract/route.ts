import { NextResponse, type NextRequest } from "next/server";
import { authorizeAdminRoute } from "@/lib/bms/adminRouteAuth";
import { changeKioskAttractImage, KioskAttractError, listKioskAttractImages } from "@/lib/bms/restaurantKioskAttract";
import { withRouteErrorLog } from "@/lib/log/routeError";
import { query } from "@/lib/db";
import { deleteStoredFile } from "@/lib/storage";
import { isKioskAttractLocationId } from "@/lib/kioskAttract";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const failure = (error: unknown) => error instanceof KioskAttractError
  ? NextResponse.json({ error: error.message }, { status: error.status }) : null;

async function handleGET(req: NextRequest) {
  const auth = await authorizeAdminRoute("restaurant.floor.manage");
  if (!auth.ok) return NextResponse.json({ error: auth.status === 401 ? "unauthorized" : "forbidden" }, { status: auth.status });
  const locationId = req.nextUrl.searchParams.get("locationId") ?? "";
  if (!isKioskAttractLocationId(locationId)) return NextResponse.json({ error: "invalid location" }, { status: 400 });
  try { return NextResponse.json({ images: await listKioskAttractImages(auth.tenantId, locationId, String(auth.adminId)) }); }
  catch (error) { return failure(error) ?? Promise.reject(error); }
}
async function handlePOST(req: NextRequest) {
  const auth = await authorizeAdminRoute("restaurant.floor.manage");
  if (!auth.ok) return NextResponse.json({ error: auth.status === 401 ? "unauthorized" : "forbidden" }, { status: auth.status });
  const body = await req.json().catch(() => null);
  if (!body || !isKioskAttractLocationId(body.locationId) || !isKioskAttractLocationId(body.id))
    return NextResponse.json({ error: "invalid request" }, { status: 400 });
  try {
    const deletedFileId = await changeKioskAttractImage(auth.tenantId, body.locationId, String(auth.adminId), body.id, body.change);
    if (deletedFileId) {
      // Publication has already been removed atomically. Storage cleanup is best effort.
      const removed = await query<{ relpath: string }>(`UPDATE files SET deleted_at=now()
        WHERE tenant_id=$1 AND id=$2 RETURNING relpath`, [auth.tenantId, deletedFileId]).catch(() => null);
      if (removed?.rows[0]) await deleteStoredFile(removed.rows[0].relpath).catch(() => {});
    }
    return NextResponse.json({ ok: true });
  } catch (error) { return failure(error) ?? Promise.reject(error); }
}
export const GET = withRouteErrorLog("GET /api/bms/restaurant-kiosk-attract", handleGET);
export const POST = withRouteErrorLog("POST /api/bms/restaurant-kiosk-attract", handlePOST);
