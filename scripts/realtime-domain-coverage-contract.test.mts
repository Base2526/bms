import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";

import test from "node:test";

import { REALTIME_EVENT_TYPES } from "../packages/realtime/src/events.ts";

/**
 * ด่านนี้มีไว้จับ "domain ที่หายไป" โดยเฉพาะ
 * -------------------------------------------------------------
 * `realtime-domain-contract` เทียบ event กับ **ลิสต์ที่เราเขียนเอง** จึงบอกได้แค่ว่า
 * ของที่เรานึกออกครบไหม — มันมองไม่เห็นโดเมนที่ไม่มีใครนึกถึง (เจอจริง: เงินเข้า-ออก
 * ลิ้นชัก และคิวครัวของร้านค้าปลีก ไม่มี event เลยจนถึง `9.72`)
 *
 * ตัวนี้เดินกลับทาง: ไล่จาก **ตารางที่ชั้นธุรกิจเขียนจริง** แล้วบังคับว่าทุกตารางต้องถูก
 * จัดประเภท — มี trigger, หรืออยู่ในลิสต์ยกเว้นพร้อมเหตุผล · ตารางใหม่ที่ไม่มีใครจัดประเภท
 * = แดงทันที ซึ่งเป็นจุดเดียวที่ "ลืมทั้งโดเมน" จะถูกจับได้
 */

const REPO = new URL("../", import.meta.url);
const BMS_LIB = new URL("apps/web/lib/bms/", REPO);
const INBOX = readFileSync(new URL("apps/web/lib/bms/inbox.ts", REPO), "utf8");
const MIGRATIONS = [
  "db/migrations/9.71__bms_realtime_domain_events.sql",
  "db/migrations/9.72__bms_realtime_cash_and_kitchen_events.sql",
  "db/migrations/9.73__bms_realtime_pos_scope_trigger_fix.sql",
  "db/migrations/9.74__bms_realtime_pos_trigger_split.sql",
  "db/migrations/9.84__bms_realtime_pos_device_heartbeat_filter.sql",
  "db/migrations/9.85__bms_realtime_remaining_business_events.sql",
  "db/migrations/9.86__bms_realtime_parked_sale_delete.sql",
  "db/migrations/9.96__bms_board_game_service_calls.sql",
  "db/migrations/9.99__bms_board_game_waitlist.sql",
  "db/migrations/10.2__bms_board_game_reservation_completion.sql",
];

type DmlOperation = "INSERT" | "UPDATE" | "DELETE";

function read(relative: string): string {
  return readFileSync(new URL(relative, REPO), "utf8");
}

/** ไฟล์เป็น CRLF และคอมเมนต์อธิบายกฎเอง จึงต้องตัดก่อนสแกนทุกครั้ง */
function withoutComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .split(/\r?\n/)
    .map((line) => line.replace(/(^|[^:])\/\/.*$/, "$1"))
    .join("\n");
}

function withoutSqlLineComments(source: string): string {
  return source
    .split(/\r?\n/)
    .map((line) => line.replace(/--.*$/, ""))
    .join("\n");
}

function businessLibFiles(dir: URL): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const child = new URL(`${entry.name}${entry.isDirectory() ? "/" : ""}`, dir);
    if (entry.isDirectory()) out.push(...businessLibFiles(child));
    else if (entry.name.endsWith(".ts")) out.push(readFileSync(child, "utf8"));
  }
  return out;
}

/** ตารางและ operation ที่ `lib/bms` เขียนจริง — ไม่ใช่ลิสต์ที่พิมพ์เอง */
function writesByBusinessLayer(): Map<string, Set<DmlOperation>> {
  const writes = new Map<string, Set<DmlOperation>>();
  for (const source of businessLibFiles(BMS_LIB)) {
    for (const match of withoutComments(source).matchAll(
      /\b(INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+(?:public\.)?(bms_[a-z0-9_]+)/gi,
    )) {
      const operation = match[1].toUpperCase().startsWith("INSERT")
        ? "INSERT"
        : match[1].toUpperCase().startsWith("DELETE")
          ? "DELETE"
          : "UPDATE";
      const table = match[2].toLowerCase();
      const operations = writes.get(table) ?? new Set<DmlOperation>();
      operations.add(operation);
      writes.set(table, operations);
    }
  }
  return writes;
}

/** operation ของ trigger ชุดล่าสุด อ่านตามลำดับ migration และชื่อ trigger จริง */
function realtimeTriggerOperations(): Map<string, Set<DmlOperation>> {
  const triggers = new Map<string, { table: string; operations: Set<DmlOperation> }>();
  for (const migration of MIGRATIONS) {
    const source = withoutSqlLineComments(read(migration));
    const actions: Array<
      | { index: number; kind: "drop"; name: string }
      | { index: number; kind: "create"; name: string; body: string }
    > = [];
    for (const match of source.matchAll(/DROP\s+TRIGGER\s+IF\s+EXISTS\s+([a-z0-9_]+)/gi)) {
      actions.push({ index: match.index, kind: "drop", name: match[1].toLowerCase() });
    }
    for (const match of source.matchAll(
      /CREATE\s+TRIGGER\s+(trg_bms_realtime_[a-z0-9_]+)([\s\S]*?)FOR\s+EACH\s+ROW\s+EXECUTE\s+FUNCTION[\s\S]*?;/gi,
    )) {
      actions.push({
        index: match.index,
        kind: "create",
        name: match[1].toLowerCase(),
        body: match[2],
      });
    }
    actions.sort((a, b) => a.index - b.index);

    for (const action of actions) {
      if (action.kind === "drop") {
        triggers.delete(action.name);
        continue;
      }
      const targets = [...action.body.matchAll(/\bON\s+(?:public\.)?([a-z0-9_]+)/gi)];
      assert.ok(targets.length > 0, `${action.name} has no target table`);
      const target = targets[targets.length - 1];
      const eventClause = action.body.slice(0, target.index);
      const operations = new Set<DmlOperation>();
      for (const match of eventClause.matchAll(/\b(INSERT|UPDATE|DELETE)\b/gi)) {
        operations.add(match[1].toUpperCase() as DmlOperation);
      }
      assert.ok(operations.size > 0, `${action.name} has no DML operation`);
      triggers.set(action.name, {
        table: target[1].toLowerCase(),
        operations,
      });
    }
  }

  const byTable = new Map<string, Set<DmlOperation>>();
  for (const trigger of triggers.values()) {
    const operations = byTable.get(trigger.table) ?? new Set<DmlOperation>();
    for (const operation of trigger.operations) operations.add(operation);
    byTable.set(trigger.table, operations);
  }
  return byTable;
}

function tablesWithRealtimeTrigger(): Set<string> {
  return new Set(realtimeTriggerOperations().keys());
}

// -------------------------------------------------------------
// ลิสต์ยกเว้น: ตารางที่ "ตั้งใจไม่มี event" พร้อมเหตุผล
// เพิ่มตารางใหม่แล้วไม่จัดประเภท = เทสแดง
// -------------------------------------------------------------

/** แถวลูกของ aggregate ที่ยิง event อยู่แล้ว — ยิงซ้ำคือ event ซ้ำของงานเดียวกัน */
const CHILD_OF_AGGREGATE = [
  "bms_action_events", "bms_ai_usage_events", "bms_conversation_note_mentions",
  "bms_inbound_events", "bms_inventory_demand_events", "bms_inventory_lots",
  "bms_order_item_lots", "bms_order_items", "bms_pharmacy_assessment_events",
  "bms_pos_return_item_lots", "bms_product_bundle_items", "bms_product_modifier_items",
  "bms_product_recipe_items", "bms_purchase_order_items", "bms_report_deliveries",
  "bms_restaurant_qr_submission_items", "bms_restock_deliveries",
  "bms_shipment_tracking_events", "bms_stock_count_items", "bms_stock_transfer_items",
  "bms_stock_transfer_item_lots",
  "bms_support_events", "bms_order_discounts", "bms_order_extra_lines",
  "bms_order_open_items", "bms_pos_return_open_items", // Order/return aggregate publishes after commit.
  "bms_order_item_stock_consumption", "bms_stock_movements",
  "bms_board_game_reservation_deposit_applications", "bms_board_game_pass_renewal_runs",
  "bms_delivery_order_lines", "bms_delivery_order_modifiers", "bms_delivery_order_events",
  "bms_delivery_handoffs", "bms_delivery_settlement_lines",
  "bms_factory_bom_items", // Immutable child of a versioned factory BOM.
];

/** ร่องรอย/ตัวชี้วัดของระบบ ไม่ใช่สถานะธุรกิจที่จอไหนเฝ้าดูอยู่ */
const OPS_TELEMETRY = [
  "bms_package_events", // Platform package pilot refreshes on demand; no operational subscriber.
  "bms_ai_turn_evidence", "bms_ai_tool_evidence", "bms_ai_request_history", // Owner evidence refreshes on demand; no realtime audience.
  "bms_ai_provider_health", "bms_ai_provider_health_log", "bms_ai_usage_monthly",
  "bms_audit_log", "bms_security_events", // Append-only evidence is read on demand; no realtime audience.
  "bms_channel_health_log", "bms_channel_inbound_jobs", "bms_failure_incidents",
  "bms_fake_eval_cases", "bms_fake_eval_results", "bms_fake_eval_runs", "bms_job_runs",
  "bms_mail_log", "bms_onboarding_seed_runs", "bms_support_bundles",
  "bms_order_status_emails", // Delivery outbox; the order itself publishes, and no screen lists these rows.
  "bms_ai_credit_ledger", "bms_ai_quality_reviews", "bms_ai_synonym_candidates",
  "bms_generated_reports", "bms_realtime_outbox", "bms_retention_cases",
  "bms_followup_history", "bms_followup_jobs", "bms_etax_submissions",
  "bms_board_game_idempotency_results",
  "bms_inventory_operation_idempotency",
  "bms_purchase_order_idempotency", // Retry ledger only; the PO aggregate owns business visibility.
  "bms_inventory_forecast_runs", "bms_inventory_forecast_items", // Advisory forecast evidence, read on demand after the daily evaluator.
  "bms_delivery_events", "bms_delivery_commands",
  "bms_retail_local_licenses", "bms_retail_local_license_tokens",
  "bms_retail_local_license_installations", "bms_retail_local_license_events",
  "bms_retail_local_license_reviews", "bms_retail_local_license_commercial_events",
  "bms_retail_local_license_bootstrap_tokens", "bms_retail_local_trial_followups",
  // Platform-global consented PII; no tenant broadcast audience. Admin refreshes on filter/save.
  "bms_retail_local_leads", "bms_retail_local_lead_events", "bms_retail_local_leads_revisions",
  "bms_delivery_provider_setting_events", "bms_social_auth_setting_events",
  // Pre-install platform evidence has no tenant audience; the inbox explicitly refreshes.
  "bms_installer_reports", "bms_retail_local_installation_registry",
];

/** ค่าตั้งค่า/แคตตาล็อกที่หน้าจออ่านตอนเปิด ไม่ได้เฝ้าเป็น live surface */
const CONFIGURATION = [
  "bms_master_banks", "bms_master_units", "bms_master_th_provinces",
  "bms_master_th_districts", "bms_master_th_subdistricts", "bms_master_carriers",
  "bms_master_th_shipping_zones", "bms_shipping_zone_overrides",
  "bms_master_tax_document_types", "bms_master_vat_rates", "bms_master_tax_buyer_types", // Reference/configuration data; editors refetch after writes.
  "bms_master_barcodes", "bms_barcode_master_contributions", "bms_master_drugs", // Reviewed global references; forms refetch after save/review.
  "bms_emergency_facilities",
  "bms_commission_rules", "bms_coupon_locations", "bms_document_counters",
  "bms_followup_rules", "bms_inventory_policies", "bms_inventory_location_policies", "bms_kitchen_stations",
  "bms_kitchen_station_slas", "bms_locations", "bms_loyalty_settings",
  "bms_membership_tiers", "bms_pending_shop_signups", "bms_pharmacy_product_policies",
  "bms_pharmacy_guidance_templates", "bms_pharmacy_protocols", "bms_product_categories", "bms_product_images",
  "bms_product_modifier_groups", "bms_product_modifiers", "bms_product_packs",
  "bms_branch_prices", // Shared catalog price configuration, resolved on scan and revalidated at settlement.
  "bms_branch_price_windows", // Scheduled catalog price configuration; reads select the active window and sales revalidate at settlement.
  "bms_product_price_tiers", "bms_product_promotions", "bms_product_recipes",
  "bms_product_recipe_subrecipes", // Immutable recipe definition; Stock Models reads on open and refetches after save.
  "bms_operating_cost_reviews", // Human report classification; monthly view reads on open and refetches after each decision, no live money mutation.
  "bms_product_sales_surfaces", "bms_product_stock_policies", "bms_product_variants",
  "bms_report_subscriptions", "bms_restock_subscriptions", "bms_role_permissions",
  "bms_store_capabilities", "bms_store_profile", "bms_supplier_products", "bms_suppliers",
  "bms_tenant_ai_config", "bms_tenant_channels", "bms_tenants", "bms_product_serials",
  "bms_coupons", "bms_customer_addresses", "bms_customer_ai_summary",
  "bms_customer_coupon_wallet", "bms_customer_identities", "bms_customers",
  "bms_conversation_helpers", "bms_conversation_intents", "bms_conversation_notes",
  "bms_actions", "bms_pharmacy_clinical_evidence", "bms_pos_purchase_receipts",
  "bms_restaurant_qr_sessions", "bms_restaurant_table_qr_tokens",
  "bms_restaurant_kiosks", // Branch kiosk configuration: staff refetches after issue/rotate/disable.
  "bms_retail_kiosks", "bms_retail_kiosk_products", // Pilot branch settings and SKU opt-ins refetch after each admin write.
  "bms_board_game_areas", "bms_board_game_public_locations", "bms_board_game_tables",
  "bms_board_game_time_rates", "bms_board_game_titles", "bms_board_game_offers",
  "bms_board_game_guest_tokens", "bms_board_game_branch_hours",
  "bms_delivery_integrations", "bms_delivery_location_mappings", "bms_delivery_menu_mappings",
  "bms_delivery_provider_settings", "bms_social_auth_settings",
  "bms_app_download_settings", // Public homepage reads on load; admin form uses the saved response.
  "bms_local_installation", "bms_retail_local_release_assets", "bms_sample_runs", "bms_sample_records",
  "bms_business_module_settings", // Menu display choice; the setup card refetches after its own save.
  "bms_tenant_module_entitlements", // Checked on every request; the setup card uses the saved response.
  "bms_tenant_deployment_profiles", // Written once while a Retail Local shop is provisioned, before anyone signs in.
  "bms_category_template_applications", // Opt-in configuration ledger; Getting Started refreshes after the mutation.
];

/** Operational state whose owning surface performs bounded polling plus post-write refresh. */
const POLLED_OPERATIONAL_SURFACE = [
  "bms_restaurant_kiosk_submissions", // POS kiosk badge polls branch proposals from every screen; review refreshes immediately.
  "bms_restaurant_kiosk_submission_items", // Inserted with acceptance; manager trace polls bounded branch evidence every 10s.
  "bms_restaurant_kiosk_devices", // Native shell checks revocation/PIN/URL binding every 15s; admin refetches after writes. No credential event payload.
  "bms_retail_kiosk_submissions", // Branch POS inbox polls every 15s and refetches after review/sale; public status polls by exact key.
  "bms_retail_kiosk_devices", // Shell polls device binding and admin refetches after writes; credentials never enter realtime.
  "bms_restaurant_kiosk_attract_media", // Public kiosk polls published branch images every 10s; manager editor refreshes after each confirmed write.
  // Fish intake page refreshes its bounded recent list after confirmed writes;
  // live/opening stock itself uses the canonical inventory movement path.
  "bms_fish_intakes", "bms_fish_intake_lines",
  // Opening stock documents are evidence; the balance itself changes through stock movements,
  // which emit inventory.changed. The page reloads its list after each post.
  "bms_opening_stock_documents", "bms_opening_stock_lines",
  // Value-only fish cost evidence refreshes with the receipt detail after confirmation;
  // no physical stock event is emitted because quantity and lots do not change.
  "bms_fish_late_cost_adjustments",
  // Fish owner view loads bounded evidence on open and refreshes after each confirmed count/plan/link.
  // These sidecars never move stock or money; canonical order/stock paths emit their own events.
  "bms_fish_storage_counts", "bms_fish_storage_count_lines",
  "bms_fish_delivery_plans", "bms_fish_delivery_plan_lines", "bms_fish_delivery_plan_orders",
  // 10.115: queue board polls media with its queue; admin editor refreshes after publishing.
  "bms_queue_board_media",
  // 10.111: the till strip and the call screen poll the device-token API every few seconds.
  "bms_pickup_queue",
  // H evidence refreshes on demand; HOLD/RELEASE explicitly enqueue inventory.changed in their tenant tx.
  "bms_operation_quality_cases", "bms_operation_lot_holds", "bms_operation_quality_decisions", "bms_operation_quality_events",
  // Release G: explicit/refetch-on-write readiness; canonical task inbox polls. Receipt stock uses purchase events.
  "bms_operation_material_plans", "bms_operation_material_sources", "bms_operation_material_links", "bms_operation_material_inspections", "bms_operation_material_events", "bms_purchase_receipt_evidence",
  // Operations workspace polls every 30 seconds; detail refreshes after writes and rejects stale versions.
  "bms_operation_templates", "bms_operation_runs", "bms_operation_results", "bms_operation_actions",
  "bms_operation_evidence", "bms_operation_events", "bms_operation_commands", "bms_operation_schedules", "bms_operation_occurrences",
  "bms_operation_policies", "bms_operation_notices", "bms_operation_escalations",
  "bms_operation_rosters", "bms_operation_handovers", "bms_operation_team_events", "bms_operation_team_notices", "bms_operation_daily_reviews",
  "bms_operation_production", "bms_operation_production_inputs", "bms_operation_production_events", "bms_operation_production_waste",
  // Factory settings/demand/machines refresh on open and after writes. A QC hold also emits
  // the existing inventory.changed event in the posting transaction.
  "bms_factory_boms", "bms_factory_demands", "bms_factory_machines", "bms_factory_qc_policies",
  // Release F is polled on view/refetch; actionable work reuses canonical checklist notifications.
  "bms_operation_standards", "bms_operation_learning", "bms_operation_issues", "bms_operation_issue_sources", "bms_operation_weekly_reviews", "bms_operation_improvements", "bms_operation_improvement_events",
  "bms_ai_limit_notices", // Personal admin bell: 30-second/focus/mutation refresh; no shop-wide broadcast of recipients.
  "bms_tax_invoice_requests",
  "bms_tax_request_submissions", // Append-only evidence; request UI polls the parent aggregate.
  "bms_tax_request_emails", // Request list includes latest delivery status: 15-second polling and post-action refresh.
  "bms_expense_documents",
  "bms_board_game_copies", "bms_board_game_sessions",
  "bms_board_game_session_games", "bms_board_game_session_participants",
  "bms_board_game_billing_groups", "bms_board_game_group_items",
  "bms_board_game_seatings", "bms_board_game_table_occupancy", "bms_board_game_session_table_occupancy",
  "bms_board_game_pass_plans", "bms_board_game_member_passes", "bms_board_game_pass_ledger",
  "bms_board_game_pass_renewals",
  "bms_board_game_identity_holds",
  "bms_delivery_orders", "bms_delivery_intake_controls", "bms_delivery_settlements",
  "bms_delivery_adjustments", "bms_delivery_disputes",
];

// Retail-growth sidecars are read on opening their owning page and explicitly refetched
// after staff/public commands. The canonical payment, order, stock and PO rows retain their
// existing realtime contracts; these evidence tables do not authorize those business writes.
const RETAIL_GROWTH_REFETCHED_EVIDENCE = [
  "bms_action_source_items", "bms_purchase_suggestion_previews",
  "bms_customer_return_tokens", "bms_customer_return_requests",
  "bms_customer_return_events", "bms_customer_return_evidence",
  "bms_retention_marketing_consents", "bms_retention_campaigns",
  "bms_retention_campaign_recipients", "bms_retention_campaign_events",
];

// Payroll (10.174) is back-office salary data: /admin/payroll refetches its workspace after every
// command and on open. Broadcasting it would widen who sees pay; no POS/kitchen audience exists.
const PAYROLL_BACK_OFFICE = [
  "bms_payroll_rule_sets", "bms_payroll_employee_rates", "bms_payroll_holidays", "bms_payroll_time_entries",
  "bms_payroll_runs", "bms_payroll_run_lines", "bms_payroll_events",
];

// Opening/expansion plans (10.173) are back-office estimates: /admin/restaurant-planning reads on open
// and refetches after a save, and a stale editor is refused by expectedVersion instead of overwriting.
const RESTAURANT_LAUNCH_PLANNING = [
  "bms_restaurant_launch_plans", "bms_restaurant_launch_scenarios",
  "bms_restaurant_launch_scenario_versions", "bms_restaurant_launch_requests",
];

// Buffet costing (10.178): packages, plans, rounds and their evidence are read when their page opens and after
// each command. The order, stock and check rows behind them keep their existing realtime events.
const BUFFET_BACK_OFFICE = [
  "bms_buffet_packages", "bms_buffet_package_versions", "bms_buffet_plans", "bms_buffet_plan_versions",
  "bms_buffet_runs", "bms_buffet_run_packages", "bms_buffet_stock_links", "bms_buffet_entries",
  "bms_buffet_admissions", "bms_buffet_requests",
];

// Immutable financial evidence has no live POS audience. The tax page refreshes on open,
// explicit reload and after a confirmed write; stale confirmations are rejected by the service.
const ARCHIVED_FINANCIAL_EVIDENCE = ["bms_tax_document_actions", "bms_tax_period_snapshots",
  "bms_inventory_values", // Correlated stock writes already emit inventory events; opening worksheet explicitly refetches after confirmation.
  "bms_inventory_value_entries", // Append-only valuation evidence, queried on report open; never a cashier command.
  "bms_inventory_value_openings", // Append-only reviewed opening history; explicit worksheet refresh.
  "bms_price_plan_publications", // Confirmation evidence only; shared pack/promotion writers retain existing realtime events.
  "bms_menu_profit_allocations", // Confirmed report evidence; explicit refresh and stale fingerprint checks.
  "bms_cost_allocations", // Append-only management allocation; explicit report refresh, stale preview/version checks, no live money change.
];

/**
 * Operator-owned bank-reconciliation workflow. The page reads with cache-and-network on open,
 * exposes a manual reload, and refetches after every mutation. These rows are financial evidence,
 * not POS/accounting authorities, and deliberately have no cross-device realtime subscriber.
 */
const BANK_RECONCILIATION_EVIDENCE = [
  "bms_bank_accounts",
  "bms_bank_statement_imports",
  "bms_bank_statement_entries",
  "bms_bank_reconciliation_links",
  "bms_bank_reconciliation_periods",
];
const CLASSIFIED = new Map<string, string>();
for (const table of [
  "bms_clinic_appointments", "bms_clinic_appointment_reschedules",
  "bms_clinic_attachments", "bms_clinic_break_glass",
  "bms_clinic_care_team", "bms_clinic_charge_lines", "bms_clinic_charge_sheets",
  "bms_clinic_encounters", "bms_clinic_hn_counters", "bms_clinic_patient_contacts",
  "bms_clinic_patients", "bms_clinic_signed_notes", "bms_clinic_staff",
]) {
  CLASSIFIED.set(table,
    "Private clinical pilot data must not enter the shared realtime payload; the clinic page refreshes after commands and on explicit request.");
}
for (const table of ["bms_branch_requisitions", "bms_branch_requisition_items", "bms_branch_requisition_events", "bms_branch_requisition_transfers", "bms_branch_requisition_purchases"]) {
  CLASSIFIED.set(table, "Requisition planning uses explicit/post-write refresh and optimistic versions; stock transfers retain their existing events. No realtime subscriber in this release.");
}
for (const [reason, tables] of [
  ["bank-reconciliation evidence; cache-and-network on open plus manual/post-write refresh", BANK_RECONCILIATION_EVIDENCE],
  ["immutable financial archive; explicit read and post-write refresh", ARCHIVED_FINANCIAL_EVIDENCE],
  ["child of an aggregate that already emits", CHILD_OF_AGGREGATE],
  ["ops/telemetry, not a mobile-visible business state", OPS_TELEMETRY],
  ["configuration read on demand, not a live surface", CONFIGURATION],
  ["authoritative polling plus post-write refresh; no realtime event contract", POLLED_OPERATIONAL_SURFACE],
  ["owning UI refetches after command or on open; no additional realtime audience", RETAIL_GROWTH_REFETCHED_EVIDENCE],
  ["salary data refetched by its own back-office page; never broadcast", PAYROLL_BACK_OFFICE],
  ["planning estimates refetched by their own page; optimistic version check", RESTAURANT_LAUNCH_PLANNING],
  ["buffet evidence refetched by its own page; stock and order rows already emit", BUFFET_BACK_OFFICE],
] as const) {
  for (const table of tables) CLASSIFIED.set(table, reason);
}
CLASSIFIED.set("bms_delivery_dispute_evidence",
  "private dispute evidence; Finance reads on open and refetches after upload; no POS realtime audience");
CLASSIFIED.set("bms_kiosk_desktop_releases",
  "platform installer catalog; Admin reads on open and refetches after publish/hide, with no customer or POS realtime audience");
CLASSIFIED.set("bms_kiosk_desktop_release_branches",
  "branch installer grant; Admin reads on branch selection and refetches after publish, with no customer or POS realtime audience");
CLASSIFIED.set("bms_pos_pairing_codes",
  "one-time device pairing secret (hash only); the issuing admin gets the code in the mutation result and the register in the redeem response, so no other device needs an event");
CLASSIFIED.set("bms_ui_journey_reviews",
  "platform-only review bundle; Admin reads on open and refreshes after publish/revoke, with no tenant or POS realtime audience");
CLASSIFIED.set("bms_ui_journey_assets",
  "private platform-only screenshot evidence; immutable assets load on demand through the authenticated route, with no realtime audience");

/** การลบทั้ง tenant ไม่มี subscriber เหลืออยู่ และ outbox ของ tenant ถูก cascade ทิ้ง */
const OPERATION_EXEMPTIONS = new Map<string, string>([
  ["bms_report_email_attempts:INSERT", "staff-confirmed outbound email claim; the confirming UI receives the mutation result, with no cross-device subscriber"],
  ["bms_report_email_attempts:UPDATE", "mail provider outcome is returned to the confirming UI; no realtime subscriber reads attempt state"],
  ["bms_loyalty_adjust_idempotency:INSERT", "exact-replay result committed with the points ledger; the customer points event is emitted by the ledger trigger"],
  ["bms_sales_quotations:INSERT", "quote drafts are staff-only evidence; the admin list refreshes after a command"],
  ["bms_sales_quotations:UPDATE", "quote transitions are staff-only and the admin detail/list refresh after a command"],
  ["bms_product_technical_specs:INSERT", "spec drafts are staff-only; the admin page refreshes after staging"],
  ["bms_product_technical_specs:UPDATE", "spec publication is staff-confirmed; the admin page refreshes after approval"],
  ["bms_weighted_kg_prices:INSERT", "staff-published rate revisions are read on register scan; the admin page refreshes after publication"],
  ["bms_weighted_kg_prices:UPDATE", "retiring the prior rate is part of one staff-confirmed publication; the admin page refreshes after publication"],
  ["bms_sales_quotation_lines:INSERT", "immutable quote evidence is read with the header; no stock or urgent cross-device action"],
  ["bms_order_entry_origins:INSERT", "append-only entry evidence is committed with the order; order views refetch on navigation or polling"],
  ["bms_restaurant_staff_item_origins:INSERT", "append-only line evidence is committed with the POS check item; check views refetch after the add command"],
  ["bms_restaurant_qr_item_origins:INSERT", "append-only line evidence is committed with QR acceptance; check views refetch after acceptance"],
  ["bms_messages:UPDATE", "outbound delivery metadata; conversation invalidation is emitted after delivery"],
  ["bms_messages:DELETE", "an early Meta echo folded into the message it repeats; the same save publishes MESSAGES_CHANGED after commit"],
  ["bms_orders:DELETE", "platform tenant teardown"],
  ["bms_payments:DELETE", "reservation fixture cleanup and platform tenant teardown"],
  ["bms_pharmacy_assessments:DELETE", "dev fixture cleanup before replacing seeded pharmacists"],
  ["bms_board_game_waitlist:DELETE", "fixture cleanup and platform tenant teardown"],
  ["bms_pos_refund_allocations:DELETE", "reservation fixture cleanup and platform tenant teardown"],
  ["bms_pos_expenses:DELETE", "platform tenant teardown"],
  ["bms_pos_petty_cash_ledger:DELETE", "platform tenant teardown"],
  ["bms_pos_shifts:DELETE", "platform tenant teardown"],
  ["bms_products:DELETE", "platform tenant teardown"],
  ["bms_products:INSERT", "draft/config creation; publish is the active-state UPDATE"],
  ["bms_purchase_orders:DELETE", "platform tenant teardown"],
  ["bms_restaurant_order_requests:DELETE", "platform tenant teardown"],
  ["bms_restaurant_checks:DELETE", "platform tenant teardown before restaurant floor cascade"],
  ["bms_stock_counts:INSERT", "draft count creation does not change inventory"],
  ["bms_stock_transfers:INSERT", "draft transfer creation does not move inventory"],
  ["bms_stock_transfers:DELETE", "authorized whole-tenant purge; no subscriber survives tenant deletion"],
]);

test("every business-layer write operation is classified for realtime coverage", () => {
  const writes = writesByBusinessLayer();
  const triggerOperations = realtimeTriggerOperations();
  assert.ok(writes.size > 100, "table scan must actually find the business writes");
  assert.ok(triggerOperations.size > 20, "trigger scan must actually find the migrations");

  const unclassified: string[] = [];
  for (const [table, operations] of writes) {
    if (CLASSIFIED.has(table)) continue;
    const covered = triggerOperations.get(table) ?? new Set<DmlOperation>();
    for (const operation of operations) {
      if (
        !covered.has(operation) &&
        !OPERATION_EXEMPTIONS.has(`${table}:${operation}`)
      ) {
        unclassified.push(`${table}:${operation}`);
      }
    }
  }
  unclassified.sort();
  assert.deepEqual(
    unclassified,
    [],
    "ทุก INSERT/UPDATE/DELETE ต้องมี trigger หรือเหตุผลยกเว้น — ไม่งั้นบาง operation จะหายเงียบ",
  );
});

test("operation exemptions stay explicit, exercised, and uncovered", () => {
  const writes = writesByBusinessLayer();
  const triggerOperations = realtimeTriggerOperations();
  for (const key of OPERATION_EXEMPTIONS.keys()) {
    const [table, operation] = key.split(":") as [string, DmlOperation];
    assert.ok(writes.get(table)?.has(operation), `${key} exemption is no longer exercised`);
    assert.ok(
      !triggerOperations.get(table)?.has(operation),
      `${key} is covered now and must be removed from OPERATION_EXEMPTIONS`,
    );
  }
});

test("message delivery metadata keeps its explicit conversation invalidation", () => {
  const finalizer = INBOX.slice(INBOX.indexOf("async function finalizeInboxOutbound"),
    INBOX.indexOf("export async function sendStaffMessage"));
  assert.match(
    finalizer,
    /UPDATE bms_messages SET meta[\s\S]*await client\.query\("COMMIT"\)[\s\S]*publishInboxChanged\(tenantId, conversationId, "MESSAGES_CHANGED", source, messageId\)/,
  );
});

test("tax request email coverage is backed by authoritative polling and post-action refresh", () => {
  assert.ok(POLLED_OPERATIONAL_SURFACE.includes("bms_tax_request_emails"));
  const panel = read("apps/web/components/admin/TaxInvoiceRequestsPanel.tsx");
  const service = read("apps/web/lib/bms/taxInvoiceRequests.ts");
  assert.match(panel, /setInterval\(\(\) => void load\(\), 15000\)/);
  assert.match(panel, /clearInterval\(timer\)/);
  assert.match(panel, /cache: "no-store"/);
  assert.match(panel, /message\.success\([\s\S]*?await load\(\)/);
  assert.match(service, /FROM bms_tax_request_emails e WHERE e\.tenant_id=r\.tenant_id AND e\.request_id=r\.id/);
  assert.match(service, /ORDER BY e\.created_at DESC,e\.id DESC LIMIT 1/);
});

test("bank reconciliation coverage is backed by open/manual/post-write refresh", () => {
  const page = read("apps/web/app/(admin)/admin/bank-reconciliation/page.tsx");
  assert.match(page, /fetchPolicy: "cache-and-network"/);
  assert.match(page, /const refresh = async \(\) => \{[\s\S]*boot\.refetch\(\)[\s\S]*entries\.refetch\(\)/);
  assert.match(page, /<Button aria-label=\{L\("รีเฟรช", "Refresh"\)\} icon=\{<ReloadOutlined \/>\}\s+onClick=\{\(\) => void refresh\(\)\.catch\(\(\) => message\.error\(/);
  for (const table of BANK_RECONCILIATION_EVIDENCE) {
    assert.equal(CLASSIFIED.get(table), "bank-reconciliation evidence; cache-and-network on open plus manual/post-write refresh");
  }
});

test("a table that gained a trigger is removed from the exclusion lists", () => {
  const triggered = tablesWithRealtimeTrigger();
  const stale = [...CLASSIFIED.keys()].filter((table) => triggered.has(table)).sort();
  assert.deepEqual(stale, [], "ตารางที่มี trigger แล้วต้องไม่ค้างอยู่ในลิสต์ยกเว้น");
});

test("the drawer and both kitchen queues emit events", () => {
  const triggered = tablesWithRealtimeTrigger();
  // สองตัวนี้คือช่องว่างที่ `9.72` ปิด — ถอย trigger ออกเมื่อไรต้องแดง
  for (const table of [
    "bms_pos_cash_movements", "bms_kitchen_tickets", "bms_restaurant_kitchen_tickets",
  ]) {
    assert.ok(triggered.has(table), `${table} must emit a realtime event`);
  }
});

test("every emitted event type is centrally registered, and every registered type is emitted", () => {
  const registered = new Set<string>(REALTIME_EVENT_TYPES);
  const emitted = new Set<string>();
  // โดเมนที่ถูกต้องมาจากลิสต์กลาง ไม่ได้พิมพ์เอง — ชื่อ GUC อย่าง `app.editor_id`
  // หรือ `bms.tenant_id` จึงไม่ถูกเข้าใจผิดว่าเป็น event type
  const domains = new Set([...registered].map((type) => type.split(".", 1)[0]));
  for (const migration of MIGRATIONS) {
    // ทุกสตริงที่มีรูปทรง "โดเมน.เหตุการณ์" ใน migration พวกนี้คือ event type
    // ชนิดที่ยิงแต่ยังไม่ได้ประกาศจะ validate ไม่ผ่านตอนรัน จึงต้องจับที่นี่
    for (const match of read(migration).matchAll(/'([a-z][a-z0-9_]*\.[a-z0-9_.]+)'/g)) {
      if (!domains.has(match[1].split(".", 1)[0])) continue;
      assert.ok(registered.has(match[1]), `${match[1]} is emitted but not registered`);
      emitted.add(match[1]);
    }
  }
  for (const source of businessLibFiles(BMS_LIB)) {
    for (const match of source.matchAll(/eventType:\s*"([a-z][a-z0-9_.]+)"/g)) {
      assert.ok(registered.has(match[1]), `${match[1]} is emitted but not registered`);
      emitted.add(match[1]);
    }
  }
  const dead = [...registered].filter((type) => !emitted.has(type)).sort();
  assert.deepEqual(dead, [], "event type ที่ประกาศไว้แต่ไม่มีใครยิง = สัญญาที่ตายแล้ว");
});
