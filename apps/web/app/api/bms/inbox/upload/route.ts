// apps/web/app/api/bms/inbox/upload/route.ts
// อัปโหลดไฟล์แนบสำหรับ Inbox → เก็บลง storage → คืน { url, name, mimeType }
// จากนั้น client เรียก bmsSendMessage(..., attachment) เพื่อส่งจริง (gate inbox.reply ที่ resolver)
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { persistWebFile } from "@/lib/storage";
import { assertInboxMediaSigningConfigured, inboxMediaPath } from "@/lib/bms/inboxMedia";
import { authorizeAdminRoute } from "@/lib/bms/adminRouteAuth";
import { reportRouteFailure, withRouteErrorLog } from "@/lib/log/routeError";
import { randomUUID } from "node:crypto";
import { readBoundedFormData } from "@/lib/bms/webhookBody";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BYTES = 10 * 1024 * 1024; // 10MB

async function handlePOST(req: NextRequest) {
  // เดิม gate ด้วย "ล็อกอินแล้ว" เฉย ๆ ไม่ดูสิทธิ์ — staff ที่ไม่มีสิทธิ์แก้ไฟล์แนบในแชทก็อัปโหลดไฟล์
  // เข้า storage ของระบบได้ · ใช้สิทธิ์เดียวกับขั้นที่เอาไฟล์ไปใช้จริง (resolver ที่บันทึก)
  const auth = await authorizeAdminRoute("inbox.reply");
  if (!auth.ok) return NextResponse.json({ error: auth.status === 401 ? "unauthorized" : "forbidden" }, { status: auth.status });

  const parsed = await readBoundedFormData(req, MAX_BYTES + 1024 * 1024);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: parsed.status });
  const file = parsed.form.get("file");
  if (!(file instanceof File)) return NextResponse.json({ error: "no file" }, { status: 400 });
  if (file.size > MAX_BYTES) return NextResponse.json({ error: "ไฟล์ใหญ่เกิน 10MB" }, { status: 413 });

  try {
    assertInboxMediaSigningConfigured();
    // ไฟล์แนบในบทสนทนาลูกค้า — ต้องมี session จึงเปิดดูได้ (9.26)
    const row = await persistWebFile(file, `bms-inbox-${randomUUID()}`, "private", auth.tenantId, String(auth.adminId));
    return NextResponse.json({
      url: inboxMediaPath(auth.tenantId, row.id),
      name: row.original_name ?? file.name ?? null,
      mimeType: row.mimetype ?? file.type ?? null,
    });
  } catch (error) {
    reportRouteFailure("POST /api/bms/inbox/upload", error, req);
    // No `error` text: the page shows its own translated upload message.
    return NextResponse.json({ status: "UPLOAD_FAILED" }, { status: 500 });
  }
}

export const POST = withRouteErrorLog("POST /api/bms/inbox/upload", handlePOST);
