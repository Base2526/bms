# Prompt: ปิดของที่หลุดจากการ recheck 2026-12-22 (code → test → fix → retest)

คัดลอกข้อความในกล่องด้านล่างไปใช้กับ coding agent ที่ทำงานใน BMS repository ได้ทันที

- **ที่มา:** ผลตรวจ `develop` @ `4e542075d` เมื่อ 2026-12-22 แบบอ่านอย่างเดียว ยังไม่ได้แก้อะไร
- **ผลลัพธ์ที่ต้องการ:** source, test และเอกสารที่แก้แล้วบน branch แยก
- **ไม่ใช่:** การรับรองว่า production พร้อม หรือว่า migration ถูก apply แล้ว

```text
ทำงานใน BMS repository เพื่อปิดของที่หลุดจากการ recheck วันที่ 2026-12-22 ให้ครบทุกข้อด้านล่าง
วนรอบ "ยืนยันว่ายังเป็นจริง → เขียน/หา test ที่แดงก่อน → แก้ที่ต้นเหตุ → test แคบ → test กว้าง → อัปเดต ledger"
ไม่จำกัดเวลา ทำได้เต็มที่ แก้ข้อแรกเสร็จแล้วให้ทำข้อถัดไปต่อเอง ไม่ต้องหยุดถามระหว่างทาง
หยุดเมื่อครบเกณฑ์ส่งงาน (ข้อ 9) เท่านั้น ข้อที่ติดปัจจัยภายนอกให้บันทึก BLOCKED(เหตุผล) แล้วทำข้ออื่นต่อ

เลขบรรทัดและจำนวนในเอกสารนี้เป็นของ commit 4e542075d ให้ตรวจซ้ำกับโค้ดปัจจุบันก่อนแก้ทุกข้อ
ถ้าข้อใดถูกแก้ไปแล้วหรือผมเข้าใจผิด ให้บันทึกหลักฐานใน ledger แล้วข้าม ห้ามแก้ตามเอกสารโดยไม่ตรวจ

════════ ข้อห้าม ════════
- ห้าม deploy และห้ามต่อฐาน production แม้แค่อ่าน
- ห้าม apply migration หรือเขียนข้อมูลกับฐานที่ไม่ใช่ throwaway
- ห้ามเปิด feature flag, ส่งอีเมล/LINE/SMS จริง หรือเรียก payment/e-Tax/carrier provider จริง
- ห้าม merge PR, ห้าม publish installer/APK, ห้ามใช้ pnpm
- push หรือเปิด PR เฉพาะเมื่อเจ้าของสั่ง และครั้งแรกใช้ `git push -u origin <branch>`
- ห้ามทำให้ gate เขียวด้วยการลบ/skip test, ผ่อน assertion หรือเพิ่ม allowlist โดยไม่มีเหตุผลเขียนกำกับ
- ห้ามแก้เนื้อ SQL ของ migration เดิม (เปลี่ยนชื่อไฟล์ได้เฉพาะตามข้อ 2.1)
- ห้ามลบหรือเขียนทับงานที่ยังไม่ commit ของผู้ใช้
- ห้าม log/commit token, PIN, รหัสผ่าน, cookie, ข้อมูลลูกค้า หรือค่า env ลับ

════════ 0. เตรียมงาน ════════
0.1 อ่าน AGENTS.md, CLAUDE.md, CLAUDE.local.md, scripts/README.md และหัวข้อที่เกี่ยวใน
    docs/agent-invariants.md (Authentication, POS and tax, Branch inventory, Realtime, Observability, i18n)
    กับ docs/architecture/audit-traceability.md § Verification and rollout
0.2 ดู `git status` และจดไฟล์ dirty ที่มีอยู่ แล้วสร้าง branch `codex/release-blockers-<YYYYMMDD>`
    จาก origin/develop ล่าสุด · รัน `npm ci` ในแพ็กเกจที่ lockfile เปลี่ยน
0.3 สร้าง ledger `docs/architecture/release-blockers-recheck-<YYYY-MM-DD>.md`
    หนึ่งแถวต่อหนึ่งข้อย่อย: ข้อ | หลักฐานก่อนแก้ | สิ่งที่แก้ | test ที่พิสูจน์ | สถานะ
    สถานะใช้ TODO / IN-PROGRESS / FIXED / VERIFIED / NOT-A-BUG(หลักฐาน) / BLOCKED(เหตุผล)
    อัปเดตทุกครั้งที่จบข้อ และอ่านก่อนเริ่มรอบใหม่หรือหลัง context ถูกสรุป
0.4 รัน baseline แล้วบันทึกผลก่อนแก้ ค่าที่ได้เมื่อ 2026-12-22:
    - release:features:check, regression:inventory, typecheck, production build = ผ่าน
    - web pure = 4,381 test, ผ่าน 4,366, ไม่ผ่าน 9
    - browser smoke กลุ่ม pr = 85/85
    - mobile Jest = 557/557, kiosk-desktop = 14/14, Go agent = ผ่าน
    - desktop = 197/202 บน Windows checkout และ 202/202 เมื่อไฟล์เป็น LF
0.5 commit ทีละเรื่องให้ review ได้ แยก readiness, migration, UI, cron และ docs ออกจากกัน

════════ 1. [P0] schema-readiness ไม่ครอบ migration ที่เส้นทางหลักใช้ ════════
ปัญหา: scripts/schemaReadiness.mts ไม่มีไฟล์ด้านล่าง ฐานที่ขาดไฟล์เหล่านี้จึงได้คำตอบว่า "พร้อม"
แล้วระบบล้มหลัง deploy (สรุปจากการอ่านโค้ด ยังไม่ได้พิสูจน์กับฐานจริง)

  10.119  bms_inventory_value_entries.fish_intake_line_id
          valueMovementInTx() ใส่คอลัมน์นี้ทุก movement ที่ไม่ใช่ RESERVE/RELEASE
          (inventoryValuation.ts:109 ถูกเรียกจาก movements.ts) → ขาย รับของ คืน โอน ปรับยอด ล้ม
  10.131  bms_audit_log.{actor_kind,actor_user_id,target_kind,source,request_id,event_key}
          และตาราง bms_security_events
          → insertAuditInTx() (audit.ts:38) ล้มพร้อมธุรกรรม และ login ที่สำเร็จบันทึก event ไม่ได้
  10.171  bms_pos_returns.request_hash, bms_pos_blind_returns.request_hash → คืนสินค้า/void ที่ POS
  10.172  bms_restock_subscriptions.consent_message_hash → สมัครแจ้งเตือนสินค้าเข้า
  10.173  bms_store_profile.storefront_theme_color → /shop, หน้าสินค้า, ตั้งค่าร้าน
          คอลัมน์แผนของ bms_retention_campaigns และตาราง bms_restaurant_launch_* 4 ตาราง
  10.175  bms_retention_campaigns.{audience_filter,issue_linked_coupon},
          bms_retention_campaign_recipients.coupon_issue_status
  10.117  publish_to_chat ของ bms_board_game_pass_plans และ bms_board_game_offers
  10.123  bms_operation_production.factory_bom_id และตาราง BOM
  10.124  bms_operation_production.factory_demand_id และ bms_factory_demands
  10.125  bms_operation_production.{machine_id,started_at,ended_at,rejected_qty,labor_minutes,energy_kwh}
          และ bms_factory_machines

1.1 ยืนยันทีละไฟล์ว่าโค้ดอ้างแบบไม่มีเงื่อนไขจริง (ไม่มี flag, to_regclass หรือจับ 42P01/42703)
1.2 เพิ่มรายการใน scripts/schemaReadiness.mts โดยเขียน `impact` เป็นอาการที่คนหน้าร้านเจอ
    แล้ว regenerate db/checks/schema-readiness.sql ด้วยตัว generator ห้ามแก้ .sql ด้วยมือ
1.3 ไล่ migration ตั้งแต่ 10.112 ถึงไฟล์ล่าสุดที่ยังไม่อยู่ในลิสต์ รวม 10.115, 10.122, 10.126, 10.127,
    10.133, 10.135, 10.138, 10.141–10.156, 10.162, 10.164, 10.169, 10.170 และ 10.174 แล้วตัดสินทีละไฟล์ว่า
    ต้องอยู่ในลิสต์ หรือไม่ต้องเพราะ optional/fail closed/กระทบหน้าเดียว และเขียนเหตุผลไว้ในคอมเมนต์ของลิสต์
    (ที่รู้แล้ว: 10.149 และ 10.152 ตรวจ to_regclass ก่อนใช้, 10.164 เขียนแบบ best effort)
1.4 แก้ต้นเหตุที่หลุดซ้ำ: schema-readiness-coverage-contract ตรวจเฉพาะคอลัมน์ที่ createOrderInTx() เขียน
    ขยายให้ครอบอย่างน้อย INSERT ของ valuation, insertAuditInTx, security event, POS return และ blind return
    และให้ migration ใหม่ที่เพิ่มคอลัมน์ในตารางเดิมต้องถูกประกาศ หรืออยู่ใน exemption ที่มีเหตุผล
    พิสูจน์ด้วย mutation: ถอด 10.119 ออกจากลิสต์แล้ว test ต้องแดง จากนั้นใส่คืน
1.5 แก้โน้ตที่ผิดใน CLAUDE.local.md ซึ่งบอกว่า 10.119 กระทบแค่หน้า fish-intake

════════ 2. [P0] ทำ gate ให้เขียว: ปัญหาจริง 5 เรื่อง ════════
2.1 เลข migration 10.170 ซ้ำสองไฟล์ (test: migration-order-contract)
    - 10.170__bms_inventory_restock_rls_fail_closed.sql
    - 10.170__bms_pos_pairing_codes.sql
    แนวทางที่แนะนำ: ย้ายไฟล์ RLS ไปเลขว่างถัดไป เพราะรันซ้ำได้ผลเดิม และมีที่อ้างถึงน้อยกว่า pairing มาก
    ตรวจเลขว่างจริงบน origin/develop และทุก branch ที่ยังเปิดก่อน (ตอนตรวจ เลขล่าสุดคือ 10.175)
    ตรวจว่า migration 10.171–10.175 ไม่พึ่ง policy จากไฟล์นี้
    แก้ที่อ้างถึงไฟล์ RLS: scripts/bms-pos-chat-inventory-recheck-contract.test.mts,
    docs/architecture/database.md, docs/agent-invariants.md,
    docs/business/restaurant-management-gaps-2026-12-21-th.md (อย่าแก้บรรทัดที่หมายถึง pairing)
    ฐานที่เคยรันไฟล์ชื่อเดิม: ทำตามแบบ audit 10.122/10.123 → 10.131/10.132 คือ runner ของ Retail Local
    จำ checksum เดิม (ทั้ง LF และ CRLF) เปลี่ยนชื่อแถวใน ledger และคง applied_at
    (ดูตัวอย่างและเพิ่ม test ใน scripts/retail-local-migration-checksum.test.mjs)
    พร้อม test กรณีฐานใหม่, ฐานที่รันชื่อเก่า และการรันซ้ำ · เขียนวิธีจัดการฐานที่ดูแลเองไว้ในเอกสาร
    test "a finished run leaves a file..." ใน contract-runner แดงตามเรื่องนี้ ต้องหายเอง ห้ามแก้ test นั้น

2.2 ข้อความที่ยังไม่ผ่าน i18n 4 จุด (test: admin-client-i18n-contract)
    - restaurant-planning/page.tsx:103 และ stock-models/RestaurantPricePlan.tsx:70 → WORKBOOK_EXPORT_FAILED
    - restaurant-planning/page.tsx:222 → UNKNOWN
    - retention-campaigns/page.tsx:142 → LINE
    ผู้ใช้ต้องเห็นข้อความไทย/อังกฤษที่อ่านรู้เรื่อง ไม่ใช่รหัส ใส่ key ทั้ง i18n/th.ts และ en.ts
    ชื่อแบรนด์ LINE เข้าข้อยกเว้นที่ test อนุญาตไว้ได้ แต่ต้องใส่แบบเจาะจงพร้อมเหตุผล

2.3 Alert 5 จุดใน restaurant-planning/page.tsx ปิดไม่ได้ (บรรทัด 146, 162, 202, 308, 343)
    (test: admin-navigation-contract) ทำตามแบบที่หน้าอื่นใช้
    เมื่อปิดแล้ว error ใหม่ต้องแสดงได้อีก และคำเตือนเรื่องสิทธิ์/ข้อมูลไม่ครบต้องไม่หายจนผู้ใช้เข้าใจผิด

2.4 เมนู /admin/restaurant-planning ถูกซ่อนตามประเภทร้าน (adminNavigation.ts:181)
    กฎของระบบคือประเภทร้านเปลี่ยนลำดับ ไม่เปลี่ยนสิ่งที่เข้าถึงได้
    แนวทางที่แนะนำ: ใช้เฉพาะสิทธิ์ product.view + report.view แบบเดียวกับ restaurant-templates
    ใส่ใน capabilityDriven ของ test ได้ก็ต่อเมื่อพิสูจน์ว่าหน้านี้ใช้กับร้านประเภทอื่นไม่ได้จริง
    ตรวจ guard ที่หน้าและ API ให้ตรงกับเมนู พร้อมคู่มือและ corpus ของผู้ช่วยพนักงาน

2.5 การเขียน 6 รายการยังไม่จัดประเภท realtime (test: realtime-domain-coverage-contract)
    bms_restaurant_launch_plans INSERT/UPDATE, _scenarios INSERT/UPDATE,
    _scenario_versions INSERT, _requests INSERT
    ถ้าหน้าจอ refetch หลังทุกคำสั่งและไม่มีเครื่องอื่นต้องรู้ทันที ให้จัดเป็นกลุ่ม back-office พร้อมเหตุผล
    แบบเดียวกับ PAYROLL_BACK_OFFICE ยืนยันการ refetch จากโค้ดหน้าเว็บก่อน ห้ามเพิ่ม trigger โดยไม่จำเป็น

════════ 3. [P1] test แดงเฉพาะ Windows เพราะ CRLF ════════
อาการ: web 3 ข้อ (pos-pairing-contract 1, retail-local-lan-gateway-contract 2) และ desktop 5 ข้อ
(fixture ใน apps/desktop/test/fixtures/lan-pin) ผ่านเมื่อไฟล์เป็น LF
3.1 เพิ่มกฎ eol=lf ใน .gitattributes ให้ fixture .pem และ pins.txt และไฟล์ deploy/Dockerfile/compose
    ที่ใช้ใน Linux container · ห้าม renormalize ทั้ง repo
3.2 test ที่อ่าน source ให้ normalize \r\n ก่อนเทียบ โดยไม่ลดความเข้มของ assertion
3.3 ถ้า code จริงอ่านค่า pin จากไฟล์หรือข้อความที่คนวาง ให้ตรวจว่ารับ \r ต่อท้ายอย่างปลอดภัย
    (ตัดช่องว่างรอบนอกได้ แต่ pin ที่ผิดรูปต้องยัง fail closed)
3.4 desktop test "packaged-source gate rejects stale renderer..." เคยล้มหนึ่งครั้งแล้วไม่เกิดซ้ำ
    รันซ้ำอย่างน้อย 10 รอบ ถ้าล้มอีกให้หาต้นเหตุ ถ้าไม่ล้มให้บันทึกจำนวนรอบ

════════ 4. [P1] งานตั้งเวลา ════════
4.1 route ที่พร้อมแต่ไม่มีตัวเรียกทั้งใน apps/web/scheduler/jobs.json และ .github/workflows/bms-cron.yml
    - /api/bms/support-diagnostics/purge-expired → เอกสารบอกให้ลบ bundle ที่หมดอายุ 90 วันทุกวัน
    - /api/bms/pharmacy/assessments/expire-stale → ตรวจพฤติกรรมเมื่อ feature flag ปิดก่อนตั้งเวลา
    - /api/bms/jobs/etax → ยังไม่มี provider จริง ตัดสินจากโค้ดว่าควรตั้งเวลาหรือคงไว้พร้อมเหตุผล
      ตอน ETAX_ENABLED ปิดต้องไม่ส่งอะไร และห้ามทำให้ดูเหมือนยื่นภาษีแล้ว
    เพิ่มทั้งสองที่ให้ตรงกัน และยืนยัน idempotency กับการรันซ้อน
    ไม่ต้องตั้ง /api/bms/realtime/dispatch เพราะมี in-process pump และ route นี้เป็นทางกู้คืน
4.2 หน้า operations-schedule (apps/web/lib/bms/operationsSchedule.ts)
    - ขาด 2 งาน: board-game/reservations/remind และ ai/history/purge-expired
    - ขึ้น "Ready but unscheduled" ผิดในงานที่ตั้งเวลาแล้ว: release-expired, loyalty-maintenance,
      channel-health, ai-health, followups, carrier-tracking-sync
    - แยกคำว่า "ตั้งเวลาใน repo" ออกจาก "รันจริงแล้ว" อย่าอ้างว่ารันจริงโดยไม่มีประวัติ
4.3 เพิ่ม contract test ให้ jobs.json, bms-cron.yml และ operationsSchedule.ts ตรงกัน
    route ที่ตั้งใจไม่ตั้งเวลาต้องอยู่ในรายการยกเว้นพร้อมเหตุผล

════════ 5. [P1] API ที่ไม่มีตัวบันทึก error กลาง ════════
16 จาก 290 route ไม่ใช้ withRouteErrorLog (นับซ้ำก่อนแก้):
  admin/installer-reports, admin/installer-reports/[id], admin/retail-local/backup-status,
  admin/retail-local/installations, admin/retail-local/local-license, admin/ui-journeys,
  admin/ui-journeys/[id], admin/ui-journeys/[id]/asset, auth/[...nextauth],
  bms/products/barcode-lookup, bms/retail-cart, bms/retail-local/installations,
  bms/retail-local/license-status, bms/tax-controls, bms/tax-invoice-request, bms/tax-invoice-requests
5.1 ครอบทุก route ที่ครอบได้ โดยคง status code, header, streaming และข้อความ error เดิม
5.2 auth/[...nextauth] ถ้าครอบแล้วกระทบ NextAuth ให้ยกเว้นพร้อมเหตุผล
5.3 log ต้องไม่มี token, เลขผู้เสียภาษี, อีเมล หรือ body ของลูกค้า
5.4 เพิ่ม contract test ให้ route ใหม่ต้องครอบ หรืออยู่ในรายการยกเว้น

════════ 6. [P1] browser smoke ของหน้าที่ยังไม่มี ════════
payroll, restaurant-templates, restaurant-planning, ai-history, ui-journeys
6.1 ใช้ fixture แบบเดียวกับ smoke กลุ่ม pr ตรวจไทย/อังกฤษที่ความกว้าง 1280 และ 390 px
6.2 ครอบ: ไม่มีสิทธิ์, ข้อมูลว่าง, โหลดล้มแล้วลองใหม่, งานหลักสำเร็จ, กดซ้ำ และไม่มี overflow แนวนอน
6.3 payroll เพิ่ม: คนยืนยันเวลาตัวเองไม่ได้, run ที่อนุมัติแล้วล็อก, แสดงชัดว่าเป็นค่าจ้างก่อนหัก
6.4 ลงทะเบียนใน browser catalog และ regression inventory

════════ 7. [P2] รายการย่อย ════════
7.1 semver ใน web และ ws (moderate): อัปเดตแบบไม่ข้าม major แล้วรัน test ของแพ็กเกจนั้น
7.2 mobile: image-size (high) และ css-what/react-native-svg (moderate)
    อ่าน docs/architecture/system-security-recheck-2026-12-15.md ก่อน ซึ่งบันทึกว่า image-size major ใหม่
    ทำ Metro พัง ห้าม override หรือ downgrade ตาม `npm audit fix --force`
    ถ้ายังไม่มีเวอร์ชันที่เข้ากันได้ ให้บันทึกความเสี่ยงและเงื่อนไขที่จะกลับมาแก้
7.3 /help ยังบอกตัวเองว่าเป็น mockup: เปลี่ยนเป็นหน้าช่วยเหลือที่ลิงก์ไปคู่มือและ /learn ที่มีจริง
    เอาคำว่า mockup ออก ไม่เพิ่มคำอ้างความสามารถใหม่ และรักษา SEO metadata
7.4 /donate มีลิงก์รับเงินที่ยังติด TODO (donate/page.tsx:70): ห้ามเดาหรือเปลี่ยนปลายทางเงินเอง
    บันทึกเป็น BLOCKED ให้เจ้าของยืนยันลิงก์
7.5 เอกสารที่ไม่ตรง
    - CLAUDE.md และ docs/status-log.md ไม่มี 10.164–10.169 และ 10.171–10.173
    - จุดที่ยังเขียนว่า "not committed" / "ยังไม่ merge" ของ 10.170, 10.174, 10.175 ทั้งที่อยู่ใน develop แล้ว
      รวม local-pos-server-lan.md, status-log.md, restaurant-management-gaps-2026-12-21-th.md, CLAUDE.local.md
    - CLAUDE.local.md: develop ล่าสุด, เลข migration ถัดไป, ลำดับ apply ของ 10.164–10.175 และ
      สถานะ origin/main (คุมให้ไม่เกิน ~250 บรรทัด)
    - docs/architecture/api.md หรือ database.md เมื่อข้อ 2.1/4/5 เปลี่ยนสิ่งที่เอกสารอธิบาย
    - เพิ่ม prompt นี้และ ledger ใหม่ใน Documentation map
    "merge แล้ว" ไม่เท่ากับ "apply/deploy production แล้ว" ห้ามเขียนปนกัน
7.6 ตรวจ branch origin/codex/salon-pos (1 commit) และ origin/codex/pos-runtime-readiness (2 commits)
    สรุปว่าเนื้อหายังจำเป็นหรือถูกแทนแล้ว ห้าม merge หรือลบ branch เอง

════════ 8. พิสูจน์กับฐาน throwaway ════════
8.1 ทำตาม docs/architecture/realtime-test-database.md · ใช้เฉพาะ dump ที่เจ้าของยืนยันว่าใช้ทดสอบได้
    ฐานใหม่สร้างจาก db/migrations ล้วนไม่ได้ เพราะตาราง roles มีสองนิยามที่ขัดกัน
8.2 ถ้ามีฐาน:
    - ก่อน apply ข้อ 1: readiness ต้องรายงานว่าขาด · หลัง apply: ต้องรายงานว่าพร้อม
    - apply migration ที่เปลี่ยนเลขซ้ำสองรอบโดยไม่ error และ policy ยัง fail closed
    - ขายเงินสด → ตัดสต็อก → คืนบางส่วน → void → login แล้วดู movement, valuation, audit, security event
    - รัน DB contract ที่เกี่ยว ทีละชุด: audit, valuation, stock, return, restock, campaign, payroll, pairing
      แล้วรัน DB suite ที่เหลือตามชื่อฐานและ flag ที่แต่ละชุดบังคับ
8.3 ถ้าไม่มีฐานหรือ dump ที่ใช้ได้: บันทึก BLOCKED(DB fixture) และเขียนคำสั่งที่ต้องรันต่อไว้ให้ครบ
    ห้ามใช้ผล pure test แทนหลักฐานฐานข้อมูล

════════ 9. เกณฑ์ส่งงาน ════════
[ ] ทุกข้อย่อยใน ledger เป็น VERIFIED, NOT-A-BUG หรือ BLOCKED พร้อมหลักฐาน ไม่มี TODO ค้าง
[ ] `cd apps/web && npm run gate` จบ exit 0 (รวม pure 0 fail, build และ browser smoke)
[ ] desktop, mobile, kiosk-desktop, ws และ Go agent ผ่านครบในแพ็กเกจที่ถูกแตะ บน Windows checkout ปกติ
[ ] test ใหม่ของข้อ 1.4, 4.3 และ 5.4 ผ่าน mutation check: ใส่ปัญหาเดิมกลับแล้วแดง คืนแล้วเขียว
[ ] schema-readiness.sql ตรงกับ generator และ schema.graphql ตรงกับ `npm run schema:export`
[ ] ไม่มีเลข migration ซ้ำ และไม่มีไฟล์ที่ build/export เปลี่ยนค้างใน git status
[ ] review diff ของตัวเองครบทุกไฟล์ โดยดู tenant, สิทธิ์, เงิน, สต็อก, audit และข้อมูลส่วนบุคคล

════════ 10. รายงานปิดงาน (ภาษาไทย) ════════
1) สรุปหนึ่งย่อหน้า: develop พร้อมถึงระดับไหน และอะไรยังกัน deploy
2) ตาราง: ข้อ | สถานะ | สิ่งที่แก้ | หลักฐาน
3) ผลทดสอบเป็นจำนวนจริง พร้อมชุดที่ไม่ได้รันและเหตุผล
4) แผน rollout: ลำดับ migration, SQL ตรวจแบบ SELECT/SHOW ก่อนและหลัง, จุด backup, วิธี rollback,
   service ที่ต้อง reload/restart และผลต่อ downtime แยกสิ่งที่ย้อนกลับไม่ได้ให้ชัด
   (10.106, 10.139 และ 10.140 เปลี่ยนหรือลบข้อมูลจริง)
5) สิ่งที่เจ้าของต้องตัดสินใจ เฉพาะข้อที่ agent ตัดสินแทนไม่ได้
```

## นอกขอบเขตของ prompt นี้

งานเหล่านี้ต้องรอสัญญา อุปกรณ์จริง หรือผู้อนุมัติ จึงไม่ควรให้ agent ปิดเอง
รายละเอียดอยู่ใน [feature-completion-plan.md](../feature-completion-plan.md)

- **สัญญา/API:** Shopee/Lazada, ส่งข้อความ TikTok, Flash/Kerry, GrabFood/LINE MAN, e-Tax provider
- **อุปกรณ์จริง:** เครื่องพิมพ์, ลิ้นชัก, iPad, แท็บเล็ต Android, Kiosk, LAN ในร้าน, signed installer
- **ผู้อนุมัติ:** เนื้อหาร้านยา, คลินิก, นโยบายภาษี, กฎค่าแรง, ราคา Retail Local
- **งานออกแบบแยก:** RLS รุ่นเก่าทั้งระบบ, การเพิกถอน token ผู้ใช้ทั่วไป, backup เข้ารหัสของ Linux offline,
  การส่งซ้ำอีเมลสถานะออร์เดอร์
