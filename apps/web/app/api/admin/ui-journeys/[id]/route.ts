import { authorizePlatformAdminRoute } from "@/lib/bms/adminRouteAuth";
import { getPublishedUiJourneyReview, revokeUiJourneyReview, UiJourneyValidationError } from "@/lib/bms/uiJourneyReviews";
import { isUiJourneySameOrigin, readUiJourneyJson } from "@/lib/bms/uiJourneyRequest";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const auth = await authorizePlatformAdminRoute();
  if (!auth.ok) return Response.json({ error: "Unauthorized" }, { status: auth.status });
  try {
    const review = await getPublishedUiJourneyReview(auth, (await context.params).id);
    return review
      ? Response.json({ review }, { headers: { "Cache-Control": "no-store" } })
      : Response.json({ error: "Not found" }, { status: 404 });
  } catch {
    return Response.json({ error: "Review unavailable" }, { status: 503 });
  }
}

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  const auth = await authorizePlatformAdminRoute();
  if (!auth.ok) return Response.json({ error: "Unauthorized" }, { status: auth.status });
  if (!isUiJourneySameOrigin(request)) return Response.json({ error: "Invalid origin" }, { status: 403 });
  try {
    const body = await readUiJourneyJson(request, 1024);
    const revoked = await revokeUiJourneyReview(auth, (await context.params).id, (body as { confirm?: unknown })?.confirm === true);
    return revoked ? Response.json({ revoked: true }) : Response.json({ error: "Not found" }, { status: 404 });
  } catch (error) {
    if (error instanceof UiJourneyValidationError) return Response.json({ error: "Invalid request" }, { status: 400 });
    return Response.json({ error: "Could not revoke review" }, { status: 503 });
  }
}
