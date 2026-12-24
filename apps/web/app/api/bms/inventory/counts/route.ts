// =============================================================
// /api/bms/inventory/counts — นับสต็อก (7.98)
// -------------------------------------------------------------
// GET  ?status=  รายการใบนับ
// POST {action:"create"|"item"|"apply"|"cancel"}
//
// "apply" ใช้สิทธิ์คนละตัวกับการนับ (inventory.count.apply) เพราะการยอมรับว่า
// ของหายไปเท่านั้นจริงเป็นการตัดสินใจทางบัญชี ไม่ใช่งานเดินนับของ
// =============================================================

import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { authorizeAdminRoute } from "@/lib/bms/adminRouteAuth";
import { allowedLocationIdsForUser, listLocationsForUser } from "@/lib/bms/locations";
import {
  applyStockCount,
  cancelStockCount,
  createStockCount,
  listStockCounts,
  recordCountItem,
  type StockCountStatus,
} from "@/lib/bms/stockCounts";
import { withRouteErrorLog } from "@/lib/log/routeError";
import { readSmallJson } from "@/lib/bms/webhookBody";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const STATUSES: StockCountStatus[] = ["DRAFT", "APPLIED", "CANCELLED"];

async function handleGET(req: NextRequest) {
  let auth = await authorizeAdminRoute("inventory.count");
  if (!auth.ok && auth.status === 403) auth = await authorizeAdminRoute("inventory.count.apply");
  if (!auth.ok) return NextResponse.json({ error: auth.status === 401 ? "unauthorized" : "forbidden" }, { status: auth.status });

  const raw = req.nextUrl.searchParams.get("status");
  const status = STATUSES.includes(raw as StockCountStatus) ? (raw as StockCountStatus) : null;

  // สาขามาพร้อมใบนับด้วยเหตุผลเดียวกับฝั่งใบโอน (ดู transfers/route.ts) — เฉพาะสาขาที่ผู้ใช้มีสิทธิ์
  const actorUserId = String(auth.adminId);
  const allowedLocationIds = await allowedLocationIdsForUser(auth.tenantId, actorUserId);
  const [counts, locations] = await Promise.all([
    listStockCounts(auth.tenantId, status, 50, null, null, allowedLocationIds),
    listLocationsForUser(auth.tenantId, actorUserId),
  ]);
  return NextResponse.json({ counts, locations });
}

async function handlePOST(req: NextRequest) {
  const body = await readSmallJson(req, 1024 * 1024);
  if (!body) return NextResponse.json({ error: "ข้อมูลที่ส่งมามีขนาดใหญ่เกินไป" }, { status: 413 });
  const action = String(body.action ?? "");

  // ปิดใบนับต้องใช้สิทธิ์ที่สูงกว่าการกรอกตัวเลข
  const auth = await authorizeAdminRoute(action === "apply" ? "inventory.count.apply" : "inventory.count");
  if (!auth.ok) return NextResponse.json({ error: auth.status === 401 ? "unauthorized" : "forbidden" }, { status: auth.status });
  const actorUserId = String(auth.adminId);
  const allowedLocationIds = await allowedLocationIdsForUser(auth.tenantId, actorUserId);
  const idempotencyKey = typeof body.idempotencyKey === "string" ? body.idempotencyKey : null;

  if (action === "create") {
    const result = await createStockCount({
      tenantId: auth.tenantId,
      locationId: String(body.locationId ?? ""),
      note: typeof body.note === "string" ? body.note : null,
      createdBy: actorUserId,
      idempotencyKey,
      allowedLocationIds,
    });
    return NextResponse.json(result, { status: result.status === "CREATED" ? 200 : 400 });
  }

  const countId = String(body.countId ?? "");
  if (!countId) return NextResponse.json({ error: "ต้องระบุ countId" }, { status: 400 });

  if (action === "item") {
    const result = await recordCountItem({
      tenantId: auth.tenantId, countId,
      sku: String(body.sku ?? ""), size: String(body.size ?? ""),
      countedQty: typeof body.countedQty === "number" ? body.countedQty : Number.NaN,
      note: typeof body.note === "string" ? body.note : null,
      actorUserId,
      idempotencyKey,
      allowedLocationIds,
    });
    const status = result.status === "OK" ? 200 : result.status === "NOT_FOUND" ? 404
      : result.status === "WRONG_STATE" ? 409 : 400;
    return NextResponse.json(result, { status });
  }

  if (action === "apply") {
    const result = await applyStockCount({ tenantId: auth.tenantId, countId, actorUserId, idempotencyKey, allowedLocationIds });
    const status = result.status === "APPLIED" ? 200 : result.status === "NOT_FOUND" ? 404 : 409;
    return NextResponse.json(result, { status });
  }

  if (action === "cancel") {
    const result = await cancelStockCount({ tenantId: auth.tenantId, countId, actorUserId, idempotencyKey, allowedLocationIds });
    const status = result.status === "OK" ? 200 : result.status === "NOT_FOUND" ? 404 : 409;
    return NextResponse.json(result, { status });
  }

  return NextResponse.json({ error: "action ไม่ถูกต้อง" }, { status: 400 });
}

export const GET = withRouteErrorLog("GET /api/bms/inventory/counts", handleGET);
export const POST = withRouteErrorLog("POST /api/bms/inventory/counts", handlePOST);
