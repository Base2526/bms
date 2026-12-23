import { authorizePlatformAdminRoute } from "@/lib/bms/adminRouteAuth";
import { getPublishedUiJourneyAsset } from "@/lib/bms/uiJourneyReviews";
import { withRouteErrorLog, reportRouteFailure } from "@/lib/log/routeError";

export const dynamic = "force-dynamic";

async function handleGET(request: Request, context: { params: Promise<{ id: string }> }) {
  const auth = await authorizePlatformAdminRoute();
  if (!auth.ok) return Response.json({ error: "Unauthorized" }, { status: auth.status });
  try {
    const path = new URL(request.url).searchParams.get("path") ?? "";
    const asset = await getPublishedUiJourneyAsset(auth, (await context.params).id, path);
    if (!asset) return Response.json({ error: "Not found" }, { status: 404 });
    return new Response(new Uint8Array(asset.bytes), {
      headers: {
        "Content-Type": asset.mime_type,
        "Content-Disposition": asset.mime_type.startsWith("image/") ? "inline" : "attachment; filename=review-evidence.txt",
        "Content-Length": String(asset.bytes.length),
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
      },
    });
  } catch (error) {
    reportRouteFailure("GET /api/admin/ui-journeys/[id]/asset", error, request);
    return Response.json({ error: "Not found" }, { status: 404 });
  }
}

export const GET = withRouteErrorLog("GET /api/admin/ui-journeys/[id]/asset", handleGET);
