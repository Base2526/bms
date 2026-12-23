import { createHash } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { rateLimit } from "@/lib/bms/rateLimit";
import { readRetailLocalJSON, RetailLocalRequestBodyError } from "@/lib/bms/retailLocalRequestBody";
import { optOutRetentionByToken } from "@/lib/bms/retentionCampaigns";
import { reportRouteFailure, withRouteErrorLog } from "@/lib/log/routeError";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };
const reply = (status: string, code: number) => NextResponse.json({ status }, { status: code, headers });

async function handlePOST(req: NextRequest) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const key = createHash("sha256").update(ip).digest("hex");
  const limited = await rateLimit(`retention-optout:${key}`, 20, 60_000);
  if (!limited.ok) return reply("RATE_LIMITED", 429);
  try {
    const body = await readRetailLocalJSON(req, 5000) as Record<string, unknown>;
    const token = body && typeof body === "object" && !Array.isArray(body) ? body.token : null;
    const result = await optOutRetentionByToken(token);
    return result.status === "REVOKED" ? reply("REVOKED", 200) : reply("INVALID_LINK", 404);
  } catch (error) {
    if (error instanceof RetailLocalRequestBodyError) return reply("INVALID_LINK", error.status);
    reportRouteFailure("POST /api/bms/retention/opt-out", error, req);
    return reply("UNAVAILABLE", 503);
  }
}

export const POST = withRouteErrorLog("POST /api/bms/retention/opt-out", handlePOST);
