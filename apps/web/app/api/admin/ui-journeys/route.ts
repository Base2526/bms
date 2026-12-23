import { authorizePlatformAdminRoute } from "@/lib/bms/adminRouteAuth";
import { listPublishedUiJourneyReviews, publishUiJourneyReview, UiJourneyValidationError } from "@/lib/bms/uiJourneyReviews";
import { rateLimit } from "@/lib/bms/rateLimit";
import { isUiJourneySameOrigin, readUiJourneyJson } from "@/lib/bms/uiJourneyRequest";
import { withRouteErrorLog, reportRouteFailure } from "@/lib/log/routeError";

export const dynamic = "force-dynamic";
const MAX_BODY = 36 * 1024 * 1024;

async function handleGET() {
  const auth = await authorizePlatformAdminRoute();
  if (!auth.ok) return Response.json({ error: "Unauthorized" }, { status: auth.status });
  try {
    const reviews = await listPublishedUiJourneyReviews(auth);
    return Response.json({ reviews }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    reportRouteFailure("GET /api/admin/ui-journeys", error);
    return Response.json({ error: "Reviews unavailable" }, { status: 503 });
  }
}

async function handlePOST(request: Request) {
  const auth = await authorizePlatformAdminRoute();
  if (!auth.ok) return Response.json({ error: "Unauthorized" }, { status: auth.status });
  if (!isUiJourneySameOrigin(request)) return Response.json({ error: "Invalid origin" }, { status: 403 });
  try {
    const limit = await rateLimit(`ui-journey-publish:${auth.adminId}`, 5, 60_000);
    if (!limit.ok) return Response.json({ error: "Too many requests" }, { status: 429 });
    const body = await readUiJourneyJson(request, MAX_BODY);
    const id = await publishUiJourneyReview(auth, body as Parameters<typeof publishUiJourneyReview>[1]);
    return Response.json({ id }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof UiJourneyValidationError) return Response.json({ error: error.message }, { status: 400 });
    reportRouteFailure("POST /api/admin/ui-journeys", error, request);
    return Response.json({ error: "Could not publish review" }, { status: 503 });
  }
}

export const GET = withRouteErrorLog("GET /api/admin/ui-journeys", handleGET);
export const POST = withRouteErrorLog("POST /api/admin/ui-journeys", handlePOST);
