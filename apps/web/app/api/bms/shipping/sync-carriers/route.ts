// =============================================================
// POST /api/bms/shipping/sync-carriers - cron: refresh active carrier tracking
// -------------------------------------------------------------
//   curl -X POST "http://localhost:3000/api/bms/shipping/sync-carriers" \
//     -H "x-cron-secret: $BMS_CRON_SECRET"
//
// Scans active Flash/Kerry shipments whose last sync is older than 15 minutes.
// Recommended every 15 minutes; no repository-level schedule is configured.
// =============================================================

import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { recordJobRun } from "@/lib/bms/jobRuns";
import { runCarrierTrackingSync } from "@/lib/bms/shipping";
import { authorizeCronRequest } from "@/lib/bms/cronRouteAuth";
import { withRouteErrorLog } from "@/lib/log/routeError";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function handlePOST(req: NextRequest) {
  const cron = authorizeCronRequest(req);
  if (!cron.ok) return cron.response;

  try {
    const result = await recordJobRun("carrier-tracking-sync", "cron", () => runCarrierTrackingSync());
    return NextResponse.json({ ok: true, ...result });
  } catch {
    // recordJobRun() already stored the reason in the job history and system log.
    return NextResponse.json({ ok: false, error: "JOB_FAILED" }, { status: 500 });
  }
}

export const POST = withRouteErrorLog("POST /api/bms/shipping/sync-carriers", handlePOST);
