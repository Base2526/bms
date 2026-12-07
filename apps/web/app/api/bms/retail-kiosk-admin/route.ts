import { NextResponse, type NextRequest } from "next/server";
import { authorizeAdminRoute } from "@/lib/bms/adminRouteAuth";
import { userCanAccessLocation } from "@/lib/bms/locations";
import { issueRetailKiosk, retailKioskAdminState, RetailKioskError,
  setRetailKioskProduct } from "@/lib/bms/retailKiosk";
import { readRestaurantKioskJson } from "@/lib/bms/restaurantKioskRequestBody";
import { withRouteErrorLog } from "@/lib/log/routeError";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
async function access(locationId: string) {
  const auth = await authorizeAdminRoute("retail.kiosk.manage");
  if (!auth.ok) return { ok: false as const,
    response: NextResponse.json({ error: "Unauthorized" }, { status: auth.status }) };
  if (!UUID.test(locationId)) return { ok: false as const,
    response: NextResponse.json({ error: "สาขาไม่ถูกต้อง" }, { status: 400 }) };
  if (!await userCanAccessLocation(auth.tenantId, String(auth.adminId), locationId))
    return { ok: false as const,
      response: NextResponse.json({ error: "ไม่มีสิทธิ์จัดการสาขานี้" }, { status: 403 }) };
  return { ok: true as const, auth };
}
function failed(error: unknown) {
  if (!(error instanceof RetailKioskError)) throw error;
  return NextResponse.json({ error: error.message },
    { status: error.code === "INVALID" ? 400 : error.code === "UNAVAILABLE" ? 404 : 409 });
}
async function handleGET(req: NextRequest) {
  const locationId = req.nextUrl.searchParams.get("locationId") ?? "";
  const actor = await access(locationId);
  if (!actor.ok) return actor.response;
  try { return NextResponse.json(await retailKioskAdminState(actor.auth.tenantId, locationId),
    { headers: { "cache-control": "no-store" } }); }
  catch (error) { return failed(error); }
}
async function handlePOST(req: NextRequest) {
  let body: Record<string, unknown>;
  try { body = await readRestaurantKioskJson(req); }
  catch (error) { return NextResponse.json({ error: "ข้อมูลไม่ถูกต้อง" },
    { status: error instanceof Error && error.message === "BODY_TOO_LARGE" ? 413 : 400 }); }
  const locationId = typeof body.locationId === "string" ? body.locationId : "";
  const actor = await access(locationId);
  if (!actor.ok) return actor.response;
  if (body.confirmed !== true) return NextResponse.json({ error: "ต้องยืนยันการเปลี่ยนแปลง" }, { status: 400 });
  try {
    if (["issue", "rotate", "disable"].includes(String(body.action))) {
      const result = await issueRetailKiosk({ tenantId: actor.auth.tenantId, locationId,
        actorUserId: String(actor.auth.adminId), action: body.action as "issue" | "rotate" | "disable" });
      return NextResponse.json(result, { headers: { "cache-control": "no-store" } });
    }
    if (body.action === "product") {
      if (typeof body.enabled !== "boolean") return NextResponse.json({ error: "สถานะสินค้าไม่ถูกต้อง" }, { status: 400 });
      await setRetailKioskProduct({ tenantId: actor.auth.tenantId, locationId,
        actorUserId: String(actor.auth.adminId), sku: typeof body.sku === "string" ? body.sku : "",
        enabled: body.enabled });
      return NextResponse.json({ status: "SAVED" });
    }
    return NextResponse.json({ error: "คำสั่งไม่ถูกต้อง" }, { status: 400 });
  } catch (error) { return failed(error); }
}
export const GET = withRouteErrorLog("GET /api/bms/retail-kiosk-admin", handleGET);
export const POST = withRouteErrorLog("POST /api/bms/retail-kiosk-admin", handlePOST);
