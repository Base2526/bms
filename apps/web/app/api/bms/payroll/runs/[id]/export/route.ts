import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { authorizeAdminRoute } from "@/lib/bms/adminRouteAuth";
import { getPayrollRunForExport, type PayrollRunExport } from "@/lib/bms/payroll";
import { buildPayrollReportDoc } from "@/lib/bms/payrollExport";
import { buildPdf, buildXlsx } from "@/lib/bms/documentGenerator";
import { recordSecurityEvent } from "@/lib/bms/securityEvents";
import { withRouteErrorLog } from "@/lib/log/routeError";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function handleGET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  // Same permission as the GraphQL workspace read that shows these figures.
  const auth = await authorizeAdminRoute("payroll.view");
  if (!auth.ok) return NextResponse.json({ error: auth.status === 401 ? "unauthorized" : "forbidden" }, { status: auth.status });
  const { id } = await context.params;
  const format = request.nextUrl.searchParams.get("format") === "pdf" ? "pdf" : "xlsx";
  const language = request.nextUrl.searchParams.get("lang") === "en" ? "en" : "th";
  if (!UUID.test(id)) return NextResponse.json({ error: "invalid parameters" }, { status: 400 });
  const result = await getPayrollRunForExport(auth.tenantId, String(auth.adminId), id);
  // A run outside the caller's branches answers exactly like a missing one.
  if (result.status !== "OK") return NextResponse.json({ error: "not found" }, { status: 404 });
  // `in` narrowing here type-checked or not depending on the incremental build order.
  const found = result as { status: "OK" } & PayrollRunExport;
  const doc = buildPayrollReportDoc({ run: found.run as any, ruleSet: found.ruleSet as any, locationName: found.locationName,
    locationNames: found.locationNames, language });
  const body = format === "pdf" ? await buildPdf(doc) : buildXlsx(doc);
  await recordSecurityEvent({
    tenantId: auth.tenantId, actorUserId: String(auth.adminId),
    event: "access.sensitive_read", outcome: "SUCCESS", source: "ADMIN_PAYROLL_EXPORT",
    meta: { resourceKind: "payroll_run", resourceId: id, format },
  });
  const filename = `payroll-${found.run.periodMonth}-${found.run.status.toLowerCase()}.${format}`;
  return new NextResponse(new Uint8Array(body), { status: 200, headers: {
    "Content-Type": format === "pdf" ? "application/pdf" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "Content-Disposition": `attachment; filename="${filename}"`,
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  } });
}

export const GET = withRouteErrorLog("GET /api/bms/payroll/runs/[id]/export", handleGET);
