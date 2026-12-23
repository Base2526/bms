// GET /api/bms/reports/top-products?from=&to=&limit=   [signed admin + RBAC · tenant จาก session]
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { getTopSellingProducts } from "@/lib/bms/reports";
import { authorizeAdminRoute } from "@/lib/bms/adminRouteAuth";
import { requireBusinessModules } from "@/lib/bms/permissions";
import { reportRouteScope } from "../scope";
import { withRouteErrorLog } from "@/lib/log/routeError";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function handleGET(req: NextRequest) {
  const auth = await authorizeAdminRoute("report.view");
  if (!auth.ok) return NextResponse.json({ error: auth.status === 401 ? "unauthorized" : "forbidden" }, { status: auth.status });
  try { await requireBusinessModules(auth.ctx, ["POS", "ORDERS"], "report.view"); }
  catch { return NextResponse.json({ error: "forbidden" }, { status: 403 }); }
  const url = new URL(req.url);
  const scope = await reportRouteScope(auth, url);
  if (!scope.ok) return scope.response;
  const rows = await getTopSellingProducts(
    auth.tenantId,
    url.searchParams.get("from"),
    url.searchParams.get("to"),
    Number(url.searchParams.get("limit")) || 10,
    scope.locationId
  );
  return NextResponse.json({ products: rows });
}

export const GET = withRouteErrorLog("GET /api/bms/reports/top-products", handleGET);
