# Prompt: เก็บงานที่ยังหลุดหลังรอบ release blockers 2026-12-22 (code → test → fix → retest)

คัดลอกข้อความในกล่องด้านล่างไปใช้กับ coding agent ที่ทำงานใน BMS repository ได้ทันที

- **ที่มา:** recheck branch `codex/release-blockers-20261222` @ `2cb813442` เมื่อ 2026-12-22 โดยอ่าน source, migration
  และเอกสาร · รอบนี้ไม่ได้ต่อฐานข้อมูล ข้อที่ต้องพิสูจน์บนฐานเขียนกำกับไว้แล้ว
- **ผลลัพธ์ที่ต้องการ:** source, test และเอกสารที่แก้แล้วบน branch
- **ไม่ใช่:** การรับรองว่า production พร้อม หรือว่า migration ถูก apply แล้ว
- **รอบก่อนหน้า:** [prompt เดิม](release-blockers-fix-prompt-th.md) ·
  [ledger](../architecture/release-blockers-recheck-2026-12-22.md)

```text
ทำงานใน BMS repository เพื่อปิดของที่ยังหลุดหลังรอบ release blockers 2026-12-22 ให้ครบทุกข้อด้านล่าง
วนรอบ "ยืนยันว่ายังเป็นจริง → เขียน/หา test ที่แดงก่อน → แก้ที่ต้นเหตุ → test แคบ → test กว้าง → อัปเดต ledger"
ไม่จำกัดเวลา ทำข้อแรกเสร็จแล้วทำข้อถัดไปต่อเอง ไม่ต้องหยุดถามระหว่างทาง
หยุดเมื่อครบเกณฑ์ส่งงาน (ข้อ 9) ข้อที่ติดปัจจัยภายนอกให้บันทึก BLOCKED(เหตุผล) แล้วทำข้ออื่นต่อ

จำนวนและรายชื่อไฟล์เป็นของ commit 2cb813442 ให้ตรวจซ้ำกับโค้ดปัจจุบันก่อนแก้ทุกข้อ
ถ้าข้อใดแก้ไปแล้วหรือเอกสารนี้เข้าใจผิด ให้บันทึกหลักฐานใน ledger แล้วข้าม

════════ ข้อห้าม ════════
- ห้าม deploy และห้ามต่อฐาน production แม้แค่อ่าน
- ห้าม apply migration หรือเขียนข้อมูลกับฐานที่ไม่ใช่ throwaway
- ห้ามเปิด feature flag, ส่งอีเมล/LINE/SMS/Slack จริง หรือเรียก payment/e-Tax/carrier provider จริง
- ห้าม merge PR, ห้าม publish installer/APK, ห้ามใช้ pnpm
- push หรือเปิด PR เฉพาะเมื่อเจ้าของสั่ง และครั้งแรกใช้ `git push -u origin <branch>`
- ห้ามทำให้ gate เขียวด้วยการลบ/skip test, ผ่อน assertion หรือเพิ่ม allowlist โดยไม่มีเหตุผลเขียนกำกับ
- ห้ามแก้เนื้อ SQL ของ migration เดิม ถ้าต้องเปลี่ยน schema ให้สร้างไฟล์ใหม่
- ห้ามลบหรือเขียนทับงานที่ยังไม่ commit ของผู้ใช้ และห้ามแตะ container/volume/stash ที่ไม่ได้สร้างเอง
- ห้าม log/commit token, PIN, รหัสผ่าน, cookie, ข้อมูลลูกค้า หรือค่า env ลับ

════════ 0. เตรียมงาน ════════
0.1 อ่าน AGENTS.md, CLAUDE.md, CLAUDE.local.md, scripts/README.md, docs/architecture/logging-and-triage.md,
    docs/architecture/scheduler.md, docs/architecture/realtime-test-database.md และ ledger รอบก่อน
0.2 ดู `git status` จดไฟล์ dirty · ถ้า codex/release-blockers-20261222 ยังไม่ merge ให้ทำต่อบน branch นั้น
    ถ้า merge แล้วให้แตก branch ใหม่จาก origin/develop
0.3 เพิ่มหัวข้อ "รอบติดตาม" ใน ledger เดิม หนึ่งแถวต่อหนึ่งข้อย่อย:
    ข้อ | หลักฐานก่อนแก้ | สิ่งที่แก้ | test ที่พิสูจน์ | สถานะ
    สถานะ: TODO / IN-PROGRESS / FIXED / VERIFIED / NOT-A-BUG(หลักฐาน) / BLOCKED(เหตุผล)
0.4 เตรียม Postgres throwaway ใน container และ port ของตัวเอง สร้าง schema ครบด้วย
    apps/web/scripts/retail-local-migrate.mjs (รันจาก apps/web) โดยตั้ง BMS_DEPLOYMENT_MODE=retail-local,
    BMS_DB_INIT_FILE=../../db/init.sql, BMS_MIGRATIONS_DIR=../../db/migrations · ลบ container นี้เมื่อจบ
    test DB หลายไฟล์บังคับชื่อฐานและ flag *_DISPOSABLE_DB ดูตารางใน scripts/README.md

════════ 1. งานลบข้อมูลที่เพิ่งถูกตั้งเวลา ยังไม่อยู่ในแผน rollout (P0 ก่อน deploy) ════════
หลักฐาน:
- commit 51348cbed เพิ่ม POST /api/bms/support-diagnostics/purge-expired เข้า jobs.json และ bms-cron.yml (วันละครั้ง)
- purgeExpiredSupportBundles(100) ลบไฟล์จริงของ bundle ที่ SENT และเลย expires_at (ค่าเริ่มต้น 90 วัน) รอบละไม่เกิน 100
- purgeExpiredInstallerReports() DELETE แถว bms_installer_reports ที่หมดอายุ รอบละไม่เกิน 1000
- เดิมไม่มีตัวเรียกอัตโนมัติฝั่ง Cloud รอบแรกหลัง deploy จึงลบของค้างย้อนหลัง และตาราง "ย้อนกลับไม่ได้" ใน ledger ไม่ได้บอกไว้
- expireStaleAssessments() ปิดเคสยาทุกเคสที่เลย expires_at เป็น CLOSED · ตอนนี้ไม่ทำอะไรเพราะ PHARMACY_INTAKE_ENABLED ปิด
  แต่รอบแรกหลังเปิด flag จะปิดเคสค้างทั้งหมดในครั้งเดียว
ให้ทำ:
1.1 เพิ่มทั้งสองงานในตาราง "ย้อนกลับไม่ได้" ของ ledger และใน docs/architecture/scheduler.md
1.2 เพิ่ม SELECT แบบอ่านอย่างเดียวในขั้นตรวจก่อน deploy: จำนวนและวันที่เก่าสุดของ
    - bms_support_bundles WHERE status='SENT' AND file_id IS NOT NULL AND expires_at <= now()
    - bms_installer_reports WHERE expires_at <= now()
    - bms_pharmacy_assessments ที่เงื่อนไขตรงกับ expireStaleAssessments()
1.3 เขียนวิธีเลื่อนการลบถ้าเจ้าของต้องการเก็บไว้ก่อน โดยไม่ปิด scheduler ทั้งตัว · ถ้าต้องมี env ให้ค่าเริ่มต้นคงพฤติกรรมปัจจุบัน
    และบันทึก skipped ลงประวัติงาน
1.4 test DB: ของยังไม่หมดอายุต้องไม่ถูกแตะ, ของหมดอายุถูกลบครั้งเดียว, รันซ้ำได้ผล 0, และสอง worker พร้อมกันไม่ลบซ้ำ
    ถ้ามี test ครอบอยู่แล้วให้อ้างชื่อ test แทนการเขียนใหม่

════════ 2. schema-readiness มองไม่เห็น policy และ function (P0 ก่อน deploy) ════════
หลักฐาน:
- scripts/schemaReadiness.mts รู้จัก need แค่ table, column, constraint ไฟล์ที่สร้างแค่ policy หรือ function จึงไม่อยู่ทั้งใน
  MIGRATIONS และ READINESS_EXEMPTIONS และ coverage contract ก็ไม่ฟ้อง
- ผลคือฐานที่ข้าม 10.176 (ปิด RLS แบบ fail closed ของโอน/นับ/เติมสต็อก) ยังได้ readiness เขียว
- กลุ่มเดียวกัน: 10.145 (policy ของ Kiosk), 10.118 (bms_set_own_inbox_availability ที่ lib/bms/inbox.ts เรียก),
  10.47, 10.84, 10.85, 10.86, 10.111
ให้ทำ:
2.1 เพิ่ม need แบบ policy (เทียบเนื้อ expression จาก pg_policies ไม่ใช่แค่ชื่อ เพราะ policy เดิมใช้ชื่อเดียวกัน)
    และแบบ function (ชื่อ + ชนิด argument และสิทธิ์ EXECUTE ของ bms_app)
2.2 ประกาศไฟล์ข้างต้นที่โค้ดปัจจุบันพึ่งพา ที่เหลือใส่ READINESS_EXEMPTIONS พร้อมเหตุผลจริง
2.3 ขยาย coverage contract ให้ไฟล์ใหม่ที่สร้าง policy/function ต้องถูกจัดประเภท และ regenerate db/checks/schema-readiness.sql
2.4 พิสูจน์บนฐาน throwaway: ฐานครบ = เขียว · ใส่ policy เก่าของโอนสต็อกกลับ = แดงและระบุ 10.176 · ลบ function = แดง
2.5 ไฟล์ที่เปลี่ยนแค่ข้อมูล (เช่น 10.114, 10.121, 10.139, 10.140, 10.159, 10.161) ตรวจด้วยวิธีนี้ไม่ได้ ให้เขียนรายการนี้
    พร้อม SELECT ตรวจทีละไฟล์ไว้ในแผน rollout

════════ 3. CI ไม่มี test ฐานข้อมูล (P1) ════════
หลักฐาน:
- .github/workflows/gate.yml ไม่มีขั้น DB · บั๊ก "บันทึกแผนเปิดร้านไม่ได้ทุกครั้ง" (FOR UPDATE บนตารางที่ bms_app ไม่มี UPDATE)
  จึง merge เข้า develop ได้ทั้งที่ gate เขียว
- รอบก่อนรัน DB contract ผ่าน 141 จาก 142 ไฟล์บนฐานที่สร้างจากศูนย์ จึงทำใน CI ได้โดยไม่ต้องใช้ dump
ให้ทำ:
3.1 เพิ่ม job DB แยกจาก job gate: Postgres ชั่วคราวเวอร์ชันเดียวกับ compose, สร้าง schema ด้วย runner ในข้อ 0.4,
    seed ร้านสังเคราะห์, รัน `db` ครบทุกไฟล์ตามฐานที่แต่ละไฟล์ต้องการ · ไม่ใช้ secret และไม่ต่อออกนอก
3.2 freemium-restored ต้องใช้สำเนาฐานจริง ให้ข้ามโดยระบุชื่อและเหตุผลใน output ห้ามข้ามเงียบ ๆ
3.3 วิธีรันในเครื่องต้องเป็นคำสั่งเดียวกับ CI และเขียนใน scripts/README.md
3.4 พิสูจน์ว่าจับได้จริง: ใส่ FOR UPDATE เดิมกลับใน restaurantLaunchPlans.ts แล้ว job ต้องแดง จากนั้นคืนโค้ด
3.5 จับเวลาขั้น browser:pr ทั้ง 90 ไฟล์บน runner จริง เทียบกับ timeout-minutes: 100 · รอบก่อนไม่ได้วัด
    ถ้าเหลือไม่ถึง 25% ให้แบ่ง shard ห้ามตัด smoke ออก · ยังไม่มีสิทธิ์ push = BLOCKED(รอเจ้าของสั่ง push)
หมายเหตุ: สแกนสิทธิ์ SELECT/INSERT/UPDATE/DELETE ของ bms_app ทั้ง lib, app, graphql แบบ static แล้ว ไม่พบบั๊กชนิดเดียวกันอีก
จุดที่เครื่องมือชี้ (platform.ts, devSeed.ts, supportDiagnostics.ts) ใช้ BEGIN ธรรมดา ไม่ได้สลับเป็น bms_app
ตัวสแกนมองไม่เห็น SQL ที่ประกอบแบบไดนามิก จึงใช้แทน job DB ไม่ได้

════════ 4. route ที่ตอบ 5xx เองโดยไม่ทิ้งร่องรอย (P1) ════════
หลักฐาน:
- docs/architecture/logging-and-triage.md เขียนว่า route ที่ตอบ 5xx จาก catch ของตัวเองเรียก reportRouteFailure() แต่ไม่จริงทั้งหมด:
  route-error-log-coverage-contract ตรวจเฉพาะ 15 ชื่อที่ระบุไว้
- สแกน route.ts 290 ไฟล์ พบ catch ที่ตอบ 5xx โดยไม่มี reportRouteFailure/throw/writeLog 32 จุด
  กลุ่ม A ผู้ใช้หรืออุปกรณ์เจอ: admin/kiosk-desktop-releases, auth/logout-admin, bms/inbox/upload,
    bms/kiosk-desktop-releases, bms/line/webhook/[tenantId], bms/products/upload, bms/restaurant-kiosk-device,
    bms/restaurant-kiosk-devices, bms/restaurant-kiosk-trace, bms/retail-kiosk-device, bms/retail-kiosk-devices,
    bms/store-profile/customer-display-background/upload, bms/store-profile/logo/upload, files/[id], pos/server-status
  กลุ่ม B cron (recordJobRun บันทึกความล้มเหลวให้แล้ว): ai/check-health, channels/check-health, followups/run,
    inventory-intelligence/maintain, loyalty/maintenance, orders/release-expired, pharmacy/assessments/expire-stale,
    reports/send-digest, shipping/sync-carriers, support-diagnostics/purge-expired, tax-invoice-requests/send-pending
  กลุ่ม C dev/fake (ปิดใน production)
- ในกลุ่มนี้มี 15 จุดที่ส่ง error.message ดิบกลับไป ที่ผู้ใช้ร้านเห็นได้คือ bms/inbox/upload และ bms/products/upload
ให้ทำ:
4.1 อ่านทีละจุด แยก "503 ที่ตั้งใจและรู้สาเหตุ" ออกจาก "exception ที่ถูกกลืน" · 503 ที่ตั้งใจและเกิดถี่ห้ามท่วม log
4.2 กลุ่ม A ที่กลืน exception: เรียก reportRouteFailure() และตอบข้อความทั่วไปที่แปลแล้ว โดย status และ shape เดิม
4.3 กลุ่ม B: ไม่ log ซ้ำกับ recordJobRun แต่เลิกตอบ message ดิบ และตรวจว่า scheduler ไม่ได้อ่านข้อความนั้น
4.4 เปลี่ยน contract จากรายชื่อ 15 ตัวเป็นการสแกนทุก route: catch ที่ตอบ 5xx ต้อง report, throw ต่อ หรือมีข้อยกเว้นพร้อมเหตุผล
    ตัดคอมเมนต์ก่อนสแกน และพิสูจน์ว่าแดงเมื่อถอด reportRouteFailure ออกหนึ่งจุด
4.5 แก้ประโยคใน logging-and-triage.md ให้ตรงกับพฤติกรรมจริง

════════ 5. Slack ไม่เตือนเมื่อ API route พัง (P1) ════════
หลักฐาน: isCritical() ใน apps/web/lib/log/alertSlackServer.ts รับ category graphql/network/chat/audio หรือ action บางแบบ
แต่ withRouteErrorLog/reportRouteFailure เขียน category "api" กับ action api.route.unhandled / api.route.failed
จึงไม่เข้าเงื่อนไข ทั้งที่ตั้ง SLACK_WEBHOOK_URL แล้ว · รายงานรายวันยังเห็น เพราะเลือกจาก level=error
ให้ทำ:
5.1 เพิ่มเฉพาะ action สองตัวนี้ ไม่ใช่ทั้ง category "api" และคงเกณฑ์จำนวนครั้งกับ dedupe เดิม
5.2 errorMessage ของ POS เป็น null โดยตั้งใจ ให้ตรวจว่า dedupe แยก route ได้ และข้อความ Slack ไม่มีข้อมูลลูกค้า
5.3 test ใน logger-contract: ต่ำกว่าเกณฑ์ไม่ส่ง, ถึงเกณฑ์ส่งครั้งเดียว, คนละ route ไม่กลบกัน · ใช้ webhook ปลอมเท่านั้น

════════ 6. ลบร้านทดสอบไม่ได้หลังใช้ฟีเจอร์ใหม่ (P2 ต้องพิสูจน์บนฐานก่อน) ════════
หลักฐาน (จากการอ่าน FK ยังไม่ได้รันจริง):
- deleteTenantRows() ใน apps/web/lib/bms/platform.ts ลบ users, bms_products, bms_customers, bms_orders ก่อน bms_tenants
- ตารางที่อ้าง parent เหล่านี้แบบ NO ACTION แต่ไม่อยู่ในลำดับลบ จะทำให้ลบทั้งร้านล้มด้วย FK error เช่น bms_payroll_*,
  bms_sales_quotations, bms_stock_counts, bms_store_credits, bms_tax_document_actions, bms_inventory_wastage,
  bms_fish_*, bms_factory_*, bms_clinic_*, bms_retail_kiosk*, bms_restaurant_kiosk*, bms_customer_return_*,
  bms_retention_campaigns, bms_restaurant_launch_*
- กระทบเฉพาะร้าน slug "test-" และ dev seeder ไม่กระทบร้านจริง
ให้ทำ:
6.1 ดึงรายการจริงจาก pg_constraint (contype='f', confdeltype IN ('a','r')) บนฐาน throwaway แล้วเทียบกับลำดับลบ
6.2 เขียน test DB ที่แดงก่อน: ร้าน test- ที่มีเงินเดือน ใบเสนอราคา นับสต็อก และ store credit แล้วลบร้าน
6.3 เพิ่มลำดับลบใน transaction เดิม ห้ามเปลี่ยน FK เป็น CASCADE และห้ามขยายให้ลบร้านที่ไม่ใช่ test- ได้
6.4 เพิ่ม contract ที่ฟ้องเมื่อมีตารางใหม่อ้าง parent เหล่านี้แบบไม่ cascade แต่ไม่อยู่ในลำดับลบ

════════ 7. เอกสารและหน้าจอที่ไม่ตรงความจริง (P2) ════════
7.1 docs/agent-invariants.md (carrier-tracking-sync) และ docs/architecture/api.md (sync-carriers) ยังเขียนว่า
    "ready but unscheduled" แต่งานนี้อยู่ใน jobs.json และ bms-cron.yml ทุก 15 นาทีแล้ว
7.2 docs/architecture/realtime-test-database.md เขียนว่าสร้างฐานเปล่าจาก migration ไม่ได้และ "ไม่มีทางลัด" ให้แก้เป็น:
    รันเรียงเลขด้วย psql ตรง ๆ ไม่ได้ แต่ retail-local-migrate.mjs ทำได้ เพราะข้าม 1.24 และแทรก 001 ให้
    ตรวจหน้า users/roles บนฐานที่สร้างด้วยวิธีนี้ก่อนเขียน · คงคำเตือนว่าฐานนี้ไม่มีข้อมูลจริงจึงใช้ซ้อม rollout แทน dump ไม่ได้
7.3 scripts/README.md ยังบอก 537 ไฟล์ (pure 419 + DB 118) นับด้วย --list วันนี้ได้ 647 (pure 505 + DB 142)
7.4 CLAUDE.local.md เป็นไฟล์ส่วนตัวที่ไม่อยู่ใน git: เสนอข้อความแก้ให้เจ้าของ ห้ามแก้เอง ·
    จำนวนไฟล์ test, หมายเหตุการสร้างฐาน และจุดที่บอกให้ query แค่ api.route.unhandled (ต้องดู api.route.failed ด้วย)
7.5 /admin/operations-schedule แสดง when, purpose, evidence เป็นข้อความอังกฤษตายตัวจาก operationsSchedule.ts แม้เลือกภาษาไทย
    ย้ายเข้า i18n ทั้ง th/en และให้ test ฟ้องเมื่องานใหม่ไม่มีคำแปล
7.6 เพิ่มลิงก์ prompt นี้ในแถว release blockers ของ Documentation map ใน CLAUDE.md

════════ 8. ตรวจแล้วไม่ต้องแก้ ════════
- ไฟล์ migration ตั้งแต่ 9.94 ที่มี BEGIN/COMMIT ในตัว ไม่มีคำสั่งค้างนอก transaction ใช้กับ `psql -1` ได้
  ต้องใส่ -v ON_ERROR_STOP=1 เสมอตามแผน rollout
- เมนูวางแผนเปิดร้านที่แสดงทุกประเภทธุรกิจ ใช้สิทธิ์ product.view + report.view ตรงกับ guide ของผู้ช่วย
- realtime/dispatch, jobs/etax, jobs/report-run, admin/queue/db ไม่ได้ตั้งเวลาโดยตั้งใจและมีเหตุผลกำกับ
- purgeExpiredSupportBundles ทำงานด้วยสิทธิ์เจ้าของฐาน จึงไม่ติดสิทธิ์ตาราง files

════════ 9. เกณฑ์ส่งงาน ════════
9.1 ทุกข้อย่อยมีสถานะ VERIFIED, NOT-A-BUG หรือ BLOCKED พร้อมหลักฐาน
9.2 test ใหม่ทุกตัวต้องแดงเมื่อใส่บั๊กกลับ และจดผลไว้
9.3 `npm run gate` จบในครั้งเดียวด้วย exit 0 (รอบก่อนถูกตัดกลางทางและรัน smoke ที่เหลือแยก จึงยังไม่มีหลักฐานข้อนี้)
    รันแบบ background และแนบบรรทัด exit= · DB contract ครบทุกไฟล์ที่รันได้
9.4 schema.graphql ไม่เปลี่ยนโดยไม่ตั้งใจ, เลข migration ไม่ซ้ำ, git diff --check สะอาด, ไม่มีไฟล์ CRLF/LF ปน
9.5 commit แยกตามข้อ ข้อความบอกสาเหตุและผล · ไม่ push จนกว่าเจ้าของสั่ง
9.6 รายงานปิดงานภาษาไทย: แก้อะไร, ผล test จริง, อะไรยังไม่ได้พิสูจน์, และเรื่องที่เจ้าของต้องตัดสินใจ

เรื่องที่เจ้าของต้องตัดสินใจ ห้าม agent เลือกเอง:
- จะเก็บ support bundle ที่หมดอายุแล้วไว้ก่อนหรือปล่อยให้ลบในรอบแรก
- ยืนยัน rollout 10.107 และ migration ที่ย้อนกลับไม่ได้ (10.106, 10.121, 10.139, 10.140, 10.159)
- dump สำหรับซ้อม rollout, ลิงก์รับเงินของหน้า /donate, และ branch salon-pos / pos-runtime-readiness
```
