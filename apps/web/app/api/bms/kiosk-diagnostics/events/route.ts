import { NextResponse, type NextRequest } from "next/server";
import { kioskDeviceIdentity } from "@/lib/bms/kioskDeviceIdentity";
import { checkRestaurantKioskRateLimit } from "@/lib/bms/restaurantKioskEdge";
import { recordSupportEventsDetailed } from "@/lib/bms/supportDiagnostics";
import { readBoundedWebhookText } from "@/lib/bms/webhookBody";
import { withRouteErrorLog } from "@/lib/log/routeError";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "no-store" };

/**
 * Coded events from a customer Kiosk shell. The device credential only lets a screen report about
 * itself: shop, branch, device and workflow come from it, and nothing can be read back here.
 */
async function handlePOST(req: NextRequest) {
  const credential = req.headers.get("x-kiosk-device-token") ?? "";
  // Before the database lookup, so an unknown credential cannot be used to load it.
  const admission = await checkRestaurantKioskRateLimit(credential, "diagnostics", 30);
  if (admission.status === 410) return NextResponse.json({ error: "เครื่องไม่พร้อมใช้งาน" }, { status: 401, headers: NO_STORE });
  if (admission.status !== 200) {
    return NextResponse.json(
      { code: admission.status === 503 ? "RATE_LIMIT_UNAVAILABLE" : "RATE_LIMITED", error: "ส่งเหตุการณ์ถี่เกินไป กรุณารอ" },
      { status: admission.status, headers: { ...NO_STORE, "retry-after": String(admission.retryAfter) } },
    );
  }
  const device = await kioskDeviceIdentity(credential);
  if (!device) return NextResponse.json({ error: "เครื่องไม่พร้อมใช้งาน" }, { status: 401, headers: NO_STORE });

  const payload = await readBoundedWebhookText(req, 256 * 1024);
  if (!payload.ok) return NextResponse.json({ error: payload.error }, { status: payload.status, headers: NO_STORE });
  let body: { events?: unknown } | null;
  try { body = JSON.parse(payload.text); }
  catch { return NextResponse.json({ error: "invalid JSON payload" }, { status: 400, headers: NO_STORE }); }
  const events = Array.isArray(body?.events) ? body.events : [];
  if (!events.length) return NextResponse.json({ error: "events required" }, { status: 400, headers: NO_STORE });

  const result = await recordSupportEventsDetailed({
    tenantId: device.tenantId,
    actorId: `kiosk:${device.deviceId}`,
    kioskWorkflow: device.workflow,
    events: events.map((event: any) => ({
      eventId: event?.eventId,
      occurredAt: event?.occurredAt,
      action: event?.action,
      status: event?.status,
      correlationId: event?.correlationId ?? null,
      context: event?.context,
      category: "kiosk",
      // A Kiosk device never changes branch, so this is also where it was when the event happened.
      locationId: device.locationId,
      deviceId: device.deviceId,
      sessionId: null,
    })),
  });
  return NextResponse.json(result, { headers: NO_STORE });
}

export const POST = withRouteErrorLog("POST /api/bms/kiosk-diagnostics/events", handlePOST);
