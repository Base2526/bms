import { NextResponse } from "next/server";
import type { AdminRouteAuth } from "@/lib/bms/adminRouteAuth";
import { REPORT_SCOPE_MESSAGES, resolveReportLocationScope } from "@/lib/bms/locations";

/** Apply the same single-branch rule as the GraphQL report queries, including when the filter is absent. */
export async function reportRouteScope(auth: Extract<AdminRouteAuth, { ok: true }>, url: URL) {
  const requested = url.searchParams.get("locationId");
  if (requested && !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(requested)) {
    return { ok: false as const, response: NextResponse.json({ error: "INVALID_LOCATION" }, { status: 400 }) };
  }
  const scope = await resolveReportLocationScope(auth.tenantId, String(auth.adminId), requested);
  if (scope.ok) return scope;
  return {
    ok: false as const,
    response: NextResponse.json({ error: REPORT_SCOPE_MESSAGES[scope.reason], code: scope.reason },
      { status: scope.reason === "OUT_OF_SCOPE" ? 403 : 400 }),
  };
}
