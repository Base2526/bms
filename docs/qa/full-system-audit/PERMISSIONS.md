# สิทธิ์ผู้ใช้และขอบเขตรายงาน 13 ธันวาคม 2569

> 14 ธ.ค. 2569 ดู [ผลหลังรวม develop และแก้เลข migration](POS-RECHECK-2026-12-14.md) ก่อนใช้ข้อมูลเดิมด้านล่าง สถานะทั้งระบบ **PARTIALLY VERIFIED**

ฐาน `e552c62bf` ใช้ PostgreSQL 16 และ Redis 7 บน loopback ที่สร้างใหม่ด้วยรหัสสุ่ม ฐาน `bms_permissions_test` ติดตั้งผ่าน Retail Local migration runner และตรวจ schema readiness ก่อนใช้งาน ใช้ Next production build จากสำเนาแยกและข้อมูลสมมติ ไม่มีการส่งคำสั่งไปยังบัญชีหรือร้านจริง

## การตรวจสิทธิ์

| ID | กรณี | เกณฑ์และผล |
|---|---|---|
| P01 | [permission-catalog-db-contract](../../../scripts/permission-catalog-db-contract.test.mts) | ผ่าน 177/177 กรณีรวม subtest และชุดหลัก จาก `node scripts/run-contract-tests.mjs db permission-catalog` |
| P02 | ทุกค่าใน [BMS_PERMISSIONS](../../../apps/web/lib/bms/permissions.ts) | 174 ชื่อไม่ซ้ำ Administrator ผ่านทุกชื่อ บทบาท Sales ไม่มีสิทธิ์ก่อนให้ จากนั้นให้ทีละสิทธิ์ผ่าน resolver จริง ตรวจว่าบัญชีได้รับเฉพาะชื่อนั้น ทวนหลังเพิกถอนทั้งหมดพบ FORBIDDEN และ 403 ครบ 174 ชื่อ |
| P03 | ตรวจประวัติการเปลี่ยนสิทธิ์ | ตรวจ actor และ target ของ `rbac.set` 175 แถว ตรวจรายการเพิ่ม/ลบรวมตรงทุกสิทธิ์ ร้านที่สองยังคงมีเฉพาะ product.view บทบาท Sales เปลี่ยนสิทธิ์เองไม่ได้ ตรวจชื่อผิดและไม่ยืนยันแล้วไม่มีการเขียน |
| P04 | [report-branch-scope](../../../scripts/report-branch-scope-contract.test.mts) | `node scripts/run-contract-tests.mjs pure report-branch-scope` ผ่าน 12/12 จาก 2 ไฟล์ รวมกรณีทดสอบ REST 5 เส้นทางผ่านตัวจำลองการยืนยันตัวตนและข้อมูลสาขา |
| P05 | ตรวจ TypeScript | ตรวจ strict แยกสำหรับชุด DB ใหม่ผ่าน และเพิ่มชื่อไฟล์ใน `scripts/tsconfig.db-verification.json` |

P01–P03 ตรวจสิทธิ์ส่วนกลางและตัวแก้ไขสิทธิ์โดยใช้ resolver ของ GraphQL กับฐานจริง ไม่สามารถสรุปว่าทุก mutation, REST route หรือทุกปุ่มผ่านทุกบทบาทได้จากชุดนี้ เช่น การลงนามของแพทย์และเภสัชกรยังมีข้อกำหนดประจำโดเมน

## ข้อผิดพลาดที่ทำซ้ำก่อนแก้

ทดสอบด้วยบัญชี Administrator และ Sales ที่เข้าสู่ระบบด้วย `loginAdmin` บนเซิร์ฟเวอร์ในเครื่อง ใช้ร้านที่มีสองสาขา แต่ละสาขาเริ่มด้วยสินค้า 100 หน่วย สาขาแรกขาย 1 หน่วย 100 บาท สาขาที่สองขาย 2 หน่วย 200 บาท ยอดคืนจำลอง 10 และ 20 บาท ทดสอบบัญชีจำกัดสาขาแรกและบัญชีที่ได้รับสิทธิ์ทั้งสองสาขา

| ID | การตรวจ | ก่อนแก้ | ผลที่ต้องได้สำหรับสาขาแรก |
|---|---|---|---|
| P06 | GET /api/bms/reports/inventory | 197 หน่วย | 99 หน่วย |
| P07 | GET /api/bms/reports/sales | 300 บาท | 100 บาท |
| P08 | GET /api/bms/reports/top-products | 3 หน่วย | 1 หน่วย |
| P09 | GET /api/bms/reports/pos-returns และ pos-return-audit | 30 บาททั้งสองเส้นทาง | 10 บาททั้งสองเส้นทาง |
| P10 | bmsPosReturnSummary และ bmsPosReturnAuditSummary | คืนยอดรวมแม้ผู้ใช้ได้รับสิทธิ์เพียงสาขาเดียว | 10 บาททั้งสองคำสั่ง |
| P11 | bmsManagementReport.branches | เลือกสาขาแรกแล้วได้ทั้งสองสาขา | เฉพาะสาขาแรก |
| P12 | /admin/reports เมื่อบัญชีจำกัดหลายสาขา | ได้ PICK_BRANCH แต่หน้าแสดงเพียงข้อความผิดพลาด ไม่มีตัวเลือกทั้ง 1366 และ 390 px | มีตัวเลือกสาขาและอ่านยอดของสาขาที่เลือกได้ |

REST ทั้งห้าตรวจ `report.view` แต่ไม่ได้จำกัดสาขาตามผู้ใช้งาน จึงได้ HTTP 200 แม้ระบุอีกสาขา หลังแก้ใช้ [ตัวตรวจขอบเขตเดียวกัน](../../../apps/web/app/api/bms/reports/scope.ts) ปฏิเสธเมื่อระบุสาขานอกสิทธิ์หรือไม่เลือกสาขาในกรณีที่ต้องเลือก ปรับ [ยอดรายสาขา](../../../apps/web/lib/bms/reports.ts) ให้กรองตามตัวเลือกโดยตรง หน้าเว็บใช้รายการสาขาที่อนุญาตแยกจากตารางยอดขาย และตรวจผลตอบกลับก่อนแสดงยอดคืน สอง query บน Mobile ไม่มีพารามิเตอร์สาขา จึงใช้สาขาเดียวโดยอัตโนมัติหรือปฏิเสธเมื่อจำเป็นต้องเลือกสาขา รายการที่ออกแบบเป็นยอดระดับร้าน เช่น ยอดหนี้สินและ PO ไม่มีสาขา ยังคงความหมายเดิมตามคำอธิบายบนหน้ารายงาน


## ผลทดสอบซ้ำหลังแก้

| ID | สิ่งที่ตรวจผ่านเซิร์ฟเวอร์และเบราว์เซอร์ | ผล |
|---|---|---|
| P06–P09 | GET ทั้งห้าเส้นทางเรียงตามตารางด้านบน | ผ่าน เมื่อไม่เข้าสู่ระบบได้ 401 เมื่อไม่มี `report.view` ได้ 403 เมื่อดูได้ทั้งร้านได้ 197, 300, 3, 30, 30 เมื่อจำกัดสาขาแรกได้ 99, 100, 1, 10, 10 และระบุอีกสาขาได้ 403 ทุกเส้นทาง เมื่ออนุญาตสองสาขาแต่ไม่เลือกได้ 400 เลือกสาขาที่สองได้ 98, 200, 2, 20, 20 |
| P10 | GraphQL สรุปยอดคืนทั้งสองแบบ | ผ่าน สาขาเดียวได้ 10 บาททั้งคู่ บัญชีจำกัดหลายสาขาได้ BAD_USER_INPUT เมื่อไม่มีสาขาที่เลือก |
| P11 | GraphQL รายงานผู้บริหาร | ผ่าน ได้เฉพาะ 00000 จำนวน 1 คำสั่งซื้อ 100 บาท |
| P12 | Chromium ที่ 1366 และ 390 px ภาษาไทย เลือกสาขาที่สองแล้วสลับกลับสาขาแรก | ผ่าน ตรวจผลตอบกลับยอดขาย 200 → 100 บาท ยอดคืนและยอดตรวจสอบ 20 → 10 บาท ตารางรายสาขาได้เฉพาะสาขาที่เลือกทั้งสองครั้ง |
| P13 | Chromium หน้า `/admin/permissions` | Administrator ปิดช่องแก้ไข 174 ช่อง ทดสอบเปิดและปิดครบ 174 ช่องของ Sales ผ่าน DOM ตรวจชื่อสิทธิ์ในกล่องยืนยัน ยกเลิกแล้วไม่มี mutation ยืนยัน 3 ครั้งจาก 1 → 0 → 174 → 0 ตรวจสิทธิ์จาก session เดิมและจำนวนเพิ่ม/ลบในประวัติ `rbac.set` ตรงกันทั้ง 3 ครั้ง เปิดซ้ำที่ 390 px ไม่มีหน้าเลื่อนแนวนอน |
| P14 | GraphQL + REST ทุกบทบาทที่เปิดใช้งานในฐานทดสอบ | Administrator เปลี่ยนสิทธิ์ Cashier, Manager, Pharmacist, Sales และ Warehouse ทีละบทบาทเป็น 0 → 174 → 0 ตรวจรายชื่อครบทุกครั้งและ GET sales ได้ 403 → 200 → 403 ทุกบทบาท เปลี่ยนสิทธิ์ตนเองได้ FORBIDDEN ทุกครั้ง Subscriber ไม่ผ่าน loginAdmin และได้ 401 ที่ GET sales |
| P15 | ตรวจ regression ของรายงาน สิทธิ์ GraphQL สต็อก และภาษา | ผ่าน 124/124 ใน 9 ไฟล์ที่เจาะจง และ `admin-navigation-contract` ผ่าน 26/26 หลังเพิ่มปุ่มปิดข้อความเตือน |
| P16 | เปิดรายงานบนจอ 390 px แล้วตรวจภาพ | พบว่าข้อความอธิบายรูปแบบรายงานถูกบีบจนแสดงเกือบตัวอักษรละบรรทัด ย้ายป้ายหมวดหมู่มาไว้ใต้คำอธิบาย ตรวจซ้ำได้ความกว้างข้อความ 253 px อ่านได้ตามปกติ และไม่มีส่วนเกินแนวนอนทั้ง 390 และ 1366 px |
| P17 | ปิดคำอธิบายรูปแบบรายงานแล้วล้างสาขาที่เลือก | ก่อนแก้ข้อความให้เลือกสาขาถูกปิดไปด้วย แยก React key ของข้อความดังกล่าว ทวนบน production build ในเครื่องทั้ง 1366 และ 390 px พบข้อความให้เลือกสาขาหลังล้างตัวเลือก ปิดข้อความได้ และตัวเลือกสาขายังแสดงอยู่ ดู `last-diagnose.log` |

หลักฐานท้องถิ่นอยู่ใน `.test-output/qa-rbac-20261213/` รวมผล TAP ภาพก่อนและหลัง และบันทึกการตรวจ HTTP, UI และบทบาท ข้อมูล P14 แสดงผลของการปรับสิทธิ์ชั่วคราวในร้านทดสอบ ไม่ใช่ค่าสิทธิ์เริ่มต้นของบทบาท การทดสอบเบราว์เซอร์ P13 ครอบคลุมการกดยืนยันและยกเลิกบนเดสก์ท็อป ที่ความกว้างมือถือทวนการแสดงผลเท่านั้น

## ผลรายสิทธิ์จากชุด P02

รายชื่อด้านล่างมาจากผล TAP ที่ผ่านจริงของการทวนสิทธิ์แยกทีละชื่อ ณ วันที่ตรวจ ไม่ได้รวมสิทธิ์ใหม่หลังจากรอบนี้ เกณฑ์ของแต่ละรายการคือปฏิเสธก่อนให้ อนุญาตเฉพาะรายการนั้นในคำขอใหม่ แล้วปฏิเสธหลังเพิกถอน

| หมวด | จำนวน | ชื่อที่ผ่านเกณฑ์ |
|---|---:|---|
| action | 1 | `action.manage` |
| ai_quality | 2 | `ai_quality.view`, `ai_quality.review` |
| ar | 5 | `ar.view`, `ar.sell`, `ar.collect`, `ar.manage`, `ar.writeoff` |
| bank_reconciliation | 4 | `bank_reconciliation.view`, `bank_reconciliation.import`, `bank_reconciliation.review`, `bank_reconciliation.close` |
| board_game | 11 | `board_game.session.manage`, `board_game.session.override_time`, `board_game.session.cancel`, `board_game.floor.manage`, `board_game.rate.manage`, `board_game.library.view`, `board_game.library.manage`, `board_game.reports.view`, `board_game.pass.manage`, `board_game.offer.manage`, `board_game.identity.reveal` |
| clinic | 9 | `clinic.staff.manage`, `clinic.patient.register`, `clinic.patient.read`, `clinic.appointment.manage`, `clinic.record.read`, `clinic.record.write`, `clinic.record.sign`, `clinic.billing.manage`, `clinic.audit.read` |
| commission | 2 | `commission.view`, `commission.manage` |
| coupon | 2 | `coupon.view`, `coupon.manage` |
| customer | 2 | `customer.view`, `customer.edit` |
| delivery | 6 | `delivery.integration.view`, `delivery.integration.manage`, `delivery.mapping.manage`, `delivery.settlement.view`, `delivery.settlement.manage`, `delivery.dispute.manage` |
| etax | 2 | `etax.view`, `etax.manage` |
| expense | 2 | `expense.view`, `expense.manage` |
| followup | 2 | `followup.view`, `followup.manage` |
| inbox | 4 | `inbox.view`, `inbox.reply`, `inbox.manage`, `inbox.assign` |
| inventory | 6 | `inventory.transfer`, `inventory.requisition.view`, `inventory.requisition.create`, `inventory.requisition.review`, `inventory.count`, `inventory.count.apply` |
| location | 1 | `location.manage` |
| loyalty | 2 | `loyalty.adjust`, `loyalty.settings` |
| member | 2 | `member.view`, `member.manage` |
| operations | 21 | `operations.quality.view`, `operations.quality.manage`, `operations.quality.hold`, `operations.quality.review`, `operations.material.view`, `operations.material.manage`, `operations.material.review`, `operations.roster.manage`, `operations.production.manage`, `operations.production.post`, `operations.standard.manage`, `operations.standard.assess`, `operations.improvement.manage`, `operations.roster.accept`, `operations.handover.manage`, `operations.handover.receive`, `operations.summary.review`, `operations.checklist.view`, `operations.checklist.execute`, `operations.checklist.review`, `operations.checklist.manage` |
| order | 7 | `order.view`, `order.create`, `order.pay`, `order.ship`, `order.cancel`, `order.return`, `order.line.cancel` |
| payment | 4 | `payment.view`, `payment.submit`, `payment.confirm`, `payment.refund` |
| pharmacy | 12 | `pharmacy.assessment.read`, `pharmacy.assessment.assign`, `pharmacy.assessment.request_more_information`, `pharmacy.assessment.review`, `pharmacy.assessment.approve`, `pharmacy.assessment.reject`, `pharmacy.protocol.manage`, `pharmacy.audit.read`, `pharmacy.evidence.read`, `pharmacy.evidence.manage`, `pharmacy.policy.read`, `pharmacy.policy.review` |
| pos | 20 | `pos.sell`, `pos.open_item.sell`, `pos.shift.open`, `pos.shift.close`, `pos.discount.approve`, `pos.device.manage`, `pos.pin.manage`, `pos.staff.manage`, `pos.void`, `pos.cash.movement`, `pos.expense.create`, `pos.expense.personal`, `pos.petty_cash.manage`, `pos.shift.report`, `pos.shift.report.all`, `pos.nosale`, `pos.return.cross_branch`, `pos.return.noreceipt`, `pos.deposit.take`, `pos.deposit.cancel` |
| product | 5 | `product.view`, `product.edit`, `product.spec.publish`, `product.weighted_price.publish`, `product.delete` |
| purchase | 4 | `purchase.view`, `purchase.edit`, `purchase.receive`, `purchase.cancel` |
| quotation | 6 | `quotation.view`, `quotation.create`, `quotation.approve`, `quotation.send`, `quotation.accept`, `quotation.convert` |
| report | 2 | `report.view`, `report.email` |
| restaurant | 6 | `restaurant.floor.manage`, `restaurant.kitchen.update`, `restaurant.check.cancel`, `restaurant.order_intake.manage`, `restaurant.delivery.review`, `restaurant.delivery.handoff` |
| retail | 1 | `retail.kiosk.manage` |
| retail_local | 2 | `retail_local.license.view`, `retail_local.license.manage` |
| retention | 2 | `retention.view`, `retention.manage` |
| shipping | 3 | `shipping.view`, `shipping.create`, `shipping.update` |
| stock | 1 | `stock.adjust` |
| storecredit | 3 | `storecredit.issue`, `storecredit.redeem`, `storecredit.adjust` |
| support | 3 | `support.logs.view`, `support.logs.export`, `support.logs.send` |
| tax | 5 | `tax.document.view`, `tax.document.issue`, `tax.document.adjust`, `tax.period.close`, `tax.setting.manage` |
| user | 2 | `user.view`, `user.manage` |
