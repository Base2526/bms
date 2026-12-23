// =============================================================
// BMS RBAC — permission catalog + enforcement
// -------------------------------------------------------------
// Administrator = super (ได้ทุกสิทธิ์เสมอ กันล็อกตัวเองออก)
// role อื่นดึงสิทธิ์จาก bms_role_permissions
// =============================================================

import { GraphQLError } from "graphql/error";
import { requireAuth } from "@/lib/auth";
import { getClient } from "@/lib/db";
import { beginTenantTx, getTenantId } from "./tenant";
import { BUSINESS_MODULE_PERMISSION_REQUIREMENTS, businessModulesAllow, type BusinessModule } from "./businessModuleCatalog";
import { getBusinessModuleAccess } from "./businessModules";

export const BMS_PERMISSIONS = [
  // Outpatient clinic pilot. Clinical reads also require explicit clinic staff access;
  // Administrator's super-role permission alone cannot open a patient chart.
  "clinic.staff.manage",
  "clinic.patient.register",
  "clinic.patient.read",
  "clinic.appointment.manage",
  "clinic.record.read",
  "clinic.record.write",
  "clinic.record.sign",
  "clinic.billing.manage",
  "clinic.audit.read",
  "operations.quality.view",
  "operations.quality.manage",
  "operations.quality.hold",
  "operations.quality.review",
  "operations.material.view",
  "operations.material.manage",
  "operations.material.review",
  "operations.roster.manage",
  "operations.production.manage",
  "operations.production.post",
  "operations.standard.manage",
  "operations.standard.assess",
  "operations.improvement.manage",
  "operations.roster.accept",
  "operations.handover.manage",
  "operations.handover.receive",
  "operations.summary.review",
  "operations.checklist.view",
  "operations.checklist.execute",
  "operations.checklist.review",
  "operations.checklist.manage",
  "retail_local.license.view",
  "retail_local.license.manage",
  "product.view",
  "product.edit",
  "product.spec.publish",
  "product.weighted_price.publish",
  "product.delete",
  "stock.adjust",
  // โอนย้ายระหว่างสาขา + นับสต็อก — seed ที่ 7.98
  // .count = เดินนับและกรอกตัวเลข · .count.apply = ยืนยันว่าของหายจริงเท่านั้น
  // (คนละการตัดสินใจ จึงคนละสิทธิ์ — Warehouse นับได้ แต่ปิดใบนับไม่ได้)
  "inventory.transfer",
  "inventory.requisition.view",
  "inventory.requisition.create",
  "inventory.requisition.review",
  "inventory.count",
  "inventory.count.apply",
  "order.view",
  "order.create",
  "order.pay",
  "order.ship",
  "order.cancel",
  "order.return",
  "order.line.cancel",
  "quotation.view",
  "quotation.create",
  "quotation.approve",
  "quotation.send",
  "quotation.accept",
  "quotation.convert",
  "purchase.view",
  "purchase.edit",
  "purchase.receive",
  "purchase.cancel",
  "payment.view",
  "payment.submit",
  "payment.confirm",
  "payment.refund",
  "shipping.view",
  "shipping.create",
  "shipping.update",
  "inbox.view",
  "inbox.reply",
  "inbox.manage",
  "inbox.assign",
  "customer.view",
  "customer.edit",
  "report.view",
  "report.email",
  "action.manage",
  // จัดการทีมงานในร้านตัวเอง — seed ให้ Manager ที่ 7.78 (Administrator เป็น super อยู่แล้ว)
  // ยังมี rank guard อีกชั้นที่ `staffRoles.ts` + `userAdmin.ts`: มีสิทธิ์นี้ก็ยังแตะ
  // Administrator / Manager คนอื่น / platform admin ไม่ได้
  "user.view",
  "user.manage",
  "ai_quality.view",
  "ai_quality.review",
  "coupon.view",
  "coupon.manage",
  // สมาชิก + แต้มสะสม — seed ที่ 7.96
  // .adjust แยกจาก .manage เพราะปรับแต้มด้วยมือคือการสร้างมูลค่าให้ลูกค้าโดยตรง
  // (แต้มค้าง = หนี้สินของร้าน) ไม่ใช่แค่แก้ข้อมูลติดต่อ
  "member.view",
  "member.manage",
  "loyalty.adjust",
  "loyalty.settings",
  "followup.view",
  "followup.manage",
  "retention.view",
  "retention.manage",
  // Payroll & OT (10.174) — salary data; no role is seeded (Administrator is super).
  // view = workspace/runs/export, manage = rates/holidays/time entries/draft runs,
  // approve = approve rule sets and runs (a second person unless the rule set allows self-approval).
  "payroll.view",
  "payroll.manage",
  "payroll.approve",
  // Buffet costing (10.178) — seeded to Manager. view = costs, plans and results, manage = packages, plans, rounds,
  // record = kitchen log and stock of a round. Moving stock also needs stock.adjust, publishing a price also needs
  // product.edit, and sales figures also need report.view.
  "buffet.view",
  "buffet.manage",
  "buffet.record",
  "pharmacy.assessment.read",
  "pharmacy.assessment.assign",
  "pharmacy.assessment.request_more_information",
  "pharmacy.assessment.review",
  "pharmacy.assessment.approve",
  "pharmacy.assessment.reject",
  "pharmacy.protocol.manage",
  "pharmacy.audit.read",
  // หลักฐานทางคลินิก (9.25) — seed ให้ Pharmacist เท่านั้น ไม่ให้ Manager
  // (Administrator ได้อัตโนมัติเพราะเป็น super) รูปใบสั่งยาเป็นข้อมูลสุขภาพ
  // ผู้ชมต้องแคบกว่าตัวเคสเอง
  "pharmacy.evidence.read",
  "pharmacy.evidence.manage",
  // จัดประเภทยา/นโยบายการขายรายสินค้า — seed ที่ 7.87
  // .review ให้เฉพาะ Pharmacist และโค้ดยังเช็ค is_licensed_pharmacist ซ้ำ
  // เหมือน approveAssessment() เพราะ Administrator ได้ทุก permission อัตโนมัติ
  "pharmacy.policy.read",
  "pharmacy.policy.review",
  // สาขา (bms_locations มีมาตั้งแต่ 7.84 แต่ไม่เคยมีทางสร้างจากแอป จนมาเปิดที่ 9.1)
  // — Manager เท่านั้น เพราะผูกกับใบกำกับภาษี/ใบอนุญาตขายยา/การตัดสต็อกข้ามสาขา
  "location.manage",
  // POS — seed ที่ 7.87
  "pos.sell",
  "pos.open_item.sell",
  "pos.shift.open",
  "pos.shift.close",
  "pos.discount.approve",
  "pos.device.manage",
  "retail.kiosk.manage",
  "pos.pin.manage",
  // จัดการบัญชีพนักงานหน้าร้าน (role Cashier + ปิดทางเข้าหลังบ้าน) — seed ที่ 7.92
  "pos.staff.manage",
  "pos.void",
  "pos.cash.movement",
  // เริ่ม/ปิดยอดค่าใช้จ่ายเงินสดย่อยได้ แต่เงินจริงที่ออกยังต้องมีคนที่สอง
  // ซึ่งถือ pos.cash.movement กด PIN อนุมัติทุกครั้ง
  "pos.expense.create",
  // เจ้าของร้านบันทึกค่าใช้จ่ายที่สำรองด้วยเงินส่วนตัวได้โดยไม่แตะลิ้นชัก
  // ค่าเริ่มต้น seed ให้ Administrator เท่านั้น (9.8)
  "pos.expense.personal",
  // เติม/ดูแลกระเป๋าเงินสดย่อยนอกลิ้นชักของแต่ละสาขา (9.9)
  "pos.petty_cash.manage",
  "pos.shift.report",
  "pos.shift.report.all",
  "pos.nosale",
  // รับคืนที่สาขาอื่นทำให้ stock เข้าอีกสาขาและเงินสดออกจากกะผู้รับคืน
  // จึงต้องมีผู้อนุมัติคนที่สองซึ่งถือสิทธิ์นี้ (9.34)
  "pos.return.cross_branch",
  // คืนสินค้าโดยไม่มีใบเสร็จ — seed ให้ Manager เท่านั้นที่ 8.2
  // แยกจาก order.return: การคืนที่อ้างบิลได้เป็นงานประจำ ส่วนการคืนที่ไม่มีบิล
  // คือการจ่ายเงินออกโดยเชื่อคำบอกเล่า
  "pos.return.noreceipt",
  // Restaurant POS (9.45) — อย่าใช้สิทธิ์ shipping/device แทนงานหน้าร้านที่คนละความหมาย
  "restaurant.floor.manage",
  "restaurant.kitchen.update",
  "restaurant.check.cancel",
  // Delivery-platform boundary (10.12). Credentials/mapping/finance remain
  // separate from branch operators who review and hand over food.
  "delivery.integration.view",
  "delivery.integration.manage",
  "delivery.mapping.manage",
  "restaurant.order_intake.manage",
  "restaurant.delivery.review",
  "restaurant.delivery.handoff",
  "delivery.settlement.view",
  "delivery.settlement.manage",
  "delivery.dispute.manage",
  // Board game cafe — แยกงานเวลา/โต๊ะ/คลังเกมเล่นออกจาก POS สินค้าและ inventory
  "board_game.session.manage",
  "board_game.session.override_time",
  "board_game.session.cancel",
  "board_game.floor.manage",
  "board_game.rate.manage",
  "board_game.library.view",
  "board_game.library.manage",
  "board_game.reports.view",
  "board_game.pass.manage",
  "board_game.offer.manage",
  // อ่านเลขบัตรที่ร้านรับไว้ค้ำกล่องเกมกลับออกมา (`9.93`) — seed ให้ Manager เท่านั้น
  // การรับบัตรเป็นงานเคาน์เตอร์ (ใช้ board_game.session.manage) แต่การเปิดดูเลข
  // เป็นการกระทำคนละอย่าง และเป็นอย่างเดียวที่ต้องอธิบายได้ว่าทำไมถึงอ่าน
  "board_game.identity.reveal",
  // ชุดข้อมูลวิเคราะห์ที่ร้านยินยอมส่งให้ทีม Support (9.46)
  "support.logs.view",
  "support.logs.export",
  "support.logs.send",
  // ค่าคอมพนักงาน — seed ที่ 8.5 · .view แยกจาก .manage เพราะหัวหน้าทีมควรดูยอดของ
  // ทีมได้โดยไม่ต้องมีสิทธิ์แก้อัตรา (อัตราคือเงินเดือน ไม่ใช่รายงาน)
  // บัตรของขวัญ / เครดิตร้าน — seed ที่ 8.9
  // .redeem ให้ทุกคนที่ขายหน้าร้าน · .issue/.adjust ให้ Manager เพราะเป็นการสร้าง
  // และแก้ "เงิน" ของลูกค้าโดยตรง ไม่ใช่การรับชำระ
  // มัดจำ/ค้างชำระ — seed ที่ 9.0 · .take ให้คนขาย (รับเงิน) · .cancel ให้ Manager
  // (ยกเลิก/ยึดมัดจำเป็นการตัดสินใจเรื่องเงินของลูกค้า)
  "pos.deposit.take",
  "pos.deposit.cancel",
  "storecredit.issue",
  "storecredit.redeem",
  "storecredit.adjust",
  // ขายเชื่อ / ลูกหนี้การค้า — seed ที่ 9.30
  // .sell แยกจาก .collect เพราะ "ปล่อยของออกไปโดยยังไม่ได้เงิน" กับ "รับเงิน" เป็น
  // ความเสี่ยงคนละระดับ · .writeoff แยกจาก .manage เพราะการตัดหนี้สูญคือการลบ
  // สินทรัพย์ของร้านทิ้ง ไม่ใช่การตั้งค่า
  "ar.view",
  "ar.sell",
  "ar.collect",
  "ar.manage",
  "ar.writeoff",
  "commission.view",
  "commission.manage",
  // ใบกำกับภาษี — seed ที่ 7.88
  "tax.document.view",
  "tax.document.issue",
  "tax.document.adjust",
  "tax.period.close",
  "tax.setting.manage",
  // e-Tax นำส่งกรมสรรพากร — seed ที่ 7.94
  "etax.view",
  "etax.manage",
  // เอกสารรายจ่าย: ภาษีซื้อ ค่าใช้จ่าย หัก ณ ที่จ่าย — seed ที่ 10.11 (Manager)
  "expense.view",
  "expense.manage",
  // Bank reconciliation is evidence-only. Import/review/month-close are kept
  // separate because each action has a different financial-control boundary.
  "bank_reconciliation.view",
  "bank_reconciliation.import",
  "bank_reconciliation.review",
  "bank_reconciliation.close",
] as const;
export type BmsPermission = (typeof BMS_PERMISSIONS)[number];

const SUPER_ROLE = "Administrator";

/** โหลดสิทธิ์ของ admin ปัจจุบัน (cache บน ctx เพื่อไม่ query ซ้ำต่อ request) */
export async function loadPermissions(ctx: any): Promise<Set<string>> {
  if (ctx.__bmsPerms) return ctx.__bmsPerms;

  const auth = requireAuth(ctx);
  const hasAdminIdentity = Boolean(ctx?.admin?.id);
  const canUseAdminPermissions = auth.scope === "admin" || (auth.scope === "web" && hasAdminIdentity);

  if (!canUseAdminPermissions) {
    throw new GraphQLError("Admin only", {
      extensions: { code: "FORBIDDEN", http: { status: 403 } },
    });
  }
  // x-scope: web with a storefront user cookie AND a different staff cookie: permissions would come
  // from the staff account while requireAuth().author_id names the storefront user, so writes and
  // audits would credit the wrong person. Refuse the ambiguous request (recheck 2026-12-07, K3).
  if (auth.scope === "web" && ctx?.user?.id != null && String(ctx.user.id) !== String(ctx.admin.id)) {
    throw new GraphQLError("บัญชีที่เข้าสู่ระบบหน้าร้านกับบัญชีพนักงานเป็นคนละบัญชี — ออกจากระบบหน้าร้านหรือใช้งานจากหน้าแอดมิน", {
      extensions: { code: "FORBIDDEN", reason: "MIXED_IDENTITY", http: { status: 403 } },
    });
  }

  const roleName: string = ctx?.admin?.role || "";
  let perms: Set<string>;
  if (roleName === SUPER_ROLE) {
    perms = new Set(BMS_PERMISSIONS); // super: ทุกสิทธิ์
  } else {
    // per-tenant: สิทธิ์ของ role แยกตามร้าน
    const client = await getClient();
    try {
      const tenantId = getTenantId(ctx);
      await beginTenantTx(client, tenantId);
      const res = await client.query<{ permission: string }>(
        `SELECT rp.permission
           FROM bms_role_permissions rp
           JOIN roles r ON r.id = rp.role_id
          WHERE r.name = $1 AND rp.tenant_id = $2`,
        [roleName, tenantId]
      );
      perms = new Set(res.rows.map((r) => r.permission));
      await client.query("COMMIT");
    } catch (err) {
      try { await client.query("ROLLBACK"); } catch {}
      throw err;
    } finally {
      client.release();
    }
  }
  ctx.__bmsPerms = perms;
  return perms;
}

/** ต้องมีสิทธิ์ที่ระบุ ไม่งั้น throw FORBIDDEN */
export async function requirePermission(ctx: any, perm: BmsPermission): Promise<void> {
  const perms = await loadPermissions(ctx);
  if (!perms.has(perm)) {
    throw new GraphQLError(`ไม่มีสิทธิ์: ${perm}`, {
      extensions: { code: "FORBIDDEN", http: { status: 403 }, permission: perm },
    });
  }

  const modules = BUSINESS_MODULE_PERMISSION_REQUIREMENTS[perm];
  if (modules?.length) await requireBusinessModules(ctx, modules, perm);
}

export async function requireBusinessModules(
  ctx: any, required: readonly BusinessModule[], permission?: BmsPermission,
): Promise<void> {
  if (!required.length) return;
  if (await hasBusinessModules(ctx, required)) return;
  throw new GraphQLError(`ยังไม่ได้เปิดโมดูลที่ต้องใช้: ${required.join(" / ")}`, {
    extensions: {
      code: "FORBIDDEN", http: { status: 403 }, ...(permission ? { permission } : {}),
      reason: "BUSINESS_MODULE_NOT_ENABLED", requiredModules: required,
    },
  });
}

export async function hasBusinessModules(ctx: any, required: readonly BusinessModule[]): Promise<boolean> {
  if (!required.length) return true;
  const tenantId = getTenantId(ctx);
  const accessCache = (ctx.__bmsModuleAccess ??= Object.create(null)) as Record<string, ReturnType<typeof getBusinessModuleAccess>>;
  accessCache[tenantId] ??= getBusinessModuleAccess(tenantId);
  const access = await accessCache[tenantId];
  return businessModulesAllow(access.enforced, access.modules, required);
}

export async function hasAllBusinessModules(ctx: any, required: readonly BusinessModule[]): Promise<boolean> {
  if (!required.length) return true;
  const tenantId = getTenantId(ctx);
  const accessCache = (ctx.__bmsModuleAccess ??= Object.create(null)) as Record<string, ReturnType<typeof getBusinessModuleAccess>>;
  accessCache[tenantId] ??= getBusinessModuleAccess(tenantId);
  const access = await accessCache[tenantId];
  return !access.enforced || required.every((module) => access.modules.includes(module));
}

export async function requireAllBusinessModules(
  ctx: any, required: readonly BusinessModule[], permission?: BmsPermission,
): Promise<void> {
  if (await hasAllBusinessModules(ctx, required)) return;
  throw new GraphQLError(`ต้องเปิดโมดูลทั้งหมดที่รายงานนี้ใช้: ${required.join(" / ")}`, {
    extensions: {
      code: "FORBIDDEN", http: { status: 403 }, ...(permission ? { permission } : {}),
      reason: "BUSINESS_MODULES_NOT_ENABLED", requiredModules: required,
    },
  });
}

/** รายชื่อสิทธิ์ของ admin ปัจจุบัน (สำหรับ UI gating) */
export async function myPermissions(ctx: any): Promise<string[]> {
  const perms = await loadPermissions(ctx);
  return [...perms];
}

// ---- matrix editor (จัดการสิทธิ์ต่อ role, per-tenant) ----
export async function listRolesWithPermissions(tenantId: string) {
  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId);
    const res = await client.query<{ id: string; name: string; is_super: boolean; permissions: string[] }>(
      `SELECT r.id, r.name,
              (r.name = $1) AS is_super,
              COALESCE(array_agg(rp.permission) FILTER (WHERE rp.permission IS NOT NULL), '{}') AS permissions
         FROM roles r
         LEFT JOIN bms_role_permissions rp ON rp.role_id = r.id AND rp.tenant_id = $2
        WHERE r.is_active
        GROUP BY r.id, r.name
        ORDER BY r.name`,
      [SUPER_ROLE, tenantId]
    );
    await client.query("COMMIT");
    // super role: แสดงว่าได้ทุกสิทธิ์
    return res.rows.map((r) => ({
      id: r.id,
      name: r.name,
      is_super: r.is_super,
      permissions: r.is_super ? [...BMS_PERMISSIONS] : r.permissions,
    }));
  } catch (err) {
    try { await client.query("ROLLBACK"); } catch {}
    throw err;
  } finally {
    client.release();
  }
}

/** แทนที่สิทธิ์ทั้งชุดของ role เฉพาะร้านนี้ (ยกเว้น Administrator ที่เป็น super) */
export async function setRolePermissions(
  tenantId: string, roleId: string, permissions: string[], actorId: string
): Promise<boolean> {
  if (!actorId?.trim() || actorId === "undefined") {
    throw new GraphQLError("ไม่พบผู้แก้ไขสิทธิ์", { extensions: { code: "FORBIDDEN" } });
  }
  if (!Array.isArray(permissions) || permissions.some((p) => !(BMS_PERMISSIONS as readonly string[]).includes(p))) {
    throw new GraphQLError("มีสิทธิ์ที่ไม่อยู่ในทะเบียน", { extensions: { code: "BAD_USER_INPUT" } });
  }
  const valid = [...new Set(permissions)];
  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId, { editorId: actorId });
    // Serialize matrix edits for this tenant so concurrent saves cannot interleave delete/insert.
    const tenant = await client.query(`SELECT id FROM bms_tenants WHERE id = $1 FOR UPDATE`, [tenantId]);
    if (!tenant.rowCount) throw new GraphQLError("ไม่พบร้าน", { extensions: { code: "BAD_USER_INPUT" } });
    const role = await client.query<{ name: string }>(`SELECT name FROM roles WHERE id = $1`, [roleId]);
    if (!role.rowCount) throw new GraphQLError("ไม่พบ role", { extensions: { code: "BAD_USER_INPUT" } });
    if (role.rows[0].name === SUPER_ROLE) {
      throw new GraphQLError("แก้สิทธิ์ Administrator ไม่ได้ (super role ได้ทุกสิทธิ์เสมอ)", {
        extensions: { code: "BAD_USER_INPUT" },
      });
    }
    const before = await client.query<{ permission: string }>(
      `SELECT permission FROM bms_role_permissions WHERE tenant_id = $1 AND role_id = $2`,
      [tenantId, roleId]
    );
    const old = new Set(before.rows.map((r) => r.permission));
    const next = new Set(valid);
    await client.query(`DELETE FROM bms_role_permissions WHERE tenant_id = $1 AND role_id = $2`, [tenantId, roleId]);
    if (valid.length > 0) {
      const values = valid.map((_, i) => `($1, $2, $${i + 3})`).join(", ");
      await client.query(
        `INSERT INTO bms_role_permissions (tenant_id, role_id, permission) VALUES ${values}`,
        [tenantId, roleId, ...valid]
      );
    }
    await client.query(
      `INSERT INTO bms_audit_log (tenant_id, actor, action, target, meta)
       VALUES ($1, $2, 'rbac.set', $3, $4::jsonb)`,
      [tenantId, actorId, roleId, JSON.stringify({
        added: valid.filter((p) => !old.has(p)),
        removed: [...old].filter((p) => !next.has(p)),
      })]
    );
    await client.query("COMMIT");
    return true;
  } catch (err) {
    try { await client.query("ROLLBACK"); } catch {}
    throw err;
  } finally {
    client.release();
  }
}
