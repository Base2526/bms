import { NextRequest, NextResponse } from "next/server";
import { authorizePlatformAdminRoute } from "@/lib/bms/adminRouteAuth";
import { listRetailLocalInstallations } from "@/lib/bms/retailLocalInstallations";
import { withRouteErrorLog, reportRouteFailure } from "@/lib/log/routeError";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
async function handleGET(request: NextRequest) {
  const auth = await authorizePlatformAdminRoute();
  const headers = { "Cache-Control": "no-store" };
  if (!auth.ok) return NextResponse.json({ error: "unauthorized" }, { status: auth.status, headers });
  try { return NextResponse.json(await listRetailLocalInstallations(request.nextUrl.searchParams), { headers }); }
  catch (error) {
    reportRouteFailure("GET /api/admin/retail-local/installations", error, request);
    return NextResponse.json({ error: "installation_registry_unavailable" }, { status: 503, headers });
  }
}

export const GET = withRouteErrorLog("GET /api/admin/retail-local/installations", handleGET);
