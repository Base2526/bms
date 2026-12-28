import { NextResponse, type NextRequest } from "next/server";
import { checkRestaurantKioskRateLimit } from "@/lib/bms/restaurantKioskEdge";
import {
  restaurantKioskMenu, restaurantKioskMenuItem, restaurantKioskSubmissionStatus,
  restaurantKioskScope, restaurantKioskReviewQuote, submitRestaurantKioskOrder,
} from "@/lib/bms/restaurantKiosk";
import { publicErrorMessage } from "@/lib/publicErrorMessage";
import { withRouteErrorLog } from "@/lib/log/routeError";
import { readRestaurantKioskJson } from "@/lib/bms/restaurantKioskRequestBody";
import { RestaurantCheckError } from "@/lib/bms/restaurantPosErrors";
import { publicKioskAttractImages } from "@/lib/bms/restaurantKioskAttract";
import { restaurantKioskPrivateStatus } from "@/lib/bms/restaurantKioskPayment";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type RouteContext = { params: Promise<{ token: string }> };

async function limited(token: string, action: string, ceiling: number) {
  const result = await checkRestaurantKioskRateLimit(token, action, ceiling);
  if (result.status === 200) return null;
  if (result.status === 410) return NextResponse.json({ code: "KIOSK_UNAVAILABLE",
    error: "จอสั่งอาหารนี้ปิดใช้งานแล้ว" }, { status: 410, headers: { "cache-control": "no-store" } });
  return NextResponse.json({ code: result.status === 503 ? "RATE_LIMIT_UNAVAILABLE" : "RATE_LIMITED",
    error: result.status === 503
    ? "จอสั่งอาหารขัดข้องชั่วคราว กรุณาติดต่อพนักงาน"
    : "กรุณารอสักครู่แล้วลองใหม่" },
    { status: result.status, headers: { "retry-after": String(result.retryAfter),
      "cache-control": "no-store" } });
}

async function handleGET(req: NextRequest, { params }: RouteContext) {
  const token = (await params).token;
  const submissionId = req.nextUrl.searchParams.get("submissionId");
  const identity = req.nextUrl.searchParams.get("identity") === "1";
  const block = await limited(token, submissionId ? "status" : identity ? "identity" : "menu", 60);
  if (block) return block;
  try {
    if (submissionId) return NextResponse.json(await restaurantKioskSubmissionStatus(token, submissionId),
      { headers: { "cache-control": "no-store" } });
    if (identity) {
      const scope = await restaurantKioskScope(token);
      return NextResponse.json({ storeName: scope.storeName, locationName: scope.locationName },
        { headers: { "cache-control": "no-store" } });
    }
    const menu = await restaurantKioskMenu(token);
    const attractImages = await publicKioskAttractImages(token);
    // Readiness and token-bearing image URLs must never be served from a shared cache.
    return NextResponse.json({ ...menu, attractImages }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    if (!(error instanceof RestaurantCheckError)) throw error;
    return NextResponse.json({ error: publicErrorMessage(error, "จอสั่งอาหารไม่พร้อมใช้งาน") },
      { status: error instanceof RestaurantCheckError && error.code === "KIOSK_UNAVAILABLE" ? 410 : 409,
        headers: { "cache-control": "no-store" } });
  }
}

async function handlePOST(req: NextRequest, { params }: RouteContext) {
  const token = (await params).token;
  // Rate-limit before consuming an untrusted body; the streaming cap also works without Content-Length.
  const preflight = await limited(token, "post", 60);
  if (preflight) return preflight;
  let body: Record<string, unknown>;
  try { body = await readRestaurantKioskJson(req); }
  catch (error) {
    return NextResponse.json({ error: error instanceof Error && error.message === "BODY_TOO_LARGE"
      ? "คำขอใหญ่เกิน 32 KiB" : "ข้อมูลคำขอไม่ถูกต้อง" },
      { status: error instanceof Error && error.message === "BODY_TOO_LARGE" ? 413 : 400,
        headers: { "cache-control": "no-store" } });
  }
  const action = body.action === "detail" ? "detail" : body.action === "status" ? "status"
    : body.action === "quote" ? "quote" : "submit";
  const block = await limited(token, action, action === "submit" ? 10 : action === "quote" ? 30 : 60);
  if (block) return block;
  try {
    if (action === "detail") {
      return NextResponse.json(await restaurantKioskMenuItem({
        token, sku: typeof body.sku === "string" ? body.sku.trim() : "",
        size: typeof body.size === "string" ? body.size : null,
        packCode: typeof body.packCode === "string" ? body.packCode : null,
      }));
    }
    if (action === "status") {
      return NextResponse.json(await restaurantKioskPrivateStatus(token,
        typeof body.submissionId === "string" ? body.submissionId : "",
        typeof body.idempotencyKey === "string" ? body.idempotencyKey : ""),
        { headers: { "cache-control": "no-store" } });
    }
    if (action === "quote") {
      return NextResponse.json(await restaurantKioskReviewQuote({
        token, serviceMode: body.serviceMode,
        items: Array.isArray(body.items) ? body.items as any[] : [],
      }), { headers: { "cache-control": "no-store" } });
    }
    const result = await submitRestaurantKioskOrder({
      token, serviceMode: body.serviceMode,
      idempotencyKey: typeof body.idempotencyKey === "string" ? body.idempotencyKey : "",
      items: Array.isArray(body.items) ? body.items as any[] : [],
      expectedQuoteFingerprint: typeof body.quoteFingerprint === "string" ? body.quoteFingerprint : undefined,
      expectedQuoteVersion: body.quoteVersion,
      // An empty header is absent, never a failed device check that would clear the screen.
      deviceCredential: req.headers.get("x-kiosk-device-token") || undefined,
    });
    return NextResponse.json(result, { status: result.replayed ? 200 : 201 });
  } catch (error) {
    if (!(error instanceof RestaurantCheckError)) throw error;
    // Explicit codes let native clients tell "nothing was created" (PAUSED, QUOTE_CHANGED) from
    // "a proposal already exists for this key" (IDEMPOTENCY_MISMATCH). A failed device check
    // keeps 410 for existing clients but is labelled apart from a rotated URL.
    const code = error.code === "KIOSK_DEVICE_UNAVAILABLE" ? "DEVICE_UNAVAILABLE"
      : ["KIOSK_PAUSED", "QUOTE_CHANGED", "IDEMPOTENCY_MISMATCH", "KIOSK_UNAVAILABLE"].includes(error.code)
        ? error.code : undefined;
    return NextResponse.json({ code,
      error: publicErrorMessage(error, "ส่งคำขอไม่สำเร็จ กรุณาติดต่อพนักงาน") },
      { status: error.code === "KIOSK_UNAVAILABLE" || error.code === "KIOSK_DEVICE_UNAVAILABLE" ? 410 : 409,
        headers: { "cache-control": "no-store" } });
  }
}

export const GET = withRouteErrorLog("GET /api/bms/restaurant-kiosk/[token]", handleGET);
export const POST = withRouteErrorLog("POST /api/bms/restaurant-kiosk/[token]", handlePOST);
