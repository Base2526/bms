# Prompt: recheck BMS POS+ ทั้งระบบ หลังเพิ่มฟีเจอร์ `10.157`–`10.178` (code → test → fix → retest)

คัดลอกข้อความในกล่องด้านล่างไปใช้กับ coding agent ที่ทำงานใน BMS repository ได้ทันที

- **ที่มา:** สำรวจ `develop` @ `9326981f7` เมื่อ 2026-12-23 โดยอ่าน source, migration, test และ ledger เดิม
  **ไม่ได้รัน test หรือต่อฐานข้อมูล** ข้อที่ต้องพิสูจน์ด้วยการรันเขียนกำกับไว้แล้ว
- **ขอบเขต:** ทุกอย่างที่เพิ่มหลัง `main` (`619ad4a3b`, #476) คือ 151 commit, 863 ไฟล์, migration `10.157`–`10.178`
  และรอยต่อกับระบบเดิม · ส่วนที่ไม่เปลี่ยนตั้งแต่รอบก่อนให้ตรวจแบบ regression ไม่ต้องไล่ใหม่ทั้งหมด
- **ผลลัพธ์ที่ต้องการ:** source, test และเอกสารที่แก้แล้วบน branch แยก พร้อม ledger ที่บอกหลักฐานทุกข้อ
- **ไม่ใช่:** การรับรองว่า production พร้อม หรือว่า migration ถูก apply แล้ว
- **prompt เฉพาะด้านที่ยังใช้ได้:** [POS + backend](pos-backend-recheck-prompt-th.md) ·
  [Kiosk](kiosk-full-recheck-prompt-th.md) · [release blockers](release-blockers-followup-prompt-th.md)

```text
ทำงานใน BMS repository เพื่อ recheck ทั้งระบบว่ามีอะไรหลุด ผิด หรือยังขาด หลังมีฟีเจอร์ใหม่จำนวนมาก
ทุกจุดที่แก้จาก source ได้ให้แก้เลย วนรอบ "ยืนยันว่าเป็นจริง → test ที่แดงก่อน → แก้ที่ต้นเหตุ → test แคบ →
test กว้าง → เดิน flow ซ้ำ → อัปเดต ledger" ไม่จำกัดเวลา ทำข้อหนึ่งเสร็จแล้วทำข้อถัดไปต่อเอง
หยุดเมื่อครบเกณฑ์ส่งงาน (ข้อ 9) เท่านั้น

ข้อห้ามเด็ดขาด
- ห้าม deploy, ห้าม apply migration หรือเขียนข้อมูลกับฐานที่ไม่ใช่ throwaway, ห้ามต่อฐาน production แม้แค่อ่าน
- ห้ามส่งอีเมล/LINE/SMS จริง, ห้ามเรียก payment/e-Tax/carrier/marketplace จริง, ห้าม publish installer หรือ APK
- ห้ามเปิด flag หรือใส่ tenant ใน allowlist ของ environment จริง (BMS_RETENTION_SEND_*, BMS_CLINIC_PILOT_TENANTS,
  BMS_BANK_RECONCILIATION_ENABLED, PHARMACY_*, ETAX_ENABLED) · ตั้งใน process ของ test ได้
- ห้าม push, เปิด PR หรือ merge จนกว่าเจ้าของสั่ง · ห้ามใช้ pnpm · ห้ามแตะงานที่ยังไม่ commit ของผู้ใช้
- ห้าม log หรือ commit token, PIN, รหัสผ่าน, cookie, ข้อมูลลูกค้า หรือค่าจ้างของคนจริง
- ห้ามทำให้ test ผ่านด้วยการลบ, skip, ลด assertion หรือใส่ข้อยกเว้นโดยไม่มีเหตุผลจริง

════════ 0. เตรียมงาน ════════
0.1 อ่าน AGENTS.md, CLAUDE.md, CLAUDE.local.md, docs/agent-invariants.md, scripts/README.md และ ledger ล่าสุด:
    docs/architecture/release-blockers-recheck-2026-12-22.md, system-security-recheck-2026-12-15.md,
    retail-growth-implementation-2026-12-14.md, full-system-flow-recheck-2026-12-10.md,
    full-feature-recheck-2026-12-10.md, pos-backend-recheck-2026-12-07.md, docs/qa/full-system-audit/BLOCKERS.md
0.2 git fetch แล้วสร้าง branch ใหม่จาก origin/develop ล่าสุด · ถ้า develop เดินหน้าจาก 9326981f7 ให้ดู diff ก่อน
    และเพิ่มฟีเจอร์ที่มาใหม่ลงตารางข้อ 2 · npm ci ทุกแพ็กเกจที่จะรัน (node_modules เก่าทำ typecheck แดงหลอก)
0.3 สร้าง ledger docs/architecture/full-system-recheck-<YYYY-MM-DD>.md ตั้งแต่เริ่ม หนึ่งแถวต่อหนึ่งรหัสข้อ คอลัมน์:
    รหัส | อาการ | ไฟล์:บรรทัด | ความรุนแรง | สิ่งที่แก้ | test ที่พิสูจน์ (แดงก่อน/เขียวหลัง) | สถานะ
    สถานะใช้ได้แค่ TODO, IN-PROGRESS, FIXED (แก้แล้วยังไม่ retest), VERIFIED, NOT-A-BUG, BLOCKED(เหตุผล)
    อัปเดตทุกครั้งที่จบหนึ่งข้อ และอ่าน ledger ก่อนเริ่มรอบใหม่ เพื่อทำต่อได้แม้ context ถูกย่อ
0.4 เก็บ baseline ก่อนแก้: pure, typecheck และ test:db:suite แล้วจดว่าอะไรแดงอยู่ก่อน จะได้แยกของเดิมกับของที่เราทำพัง
0.5 จัดความรุนแรง: P0 เงิน/สต็อกผิด, ข้อมูลข้ามร้านหรือข้ามสาขา, ข้อมูลหาย · P1 flow หลักใช้ไม่ได้, สิทธิ์ผิด ·
    P2 รายงาน/ข้อความ/จอผิด · P3 เอกสาร · แก้ P0 และ P1 ให้หมดก่อน

════════ 1. เบาะแสที่พบแล้ว ให้ยืนยันก่อนแก้ ════════
ทุกข้อมาจากการอ่านโค้ด ถ้ารันแล้วไม่จริงให้ลง NOT-A-BUG พร้อมหลักฐาน

L1 (P1) ขายหัวบุฟเฟต์โดยไม่ผ่านแพ็กเกจได้จากทุกช่องทางที่ไม่ใช่ Web POS
  หลักฐาน:
  - การซ่อน SKU ราคาต่อหัวอยู่ฝั่งจอเท่านั้น: app/(pos)/pos/restaurant/page.tsx กรองด้วย buffet.headSkus
  - listRestaurantMenu() ใน lib/bms/restaurantPos.ts ไม่กรอง และถูกใช้โดยเมนู QR ของลูกค้า (restaurantQrOrdering.ts),
    Kiosk (restaurantKiosk.ts) และ Mobile (bmsPosRestaurantMenu)
  - addRestaurantCheckItem() และ resolveRestaurantCheckItemRequest() ไม่รู้จัก SKU หัวบุฟเฟต์
  - หัวเป็น NON_STOCK จึงขึ้นว่าขายได้เสมอ
  ผลที่คาด: ลูกค้าสแกน QR แล้วสั่ง "ผู้ใหญ่ 399" เองได้ บิลมียอดแต่ไม่มี bms_buffet_admissions จำนวนหัว รอบ
  และต้นทุนต่อหัวจึงผิด และข้ามกฎวัน เวลา สาขา ของแพ็กเกจ
  ทำ: เขียน test DB ให้เห็นอาการก่อน แล้วกันที่ service กลางจุดเดียว ไม่ใช่แก้ทีละจอ · addBuffetToCheck()
  ใช้ resolveRestaurantCheckItemRequest() ร่วมด้วย ต้องยังขายได้ · ร้านที่ยังไม่มี 10.178 ต้องไม่ล้ม (ดูแบบ installed())
  · ตรวจทางอื่นที่ SKU เดียวกันออกได้: /pos ค้าปลีก, ตะกร้าสาธารณะ, แชท AI, delivery platform
  · คำสั่ง "สั่งซ้ำ" และการรับออร์เดอร์ QR/Kiosk ที่ค้างอยู่ก่อนสร้างแพ็กเกจต้องได้ข้อความที่เข้าใจได้

L2 (P1) ฟีเจอร์ retail growth และ UI journey ไม่มี test ที่วิ่งกับฐานจริงใน suite
  หลักฐาน:
  - 10.165 (purchaseSuggestions.ts), 10.166 (customerReturnRequests.ts), 10.168 (actionSourceItems.ts) และ
    10.169 (uiJourneyReviews.ts) มีแต่ pure test ที่จำลอง pool หรือตัดฟังก์ชันจาก source มารัน
  - scripts/testing/retail-growth-migration-contract.sql และ retail-growth-constraints-contract.sql เคยรันด้วยมือครั้งเดียว
    ไม่มี runner หรือ CI เรียก
  - บั๊ก "บันทึกแผนเปิดร้านไม่ได้ทุกครั้ง" ของ 10.173 หลุดมาแบบเดียวกันนี้ เพราะ mock ไม่รู้สิทธิ์ของ bms_app
  - เทียบ GRANT กับ FOR UPDATE/SHARE ของตารางใหม่ด้วยตาแล้ว ไม่พบจุดขัดกัน แต่ไม่แทนการรันจริง
  ทำ: เพิ่มไฟล์ *-db-contract.test.mts ต่อโมดูล ครอบ happy path, RLS ข้ามร้าน, ข้ามสาขา, retry คำขอเดิม,
  คำขอเดิมแต่เนื้อหาต่าง, ยิงพร้อมกันสองครั้ง, หมดอายุ/ยกเลิก และตรวจว่าเงินกับสต็อกไม่ขยับในโมดูลที่เป็นหลักฐานอย่างเดียว

L3 (P2) release registry ไม่มี workflow ใหม่บางตัว
  หลักฐาน: scripts/release-feature-registry.json และ assistantKnowledge/capabilities.ts ไม่มีรายการเฉพาะของ
  คำขอคืนสินค้าจากลูกค้า, แนะนำการสั่งซื้อแบบมีหน้าตรวจ, แหล่งที่มาของงานใน Action Center, ประวัติ AI และ UI journey
  · แคมเปญมีเฉพาะส่วนต่อขยาย 10.175
  ทำ: ตรวจทีละรายการว่ามี capability เดิมครอบหรือไม่ ถ้าไม่มีให้เพิ่ม ID ใหม่พร้อมสถานะตามจริงและ test · ห้ามใช้ ID ซ้ำ

L4 (P2) บุฟเฟต์บน Mobile POS ยังไม่มีปุ่ม ทั้งที่ API พร้อม
  เอกสารระบุเป็นข้อจำกัดแล้ว · ให้ตรวจว่าบิลที่มีบุฟเฟต์จาก Web แสดง แยก รวม ชำระ คืน และพิมพ์จาก Mobile ได้ถูก
  การเพิ่มปุ่มขายเป็นงานใหม่ ให้ลงรายการเสนอเจ้าของ ห้ามทำเอง

L5 (P2) สินค้าที่ยังไม่มีราคา (10.177) ต้องไม่ถูกอ่านเป็น 0 บาท
  หลักฐาน: selling_price_unset ถูกใช้แค่ในหน้าสินค้า, import, readiness, Action Center, synonym, tool ของ AI และแพ็กเกจบุฟเฟต์
  ไฟล์ที่อ่านราคาแต่ไม่พูดถึงคอลัมน์นี้: branchPrices.ts, orders.ts, pos.ts, productPacks.ts, reports.ts, restaurantPos.ts,
  stock.ts, stockLedger.ts, customerAnswerEvidence.ts, platformPresales.ts, goLiveReadiness.ts
  ปกติ readiness กันไม่ให้เปิดขาย แต่ต้องพิสูจน์กรณี: เคยเปิดขายแล้วล้างราคา, มีราคาเฉพาะบาง variant หรือบางสาขา,
  หน้าต่างราคาสาขาหมดอายุ, แพ็กที่ไม่มีราคา, ใบเสนอราคา, buy-A-get-B และการ sync ไป delivery platform

L6 (P3) เอกสารที่ไม่มีลิงก์ชี้ถึง: docs/architecture/desktop-recheck-2026-11-17.md,
  docs/business/{android-kiosk-native-ui-prompt-th,clinic-pilot-completion-prompt-th,competitor-pricing-th}.md
  และ docs/restaurant-pos-guide.md ยังไม่พูดถึงบุฟเฟต์

════════ 2. ตารางฟีเจอร์ใหม่ที่ต้องไล่ครบ (คัดลงใน ledger ทุกแถว) ════════
F1  POS: digest ของคำขอขาย (10.157), คืน/void ผูกกับคำขอเต็ม (10.171)
F2  แต้ม: ปรับแต้มแบบ retry ได้ (10.158) · store credit ออกซ้ำไม่ได้ (10.163)
F3  ไฟล์ Inbox/สลิปเก่าเป็น private (10.159)
F4  Click & Collect: พร้อมรับ, ส่งมอบ, อีเมล (10.160–10.161)
F5  อีเมลรายงานส่งครั้งเดียว + รายงาน VAT ตามสาขา + คำขอ VAT จากผู้ช่วย (10.162, #488)
F6  ประวัติคำขอ AI + การลบเมื่อหมดอายุ (10.164)
F7  แนะนำการสั่งซื้อ → ตรวจ → สร้าง PO (10.165)
F8  คำขอคืนสินค้าจากลูกค้า /returns/[token] → /admin/return-requests (10.166)
F9  แคมเปญรักษาลูกค้า: ความยินยอม LINE, เลิกรับ, ตัวกรองประวัติซื้อ, คูปอง, attribution 30 วัน (10.167, 10.175)
F10 Action Center ผูกแหล่งที่มา (10.168)
F11 UI journey review เฉพาะ platform admin (10.169)
F12 จับคู่เครื่อง POS ด้วยรหัสครั้งเดียว + LAN gateway + pin CA (10.170, #497)
F13 หลักฐานยินยอมแจ้งของเข้า (10.172) และ RLS โอน/นับ/เติมสต็อก (10.176)
F14 แผนเปิดร้าน, จุดคุ้มทุน, ฐานยอดขายจริง, สีหน้าร้าน (10.173)
F15 เงินเดือนและ OT (10.174)
F16 เริ่มจากสต็อกก่อน: เลือกโมดูล, ยอดยกมา, สินค้าไม่มีราคา, เหตุผลการปรับสต็อก (10.177)
F17 บุฟเฟต์: แพ็กเกจ, แผน, รอบ, เบิก/คืน/ของเสีย, ขายที่ POS, รายงาน (10.178)
F18 คลังแบบฟอร์มร้านอาหาร 65 รายการ
F19 หัว CSP/nonce ของเอกสารเว็บ และ session cookie (#483, #494)
F20 งานตั้งเวลา 25 งาน, retention ของ support bundle, log/Slack เมื่อ route พัง (#501)

คำถามที่ต้องตอบทุกแถว
 a) เดินจาก UI → route/resolver → service → SQL/RLS → ผลที่ผู้ใช้เห็น ได้ครบทุกขั้นหรือมีขั้นที่ขาด
 b) สิทธิ์ตรงกันทั้งเมนู ปุ่ม และ server ไหม · role ที่ต้องใช้มีสิทธิ์จริงไหม ทั้งร้านเดิมและร้านที่สมัครใหม่
    (signup.ts คัดลอกสิทธิ์จากร้านตั้งต้น) · payroll.* ไม่ seed โดยตั้งใจ ให้ตรวจว่าหน้าจอบอกเหตุผลเมื่อโดน 403
 c) tenant และสาขามาจาก server และผู้ใช้ที่จำกัดสาขาเห็นหรือแก้ข้ามสาขาไม่ได้ รวมไฟล์ export
 d) กดซ้ำ, เน็ตหลุดหลัง commit, สองเครื่องพร้อมกัน, refresh กลางทาง ให้ผลครั้งเดียว · key เดิมเนื้อหาต่างต้องถูกปฏิเสธ
 e) audit, เงิน, สต็อก, movement และ outbox อยู่ใน transaction เดียวกัน
 f) โหลดล้มแสดงว่าล้ม ไม่ใช่ "ไม่มีข้อมูล" · ข้อความไทย/อังกฤษครบ ไม่มีรหัสดิบ · จอ 390 px และ 1280 px ใช้ได้
 g) ฐานที่ยังไม่มี migration นี้: ฟีเจอร์เดิมทำงานต่อ หรือ readiness ฟ้องตรงไฟล์
 h) มี test ที่แดงจริงเมื่อ logic ผิด ทั้ง pure, DB และ browser ตามชนิดความเสี่ยง
 i) registry, guide ผู้ช่วย, corpus, /admin/manual, feature-inventory และ status-log ตรงกับของจริง

════════ 3. รอยต่อระหว่างฟีเจอร์ (จุดที่ test แยกโมดูลมักไม่เห็น) ════════
S1 บุฟเฟต์ × บิล: แยก รวม ย้ายโต๊ะ ยกเลิกรายการ, void, คืนบางส่วน, คืนหลังยืนยันผลรอบ, ข้ามเที่ยงคืน,
   ปิดรอบพร้อมกับขาย, รอบที่ลืมปิด, มา 4 จ่าย 3, คูปอง/แต้ม/store credit บนบิลเดียวกัน
S2 บุฟเฟต์ × สต็อก: เบิกอาหารที่ผลิตแล้วพร้อมวัตถุดิบของมันต้องไม่นับต้นทุนซ้ำ, คืนล็อตหมดอายุหรือถูกกัก QC,
   ของเสียที่ตัดทั้งในรอบและหน้า wastage, นับสต็อกระหว่างรอบเปิด, สต็อกที่ไม่มีมูลค่าต้องเป็น "ไม่ทราบ" ไม่ใช่ 0
S3 บุฟเฟต์ × รายงาน: กำไรสุทธิ, menu engineering, มูลค่าสต็อก, รายงาน VAT และรายงานกะ ต้องรวมยอดตรงกัน ·
   salesLineExVat.ts เป็นโค้ดร่วมใหม่ ต้องเทียบผลบิลที่มีส่วนลด/VAT ก่อนและหลังแยกไฟล์
S4 ยอดยกมา × ระบบเดิม: ยอดยกมาแล้วขาย โอน นับ คืน และปิดวัน · สินค้ามีล็อต/serial · variant ตัวพิมพ์ต่างกัน
   (60 ml กับ 60 ML) · เลือกโมดูลแล้วเมนูที่มีข้อมูลค้างต้องไม่หาย และลิงก์ตรงกับสิทธิ์ต้องไม่เปลี่ยน
S5 เงินเดือน × ตารางเวร: กะที่ถูกแก้หรือลบหลังนำเข้า, กะข้ามเดือน/ข้ามเที่ยงคืน, พนักงานหลายสาขา,
   แก้อัตราหลังอนุมัติ, ปิดบัญชีผู้ใช้แล้วยังต้องดูงวดเก่าได้
S6 แคมเปญ × ลูกค้า: รวมลูกค้า, ลบข้อมูลลูกค้า, ถอนความยินยอมระหว่างส่ง, คูปองที่ใช้ไปแล้ว, allowlist ว่าง = ไม่ส่ง
S7 คำขอคืนจากลูกค้า × POS: พนักงานคืนเงินจาก POS ก่อนอนุมัติคำขอ, ขอซ้ำเกินจำนวนที่ซื้อ, ลิงก์หมดอายุหรือถูกยกเลิก,
   รูปหลักฐานเปิดได้เฉพาะคนที่มีสิทธิ์และสาขาถูก
S8 แนะนำสั่งซื้อ × PO: ตัวอย่างหมดอายุ, supplier หรือสินค้าปิดใช้, หน่วยบรรจุเปลี่ยน, มี PO ค้างอยู่แล้ว, Action Center ปิดงานเอง
S9 digest ของการขาย/คืน × client รุ่นเก่า: Web, Desktop, Mobile และ offline replay ต้องส่งเนื้อหาเดิมเป๊ะ ·
   แอปรุ่นที่ออกไปแล้วกับ server ใหม่ และ server ใหม่กับบิลเก่าที่ digest เป็น NULL
S10 จับคู่เครื่อง × ของเดิม: QR v1 ยังใช้ได้ตามที่ตั้งใจ, แลกรหัสพร้อมกันสองเครื่อง, token เก่าใช้ไม่ได้หลังแลก,
   CSP ใหม่ไม่บล็อก WebSocket/รูป/ฟอนต์ใน Desktop, LAN และ Kiosk
S11 ลบร้านทดสอบ, sample data และ retention: ตารางใหม่ทุกตัวอยู่ในลำดับลบหรือ cascade และงานลบไม่แตะข้อมูลที่ยังต้องใช้
S12 GraphQL กับ REST ของงานเดียวกันได้ผลเหมือนกัน และเรียก service เดียวกัน

════════ 4. กฎกลางที่ต้องสแกนทั้งระบบ ════════
X1 ทุก route ใต้ /api ยืนยันตัวเอง · route สาธารณะมี rateLimit · ไม่รับ tenant/สาขา/ราคา/ยอดจาก client
X2 ทุกตารางใหม่: RLS แบบบังคับ, GRANT เท่าที่ใช้, อยู่ใน realtime coverage, readiness หรือข้อยกเว้นพร้อมเหตุผล
   รอบก่อนนับ policy แบบเดิมที่เปิดกว้างเมื่อไม่ตั้ง tenant context ได้ 241 จาก 429 ตัว: ประเมินความเสี่ยงและเสนอแผน
   ห้ามแก้ยกชุดในรอบนี้
X3 เงินใช้สตางค์/decimal ไม่ใช่ float · VAT และการปัดเศษตรงกันทั้งบิล ใบเสร็จ รายงาน และ export
X4 วันเวลา: "วันนี้" ใช้เขตเวลาร้าน, DATE ไม่ผ่าน JavaScript Date, timestamp ที่ใช้เทียบต้องไม่เสียไมโครวินาที
X5 SQL ที่ประกอบแบบไดนามิก, XSS ในข้อความจากลูกค้า, formula injection ใน Excel/CSV, ชนิดและขนาดไฟล์อัปโหลด
X6 AI: ไม่เขียน SQL, ไม่ตั้งราคา, ไม่สร้างออร์เดอร์หรือจองโต๊ะก่อนยืนยัน, ไม่ตอบว่างเปล่า, ไม่อ้างความสามารถเกินสถานะจริง
X7 ประสิทธิภาพ: หน้ารายการใหม่มี limit และ index · ไม่มี query ต่อแถว · listRestaurantMenu() อ่านราคาทีละ variant ให้วัดกับเมนู 500 รายการ
X8 หลาย instance: ไม่มี state ใน memory ที่ทำให้เงินหรือสิทธิ์ผิด · cron รันซ้ำหรือพร้อมกันได้
X9 npm audit ทุกแพ็กเกจ แก้เฉพาะที่ไม่ต้องข้าม major และบันทึกที่เหลือ

════════ 5. regression ของระบบเดิม ════════
เดินอย่างน้อยหนึ่งรอบบนฐาน throwaway แล้วเทียบยอดเงิน สต็อก ภาษี และ audit:
R1 ค้าปลีก: รับของ → โอน → ขาย (เงินสด/QR/แยกจ่าย/เครดิต) → คืน → ปิดกะ → รายงานวัน
R2 ร้านอาหาร: เปิดโต๊ะ → สั่งจากพนักงานและ QR → ครัว → แยก/รวมบิล → ชำระ → คืน
R3 แชท: ลูกค้าถาม → AI สรุป → ลูกค้ายืนยัน → ออร์เดอร์ → ชำระ → จัดส่ง
R4 ร้านยา, บอร์ดเกม, โรงงาน/ผลิต, แพปลา, วัสดุก่อสร้าง, คลินิก (flag ปิด), Kiosk, Retail Local:
   รันชุด test ของแต่ละโดเมน ถ้าแดงหรือไฟล์ร่วมเปลี่ยนให้ไล่ flow ของโดเมนนั้นเต็ม
R5 Admin: ทุกเมนูเปิดได้ด้วย Administrator, Manager, Sales, Cashier และผู้ใช้ที่จำกัดสาขา โดยไม่มี 403 เงียบหรือหน้าขาว

════════ 6. วิธีแก้แต่ละจุด ════════
6.1 จดลง ledger ก่อน แล้วเขียน test ที่แดงกับโค้ดปัจจุบัน · บั๊กเรื่องสิทธิ์, transaction หรือ concurrency ต้องใช้ DB contract
6.2 แก้ที่ lib/bms/*.ts ให้เล็กที่สุด · REST, GraphQL และ client เป็น adapter บาง ๆ
6.3 test ใหม่ทุกตัวต้องแดงเมื่อใส่บั๊กกลับ · commit ก่อน mutate และตรวจว่าคืนไฟล์ครบ · test ที่สแกน source ต้องตัดคอมเมนต์ก่อน
6.4 ถ้าต้องมี migration: เลขว่างถัดไปตอนเขียนคือ 10.179 ตรวจซ้ำก่อนตั้งเสมอ · รันซ้ำได้, RLS, GRANT, readiness,
    วิธีสำรอง/ถอยกลับ และคำสั่ง SELECT ตรวจก่อนกับหลัง
6.5 แก้ SDL ต้องรัน npm run schema:export และ generated types ของ Mobile ใน commit เดียวกัน
6.6 commit แยกต่อข้อ อ้างรหัสจาก ledger · ไม่รวมการจัดรูปแบบที่ไม่เกี่ยว
6.7 สิ่งที่เป็นฟีเจอร์ใหม่หรือเปลี่ยนนโยบายร้าน ให้ลงรายการ "ควรเพิ่ม" พร้อมเหตุผลและขนาดงาน ห้ามทำเอง

════════ 7. คำสั่งที่ต้องรันจริง (จด commit, exit code และจำนวน) ════════
ตอนเขียน prompt นี้มี pure 508 ไฟล์, DB 149 ไฟล์, browser smoke 104 ไฟล์ (92 อยู่ในกลุ่ม pr) ให้นับใหม่ด้วย --list
Web (apps/web): npm run gate · npm run test:db:suite (ต้องมี Docker) · npm run schema:export แล้ว diff ต้องว่าง
ชุดแคบ: node scripts/run-contract-tests.mjs pure <คำกรอง> · npm run test:db:suite -- <คำกรอง>
Browser ที่ gate ไม่รวม: isolated-checkout, isolated-retail, isolated-installer, isolated-monthly, isolated-costing
Mobile: npm run typecheck · npm run lint · npm test
Desktop: npm run lint · npm test · npm run test:smoke
Kiosk Desktop: npm run lint · npm test · npm run test:smoke · npm run test:integration
Kiosk Android (จาก root): ./apps/mobile/android/gradlew -p apps/kiosk-android :app:testDebugUnitTest :app:lintDebug :app:assembleDebug
ws (apps/ws): npx tsc --noEmit · Retail Local agent (apps/retail-local-agent): go test ./...
- งานที่ไม่พึ่งกันรันพร้อมกันได้ แต่อย่ารัน browser smoke พร้อม DB suite เพราะ stock-transfers เคยแดงจากเครื่องโหลดหนัก
- ไฟล์ .run.txt ที่ไม่มีบรรทัด exit= แปลว่ายังไม่จบ ห้ามอ่านว่าเขียว
- test ที่แดงแล้วผ่านเมื่อรันซ้ำ ต้องหาสาเหตุหรือจดเป็น flaky พร้อมจำนวนครั้ง
- รันไม่ได้เพราะเครื่องไม่พร้อม = BLOCKED พร้อมคำสั่งที่ต้องรันต่อ ห้ามเขียนว่าผ่าน

════════ 8. ของที่รู้แล้วว่าพิสูจน์จากเครื่อง dev ไม่ได้ ════════
ไม่ต้องไล่ซ้ำ แต่ต้องคงไว้ในรายงาน: migration กับข้อมูลจริง (รวม freemium-restored), เครื่องพิมพ์/ลิ้นชัก/iPad/แท็บเล็ต,
LAN ในร้านจริง, installer ที่ signed, LINE/อีเมล/payment/e-Tax/carrier/marketplace จริง, การตรวจเนื้อหาทางคลินิก
เรื่องที่เจ้าของต้องตัดสินใจ ห้าม agent เลือกเอง:
- rollout ของ 10.107 และ migration ที่ย้อนกลับไม่ได้: 10.106, 10.121, 10.139, 10.140, 10.159
- dump สำหรับซ้อม rollout, จะเก็บ support bundle ที่หมดอายุไว้ก่อนหรือไม่
- ลิงก์รับเงินของ /donate, branch codex/salon-pos และ codex/pos-runtime-readiness
- เวลาที่จะนำ develop เข้า main (ห่างกัน 151 commit)

════════ 9. เกณฑ์ส่งงาน ════════
9.1 L1–L6, F1–F20, S1–S12, X1–X9 และ R1–R5 มีสถานะ VERIFIED, NOT-A-BUG หรือ BLOCKED พร้อมหลักฐานทุกแถว
9.2 หลังแก้ครบให้ไล่ตารางข้อ 2 และ 3 ซ้ำทั้งหมด จบได้เมื่อรอบล่าสุดไม่พบจุดใหม่ที่แก้จาก source ได้
9.3 npm run gate จบในคำสั่งเดียวด้วย exit 0 และ test:db:suite exit 0 บน commit สุดท้าย
9.4 เลข migration ไม่ซ้ำ, schema.graphql ไม่เปลี่ยนโดยไม่ตั้งใจ, git diff --check สะอาด
9.5 อัปเดต CLAUDE.md area index, docs/status-log.md, feature-inventory, registry และเอกสารของโดเมนที่พฤติกรรมเปลี่ยน
    CLAUDE.local.md ไม่อยู่ใน git: เสนอข้อความแก้ให้เจ้าของ ห้ามแก้เอง
9.6 รายงานปิดงานภาษาไทยไม่เกินหนึ่งหน้า เรียงตามนี้: ใช้งานได้จริงแค่ไหน, จุดที่หลุดและแก้แล้ว, ที่ยังเสี่ยง,
    สิ่งที่ควรเพิ่ม, เรื่องที่ต้องให้เจ้าของตัดสินใจ, ผล test จริงพร้อม commit
```
