import { NextResponse, type NextRequest } from "next/server";
import { checkRestaurantKioskRateLimit } from "@/lib/bms/restaurantKioskEdge";
import { readRestaurantKioskJson } from "@/lib/bms/restaurantKioskRequestBody";
import { RetailKioskError, retailKioskMenu, retailKioskScope, retailKioskStatus, submitRetailKiosk } from "@/lib/bms/retailKiosk";
import { publicErrorMessage } from "@/lib/publicErrorMessage";
import { reportRouteFailure, withRouteErrorLog } from "@/lib/log/routeError";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type RouteContext = { params: Promise<{ token: string }> };

async function admitted(token: string, action: string, ceiling: number) {
  const result = await checkRestaurantKioskRateLimit(token, `retail:${action}`, ceiling);
  if (result.status === 410) return NextResponse.json({ code: "UNAVAILABLE", error: "จอนี้ไม่พร้อมใช้งาน" },
    { status: 410, headers: { "cache-control": "no-store" } });
  return result.status === 200 ? null : NextResponse.json({
    code: result.status === 503 ? "RATE_LIMIT_UNAVAILABLE" : "RATE_LIMITED",
    error: result.status === 503 ? "จอไม่พร้อมใช้งาน กรุณาติดต่อพนักงาน" : "กรุณารอสักครู่แล้วลองใหม่",
  }, { status: result.status, headers: { "retry-after": String(result.retryAfter) } });
}
function failed(error: unknown, route: string, req: NextRequest) {
  if (!(error instanceof RetailKioskError)) {
    reportRouteFailure(route, error, req);
    return NextResponse.json({
      code: "SERVER_UNAVAILABLE", error: "จอไม่พร้อมใช้งาน กรุณาติดต่อพนักงาน",
    }, { status: 503, headers: { "retry-after": "1" } });
  }
  return NextResponse.json({ code: error.code,
    error: publicErrorMessage(error, "จอไม่พร้อมใช้งาน กรุณาติดต่อพนักงาน") },
    { status: error.code === "UNAVAILABLE" ? 410 : error.code === "INVALID" ? 400 : 409,
      headers: { "cache-control": "no-store" } });
}

async function handleGET(req: NextRequest, { params }: RouteContext) {
  const token = (await params).token;
  const identity = req.nextUrl.searchParams.get("identity") === "1";
  const blocked = await admitted(token, identity ? "identity" : "menu", identity ? 60 : 20);
  if (blocked) return blocked;
  try {
    if (identity) {
      const scope = await retailKioskScope(token);
      return NextResponse.json({ storeName: scope.storeName, locationName: scope.locationName },
        { headers: { "cache-control": "no-store" } });
    }
    return NextResponse.json(await retailKioskMenu(token), { headers: { "cache-control": "no-store" } });
  }
  catch (error) { return failed(error, "GET /api/bms/retail-kiosk/[token]", req); }
}
async function handlePOST(req: NextRequest, { params }: RouteContext) {
  const token = (await params).token;
  const preflight = await admitted(token, "post", 60);
  if (preflight) return preflight;
  let body: Record<string, unknown>;
  try { body = await readRestaurantKioskJson(req); }
  catch (error) { return NextResponse.json({ error: "ข้อมูลไม่ถูกต้อง" },
    { status: error instanceof Error && error.message === "BODY_TOO_LARGE" ? 413 : 400 }); }
  const action = body.action === "status" ? "status" : body.action === "submit" ? "submit" : "invalid";
  if (action === "invalid") return NextResponse.json({ error: "คำสั่งไม่ถูกต้อง" }, { status: 400 });
  const blocked = await admitted(token, action, action === "submit" ? 10 : 60);
  if (blocked) return blocked;
  try {
    if (action === "status") return NextResponse.json(await retailKioskStatus(token,
      typeof body.submissionId === "string" ? body.submissionId : "",
      typeof body.idempotencyKey === "string" ? body.idempotencyKey : ""),
      { headers: { "cache-control": "no-store" } });
    const result = await submitRetailKiosk({ token, idempotencyKey: body.idempotencyKey, items: body.items });
    return NextResponse.json(result, { status: result.replayed ? 200 : 201,
      headers: { "cache-control": "no-store" } });
  } catch (error) { return failed(error, "POST /api/bms/retail-kiosk/[token]", req); }
}
export const GET = withRouteErrorLog("GET /api/bms/retail-kiosk/[token]", handleGET);
export const POST = withRouteErrorLog("POST /api/bms/retail-kiosk/[token]", handlePOST);
