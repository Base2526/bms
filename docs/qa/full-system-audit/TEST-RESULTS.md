# ผลตรวจวันที่ 12 ธันวาคม 2569

> ล่าสุด 13 ธ.ค. 2569 ชุดตรวจในเครื่องผ่าน 3/3 รอบบนโค้ดชุดเดียวกัน สถานะทั้งระบบ **PARTIALLY VERIFIED** ดู [ผลสามรอบ](THREE-ROUNDS.md) และ [รายละเอียดรายหน้า](THREE-ROUNDS-COVERAGE.md)

> 13 ธันวาคม 2569 — **PARTIALLY VERIFIED** ผลล่าสุดอยู่ใน [รายงานทวน](RECHECK-2026-12-13.md) และ [DB 137 ชุด](DATABASE-RECHECK.md) ตาราง W และ E ด้านล่างเป็นหลักฐานรอบก่อน

ฐาน `b82aa3fe5` และการแก้ไขที่ยังไม่ commit บน macOS การทดสอบแต่ละรอบมีกรณีร่วมกัน จึงไม่บวกจำนวนข้ามรอบ

## Web และการตรวจซ้ำ

| ID | การตรวจ | สิ่งที่ยืนยัน |
|---|---|---|
| W01 | `npm run release:features:check` และ `npm run regression:inventory` | ทะเบียน 97 รายการ ขาดลิงก์ 2 รายการ จำแนก 854 ไฟล์ครบ ไม่ใช่ผลการรันทั้ง 854 ไฟล์ |
| W02 | `node scripts/run-contract-tests.mjs pure ai-request-history` และการรันสองไฟล์ด้วย tsx | เดิมผ่าน 6 เคส เพิ่ม regression แล้วพบ COMPLETE แทน OMITTED หลังแก้ผ่าน 7/7 |
| W03 | Web gate รอบแรก | pure ผ่าน 4,223 จาก 4,233 ข้าม 10 รายการ build ผ่านก่อนแก้แผนภาพ |
| W04 | Web pure รอบทวน | ผ่าน 4,224 จาก 4,234 ข้าม 10 ไม่มี fail |
| W05 | Web pure รอบหลังแก้ เพิ่ม PostgreSQL 16 tmpfs, Redis 7 แยก, S3rver บน loopback และ Playwright | ผ่าน 4,231 จาก 4,235 ไม่มี fail ข้ามเฉพาะ Windows 4 เคส ดู [ข้อจำกัด](BLOCKERS.md) |
| W06 | ตรวจ SDL ด้วย `renderBmsGraphqlSdl()` เทียบกับ schema.graphql แบบไม่เขียนไฟล์ และตรวจ Mobile codegen | SDL ตรงกัน และ `graphql-codegen --config codegen.ts --check` ผ่านหลังสร้างชนิดข้อมูลใหม่ |
| W07 | `npm run build` ในสำเนาแยกของโค้ดหลังแก้ ใช้ dependencies เดียวกันเพื่อให้ browser ชุดแรกทำงานต่อ | ผ่าน Webpack และ TypeScript พบคำเตือน Edge Runtime จาก dependency ที่ใช้ process.version และคำเตือนเลิกใช้ middleware |
| W08 | `scripts/tax-invoice-pdf-smoke.mts` และ `tax-report-print-browser` | ตัวอย่าง 60 บรรทัดได้ 4 หน้า ตรวจยอดรวม เครื่องหมาย และการแบ่งหน้าด้วย Chromium ผ่าน |
| W09 | `scripts/testing/scheduler-smoke.mjs` | ผ่าน 6 ขั้นด้วย image จาก scheduler stage และ Redis แยก ตรวจ 23 งานและอีก 1 หน้า ทดสอบ restart, HTTP failure, Redis loss, shutdown และการปกปิดข้อมูล |
| W10 | `scripts/audit-timeline-pglite-smoke.mjs` และ `scripts/audit-actor-flow-perf-smoke.mjs` | อ่านฐานจำลอง 100,003 audit และ 10,002 security rows ผ่าน แสดง 1,200 เหตุการณ์ใน 40 หน้าที่ 1440 และ 390 px ไม่ใช่ค่าความเร็ว production |
| W11 | `scripts/web-security-header-smoke.mjs` | ผ่านเฉพาะ HTTP บน Next fixture ไม่ครอบคลุม Caddy หรือ HTTPS |
| W12 | `scripts/testing/*-mutations.mjs` | สำเนา Git แยกที่มีต้นฉบับตรงกับ SHA ฐาน ทดสอบตัดเงื่อนไขทีละข้อแล้วตรวจว่าเทสล้มตรงจุด ตรวจพบทุกกรณี booking 6, readers 4, board-game guards 18, pharmacy guards 23, guidance 7, emergency 5 รวม 63/63 และคืนไฟล์ในสำเนา |
| W13 | `scripts/restaurant-public-guide-contract.test.mts` | ยืนยันความผิดพลาดเมื่อไม่ให้ใช้พจนานุกรม ICU ใน render แรก หลังแก้ผ่าน 16/16 |

ทวน W05 จาก apps/web ด้วย `npm run test:pure` โดยตั้ง `BMS_TEST_TEMP_POSTGRES=1` เฉพาะบน PostgreSQL เปล่าที่สร้างทิ้งได้ กำหนด POSTGRES_* และ REDIS_URL ให้ชี้ไปยังพอร์ต loopback เฉพาะ ตั้ง S3_* ให้ชี้ไปยัง bucket จำลองพร้อม path style และ TAX_PRINT_PLAYWRIGHT_DIR ไปยัง Playwright ใน node_modules แยก BMS_TEST_OUTPUT_DIR ต่อรอบเพื่อไม่ให้หลักฐานทับกัน

## Browser

- B01 เปิดหน้าใน build หลังแก้ด้วย Playwright บน Chromium และ Firefox ทั้งไทยและอังกฤษ ที่ 375, 390, 768, 1366, 1920 px สูง 900 px ตรวจ h1 ข้อความ ภาษา ความกว้างเอกสาร console error, pageerror และ HTTP error รวม 200/200 ผ่าน เปลี่ยนขนาด viewport บนหน้าเดิม การตรวจนี้ไม่ได้กดทุกปุ่ม
- หน้าใน B01 ได้แก่ `/learn/kiosk`, `/learn/guides/kiosk-rehearsal`, `/privacy`, `/terms`, `/features`, `/about`, `/how-it-works`, `/roadmap`, `/restaurant` และ `/board-game` ใช้ผู้ใช้ไม่ล็อกอิน ปิดปลายทางภายนอก และใช้ PostgreSQL ว่างพร้อมตารางขั้นต่ำสำหรับไดเรกทอรีบอร์ดเกม การเปิดหน้านี้รอบแรกที่ปิด DB ล้มเหลวด้วย ECONNREFUSED
- B02 ก่อนแก้ Firefox ไทยพบ React #418 ทั้งบนเซิร์ฟเวอร์ PR และฐานจำลอง หลังแก้ไม่พบซ้ำใน B01 รัน `restaurant-public-browser-smoke.mjs` กับ build ใหม่ที่ 1440 และ 390 px สองภาษา ผ่านทั้ง 4 ชุด รวม 12 แผนภาพ การเปลี่ยนหน้า ธีม ลิงก์ตรงและการพิมพ์ตาม script
- B03 เปิด `board-game-analytics-browser-preview.mjs` กับข้อมูลจำลอง รอให้เนื้อหาขึ้นครบแล้วตรวจ overflow ผ่าน 10/10 ในสองเบราว์เซอร์และห้าขนาด
- B04 `isolated-checkout` ผ่านสองรอบติดกันหลังแก้การรอฐาน ตรวจลิงก์ลงนามและข้อมูลจำลองที่ไม่มีรายการชำระจริง
- B05 `isolated-installer` และ `isolated-monthly` ผ่านกลุ่มละ 1/1 บน PostgreSQL กับ Redis แยก ใช้ marker ตาม runner และผู้ใช้สมมติสองระดับสิทธิ์ ฐาน installer ใช้ 10.31 และ 10.36 พร้อมตารางผู้ใช้และร้านขั้นต่ำ ส่วน monthly ใช้ API จำลองหลังตรวจการเข้าถึงจริง
- B06 กลุ่ม isolated-retail รอบแรกผ่าน 4/6 ได้แก่ Inbox จริง หน้า Commercial การทดสอบเชิงระบบและการซ้อมย้ายใบอนุญาต จากนั้นแก้ T07 และเพิ่มข้อมูลติดตั้งจำลองที่ต้องมีในชุดทดสอบคู่มือ รันซ้ำ System Health และคู่มือผ่านอย่างละ 1/1 รวมผลล่าสุด 6/6
- B07 กลุ่ม isolated-costing ผ่าน 3/3 ไฟล์ บน HTTPS และ login จริงของผู้ใช้สมมติ ตรวจ 10 ประวัติการเผยแพร่กับ audit และหลักฐานอื่นใน [COSTING](COSTING.md)
- รวม B04–B07 ผ่าน 12/12 โปรแกรมจาก regression inventory นับ browser smoke 10 ไฟล์และโปรแกรมข้างเคียงอีก 2 ไฟล์ ทดสอบบน loopback แยกจากระบบเดิม
- B08 `scripts/realtime-live-smoke.mts` ผ่าน 1 รอบ สร้างร้านจำลอง, POS และผู้ใช้ชั่วคราวในฐานที่สร้างจาก migration runner รับ ticket จาก Next บน HTTP แล้วยืนยันเหตุการณ์ `device.session.changed` เดียวกันผ่าน Redis ไปยัง WebSocket 2 instance ในสำเนาทดสอบเปลี่ยนเฉพาะที่อยู่ bind ของ WS เป็น 127.0.0.1 และไม่ให้ข้อมูลเชื่อมต่อ PostgreSQL แก่ WS
- W14 ทวน `npm run typecheck`, `npm run typecheck:db-verification`, Mobile lint, syntax ของสคริปต์ที่เปลี่ยน และการตรวจบัญชี browser ผ่าน

## ผลทวนหลังพบปัญหารับชำระ

- W15 รอบ `npm run gate` ที่เริ่มก่อนแก้ POS จบด้วย exit 0 ผ่าน browser PR 83/83 รวมการเปิดหน้าร้านอาหาร ชุด pure ของรอบเดียวกันคือ W03 แยกการทวนหลังแก้ด้านล่าง
- W16 ผล DB mode จาก [DATABASE](DATABASE.md) ผ่าน 1,126/1,126 กรณี จาก 135 ไฟล์ หลังแก้ทวน restaurant-pos 53/53 และ retail-kiosk 5/5 สองครั้งต่อชุด ทวน POS ที่ใช้ร่วมกันอีก 104/104 ใน 8 ไฟล์
- W17 ทวน `pos-sale-request-replay` ผ่าน 3/3 รวม digest สำหรับการจอง ตรวจว่าค่าอ้างอิง ผู้ขาย รายการและคำขอเปลี่ยนไม่ได้ ทวนประวัติ AI เพิ่มกรณี PIN ติดตัวเลขและชื่อฟิลด์ทั้ง camelCase และ snake_case พบ COMPLETE ก่อนแก้ และหลังแก้ผ่าน 7/7
- W18 ทวน `store-profile-shipping` 4/4 อย่างละสองผู้ให้บริการสำหรับ mock ทั้งราคา การจองซ้ำและติดตามสินค้า เมื่อจำลอง production ปิดการใช้ mock และยังไม่มีการส่งข้อมูลออก ทวน `webhook-signature-compare` 4/4 รวมลำดับการตรวจลายเซ็นและรับ event ตามร้านของ Shopee กับ Lazada โดยอ่านโค้ดและตรวจ helper
- W19 ทวน `release-features` 2/2 สร้าง manifest ชั่วคราวด้วย `--allow-dirty` พบ 97 รายการ มีลิงก์ครบแล้วและตั้งเพดานรายการไม่มีหลักฐานเป็น 0 ทวน regression inventory 854 ไฟล์ครบตามกลุ่ม
- W20 Web production build ในสำเนาทดสอบหลังแก้การรับเงินผ่าน 168/168 หน้า ใช้เปิดหน้าผู้ดูแลบน PostgreSQL และ Redis ที่สร้างแยก

## การทวนข้ามโมดูล

ผลต่อไปนี้อ้างอิงกรณีที่ผ่านใน DB, pure และ browser ตามชื่อชุด การยืนยันทั้งเส้นทางยัง BLOCKED เมื่อขาดหลักฐานว่าเป็นธุรกรรมเดียวกันทุกขั้น

| ID | สิ่งที่ทวนและผล | ขอบเขตที่ยังต้องพิสูจน์ |
|---|---|---|
| E01 | freemium-restored, pos-shift-ops, pos-cash-formula, receipt-delivery ผ่านการขาย รับเงิน สต็อก เปิดปิดกะและทวนรายการซ้ำ | สร้าง SKU จนถึงรายงานปิดกะของบิลเดียวกันพร้อมใบเสร็จบนเครื่องเป้าหมาย |
| E02 | pos-cross-branch-return, pos-blind-return, store-credit, dashboard-refund ผ่านการคืน เครดิตและยอดสุทธิข้ามเดือน | เทียบ movement, refund และรายงานของรายการเดียวกันทุกวิธีชำระ |
| E03 | customer-answer-evidence, order-confirmation, reserve-stock, payment-confirm-replay, shipment-lot และ B04 ผ่านตามส่วน | ข้อความจากช่องทางจริงจนถึงรายงานของคำสั่งซื้อเดียวกันใน sandbox |
| E04 | restaurant-pos ผ่านการเปิดโต๊ะ ส่งครัว เพิ่มรอบ ยกเลิก เปลี่ยนกะ รับชำระและตรวจราคาในใบเสร็จบนฐานสังเคราะห์ | เครื่องครัวและเครื่องพิมพ์จริง |
| E05 | purchase-supplier-units กับ expense-documents ผ่านการรับบางส่วน การลองซ้ำ movement และเอกสารรายจ่าย | การไล่เลขเอกสารจากผู้ขายรายเดียวถึงค่าใช้จ่ายและรายงานปลายทาง |
| E06 | inventory-multilocation, staff-stock-transfer-route และ stock-transfers-browser ผ่านในขอบเขตเคสการส่ง รับและสิทธิ์สาขา | ทวนการโอน lot กับ schema ก่อนอัปเกรด ตรวจยอดรวมและ audit ของเหตุการณ์เดียวกัน ห้ามใช้ผลนี้ยืนยัน rollout |
| E07 | inventory-proposals, ai-usage, ai-request-history และ mutation suites ผ่านการตรวจข้อเสนอ สิทธิ์ การใช้ AI และประวัติ | live model บน tenant ทดสอบและการยืนยันด้วยมนุษย์จนได้ audit เดียวกัน |

## ตรวจรอบสุดท้าย

- W21 ทวน W05 ด้วย `npm run test:pure` ผ่าน 4,234 จาก 4,238 กรณี ไม่มี fail ข้าม 4 กรณีเฉพาะ Windows การเพิ่มกรณี PIN ภายหลังเริ่มรอบนี้ทวนแยกตาม W17 ด้วย
- W22 ทวน `npm run build` บน working tree หลังแก้ตัวกรอง PIN และ POS ผ่าน 168/168 หน้า มี warning ของ middleware, url.parse และ dependency ที่ใช้ Node API ใน Edge Runtime คืนการเปลี่ยน path ชั่วคราวที่ Next สร้างใน next-env.d.ts ตรงตามไฟล์ก่อนเริ่ม
- W23 ทวน inventory-multilocation 18/18 รวม E06 สินค้าเริ่ม 105 และ 25 ส่ง 30 รับแล้วเหลือ 75 และ 55 รับซ้ำได้ WRONG_STATE สถานะ RECEIVED มี audit สามรายการ create, send, receive ของ actor และใบเดียวกัน ดู `.test-output/qa-db/transfer-recheck/inventory-multilocation/db.tap`
- W24 เพิ่ม 10 ชุด DB ที่เปลี่ยนเข้า scripts/tsconfig.db-verification.json ทวน `npm run typecheck:db-verification` และ `npm run typecheck` ผ่านทั้งคู่ หลังแก้ตัวทดสอบทวน restaurant-pos 53/53 บนฐานใหม่ ดู `.test-output/qa-db/restaurant-strict-recheck/restaurant-pos/db.tap`
- B09 ตรวจ [98 หน้า Admin](ADMIN.md) บัญชี platform บน Chromium 390 และ 1366 px รวม 196 ครั้ง ยืนยันภาษาและความกว้างได้ทุกครั้ง แยกการเปลี่ยนหน้า คำขอย่อยที่ถูกปฏิเสธ และผลทวนคู่มือไว้ในรายงานรายหน้า
