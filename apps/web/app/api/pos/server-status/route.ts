// =============================================================
// GET /api/pos/server-status — แยกสถานะทีละส่วน: เซิร์ฟเวอร์ / ฐานข้อมูล / ที่เก็บไฟล์ /
// อินเทอร์เน็ต / ซิงก์คลาวด์
// -------------------------------------------------------------
// auth: header `x-pos-device-token` · อ่านอย่างเดียว ไม่แตะเงิน/สต็อก/เอกสาร จึงไม่ต้องมี PIN
// ตอบได้ = เครื่องขายถึงเซิร์ฟเวอร์ร้านแล้ว แต่ไม่ได้แปลว่ามีอินเทอร์เน็ต
// (ดู docs/architecture/local-pos-server-lan.md M0)
// =============================================================

import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { authenticatePosDevice } from "@/lib/bms/pos";
import { getPosServerStatus } from "@/lib/bms/posServerStatus";
import { withRouteErrorLog } from "@/lib/log/routeError";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

async function handleGET(req: NextRequest) {
  let device: Awaited<ReturnType<typeof authenticatePosDevice>>;
  try {
    device = await authenticatePosDevice(req.headers.get("x-pos-device-token") ?? "");
  } catch {
    // The token check itself needs the database. Say which part failed instead of a
    // generic 500, without revealing anything else to an unauthenticated caller.
    return NextResponse.json(
      { error: "SERVER_DATABASE_UNAVAILABLE" },
      { status: 503, headers: NO_STORE },
    );
  }
  if (!device) {
    return NextResponse.json(
      { error: "device token ไม่ถูกต้องหรือถูกยกเลิกแล้ว" },
      { status: 401, headers: NO_STORE },
    );
  }

  const status = await getPosServerStatus();
  return NextResponse.json(status, { headers: NO_STORE });
}

export const GET = withRouteErrorLog("GET /api/pos/server-status", handleGET);
