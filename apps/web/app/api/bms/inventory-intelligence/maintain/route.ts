import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { authorizeCronRequest } from "@/lib/bms/cronRouteAuth";
import { runInventoryForecastMaintenancePage } from "@/lib/bms/inventoryIntelligence";
import { recordJobRun } from "@/lib/bms/jobRuns";
import { withRouteErrorLog } from "@/lib/log/routeError";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

async function handlePOST(req: NextRequest) {
  const auth = authorizeCronRequest(req);
  if (!auth.ok) return auth.response;
  const afterTenant = req.nextUrl.searchParams.get("afterTenant");
  if (afterTenant && !UUID.test(afterTenant)) {
    return NextResponse.json({ok:false,error:"INVALID_AFTER_TENANT"},{status:400});
  }
  try {
    // One shop's failure must not hide the cursor: the caller walks every page, then reports `failed`.
    // The job history still shows an error, with each failed shop and its reason. `ok` means the page
    // was processed; both schedulers stop paging on ok:false.
    const result = await recordJobRun("inventory-intelligence-maintenance", "cron",
      () => runInventoryForecastMaintenancePage(afterTenant, 25),
      (page) => page.failed > 0 ? `Inventory maintenance failed for ${page.failed} tenant(s)` : null);
    return NextResponse.json({ok:true,...result});
  } catch {
    // recordJobRun() already stored the reason in the job history and system log.
    return NextResponse.json({ ok: false, error: "JOB_FAILED" }, { status: 500 });
  }
}

export const POST = withRouteErrorLog("POST /api/bms/inventory-intelligence/maintain", handlePOST);
