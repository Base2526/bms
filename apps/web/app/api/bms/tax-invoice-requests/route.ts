import { NextResponse, type NextRequest } from "next/server";
import { authorizeAdminRoute } from "@/lib/bms/adminRouteAuth";
import {
  listTaxRequests,
  reviewTaxRequest,
  TaxRequestError,
} from "@/lib/bms/taxInvoiceRequests";
import {
  readRetailLocalJSON,
  RetailLocalRequestBodyError,
} from "@/lib/bms/retailLocalRequestBody";
import { taxRequestConfiguration } from "@/lib/bms/taxRequestToken";
import { processTaxRequestEmail, TaxRequestEmailError } from "@/lib/bms/taxRequestEmail";
import { getTenantId } from "@/lib/bms/tenant";
import { withRouteErrorLog, reportRouteFailure } from "@/lib/log/routeError";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
function failure(routeName: string, error: unknown, req: NextRequest) {
  const status =
    error instanceof TaxRequestError ||
    error instanceof TaxRequestEmailError ||
    error instanceof RetailLocalRequestBodyError
      ? error.status
      : (error as any)?.extensions?.code === "FORBIDDEN"
      ? 403
      : 500;
  if (status === 500) reportRouteFailure(routeName, error, req);
  return NextResponse.json(
    {
      error:
        status === 500
          ? "โหลดคำขอไม่สำเร็จ"
          : error instanceof Error
          ? error.message
          : "ไม่มีสิทธิ์",
    },
    { status, headers }
  );
}
async function handleGET(req: NextRequest) {
  const auth = await authorizeAdminRoute("tax.document.view");
  if (!auth.ok)
    return NextResponse.json(
      { error: "unauthorized" },
      { status: auth.status, headers }
    );
  try {
    return NextResponse.json(
      await listTaxRequests(
        auth.ctx,
        req.nextUrl.searchParams.get("status") || "PENDING",
        Number(req.nextUrl.searchParams.get("offset") || 0)
      ),
      { headers }
    );
  } catch (error) {
    return failure("GET /api/bms/tax-invoice-requests", error, req);
  }
}
async function handlePOST(req: NextRequest) {
  const auth = await authorizeAdminRoute("tax.document.issue");
  if (!auth.ok)
    return NextResponse.json(
      { error: "unauthorized" },
      { status: auth.status, headers }
    );
  const origin = req.headers.get("origin");
  if (
    !origin ||
    (origin !== req.nextUrl.origin &&
      origin !== taxRequestConfiguration().origin)
  )
    return NextResponse.json(
      { error: "invalid origin" },
      { status: 403, headers }
    );
  try {
    const result = await reviewTaxRequest(auth.ctx, (await readRetailLocalJSON(req)) as any);
    // Issuance and outbox are committed. A delivery problem must not turn this into an issuance failure.
    if (result.emailId) {
      try { await processTaxRequestEmail(getTenantId(auth.ctx), result.emailId); }
      catch { /* The durable queue remains visible and the scheduler can recover it. */ }
    }
    return NextResponse.json(result, { headers });
  } catch (error) {
    return failure("POST /api/bms/tax-invoice-requests", error, req);
  }
}

export const GET = withRouteErrorLog("GET /api/bms/tax-invoice-requests", handleGET);
export const POST = withRouteErrorLog("POST /api/bms/tax-invoice-requests", handlePOST);
