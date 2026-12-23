import { createHash } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { rateLimit } from "@/lib/bms/rateLimit";
import { readRetailLocalJSON, RetailLocalRequestBodyError } from "@/lib/bms/retailLocalRequestBody";
import { getCustomerReturnView, submitCustomerReturnRequest } from "@/lib/bms/customerReturnRequests";
import { reportRouteFailure, withRouteErrorLog } from "@/lib/log/routeError";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };
const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers });

async function limit(req: NextRequest, token?: string) {
  const identity = token ?? (req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown");
  const digest = createHash("sha256").update(identity).digest("hex");
  const result = await rateLimit(`customer-return:${token ? "token" : "ip"}:${digest}`, token ? 12 : 40, 60_000);
  return result.ok ? null : reply({ status: "RATE_LIMITED" }, 429);
}

async function handleGET(req: NextRequest) {
  const limited = await limit(req);
  if (limited) return limited;
  const token = req.nextUrl.searchParams.get("t") || "";
  const tokenLimited = await limit(req, token);
  if (tokenLimited) return tokenLimited;
  try {
    const view = await getCustomerReturnView(token);
    return view ? reply(view) : reply({ status: "NOT_FOUND" }, 404);
  } catch (error) {
    reportRouteFailure("GET /api/bms/return-requests", error, req);
    return reply({ status: "UNAVAILABLE" }, 503);
  }
}

async function handlePOST(req: NextRequest) {
  const limited = await limit(req);
  if (limited) return limited;
  try {
    const body = await readRetailLocalJSON(req, 3_000_000) as Record<string, unknown>;
    if (!body || typeof body !== "object" || Array.isArray(body)) return reply({ status: "INVALID_INPUT" }, 400);
    const token = typeof body.token === "string" ? body.token : "";
    const tokenLimited = await limit(req, token);
    if (tokenLimited) return tokenLimited;
    const result = await submitCustomerReturnRequest({
      token, orderItemId: body.orderItemId as string | number, qty: body.qty as number,
      reason: body.reason as string, imageDataUrl: body.imageDataUrl,
      idempotencyKey: body.idempotencyKey as string,
    });
    const status = result.status === "REQUESTED" ? 200
      : result.status === "INVALID_TOKEN" ? 404
        : ["OVER_REQUEST", "ALREADY_REQUESTED", "IDEMPOTENCY_CONFLICT"].includes(result.status) ? 409 : 400;
    return reply(result, status);
  } catch (error) {
    if (error instanceof RetailLocalRequestBodyError) return reply({ status: "INVALID_INPUT" }, error.status);
    if (error instanceof Error && error.message === "INVALID_IMAGE") return reply({ status: "INVALID_IMAGE" }, 400);
    reportRouteFailure("POST /api/bms/return-requests", error, req);
    return reply({ status: "UNAVAILABLE" }, 503);
  }
}

export const GET = withRouteErrorLog("GET /api/bms/return-requests", handleGET);
export const POST = withRouteErrorLog("POST /api/bms/return-requests", handlePOST);
