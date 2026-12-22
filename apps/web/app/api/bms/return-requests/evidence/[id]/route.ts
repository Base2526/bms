import { createHash } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { authorizeAdminRoute } from "@/lib/bms/adminRouteAuth";
import { rateLimit } from "@/lib/bms/rateLimit";
import { readCustomerReturnEvidence } from "@/lib/bms/customerReturnRequests";
import { withRouteErrorLog } from "@/lib/log/routeError";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function handleGET(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const token = req.nextUrl.searchParams.get("t");
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const digest = createHash("sha256").update(token || ip).digest("hex");
  const limited = await rateLimit(`customer-return-evidence:${digest}`, 30, 60_000);
  if (!limited.ok) return new NextResponse(null, { status: 429, headers: { "Cache-Control": "private, no-store" } });
  let result;
  if (token) result = await readCustomerReturnEvidence({ id, token });
  else {
    const auth = await authorizeAdminRoute("order.return");
    if (!auth.ok) return new NextResponse(null, { status: auth.status, headers: { "Cache-Control": "private, no-store" } });
    result = await readCustomerReturnEvidence({ id, tenantId: auth.tenantId, actorId: String(auth.adminId) });
  }
  if (!result) return new NextResponse(null, { status: 404, headers: { "Cache-Control": "private, no-store" } });
  return new NextResponse(new Uint8Array(result.bytes), { status: 200, headers: {
    "Content-Type": result.mime, "Content-Disposition": "inline", "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer",
  } });
}

export const GET = withRouteErrorLog("GET /api/bms/return-requests/evidence/[id]", handleGET);
