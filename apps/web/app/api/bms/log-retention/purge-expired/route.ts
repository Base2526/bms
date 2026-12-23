// Daily retention for system logs and device events. Fleet-wide: cron authority only, and it
// counts instead of deleting until BMS_LOG_RETENTION_ENABLED=true.

import { NextResponse, type NextRequest } from "next/server";
import { authorizeCronRequest } from "@/lib/bms/cronRouteAuth";
import { recordJobRun } from "@/lib/bms/jobRuns";
import { purgeExpiredLogs } from "@/lib/bms/logRetention";
import { withRouteErrorLog } from "@/lib/log/routeError";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function handlePOST(req: NextRequest) {
  const cron = authorizeCronRequest(req);
  if (!cron.ok) return cron.response;
  try {
    const result = await recordJobRun("log-retention", "cron", () => purgeExpiredLogs());
    return NextResponse.json({ ok: true, ...result });
  } catch {
    // recordJobRun() already stored the reason in the job history and system log.
    return NextResponse.json({ ok: false, error: "JOB_FAILED" }, { status: 500 });
  }
}

export const POST = withRouteErrorLog("POST /api/bms/log-retention/purge-expired", handlePOST);
