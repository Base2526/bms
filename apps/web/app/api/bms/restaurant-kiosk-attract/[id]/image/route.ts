import { NextResponse, type NextRequest } from "next/server";
import { authorizeAdminRoute } from "@/lib/bms/adminRouteAuth";
import { kioskAttractFile, listKioskAttractImages, KioskAttractError } from "@/lib/bms/restaurantKioskAttract";
import { kioskAttractImageResponse } from "@/lib/bms/restaurantKioskAttractBytes";
import { withRouteErrorLog } from "@/lib/log/routeError";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };
async function handleGET(req: NextRequest, { params }: Context) {
  const auth = await authorizeAdminRoute("restaurant.floor.manage");
  if (!auth.ok) return NextResponse.json({ error: auth.status === 401 ? "unauthorized" : "forbidden" }, { status: auth.status });
  const locationId = req.nextUrl.searchParams.get("locationId") ?? "";
  const id = (await params).id;
  try {
    const images = await listKioskAttractImages(auth.tenantId, locationId, String(auth.adminId));
    if (!images.some((image) => image.id === id)) return NextResponse.json({ error: "not found" }, { status: 404 });
    return kioskAttractImageResponse(await kioskAttractFile(auth.tenantId, locationId, id, false));
  } catch (error) {
    if (error instanceof KioskAttractError) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
}
export const GET = withRouteErrorLog("GET /api/bms/restaurant-kiosk-attract/[id]/image", handleGET);
