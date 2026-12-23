// =============================================================
// ครอบ route handler ของ REST เพื่อให้ error ที่ไม่มีใครรับ "มีร่องรอย"
// -------------------------------------------------------------
// ปัญหาเดิม: route handler ของ App Router ที่ throw ออกมา Next จะตอบกลับเป็น
// 500 ที่ไม่มี body · ฝั่งจอเรียก res.json() แล้วได้ "Unexpected end of JSON
// input" ซึ่งอ่านแล้วเหมือนเน็ตหลุด ส่วนฝั่งเซิร์ฟเวอร์เหลือแค่บรรทัดใน stdout
// ของ container ที่ไม่มีใครเปิดดู — เคสจริงคือขายหน้าร้านไม่ได้ทั้งบิลแล้วไล่
// สาเหตุไม่ได้เลยเพราะไม่มีอะไรถูกบันทึกไว้
//
// Next 14 ยังไม่มี instrumentation `onRequestError` (มาใน 15) จึงต้องครอบราย
// route แทนการดักที่จุดเดียว
//
// สิ่งที่ทำ:
//   1. เขียนลง system_logs (โผล่ที่ /admin/logs · level=error เข้าเงื่อนไข Slack)
//   2. บรรทัด JSON ใน stderr ไว้เป็นทางถอยตอนฐานเองล่ม — console.* ใช้ไม่ได้ เพราะ
//      production build ตัดทิ้งทั้งหมด (removeConsole ใน next.config)
//   3. ตอบ JSON เสมอ ให้จอมีอะไรอ่าน ไม่ใช่ body ว่าง
//
// ไม่ใส่ body/params ลง log: หลาย route ถือ PIN, token, ข้อมูลลูกค้า
// (writeLogServer redact เฉพาะ key ที่รู้จัก — เชื่อไม่ได้ว่าครอบคลุมทุกฟิลด์)
//
// POS และ Kiosk ไม่เก็บข้อความ exception เลย เก็บเฉพาะหลักฐานจาก errorEvidence.ts:
// ชนิด error, SQLSTATE และตำแหน่งไฟล์:บรรทัด:คอลัมน์ในโค้ดของเรา
// =============================================================

import "server-only";

import crypto from "crypto";
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { verifyAdminSession } from "@/lib/auth/server";
import { authorizeAdminRoute } from "@/lib/bms/adminRouteAuth";
import { writeLogServer } from "./writeLog.server";
import { ERROR_WINDOW_MS, shouldLog } from "./logThrottle";
import { isRestaurantCheckError } from "@/lib/bms/restaurantPosErrors";
import { withScheduledJobTrace } from "@/lib/bms/scheduledJobTrace";
import { recordRequestMetric } from "@/lib/bms/requestMetrics";
import { kioskErrorTenant, kioskRequestCredential } from "@/lib/bms/kioskErrorTenant";
import { sanitizeLogText } from "./sanitize";
import { errorEvidenceLabel, errorEvidenceStack, errorEvidenceTrail, safeErrorEvidence } from "./errorEvidence";
import { locateEvidence, writeFaultLine } from "./faultEvidence.server";
import { safePosAttemptId } from "@pos-core/connectionFailure";

type RouteHandler<Args extends any[]> = (...args: Args) => Promise<Response> | Response;

/** A client attempt is evidence only when this server actually received its valid UUID. */
function posAttemptId(routeName: string, args: unknown[]): string | null {
  if (!routeName.startsWith("/api/graphql") && !/(?:GET|POST|PUT|PATCH|DELETE) \/api\/(?:pos\/|bms\/realtime\/ticket)/.test(routeName)) return null;
  const req = args[0] as NextRequest | undefined;
  if (routeName === "/api/graphql" && req?.headers?.get?.("x-scope") !== "pos") return null;
  const value = req?.headers?.get?.("x-pos-attempt-id")?.trim() ?? "";
  return safePosAttemptId(value);
}

/** Routes whose exception text can quote a PIN, a kiosk URL, a cart or a payment. */
const EVIDENCE_ONLY_ROUTE = /(?:GET|POST|PUT|PATCH|DELETE) \/api\/(?:pos\/|bms\/(?:(?:restaurant|retail)-kiosk|kiosk-diagnostics))/;

function safeErrorText(value: unknown, max = 2_000): string | null {
  if (value == null) return null;
  return sanitizeLogText(value, max);
}

async function errorSourceKey(args: unknown[]) {
  const req = args[0] as NextRequest | undefined;
  const posToken = req?.headers?.get?.("x-pos-device-token")?.trim();
  if (posToken) return `pos:${crypto.createHash("sha256").update(posToken).digest("hex").slice(0, 16)}`;
  // In-memory throttle key only, so one failing kiosk cannot silence another shop's.
  const kiosk = kioskRequestCredential(req);
  if (kiosk) return `kiosk:${crypto.createHash("sha256").update(kiosk).digest("hex").slice(0, 16)}`;
  const admin = await verifyAdminSession();
  return admin?.id ? `admin:${admin.id}` : "anonymous";
}

async function resolveErrorTenant(args: unknown[]) {
  try {
    const req = args[0] as NextRequest | undefined;
    // First: an administrator of another shop may be signed in on the browser that shows the kiosk.
    if (kioskRequestCredential(req)) return await kioskErrorTenant(req);
    const admin = await authorizeAdminRoute(null);
    if (admin.ok) return admin.tenantId;
    const posToken = req?.headers?.get?.("x-pos-device-token")?.trim();
    if (!posToken) return null;
    const { authenticatePosDevice } = await import("@/lib/bms/pos");
    return (await authenticatePosDevice(posToken))?.tenantId ?? null;
  } catch {
    return null;
  }
}

/**
 * @param routeName เช่น "POST /api/pos/sale" — ใช้เป็น action/routeName ใน log
 */
export function withRouteErrorLog<Args extends any[]>(
  routeName: string,
  handler: RouteHandler<Args>
): (...args: Args) => Promise<Response> {
  // This is a static route label supplied by the handler, never the request URL.
  // Keep the suffix distinct when long labels exceed the Redis metric field limit.
  const rawMetricName = `rest:${routeName.replace(/\s+/, ":")}`;
  const metricName = rawMetricName.length <= 60 ? rawMetricName
    : `${rawMetricName.slice(0, 51)}:${crypto.createHash("sha256").update(rawMetricName).digest("hex").slice(0, 8)}`;
  const handled = (...args: Args): Promise<Response> => withScheduledJobTrace(args[0], async () => {
    try {
      return await handler(...args);
    } catch (error: any) {
      // การปฏิเสธตามกฎธุรกิจไม่ใช่ "error ที่ไม่มีใครรับ" — ตอบ 409 พร้อมข้อความจริง
      // และ **ไม่เขียน log ระดับ error** เพราะมันคือคำตอบที่ตั้งใจ ไม่ใช่ระบบพัง
      //
      // ถ้าปล่อยให้ตกไปที่ 500 ด้านล่าง ข้อความจะถูก errorResponse() ลบทิ้งบน production
      // (เจอจริง: จอ POS ร้านอาหารขึ้น "เซิร์ฟเวอร์ผิดพลาด (เซิร์ฟเวอร์ผิดพลาด)" แล้วสั่งให้
      // กดชำระเงินซ้ำ ทั้งที่เหตุผลจริงคือใบจองถูกยกเลิกและกดกี่ครั้งก็ไม่ผ่าน) และ
      // system_logs จะเต็มไปด้วยกฎธุรกิจปกติจนกลบ error จริง
      if (isRestaurantCheckError(error)) {
        return NextResponse.json({ status: error.code, error: error.message }, { status: 409 });
      }
      const detail = {
        code: safeErrorText(error?.code, 80),             // SQLSTATE ถ้ามาจาก pg
        constraint: safeErrorText(error?.constraint, 160),
        message: safeErrorText(error?.message),
      };
      const safeStack = safeErrorText(error?.stack, 12_000);
      const correlationId = posAttemptId(routeName, args);
      const evidenceOnly = EVIDENCE_ONLY_ROUTE.test(routeName);
      const evidence = safeErrorEvidence(error);
      const label = errorEvidenceLabel(evidence);
      const trail = errorEvidenceTrail(evidence);
      // เขียนทุกครั้งเสมอ ไม่ throttle — เป็นทางถอยเดียวตอนฐานล่มจนเขียน system_logs ไม่ได้
      writeFaultLine("api.route.unhandled", { routeName, error: label, trail, correlationId });
      // เฉพาะตอน dev: production build ไม่มีบรรทัดนี้
      console.error(`[route] unhandled ${routeName}`, { ...detail, correlationId, stack: safeStack });

      // error เดียวกันรัว ๆ (ฐานล่ม → ทุก request พังเหมือนกัน) ไม่ต้องเขียนทุกครั้ง
      // จำนวนครั้งยังนับครบที่ requestMetrics อยู่แล้ว
      const sourceKey = await errorSourceKey(args);
      if (!shouldLog(`api|${sourceKey}|${routeName}|${label}|${trail ?? detail.message ?? ""}`, ERROR_WINDOW_MS)) {
        return errorResponse(detail.message, routeName, args);
      }

      // ไม่ await — ถ้าต้นเหตุคือฐานล่ม การรอเขียน log จะหน่วง response เปล่า ๆ
      // (writeLogServer กลืน error ของตัวเองอยู่แล้ว ไม่มีทาง throw กลับมา)
      void Promise.all([resolveErrorTenant(args), locateEvidence(evidence)]).then(([tenantId, located]) => writeLogServer(
        "error",
        "api",
        `unhandled error: ${routeName}`,
        {
          action: "api.route.unhandled",
          status: "500",
          routeName,
          correlationId,
          errorMessage: evidenceOnly ? null : detail.message,
          stack: evidenceOnly ? errorEvidenceStack(located) : safeStack,
          sqlstate: evidenceOnly ? evidence.sqlstate : detail.code,
          errorName: evidence.name,
          errorCode: evidence.code,
          faultFrame: located.faultFrame,
          constraint: evidenceOnly ? null : detail.constraint,
          tenantId,
        }
      )).catch(() => { /* Logging must never change the route's answer. */ });

      return errorResponse(detail.message, routeName, args);
    }
  });
  return async (...args: Args): Promise<Response> => {
    const startedAt = performance.now();
    let status = 500;
    try {
      const response = await handled(...args);
      const attemptId = posAttemptId(routeName, args);
      if (attemptId) {
        try { response.headers.set("x-pos-attempt-id", attemptId); }
        catch { /* A frozen response must not change the business result. */ }
      }
      status = response.status;
      return response;
    } finally {
      // Apollo already records its own operation names; avoid counting it twice.
      // Metric failure must never change the handler's response.
      if (routeName !== "/api/graphql") {
        try {
          recordRequestMetric({
            name: metricName,
            durationMs: performance.now() - startedAt,
            ok: status < 400,
            errorCode: status >= 400 ? `HTTP_${status}` : null,
          });
        } catch {
          // Observability is fail-open, including synchronous Redis failures.
        }
      }
    }
  };
}

/**
 * Leave a trace when a route catches an unexpected error itself and answers 5xx, so the
 * wrapper above never sees it. The answer to the client stays the route's own.
 *
 * These routes handle receipts, tax ids, licence tokens and buyer addresses, and a driver
 * message can quote bound values. Only the error class, SQLSTATE and our own stack frames are
 * kept: never the message, the request or a bound value.
 */
export function reportRouteFailure(routeName: string, error: unknown, request?: Request): void {
  const evidence = safeErrorEvidence(error);
  const label = errorEvidenceLabel(evidence);
  const trail = errorEvidenceTrail(evidence);
  const args = request ? [request] : [];
  writeFaultLine("api.route.failed", { routeName, error: label, trail });
  void (async () => {
    if (!shouldLog(`api-failed|${await errorSourceKey(args)}|${routeName}|${label}|${trail ?? ""}`, ERROR_WINDOW_MS)) return;
    const located = await locateEvidence(evidence);
    await writeLogServer("error", "api", `route failed: ${routeName}`, {
      action: "api.route.failed",
      status: "500",
      routeName,
      errorMessage: label,
      stack: errorEvidenceStack(located),
      sqlstate: evidence.sqlstate,
      errorName: evidence.name,
      errorCode: evidence.code,
      faultFrame: located.faultFrame,
      tenantId: await resolveErrorTenant(args),
    });
  })().catch(() => { /* Logging must never change the route's answer. */ });
}

function errorResponse(message: string | null, routeName: string, args: unknown[]) {
  const request = args[0] as NextRequest | undefined;
  const english = /^en\b/i.test(request?.headers?.get?.("accept-language") ?? "");
  const read = /^GET\s/i.test(routeName);
  const posRoute = /^(?:GET|POST|PUT|PATCH|DELETE) \/api\/pos\//.test(routeName);
  const publicMessage = process.env.NODE_ENV === "production" || posRoute
    ? read
      ? english ? "Could not load data. Refresh this page. If the problem continues, contact support."
        : "โหลดข้อมูลไม่ได้ กรุณารีเฟรชหน้า หากยังไม่หายให้แจ้งผู้ดูแลระบบ"
      : english ? "The result of this action is unknown. Check the latest record before trying again. If the problem continues, contact support."
        : "ยังยืนยันผลของรายการนี้ไม่ได้ กรุณาตรวจรายการล่าสุดก่อนกดซ้ำ หากยังไม่หายให้แจ้งผู้ดูแลระบบ"
    : (message ? String(message) : "เซิร์ฟเวอร์ผิดพลาด");
  return NextResponse.json(
    { status: "SERVER_ERROR", error: publicMessage },
    { status: 500 }
  );
}
