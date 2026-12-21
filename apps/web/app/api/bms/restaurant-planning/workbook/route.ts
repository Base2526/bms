import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { authorizeAdminRoute } from "@/lib/bms/adminRouteAuth";
import { userCanAccessLocation, getLocation } from "@/lib/bms/locations";
import { getStoreProfile } from "@/lib/bms/storeProfile";
import { buildRestaurantLaunchReportDoc, buildRestaurantLaunchWorkbook } from "@/lib/bms/restaurantLaunchWorkbook";
import { buildPdf } from "@/lib/bms/documentGenerator";
import { previewRestaurantPricePlan } from "@/lib/bms/restaurantPricePlans";
import { audit } from "@/lib/bms/audit";
import { withRouteErrorLog } from "@/lib/log/routeError";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const safeName = (value: unknown, fallback: string) => String(value ?? fallback).replace(/[^\p{L}\p{N}_ -]/gu, "_").slice(0, 80) || fallback;

async function handlePOST(request: NextRequest) {
  const auth = await authorizeAdminRoute("report.view");
  if (!auth.ok) return NextResponse.json({ error: auth.status === 401 ? "unauthorized" : "forbidden" }, { status: auth.status });
  const productAccess = await authorizeAdminRoute("product.view");
  if (!productAccess.ok) return NextResponse.json({ error: productAccess.status === 401 ? "unauthorized" : "forbidden" }, { status: productAccess.status });
  const size = Number(request.headers.get("content-length") ?? 0);
  if (Number.isFinite(size) && size > 131072) return NextResponse.json({ error: "request too large" }, { status: 413 });
  const raw = await request.text();
  if (raw.length > 131072) return NextResponse.json({ error: "request too large" }, { status: 413 });
  const body = (() => { try { return JSON.parse(raw); } catch { return null; } })() as any;
  if (!body || typeof body !== "object" || Array.isArray(body) || (body.locationId != null && !UUID.test(String(body.locationId))))
    return NextResponse.json({ error: "invalid parameters" }, { status: 400 });

  const locationId = body.locationId == null ? null : String(body.locationId);
  if (locationId) {
    const location = await getLocation(auth.tenantId, locationId);
    if (!location || location.active !== true || !(await userCanAccessLocation(auth.tenantId, String(auth.adminId), locationId)))
      return NextResponse.json({ error: "not found" }, { status: 404 });
  }
  const profile = await getStoreProfile(auth.tenantId);
  const currency = String(profile.currency ?? "").toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) return NextResponse.json({ error: "store currency is not configured" }, { status: 409 });
  if (body.format === "pdf") {
    let pdf: Buffer;
    try {
      pdf = await buildPdf(buildRestaurantLaunchReportDoc({ input: body.input, planTitle: body.planTitle, scenarioTitle: body.scenarioTitle,
        currency, language: body.language === "en" ? "en" : "th" }));
    } catch {
      return NextResponse.json({ error: "invalid planning input" }, { status: 400 });
    }
    await audit(auth.ctx, "restaurant.launch_workbook_export", safeName(body.scenarioTitle, "plan"), { locationId, format: "pdf" });
    return new NextResponse(new Uint8Array(pdf), { status: 200, headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="restaurant-opening-plan.pdf"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    } });
  }
  if (body.format != null && body.format !== "xlsx") return NextResponse.json({ error: "invalid format" }, { status: 400 });
  let menuResult: { input: unknown; result: { estimate: any; scenarios: any[] } } | null = null;
  if (body.menuPlan != null) {
    if (!body.menuPlan || typeof body.menuPlan !== "object" || Array.isArray(body.menuPlan))
      return NextResponse.json({ error: "invalid menu plan" }, { status: 400 });
    try {
      const result = await previewRestaurantPricePlan(auth.tenantId, body.menuPlan, String(auth.adminId));
      if (result.status !== "OK") return NextResponse.json({ error: "menu plan could not be calculated", code: result.errorCode }, { status: result.status === "NOT_FOUND" ? 404 : 400 });
      menuResult = { input: body.menuPlan, result };
    } catch (error) {
      if (error instanceof Error && error.message === "VALUATION_FORBIDDEN") return NextResponse.json({ error: "forbidden" }, { status: 403 });
      throw error;
    }
  }
  let workbook: Buffer;
  try {
    workbook = buildRestaurantLaunchWorkbook({ input: body.input, planTitle: body.planTitle, scenarioTitle: body.scenarioTitle,
      currency, language: body.language === "en" ? "en" : "th", menuResult });
  } catch {
    return NextResponse.json({ error: "invalid planning input" }, { status: 400 });
  }
  await audit(auth.ctx, "restaurant.launch_workbook_export", safeName(body.scenarioTitle, "plan"), { locationId });
  const filename = "restaurant-opening-plan.xlsx";
  return new NextResponse(new Uint8Array(workbook), { status: 200, headers: {
    "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "Content-Disposition": `attachment; filename="${filename}"`,
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  } });
}

export const POST = withRouteErrorLog("POST /api/bms/restaurant-planning/workbook", handlePOST);
