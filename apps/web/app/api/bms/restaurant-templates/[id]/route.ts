import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { authorizeAdminRoute } from "@/lib/bms/adminRouteAuth";
import { buildPdf } from "@/lib/bms/documentGenerator";
import { findRestaurantTemplate } from "@/lib/bms/restaurantTemplates";
import { asFormTemplate, buildTemplateReportDoc, buildTemplateWorkbook } from "@/lib/bms/restaurantTemplateExport";
import { withRouteErrorLog } from "@/lib/log/routeError";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Static blank forms from the restaurant/café template catalogue. No tenant data is read or
// written, so there is no audit row; the route still requires an authenticated report viewer.
async function handleGET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await authorizeAdminRoute("report.view");
  if (!auth.ok) return NextResponse.json({ error: auth.status === 401 ? "unauthorized" : "forbidden" }, { status: auth.status });
  const { id } = await context.params;
  const template = /^[a-z0-9-]{3,60}$/.test(id) ? asFormTemplate(findRestaurantTemplate(id)) : null;
  if (!template) return NextResponse.json({ error: "not found" }, { status: 404 });
  const format = request.nextUrl.searchParams.get("format") ?? "xlsx";
  const lang = request.nextUrl.searchParams.get("lang") === "en" ? "en" : "th";
  if (format !== "xlsx" && format !== "pdf") return NextResponse.json({ error: "invalid format" }, { status: 400 });
  const body = format === "pdf" ? await buildPdf(buildTemplateReportDoc(template, lang)) : buildTemplateWorkbook(template, lang);
  return new NextResponse(new Uint8Array(body), { status: 200, headers: {
    "Content-Type": format === "pdf" ? "application/pdf" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "Content-Disposition": `attachment; filename="bms-${template.id}-${lang}.${format}"`,
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  } });
}

export const GET = withRouteErrorLog("GET /api/bms/restaurant-templates/[id]", handleGET);
