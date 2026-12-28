import { NextRequest, NextResponse } from "next/server";
import { authorizePlatformAdminRoute } from "@/lib/bms/adminRouteAuth";
import { listInstallerReports } from "@/lib/bms/installerReports";
import { InstallerReportError } from "@/lib/bms/installerReportFormat";
import { withRouteErrorLog, reportRouteFailure } from "@/lib/log/routeError";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
async function handleGET(request: NextRequest) {
  const auth = await authorizePlatformAdminRoute();
  const headers = { "Cache-Control": "no-store" };
  if (!auth.ok) return NextResponse.json({ error: "unauthorized" }, { status: auth.status, headers });
  try { return NextResponse.json(await listInstallerReports(request.nextUrl.searchParams), { headers }); }
  catch (error) {
    if (error instanceof InstallerReportError) return NextResponse.json({ error: error.message }, { status: error.status, headers });
    reportRouteFailure("GET /api/admin/installer-reports", error, request);
    return NextResponse.json({ error: "reports_unavailable" }, { status: 503, headers });
  }
}

export const GET = withRouteErrorLog("GET /api/admin/installer-reports", handleGET);
