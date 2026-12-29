import { cookies } from "next/headers";
import { authorizePlatformAdminRoute } from "@/lib/bms/adminRouteAuth";
import { renderVideoGuide } from "@/lib/bms/videoGuide";
import { withRouteErrorLog } from "@/lib/log/routeError";

export const dynamic = "force-dynamic";

async function handleGET() {
  const auth = await authorizePlatformAdminRoute();
  if (!auth.ok) return Response.json({ error: "Unauthorized" }, { status: auth.status, headers: { "Cache-Control": "no-store" } });
  const { html, headers } = await renderVideoGuide((await cookies()).get("theme")?.value);
  return new Response(html, { headers });
}

export const GET = withRouteErrorLog("GET /api/admin/video-guide", handleGET);
