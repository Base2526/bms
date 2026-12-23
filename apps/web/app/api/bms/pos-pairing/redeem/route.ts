import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { rateLimit } from "@/lib/bms/rateLimit";
import { PosPairingError, redeemPosPairingCode } from "@/lib/bms/posPairing";
import { readBoundedWebhookText } from "@/lib/bms/webhookBody";
import { withRouteErrorLog } from "@/lib/log/routeError";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// POST /api/bms/pos-pairing/redeem  { "code": "pcd_…" }
// Public by design: a register being paired has no credential yet. The code is a 192-bit,
// single-use, 10-minute capability bound server-side to one tenant and device; the caller never
// names either. Responses are identical for every unusable code. See lib/bms/posPairing.ts.

const NO_STORE = { "Cache-Control": "no-store" };
const MAX_BODY_BYTES = 1024;

function sourceKey(request: NextRequest): string {
  // The LAN gateway and the Cloud proxy overwrite X-Real-IP with the real peer.
  const source = request.headers.get("cf-connecting-ip")
    || request.headers.get("x-real-ip")
    || request.headers.get("x-forwarded-for")?.split(",", 1)[0]?.trim()
    || "unknown";
  return crypto.createHash("sha256").update(source.slice(0, 80)).digest("hex").slice(0, 24);
}

async function handlePOST(request: NextRequest) {
  const limited = await rateLimit(`pos-pairing-redeem:${sourceKey(request)}`, 20, 60_000);
  if (!limited.ok) {
    return NextResponse.json({ error: "RATE_LIMITED" }, {
      status: 429,
      headers: { ...NO_STORE, "retry-after": String(limited.retryAfter) },
    });
  }
  if (!/^application\/json\b/i.test(request.headers.get("content-type") ?? "")) {
    return NextResponse.json({ error: "INVALID_REQUEST" }, { status: 415, headers: NO_STORE });
  }
  const read = await readBoundedWebhookText(request, MAX_BODY_BYTES);
  if (!read.ok) return NextResponse.json({ error: "INVALID_REQUEST" }, { status: read.status, headers: NO_STORE });
  let body: unknown;
  try {
    body = JSON.parse(read.text);
  } catch {
    return NextResponse.json({ error: "INVALID_REQUEST" }, { status: 400, headers: NO_STORE });
  }
  if (!body || typeof body !== "object" || Array.isArray(body)
    || Object.keys(body).some((key) => key !== "code")) {
    return NextResponse.json({ error: "INVALID_REQUEST" }, { status: 400, headers: NO_STORE });
  }
  try {
    const redeemed = await redeemPosPairingCode((body as { code?: unknown }).code);
    return NextResponse.json(redeemed, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof PosPairingError) {
      return NextResponse.json({ error: "PAIRING_CODE_INVALID" }, { status: 400, headers: NO_STORE });
    }
    throw error;
  }
}

export const POST = withRouteErrorLog("POST /api/bms/pos-pairing/redeem", handlePOST);
