// apps/web/app/api/auth/logout-admin/route.ts
import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { ADMIN_COOKIE, verifyTokenString } from "@/lib/auth/token";
import { revokeAdminSession } from "@/lib/redisSession";
import { withRouteErrorLog } from "@/lib/log/routeError";
import { recordSecurityEventBestEffort } from "@/lib/bms/securityEvents";
import { secureSessionCookie } from "@/lib/auth/sessionCookie";

async function handlePOST() {

  console.log("[ADMIN_COOKIE] POST");

  // A failed revocation must not report a successful logout. Keep the cookie
  // so the user can retry; otherwise the same token could revive after Redis
  // connectivity returns.
  try {
    const payload = verifyTokenString((await cookies()).get(ADMIN_COOKIE)?.value);
    if (payload?.jti) await revokeAdminSession(payload.jti);
    if (payload) {
      await recordSecurityEventBestEffort({
        tenantId: payload.tenant_id ?? null,
        actorUserId: String(payload.id),
        event: "auth.logout",
        outcome: "SUCCESS",
        source: "ADMIN_COOKIE",
        sessionId: payload.jti,
      });
    }
  } catch (err: any) {
    console.error("[logout-admin] session revoke failed", err?.name || "SessionStoreError");
    return NextResponse.json({ ok: false, message: "Session revocation unavailable; retry logout" }, { status: 503 });
  }

  const res = NextResponse.json({ ok: true, message: "Admin logged out" });
  res.cookies.set(ADMIN_COOKIE, "", {
    path: "/", 
    httpOnly: true,
    secure: secureSessionCookie(),
    sameSite: "lax",
    expires: new Date(0),
    maxAge: 0,
  });
  return res;
}

export const POST = withRouteErrorLog("POST /api/auth/logout-admin", handlePOST);
