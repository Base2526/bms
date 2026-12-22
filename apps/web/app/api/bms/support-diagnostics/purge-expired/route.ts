// Daily retention worker for private support bundles. This is fleet-wide and
// therefore accepts cron authority only, never a tenant id from a caller.

import { NextResponse, type NextRequest } from "next/server";
import { authorizeCronRequest } from "@/lib/bms/cronRouteAuth";
import { recordJobRun } from "@/lib/bms/jobRuns";
import { purgeExpiredSupportBundles } from "@/lib/bms/supportDiagnostics";
import { purgeExpiredInstallerReports } from "@/lib/bms/installerReports";
import { query } from "@/lib/db";
import { withRouteErrorLog } from "@/lib/log/routeError";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The owner can keep expired evidence for a while without stopping the scheduler. A held run is
 * still recorded, with how much is waiting, so a forgotten hold stays visible in the job history.
 */
async function heldRun() {
  const waiting = await query<{ bundles: number; installer_reports: number }>(
    `SELECT (SELECT count(*)::int FROM bms_support_bundles
              WHERE status = 'SENT' AND file_id IS NOT NULL AND expires_at <= now()) AS bundles,
            (SELECT count(*)::int FROM bms_installer_reports WHERE expires_at <= now()) AS installer_reports`
  );
  return {
    skipped: "BMS_SUPPORT_RETENTION_HOLD is true", claimed: 0, purged: 0, failed: 0, installerReportsDeleted: 0,
    waitingBundles: waiting.rows[0].bundles, waitingInstallerReports: waiting.rows[0].installer_reports,
  };
}

async function handlePOST(req: NextRequest) {
  const cron = authorizeCronRequest(req);
  if (!cron.ok) return cron.response;
  try {
    const result = await recordJobRun(
      "support-diagnostics-retention",
      "cron",
      async () => process.env.BMS_SUPPORT_RETENTION_HOLD === "true" ? heldRun() : ({ ...(await purgeExpiredSupportBundles(100)), installerReportsDeleted: await purgeExpiredInstallerReports() })
    );
    return NextResponse.json({ ok: true, ...result });
  } catch {
    // recordJobRun() already stored the reason in the job history and system log.
    return NextResponse.json({ ok: false, error: "JOB_FAILED" }, { status: 500 });
  }
}

export const POST = withRouteErrorLog(
  "POST /api/bms/support-diagnostics/purge-expired",
  handlePOST
);
