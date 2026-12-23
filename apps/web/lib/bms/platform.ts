// =============================================================
// BMS SaaS — platform admin (เจ้าของแพลตฟอร์ม เหนือทุกร้าน)
// -------------------------------------------------------------
// ต่างจาก Administrator (super ภายในร้านตัวเอง):
// platform admin = query/จัดการ "ข้ามร้าน" ได้
//
// ความปลอดภัย: เช็คสิทธิ์จาก DB ทุกครั้ง (ไม่เชื่อ flag ใน JWT)
// การอ่าน tenant list เป็น cross-tenant โดยตั้งใจ — ผ่าน query() ปกติ
// (bms_tenants ไม่ได้อยู่ใต้ per-tenant RLS)
// =============================================================

import { GraphQLError } from "graphql/error";
import type { PoolClient } from "pg";
import { requireAuth } from "@/lib/auth";
import { query, getClient } from "@/lib/db";
import { beginTenantTx, DEFAULT_TENANT_ID } from "./tenant";
import { insertSecurityEventInTx } from "./securityEvents";

/** platform admin หรือไม่ — อ่านสด ๆ จาก DB ด้วย id ใน session */
export async function isPlatformAdmin(ctx: any): Promise<boolean> {
  const auth = requireAuth(ctx, { optionalAdmin: true });
  if (auth.scope !== "admin" || !auth.author_id) return false;
  try {
    const res = await query<{ is_platform_admin: boolean }>(
      `SELECT is_platform_admin FROM users WHERE id = $1`,
      [auth.author_id]
    );
    return res.rows[0]?.is_platform_admin === true;
  } catch (e: any) {
    // migration 5.6 ยังไม่ apply (column ไม่มี) → ถือว่าไม่ใช่ platform admin
    // ป้องกันหน้า admin ล่มทั้งระบบถ้า deploy มาก่อน migrate
    if (e?.code === "42703") return false;
    throw e;
  }
}

/** ต้องเป็น platform admin ไม่งั้น throw FORBIDDEN */
export async function requirePlatformAdmin(ctx: any): Promise<void> {
  if (!(await isPlatformAdmin(ctx))) {
    throw new GraphQLError("เฉพาะแอดมินแพลตฟอร์มเท่านั้น", {
      extensions: { code: "FORBIDDEN", http: { status: 403 } },
    });
  }
}

export type TenantRow = {
  id: string;
  name: string;
  slug: string;
  businessArchetype: string | null;
  plan: string;
  active: boolean;
  created_at: string;
  users: number;
  products: number;
  orders: number;
  revenue: number;
};

/** รายการทุกร้าน + สถิติสรุป (cross-tenant — platform admin เท่านั้น) */
export async function listTenants(): Promise<TenantRow[]> {
  const res = await query<any>(
    `SELECT t.id, t.name, t.slug, profile.business_archetype, t.plan, t.active, t.created_at,
            (SELECT COUNT(*) FROM users u WHERE u.tenant_id = t.id)::int AS users,
            (SELECT COUNT(*) FROM bms_products p WHERE p.tenant_id = t.id)::int AS products,
            (SELECT COUNT(*) FROM bms_orders o WHERE o.tenant_id = t.id)::int AS orders,
            COALESCE((SELECT SUM(o.total_amount) FROM bms_orders o
                       WHERE o.tenant_id = t.id
                         AND o.status IN ('PAID','PACKING','SHIPPED','COMPLETED')), 0) AS revenue
       FROM bms_tenants t
       LEFT JOIN bms_store_profile profile ON profile.tenant_id = t.id
      ORDER BY t.created_at ASC`
  );
  return res.rows.map((r) => ({
    id: r.id,
    name: r.name,
    slug: r.slug,
    businessArchetype: r.business_archetype ?? null,
    plan: r.plan,
    active: r.active,
    // pg คืน created_at เป็น Date object — ต้องแปลงเป็น ISO string เอง
    // (GraphQLString.serialize บน Date จะเรียก .valueOf() ได้ epoch number แล้วแปลงเป็น string ตัวเลข ไม่ใช่วันที่)
    created_at: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
    users: r.users ?? 0,
    products: r.products ?? 0,
    orders: r.orders ?? 0,
    revenue: Number(r.revenue ?? 0),
  }));
}

/** เปิด/ปิดร้าน (ปิด = ระงับการใช้งาน) */
export async function setTenantActive(tenantId: string, active: boolean, actorId: string): Promise<boolean> {
  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId, { editorId: actorId });
    const res = await client.query(`UPDATE bms_tenants SET active = $2 WHERE id = $1`, [tenantId, active]);
    if (res.rowCount) {
      await client.query(
        `INSERT INTO bms_audit_log(tenant_id,actor,action,target,meta)
         VALUES($1,$2,$3,$1::uuid::text,$4::jsonb)`,
        [tenantId, actorId, active ? "tenant.activate" : "tenant.suspend", JSON.stringify({ active })]
      );
    }
    await client.query("COMMIT");
    return (res.rowCount ?? 0) > 0;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally { client.release(); }
}

/** ชื่อร้าน (bms_tenants.name) จาก tenantId — ใช้เป็นชื่อร้านชื่อเดียวทั้งระบบ (AI/เอกสาร) */
export async function getTenantName(tenantId: string): Promise<string | null> {
  const r = await query<{ name: string }>(`SELECT name FROM bms_tenants WHERE id = $1`, [tenantId]);
  return r.rows[0]?.name ?? null;
}

/** Stable public-shop handle used when customer-safe tools return a product link. */
export async function getTenantSlug(tenantId: string): Promise<string | null> {
  const r = await query<{ slug: string }>(
    `SELECT slug FROM bms_tenants WHERE id = $1 AND active = TRUE`,
    [tenantId]
  );
  return r.rows[0]?.slug ?? null;
}

/** normalize slug: ตัวเล็ก, อนุญาต a-z 0-9 และ '-' (อื่น ๆ → '-'), ตัด '-' ซ้ำ/หัวท้าย */
function normalizeSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * แก้ชื่อร้าน (bms_tenants.name) + slug — ให้ Administrator ของร้านแก้เองได้
 * slug: validate รูปแบบ + unique (ยกเว้นตัวเอง) · bms_tenants ไม่มี revision trigger จึงแก้ได้ตรง ๆ
 */
export async function updateTenantIdentity(
  tenantId: string,
  patch: { name?: string | null; slug?: string | null },
  actorId: string
): Promise<{ id: string; name: string; slug: string }> {
  const name = typeof patch.name === "string" && patch.name.trim() ? patch.name.trim() : null;

  let slug: string | null = null;
  if (typeof patch.slug === "string" && patch.slug.trim()) {
    slug = normalizeSlug(patch.slug);
    if (!slug) throw new Error("slug ไม่ถูกต้อง (ใช้ได้เฉพาะ a-z, 0-9, -)");
  }
  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId, { editorId: actorId });
    if (slug) {
      const dup = await client.query(`SELECT 1 FROM bms_tenants WHERE slug = $1 AND id <> $2 LIMIT 1`, [slug, tenantId]);
      if ((dup.rowCount ?? 0) > 0) throw new Error(`slug "${slug}" ถูกใช้แล้วโดยร้านอื่น`);
    }
    const res = await client.query<{ id: string; name: string; slug: string }>(
      `UPDATE bms_tenants
          SET name = COALESCE($2, name), slug = COALESCE($3, slug)
        WHERE id = $1
        RETURNING id, name, slug`,
      [tenantId, name, slug]
    );
    if (res.rowCount === 0) throw new Error("ไม่พบร้าน");
    await client.query(
      `INSERT INTO bms_audit_log(tenant_id,actor,action,target,meta)
       VALUES($1,$2,'tenant.identity_update',$1::uuid::text,$3::jsonb)`,
      [tenantId, actorId, JSON.stringify({ name: res.rows[0].name, slug: res.rows[0].slug })]
    );
    await client.query("COMMIT");
    return res.rows[0];
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Module rows that keep a blocking FK to users, products, customers, orders, locations or each
 * other. Children come before their parents. `tenant-purge-order-db-contract` compares the whole
 * purge with every foreign key in the schema, so a new table that would block it fails there.
 * Never turn those keys into CASCADE: they protect real shops from losing evidence.
 *
 * Signed clinical notes, reviewed clinic charges and a shop bound to a Retail Local machine are
 * left out on purpose: the purge fails and rolls back instead of removing them.
 */
const PURGE_PAYROLL = [
  "bms_payroll_events", "bms_payroll_run_lines", "bms_payroll_runs", "bms_payroll_time_entries",
  "bms_payroll_employee_rates", "bms_payroll_holidays", "bms_payroll_rule_sets",
] as const;
/** Buffet evidence points at production rows, so it leaves before operations. */
const PURGE_BUFFET = [
  "bms_buffet_requests", "bms_buffet_admissions", "bms_buffet_entries", "bms_buffet_stock_links", "bms_buffet_run_packages", "bms_buffet_runs",
  "bms_buffet_plan_versions", "bms_buffet_plans", "bms_buffet_package_versions", "bms_buffet_packages",
] as const;
const PURGE_BEFORE_SHARED_PARENTS = [
  // Sales, returns, credit and tax evidence
  "bms_sales_quotation_lines", "bms_sales_quotations",
  "bms_customer_return_events", "bms_customer_return_evidence", "bms_customer_return_requests", "bms_customer_return_tokens",
  "bms_pos_return_open_items",
  "bms_tax_request_emails", "bms_tax_document_actions", "bms_tax_period_snapshots",
  "bms_board_game_pass_renewal_runs", "bms_board_game_pass_renewals",
  "bms_store_credit_ledger", "bms_store_credits", "bms_commission_rules",
  // Retention
  "bms_retention_campaign_events", "bms_retention_campaign_recipients", "bms_retention_campaigns", "bms_retention_marketing_consents",
  // Stock, purchasing and fish dock
  "bms_opening_stock_lines", "bms_opening_stock_documents",
  "bms_inventory_value_entries", "bms_stock_count_items", "bms_stock_counts", "bms_inventory_wastage",
  "bms_purchase_suggestion_previews",
  "bms_fish_delivery_plan_lines", "bms_fish_delivery_plan_orders", "bms_fish_delivery_plans",
  "bms_fish_late_cost_adjustments", "bms_fish_intake_lines", "bms_fish_intakes", "bms_fish_storage_counts",
  // Factory: its production rows left with operations above
  "bms_factory_demands", "bms_factory_bom_items", "bms_factory_boms", "bms_factory_machines", "bms_factory_qc_policies",
  // Delivery platforms
  "bms_delivery_adjustments", "bms_delivery_disputes", "bms_delivery_commands", "bms_delivery_handoffs",
  "bms_delivery_order_lines", "bms_delivery_settlement_lines", "bms_delivery_orders", "bms_delivery_menu_mappings",
  // Customer Kiosks and opening plans
  "bms_restaurant_kiosk_submission_items", "bms_restaurant_kiosk_submissions", "bms_restaurant_kiosk_devices", "bms_restaurant_kiosks",
  "bms_retail_kiosk_submissions", "bms_retail_kiosk_devices", "bms_retail_kiosks", "bms_kiosk_desktop_release_branches",
  "bms_restaurant_launch_requests", "bms_restaurant_launch_scenario_versions", "bms_restaurant_launch_scenarios", "bms_restaurant_launch_plans",
  // Clinic drafts
  "bms_clinic_appointment_reschedules", "bms_clinic_charge_lines", "bms_clinic_charge_sheets", "bms_clinic_care_team",
  "bms_clinic_encounters", "bms_clinic_appointments", "bms_clinic_break_glass", "bms_clinic_patient_contacts",
  "bms_clinic_patients", "bms_clinic_hn_counters", "bms_clinic_staff",
  // Catalogue rows with a second product, variant or publisher
  "bms_branch_price_windows", "bms_branch_prices", "bms_weighted_kg_prices", "bms_product_technical_specs",
  "bms_product_bundle_items", "bms_product_modifier_items", "bms_product_serials",
] as const;

/**
 * ลบร้านถาวร — **เฉพาะร้านทดสอบ** (slug ต้องขึ้นต้นด้วย "test-") กันมือลั่นลบร้านลูกค้าจริง
 * ห้ามลบ DEFAULT_TENANT_ID เด็ดขาด (ร้านระบบที่ fixture/seed เก่าอ้างถึง)
 *
 * ลำดับ DELETE อ้างจาก FK graph จริงใน db/migrations (verify แล้ว ไม่ใช่เดา):
 * เกือบทุกตาราง BMS ผูก tenant_id ... ON DELETE CASCADE เข้า bms_tenants อยู่แล้ว (ตั้งแต่ 5.1
 * เป็นต้นไป) ยกเว้น 8 ตารางเดิมจาก migration 4.0 ที่ตอนนั้นสร้าง FK แบบ RESTRICT (ไม่ cascade):
 * bms_products/bms_inventory/bms_orders/bms_order_items/bms_stock_movements/bms_customers/
 * bms_customer_identities/bms_customer_addresses — 6 ใน 8 ตัวนี้ cascade กันเองอยู่แล้วผ่าน FK
 * อื่นที่ระบุ ON DELETE CASCADE ทีหลัง (inventory/order_items ← products/orders, identities/
 * addresses ← customers) เหลือแค่ 2 จุดที่ต้องลบเอง: bms_stock_movements และ bms_purchase_order_items
 * (ทั้งคู่มี FK ไป bms_products แบบ RESTRICT) — purchase_order_items ลบไปพร้อม bms_purchase_orders
 * (cascade). users.tenant_id ก็เป็น RESTRICT (4.1) และ POS รุ่นหลังมีหลักฐานที่อ้างทั้ง users,
 * shifts, devices และ PO แบบ RESTRICT จึงต้องลบ POS ledgers/shifts ก่อน users และ tenant เสมอ
 * ไม่งั้น FK error. ใช้ query() ธรรมดา (ไม่ใช้ beginTenantTx) เพราะ bms_app role ไม่มีสิทธิ์บนตาราง
 * users เลย (ดู 4.3__bms_rls_role.sql — grant เฉพาะตาราง bms_*)
 */
async function deleteTenantRows(client: PoolClient, tenantIds: string[]): Promise<void> {
  if (!tenantIds.length) return;
  // Confirmed time keeps the roster it came from, so payroll leaves before operations.
  for (const table of [...PURGE_PAYROLL, ...PURGE_BUFFET]) await client.query(`DELETE FROM ${table} WHERE tenant_id = ANY($1::uuid[])`, [tenantIds]);
  // H records restrict lot and task deletion; only authorized whole-tenant purge removes them.
  for (const table of ['bms_operation_quality_events','bms_operation_quality_decisions','bms_operation_lot_holds','bms_operation_quality_cases'])
    await client.query(`DELETE FROM ${table} WHERE tenant_id = ANY($1::uuid[])`, [tenantIds]);
  // Release G immutable evidence references PO, canonical runs and branch requests.
  // Remove only inside this already-authorized whole-tenant purge, before those parents.
  await client.query(`DELETE FROM bms_purchase_receipt_evidence WHERE tenant_id = ANY($1::uuid[])`, [tenantIds]);
  await client.query(`DELETE FROM bms_operation_material_events WHERE tenant_id = ANY($1::uuid[])`, [tenantIds]);
  await client.query(`DELETE FROM bms_operation_material_inspections WHERE tenant_id = ANY($1::uuid[])`, [tenantIds]);
  await client.query(`DELETE FROM bms_operation_material_links WHERE tenant_id = ANY($1::uuid[])`, [tenantIds]);
  await client.query(`DELETE FROM bms_operation_material_sources WHERE tenant_id = ANY($1::uuid[])`, [tenantIds]);
  await client.query(`DELETE FROM bms_operation_material_plans WHERE tenant_id = ANY($1::uuid[])`, [tenantIds]);
  // G sources/tasks depend on A–F evidence. Their restrictive graph must also unwind before
  // locations, products and canonical runs; this does not add any new purge entry point.
  for (const table of [
    'bms_operation_improvement_events','bms_operation_improvements','bms_operation_issue_sources',
    'bms_operation_issues','bms_operation_weekly_reviews','bms_operation_learning','bms_operation_standards',
    'bms_operation_production_waste','bms_operation_production_events','bms_operation_production_inputs',
    'bms_operation_production','bms_operation_team_notices','bms_operation_team_events',
    'bms_operation_handovers','bms_operation_rosters','bms_operation_daily_reviews',
    'bms_operation_notices','bms_operation_escalations','bms_operation_policies',
  ]) await client.query(`DELETE FROM ${table} WHERE tenant_id = ANY($1::uuid[])`, [tenantIds]);
  // A renewed pass and its renewal point at each other; release one side first.
  await client.query(
    `UPDATE bms_board_game_member_passes SET renewal_id = NULL
      WHERE tenant_id = ANY($1::uuid[]) AND renewal_id IS NOT NULL`,
    [tenantIds]
  );
  for (const table of PURGE_BEFORE_SHARED_PARENTS) await client.query(`DELETE FROM ${table} WHERE tenant_id = ANY($1::uuid[])`, [tenantIds]);
  // Requisition evidence deliberately restricts deletion of its PO/transfer/product/user.
  // Only this already-authorized full tenant purge removes it, inside the same transaction.
  await client.query(`DELETE FROM bms_branch_requisition_events WHERE tenant_id = ANY($1::uuid[])`, [tenantIds]);
  await client.query(`DELETE FROM bms_branch_requisition_transfers WHERE tenant_id = ANY($1::uuid[])`, [tenantIds]);
  await client.query(`DELETE FROM bms_branch_requisition_purchases WHERE tenant_id = ANY($1::uuid[])`, [tenantIds]);
  await client.query(`DELETE FROM bms_branch_requisition_items WHERE tenant_id = ANY($1::uuid[])`, [tenantIds]);
  await client.query(`DELETE FROM bms_branch_requisitions WHERE tenant_id = ANY($1::uuid[])`, [tenantIds]);
  // Restaurant chat requests (9.66) reference orders, customers and the reviewing user with
  // RESTRICT FKs on purpose (they are the evidence of what was asked for), so they must go
  // before all three or the whole purge fails on this one table.
  await client.query(`DELETE FROM bms_restaurant_order_requests WHERE tenant_id = ANY($1::uuid[])`, [tenantIds]);
  // 10.61 links historical order lines to check items. Only a full, already-authorized tenant
  // purge may release this evidence link; ordinary check deletion must remain FK-protected.
  // Keep it in the purge transaction so any later failure restores the references too.
  await client.query(
    `UPDATE bms_order_items SET restaurant_check_item_id = NULL
      WHERE tenant_id = ANY($1::uuid[]) AND restaurant_check_item_id IS NOT NULL`,
    [tenantIds]
  );
  // 9.44 also keeps a reverse order -> check FK. Release it before deleting
  // checks; the check -> current_order FK otherwise forms a deletion cycle.
  await client.query(
    `UPDATE bms_orders SET restaurant_check_id = NULL
      WHERE tenant_id = ANY($1::uuid[]) AND restaurant_check_id IS NOT NULL`,
    [tenantIds]
  );
  // QR submissions and service calls reference sessions, which in turn retain
  // restrictive check and table FKs. Remove this tenant's entire QR chain first.
  for (const table of [
    'bms_restaurant_service_calls','bms_restaurant_qr_submissions',
    'bms_restaurant_qr_sessions','bms_restaurant_table_qr_tokens',
    'bms_restaurant_waitlist',
  ]) await client.query(`DELETE FROM ${table} WHERE tenant_id = ANY($1::uuid[])`, [tenantIds]);
  // Split/merge self-links have a composite SET NULL FK; release only the
  // selected tenant's references explicitly before deleting its checks.
  await client.query(
    `UPDATE bms_restaurant_checks
        SET split_from_check_id = NULL, merged_into_check_id = NULL
      WHERE tenant_id = ANY($1::uuid[])
        AND (split_from_check_id IS NOT NULL OR merged_into_check_id IS NOT NULL)`,
    [tenantIds]
  );
  // Delete the restaurant floor while its tenant still exists. Letting the tenant cascade it is
  // too late for the floor DELETE trigger: that trigger emits a realtime outbox event whose
  // tenant FK has already disappeared, rolling back the entire purge. Checks must go first because
  // they deliberately retain their table FK; their rounds/tickets cascade from the check.
  await client.query(`DELETE FROM bms_restaurant_checks WHERE tenant_id = ANY($1::uuid[])`, [tenantIds]);
  await client.query(`DELETE FROM bms_restaurant_areas WHERE tenant_id = ANY($1::uuid[])`, [tenantIds]);
  // Board game cafe (9.79-9.83) holds the same kind of evidence with RESTRICT FKs: a session
  // points at the settling order/user/device/shift, a participant at the customer, a title at
  // the product it is sold as, and a copy at the purchase order it arrived on.  `bms_orders`
  // points back at the session (9.82) and at the billing group that the order settles (9.89),
  // while the group points at that same order -- neither side can be deleted first, so release
  // both references here.  After that the session subtree goes as a unit (billing groups,
  // participants and session games all cascade from the session, copies from the title).
  await client.query(
    `UPDATE bms_orders SET board_game_session_id = NULL, board_game_billing_group_id = NULL
      WHERE tenant_id = ANY($1::uuid[])
        AND (board_game_session_id IS NOT NULL OR board_game_billing_group_id IS NOT NULL)`,
    [tenantIds]
  );
  // Reservation deposits (`10.2`) deliberately keep restrictive links between the public
  // reservation, its cash receipt, and the internal order tender. A tenant purge is the one place
  // where that evidence is intentionally removed, so unwind the graph from its leaves first.
  // Payments also hold passes and other payments, so all of them leave here, not with their order.
  await client.query(`DELETE FROM bms_pos_refund_allocations WHERE tenant_id = ANY($1::uuid[])`, [tenantIds]);
  await client.query(
    `DELETE FROM bms_board_game_reservation_deposit_applications
      WHERE tenant_id = ANY($1::uuid[])`,
    [tenantIds]
  );
  await client.query(
    `UPDATE bms_board_game_waitlist SET deposit_payment_id = NULL
      WHERE tenant_id = ANY($1::uuid[]) AND deposit_payment_id IS NOT NULL`,
    [tenantIds]
  );
  await client.query(`DELETE FROM bms_payments WHERE tenant_id = ANY($1::uuid[])`, [tenantIds]);
  await client.query(`DELETE FROM bms_board_game_waitlist WHERE tenant_id = ANY($1::uuid[])`, [tenantIds]);
  // Analytics evidence is tenant-owned. Occupancy also cascades with seatings, but deleting it
  // explicitly keeps this lifecycle independent of FK ordering and branch-hours has no session parent.
  await client.query(`DELETE FROM bms_board_game_table_occupancy WHERE tenant_id = ANY($1::uuid[])`, [tenantIds]);
  await client.query(`DELETE FROM bms_board_game_session_table_occupancy WHERE tenant_id = ANY($1::uuid[])`, [tenantIds]);
  await client.query(`DELETE FROM bms_board_game_branch_hours WHERE tenant_id = ANY($1::uuid[])`, [tenantIds]);
  await client.query(`DELETE FROM bms_board_game_sessions WHERE tenant_id = ANY($1::uuid[])`, [tenantIds]);
  await client.query(`DELETE FROM bms_board_game_titles WHERE tenant_id = ANY($1::uuid[])`, [tenantIds]);
  // Member passes (`9.92`) are a contract between the shop and one member, so they hold the
  // customer and the issuing user with RESTRICT FKs -- and unlike the session subtree nothing
  // cascades them away before those two rows go.  Without this line a shop that ever sold a
  // pass cannot be deleted at all, and the failure surfaces as an FK error on `bms_customers`
  // that says nothing about passes.  The ledger cascades from the pass.
  await client.query(`DELETE FROM bms_board_game_member_passes WHERE tenant_id = ANY($1::uuid[])`, [tenantIds]);
  // Identity holds (`9.93`) need no line of their own: they cascade from the session deleted
  // just above, so they are gone before `bms_customers` and `users` are touched.
  // POS operations retain user/device/purchase evidence with RESTRICT FKs.
  await client.query(`DELETE FROM bms_pos_expenses WHERE tenant_id = ANY($1::uuid[])`, [tenantIds]);
  await client.query(`DELETE FROM bms_pos_petty_cash_ledger WHERE tenant_id = ANY($1::uuid[])`, [tenantIds]);
  await client.query(`DELETE FROM bms_pos_purchase_receipts WHERE tenant_id = ANY($1::uuid[])`, [tenantIds]);
  await client.query(`DELETE FROM bms_stock_movements WHERE tenant_id = ANY($1::uuid[])`, [tenantIds]);
  // Transfer items and actors restrict product/user deletion; remove their parent first.
  await client.query(`DELETE FROM bms_stock_transfers WHERE tenant_id = ANY($1::uuid[])`, [tenantIds]);
  await client.query(`DELETE FROM bms_purchase_orders WHERE tenant_id = ANY($1::uuid[])`, [tenantIds]);
  await client.query(`DELETE FROM bms_orders WHERE tenant_id = ANY($1::uuid[])`, [tenantIds]);
  // POS member enrollment keeps a restrictive shift FK (9.38). Customers are
  // removed later in this same purge, so release only their shift attribution.
  await client.query(
    `UPDATE bms_customers SET enrolled_shift_id = NULL
      WHERE tenant_id = ANY($1::uuid[]) AND enrolled_shift_id IS NOT NULL`,
    [tenantIds]
  );
  await client.query(`DELETE FROM bms_pos_shifts WHERE tenant_id = ANY($1::uuid[])`, [tenantIds]);
  // Frozen production sources are gone above; remove catalog rows with a second product FK
  // before deleting products. Cross-SKU promotions cascade from their purchased product, but
  // gift_sku deliberately has a non-cascading FK. Remove promotions explicitly so the purge
  // does not depend on the order in which the two product references are processed.
  await client.query(`DELETE FROM bms_product_promotions WHERE tenant_id = ANY($1::uuid[])`, [tenantIds]);
  // Remove recipe component RESTRICT references before deleting products (subrecipe links
  // reference both parent and child recipes).
  await client.query(`DELETE FROM bms_product_recipe_subrecipes WHERE tenant_id = ANY($1::uuid[])`, [tenantIds]);
  await client.query(`DELETE FROM bms_product_recipes WHERE tenant_id = ANY($1::uuid[])`, [tenantIds]);
  await client.query(`DELETE FROM bms_products WHERE tenant_id = ANY($1::uuid[])`, [tenantIds]);
  await client.query(`DELETE FROM bms_customers WHERE tenant_id = ANY($1::uuid[])`, [tenantIds]);
  // Pharmacy assessments retain a non-cascading protocol FK, and reviewed protocols
  // retain a non-cascading reviewer FK to users. Remove only the selected tenants'
  // clinical rows before their reviewers; any cross-tenant reviewer reference must
  // still fail closed instead of silently altering another shop's clinical record.
  await client.query(`DELETE FROM bms_pharmacy_assessments WHERE tenant_id = ANY($1::uuid[])`, [tenantIds]);
  await client.query(`DELETE FROM bms_pharmacy_protocols WHERE tenant_id = ANY($1::uuid[])`, [tenantIds]);
  await client.query(`DELETE FROM users WHERE tenant_id = ANY($1::uuid[])`, [tenantIds]);
  const deletedTenants = await client.query<{ id: string }>(
    `DELETE FROM bms_tenants WHERE id = ANY($1::uuid[]) RETURNING id`,
    [tenantIds]
  );
  if (deletedTenants.rowCount !== tenantIds.length) {
    throw new Error(`ลบร้านไม่ครบ: ต้องลบ ${tenantIds.length} ร้าน แต่ลบได้ ${deletedTenants.rowCount ?? 0} ร้าน`);
  }
}

export async function deleteTenant(tenantId: string, actorUserId?: string | null): Promise<{ slug: string; name: string }> {
  if (tenantId === DEFAULT_TENANT_ID) {
    throw new Error("ห้ามลบร้าน default");
  }
  const t = await query<{ slug: string; name: string }>(
    `SELECT slug, name FROM bms_tenants WHERE id = $1`,
    [tenantId]
  );
  if (!t.rowCount) throw new Error("ไม่พบร้าน");
  const { slug, name } = t.rows[0];
  if (!slug.startsWith("test-")) {
    throw new Error(`ลบได้เฉพาะร้านทดสอบ (slug ต้องขึ้นต้นด้วย "test-", ร้านนี้คือ "${slug}")`);
  }

  const client = await getClient();
  try {
    await client.query("BEGIN");
    await deleteTenantRows(client, [tenantId]);
    await insertSecurityEventInTx(client, {
      tenantId: null, actorUserId: actorUserId ?? null,
      event: "tenant.delete", outcome: "SUCCESS", source: actorUserId ? "PLATFORM_ADMIN" : "SYSTEM",
      meta: { targetTenantId: tenantId, slug },
    });
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
  return { slug, name };
}

export async function deleteScenarioTenants(
  slugs: readonly string[],
  actorId: string
): Promise<Array<{ id: string; slug: string; name: string }>> {
  const safeSlugs = Array.from(new Set(slugs));
  if (!safeSlugs.length || safeSlugs.some((slug) => !/^demo-[a-z0-9-]+$/.test(slug))) {
    throw new Error("scenario slug allowlist ไม่ถูกต้อง");
  }

  const client = await getClient();
  try {
    await client.query("BEGIN");
    const tenants = await client.query<{ id: string; slug: string; name: string }>(
      `SELECT id, slug, name
         FROM bms_tenants
        WHERE slug = ANY($1::text[])
        FOR UPDATE`,
      [safeSlugs]
    );
    if (!tenants.rowCount) {
      await client.query("COMMIT");
      return [];
    }

    await client.query(
      `INSERT INTO bms_audit_log (tenant_id, actor, action, target, meta)
       VALUES ($1, $2, 'tenant.scenario_delete_all', 'scenario-tenants', $3::jsonb)`,
      [
        DEFAULT_TENANT_ID,
        actorId,
        JSON.stringify({ tenants: tenants.rows.map(({ id, slug, name }) => ({ id, slug, name })) }),
      ]
    );
    await deleteTenantRows(client, tenants.rows.map((tenant) => tenant.id));
    await client.query("COMMIT");
    return tenants.rows;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
