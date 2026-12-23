import { NextResponse, type NextRequest } from "next/server";
import { posBuffetCatalog } from "@/lib/bms/buffetPos";
import { withRouteErrorLog } from "@/lib/log/routeError";
import { authenticateRestaurantRead } from "../routeAuth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Active packages at this device's branch with today's server price. Selling goes through
// POST /api/pos/restaurant/checks/[id] { action: "add_buffet" }, which re-checks everything.
async function handleGET(req: NextRequest) {
  const auth = await authenticateRestaurantRead(req);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  return NextResponse.json(await posBuffetCatalog(auth.device.tenantId, auth.device.locationId, req.nextUrl.searchParams.get("checkId")));
}

export const GET = withRouteErrorLog("GET /api/pos/restaurant/buffet", handleGET);
