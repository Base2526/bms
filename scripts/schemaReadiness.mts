// =============================================================
// ลิสต์ "สิ่งที่โค้ดชุดนี้ต้องมีในฐาน" — แหล่งความจริงชุดเดียว
// -------------------------------------------------------------
// ใช้โดยสองทาง: `scripts/check-schema-readiness.mts` (ต่อฐานแล้วตอบทันที) และไฟล์
// `db/checks/schema-readiness.sql` ที่ generate จากที่นี่สำหรับเซิร์ฟเวอร์ที่ **ไม่มี Node**
// (เจอจริง 2026-09-05: production ตอบว่า `npx: command not found`)
//
// ห้ามแก้ .sql ด้วยมือ — `scripts/schema-readiness-contract.test.mts` เทียบไฟล์กับตัวเรนเดอร์
// ทุกครั้งที่รัน gate ถ้าไม่ตรงจะแดง
// =============================================================

export type Need =
  | { kind: "table"; name: string }
  | { kind: "column"; table: string; name: string }
  | { kind: "constraint"; table: string; name: string; contains: string }
  /** `contains` ต้องอยู่ทั้งใน USING และ WITH CHECK — ชื่อ policy อย่างเดียวแยกของเก่ากับของใหม่ไม่ได้ */
  | { kind: "policy"; table: string; name: string; contains: string }
  /** ต้องมีฟังก์ชันที่ชนิด argument ตรงกัน และ `bms_app` ต้องเรียกได้ */
  | { kind: "function"; name: string; args: string };

export type Migration = {
  file: string;
  /** พังยังไงถ้าไฟล์นี้ยังไม่ได้รัน — เขียนเป็นอาการที่คนหน้าร้านเจอ ไม่ใช่ชื่อ error */
  impact: string;
  needs: Need[];
};

// ครอบไฟล์ที่ "โค้ดปัจจุบันอ้างถึงแบบไม่มีเงื่อนไข" — ของเก่ากว่านี้ถ้าขาด ระบบจะพัง
// ตั้งแต่หน้าแรกจนเห็นเองอยู่แล้ว · ไฟล์ที่ตั้งใจไม่ตรวจอยู่ใน READINESS_EXEMPTIONS ด้านล่างพร้อมเหตุผล
// ไฟล์ที่แก้แค่ข้อมูล ข้อจำกัด หรือ FK ตรวจด้วยวิธีนี้ไม่ได้ จึงไม่อยู่ทั้งสองลิสต์ — คำสั่งตรวจทีละไฟล์อยู่ใน
// docs/architecture/release-blockers-recheck-2026-12-22.md § แผน rollout

/** ร้านที่ไม่มี context ต้องไม่เห็นแถวใดเลย — policy รุ่นเก่าใช้ COALESCE(..., tenant_id) ซึ่งเห็นทุกร้าน */
const TENANT_REQUIRED = "(tenant_id = (NULLIF(current_setting('bms.tenant_id'::text, true), ''::text))::uuid)";
const tenantPolicy = (table: string): Need =>
  ({ kind: "policy", table, name: `${table}_tenant_isolation`, contains: TENANT_REQUIRED });

export const MIGRATIONS: Migration[] = [
  {
    file: "10.179__bms_business_module_entitlements.sql",
    impact: "Explicit Stock Core enrollment and new Retail Local MAIN-branch provisioning need these tenant-owned settings; without them, module access remains legacy and a new Local provision cannot complete",
    needs: [
      { kind: "table", name: "bms_tenant_module_entitlements" },
      tenantPolicy("bms_tenant_module_entitlements"),
      { kind: "constraint", table: "bms_tenant_module_entitlements", name: "bms_tenant_module_entitlements_known", contains: "modules <@ ARRAY" },
      { kind: "table", name: "bms_tenant_deployment_profiles" },
      tenantPolicy("bms_tenant_deployment_profiles"),
      { kind: "constraint", table: "bms_tenant_deployment_profiles", name: "bms_tenant_deployment_profiles_check", contains: "OFFLINE_LOCAL" },
    ],
  },
  {file:'10.177__bms_stock_first_onboarding.sql',impact:'Every product list, product save and publish reads the no-selling-price flag: the product page and product search fail without it',needs:[
    {kind:'column',table:'bms_products',name:'selling_price_unset'},
    {kind:'table',name:'bms_business_module_settings'},
    {kind:'table',name:'bms_opening_stock_documents'},
    {kind:'table',name:'bms_opening_stock_lines'},
    tenantPolicy('bms_business_module_settings'),
    tenantPolicy('bms_opening_stock_documents'),
    tenantPolicy('bms_opening_stock_lines'),
  ]},
  {file:'10.176__bms_inventory_restock_rls_fail_closed.sql',impact:'Stock transfer, count and restock rows stay visible across shops whenever a query runs without a tenant context',needs:[
    tenantPolicy('bms_stock_transfers'),
    tenantPolicy('bms_stock_transfer_items'),
    tenantPolicy('bms_stock_counts'),
    tenantPolicy('bms_stock_count_items'),
    tenantPolicy('bms_stock_transfer_item_lots'),
    tenantPolicy('bms_restock_subscriptions'),
    tenantPolicy('bms_restock_deliveries'),
  ]},
  {file:'10.145__bms_restaurant_kiosk_rls_scope.sql',impact:'Restaurant Kiosk and submission rows stay visible across shops whenever a query runs without a tenant context',needs:[
    tenantPolicy('bms_restaurant_kiosks'),
    tenantPolicy('bms_restaurant_kiosk_submissions'),
  ]},
  {file:'10.118__bms_inbox_self_availability.sql',impact:'Staff cannot switch their own Inbox availability on or off',needs:[
    {kind:'function',name:'bms_set_own_inbox_availability',args:'uuid, uuid, boolean'},
  ]},
  {file:'10.111__bms_pharmacist_license_admin_write.sql',impact:'The shop Administrator cannot save a pharmacist licence, so no one can approve pharmacy guidance',needs:[
    {kind:'function',name:'bms_set_pharmacist_license',args:'uuid, uuid, boolean, text'},
  ]},
  {file:'10.86__bms_master_reference_write_functions.sql',impact:'Platform Admin cannot edit banks, units, Thai addresses or carriers in Master data',needs:[
    {kind:'function',name:'upsert_master_bank',args:'uuid, text, text, text, text, text, boolean, integer, text, text'},
    {kind:'function',name:'upsert_master_unit',args:'uuid, text, text, text, text, text[], text, numeric, boolean, text, text'},
    {kind:'function',name:'upsert_master_th_province',args:'uuid, text, text, text, boolean, text, text'},
    {kind:'function',name:'upsert_master_th_district',args:'uuid, text, text, text, text, boolean, text, text'},
    {kind:'function',name:'upsert_master_th_subdistrict',args:'uuid, text, text, text, text, text, text, boolean, text, text'},
    {kind:'function',name:'upsert_master_carrier',args:'uuid, text, text, text, text, text, text, text, boolean, text, text'},
    {kind:'function',name:'ensure_master_province_shipping_zone',args:'text, text'},
  ]},
  {file:'10.47__bms_guidance_approval_license_lock.sql',impact:'Approving pharmacy guidance, protocols or product policies fails for every pharmacist',needs:[
    {kind:'function',name:'bms_lock_guidance_pharmacist_license',args:'uuid, uuid'},
  ]},
  {file:'10.167__bms_retention_campaigns.sql',impact:'Reviewed retention campaigns and opt-out require explicit consent, recipient and outcome records',needs:[
    {kind:'table',name:'bms_retention_marketing_consents'},
    {kind:'table',name:'bms_retention_campaigns'},
    {kind:'table',name:'bms_retention_campaign_recipients'},
    {kind:'table',name:'bms_retention_campaign_events'},
  ]},
  {file:'10.166__bms_customer_return_requests.sql',impact:'After-sale customer request and evidence pages require private tokens, requests, events and evidence',needs:[
    {kind:'table',name:'bms_customer_return_tokens'},
    {kind:'table',name:'bms_customer_return_requests'},
    {kind:'table',name:'bms_customer_return_events'},
    {kind:'table',name:'bms_customer_return_evidence'},
  ]},
  {file:'10.165__bms_purchase_suggestion_previews.sql',impact:'Dashboard and every purchase suggestion read these rows to count goods already on order; PO confirmation needs the preview',needs:[
    {kind:'table',name:'bms_purchase_suggestion_previews'},
  ]},
  {file:'10.168__bms_action_source_items.sql',impact:'Action Center needs exact source evidence to display and close payment or packing tasks',needs:[
    {kind:'table',name:'bms_action_source_items'},
  ]},
  {file:'10.163__bms_store_credit_issue_retry_identity.sql',impact:'Issuing store credit requires an exact retry identity and same-transaction audit',needs:[
    {kind:'column',table:'bms_store_credits',name:'issue_request_key_hash'},
    {kind:'column',table:'bms_store_credits',name:'issue_request_hash'},
    {kind:'constraint',table:'bms_store_credits',name:'bms_store_credit_issue_request_identity_check',contains:'issue_request_key_hash'},
  ]},
  {file:'10.160__bms_retail_pickup_ready_handover.sql',impact:'Retail Click & Collect order list, signed checkout and ready/handover transitions require recorded pickup evidence',needs:[
    {kind:'column',table:'bms_orders',name:'retail_pickup_ready_at'},
    {kind:'column',table:'bms_orders',name:'retail_pickup_ready_by'},
    {kind:'column',table:'bms_orders',name:'retail_pickup_handover_at'},
    {kind:'column',table:'bms_orders',name:'retail_pickup_handover_by'},
    {kind:'column',table:'bms_orders',name:'retail_pickup_handover_proof'},
  ]},
  {file:'10.158__bms_loyalty_adjust_idempotency.sql',impact:'Staff point adjustments fail until the exact-replay result table exists',needs:[{kind:'table',name:'bms_loyalty_adjust_idempotency'}]},
  {file:'10.157__bms_pos_sale_request_hash.sql',impact:'Every order insert and POS replay reads the request digest; sales fail until this column exists',needs:[{kind:'column',table:'bms_orders',name:'pos_sale_request_hash'}]},
  {file:'10.136__bms_weighted_kg_prices.sql',impact:'Every POS scan and order price check reads current weighted-kilogram rates; sales fail before this table exists',needs:[{kind:'table',name:'bms_weighted_kg_prices'}]},
  {file:'10.134__bms_quote_order_fulfillment.sql',impact:'Every order insert and order status read now needs quote site and retail pickup snapshots, including ordinary sales',needs:[
    {kind:'column',table:'bms_orders',name:'quote_site_address'},
    {kind:'column',table:'bms_orders',name:'retail_fulfillment_type'},
  ]},
  {file:'10.129__bms_pos_open_items.sql',impact:'POS receipt, return, tax and sales evidence reads require open-item tables even for ordinary bills',needs:[{kind:'table',name:'bms_order_open_items'},{kind:'table',name:'bms_pos_return_open_items'}]},
  {file:'10.116__bms_branch_price_windows.sql',impact:'Every branch price read checks scheduled price windows; catalog, scans and checkout fail until this table exists',needs:[{kind:'table',name:'bms_branch_price_windows'}]},
  {file:'10.113__bms_pickup_queue_experience.sql',impact:'Branch queue numbering/voice settings and idle customer-display promo slides require the experience columns before the settings, POS session and queue board can load',needs:[
    {kind:'column',table:'bms_locations',name:'pickup_queue_prefix'},
    {kind:'column',table:'bms_locations',name:'pickup_queue_start_no'},
    {kind:'column',table:'bms_locations',name:'pickup_queue_spotlight_seconds'},
    {kind:'column',table:'bms_locations',name:'pickup_queue_voice_mode'},
    {kind:'column',table:'bms_locations',name:'pickup_queue_voice_language'},
    {kind:'column',table:'bms_locations',name:'pickup_queue_voice_repeat'},
    {kind:'column',table:'bms_locations',name:'pickup_queue_voice_volume'},
    {kind:'column',table:'bms_pickup_queue',name:'queue_prefix'},
    {kind:'column',table:'bms_store_profile',name:'customer_display_promo_slides'},
    {kind:'column',table:'bms_store_profile',name:'customer_display_promo_interval_seconds'},
  ]},
  {file:'10.112__bms_pickup_queue.sql',impact:'Every kitchen ticket status change, every POS bill void and every receipt history/reprint reads or writes pickup queue numbers: the kitchen board, voids and receipt lists fail without the table',needs:[...['pickup_queue_enabled','pickup_queue_auto_hide_minutes','pickup_queue_show_preparing','pickup_queue_board_message'].map(name=>({kind:'column' as const,table:'bms_locations',name})),{kind:'table',name:'bms_pickup_queue'}]},
  {file:'10.109__files_user_ownership_and_private_chat.sql',impact:'Every upload inserts files.owner_user_id and every /api/files read selects it: uploads, product/post images and avatars fail without the column',needs:[{kind:'column',table:'files',name:'owner_user_id'}]},
  {file:'10.108__bms_meta_inbox_enrichment.sql',impact:'Every Facebook/Instagram inbound message is queued with event_meta: Meta webhook messages are not queued or answered without the column',needs:[{kind:'column',table:'bms_channel_inbound_jobs',name:'event_meta'}]},
  {file:'10.104__bms_meta_messenger_hardening.sql',impact:'getChannel() selects webhook_verify_token/external_account_id for every channel: LINE, TikTok and Meta webhooks and staff replies fail; Meta inbound queue and reply window read bms_channel_inbound_jobs',needs:[{kind:'column',table:'bms_tenant_channels',name:'webhook_verify_token'},{kind:'column',table:'bms_tenant_channels',name:'external_account_id'},{kind:'table',name:'bms_channel_inbound_jobs'}]},
  {file:'10.103__bms_purchase_landed_unit_cost.sql',impact:'Every purchase order create inserts and every receipt selects additional_unit_cost: creating or receiving a PO fails without the columns',needs:[{kind:'column',table:'bms_purchase_order_items',name:'additional_unit_cost'},{kind:'column',table:'bms_purchase_order_items',name:'additional_cost_note'}]},
  {file:'10.137__bms_purchase_supplier_unit_snapshot.sql',impact:'Every purchase order create/receipt reads and writes the frozen supplier-unit conversion; deploy the columns before the service',needs:[...['supplier_unit_name','supplier_unit_qty_ordered','base_qty_per_supplier_unit','supplier_unit_evidence'].map(name=>({kind:'column' as const,table:'bms_purchase_order_items',name})),{kind:'constraint',table:'bms_purchase_order_items',name:'bms_po_supplier_unit_snapshot_check',contains:'supplier_unit_qty_ordered'}]},
  {file:'10.99__bms_branch_inventory_intelligence.sql',impact:'Action Center and purchasing intelligence read branch demand and branch policies on every load; retried PO creates use the idempotency table',needs:[{kind:'column',table:'bms_inventory_demand_events',name:'location_id'},...['bms_inventory_location_policies','bms_inventory_forecast_runs','bms_inventory_forecast_items','bms_purchase_order_idempotency'].map(name=>({kind:'table' as const,name}))]},
  {file:'10.107__bms_stock_transfer_lots.sql',impact:'Every stock transfer list and receipt reads lot rows: transfers (admin, mobile, branch requests) fail without the table',needs:[{kind:'table',name:'bms_stock_transfer_item_lots'}]},
  {file:'10.106__bms_retail_local_lead_erasure.sql',impact:'The Retail Local leads tab and lead updates read erased_at; PDPA erasure needs the function and frozen-lead trigger',needs:[{kind:'column',table:'bms_retail_local_leads',name:'erased_at'},{kind:'column',table:'bms_retail_local_leads',name:'erased_by'}]},
  {file:'10.105__bms_retail_local_leads.sql',impact:'The public Retail Local contact form and the leads tab fail without the consented lead tables',needs:[...['bms_retail_local_leads','bms_retail_local_leads_revisions','bms_retail_local_lead_events'].map(name=>({kind:'table' as const,name}))]},
  {file:'10.98__bms_operation_quality.sql',impact:'Quality cases and mandatory lot restrictions require H before any stock writer deploys',needs:[...['bms_operation_quality_cases','bms_operation_lot_holds','bms_operation_quality_decisions','bms_operation_quality_events'].map(name=>({kind:'table' as const,name})),{kind:'constraint',table:'bms_operation_team_notices',name:'bms_operation_team_notices_entity_kind_check',contains:'QUALITY'}]},
  {file:'10.97__bms_operation_materials.sql',impact:'Material planning, replenishment allocation, inspected receipt evidence and weekly reports require Release G schema',needs:[...['bms_operation_material_plans','bms_operation_material_sources','bms_operation_material_links','bms_operation_material_inspections','bms_purchase_receipt_evidence','bms_operation_material_events'].map(name=>({kind:'table' as const,name}))]},
  {file:'10.96__bms_operation_training_evidence.sql',impact:'Recording practical training fails unless the learning check constraint accepts TRAINED separately from assessment',needs:[{kind:'constraint',table:'bms_operation_learning',name:'bms_operation_learning_kind_check',contains:'TRAINED'}]},
  {file:"10.95__bms_operation_improvement.sql",impact:"SOP learning, recurring issues, weekly snapshots and exact waste value references require Release F schema",needs:[
    ...["bms_operation_standards","bms_operation_learning","bms_operation_issues","bms_operation_issue_sources","bms_operation_weekly_reviews","bms_operation_improvements","bms_operation_improvement_events"].map(name=>({kind:"table" as const,name})),
    {kind:"column",table:"bms_operation_production_waste",name:"movement_id"},
  ]},
  {file:"10.94__bms_operation_production.sql",impact:"Preparation plans, physical production, source lots and value transfer require Release E schema",needs:[
    ...["bms_operation_production","bms_operation_production_inputs","bms_operation_production_events","bms_operation_production_waste"].map(name=>({kind:"table" as const,name})),
  ]},
  {file:"10.93__bms_operation_team.sql",impact:"Team roster, duty assignment, handovers, manager confirmation and operations bell require Release D schema",needs:[
    ...["bms_operation_rosters","bms_operation_handovers","bms_operation_team_events","bms_operation_team_notices","bms_operation_daily_reviews"].map(name=>({kind:"table" as const,name})),
    {kind:"column",table:"bms_operation_schedules",name:"assignment_mode"},{kind:"column",table:"bms_operation_schedules",name:"duty_key"},{kind:"column",table:"bms_operation_runs",name:"assignment_evidence"},{kind:"column",table:"bms_operation_policies",name:"use_duty_supervisor"},{kind:"column",table:"bms_operation_policies",name:"supervisor_duty_key"}
  ]},
  {
    file: "10.92__bms_operation_followup.sql",
    impact: "Checklist personal queues, notifications, escalation and inspection reports require follow-up schema",
    needs: [
      { kind: "table", name: "bms_operation_policies" },
      { kind: "table", name: "bms_operation_notices" },
      { kind: "table", name: "bms_operation_escalations" },
      { kind: "column", table: "bms_operation_runs", name: "followup_at" },
    ],
  },
  {
    file: "10.91__bms_operation_checklists.sql",
    impact: "Operations checklists, safety evidence and scheduled runs require all nine tenant-scoped tables",
    needs: [
      { kind: "table", name: "bms_operation_templates" },
      { kind: "table", name: "bms_operation_runs" },
      { kind: "table", name: "bms_operation_results" },
      { kind: "table", name: "bms_operation_actions" },
      { kind: "table", name: "bms_operation_evidence" },
      { kind: "table", name: "bms_operation_events" },
      { kind: "table", name: "bms_operation_commands" },
      { kind: "table", name: "bms_operation_schedules" },
      { kind: "table", name: "bms_operation_occurrences" },
    ],
  },
  {
    file: "10.87__bms_branch_requisitions.sql",
    impact: "Branch requisition planning requires request, item, document-link and decision-history tables",
    needs: [
      { kind: "table", name: "bms_branch_requisitions" },
      { kind: "table", name: "bms_branch_requisition_items" },
      { kind: "table", name: "bms_branch_requisition_transfers" },
      { kind: "table", name: "bms_branch_requisition_purchases" },
      { kind: "table", name: "bms_branch_requisition_events" },
    ],
  },
  {
    file: "10.82__bms_master_drugs.sql",
    impact: "Pharmacy Product Policy reads and optional master-drug Draft snapshots require the Phase 7 reference table and links",
    needs: [
      { kind: "table", name: "bms_master_drugs" },
      { kind: "column", table: "bms_master_barcodes", name: "master_drug_id" },
      { kind: "column", table: "bms_pharmacy_product_policies", name: "master_drug_suggestion_snapshot" },
    ],
  },
  {
    file: "10.77__bms_structured_thai_addresses.sql",
    impact: "Structured checkout, branch/store saves and full tax invoice snapshots require Thai address code columns",
    needs: [
      ...["province_code", "district_code", "subdistrict_code", "province", "district", "subdistrict", "postcode"]
        .map((name) => ({ kind: "column" as const, table: "bms_store_profile", name })),
      ...["province_code", "district_code", "subdistrict_code", "province", "district", "subdistrict", "postcode"]
        .map((name) => ({ kind: "column" as const, table: "bms_locations", name })),
      ...["district", "subdistrict"]
        .map((name) => ({ kind: "column" as const, table: "bms_customer_addresses", name })),
      ...["buyer_province_code", "buyer_district_code", "buyer_subdistrict_code", "buyer_province", "buyer_district", "buyer_subdistrict", "buyer_postcode"]
        .map((name) => ({ kind: "column" as const, table: "bms_tax_documents", name })),
    ],
  },
  {
    file: "10.76__bms_master_data_foundation.sql",
    impact: "New orders snapshot standard unit codes for e-Tax and master-data readers require the platform reference tables",
    needs: [
      { kind: "table", name: "bms_master_units" },
      { kind: "table", name: "bms_master_banks" },
      { kind: "column", table: "bms_order_items", name: "pack_unit_code" },
    ],
  },
  {
    file: "10.66__bms_cost_allocations.sql",
    impact: "Monthly expense allocation requires versioned allocation evidence; selling and refund paths are unchanged",
    needs: [{ kind: "table", name: "bms_cost_allocations" }],
  },
  {
    file: "10.65__bms_pos_return_financial_snapshots.sql",
    impact: "Returns, voids, restaurant line cancellation and sales evidence require the immutable return financial snapshot column",
    needs: [{ kind: "column", table: "bms_pos_returns", name: "financial_snapshot" }],
  },
  {
    file: "10.64__bms_operating_cost_reviews.sql",
    impact: "Monthly operating-cost reconciliation needs reviewed classifications; original sales, cash and tax reports are unchanged",
    needs: [{ kind: "table", name: "bms_operating_cost_reviews" }],
  },
  {
    file: "10.63__bms_recipe_cost_assumptions.sql",
    impact: "Recipe configuration and planning estimates require versioned whole-batch cost assumptions; sales and profit snapshots are unchanged",
    needs: [{ kind: "column", table: "bms_product_recipes", name: "cost_assumptions" }],
  },
  {
    file: "10.62__bms_recipe_composition_sop.sql",
    impact: "Recipe configuration requires pinned subrecipe references and versioned SOP; stock readers keep the compiled leaf BOM",
    needs: [
      { kind: "column", table: "bms_product_recipes", name: "direct_items" },
      { kind: "column", table: "bms_product_recipes", name: "sop_steps" },
      { kind: "table", name: "bms_product_recipe_subrecipes" },
    ],
  },
  {
    file: "10.61__bms_restaurant_item_snapshots.sql",
    impact: "Order writes and restaurant checks require per-item stock/cost snapshots and line identity",
    needs: [
      { kind: "column", table: "bms_restaurant_check_items", name: "stock_snapshot" },
      { kind: "column", table: "bms_order_items", name: "restaurant_check_item_id" },
    ],
  },
  {
    file: "10.55__bms_ai_limit_notices.sql",
    impact: "AI admission and owner limit status need the refused-call requirement and durable notices",
    needs: [
      { kind: "table", name: "bms_ai_limit_notices" },
      { kind: "column", table: "bms_ai_usage_monthly", name: "budget_denied_required_usd" },
      { kind: "column", table: "bms_ai_usage_monthly", name: "budget_denied_model" },
      { kind: "column", table: "bms_ai_usage_monthly", name: "budget_denied_provider" },
    ],
  },
  {
    file: "10.54__bms_ai_cost_budget.sql",
    impact: "Platform-funded AI refuses to run until durable cost reservations are available",
    needs: [{ kind: "column", table: "bms_ai_usage_events", name: "budget_reserved_usd" }],
  },
  {
    file: "10.53__bms_customer_answer_evidence.sql",
    impact: "AI replies remain available but their tool evidence cannot be persisted or inspected",
    needs: [{ kind: "table", name: "bms_ai_turn_evidence" }, { kind: "table", name: "bms_ai_tool_evidence" }],
  },
  {
    file: "10.52__bms_location_parking.sql",
    impact: "Branch management cannot save basic parking information until this column is available",
    needs: [{ kind: "column", table: "bms_locations", name: "parking_info" }],
  },
  {
    file: "10.44__bms_pharmacy_customer_label_facts.sql",
    impact: "อ่านหรือบันทึกข้อมูลฉลากยาในหน้าสินค้าไม่ได้",
    needs: [{ kind: "column", table: "bms_products", name: "medicine_label" }],
  },
  {
    file: "10.43__bms_restaurant_customer_assistance.sql",
    impact: "ตอบคำถามอาหารจากข้อมูลโครงสร้างไม่ได้ และรับ/ตรวจคำขอจองโต๊ะจากแชทไม่ได้",
    needs: [
      { kind: "column", table: "bms_products", name: "allergen_codes" },
      { kind: "column", table: "bms_products", name: "allergen_information_provided" },
      { kind: "column", table: "bms_products", name: "dietary_tags" },
      { kind: "column", table: "bms_products", name: "food_safety_note" },
      { kind: "column", table: "bms_restaurant_waitlist", name: "source" },
      { kind: "column", table: "bms_restaurant_waitlist", name: "customer_id" },
    ],
  },
  {
    file: "10.14__bms_delivery_platform_hardening.sql",
    impact: "รับออเดอร์ delivery platform ไม่ได้อย่างปลอดภัย — แยกชนิดขนส่งและตรวจ config หลังเรียก provider ไม่ได้",
    needs: [
      { kind: "column", table: "bms_delivery_integrations", name: "config_version" },
      { kind: "column", table: "bms_delivery_orders", name: "transport_type" },
      { kind: "column", table: "bms_delivery_events", name: "provider_call_attempts" },
      { kind: "column", table: "bms_delivery_commands", name: "provider_call_attempts" },
    ],
  },
  {
    file: "10.13__bms_tax_leak_guards.sql",
    impact: "ขายไม่ได้ทุกช่องทาง และออกเอกสารภาษีไม่ได้ — บิลใหม่เขียน/อ่านยอดจริงระดับบรรทัด",
    needs: [{ kind: "column", table: "bms_order_items", name: "line_amount" }],
  },
  {
    file: '9.66__bms_restaurant_order_requests.sql',
    impact: 'แชทร้านอาหารรับคำขอก่อนตรวจสต็อกไม่ได้ และร้านเปิดคิวตรวจคำขอไม่ได้',
    needs: [{ kind: 'table', name: 'bms_restaurant_order_requests' },
      { kind: 'column', table: 'bms_orders', name: 'restaurant_request_instructions' }],
  },
  {
    file: "9.40__bms_multi_store_stock_capabilities.sql",
    impact: "ขายไม่ได้ทั้งระบบ (ทุกร้าน) — createOrder/POS อ่านรูปแบบสต็อกทุกบิล",
    needs: [
      { kind: "table", name: "bms_store_capabilities" },
      { kind: "table", name: "bms_product_stock_policies" },
      { kind: "table", name: "bms_product_recipes" },
      { kind: "table", name: "bms_product_recipe_items" },
      { kind: "table", name: "bms_product_modifiers" },
      { kind: "table", name: "bms_order_item_stock_consumption" },
      { kind: "column", table: "bms_order_items", name: "stock_modifier_codes" },
    ],
  },
  {
    file: "9.41__bms_weighted_product_scale_mapping.sql",
    impact: "สแกนบาร์โค้ดเครื่องชั่งไม่ได้",
    needs: [{ kind: "column", table: "bms_product_stock_policies", name: "scale_item_code" }],
  },
  {
    file: "9.44__bms_restaurant_pos.sql",
    impact: "POS ร้านอาหารใช้ไม่ได้ทั้งหน้า (ผังโต๊ะ/บิลโต๊ะ/จอครัว)",
    needs: [
      { kind: "table", name: "bms_restaurant_areas" },
      { kind: "table", name: "bms_restaurant_tables" },
      { kind: "table", name: "bms_restaurant_checks" },
      { kind: "table", name: "bms_restaurant_check_items" },
      { kind: "table", name: "bms_restaurant_kitchen_tickets" },
      { kind: "column", table: "bms_orders", name: "restaurant_check_id" },
    ],
  },
  {
    file: "9.45__bms_restaurant_modifier_pricing_rbac.sql",
    impact: "เพิ่มเมนูที่มีตัวเลือกลงบิลโต๊ะไม่ได้ (ราคาส่วนต่างของตัวเลือก)",
    needs: [{ kind: "column", table: "bms_product_modifiers", name: "price_delta" }],
  },
  {
    file: "9.46__bms_support_diagnostics.sql",
    impact: "จอ POS ส่ง diagnostics ไม่ได้ (ไม่บล็อกการขาย แต่ไล่ปัญหาไม่มีข้อมูล)",
    needs: [
      { kind: "table", name: "bms_support_events" },
      { kind: "table", name: "bms_support_bundles" },
    ],
  },
  {
    file: "9.48__bms_restaurant_pos_settlement_claim.sql",
    impact: "คิดเงินบิลโต๊ะไม่ได้ (จองสิทธิ์การรับชำระ)",
    needs: [{ kind: "column", table: "bms_restaurant_checks", name: "settlement_attempt_id" }],
  },
  {
    file: "9.51__bms_product_catalog_foundation.sql",
    impact: "ขายไม่ได้ทั้งระบบ (ทุกร้าน) — ทุกบิลอ่านช่องทางขายของสินค้า",
    needs: [
      { kind: "table", name: "bms_product_variants" },
      { kind: "table", name: "bms_product_sales_surfaces" },
      { kind: "table", name: "bms_product_modifier_groups" },
      { kind: "column", table: "bms_product_modifiers", name: "group_id" },
    ],
  },
  {
    file: "9.53__bms_kitchen_station_sla.sql",
    impact: "ตั้งเกณฑ์เวลาจอครัวไม่ได้",
    needs: [{ kind: "table", name: "bms_kitchen_station_slas" }],
  },
  {
    file: "9.54__bms_kitchen_station_master.sql",
    impact: "บันทึกสินค้าไม่ได้ทั้งระบบ (readiness join ทะเบียนสถานี) + ส่งครัวไม่ได้",
    needs: [
      { kind: "table", name: "bms_kitchen_stations" },
      { kind: "column", table: "bms_product_stock_policies", name: "kitchen_station_id" },
      { kind: "column", table: "bms_kitchen_tickets", name: "station_id" },
      { kind: "column", table: "bms_restaurant_kitchen_tickets", name: "station_id" },
    ],
  },
  {
    file: "9.55__bms_menu_temporary_unavailability.sql",
    impact: "ค้นสินค้า/เช็คสต็อกล้มทั้งระบบ (ทุกร้าน) — เมนูร้านอาหารว่างเปล่า",
    needs: [
      { kind: "table", name: "bms_product_menu_unavailability" },
      { kind: "column", table: "bms_store_profile", name: "menu_availability_reset_time" },
    ],
  },
  {
    file: "9.56__bms_restaurant_online_order_acceptance.sql",
    impact: "สร้างบิลไม่ได้ทั้งระบบ (ทุกร้าน ทุกช่องทาง) — INSERT bms_orders อ้างคอลัมน์นี้ทุกครั้ง",
    needs: [
      { kind: "column", table: "bms_orders", name: "fulfillment_type" },
      { kind: "column", table: "bms_orders", name: "promised_at" },
      { kind: "column", table: "bms_store_profile", name: "restaurant_order_hours" },
      { kind: "column", table: "bms_store_profile", name: "restaurant_orders_paused" },
    ],
  },
  {
    file: "9.57__bms_restaurant_order_line_cancellation.sql",
    impact: "ตัดรายการออกจากออร์เดอร์ออนไลน์ไม่ได้",
    needs: [
      { kind: "column", table: "bms_pos_returns", name: "merchant_absorbed_amount" },
      { kind: "column", table: "bms_pos_return_items", name: "cancellation_cause" },
      { kind: "column", table: "bms_store_profile", name: "restaurant_merchant_absorb_limit" },
    ],
  },
  {
    // สองคอลัมน์นี้ถูก SELECT ใน `createOrderInTx()` แบบไม่มีเงื่อนไข = ทุกบิลของทุกร้าน
    // ฐานที่ขาดจึงขายไม่ได้ทั้งระบบ ไม่ใช่แค่ร้านที่ตั้งโปร/ราคาส่งรายสาขา
    file: "9.61__bms_product_promotions_branch_scope.sql",
    impact: "ขายไม่ได้ทั้งระบบ (ทุกร้าน) — createOrder อ่านโปรรายสาขาทุกบิล",
    needs: [{ kind: "column", table: "bms_product_promotions", name: "location_id" }],
  },
  {
    file: "9.65__bms_product_price_tiers_branch_scope.sql",
    impact: "ขายไม่ได้ทั้งระบบ (ทุกร้าน) — createOrder อ่านราคาส่งรายสาขาทุกบิล",
    needs: [{ kind: "column", table: "bms_product_price_tiers", name: "location_id" }],
  },
  {
    file: "9.60__bms_restaurant_qr_ordering.sql",
    impact: "ลูกค้าสแกน QR ที่โต๊ะสั่งอาหารไม่ได้ และเครื่องขายเปิดแท็บคำขอ QR ไม่ได้",
    needs: [
      { kind: "table", name: "bms_restaurant_table_qr_tokens" },
      { kind: "table", name: "bms_restaurant_qr_sessions" },
      { kind: "table", name: "bms_restaurant_qr_submissions" },
    ],
  },
  {
    file: "9.63__bms_restaurant_check_split_merge.sql",
    impact: "แยกบิล/รวมบิลของโต๊ะไม่ได้ และเปิดบิลโต๊ะไม่ได้ (คิวรีอ่านคอลัมน์นี้เสมอ)",
    needs: [{ kind: "column", table: "bms_restaurant_checks", name: "split_group_no" }],
  },
  {
    file: "9.64__bms_restaurant_waitlist.sql",
    impact: "บัตรคิวหน้าร้านและการจองโต๊ะใช้ไม่ได้",
    needs: [{ kind: "table", name: "bms_restaurant_waitlist" }],
  },
  {
    file: "9.69__bms_restaurant_service_calls.sql",
    impact: "ลูกค้ากดเรียกพนักงานจากโต๊ะไม่ได้ และแท็บเรียกพนักงานที่เครื่องขายพัง",
    needs: [{ kind: "table", name: "bms_restaurant_service_calls" }],
  },
  {
    // ตัวส่งเหตุการณ์ realtime เขียนลงตารางนี้ "ในทรานแซกชันเดียวกับงานธุรกิจ" แบบไม่มีเงื่อนไข
    // (`enqueueRealtimeEventInTx` ไม่มีธงและไม่ได้ห่อ try/catch) ตารางที่ขาดจึงไม่ได้แปลว่า
    // realtime เงียบ แต่แปลว่า **ทรานแซกชันนั้น rollback ทั้งก้อน**
    file: "9.70__bms_realtime_outbox.sql",
    impact: "รับของเข้าคลังจาก PO ไม่ได้ (ทั้งหลังบ้านและที่เครื่องขาย) — ทรานแซกชันล้มทั้งก้อน",
    needs: [{ kind: "table", name: "bms_realtime_outbox" }],
  },
  {
    // `createOrderInTx()` เขียนคอลัมน์นี้ใน INSERT ของ **ทุกบิลทุกช่องทางของทุกร้าน** และ
    // `finalizePosSale()` SELECT มันกลับมาทุกการขาย — ไม่มีกิ่งไหนข้ามได้ ฐานที่ขาดไฟล์นี้
    // จึง "ขายไม่ได้เลยสักใบ" ไม่ใช่ "ฟีเจอร์บอร์ดเกมใช้ไม่ได้" · ตัวตารางของโมดูลบอร์ดเกม
    // (`9.79`–`9.83`) จงใจไม่อยู่ในลิสต์ เพราะทุก query ของมันถูกกั้นด้วย `boardGameBillingGroupId`
    file: "9.82__bms_board_game_pos_settlement.sql",
    impact: "ขายไม่ได้ทั้งระบบ (ทุกร้าน ทุกช่องทาง) — createOrder INSERT คอลัมน์นี้ทุกบิล",
    needs: [{ kind: "column", table: "bms_orders", name: "board_game_session_id" }],
  },
  {
    // เหตุผลเดียวกับ `9.82` สำหรับ `bms_orders.restaurant_service_mode` · ส่วน
    // `bms_restaurant_checks.service_mode` ถูกอ่านโดย `listKitchenTickets()` และทุก query
    // ของบิลโต๊ะ — ขาดแล้วจอครัวและ POS ร้านอาหารตายทั้งหน้า ไม่ใช่แค่โหมดรับกลับบ้าน
    file: "9.87__bms_restaurant_service_mode.sql",
    impact: "ขายไม่ได้ทั้งระบบ (createOrder INSERT ทุกบิล) และจอครัว/บิลโต๊ะร้านอาหารพังทั้งหน้า",
    needs: [
      { kind: "column", table: "bms_orders", name: "restaurant_service_mode" },
      { kind: "column", table: "bms_restaurant_checks", name: "service_mode" },
    ],
  },
  {
    // ทุก mutation โอน/นับสต็อกของเครื่องขาย native บังคับ `idempotencyKey: String!` แล้ว
    // `replayInventoryResult()` อ่านตารางนี้ **ก่อน** แตะสต็อก โดยไม่มีธงและไม่ได้ห่อ try/catch
    // → ฐานที่ไม่มีตารางได้ 42P01 แล้ว rollback ทั้งก้อนทุกครั้ง
    // · เส้น REST ของหลังบ้านไม่ส่งคีย์ จึงไม่แตะตารางนี้และไม่กระทบ
    file: "9.88__bms_inventory_operation_idempotency.sql",
    impact: "โอนสต็อกและนับสต็อกจากเครื่องขาย native ล้มทุกครั้ง (หลังบ้านยังทำได้)",
    needs: [{ kind: "table", name: "bms_inventory_operation_idempotency" }],
  },
  {
    // เหตุผลเดียวกับ `9.82` เป๊ะ ๆ: `createOrderInTx()` เพิ่มคอลัมน์นี้เข้าไปใน INSERT ของ
    // **ทุกบิลทุกช่องทางของทุกร้าน** และ `finalizePosSale()` SELECT มันกลับมาทุกการขาย
    // ฐานที่ขาดไฟล์นี้จึงขายไม่ได้เลยสักใบ ไม่ใช่แค่ฟีเจอร์บอร์ดเกมใช้ไม่ได้
    // · ตัวตาราง `bms_board_game_billing_groups` อยู่ในลิสต์ด้วย เพราะ `9.89` ย้ายเงินไปไว้ที่นั่น
    //   ทั้งหมด — เส้นทางปิดโต๊ะ/เก็บเงินอ่านตารางนี้เสมอเมื่อร้านเป็นบอร์ดเกม
    file: "9.89__bms_board_game_billing_groups.sql",
    impact: "ขายไม่ได้ทั้งระบบ (ทุกร้าน ทุกช่องทาง) — createOrder INSERT คอลัมน์นี้ทุกบิล",
    needs: [
      { kind: "column", table: "bms_orders", name: "board_game_billing_group_id" },
      { kind: "table", name: "bms_board_game_billing_groups" },
      { kind: "column", table: "bms_board_game_session_participants", name: "billing_group_id" },
    ],
  },
  {
    // `createOrderInTx()` อ่านตารางนี้ทุกครั้งที่บิลมี `boardGameBillingGroupId` — ซึ่งคือ
    // ทุกการเก็บเงินของร้านบอร์ดเกม · และ `tab_amount` ถูกเขียนทุกครั้งที่มีของเข้าบิล
    // ฐานที่ขาดไฟล์นี้จึงเก็บเงินโต๊ะบอร์ดเกมไม่ได้เลยสักใบ (ร้านอื่นไม่กระทบ)
    file: "9.90__bms_board_game_group_tab_items.sql",
    impact: "ร้านบอร์ดเกมเก็บเงินไม่ได้ทุกโต๊ะ — createOrder อ่านรายการบนบิลทุกครั้ง",
    needs: [
      { kind: "table", name: "bms_board_game_group_items" },
      { kind: "column", table: "bms_board_game_billing_groups", name: "tab_amount" },
    ],
  },
  {
    // ตารางหลักของโมดูล — เส้นทางเปิด/อ่าน/ปิด/ยกเลิกโต๊ะอ่านมันทุกครั้ง · ฐานที่มี `9.89`-`9.94`
    // แต่ขาดไฟล์นี้เป็นไปไม่ได้ในทางปฏิบัติ (FK ของ `9.89` ชี้มาที่ session) แต่ลิสต์นี้ตอบคำถาม
    // "ฐานนี้รันโค้ดปัจจุบันได้ไหม" — การประกาศให้ครบไม่มีต้นทุน ส่วนการเว้นไว้ทำให้คำตอบไม่ครบ
    file: "9.80__bms_board_game_cafe_core.sql",
    impact: "ร้านบอร์ดเกมใช้อะไรไม่ได้เลย — ตารางโต๊ะ/เวลา/คลังเกมยังไม่มีอยู่",
    needs: [
      { kind: "table", name: "bms_board_game_tables" },
      { kind: "table", name: "bms_board_game_sessions" },
      { kind: "table", name: "bms_board_game_session_participants" },
      { kind: "table", name: "bms_board_game_session_games" },
      { kind: "table", name: "bms_board_game_titles" },
      { kind: "table", name: "bms_board_game_copies" },
      { kind: "table", name: "bms_board_game_idempotency_results" },
    ],
  },
  {
    // ⚠️ `9.91`–`9.94` มีรัศมีเท่ากับ `9.90` เป๊ะ ๆ — กั้นด้วย archetype เหมือนกัน แต่เมื่อร้าน
    // เป็นบอร์ดเกมแล้วทุกเส้นทางแตะมันทุกครั้ง · การเว้นไว้เพราะ "กั้นด้วย archetype แล้ว"
    // ทำให้ `db/checks/schema-readiness.sql` (ตัวเดียวที่รันบนเซิร์ฟเวอร์ production ได้ เพราะ
    // ที่นั่นไม่มี Node) ตอบว่า "พร้อม" กับฐานที่ apply ไม่ครบ แล้วร้านเปิดโต๊ะไม่ได้สักโต๊ะ —
    // ซึ่งเป็นสิ่งที่ CLAUDE.md เรียกว่า "แย่กว่าไม่มีตัวตรวจเลย"
    file: "9.91__bms_board_game_seatings.sql",
    impact: "ร้านบอร์ดเกมเปิดโต๊ะไม่ได้เลย — openBoardGameSession เขียน seating_id ทุกครั้ง",
    needs: [
      { kind: "table", name: "bms_board_game_seatings" },
      { kind: "column", table: "bms_board_game_sessions", name: "seating_id" },
    ],
  },
  {
    // ปิดบิลทุกกลุ่มล็อกและอ่านแพ็กเกจก่อนคิดยอดเสมอ (`closeOpenBillingGroupInTx`)
    // ไม่ว่าสมาชิกคนนั้นจะถือแพ็กเกจหรือไม่
    file: "9.92__bms_board_game_member_passes.sql",
    impact: "ร้านบอร์ดเกมปิดบิลไม่ได้เลย — เส้นทางปิดบิลอ่านตารางแพ็กเกจทุกครั้ง",
    needs: [
      { kind: "table", name: "bms_board_game_pass_plans" },
      { kind: "table", name: "bms_board_game_member_passes" },
      { kind: "table", name: "bms_board_game_pass_ledger" },
    ],
  },
  {
    // ด่าน "คืนบัตรก่อนจบโต๊ะ" อ่านตารางนี้ที่ทางออกทั้งสามของโต๊ะ และ getBoardGameSession
    // อ่านมันทุกครั้งที่เปิดการ์ดโต๊ะ
    file: "9.93__bms_board_game_identity_holds.sql",
    impact: "ร้านบอร์ดเกมปิดบิล/ยกเลิก/เปิดดูโต๊ะไม่ได้เลย — ด่านคืนบัตรอ่านตารางนี้ทุกครั้ง",
    needs: [{ kind: "table", name: "bms_board_game_identity_holds" }],
  },
  {
    // ตั้งแต่ 10.89 ทุกการเปิด/ย้าย/ปิด seating เขียน occupancy ledger ใน transaction เดียวกัน
    // จึงไม่ใช่ตารางเสริมของหน้ารายงาน: ถ้าขาด migration นี้ workflow โต๊ะหลักจะ rollback
    file: "10.89__bms_board_game_profit_utilization.sql",
    impact: "ร้านบอร์ดเกมเปิด/ย้าย/ปิดโต๊ะไม่ได้ — occupancy ledger เป็นส่วนหนึ่งของ transaction หลัก",
    needs: [
      { kind: "table", name: "bms_board_game_table_occupancy" },
      { kind: "table", name: "bms_board_game_session_table_occupancy" },
      { kind: "table", name: "bms_board_game_branch_hours" },
    ],
  },
  {
    // close-for-billing อ่าน location_id ของสิทธิ์ทุกใบเพื่อบังคับว่าใช้ได้ในสาขาของกลุ่มนั้น
    // และหน้าแพ็กเกจอ่านคอลัมน์นี้เพื่อกรองข้อมูลตามสาขาที่ผู้ใช้ดูแล
    file: "9.94__bms_board_game_branch_scope_and_identity_hardening.sql",
    impact: "ร้านบอร์ดเกมปิดบิล/เปิดหน้าแพ็กเกจไม่ได้ — โค้ดอ่านสาขา snapshot ของสิทธิ์ทุกครั้ง",
    needs: [{ kind: "column", table: "bms_board_game_member_passes", name: "location_id" }],
  },
  {
    // หน้าแขกและทั้งสองเครื่องขายอ่านสองตารางนี้โดยตรง ไม่มี feature probe ระหว่าง request
    // ฐานที่ขาด 9.96 จึงไม่ได้แค่ไม่มี badge แต่ route/GraphQL ล้มทันที
    file: "9.96__bms_board_game_service_calls.sql",
    impact: "ลิงก์เรียกพนักงานร้านบอร์ดเกมและคิวเรียกพนักงานที่เครื่องขายใช้ไม่ได้",
    needs: [
      { kind: "table", name: "bms_board_game_guest_tokens" },
      { kind: "table", name: "bms_board_game_service_calls" },
    ],
  },
  {
    // workspace ของทั้งสองเครื่องขายอ่านกระดานคิวทุกครั้ง และเส้นพาไปนั่งเขียน session + คิว
    // ในทรานแซกชันเดียว ฐานที่ไม่มีตารางนี้จึงเปิดจอ Board Game ไม่ได้เลย
    file: "9.99__bms_board_game_waitlist.sql",
    impact: "จอ Board Game POS และคิวรอโต๊ะใช้ไม่ได้ — workspace อ่านกระดานคิวทุกครั้ง",
    needs: [{ kind: "table", name: "bms_board_game_waitlist" }],
  },
  {
    // workspace อ่านชนิดและเวลาจองทุกครั้งหลัง 10.0 แม้ร้านจะยังไม่มี reservation สักแถว
    file: "10.0__bms_board_game_advance_reservations.sql",
    impact: "จอ Board Game POS ใช้ไม่ได้ — workspace อ่านคอลัมน์การจองทุกครั้ง",
    needs: [
      { kind: "column", table: "bms_board_game_waitlist", name: "kind" },
      { kind: "column", table: "bms_board_game_waitlist", name: "reserved_for" },
      { kind: "column", table: "bms_board_game_waitlist", name: "reserved_table_id" },
    ],
  },
  {
    // workspace อ่าน source/reminder ทุกครั้ง และ public directory อ่าน booking_enabled ทุกครั้ง
    file: "10.1__bms_board_game_public_reservations.sql",
    impact: "จอ Board Game POS และหน้าขอจองออนไลน์ใช้ไม่ได้ — โค้ดอ่านสถานะคำขอ/แจ้งเตือนทุกครั้ง",
    needs: [
      { kind: "column", table: "bms_board_game_waitlist", name: "source" },
      { kind: "column", table: "bms_board_game_waitlist", name: "guest_email" },
      { kind: "column", table: "bms_board_game_waitlist", name: "reminder_status" },
      { kind: "column", table: "bms_board_game_public_locations", name: "booking_enabled" },
    ],
  },
  {
    // POS, public status, payment review and reports all read these fields unconditionally.
    file: "10.2__bms_board_game_reservation_completion.sql",
    impact: "รับมัดจำ/หมดอายุคำขอ/แจ้งผลจองและคิดเงิน Board Game POS ใช้ไม่ได้",
    needs: [
      { kind: "column", table: "bms_board_game_waitlist", name: "deposit_status" },
      { kind: "column", table: "bms_board_game_waitlist", name: "customer_locale" },
      { kind: "column", table: "bms_board_game_public_locations", name: "reservation_deposit_policy" },
      { kind: "column", table: "bms_payments", name: "payable_type" },
      { kind: "column", table: "bms_payments", name: "refunded_amount" },
      { kind: "table", name: "bms_board_game_reservation_deposit_applications" },
    ],
  },
  {
    // Every board-game group close evaluates automatic offers before freezing the charge.
    file: "10.3__bms_board_game_offers.sql",
    impact: "ร้านบอร์ดเกมปิดบิลไม่ได้ — เส้นทางปิดบิลตรวจโปรโมชันค่าเวลาทุกครั้ง",
    needs: [{ kind: "table", name: "bms_board_game_offers" }],
  },
  {
    file: "10.49__bms_board_game_chat_actions.sql",
    impact: "Board-game chat booking policy requires the automatic confirmation setting",
    needs: [{ kind: "column", table: "bms_board_game_public_locations", name: "chat_auto_confirm" }],
  },
  {
    file: "10.50__bms_board_game_public_table_details.sql",
    impact: "Board-game customer availability reads require the opt-in table-detail publication setting",
    needs: [{ kind: "column", table: "bms_board_game_public_locations", name: "publish_table_details" }],
  },
  {
    file: "10.51__bms_restaurant_public_table_details.sql",
    impact: "Restaurant floor settings and customer availability require the opt-in table-detail publication setting",
    needs: [{ kind: "column", table: "bms_locations", name: "publish_restaurant_table_details" }],
  },
  {
    file: "10.48__bms_board_game_chat_reservations.sql",
    impact: "คำขอจองจากแชทต้องมี customer scope และ idempotency ก่อนเปิดใช้โค้ด",
    needs: [
      { kind: "column", table: "bms_board_game_waitlist", name: "customer_id" },
      { kind: "column", table: "bms_board_game_waitlist", name: "chat_request_key_hash" },
      { kind: "column", table: "bms_board_game_waitlist", name: "chat_request_hash" },
    ],
  },
  {
    file: "10.40__bms_board_game_time_buy_get.sql",
    impact: "ร้านบอร์ดเกมอ่านโปรโมชันและปิดบิลไม่ได้ — ต้องมีคอลัมน์นาทีซื้อและนาทีแถม",
    needs: [
      { kind: "column", table: "bms_board_game_offers", name: "buy_minutes" },
      { kind: "column", table: "bms_board_game_offers", name: "free_minutes" },
    ],
  },
  {
    // The pass screen loads renewal agreements together with the pass catalogue.
    file: "10.4__bms_board_game_pass_renewals.sql",
    impact: "หน้าจัดการแพ็กเกจสมาชิกและงานต่ออายุอัตโนมัติใช้ไม่ได้",
    needs: [
      { kind: "table", name: "bms_board_game_pass_renewals" },
      { kind: "table", name: "bms_board_game_pass_renewal_runs" },
      { kind: "column", table: "bms_board_game_member_passes", name: "renewal_id" },
      { kind: "column", table: "bms_payments", name: "board_game_member_pass_id" },
      { kind: "column", table: "bms_store_credit_ledger", name: "board_game_member_pass_id" },
    ],
  },
  {
    // Offline cash settlement stamps both fields in the same transaction as payment, stock and tax.
    file: "10.5__bms_pos_offline_tenders.sql",
    impact: "ซิงก์รายการขายเงินสดออฟไลน์ไม่ได้ — settlement ต้องบันทึกเวลารับเงินและเวลาซิงก์พร้อมกัน",
    needs: [
      { kind: "column", table: "bms_orders", name: "pos_offline_tendered_at" },
      { kind: "column", table: "bms_orders", name: "pos_offline_synced_at" },
    ],
  },
  {
    // เปิด session และเพิ่มผู้เล่นเขียนป้ายเรท snapshot ทุกครั้ง ส่วนหน้ารายละเอียด/checkout
    // อ่านมันเพื่ออธิบายบิลโดยไม่ย้อนกลับไปใช้ชื่อเรทปัจจุบัน · วางต่อจาก 10.5 เพื่อให้
    // check-schema-readiness แนะนำลำดับ apply 10.4 → 10.5 → 10.6 อย่างถูกต้อง
    file: "10.6__bms_board_game_receipt_evidence.sql",
    impact: "ร้านบอร์ดเกมเปิดโต๊ะ/เพิ่มผู้เล่น/เปิดรายละเอียดบิลไม่ได้ — โค้ดอ่านและเขียนป้ายเรท snapshot ทุกครั้ง",
    needs: [
      { kind: "column", table: "bms_board_game_session_participants", name: "rate_code_snapshot" },
      { kind: "column", table: "bms_board_game_session_participants", name: "rate_name_snapshot" },
    ],
  },
  {
    // เปิด/อ่าน/คิดเงินผู้เล่นทุกคนแตะเวลารายคน และทุกหน้ารายละเอียดกรองกลุ่มที่รวมแล้ว
    // โดยตรง จึงไม่มีทางเปิด feature บางส่วนเพื่อข้าม migration นี้อย่างซื่อตรงได้
    file: "10.7__bms_board_game_flexible_groups.sql",
    impact: "ร้านบอร์ดเกมเปิดโต๊ะ เพิ่มผู้เล่น ดูรายละเอียด หรือรวม/แยกกลุ่มบิลไม่ได้",
    needs: [
      { kind: "column", table: "bms_board_game_session_participants", name: "time_mode" },
      { kind: "column", table: "bms_board_game_session_participants", name: "planned_end_at" },
      { kind: "column", table: "bms_board_game_billing_groups", name: "merged_into_group_id" },
    ],
  },
  {
    // เขียนเฉพาะตอนปรับยอดจากการนับ (movements.ts ส่งคอลัมน์นี้เฉพาะแถวที่มีค่า)
    // รายงานสินค้าและวัตถุดิบก็อ่านคอลัมน์นี้ทุกครั้ง
    file: "10.10__bms_stock_movement_count_direction.sql",
    impact: "กดยืนยันผลการนับสต็อกไม่ได้ และรายงานสินค้าและวัตถุดิบเปิดไม่ได้ (การขายยังทำงานปกติ)",
    needs: [{ kind: "column", table: "bms_stock_movements", name: "direction" }],
  },
  {
    file: "10.175__bms_campaign_audience_attribution.sql",
    impact: "Creating, listing or sending a retention campaign reads the audience filter and linked-coupon columns: the campaign page and sending fail without them",
    needs: [
      { kind: "column", table: "bms_retention_campaigns", name: "audience_filter" },
      { kind: "column", table: "bms_retention_campaigns", name: "issue_linked_coupon" },
      { kind: "column", table: "bms_retention_campaign_recipients", name: "coupon_issue_status" },
    ],
  },
  {
    file: "10.178__bms_buffet_costing.sql",
    impact: "The buffet costing page fails, and a buffet package cannot be sold at the restaurant POS (ordinary restaurant sales keep working)",
    needs: ["packages", "package_versions", "plans", "plan_versions", "runs", "run_packages", "stock_links", "entries", "admissions", "requests"]
      .map(name => ({ kind: "table" as const, name: `bms_buffet_${name}` })),
  },
  {
    file: "10.174__bms_payroll.sql",
    impact: "The payroll and OT page fails to load rates, time entries or runs",
    needs: [
      { kind: "table", name: "bms_payroll_rule_sets" },
      { kind: "table", name: "bms_payroll_employee_rates" },
      { kind: "table", name: "bms_payroll_holidays" },
      { kind: "table", name: "bms_payroll_time_entries" },
      { kind: "table", name: "bms_payroll_runs" },
      { kind: "table", name: "bms_payroll_run_lines" },
      { kind: "table", name: "bms_payroll_events" },
    ],
  },
  {
    file: "10.180__bms_payroll_rate_void.sql",
    impact: "The payroll page and every payroll run fail: both skip voided pay rates",
    needs: ["voided_at", "voided_by", "void_reason"].map(name => ({ kind: "column" as const, table: "bms_payroll_employee_rates", name })),
  },
  {
    file: "10.184__bms_retention_campaign_draft_cancel.sql",
    impact: "A campaign draft cannot be cancelled, so its customers stay unavailable to every other campaign that month",
    needs: [
      { kind: "constraint", table: "bms_retention_campaigns", name: "bms_retention_campaigns_status_check", contains: "CANCELLED" },
      { kind: "constraint", table: "bms_retention_campaign_recipients", name: "bms_retention_campaign_recipients_status_check", contains: "CANCELLED" },
    ],
  },
  {
    file: "10.183__bms_payment_received_shift.sql",
    impact: "Every shift report, shift close and drawer check reads which shift received a payment: no register can close a shift, and no deposit can be taken",
    needs: [{ kind: "column", table: "bms_payments", name: "received_shift_id" }],
  },
  {
    file: "10.181__bms_order_status_email_outbox.sql",
    impact: "Orders still change status, but no customer is emailed about it: every status email is queued in this table first",
    needs: [
      { kind: "table", name: "bms_order_status_emails" },
      tenantPolicy("bms_order_status_emails"),
    ],
  },
  {
    file: "10.173__bms_restaurant_launch_planning.sql",
    impact: "Every store profile and storefront product read selects storefront_theme_color, so /shop and shop settings fail; campaign and restaurant planning pages need the planning columns and tables",
    needs: [
      { kind: "table", name: "bms_restaurant_launch_plans" },
      { kind: "table", name: "bms_restaurant_launch_scenarios" },
      { kind: "table", name: "bms_restaurant_launch_scenario_versions" },
      { kind: "table", name: "bms_restaurant_launch_requests" },
      { kind: "column", table: "bms_store_profile", name: "storefront_theme_color" },
      { kind: "column", table: "bms_retention_campaigns", name: "planned_budget_minor" },
      { kind: "column", table: "bms_retention_campaigns", name: "scheduled_start_at" },
      { kind: "column", table: "bms_retention_campaigns", name: "scheduled_end_at" },
      { kind: "column", table: "bms_retention_campaigns", name: "target_segments" },
      { kind: "column", table: "bms_retention_campaigns", name: "target_membership_tier_ids" },
      { kind: "column", table: "bms_retention_campaigns", name: "linked_coupon_id" },
      { kind: "column", table: "bms_retention_campaigns", name: "linked_promotion_ids" },
      { kind: "column", table: "bms_retention_campaigns", name: "planned_channels" },
    ],
  },
  {
    file: "10.172__bms_restock_consent_evidence.sql",
    impact: "A customer cannot subscribe to back-in-stock alerts: every subscription insert records the consent message hash",
    needs: [
      { kind: "column", table: "bms_restock_subscriptions", name: "consent_message_hash" },
    ],
  },
  {
    file: "10.171__bms_pos_return_request_hash.sql",
    impact: "Every POS return, void and no-receipt return writes a request digest: refunds fail at the counter without the columns",
    needs: [
      { kind: "column", table: "bms_pos_returns", name: "request_hash" },
      { kind: "column", table: "bms_pos_blind_returns", name: "request_hash" },
    ],
  },
  {
    file: "10.170__bms_pos_pairing_codes.sql",
    impact: "One-time POS pairing codes cannot be issued or redeemed (existing paired devices keep working)",
    needs: [
      { kind: "table", name: "bms_pos_pairing_codes" },
    ],
  },
  {
    file: "10.169__bms_ui_journey_reviews.sql",
    impact: "The platform UI journey review page cannot list or store captured journeys",
    needs: [
      { kind: "table", name: "bms_ui_journey_reviews" },
      { kind: "table", name: "bms_ui_journey_assets" },
    ],
  },
  {
    file: "10.162__bms_report_email_attempts.sql",
    impact: "Emailing a generated report fails before sending because the one-shot attempt cannot be recorded",
    needs: [
      { kind: "table", name: "bms_report_email_attempts" },
    ],
  },
  {
    file: "10.138__bms_fish_late_cost_adjustments.sql",
    impact: "The fish-dock intake page and late-cost correction read the append-only adjustment table and fail without it",
    needs: [
      { kind: "table", name: "bms_fish_late_cost_adjustments" },
    ],
  },
  {
    file: "10.133__bms_sales_quotations.sql",
    impact: "Sales quotations cannot be listed, created or converted to an order",
    needs: [
      { kind: "table", name: "bms_sales_quotations" },
      { kind: "table", name: "bms_sales_quotation_lines" },
      { kind: "column", table: "bms_sales_quotations", name: "acceptance_evidence" },
    ],
  },
  {
    file: "10.131__bms_audit_attribution_security_events.sql",
    impact: "Successful staff login writes a security event and every transactional audit insert writes attribution columns: login and audited money/stock actions fail or roll back",
    needs: [
      { kind: "table", name: "bms_security_events" },
      { kind: "column", table: "bms_audit_log", name: "actor_kind" },
      { kind: "column", table: "bms_audit_log", name: "actor_user_id" },
      { kind: "column", table: "bms_audit_log", name: "target_kind" },
      { kind: "column", table: "bms_audit_log", name: "source" },
      { kind: "column", table: "bms_audit_log", name: "request_id" },
      { kind: "column", table: "bms_audit_log", name: "event_key" },
    ],
  },
  {
    file: "10.127__bms_factory_bom_units.sql",
    impact: "Factory BOM pages and BOM-backed production cannot read the frozen base units",
    needs: [
      { kind: "column", table: "bms_factory_boms", name: "output_base_unit" },
      { kind: "column", table: "bms_factory_bom_items", name: "component_base_unit" },
    ],
  },
  {
    file: "10.126__bms_factory_qc_reviewer.sql",
    impact: "Posting any physical production reads the output QC policy reviewer and fails without the column",
    needs: [
      { kind: "column", table: "bms_factory_qc_policies", name: "reviewer_id" },
    ],
  },
  {
    file: "10.125__bms_factory_machine_evidence.sql",
    impact: "Every physical production post inserts machine evidence columns and fails without them",
    needs: [
      { kind: "table", name: "bms_factory_machines" },
      { kind: "column", table: "bms_operation_production", name: "machine_id" },
      { kind: "column", table: "bms_operation_production", name: "started_at" },
      { kind: "column", table: "bms_operation_production", name: "ended_at" },
      { kind: "column", table: "bms_operation_production", name: "rejected_qty" },
      { kind: "column", table: "bms_operation_production", name: "labor_minutes" },
      { kind: "column", table: "bms_operation_production", name: "energy_kwh" },
    ],
  },
  {
    file: "10.124__bms_factory_demands.sql",
    impact: "Every physical production post inserts the factory demand reference and fails without it",
    needs: [
      { kind: "table", name: "bms_factory_demands" },
      { kind: "column", table: "bms_operation_production", name: "factory_demand_id" },
    ],
  },
  {
    file: "10.123__bms_factory_boms.sql",
    impact: "Every physical production post inserts the factory BOM reference and fails without it",
    needs: [
      { kind: "table", name: "bms_factory_boms" },
      { kind: "table", name: "bms_factory_bom_items" },
      { kind: "column", table: "bms_operation_production", name: "factory_bom_id" },
    ],
  },
  {
    file: "10.122__bms_factory_qc_policy.sql",
    impact: "Posting any physical production checks the output QC policy and fails without the table",
    needs: [
      { kind: "table", name: "bms_factory_qc_policies" },
    ],
  },
  {
    file: "10.120__bms_fish_owner_operations.sql",
    impact: "The fish owner day view, storage counts and delivery plans fail to load",
    needs: [
      { kind: "table", name: "bms_fish_storage_counts" },
      { kind: "table", name: "bms_fish_storage_count_lines" },
      { kind: "table", name: "bms_fish_delivery_plans" },
      { kind: "table", name: "bms_fish_delivery_plan_lines" },
      { kind: "table", name: "bms_fish_delivery_plan_orders" },
    ],
  },
  {
    file: "10.119__bms_fish_intake.sql",
    impact: "Every stock movement except reserve/release inserts fish_intake_line_id into the valuation ledger: sales, receipts, returns, transfers and adjustments roll back for every shop",
    needs: [
      { kind: "table", name: "bms_fish_intakes" },
      { kind: "table", name: "bms_fish_intake_lines" },
      { kind: "column", table: "bms_inventory_value_entries", name: "fish_intake_line_id" },
    ],
  },
  {
    file: "10.117__bms_board_game_chat_catalog_publication.sql",
    impact: "Board game passes, offers and customer chat read publish_to_chat: the catalog pages and chat answers fail without the columns",
    needs: [
      { kind: "column", table: "bms_board_game_pass_plans", name: "publish_to_chat" },
      { kind: "column", table: "bms_board_game_offers", name: "publish_to_chat" },
    ],
  },
  {
    file: "10.115__bms_queue_board_media.sql",
    impact: "The branch queue-board media settings page fails (the call screen itself falls back to no media)",
    needs: [
      { kind: "table", name: "bms_queue_board_media" },
      { kind: "column", table: "bms_locations", name: "queue_board_media_enabled" },
      { kind: "column", table: "bms_locations", name: "queue_board_default_file_id" },
      { kind: "column", table: "bms_locations", name: "queue_board_media_interval_seconds" },
      { kind: "column", table: "bms_locations", name: "queue_board_media_transition" },
      { kind: "column", table: "bms_locations", name: "queue_board_media_version" },
    ],
  },
  {
    file: "10.90__bms_customer_display_background.sql",
    impact: "Every store profile read selects the customer-display background: shop settings and POS customer display fail",
    needs: [
      { kind: "column", table: "bms_store_profile", name: "customer_display_background_url" },
    ],
  },
  {
    file: "10.81__bms_barcode_master_cache.sql",
    impact: "Every store profile read selects the barcode contribution switch; barcode lookup reads the shared cache",
    needs: [
      { kind: "table", name: "bms_master_barcodes" },
      { kind: "column", table: "bms_store_profile", name: "barcode_master_contribution_enabled" },
    ],
  },
  {
    file: "10.80__bms_starter_reference_master.sql",
    impact: "Starter category/unit setup and national emergency numbers fail to load",
    needs: [
      { kind: "table", name: "bms_master_category_templates" },
      { kind: "table", name: "bms_master_archetype_units" },
      { kind: "table", name: "bms_master_emergency_numbers" },
      { kind: "table", name: "bms_category_template_applications" },
    ],
  },
  {
    file: "10.79__bms_tax_reference_master.sql",
    impact: "Tax document type, VAT rate and buyer type lists fail to load",
    needs: [
      { kind: "table", name: "bms_master_tax_document_types" },
      { kind: "table", name: "bms_master_vat_rates" },
      { kind: "table", name: "bms_master_tax_buyer_types" },
    ],
  },
  {
    file: "10.78__bms_shipping_master_data.sql",
    impact: "Creating or listing shipments writes and reads carrier master snapshots and fails without the columns",
    needs: [
      { kind: "table", name: "bms_master_carriers" },
      { kind: "table", name: "bms_master_th_shipping_zones" },
      { kind: "table", name: "bms_shipping_zone_overrides" },
      { kind: "column", table: "bms_shipments", name: "carrier_name" },
      { kind: "column", table: "bms_shipments", name: "tracking_url" },
      { kind: "column", table: "bms_shipments", name: "tracking_no_warning" },
    ],
  },
  {
    file: "10.72__bms_menu_profit_allocations.sql",
    impact: "Restaurant menu profit allocations cannot be read or saved",
    needs: [
      { kind: "table", name: "bms_menu_profit_allocations" },
    ],
  },
  {
    file: "10.71__bms_branch_prices_and_promotion_schedule.sql",
    impact: "Every branch price read, POS scan and checkout reads branch prices: selling fails without the table",
    needs: [
      { kind: "table", name: "bms_branch_prices" },
    ],
  },
  {
    file: "10.68__bms_price_plan_publications.sql",
    impact: "Publishing a restaurant price plan or bundle fails because its publication record cannot be stored",
    needs: [
      { kind: "table", name: "bms_price_plan_publications" },
    ],
  },
  {
    file: "10.67__bms_inventory_valuation.sql",
    impact: "Every stock movement except reserve/release updates inventory valuation in the same transaction: sales, receipts and returns roll back",
    needs: [
      { kind: "table", name: "bms_inventory_values" },
      { kind: "table", name: "bms_inventory_value_entries" },
      { kind: "table", name: "bms_inventory_value_openings" },
    ],
  },
  {
    file: "10.60__bms_tax_document_controls.sql",
    impact: "Voiding or returning a POS bill checks tax adjustment documents, and tax invoices write buyer/print snapshots: both fail",
    needs: [
      { kind: "table", name: "bms_tax_document_actions" },
      { kind: "table", name: "bms_tax_period_snapshots" },
      { kind: "column", table: "bms_tax_documents", name: "buyer_vat_registered" },
      { kind: "column", table: "bms_tax_documents", name: "print_snapshot" },
      { kind: "column", table: "bms_tax_documents", name: "adjustment_kind" },
    ],
  },
  {
    file: "10.58__bms_tax_request_email_outbox.sql",
    impact: "Issuing a requested tax invoice commits its email outbox row in the same transaction and fails without the table",
    needs: [
      { kind: "table", name: "bms_tax_request_emails" },
    ],
  },
  {
    file: "10.57__bms_app_download_settings.sql",
    impact: "The homepage and settings cannot read the published app download links",
    needs: [
      { kind: "table", name: "bms_app_download_settings" },
    ],
  },
  {
    file: "10.45__bms_pharmacy_guidance_templates.sql",
    impact: "Pharmacist-approved guidance cannot be edited or matched for customer questions",
    needs: [
      { kind: "table", name: "bms_pharmacy_guidance_templates" },
    ],
  },
  {
    file: "10.39__bms_tax_request_submission_limits.sql",
    impact: "Receipt-QR tax invoice requests fail because submission limits and deadlines cannot be recorded",
    needs: [
      { kind: "table", name: "bms_tax_request_submissions" },
      { kind: "column", table: "bms_tax_invoice_requests", name: "submission_count" },
      { kind: "column", table: "bms_tax_invoice_requests", name: "request_deadline" },
    ],
  },
  {
    file: "10.38__bms_cloud_tax_invoice_requests.sql",
    impact: "Customers cannot request a full tax invoice from the receipt QR and staff cannot list requests",
    needs: [
      { kind: "table", name: "bms_tax_invoice_requests" },
    ],
  },
  {
    file: "10.37__bms_supplier_vat_adjustments.sql",
    impact: "Every expense document insert writes received date and adjustment reference columns and fails without them",
    needs: [
      { kind: "column", table: "bms_expense_documents", name: "received_date" },
      { kind: "column", table: "bms_expense_documents", name: "reference_document_no" },
      { kind: "column", table: "bms_expense_documents", name: "adjustment_reason" },
    ],
  },
  {
    file: "10.36__bms_retail_local_installation_registry.sql",
    impact: "The platform Retail Local installation registry fails to load",
    needs: [
      { kind: "table", name: "bms_retail_local_installation_registry" },
    ],
  },
  {
    file: "10.35__bms_retail_local_activation_retry.sql",
    impact: "Retrying a Retail Local activation cannot match the original redemption request",
    needs: [
      { kind: "column", table: "bms_retail_local_license_bootstrap_tokens", name: "redemption_request_id" },
    ],
  },
  {
    file: "10.31__bms_installer_reports.sql",
    impact: "Installer reports cannot be received or listed",
    needs: [
      { kind: "table", name: "bms_installer_reports" },
    ],
  },
  {
    file: "10.27__bms_retail_local_release_trial_lock.sql",
    impact: "Release listing, homepage downloads and update checks read the release access level and fail without the column",
    needs: [
      { kind: "column", table: "bms_retail_local_release_assets", name: "access_level" },
    ],
  },
  {
    file: "10.26__bms_sample_data_lifecycle.sql",
    impact: "Sample data cannot be created, listed or removed by its ledger",
    needs: [
      { kind: "table", name: "bms_sample_runs" },
      { kind: "table", name: "bms_sample_records" },
    ],
  },
  {
    file: "10.24__bms_tax_document_seller_snapshot.sql",
    impact: "Issuing any receipt or tax invoice inserts the seller snapshot and fails without the columns",
    needs: [
      { kind: "column", table: "bms_tax_documents", name: "seller_name" },
      { kind: "column", table: "bms_tax_documents", name: "seller_tax_id" },
      { kind: "column", table: "bms_tax_documents", name: "seller_branch_code" },
      { kind: "column", table: "bms_tax_documents", name: "seller_address" },
      { kind: "column", table: "bms_tax_documents", name: "seller_phone" },
    ],
  },
  {
    file: "10.22__bms_social_auth_settings.sql",
    impact: "The login page and settings cannot read which social login providers are enabled",
    needs: [
      { kind: "table", name: "bms_social_auth_settings" },
      { kind: "table", name: "bms_social_auth_setting_events" },
    ],
  },
  {
    file: "10.21__bms_delivery_provider_settings.sql",
    impact: "Delivery provider settings cannot be read or saved",
    needs: [
      { kind: "table", name: "bms_delivery_provider_settings" },
      { kind: "table", name: "bms_delivery_provider_setting_events" },
    ],
  },
  {
    file: "10.20__bms_retail_local_release_package_types.sql",
    impact: "Release listing and downloads read the package type and fail without the column",
    needs: [
      { kind: "column", table: "bms_retail_local_release_assets", name: "package_type" },
    ],
  },
  {
    file: "10.19__bms_retail_local_release_assets.sql",
    impact: "Every /api/files read checks release assets: product images, slips and uploads fail to open without the table",
    needs: [
      { kind: "table", name: "bms_retail_local_release_assets" },
    ],
  },
  {
    file: "10.18__bms_retail_local_activation_and_followup.sql",
    impact: "Retail Local activation and trial follow-ups fail without bootstrap tokens and event identity",
    needs: [
      { kind: "table", name: "bms_retail_local_license_bootstrap_tokens" },
      { kind: "table", name: "bms_retail_local_trial_followups" },
      { kind: "column", table: "bms_retail_local_license_commercial_events", name: "operation_id" },
      { kind: "column", table: "bms_retail_local_license_commercial_events", name: "details" },
    ],
  },
  {
    file: "10.17__bms_retail_local_trial_lifecycle.sql",
    impact: "The Retail Local licence pages read trial and commercial status and fail without the columns",
    needs: [
      { kind: "table", name: "bms_retail_local_license_commercial_events" },
      { kind: "column", table: "bms_retail_local_licenses", name: "license_type" },
      { kind: "column", table: "bms_retail_local_licenses", name: "commercial_status" },
      { kind: "column", table: "bms_retail_local_licenses", name: "trial_started_at" },
      { kind: "column", table: "bms_retail_local_licenses", name: "trial_expires_at" },
      { kind: "column", table: "bms_retail_local_licenses", name: "converted_at" },
      { kind: "column", table: "bms_retail_local_licenses", name: "commercial_updated_at" },
      { kind: "column", table: "bms_retail_local_licenses", name: "commercial_updated_by" },
    ],
  },
  {
    file: "10.16__bms_retail_local_license_control_plane.sql",
    impact: "The Retail Local licence control plane fails to load",
    needs: [
      { kind: "table", name: "bms_retail_local_licenses" },
      { kind: "table", name: "bms_retail_local_license_tokens" },
      { kind: "table", name: "bms_retail_local_license_installations" },
      { kind: "table", name: "bms_retail_local_license_events" },
      { kind: "table", name: "bms_retail_local_license_reviews" },
    ],
  },
  {
    file: "10.12__bms_delivery_platform_foundation.sql",
    impact: "Every /api/files read checks delivery dispute evidence, and Action Center and voids read delivery orders: images, Action Center and delivery work fail without these tables",
    needs: [
      { kind: "table", name: "bms_delivery_integrations" },
      { kind: "table", name: "bms_delivery_location_mappings" },
      { kind: "table", name: "bms_delivery_menu_mappings" },
      { kind: "table", name: "bms_delivery_orders" },
      { kind: "table", name: "bms_delivery_order_lines" },
      { kind: "table", name: "bms_delivery_order_modifiers" },
      { kind: "table", name: "bms_delivery_events" },
      { kind: "table", name: "bms_delivery_commands" },
      { kind: "table", name: "bms_delivery_intake_controls" },
      { kind: "table", name: "bms_delivery_order_events" },
      { kind: "table", name: "bms_delivery_handoffs" },
      { kind: "table", name: "bms_delivery_settlements" },
      { kind: "table", name: "bms_delivery_settlement_lines" },
      { kind: "table", name: "bms_delivery_adjustments" },
      { kind: "table", name: "bms_delivery_disputes" },
      { kind: "table", name: "bms_delivery_dispute_evidence" },
    ],
  },
  {
    file: "10.11__bms_expense_documents.sql",
    impact: "Expense documents and supplier create/edit read and write tax identity columns and fail without them",
    needs: [
      { kind: "table", name: "bms_expense_documents" },
      { kind: "column", table: "bms_suppliers", name: "tax_id" },
      { kind: "column", table: "bms_suppliers", name: "branch_code" },
      { kind: "column", table: "bms_suppliers", name: "address" },
      { kind: "column", table: "bms_suppliers", name: "entity_type" },
      { kind: "column", table: "bms_expense_documents", name: "request_hash" },
    ],
  },
  {
    file: "9.97__bms_sale_cost_report_foundation.sql",
    impact: "Every order line insert writes the cost snapshot: no channel can create a sale without the columns",
    needs: [
      { kind: "column", table: "bms_order_items", name: "cost_amount_snapshot" },
      { kind: "column", table: "bms_order_items", name: "cost_snapshot_source" },
    ],
  },
];

/**
 * ไฟล์ที่ตั้งใจไม่ตรวจ — ต้องมีเหตุผลว่าทำไมฐานที่ยังไม่มีไฟล์นี้ยังขายของได้ตามปกติ
 * migration ตั้งแต่ 9.94 ที่สร้างตารางหรือเพิ่มคอลัมน์ ต้องอยู่ใน MIGRATIONS หรือที่นี่อย่างใดอย่างหนึ่ง
 * (`schema-readiness-coverage-contract` บังคับ) เพราะไม่มีบันทึกว่า production มีไฟล์ใดหลัง 9.93
 */
export const READINESS_EXEMPTIONS: Record<string, string> = {
  "10.186__bms_realtime_payment_branch.sql":
    "Replaces one trigger function: without it payments are still taken, only the live refresh for reservation deposits and board-game passes is missing",
  "10.185__bms_deposit_shift_web_orders.sql":
    "Fills existing rows only and is run again after the deploy; new deposits already store their shift through 10.183",
  "10.182__bms_order_status_email_held_index.sql":
    "One index: the list of unsent order emails reads the same rows without it, only slower",
  "10.84__bms_master_data_phase8_corrections.sql":
    "Corrects 10.83, which is exempt too: only the UK/GB country code and overlapping AI cost rates change",
  "10.139__bms_retail_local_release_identity.sql":
    "Hides existing installer rows, so it waits for the owner's approval; reads and sales work without it, only mismatched installer rows stay listed",
  "10.85__bms_store_reference_issue_sync.sql":
    "Only a trigger that keeps the platform reference-issue list in step with store settings; no sale or setting depends on it",
  "10.41__bms_cross_sku_promotions.sql":
    "POS and order pricing read gift columns through to_jsonb, and saving a gift promotion checks the columns first",
  "10.42__bms_board_game_library_images.sql":
    "Library reads use to_jsonb and image upload checks the column first",
  "10.46__bms_emergency_facilities.sql":
    "The emergency reply catches a missing table and answers with the fixed national numbers, so it must never hold back a deploy; only the settings card needs the table",
  "10.70__bms_variant_price_promotions.sql":
    "Pricing treats a missing sales_surface as all surfaces, and only surface-specific promotions write it",
  "10.73__bms_freemium_phase_one.sql":
    "planPolicy.ts treats missing scheduled allowance columns as no pending change",
  "10.74__bms_feature_access.sql":
    "entitlements.ts reads the policy version through to_jsonb and falls back to the legacy policy",
  "10.75__bms_capacity_and_package_metrics.sql":
    "entitlements.ts treats missing limits as unlimited and package metrics check to_regclass; capacity limits are not enforced until it is applied",
  "10.83__bms_platform_reference_settings.sql":
    "storeProfile.ts reads the codes through to_jsonb and falls back to the seeded catalogue; only platform reference settings need it",
  "10.8__bms_tax_document_thai_issue_date.sql":
    "Only creates a one-off backup table that no code reads",
  "10.15__bms_retail_local_installation.sql":
    "bms_local_installation is read only by the Retail Local profile, whose own migration runner applies every file in order",
  "10.102__bms_growth_and_annual_pricing.sql":
    "price_yearly is read through SELECT * with a zero fallback",
  "10.110__bms_bank_reconciliation.sql":
    "Bank reconciliation is off by default and every path calls requireBankReconciliationEnabled() before touching a table; check these tables by hand before enabling the flag",
  "10.135__bms_product_technical_specs.sql":
    "Only the technical-specification page needs it: productTechnicalSpecs.ts answers 42P01 as \"not configured\" for reads and customer answers",
  "10.141__bms_clinic_outpatient_pilot.sql":
    "Clinic technical pilot answers 404 unless the tenant is listed in BMS_CLINIC_PILOT_TENANTS",
  "10.142__bms_clinic_reschedule_idempotency.sql":
    "Clinic technical pilot answers 404 unless the tenant is listed in BMS_CLINIC_PILOT_TENANTS",
  "10.143__bms_clinic_emergency_access_revocation.sql":
    "Clinic technical pilot answers 404 unless the tenant is listed in BMS_CLINIC_PILOT_TENANTS",
  "10.144__bms_restaurant_kiosk_ordering.sql":
    "Restaurant Kiosk assisted pilot; shared check and order reads probe the schema first",
  "10.146__bms_restaurant_kiosk_desktop_devices.sql":
    "Restaurant Kiosk assisted pilot; used only by Kiosk devices",
  "10.147__bms_kiosk_desktop_releases.sql":
    "Kiosk Desktop releases are used only by the Kiosk release pages",
  "10.148__bms_restaurant_kiosk_accepted_order.sql":
    "Restaurant Kiosk assisted pilot; read only on Kiosk request paths",
  "10.149__bms_restaurant_kiosk_item_trace.sql":
    "Shared order list and check reads call to_regclass/to_regprocedure before using item origins",
  "10.151__bms_restaurant_kiosk_attract_media.sql":
    "Kiosk attract media reads answer 42P01 with an empty list",
  "10.152__bms_restaurant_staff_item_origin.sql":
    "Order entry and staff/QR item origins are written only after a to_regclass check",
  "10.153__bms_restaurant_kiosk_payment_confirmation.sql":
    "Restaurant Kiosk assisted pilot; read only when confirming a Kiosk payment",
  "10.154__bms_retail_kiosk_pilot.sql":
    "Food/beverage Kiosk assisted pilot; pos.ts touches it only when a sale carries a Kiosk submission",
  "10.155__bms_restaurant_kiosk_physical_device_attribution.sql":
    "Restaurant Kiosk assisted pilot; read only on Kiosk request paths",
  "10.156__bms_restaurant_kiosk_request_fingerprint_and_qr_gate.sql":
    "Restaurant Kiosk assisted pilot; read only on Kiosk request paths",
  "10.164__bms_ai_request_history.sql":
    "AI request history writes are best effort and never fail the AI reply; only the history page needs the table",
};

/** เรนเดอร์ตัวตรวจเป็น SQL ล้วน — ไม่ต่อฐาน ไม่ต้องมี env */
export function renderReadinessSql(): string {
  const lit = (value: string | null) => (value == null ? "NULL" : `'${value.replace(/'/g, "''")}'`);
  const rows: string[] = [];
  for (const migration of MIGRATIONS) {
    for (const need of migration.needs) {
      const target = need.kind === "table" || need.kind === "function" ? need.name : need.table;
      const member = need.kind === "table" ? null : need.kind === "function" ? need.args : need.name;
      rows.push(`    (${lit(migration.file)}, ${lit(need.kind)}, ${lit(target)}, ${lit(member)}, `
        + `${lit(migration.impact)}, ${lit("contains" in need ? need.contains : null)})`);
    }
  }
  return `-- สร้างจาก scripts/check-schema-readiness.mts --sql — อย่าแก้ไฟล์นี้ด้วยมือ
-- บนเซิร์ฟเวอร์:  docker compose ... exec -T postgres psql -U <user> -d <db> < readiness.sql
CREATE TEMP TABLE bms_schema_readiness AS
WITH required(migration, kind, tbl, col, impact, expected) AS (VALUES
${rows.join(",\n")}
)
SELECT r.*,
       CASE WHEN r.kind = 'table' THEN to_regclass('public.' || r.tbl) IS NOT NULL
            WHEN r.kind = 'constraint' THEN to_regclass('public.' || r.tbl) IS NULL
                 OR EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conrelid=to_regclass('public.' || r.tbl)
                            AND c.conname=r.col AND c.contype='c' AND c.convalidated
                            AND position(r.expected in pg_get_constraintdef(c.oid))>0)
            WHEN r.kind = 'policy' THEN to_regclass('public.' || r.tbl) IS NULL
                 OR EXISTS (SELECT 1 FROM pg_policies p
                             WHERE p.schemaname='public' AND p.tablename=r.tbl AND p.policyname=r.col
                               AND position(r.expected in p.qual)>0 AND position(r.expected in p.with_check)>0)
            WHEN r.kind = 'function' THEN
                 EXISTS (SELECT 1 FROM pg_proc f JOIN pg_roles app ON app.rolname='bms_app'
                          WHERE f.oid=to_regprocedure('public.' || r.tbl || '(' || r.col || ')')
                            AND has_function_privilege(app.oid, f.oid, 'EXECUTE'))
            -- คอลัมน์ของตารางที่ยังไม่มี ไม่ต้องรายงานซ้ำ — แถวของตารางรายงานไปแล้ว
            ELSE to_regclass('public.' || r.tbl) IS NULL
                 OR EXISTS (SELECT 1 FROM information_schema.columns c
                             WHERE c.table_schema = 'public' AND c.table_name = r.tbl
                               AND c.column_name = r.col)
       END AS ok
  FROM required r;

SELECT migration AS "ไฟล์ที่ยังไม่ได้รัน",
       CASE WHEN kind = 'table' THEN 'ไม่มีตาราง ' || tbl
            WHEN kind = 'constraint' THEN 'Constraint missing or incompatible: ' || tbl || '.' || col
            WHEN kind = 'policy' THEN 'policy ไม่ใช่รุ่นที่ต้องใช้: ' || tbl || '.' || col
            WHEN kind = 'function' THEN 'ไม่มีฟังก์ชัน หรือ bms_app เรียกไม่ได้: ' || tbl || '(' || col || ')'
            ELSE 'ไม่มีคอลัมน์ ' || tbl || '.' || col END AS "ของที่ขาด",
       impact AS "ผลถ้าไม่รัน"
  FROM bms_schema_readiness WHERE NOT ok ORDER BY migration, tbl, col;

SELECT CASE WHEN count(*) = 0
            THEN 'ครบ — อาการ 500 ที่เจอไม่ได้มาจาก migration ที่ขาด ให้ไปดูสาเหตุอื่น'
            ELSE 'ขาด ' || count(DISTINCT migration) || ' ไฟล์ — รันตามลำดับเลข: '
                 || string_agg(DISTINCT 'db/migrations/' || migration, ', ')
       END AS "สรุป"
  FROM bms_schema_readiness WHERE NOT ok;`;
}
