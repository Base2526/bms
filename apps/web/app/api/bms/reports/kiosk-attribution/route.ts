import { NextResponse, type NextRequest } from "next/server";
import { authorizeAdminRoute } from "@/lib/bms/adminRouteAuth";
import { requireBusinessModules } from "@/lib/bms/permissions";
import { userCanAccessLocation } from "@/lib/bms/locations";
import { getRestaurantKioskAttribution } from "@/lib/bms/restaurantKioskAttribution";
import { withRouteErrorLog } from "@/lib/log/routeError";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function handleGET(req: NextRequest) {
  const auth = await authorizeAdminRoute("report.view");
  if (!auth.ok) return NextResponse.json({ code: auth.status === 401 ? "UNAUTHORIZED" : "FORBIDDEN" }, { status: auth.status });
  try { await requireBusinessModules(auth.ctx, ["POS"], "report.view"); }
  catch { return NextResponse.json({ code: "FORBIDDEN" }, { status: 403 }); }
  const from = req.nextUrl.searchParams.get("from") ?? "";
  const to = req.nextUrl.searchParams.get("to") ?? "";
  const locationId = req.nextUrl.searchParams.get("locationId");
  if (locationId && (!UUID.test(locationId)
    || !await userCanAccessLocation(auth.tenantId, String(auth.adminId), locationId))) {
    return NextResponse.json({ code: "FORBIDDEN" }, { status: 403 });
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) {
    return NextResponse.json({ code: "INVALID_RANGE" }, { status: 400 });
  }
  try {
    const report = await getRestaurantKioskAttribution({
      tenantId: auth.tenantId, actorId: String(auth.adminId), from, to, locationId,
    });
    return NextResponse.json(report, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("Invalid report")) {
      return NextResponse.json({ code: "INVALID_RANGE" }, { status: 400 });
    }
    throw error;
  }
}

export const GET = withRouteErrorLog("GET /api/bms/reports/kiosk-attribution", handleGET);
