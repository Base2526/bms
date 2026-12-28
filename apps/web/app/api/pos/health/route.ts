import { NextResponse } from "next/server";
import { checkPosRuntimeHealth } from "@/lib/bms/posRuntimeHealth";
import { rateLimit } from "@/lib/bms/rateLimit";
import { withRouteErrorLog } from "@/lib/log/routeError";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function handleGET(req: Request) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim()
    || req.headers.get("x-real-ip")?.trim()
    || "unknown";
  const limit = await rateLimit(`pos-health:${ip.slice(0, 128)}`, 120, 60_000);
  if (!limit.ok) {
    return NextResponse.json({ error: "RATE_LIMITED" }, {
      status: 429,
      headers: { "retry-after": String(limit.retryAfter), "cache-control": "no-store" },
    });
  }

  const health = await checkPosRuntimeHealth();
  return NextResponse.json(health, {
    status: health.ok ? 200 : 503,
    headers: { "cache-control": "no-store" },
  });
}

export const GET = withRouteErrorLog("GET /api/pos/health", handleGET);
