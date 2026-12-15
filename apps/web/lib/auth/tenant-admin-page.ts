import "server-only";
import { redirect } from "next/navigation";
import { verifyAdminSession } from "@/lib/auth/server";
import { refreshAdminIdentity } from "@/lib/auth/adminIdentity";

// Gate หน้าเครื่องมือระดับผู้ดูแลร้าน:
// Administrator ของร้านเข้าได้ และ platform admin เข้าได้ตอน drill-down/ดูแลระบบ.
export async function requireTenantAdministratorPage() {
  const admin = await verifyAdminSession();
  if (!admin) redirect("/admin/login");

  const fresh = await refreshAdminIdentity(admin).catch(() => null);

  // ⚠️ ส่งไป /admin ไม่ใช่ /admin/dashboard — dashboard อ่านด้วยสิทธิ์ report.view ซึ่ง role
  // คลัง/แคตาล็อกไม่มี การ redirect ตายตัวจึงพาไปเจอการ์ด "ไม่มีสิทธิ์" · /admin เลือกปลายทาง
  // จากนิยามเมนู (firstAdminDestination) ให้ได้หน้าที่บัญชีนั้นเปิดได้จริง
  if (fresh?.role !== "Administrator" && fresh?.is_platform_admin !== true) redirect("/admin");
}
