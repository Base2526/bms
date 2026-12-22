import { NextResponse, type NextRequest } from "next/server";
import { authorizePlatformAdminRoute } from "@/lib/bms/adminRouteAuth";
import { distributedRateLimit } from "@/lib/bms/rateLimit";
import {
  inspectKioskDesktopReleaseForPublisher, KIOSK_RELEASE_UUID, KioskDesktopReleaseError,
} from "@/lib/bms/kioskDesktopReleases";
import { reportRouteFailure, withRouteErrorLog } from "@/lib/log/routeError";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function handleGET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authorizePlatformAdminRoute();
  if (!auth.ok) return NextResponse.json({ code: auth.status === 401 ? "UNAUTHORIZED" : "FORBIDDEN" }, { status: auth.status });
  const releaseId = (await params).id;
  if (!KIOSK_RELEASE_UUID.test(releaseId)) return NextResponse.json({ code: "NOT_FOUND" }, { status: 404 });
  const limited = await distributedRateLimit(`kiosk-release-verify:${auth.adminId}`, 10, 10 * 60_000);
  if (!limited) return NextResponse.json({ code: "RATE_LIMIT_UNAVAILABLE" }, { status: 503 });
  if (!limited.ok) return NextResponse.json({ code: "RATE_LIMITED" }, { status: 429 });
  try {
    return NextResponse.json(await inspectKioskDesktopReleaseForPublisher(releaseId),
      { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (!(error instanceof KioskDesktopReleaseError)) reportRouteFailure("GET /api/admin/kiosk-desktop-releases/[id]/verify", error, req);
    const status = error instanceof KioskDesktopReleaseError ? error.status : 503;
    return NextResponse.json({ code: status === 404 ? "NOT_FOUND" : "RELEASE_UNAVAILABLE" }, { status });
  }
}

export const GET = withRouteErrorLog("GET /api/admin/kiosk-desktop-releases/[id]/verify", handleGET);
