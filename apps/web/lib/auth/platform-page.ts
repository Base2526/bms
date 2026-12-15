import "server-only";
import { redirect } from "next/navigation";
import { verifyAdminSession } from "@/lib/auth/server";
import { refreshAdminIdentity } from "@/lib/auth/adminIdentity";

// Gate หน้า admin ระดับแพลตฟอร์ม (ENV/Logs/Posts/Files/Queue/Architecture) ให้เฉพาะ platform admin
// เรียกใน layout.tsx (server component) ของแต่ละโฟลเดอร์
// middleware กันแค่ "ต้องล็อกอิน" — ตัวนี้กัน "ต้องเป็น platform admin" อีกชั้น
export async function requirePlatformAdminPage() {
  const admin = await verifyAdminSession();
  if (!admin) redirect("/admin/login");
  const fresh = await refreshAdminIdentity(admin).catch(() => null);
  // ⚠️ ส่งไป /admin ไม่ใช่ /admin/dashboard — dashboard อ่านด้วยสิทธิ์ report.view ซึ่ง role
  // คลัง/แคตาล็อกไม่มี การ redirect ตายตัวจึงพาไปเจอการ์ด "ไม่มีสิทธิ์" · /admin เลือกปลายทาง
  // จากนิยามเมนู (firstAdminDestination) ให้ได้หน้าที่บัญชีนั้นเปิดได้จริง
  if (fresh?.is_platform_admin !== true) redirect("/admin");
}
