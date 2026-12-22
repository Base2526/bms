import { NextResponse, type NextRequest } from "next/server";
import { authorizeAdminRoute } from "@/lib/bms/adminRouteAuth";
import { createKioskAttractDraft, KioskAttractError, listKioskAttractImages } from "@/lib/bms/restaurantKioskAttract";
import { prepareCustomerDisplayBackground } from "@/lib/bms/storeLogo";
import { persistWebFile } from "@/lib/storage";
import { deleteStoredFile } from "@/lib/storage";
import { query } from "@/lib/db";
import { readBoundedFormData } from "@/lib/bms/webhookBody";
import { withRouteErrorLog } from "@/lib/log/routeError";
import { isKioskAttractLocationId } from "@/lib/kioskAttract";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const MIMES = new Set(["image/jpeg", "image/png", "image/webp"]);
async function handlePOST(req: NextRequest) {
  const auth = await authorizeAdminRoute("restaurant.floor.manage");
  if (!auth.ok) return NextResponse.json({ error: auth.status === 401 ? "unauthorized" : "forbidden" }, { status: auth.status });
  const locationId = req.nextUrl.searchParams.get("locationId") ?? "";
  if (!isKioskAttractLocationId(locationId)) return NextResponse.json({ error: "invalid location" }, { status: 400 });
  try { await listKioskAttractImages(auth.tenantId, locationId, String(auth.adminId)); }
  catch (error) {
    if (error instanceof KioskAttractError) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
  const parsed = await readBoundedFormData(req, 6 * 1024 * 1024);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: parsed.status });
  const file = parsed.form.get("file");
  if (!(file instanceof File) || !MIMES.has(file.type) || !file.size || file.size > 5 * 1024 * 1024)
    return NextResponse.json({ error: "รองรับภาพนิ่ง JPEG, PNG หรือ WebP ไม่เกิน 5 MB" }, { status: 400 });
  let image: Buffer;
  try { image = await prepareCustomerDisplayBackground(Buffer.from(await file.arrayBuffer())); }
  catch { return NextResponse.json({ error: "อ่านภาพไม่ได้หรือภาพใหญ่เกินไป" }, { status: 400 }); }
  if (image.length > 5 * 1024 * 1024)
    return NextResponse.json({ error: "ภาพหลังปรับขนาดต้องไม่เกิน 5 MB" }, { status: 413 });
  // Keep draft bytes private. The generic file route cannot expose this file kind.
  const normalized = new File([new Uint8Array(image)], `kiosk-attract-${Date.now()}.webp`, { type: "image/webp" });
  const stored = await persistWebFile(normalized, undefined, "private", auth.tenantId);
  try {
    const draft = await createKioskAttractDraft(auth.tenantId, locationId, String(auth.adminId), stored.id);
    return NextResponse.json({ image: draft }, { status: 201 });
  } catch (error) {
    // A concurrent third upload can win the branch lock after bytes were stored.
    // Mark and remove the unlinked private file; never expose it via the generic route.
    await query(`UPDATE files SET deleted_at=now() WHERE tenant_id=$1 AND id=$2`, [auth.tenantId, stored.id]).catch(() => {});
    await deleteStoredFile(stored.relpath).catch(() => {});
    if (error instanceof KioskAttractError) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
}
export const POST = withRouteErrorLog("POST /api/bms/restaurant-kiosk-attract/upload", handlePOST);
