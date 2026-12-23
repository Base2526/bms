import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { authorizeAdminRoute } from "@/lib/bms/adminRouteAuth";
import { buffetExportDoc } from "@/lib/bms/buffetExport";
import { buildPdf, buildXlsx } from "@/lib/bms/documentGenerator";
import { withRouteErrorLog } from "@/lib/log/routeError";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** ?type=run&id= | ?type=plan&id= | ?type=report&from=&to=&locationId=&packageId= — plus format=xlsx|pdf and lang=th|en. */
async function handleGET(request: NextRequest) {
  const q = request.nextUrl.searchParams, type = q.get("type") ?? "";
  if (!["run", "plan", "report"].includes(type)) return NextResponse.json({ error: "invalid parameters" }, { status: 400 });
  // Same permissions as the GraphQL reads that show these figures.
  const auth = await authorizeAdminRoute("buffet.view");
  if (!auth.ok) return NextResponse.json({ error: auth.status === 401 ? "unauthorized" : "forbidden" }, { status: auth.status });
  if (type !== "plan") {
    const sales = await authorizeAdminRoute("report.view");
    if (!sales.ok) return NextResponse.json({ error: "forbidden" }, { status: sales.status });
  }
  const format = q.get("format") === "pdf" ? "pdf" : "xlsx", lang = q.get("lang") === "en" ? "en" : "th";
  const result = await buffetExportDoc(auth.tenantId, String(auth.adminId), { type, id: q.get("id"), lang,
    filter: { from: q.get("from"), to: q.get("to"), locationId: q.get("locationId"), packageId: q.get("packageId") } });
  if (!("doc" in result)) return NextResponse.json({ error: result.status }, { status: result.status === "INVALID_INPUT" || result.status === "REPORT_TOO_LARGE" ? 400 : 404 });
  const body = format === "pdf" ? await buildPdf(result.doc) : buildXlsx(result.doc);
  return new NextResponse(new Uint8Array(body), { status: 200, headers: {
    "Content-Type": format === "pdf" ? "application/pdf" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "Content-Disposition": `attachment; filename="${result.name}.${format}"`,
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  } });
}

export const GET = withRouteErrorLog("GET /api/bms/buffet/export", handleGET);
