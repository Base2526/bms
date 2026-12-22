// =============================================================
// POST /api/bms/channels/check-health — cron ตรวจช่องทางที่ไม่มี event เข้านานผิดปกติ
// -------------------------------------------------------------
//   curl -X POST "http://localhost:3000/api/bms/channels/check-health" \
//     -H "x-cron-secret: $BMS_CRON_SECRET"
//
// ป้องกันด้วย header x-cron-secret = env BMS_CRON_SECRET (บังคับ — ไม่ตั้ง env = ปฏิเสธทุกคำขอ) — ตาม pattern
// เดียวกับ /api/bms/orders/release-expired
// ตั้ง cron ให้ยิง endpoint นี้วันละครั้งพอ (threshold เป็นวัน ไม่ใช่นาที) เช่น 0 * * * *
// สแกนทุก tenant ในครั้งเดียว (ไม่รับ tenantId) — token_expired/webhook_failed/rate_limited/
// send_failed มาจาก error จริงตอน webhook/send API อยู่แล้ว ไม่ต้องมี cron แยก
// =============================================================

import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { detectStaleChannels } from "@/lib/bms/channelHealth";
import { recordJobRun } from "@/lib/bms/jobRuns";
import { authorizeCronRequest } from "@/lib/bms/cronRouteAuth";
import { withRouteErrorLog } from "@/lib/log/routeError";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function handlePOST(req: NextRequest) {
  const cron = authorizeCronRequest(req);
  if (!cron.ok) return cron.response;

  try {
    const flagged = await recordJobRun("channel-health", "cron", () => detectStaleChannels());
    return NextResponse.json({ ok: true, flagged });
  } catch {
    // recordJobRun() already stored the reason in the job history and system log.
    return NextResponse.json({ ok: false, error: "JOB_FAILED" }, { status: 500 });
  }
}

export const POST = withRouteErrorLog("POST /api/bms/channels/check-health", handlePOST);
