import { NextResponse, type NextRequest } from "next/server";
import { authorizeCronRequest } from "@/lib/bms/cronRouteAuth";
import { recordJobRun } from "@/lib/bms/jobRuns";
import { runOrderStatusEmailQueue } from "@/lib/bms/orderNotify";
import { withRouteErrorLog } from "@/lib/log/routeError";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
async function handlePOST(req: NextRequest) {
  const auth = authorizeCronRequest(req);
  if (!auth.ok) return auth.response;
  try {
    return NextResponse.json(await recordJobRun("order-status-email", "cron", () => runOrderStatusEmailQueue()));
  } catch {
    return NextResponse.json({ error: "Order status email queue failed" }, { status: 500 });
  }
}
export const POST = withRouteErrorLog("POST /api/bms/orders/status-emails/send-pending", handlePOST);
