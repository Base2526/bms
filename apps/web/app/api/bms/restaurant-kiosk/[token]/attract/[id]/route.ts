import { NextResponse } from "next/server";
import { restaurantKioskScope } from "@/lib/bms/restaurantKiosk";
import { kioskAttractFile } from "@/lib/bms/restaurantKioskAttract";
import { kioskAttractImageResponse } from "@/lib/bms/restaurantKioskAttractBytes";
import { checkRestaurantKioskRateLimit } from "@/lib/bms/restaurantKioskEdge";
import { RestaurantCheckError } from "@/lib/bms/restaurantPosErrors";
import { withRouteErrorLog } from "@/lib/log/routeError";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ token: string; id: string }> };
async function handleGET(_req: Request, { params }: Context) {
  const { token, id } = await params;
  const limited = await checkRestaurantKioskRateLimit(token, "attract-media", 120);
  if (limited.status === 410) return NextResponse.json({ error: "unavailable" }, { status: 410 });
  if (limited.status !== 200) return NextResponse.json({ error: "unavailable" }, { status: limited.status });
  try {
    const scope = await restaurantKioskScope(token);
    return kioskAttractImageResponse(await kioskAttractFile(scope.tenantId, scope.locationId, id, true));
  } catch (error) {
    if (error instanceof RestaurantCheckError && error.code === "KIOSK_UNAVAILABLE")
      return NextResponse.json({ error: "unavailable" }, { status: 410 });
    if (["42P01", "42883"].includes((error as { code?: string }).code ?? ""))
      return NextResponse.json({ error: "not found" }, { status: 404 });
    throw error;
  }
}
export const GET = withRouteErrorLog("GET /api/bms/restaurant-kiosk/[token]/attract/[id]", handleGET);
