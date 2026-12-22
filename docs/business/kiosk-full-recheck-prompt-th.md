# Prompt: recheck ระบบ Kiosk ทั้งหมดแบบครบ flow (code → test → fix → retest)

คัดลอกข้อความในกล่องด้านล่างไปใช้กับ coding agent ที่ทำงานใน BMS repository ได้ทันที
ขอบเขตกว้างกว่า [kiosk-shell-recheck-prompt-th.md](kiosk-shell-recheck-prompt-th.md) (ซึ่งตรวจเฉพาะ
Desktop/Android shell): prompt นี้ครอบคลุม **ทุกพื้นผิวของ Kiosk** ตั้งแต่ admin ออก URL, จอลูกค้า, POS
รับคำขอ, ครัว, ชำระเงิน, ใบเสร็จ, trace/รายงาน, installer, สื่อจอพัก, Mobile และหน้าเรียนรู้
ผลลัพธ์คือ source/test/docs ที่แก้แล้วบน branch แยก **ไม่ใช่** การรับรองว่าพร้อมใช้กับลูกค้าจริง

```text
ทำงานใน BMS repository เพื่อ recheck ระบบ Kiosk ทั้งหมดแบบครบทุก flow ทุกจุดที่พบว่าหลุด (code ขาด,
logic ผิด, test ไม่มี/ไม่ครอบคลุม, docs ไม่ตรง code) ให้แก้เลย แล้ววน
"เขียน test ที่ล้มก่อน → fix → รัน test แคบ → รัน test กว้าง → retest flow" ซ้ำจนครบทุก flow ใน
ตาราง flow ด้านล่าง ไม่จำกัดเวลา ห้ามหยุดเพียงเพราะเจอข้อแรกแล้วแก้เสร็จ ให้หยุดเมื่อเกณฑ์ส่งงาน
(ข้อ 7) ครบเท่านั้น

ข้อห้ามเด็ดขาด: ห้าม deploy production, ห้าม apply migration กับฐานที่ไม่ใช่ throwaway, ห้าม publish
installer/APK, ห้ามเปิด flag/QR self-checkout, ห้ามเปิดใช้กับลูกค้าจริง, ห้าม merge PR, ห้ามใช้ pnpm,
ห้าม `git push` เปล่า ๆ ครั้งแรก (ใช้ `git push -u origin <branch>`), ห้ามลบ/เขียนทับงานที่ยังไม่
commit ของผู้ใช้, ห้าม log หรือ commit URL token, device credential, PIN, hash, ข้อมูลลูกค้า หรือ env ลับ

──────────────── 0. เตรียมงาน ────────────────
0.1 อ่านก่อนแตะโค้ด: AGENTS.md (รวมไฟล์ย่อย), CLAUDE.md, CLAUDE.local.md,
    docs/agent-invariants.md หัวข้อ authentication/tenancy, POS and tax, Restaurant POS (dine-in)
    รวมย่อหน้า kiosk `10.144`–`10.156`, Food and beverage counter Kiosk, Realtime, frontend, migrations;
    docs/business/pos.md, order-origin.md, restaurant-kiosk-pilot-checklist.md,
    retail-kiosk-pilot-checklist.md, android-kiosk-self-checkout-design-th.md,
    android-kiosk-install-runbook-th.md, docs/ui/learning-center.md, scripts/README.md,
    apps/kiosk-desktop/README.md, apps/kiosk-android/README.md
0.2 `git status` + `git branch --show-current` บันทึกไฟล์ dirty ที่มีอยู่ (ห้ามแตะ) แล้วสร้าง branch
    `codex/kiosk-full-recheck-<YYYYMMDD>` จาก `origin/develop` ล่าสุด และรัน `npm ci` ใน apps/web,
    apps/kiosk-desktop, apps/mobile (node_modules เก่าทำ typecheck ล้มหลอก)
0.3 สร้าง ledger `docs/architecture/kiosk-recheck-<YYYY-MM-DD>.md` ตั้งแต่ต้น เขียนตาราง flow
    (ข้อ 2) พร้อมคอลัมน์สถานะ `TODO / IN-PROGRESS / FIXED / VERIFIED / BLOCKED(เหตุผล)` และอัปเดต
    ทุกครั้งที่จบหนึ่งรอบ เพื่อให้งานต่อได้แม้ context ถูกสรุป — ก่อนเริ่มรอบใหม่ทุกครั้งให้อ่าน ledger นี้ก่อน
0.4 commit ทีละ fix (หรือสำรองไฟล์) ก่อนทดลอง mutate ทุกครั้ง (กับดักข้อ 11 ใน CLAUDE.local.md)

──────────────── 1. ทำแผนที่ระบบ (inventory) ────────────────
ไล่ `git ls-files | grep -i kiosk` และ grep คำว่า kiosk ใน scripts/, apps/mobile, apps/web/lib/bms/graphql
แล้วจัดทุกไฟล์เข้าพื้นผิวต่อไปนี้ ไฟล์ใดไม่มีเจ้าของหรือไม่มี test ที่อ้างถึง = จุดหลุดที่ต้องบันทึก
- Restaurant Kiosk service: apps/web/lib/bms/restaurantKiosk*.ts (Edge, RequestBody, Review, Payment,
  PaymentPolicy, SelfCheckoutPolicy, Readiness, TenantRead, Trace, TraceView, Attribution, Devices,
  Attract, AttractBytes) · lib/pos/kioskHandoff.ts · lib/kioskAttract.ts
- Food/beverage Kiosk service: lib/bms/retailKiosk.ts, retailKioskDevices.ts, retailKioskPolicy.ts,
  retailKioskSaleLink.ts
- จอลูกค้า: app/(kiosk)/kiosk/[token]/*, app/(kiosk)/retail-kiosk/[token]/*
- Public/device API: app/api/bms/restaurant-kiosk/[token]/**, restaurant-kiosk-device(s),
  retail-kiosk/[token], retail-kiosk-device(s), restaurant-kiosk-attract/**
- POS API + panel: app/api/pos/restaurant/kiosk, app/api/pos/retail-kiosk,
  components/pos/RestaurantKioskPanel.tsx, RetailKioskPanel.tsx
- Admin: app/(admin)/admin/retail-kiosk, admin/reports/KioskAttributionCard.tsx,
  components/admin/RestaurantKiosk{Devices,Trace,Attract}.tsx, RetailKioskDevices.tsx,
  KioskDesktopInstall.tsx, kioskAdminResponse.ts, kioskInstallerFile.ts, restaurant-kiosk-trace,
  reports/kiosk-attribution, retail-kiosk-admin
- Desktop installer release: lib/bms/kioskDesktopRelease{s,Policy}.ts, kioskDesktopSignature.ts,
  app/api/admin/kiosk-desktop-releases/**, app/api/bms/kiosk-desktop-releases/**,
  pages/api/admin/kiosk-desktop-releases-upload.ts, .github/workflows/kiosk-desktop-windows.yml
- Shell: apps/kiosk-desktop/** และ apps/kiosk-android/** (รายละเอียดตาม
  docs/business/kiosk-shell-recheck-prompt-th.md ข้อ 3–6 ให้ทำครบด้วย)
- Mobile: apps/mobile/src/screens/operations/RestaurantKioskMobilePanel.tsx + device GraphQL ที่เรียก
  service เดียวกัน + schema.graphql
- หน้าเรียนรู้: app/learn/Kiosk*.tsx, lib/learning/kiosk*.ts, kioskThaiAudio.json, /admin/manual,
  lib/bms/assistantKnowledge + scripts/ai-eval/work-assistant-question-corpus.mts
- Migration: db/migrations/10.144–10.156 (ยกเว้น 10.152 ที่เป็น staff item origin แต่เกี่ยวกับ trace)
- Test/smoke: scripts/*kiosk* ทั้งหมด + order-kiosk-source-contract, restaurant-pos-db-contract,
  restaurant-kitchen-snapshot-contract, inventory-tenant-scope-contract, realtime-domain-coverage-contract,
  learning-center-*, admin-navigation-contract, mobile-graphql-contract, check-regression-inventory,
  scripts/release-feature-registry.json

──────────────── 2. ตาราง flow ที่ต้องไล่ให้ครบ (เขียนลง ledger) ────────────────
แต่ละ flow ต้องไล่จาก UI → route/resolver → service → SQL/migration → test ที่พิสูจน์ แล้วตอบให้ได้ว่า
"ขั้นนี้มี code ไหม / ถูกตาม invariant ไหม / มี test ที่ล้มได้จริงถ้า logic ผิดไหม / docs ตรงไหม"

R. Restaurant Kiosk (archetype restaurant)
 R1 ออก/หมุน/ปิด URL ที่ paired POS (token แสดงครั้งเดียว, hash ใน DB) → URL เก่าได้ 410 และจอล้าง guest;
    rotate/disable ทำให้ PENDING หมดอายุทันที
 R2 ลงทะเบียนอุปกรณ์หลายเครื่องต่อสาขา (10.146/10.150): credential ครั้งเดียว, ตั้ง/เปลี่ยน PIN,
    revoke เฉพาะเครื่อง, bind ตรวจ credential + PIN revision + สาขาของ URL พร้อมกัน, error code แยกกัน
 R3 จอลูกค้า: เมนูเฉพาะ RESTAURANT_POS ที่สาขาเปิด, หมวดจาก bms_products.category จริง, รูป primary +
    fallback, ราคาเริ่มต้นจาก size ที่ขายได้ตาม stock policy, รายละเอียด/option ดึงจาก server,
    ยอดรวมเป็น estimate, เลือก DINE_IN/TAKEAWAY, no-referrer, ไทย/อังกฤษ
 R4 ส่งคำขอ: ต้องมีกะ POS OPEN ในสาขา (ตรวจใน tenant tx + branch lock), idempotent,
    fingerprint 10.156 (ปฏิเสธ payload ต่าง key เดียว ทั้ง early replay และ insert-conflict),
    ราคาเปลี่ยนต้องให้ลูกค้ายืนยัน, rate limit Redis (Redis ล่ม = 503 ไม่ fallback IP),
    device attribution 10.155 เฉพาะ credential ที่ verify แล้ว
 R5 guest polling สถานะ: no-store, หมดอายุ 24 ชม., ไม่แสดงเลขคิว/ใบเสร็จ, PENDING หมดอายุ 30 นาที
 R6 ปิดกะสุดท้าย = หยุดรับคำขอใหม่เท่านั้น (ไม่ revoke/ไม่แตะ PENDING/ไม่ reset expiry);
    POS แสดง pending count จาก server, ค่าหาย/ผิดรูป = unknown ห้ามโชว์ 0
 R7 POS รับคำขอ (Web/Desktop /pos/restaurant และ Mobile panel): PIN + pos.sell + กะ OPEN + branch scope,
    quote fingerprint เทียบใน tx เดียวกับ check/reservation/kitchen round, DINE_IN ผูก version/table/
    opened_at ของ check ที่ล็อก, TAKEAWAY เปิด check ไม่มีโต๊ะ, accept ทั้งก้อนหรือ reject ทั้งก้อน,
    10.148 freeze order id, 10.149 check-item id ราย line, audit ใน tx เดียวกัน, กดซ้ำ/พร้อมกัน
 R8 ครัว/KDS ได้ round ตามปกติหลัง accept เท่านั้น
 R9 ชำระเงินผ่าน recordPosSale() + ใบเสร็จ + คิวรับของ (เลขคิวมาจาก POS ไม่ใช่ request code)
 R10 manager trace (restaurant-kiosk-trace): proposal → check → order ปัจจุบันหลัง split/merge →
    payment/receipt/pickup; PAID เฉพาะเมื่อทุก line มีหลักฐานและ order completed + payment confirmed;
    legacy/ยกเลิก/คืนบางส่วน = ต้องตรวจที่ POS; อ่านล้มต้องบอกให้ตรวจที่ POS
 R11 รายงาน attribution: ตรวจ report.view + สาขาที่อนุญาตทุก aggregate รวม all-branch, เวลาแต่ละตัวชี้วัด
    ถูกฐาน, mixed bill ไม่แบ่ง VAT/ส่วนลด, return/void แยกตาม voided_at, legacy = unknown
 R12 สื่อจอพัก 10.151: อัปโหลด 1–3 รูป private → draft → publish + schedule → เสิร์ฟผ่าน URL ที่ bind,
    UUID ผิด 400 / ไม่พบหรือคนละ tenant 404 / นอก scope 403, แสดงหลัง 60 วิเฉพาะจอว่าง,
    แตะครั้งแรกปิด overlay โดยไม่เลือกเมนู, idle reset 120 วิ แยกกัน, วิดีโอยังปิด
 R13 Self-checkout QR 10.156: preference ค่าเริ่มต้น false และ **ต้องไม่มี writer/adapter ใดเปิดได้**;
    restaurantKioskSelfCheckoutPolicy เป็น pure guard เท่านั้น — ตรวจว่าไม่มีทางรั่วไปเป็น flow จ่ายเงิน

F. Food/beverage counter pickup (archetype food_beverage, TAKEAWAY เท่านั้น)
 F1 /admin/retail-kiosk: retail.kiosk.manage + branch access, ออก/หมุน URL, device, opt-in SKU
    (ต้อง RETAIL_POS + opt-in ราย branch)
 F2 /retail-kiosk/[token]: เมนู/ราคา server-derived, ส่ง proposal idempotent มีขอบเขต, poll PENDING/
    ACCEPTED จนจบ
 F3 retail /pos RetailKioskPanel: cashier PIN + pos.sell + กะ OPEN, quote fingerprint เปลี่ยน = ต้อง
    ยืนยัน fingerprint ใหม่นั้น, เปลี่ยนอีก = review ใหม่
 F4 ขายผ่าน recordPosSale() ด้วย stable proposal key, finalize ตรวจ line ตรงกันแล้ว link order_id +
    audit ใน tx เดียว; rejected/expired/failed ไม่ใช่ยอดขาย; ห้ามอนุมานยอด kiosk จาก channel
 F5 ห้ามขยาย requireRestaurantTenant()/restaurant check/KDS มาใช้กับ food_beverage และกลับกัน

S. Shell (Desktop + Android) — ทำครบตาม kiosk-shell-recheck-prompt-th.md ข้อ 3–8:
 pairing, URL/origin policy, secure storage (Linux basic_text ปฏิเสธ), guest ไม่มี preload/IPC/
 POS token, recovery gate หลัง cold start/process death/renderer crash/reload/uncertain POST
 ทั้งสอง workflow, idle mask 120 วิ Android, LAN printer ทดสอบได้แค่หน้า synthetic

D. Desktop installer release 10.147: platform admin อัปโหลด draft → verify Authenticode thumbprint
 กับ BMS_KIOSK_APPROVED_SIGNER_THUMBPRINTS (unset/ผิดรูป/ถอด signer = บล็อก, Linux publish fail closed)
 → grant → ร้านดาวน์โหลดด้วย admin session + restaurant.floor.manage + branch scope → server ตรวจ
 checksum ก่อน stream; draft/hidden/unsigned/corrupt ห้ามดาวน์โหลด

M. Mobile Restaurant Ops: อ่าน proposal ของสาขาผ่าน device GraphQL, review/accept/reject ผ่าน service
 เดียวกัน, PIN + pos.sell + cashier branch + กะ OPEN ทุก mutation, idempotencyKey, ไม่รับ tenant/
 location/device/shift จาก caller, เปิดได้เฉพาะ check ที่ link อยู่, polling 10 วิ

L. หน้าเรียนรู้และคู่มือ: /learn/kiosk 8 บทเรียน + Flow 11 ขั้นต้องตรงลำดับ proposal → staff accept →
 ครัว → POS ชำระ; ป้ายเสียงตรงกับไฟล์ที่ publish จริง (manifest ว่าง = device speech); request code
 ไม่ใช่เลขคิว; /admin/manual และ assistant catalog ระบุสถานะ pilot/BETA ตามจริง; ทุกคำถามที่เกี่ยวกับ
 kiosk มีใน corpus และ entry ที่ต้องขึ้นอันดับแรก

X. Cross-cutting ที่ต้องตรวจทุก flow
 - tenant/branch derive จาก server เท่านั้น, RLS 10.145 (อ่าน submission ต้องอยู่ใน tenant tx —
   bare pool query = ได้ 0 แถว ต้องไม่ถูกตีความว่า "ไม่มีคำขอ")
 - ทุก route ใต้ /api ยืนยันตัวเอง (authorizeAdminRoute / device Bearer + x-scope: pos / public +
   rateLimit) ตาม inventory-tenant-scope-contract และ pos-route-guard-contract
 - ไม่มี token/PIN/credential/hash/โน้ตลูกค้าใน log, audit, revision snapshot, admin list response
 - ตารางที่ lib/bms เขียนถูกจัดใน realtime-domain-coverage-contract; trigger emit เฉพาะ scalar ที่อนุญาต
 - คอลัมน์ที่ createOrderInTx() เขียนทุกบิลอยู่ใน scripts/schemaReadiness.mts + schema-readiness.sql
 - GraphQL เปลี่ยน = npm run schema:export ใน change เดียวกัน
 - workflow ใหม่อยู่ใน release-feature-registry.json, test/smoke ใหม่อยู่ใน regression inventory
 - pg Date → toISOString(), pg DATE cast ::text, error message ภาษาไทย/อังกฤษสำหรับ operator

──────────────── 3. วิธีวนแก้ (ทำทีละจุดหลุด) ────────────────
สำหรับแต่ละจุดที่พบ:
 a) เขียนลง ledger: flow id, อาการ, ไฟล์:บรรทัด, invariant ที่ละเมิด, ความรุนแรง
    (money/stock/tenant leak > recovery/security > UX > docs)
 b) เขียน regression test ที่ "ล้ม" กับโค้ดปัจจุบันก่อน (pure contract ถ้าทำได้, DB contract ถ้าเป็น SQL/
    transaction, browser smoke ถ้าเป็น UI) — ถ้าทำให้ล้มไม่ได้ ให้พิสูจน์ด้วย mutation ว่า test จับได้จริง
    (test ที่สแกนซอร์สต้องตัดคอมเมนต์ก่อนและ assert ว่า anchor หาเจอ)
 c) แก้ที่ apps/web/lib/bms/*.ts (business logic) ส่วน REST/GraphQL/shell เป็น adapter บาง ๆ เท่านั้น
    ห้ามย้าย logic ลง shell หรือเรียก adapter จาก adapter
 d) รัน test แคบจนเขียว → รันกลุ่ม kiosk ทั้งหมด → typecheck → (จบชุดใหญ่) npm run gate
 e) retest flow นั้นจริงตั้งแต่ต้นจนจบ (browser/integration) แล้วจึงเปลี่ยนสถานะเป็น VERIFIED
 f) commit แยกต่อจุด ข้อความบอก flow id + สาเหตุ + test ที่เพิ่ม; ถ้าต้องมี migration ใหม่
    ตรวจเลขว่างด้วย `ls db/migrations | sort -V | tail` และ
    `ls db/migrations/*.sql | sed 's#.*/##' | grep -oE '^[0-9]+\.[0-9]+' | sort | uniq -d` (ต้องว่าง)
    เขียนให้รันซ้ำได้ มี RLS + GRANT และบันทึกลำดับ apply ใน CLAUDE.local.md § ก่อน production
 หลังแก้ครบทุกจุดในรอบ ให้เริ่มไล่ตาราง flow ใหม่ทั้งหมดอีกรอบ (fix อาจทำให้ flow อื่นพัง)
 หยุดวนได้เมื่อรอบล่าสุดไม่พบจุดหลุดใหม่ที่แก้ได้จาก source

──────────────── 4. คำสั่งที่ต้องรันจริง (บันทึก exit code + จำนวน test) ────────────────
Web:
 - ที่ root ของ repo: node scripts/run-contract-tests.mjs pure kiosk (และ filter อื่นที่เกี่ยวในข้อ 1 เช่น
   restaurant-pos, order-kiosk, inventory-tenant-scope, pos-route-guard, realtime-domain-coverage,
   learning-center, mobile-graphql) — filter ที่ไม่ตรงไฟล์ใดได้ exit 2 ให้แก้ filter
 - cd apps/web: npm run typecheck · npm run release:features:check · npm run regression:inventory
 - npm run gate ก่อนส่งงาน (อ่าน .test-output/*.run.txt — ไม่มีบรรทัด exit= แปลว่ายังไม่จบ ห้ามอ่านว่าเขียว)
DB (เฉพาะฐาน throwaway ที่ restore จาก dump เช่น clone ของ bms_recheck_1123 บน :5433; ห้ามสร้างฐาน
 จาก migration ตามลำดับเลข; ตรวจ POSTGRES_HOST/POSTGRES_DB ก่อนรันทุกครั้ง):
 - apply 10.144–10.156 บนฐานนั้นด้วย psql -1 ทีละไฟล์ แล้วรัน
   node scripts/run-contract-tests.mjs db kiosk และ db restaurant-pos, db order-kiosk
 - รัน db/checks/schema-readiness.sql กับฐานนั้น
Browser smoke (dev server `next dev --webpack` บน host ไม่ใช่ container ที่ชี้ production GraphQL):
 - scripts/restaurant-kiosk-browser-smoke.mjs, restaurant-kiosk-pos-browser-smoke.mjs,
   restaurant-kiosk-admin-browser-smoke.mjs, restaurant-kiosk-attract-browser-smoke.mjs,
   restaurant-kiosk-desktop-browser-smoke.mjs, retail-kiosk-browser-smoke.mjs,
   learning-center-browser-smoke.mjs, android-kiosk-manual-browser-smoke.mjs
   (ตั้ง BMS_SMOKE_URL ให้ชี้ dev server ของเครื่อง)
 - ดูภาพจริง desktop + mobile viewport, ไทย + อังกฤษ, กรณี error/overflow/ข้อความยาว
Desktop (cd apps/kiosk-desktop): npm run lint · npm test · npm run test:integration · npm run test:smoke
Android (ที่ root ใช้ wrapper ของ apps/mobile):
 ./apps/mobile/android/gradlew -p apps/kiosk-android :app:testDebugUnitTest :app:lintDebug :app:assembleDebug :app:assembleDebugAndroidTest
 (Windows: & .\apps\mobile\android\gradlew.bat -p .\apps\kiosk-android <task เดียวกัน>)
 ; :app:connectedDebugAndroidTest เฉพาะ emulator/device ทิ้งได้ — ไม่มีให้เขียนว่า
 "ไม่ได้รัน" ห้ามอ้างว่า build test APK เท่ากับรัน instrumented test
Mobile (cd apps/mobile): npm run typecheck + jest ของ __tests__/RestaurantKioskMobilePanel.test.tsx
 + pure mobile-graphql-contract; แก้ SDL แล้ว cd apps/web && npm run schema:export
ถ้าคำสั่งใดรันไม่ได้เพราะสภาพแวดล้อม (ไม่มี Redis, Docker, Android SDK, ฐาน dump) ให้บันทึกเหตุผลใน
ledger เป็น BLOCKED พร้อมคำสั่งที่ต้องรันต่อ ห้ามข้ามแบบเงียบ ๆ และห้ามเขียนว่าผ่าน

──────────────── 5. อัปเดตเอกสารให้ตรง code ────────────────
แก้เฉพาะส่วนที่ behavior เปลี่ยนหรือที่พบว่าไม่ตรง: docs/agent-invariants.md, docs/business/pos.md,
order-origin.md, pilot checklists ทั้งสอง, README ของ shell, install/recovery runbook,
docs/architecture/{database,api,system}.md, CLAUDE.md area index, docs/status-log.md,
/admin/manual, assistantKnowledge + corpus, /learn/kiosk — ระบุสถานะ source pilot / assisted pilot /
No-Go ตามจริง ห้ามเขียนว่าพร้อม production

──────────────── 6. ส่งงาน ────────────────
- push branch ด้วย `git push -u origin codex/kiosk-full-recheck-<YYYYMMDD>` และเปิด PR เข้า develop
  (ห้าม merge เอง)
- ledger สรุปเป็นตาราง: flow id · สภาพก่อน · สาเหตุและไฟล์ · วิธีแก้ · test ที่เพิ่ม · คำสั่ง/exit code/
  จำนวน test ที่รันจริง · สถานะ (VERIFIED/BLOCKED) · ความเสี่ยงคงเหลือ
- ระบุ migration ใหม่ (ถ้ามี) และลำดับ apply, สิ่งที่ไม่ได้รันพร้อมเหตุผล, Go/No-Go ต่อพื้นผิว

──────────────── 7. เกณฑ์ส่งงาน (ต้องครบทุกข้อ) ────────────────
1) ทุกแถวในตาราง flow (R1–R13, F1–F5, S, D, M, L, X) เป็น VERIFIED หรือ BLOCKED ที่มีเหตุผลชัดว่าเป็น
   ข้อจำกัดนอก source (ฮาร์ดแวร์, provider, ฐาน production, การลงชื่อของคน)
2) รอบไล่ flow ล่าสุดไม่พบจุดหลุดใหม่ที่แก้ได้จาก source
3) npm run gate เขียวจริง, ชุด kiosk ของ Desktop/Android ที่มีสภาพแวดล้อมให้รันเขียวจริง,
   DB suite เขียวบนฐาน throwaway (หรือ BLOCKED พร้อมเหตุผล)
4) ไม่มี business logic ใน shell, ไม่มีทางข้าม review/recovery gate, ไม่มี credential leak,
   ไม่มีทาง Kiosk สร้าง sale/receipt/payment/queue number เอง, QR self-checkout ยังปิด
สถานะลูกค้าจริงยังเป็น No-Go จนกว่า restored DB, POS/ใบเสร็จ/เครื่องพิมพ์จริง, จอ/MDM หรือ Desktop
OS lockdown, field recovery และผู้รับผิดชอบตาม pilot checklist จะลงชื่อครบ
```

ผล recheck แต่ละรอบให้บันทึกใน ledger `docs/architecture/kiosk-recheck-<YYYY-MM-DD>.md` แยกจาก prompt นี้
