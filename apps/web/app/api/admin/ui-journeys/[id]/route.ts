import { authorizePlatformAdminRoute } from "@/lib/bms/adminRouteAuth";
import { getPublishedUiJourneyReview, revokeUiJourneyReview, UiJourneyValidationError } from "@/lib/bms/uiJourneyReviews";
import { isUiJourneySameOrigin, readUiJourneyJson } from "@/lib/bms/uiJourneyRequest";
import { withRouteErrorLog, reportRouteFailure } from "@/lib/log/routeError";

export const dynamic = "force-dynamic";

async function handleGET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const auth = await authorizePlatformAdminRoute();
  if (!auth.ok) return Response.json({ error: "Unauthorized" }, { status: auth.status });
  try {
    const review = await getPublishedUiJourneyReview(auth, (await context.params).id);
    return review
      ? Response.json({ review }, { headers: { "Cache-Control": "no-store" } })
      : Response.json({ error: "Not found" }, { status: 404 });
  } catch (error) {
    reportRouteFailure("GET /api/admin/ui-journeys/[id]", error);
    return Response.json({ error: "Review unavailable" }, { status: 503 });
  }
}

async function handleDELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  const auth = await authorizePlatformAdminRoute();
  if (!auth.ok) return Response.json({ error: "Unauthorized" }, { status: auth.status });
  if (!isUiJourneySameOrigin(request)) return Response.json({ error: "Invalid origin" }, { status: 403 });
  try {
    const body = await readUiJourneyJson(request, 1024);
    const revoked = await revokeUiJourneyReview(auth, (await context.params).id, (body as { confirm?: unknown })?.confirm === true);
    return revoked ? Response.json({ revoked: true }) : Response.json({ error: "Not found" }, { status: 404 });
  } catch (error) {
    if (error instanceof UiJourneyValidationError) return Response.json({ error: "Invalid request" }, { status: 400 });
    reportRouteFailure("DELETE /api/admin/ui-journeys/[id]", error, request);
    return Response.json({ error: "Could not revoke review" }, { status: 503 });
  }
}

export const GET = withRouteErrorLog("GET /api/admin/ui-journeys/[id]", handleGET);
export const DELETE = withRouteErrorLog("DELETE /api/admin/ui-journeys/[id]", handleDELETE);
