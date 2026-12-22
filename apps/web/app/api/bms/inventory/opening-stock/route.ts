// =============================================================
// /api/bms/inventory/opening-stock — ยอดตั้งต้นก่อนเริ่มใช้ระบบ (10.177)
// -------------------------------------------------------------
// GET                        เอกสารยอดตั้งต้น + สาขาที่ผู้ใช้มีสิทธิ์
// GET ?id=                   รายการในเอกสาร
// GET ?candidatesFor=<สาขา>  ตัวเลือกสินค้าที่ยังไม่มีประวัติสต็อกในสาขานั้น
// POST {action:"preview"|"post"}
//
// ใช้สิทธิ์ inventory.count.apply ทั้งอ่านและเขียน: การบอกว่า "มีของเท่านี้" เป็นการตัดสินใจ
// ระดับเดียวกับการปิดใบนับ จึงไม่ต้องมีสิทธิ์ใหม่ที่ role เดิมจะไม่มี
// =============================================================
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { authorizeAdminRoute } from "@/lib/bms/adminRouteAuth";
import { allowedLocationIdsForUser, listLocationsForUser } from "@/lib/bms/locations";
import {
  getOpeningDocumentLines, listOpeningCandidates, listOpeningDocuments, postOpeningStock, previewOpeningStock,
} from "@/lib/bms/openingStock";
import type { OpeningStockLineInput } from "@/lib/bms/openingStockTemplate";
import { withRouteErrorLog } from "@/lib/log/routeError";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const denied = (status: number) =>
  NextResponse.json({ error: status === 401 ? "unauthorized" : "forbidden" }, { status });

async function handleGET(req: NextRequest) {
  const auth = await authorizeAdminRoute("inventory.count.apply");
  if (!auth.ok) return denied(auth.status);
  const actorUserId = String(auth.adminId);
  const allowed = await allowedLocationIdsForUser(auth.tenantId, actorUserId);

  const id = req.nextUrl.searchParams.get("id");
  if (id) {
    const lines = await getOpeningDocumentLines(auth.tenantId, id, allowed);
    return lines ? NextResponse.json({ lines }) : NextResponse.json({ error: "not_found" }, { status: 404 });
  }
  const branch = req.nextUrl.searchParams.get("candidatesFor");
  if (branch) {
    const candidates = await listOpeningCandidates(auth.tenantId, branch, allowed);
    return candidates ? NextResponse.json(candidates) : NextResponse.json({ error: "not_found" }, { status: 404 });
  }
  const [documents, locations] = await Promise.all([
    listOpeningDocuments(auth.tenantId, allowed),
    listLocationsForUser(auth.tenantId, actorUserId),
  ]);
  return NextResponse.json({ documents, locations });
}

async function handlePOST(req: NextRequest) {
  const auth = await authorizeAdminRoute("inventory.count.apply");
  if (!auth.ok) return denied(auth.status);
  const body = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const actorUserId = String(auth.adminId);
  const text = (value: unknown) => (typeof value === "string" ? value : "");
  const input = {
    tenantId: auth.tenantId,
    actorUserId,
    allowedLocationIds: await allowedLocationIdsForUser(auth.tenantId, actorUserId),
    locationId: text(body.locationId),
    cutoffDate: text(body.cutoffDate),
    evidence: text(body.evidence),
    lines: (Array.isArray(body.lines) ? body.lines : []) as OpeningStockLineInput[],
  };

  if (body.action === "preview") {
    const result = await previewOpeningStock(input);
    return NextResponse.json(result, { status: result.status === "CHECKED" ? 200 : 400 });
  }
  if (body.action === "post") {
    const result = await postOpeningStock({ ...input, actor: actorUserId, idempotencyKey: text(body.idempotencyKey) });
    const status = result.status === "POSTED" ? 200 : result.status === "INVALID" ? 400 : 409;
    return NextResponse.json(result, { status });
  }
  return NextResponse.json({ error: "action ไม่ถูกต้อง" }, { status: 400 });
}

export const GET = withRouteErrorLog("GET /api/bms/inventory/opening-stock", handleGET);
export const POST = withRouteErrorLog("POST /api/bms/inventory/opening-stock", handlePOST);
