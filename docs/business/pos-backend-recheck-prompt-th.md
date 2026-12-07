# Prompt: recheck POS + backend ว่ายังหลุดตรงไหน แล้วแก้ให้ครบ (code → test → fix → retest)

คัดลอกข้อความในกล่องด้านล่างไปใช้กับ coding agent ที่ทำงานใน BMS repository ได้ทันที
ขอบเขตคือ **POS ทุก client (Web `/pos`, Desktop Electron, Mobile RN) และ backend ที่ POS พึ่ง**
(service ใน `apps/web/lib/bms`, REST `/api/pos/*` + `/api/bms/*`, GraphQL, SQL/RLS/migration, realtime,
Redis, cron, audit, tax) ส่วน Kiosk มี prompt แยกที่ [kiosk-full-recheck-prompt-th.md](kiosk-full-recheck-prompt-th.md)
— ตรวจเฉพาะจุดที่ Kiosk ส่งงานเข้า POS (accept → `recordPosSale()`)
ผลลัพธ์คือ source/test/docs ที่แก้แล้วบน branch แยก **ไม่ใช่** การรับรองว่า production พร้อมหรือ migration ถูก apply แล้ว

```text
ทำงานใน BMS repository เพื่อ recheck POS + backend ทั้งหมดว่ายังมีจุดหลุดตรงไหน (code ขาด, logic ผิด,
สิทธิ์/tenant/สาขารั่ว, idempotency ไม่ครบ, audit นอก transaction, test ไม่มีหรือจับ bug ไม่ได้, docs ไม่ตรง
code) ทุกจุดที่แก้จาก source ได้ให้แก้เลย แล้ววน "เขียน test ที่ล้มก่อน → fix → test แคบ → test กว้าง →
retest flow" จนครบทุกแถวในตาราง flow ด้านล่าง ไม่จำกัดเวลา ห้ามหยุดเพียงเพราะแก้ข้อแรกเสร็จ
ให้หยุดเมื่อเกณฑ์ส่งงาน (ข้อ 7) ครบเท่านั้น

ข้อห้ามเด็ดขาด: ห้าม deploy production, ห้าม apply migration หรือเขียนข้อมูลกับฐานที่ไม่ใช่ throwaway,
ห้ามต่อฐาน production (แม้แค่อ่าน ถ้าไม่ได้รับอนุญาตชัดเจน), ห้าม publish installer/APK, ห้ามเปิด feature
flag (bank reconciliation, pharmacy intake, QR self-checkout ฯลฯ), ห้ามส่งอีเมล/LINE/SMS จริง, ห้ามเรียก
payment/e-Tax/carrier provider จริง, ห้าม merge PR, ห้ามใช้ pnpm, ห้าม `git push` เปล่า ๆ ครั้งแรก
(ใช้ `git push -u origin <branch>`), ห้ามลบ/เขียนทับงานที่ยังไม่ commit ของผู้ใช้, ห้าม log หรือ commit
device token, PIN, password/hash, session cookie, ข้อมูลลูกค้า, เลขบัตร/บัญชี หรือ env ลับ

──────────────── 0. เตรียมงาน ────────────────
0.1 อ่านก่อนแตะโค้ด: AGENTS.md (รวมไฟล์ย่อย), CLAUDE.md, CLAUDE.local.md, scripts/README.md,
    docs/agent-invariants.md หัวข้อ Authentication identity, POS and tax, Restaurant POS (dine-in),
    Membership/loyalty, Branch inventory operations, REST route auth and tenancy, Reserved stock,
    Realtime invalidation, Typed GraphQL, Redis, Observability, i18n, Frontend/CSS;
    docs/business/pos.md, order.md, order-origin.md, inventory.md, payment.md, crm.md;
    docs/architecture/{system,database,api}.md, logging-and-triage.md, multi-instance-readiness.md;
    ledger รอบก่อน: docs/architecture/system-recheck-2026-11-14.md, system-recheck-2026-11-23.md,
    system-recheck-2026-11-24.md, kiosk-backend-printer-recheck-2026-12-07.md
0.2 `git status` + `git branch --show-current` บันทึกไฟล์ dirty ที่มีอยู่ (ห้ามแตะ) แล้วสร้าง branch
    `codex/pos-backend-recheck-<YYYYMMDD>` จาก `origin/develop` ล่าสุด และรัน `npm ci` ใน apps/web,
    apps/desktop, apps/mobile (node_modules เก่าทำ typecheck ล้มหลอก)
0.3 สร้าง ledger `docs/architecture/pos-backend-recheck-<YYYY-MM-DD>.md` ตั้งแต่ต้น เขียนตาราง flow
    (ข้อ 2) พร้อมคอลัมน์สถานะ `TODO / IN-PROGRESS / FIXED / VERIFIED / BLOCKED(เหตุผล)` และอัปเดตทุกครั้ง
    ที่จบหนึ่งรอบ เพื่อให้งานต่อได้แม้ context ถูกสรุป — ก่อนเริ่มรอบใหม่ทุกครั้งให้อ่าน ledger นี้ก่อน
0.4 commit ทีละ fix (หรือสำรองไฟล์) ก่อนทดลอง mutate ทุกครั้ง แล้วตรวจว่า mutation ถูกใช้จริง (ไฟล์ CRLF
    ทำ sed/replace พลาดแบบเงียบ — นับจำนวนที่แทนได้ทุกครั้ง) และคืนไฟล์ด้วย SHA-256 เทียบ (กับดักข้อ 10–11)

──────────────── 1. ทำแผนที่ระบบ (inventory) ────────────────
ไล่ไฟล์ต่อไปนี้แล้วจับคู่ "route/resolver ↔ service ↔ migration ↔ test" ไฟล์ใดไม่มีเจ้าของ, route ใดไม่มี
test ที่อ้างถึง, mutation ใดไม่มี idempotency/PIN/permission = จุดหลุดที่ต้องบันทึก
- POS service: apps/web/lib/bms/pos.ts, posApprovals.ts, posExpenses.ts, posOpenItems.ts,
  posReceiptDisplay.ts, posReturnReplay.ts, posRouteHelpers.ts, posShiftExport.ts, returnFinancialSnapshot.ts,
  creditNoteMath.ts, ar.ts, arCredit.ts, storeCredit.ts, loyaltyMath.ts, pickupQueue.ts, queueBoardMedia.ts,
  receiptDelivery.ts, receiptPromotionNotes.ts
- ราคา/โปรโมชัน: branchPrices.ts, productPriceTiers.ts, productPromotions.ts, promotionSchedule.ts,
  crossSkuPromotions.ts (และที่ `recordPosSale()` เรียก)
- สต็อก: stockTransfers.ts, staffStockTransfers.ts, stockCounts.ts, reserved stock, lots/serial,
  ledger การเคลื่อนไหว, purchase receiving ที่ POS เรียก
- Restaurant: restaurantPos.ts, restaurantPosErrors.ts, restaurantCheckLock.ts, restaurantItemSnapshots.ts,
  restaurantCancellationPolicy.ts, restaurantOrdering.ts, restaurantQrOrdering.ts, restaurantRequests.ts,
  restaurantServiceCalls.ts, restaurantWaitlist.ts, restaurantCustomer.ts, kitchen*.ts, menu/price plan
- Tax: tax*.ts, thaiTaxId.ts, etax/ (คิว e-Tax ยังไม่มี provider จริง — ห้ามเรียก)
- REST: app/api/pos/** ทุกโฟลเดอร์ (ar, blind-return, board-game, cash-movement, deposit, diagnostics,
  expense, kitchen, last-sale, member, no-sale, park, pharmacy-evidence, pharmacy-review, pickup-queue,
  purchase, recent-sales, refund-settlement, restaurant, retail-kiosk, return, sale, scan, search,
  send-receipt, session, shift, shift-report, shifts, store-credit, support-diagnostics, void) +
  app/api/bms/** ที่ POS/admin POS ใช้ (inventory/counts, orders, products, reports)
- GraphQL: graphql/bmsPos.ts, bmsPosDevice.ts, posDeviceAuth.ts, bmsRestaurant*.ts, resolver ของ
  stock/loyalty/store credit/report ที่เกี่ยว + typeDefs.ts + schema.graphql
- Admin POS: app/(admin)/admin/pos-devices, pos-manual, pos-readiness, pos-shifts และรายงานยอดขาย
- Web POS client: app/(pos)/pos/** + components/pos/** + lib/pos/**
- Desktop: apps/desktop/src/** (main.mjs, preload, pairing*, local-runtime.mjs, receipt-printer.mjs,
  kitchen-printer.mjs, display windows, update) + apps/desktop/test/**
- Mobile: apps/mobile/src/screens/{sell,shift,operations,orders,inventory,kitchen,floor,boardGame,settings}
  + contexts (Cart, Sales, Shift, Device, Printer, Realtime) + offlineSales + __tests__/**
- Migration/readiness: db/migrations ที่ POS แตะ (7.84–9.6, 9.30, 9.40–9.62, 10.5, 10.8–10.13,
  10.60–10.72, 10.107, 10.112–10.116, 10.129–10.130, 10.144–10.156), scripts/schemaReadiness.mts,
  db/checks/schema-readiness.sql
- Test: scripts/pos-*, restaurant-pos-*, order-*, receipt-*, ar-*, loyalty-*, store-credit-*, kitchen-*,
  stock-*, tax-*, cloud-tax-*, promotion*, cross-sku-*, branch-price-*, pickup-queue-*, return-*,
  desktop-*, mobile-*, offline-continuity-contract, inventory-tenant-scope-contract,
  pos-route-guard-contract, realtime-domain-coverage-contract, schema-readiness-coverage-contract,
  scripts/release-feature-registry.json, check-regression-inventory

──────────────── 2. ตาราง flow ที่ต้องไล่ให้ครบ (เขียนลง ledger) ────────────────
แต่ละ flow ไล่จาก UI (Web/Desktop/Mobile) → route/resolver → service → SQL/RLS/migration → test ที่พิสูจน์
แล้วตอบให้ได้ว่า "ขั้นนี้มี code ไหม / ถูกตาม invariant ไหม / มี test ที่ล้มได้จริงถ้า logic ผิดไหม /
สาม client เรียก service เดียวกันไหม / docs ตรงไหม"

P. POS ขายปลีก (Web /pos, Desktop, Mobile)
 P1 pairing + device auth: HTTPS-only pairing link/QR, token ครั้งเดียว, Bearer + `x-scope: pos`,
    server derive tenant/location/device เอง, unpair/revoke แล้ว token เก่าใช้ไม่ได้ทุก route
 P2 PIN: ทุก mutation ตรวจ cashier PIN + permission ใหม่ (ไม่ cache สิทธิ์), PIN ผิด/ล็อก/เปลี่ยน
    revision, header PIN ไม่หลุดลง log/diagnostics
 P3 ขาย: `recordPosSale()` เป็นทางเดียวที่ย้ายเงิน/สต็อก — cash/QR/card/split payment/rebalance,
    เงินทอน, open item 10.129–10.130 (ไม่มี stock movement), serial/lot, scan manager/barcode variant,
    ราคาสาขา + price tier + โปร + buy-A-get-B ที่คำนวณ server-side (client ส่งราคาไม่ได้),
    stock policy ปฏิเสธ, VAT/ปัดเศษ, idempotencyKey (retry ด้วย body เดิม = ได้ผลเดิม,
    body ต่างแต่ key เดิม = ปฏิเสธ), offline tender/replay ในกะเดิม (offline-continuity)
 P4 คืน/void: return ปกติ, blind return, cross-branch return, exchange, partial return ทั้งก้อนหรือไม่เลย,
    replay matching, void ภายใต้เงื่อนไข, refund settlement, credit note math, snapshot การเงินเดิม,
    คืนสต็อก/serial/lot ถูกต้น, ห้ามคืนเกินที่ขาย (concurrent return สองเครื่อง)
 P5 กะ: เปิด/ปิด, cash movement, no-sale, deposit, expense, approvals, cash formula ตรงกันทั้ง shift report/
    export/admin pos-shifts, ปิดกะซ้ำ/พร้อมกัน, offline review row ที่ค้างไม่ทำให้ปิดกะ/unpair ติดถาวร
 P6 ลูกค้า: member lookup, loyalty earn/redeem, store credit issue/use, AR/credit sale 9.30 + statement,
    วงเงิน/ยอดค้าง ถูกตรวจใน tx เดียวกับการขาย
 P7 ใบเสร็จ/ภาษี: receipt display/renderer, send-receipt (auth + rate limit + ไม่ส่งจริงใน test),
    ใบกำกับภาษีเต็มรูป/receipt-QR request 10.38, เลขเอกสารไม่ซ้ำ/ไม่ข้าม (concurrent), tax report,
    seller/buyer establishment
 P8 คิวรับของ 10.112–10.115 + queue board + เสียง, parked sale, recent/last sale, search/scan,
    diagnostics/support-diagnostics (redaction, สิทธิ์ที่ถูกต้องสำหรับการเขียน)
 P9 ภาษา ไทย/อังกฤษ + ข้อความ error สำหรับ operator ครบทุก client, connection error/timeout ไม่ทำให้
    เข้าใจผิดว่าขายสำเร็จหรือไม่สำเร็จ

RP. Restaurant POS + ครัว
 RP1 เปิด/ย้าย/รวม/แยก check, check lock + version, โต๊ะ/floor, item snapshot, round ส่งครัว
 RP2 KDS/station/kitchen printer, ยกเลิกตาม cancellation policy, service call, waitlist, QR ordering
 RP3 ชำระ check ผ่าน `recordPosSale()` เท่านั้น, split bill, tip/service charge/VAT ตรงกับใบเสร็จ
 RP4 Kiosk handoff: accept proposal → check/round → ขาย (ตรวจแค่จุดเชื่อม ส่วนอื่นอยู่ใน kiosk prompt)

B. Backend ที่ POS พึ่ง
 B1 orders: createOrderInTx() คอลัมน์ทุกตัวอยู่ใน schemaReadiness + schema-readiness.sql,
    order confirmation/extra lines/list batch, order origin 10.149/10.152 แยกจาก channel/payment
 B2 inventory: adjust/wastage/count/transfer/requisition/reserved stock — branch scope + idempotency +
    ledger สมดุล, lot ผ่านการโอน 10.107, ห้ามสต็อกติดลบผิด policy
 B3 payments/refunds: ห้ามสถานะ paid โดยไม่มีหลักฐาน, refund ไม่เกินยอด, money mutation ทุกตัวมี
    idempotencyKey
 B4 auth/tenancy: ทุก route ใต้ /api ยืนยันตัวเอง (authorizeAdminRoute / device Bearer + x-scope /
    webhook signature / cron token / public + rateLimit), tenant derive จาก server, RLS + beginTenantTx
    (bare pool query บนตาราง RLS = 0 แถว ห้ามแปลว่า "ไม่มีข้อมูล"), branch scope ของ admin
 B5 audit: sensitive write audit ใน transaction เดียวกับเงิน/สต็อก, ไม่มี raw args/PII/secret,
    revision มี before/after
 B6 realtime: outbox ใน tx เดียวกัน, publish หลัง commit, trigger แตะเฉพาะคอลัมน์ของตัวเอง + emit
    scalar ที่อนุญาต, ตารางที่ lib/bms เขียนอยู่ใน realtime-domain-coverage-contract
 B7 Redis/rate limit/lock: Redis ล่มแล้วพฤติกรรมตาม invariant (fail closed ที่ต้อง fail closed),
    key ไม่ผูก tenant ก่อนตรวจลายเซ็น
 B8 GraphQL: schema.graphql ตรงกับ typeDefs (npm run schema:export), mobile op ไม่รับ tenant/location/
    device/shift จาก caller, field เก่า @deprecated, pg Date → toISOString(), DATE cast ::text
 B9 cron/scheduler: route ใช้ cron token, รันซ้ำ/คู่ขนานปลอดภัย (BMS_CRON_RUNNER), ไม่ส่งข้อความจริงใน test
 B10 logging: withRouteErrorLog + redaction, ไม่มี token/PIN/PII ใน system_logs/diagnostics

K. จุดค้างจากรอบก่อน (system-recheck-2026-11-24 § follow-ups) — ตรวจซ้ำทีละข้อว่ายังเป็นอยู่ไหม
   ถ้ายังเป็นและแก้จาก source ได้ = แก้ ถ้าต้องตัดสินใจเชิงธุรกิจ/ต้องการ migration ที่เสี่ยง = BLOCKED พร้อมข้อเสนอ
 K1 stock count REST `/api/bms/inventory/counts` + GraphQL `bmsStockCount*` รับ locationId จาก caller
    โดยไม่ตรวจ branch scope; bmsAdjustStock, bmsRecordInventoryWastage, bmsAdjustLoyaltyPoints,
    bmsIssueStoreCredit ไม่มี idempotency key
 K2 audit หลัง commit แบบ best-effort (`audit()` helper หลายสิบจุด, pharmacy assessment, tax/membership
    settings) และ tenant write ด้วย query() ไม่ผ่าน beginTenantTx (pharmacy assessments, e-Tax queue,
    membership, shipping booking, restock subscriptions, expense documents) — แยกว่าตัวไหนแตะเงิน/สต็อก
    (ต้องย้ายเข้า tx) ตัวไหนเป็น settings (บันทึกเหตุผล)
 K3 `x-scope: web` ที่มีทั้ง public-user cookie และ admin cookie ปนตัวตน
 K4 SQL console รันด้วย pool login role ไม่ใช่ bms_app
 K5 Mobile: deposit/AR/expense retry สร้าง request ใหม่จากช่องที่แก้แล้วแต่ใช้ key เดิม; key ของ return/void
    อยู่แค่ใน memory; offline review row ไม่มีทาง reconcile และบล็อกปิดกะ/unpair
 K6 Desktop: device token อ่านได้จาก JS ของ /pos (ไม่มี CSP), display window ได้ preload เต็มของ cashier,
    ไม่มี Electron fuses, navigation ที่ถูกบล็อกเปิด http(s) ใด ๆ ใน system browser
 K7 webhook rate limit ผูก tenant ก่อนตรวจลายเซ็น; web-chat รับ tenant id ใด ๆ
 K8 epoch-string timestamp ของ User/Comment/Notification, antd/Apollo warnings
 K9 admin POS shift open/close + รายงานยอดขาย/บริหารไม่สน branch scope; device-only read คืนข้อมูลลูกค้า;
    support-diagnostic event เขียนด้วยสิทธิ์ view; Mobile release ยอม `http://localhost` และเก็บ token
    ด้วย AFTER_FIRST_UNLOCK; printer status byte ไม่ผูกกับ request; collapsed admin rail ซ่อน badge;
    role select ของ /settings เก่า hardcode
 K10 (read-only เท่านั้น) ไฟล์ Inbox ก่อน 9.26 อาจเปิดสาธารณะผ่าน /api/files/<id> — ตรวจ code path และ
    เขียน diagnostic SQL แบบอ่านอย่างเดียว ห้ามแก้ข้อมูลจริง

X. Cross-cutting ที่ต้องตรวจทุก flow
 - REST และ GraphQL เรียก service เดียวกัน ไม่มี logic ซ้ำใน adapter, ไม่เรียก adapter จาก adapter,
   POS route ไม่ใช่ AI tool (ถ้าจะเป็นต้องผ่าน tools/catalog.ts)
 - Web/Desktop/Mobile ส่ง payload ชุดเดียวกัน, ไม่มีราคา/ส่วนลด/ยอดที่ client คำนวณแล้ว server เชื่อ
 - workflow ใหม่อยู่ใน release-feature-registry.json, test/smoke ใหม่อยู่ใน regression inventory,
   permission ใหม่ seed ให้ role ทุก tenant (403 เงียบ = bug)
 - assistantKnowledge + corpus + /admin/pos-manual ระบุความสามารถตามจริง (ESC/POS, e-Tax = BETA)

──────────────── 3. วิธีวนแก้ (ทำทีละจุดหลุด) ────────────────
สำหรับแต่ละจุดที่พบ:
 a) เขียนลง ledger: flow id, อาการ, ไฟล์:บรรทัด, invariant ที่ละเมิด, ความรุนแรง
    (เงิน/สต็อก/tenant หรือสาขารั่ว > auth/security/PII > ความถูกต้องของรายงาน/ภาษี > UX > docs)
 b) เขียน regression test ที่ "ล้ม" กับโค้ดปัจจุบันก่อน (pure contract ถ้าทำได้, DB contract ถ้าเป็น SQL/
    transaction/concurrency, jest ถ้าเป็น Mobile, node test ถ้าเป็น Desktop, browser smoke ถ้าเป็น UI)
    — ถ้าทำให้ล้มไม่ได้ ให้พิสูจน์ด้วย mutation ว่า test จับได้จริง (test ที่สแกนซอร์สต้องตัดคอมเมนต์ก่อน,
    split ด้วย /\r?\n/ และ assert ว่า anchor หาเจอ — indexOf = -1 ห้ามผ่าน)
 c) แก้ที่ apps/web/lib/bms/*.ts (business logic); REST/GraphQL/Desktop/Mobile เป็น adapter บาง ๆ เท่านั้น
 d) รัน test แคบจนเขียว → รันกลุ่มที่เกี่ยว (pos/restaurant-pos/order/stock/tax ฯลฯ) → typecheck →
    (จบชุดใหญ่) npm run gate
 e) retest flow นั้นจริงตั้งแต่ต้นจนจบ (DB contract บนฐาน throwaway และ/หรือ browser กับ paired device)
    แล้วจึงเปลี่ยนสถานะเป็น VERIFIED
 f) commit แยกต่อจุด ข้อความบอก flow id + สาเหตุ + test ที่เพิ่ม; ถ้าต้องมี migration ใหม่ ตรวจเลขว่างด้วย
    `ls db/migrations | sort -V | tail` และ
    `ls db/migrations/*.sql | sed 's#.*/##' | grep -oE '^[0-9]+\.[0-9]+' | sort | uniq -d` (ต้องว่าง)
    เขียนให้รันซ้ำได้ มี RLS + GRANT bms_app, คอลัมน์ที่ createOrderInTx() เขียนต้องลง schemaReadiness,
    และบันทึกลำดับ apply + ความเสี่ยง + rollback ใน CLAUDE.local.md § ก่อน production
 หลังแก้ครบทุกจุดในรอบ ให้เริ่มไล่ตาราง flow ใหม่ทั้งหมดอีกรอบ (fix อาจทำให้ flow อื่นพัง)
 หยุดวนได้เมื่อรอบล่าสุดไม่พบจุดหลุดใหม่ที่แก้ได้จาก source

──────────────── 4. คำสั่งที่ต้องรันจริง (บันทึก exit code + จำนวน test) ────────────────
Web:
 - ที่ root: node scripts/run-contract-tests.mjs pure <filter> สำหรับ pos, restaurant-pos, order, receipt,
   ar, loyalty, store-credit, kitchen, stock, tax, cloud-tax, promotion, cross-sku, branch-price,
   pickup-queue, return, offline-continuity, inventory-tenant-scope, pos-route-guard,
   realtime-domain-coverage, schema-readiness-coverage, mobile-graphql, desktop
   (filter ที่ไม่ตรงไฟล์ใดได้ exit 2 ให้แก้ filter; ดูรายชื่อด้วย `pure --list`)
 - cd apps/web: npm run typecheck · npm run release:features:check · npm run regression:inventory ·
   npm run schema:export แล้ว git diff schema.graphql ต้องว่าง (หรือ commit ถ้าตั้งใจเปลี่ยน)
 - npm run gate ก่อนส่งงาน (อ่าน .test-output/*.run.txt — ไม่มีบรรทัด exit= แปลว่ายังไม่จบ ห้ามอ่านว่าเขียว)
DB (เฉพาะฐาน throwaway ที่ restore จาก dump เช่น clone ของ bms_recheck_1123 บน :5433 ตาม
 docs/architecture/realtime-test-database.md; ห้ามสร้างฐานจาก migration ตามลำดับเลข; ตรวจ
 POSTGRES_HOST/POSTGRES_DB ก่อนรันทุกครั้ง; ชุดที่บังคับชื่อฐานหรือ flag BMS_*_DISPOSABLE_DB ให้ทำตาม):
 - apply migration ที่ฐาน clone ยังไม่มีด้วย psql -1 ทีละไฟล์ แล้วรัน db filter: pos, restaurant-pos,
   order, receipt, ar, loyalty, store-credit, kitchen, stock, tax, cloud-tax, promotion, cross-sku
 - รัน db/checks/schema-readiness.sql กับฐานนั้น
 - flow ที่เป็น race (คืนพร้อมกัน, เลขเอกสาร, ปิดกะพร้อมกัน, idempotency) ต้องมี DB test ที่ยิงคู่ขนานจริง
Browser smoke (dev server `next dev --webpack` บน host ไม่ใช่ container ที่ชี้ production GraphQL):
 - scripts/pos-*-browser-smoke.mjs, desktop-*-browser-smoke.mjs, order-payment-browser-smoke.mjs,
   tax-*-browser-smoke.mjs, stock-transfers-browser-smoke.mjs, cross-sku-promotion-browser-smoke.mjs
   (ตั้ง BMS_SMOKE_URL ให้ชี้ dev server ของเครื่อง; ถ้าต้องใช้ Playwright แต่ยังไม่ติดตั้งให้ติดตั้งเป็น
   devDependency ในเครื่องหรือบันทึก BLOCKED — ห้ามข้ามเงียบ)
 - อย่างน้อยหนึ่งรอบต้องเดิน /pos กับ device ที่ pair จริงบนฐาน throwaway: ขาย → คืน → ปิดกะ
 - ดูภาพจริง desktop + mobile viewport, ไทย + อังกฤษ, กรณี error/ข้อความยาว
Desktop (cd apps/desktop): npm run lint · npm test · npm run test:receipt · npm run test:smoke
Mobile (cd apps/mobile): npm run typecheck · npm run lint · npm test (jest ทั้งชุด) +
 pure mobile-graphql-contract; แก้ SDL แล้ว cd apps/web && npm run schema:export
ถ้าคำสั่งใดรันไม่ได้เพราะสภาพแวดล้อม (ไม่มี Redis, Docker, ฐาน dump, เครื่องพิมพ์, Electron display)
ให้บันทึกเหตุผลใน ledger เป็น BLOCKED พร้อมคำสั่งที่ต้องรันต่อ ห้ามข้ามแบบเงียบ ๆ และห้ามเขียนว่าผ่าน

──────────────── 5. อัปเดตเอกสารให้ตรง code ────────────────
แก้เฉพาะส่วนที่ behavior เปลี่ยนหรือที่พบว่าไม่ตรง: docs/agent-invariants.md, docs/business/pos.md,
order.md, inventory.md, payment.md, docs/architecture/{database,api,system}.md,
apps/desktop/README.md, apps/mobile/README.md, CLAUDE.md area index, docs/status-log.md,
/admin/pos-manual, assistantKnowledge + corpus — ระบุสถานะตามจริง ห้ามเขียนว่าพร้อม production;
ESC/POS, desktop installer, e-Tax, provider ต่าง ๆ ยังเป็น 🧪 จนกว่าจะมีหลักฐานจริง

──────────────── 6. ส่งงาน ────────────────
- push branch ด้วย `git push -u origin codex/pos-backend-recheck-<YYYYMMDD>` และเปิด PR เข้า develop
  (ห้าม merge เอง)
- ledger สรุปเป็นตาราง: flow id · สภาพก่อน · สาเหตุและไฟล์ · วิธีแก้ · test ที่เพิ่ม · คำสั่ง/exit code/
  จำนวน test ที่รันจริง · สถานะ (VERIFIED/BLOCKED) · ความเสี่ยงคงเหลือ
- ระบุ migration ใหม่ (ถ้ามี) พร้อมลำดับ apply, คำสั่ง SELECT ตรวจก่อน/หลัง, rollback; สิ่งที่ไม่ได้รัน
  พร้อมเหตุผล; ผลกระทบต่อ deploy (web + ws ต้อง deploy พร้อมกัน, migration ต้องมาก่อนโค้ด)

──────────────── 7. เกณฑ์ส่งงาน (ต้องครบทุกข้อ) ────────────────
1) ทุกแถวในตาราง flow (P1–P9, RP1–RP4, B1–B10, K1–K10, X) เป็น VERIFIED หรือ BLOCKED ที่มีเหตุผลชัดว่า
   เป็นข้อจำกัดนอก source (ฮาร์ดแวร์, provider, ฐาน production, การตัดสินใจเชิงธุรกิจ, การลงชื่อของคน)
2) รอบไล่ flow ล่าสุดไม่พบจุดหลุดใหม่ที่แก้ได้จาก source
3) npm run gate เขียวจริง, Desktop/Mobile test เขียวจริง, DB suite เขียวบนฐาน throwaway
   (หรือ BLOCKED พร้อมเหตุผล)
4) ทุก money/stock/document mutation มี PIN/permission + idempotency + audit ใน tx เดียวกัน,
   ไม่มี route ใต้ /api ที่ไม่ยืนยันตัวเอง, ไม่มี tenant/สาขารั่ว, ไม่มี credential/PII ใน log,
   ไม่มี business logic ใน client/adapter
สถานะ production ยังไม่เปลี่ยนจนกว่าฐานเป้าหมายผ่าน preflight-deploy.mts + schema-readiness.sql,
migration ถูก apply ตามลำดับ และฮาร์ดแวร์/provider ที่เกี่ยวข้องผ่านการทดสอบจริง
```

ผล recheck แต่ละรอบให้บันทึกใน ledger `docs/architecture/pos-backend-recheck-<YYYY-MM-DD>.md` แยกจาก prompt นี้
