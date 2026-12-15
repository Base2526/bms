# ทวนหน้า Admin ตามบทบาท วันที่ 13 ธันวาคม 2569

เปิด 103 เส้นทางต่อบทบาทด้วย Chrome headless ที่ 1366 × 900 ภาษาอังกฤษ บน Next production build และ Caddy HTTPS ในเครื่อง ใช้บัญชีทดสอบแยกคนละ session ทั้ง 5 บทบาท รวม 515 ครั้ง กำหนดสิทธิ์ตามค่าในฐานทดสอบ อ่านรายการจริงอีกครั้งจาก myBmsPermissions ก่อนเริ่มแต่ละบทบาท ดู [การให้และถอนสิทธิ์รายชื่อ](PERMISSIONS.md) และ [ผลผู้ดูแลกับผู้เยี่ยมชม](ROUTES.md)

ตัวเลขในแต่ละช่องเป็นจำนวนปุ่ม แท็บ สวิตช์ และช่องกดส่งที่มองเห็นขณะตรวจ รวมปุ่มส่วนกลางและปุ่มที่ปิดใช้งาน
เครื่องหมาย ↪ คือเปลี่ยนเส้นทาง D คือพบข้อความเกี่ยวกับการจำกัดสิทธิ์บนหน้า P คือมีคำขออย่างน้อยหนึ่งรายการตอบ 403 หรือ GraphQL แจ้งข้อจำกัดสิทธิ์ C คือคำขอบางส่วนมีเงื่อนไขด้านข้อมูล ประเภทร้าน หรือการเปิดใช้ฟีเจอร์ เครื่องหมายอาจเกี่ยวกับส่วนย่อยของหน้า เช่น เมนูแจ้งเตือน จึงใช้สรุปสิทธิ์ทั้งหน้าไม่ได้

รอบแรกพบ React #300 ที่ `/admin/wastage` ของ Cashier และ Pharmacist แม้ HTTP 200 เพราะเรียก Form.useWatch หลังจุดออกจากหน้าสำหรับผู้ขาดสิทธิ์ แก้ลำดับ Hook และทวน 5 บทบาททั้ง 1366 และ 390 px ผ่าน 10/10 โดยสองบทบาทนี้เห็นข้อความจำกัดสิทธิ์ อีกสามบทบาทเห็นหน้าของเสีย ไม่มีข้อผิดพลาดระหว่างทวน ตารางใช้ผลทวนล่าสุดสำหรับแถวนี้ ดู `.test-output/qa-full-20261213/wastage-results.json`

รอบสำรวจแรกพบ HTTP 429 ที่ `/api/logs` ใน 51 รายการระหว่างโหลดหลายหน้าติดกัน ข้อมูลบันทึกฝั่งเซิร์ฟเวอร์อาจไม่ครบ คงการจำกัดอัตราเดิม

ทุกครั้งได้รับเอกสารปลายทาง HTTP 200 และไม่พบล้นแนวนอนเกิน 1 px ขณะสำรวจ หน้าเปล่าชั่วคราว การปฏิเสธ และการพาไปล็อกอินอาจได้ HTTP 200 เช่นกัน ช่องที่ไม่มีสัญลักษณ์หมายถึงไม่พบสัญญาณตามเกณฑ์ขณะเก็บข้อมูล ยังไม่ยืนยันการอนุญาตหรือผลของทุกปุ่ม

| บทบาท | จำนวนสิทธิ์จริงใน fixture | หน้า | จำนวนหน้าที่พบ P |
|---|---:|---:|---:|
| Cashier | 18 | 103 | 33 |
| Manager | 154 | 103 | 6 |
| Pharmacist | 18 | 103 | 29 |
| Sales | 40 | 103 | 13 |
| Warehouse | 20 | 103 | 18 |

| เส้นทาง | Cashier | Manager | Pharmacist | Sales | Warehouse |
|---|---:|---:|---:|---:|---:|
| `/admin` | 23 ↪ | 15 ↪ | 23 ↪ | 21 ↪ | 15 ↪ |
| `/admin/ai-history` | 6 ↪ | 7 ↪ | 6 ↪ | 6 ↪ | 7 ↪ |
| `/admin/ai-quality` | 7 | 9 | 7 | 7 | 8 |
| `/admin/app-downloads` | 6 ↪ | 7 ↪ | 6 ↪ | 6 ↪ | 7 ↪ |
| `/admin/architecture` | 23 ↪ | 15 ↪ | 6 ↪ | 6 ↪ | 14 ↪ |
| `/admin/assistant` | 52 | 53 | 52 | 52 | 53 |
| `/admin/audit` | 7 P | 8 P | 7 P | 7 P | 8 P |
| `/admin/auth-settings` | 23 ↪ | 7 ↪ | 6 ↪ | 6 ↪ | 7 ↪ |
| `/admin/bank-reconciliation` | 7 D | 8 C | 7 D | 7 D | 8 D |
| `/admin/billing` | 21 | 15 | 21 | 6 | 15 |
| `/admin/board-game` | 7 C | 8 C | 7 | 7 C | 8 |
| `/admin/branch-requisitions` | 7 D | 14 | 7 D | 7 D | 11 |
| `/admin/clinic` | 16 DP | 17 DP | 16 DP | 16 DP | 17 DP |
| `/admin/commission` | 7 D | 14 | 7 D | 7 D | 8 D |
| `/admin/coupons` | 7 | 8 | 7 | 7 | 8 |
| `/admin/customers` | 7 DP | 12 | 7 DP | 11 | 8 DP |
| `/admin/dashboard` | 7 | 15 | 7 | 17 | 8 |
| `/admin/delivery-platforms` | 7 | 18 | 7 | 7 | 8 |
| `/admin/delivery-provider-settings` | 6 ↪ | 7 ↪ | 23 ↪ | 6 ↪ | 7 ↪ |
| `/admin/dev/fake` | 23 ↪ | 15 ↪ | 6 ↪ | 6 ↪ | 7 ↪ |
| `/admin/dev/sql-console` | 6 ↪ | 7 ↪ | 23 ↪ | 14 ↪ | 7 ↪ |
| `/admin/env` | 6 ↪ | 7 ↪ | 23 ↪ | 6 ↪ | 14 ↪ |
| `/admin/expenses` | 7 | 14 | 7 | 7 | 8 |
| `/admin/files` | 6 ↪ | 7 ↪ | 23 ↪ | 6 ↪ | 7 ↪ |
| `/admin/fish-intake` | 9 P | 16 | 9 P | 14 | 8 |
| `/admin/fish-owner` | 7 | 19 | 7 | 17 | 8 |
| `/admin/followup-queue` | 7 | 16 | 7 | 14 | 8 |
| `/admin/followup-rules` | 7 | 9 | 7 | 7 | 8 |
| `/admin/getting-started` | 7 DP | 19 P | 7 DP | 18 DP | 19 DP |
| `/admin/inbox` | 14 P | 15 | 14 P | 14 | 15 |
| `/admin/inbox/mentions` | 7 | 11 | 7 | 10 | 11 |
| `/admin/inbox/realtime-diagnostics` | 23 ↪ | 7 ↪ | 23 ↪ | 6 ↪ | 7 ↪ |
| `/admin/installer-reports` | 11 P | 12 P | 11 P | 11 P | 12 P |
| `/admin/kitchen` | 7 P | 10 | 7 P | 9 | 11 |
| `/admin/locations` | 7 D | 13 | 7 D | 7 D | 8 D |
| `/admin/login` | 23 ↪ | 15 ↪ | 23 ↪ | 14 ↪ | 15 ↪ |
| `/admin/logs` | 6 ↪ | 7 ↪ | 23 ↪ | 6 ↪ | 15 ↪ |
| `/admin/logs/[id]/view` | 6 ↪ | 7 ↪ | 23 ↪ | 14 ↪ | 15 ↪ |
| `/admin/logs/timeline` | 23 ↪ | 7 ↪ | 6 ↪ | 6 ↪ | 15 ↪ |
| `/admin/loyalty` | 7 DP | 37 | 7 | 13 | 8 |
| `/admin/mail-log` | 23 ↪ | 15 ↪ | 23 ↪ | 17 ↪ | 7 ↪ |
| `/admin/manual` | 169 | 170 | 169 | 169 | 170 |
| `/admin/manual/building-materials` | 7 | 8 | 7 | 7 | 8 |
| `/admin/manual/clinic` | 7 | 8 | 7 | 7 | 8 |
| `/admin/master-data` | 23 ↪ | 15 ↪ | 23 ↪ | 14 ↪ | 7 ↪ |
| `/admin/operations` | 7 D | 21 | 7 D | 7 D | 19 |
| `/admin/operations-schedule` | 23 ↪ | 7 ↪ | 23 ↪ | 14 ↪ | 7 ↪ |
| `/admin/orders` | 7 DP | 12 | 7 DP | 10 | 11 |
| `/admin/payment` | 7 DP | 12 | 7 DP | 11 | 8 DP |
| `/admin/permissions` | 7 P | 8 P | 7 P | 7 P | 8 P |
| `/admin/pharmacy-guidance` | 9 DP | 32 | 31 | 9 DP | 10 DP |
| `/admin/pharmacy-intake-lab` | 15 P | 16 | 15 | 15 P | 16 P |
| `/admin/pharmacy-manual` | 7 | 16 | 15 | 7 | 8 |
| `/admin/pharmacy-protocols` | 7 | 29 | 28 | 7 | 8 |
| `/admin/pharmacy-protocols/licenses` | 7 | 8 | 7 | 7 | 8 |
| `/admin/pharmacy-queue` | 7 | 14 | 13 | 7 | 8 |
| `/admin/pharmacy-queue/[caseId]` | 7 | 8 | 7 | 7 | 8 |
| `/admin/pharmacy-review-mockup` | 29 | 30 | 29 | 29 | 30 |
| `/admin/playground` | 7 P | 11 | 7 P | 7 | 8 |
| `/admin/pos-devices` | 7 D | 21 | 7 D | 7 D | 8 D |
| `/admin/pos-manual` | 23 | 24 | 23 | 23 | 8 |
| `/admin/pos-readiness` | 7 | 22 | 7 | 7 | 8 |
| `/admin/pos-shifts` | 7 | 9 | 7 | 7 | 8 |
| `/admin/post/[id]` | 23 ↪ | 15 ↪ | 23 ↪ | 6 ↪ | 7 ↪ |
| `/admin/post/[id]/edit` | 23 ↪ | 15 ↪ | 23 ↪ | 14 ↪ | 14 ↪ |
| `/admin/post/new` | 23 ↪ | 7 ↪ | 6 ↪ | 14 ↪ | 7 ↪ |
| `/admin/posts` | 23 ↪ | 15 ↪ | 6 ↪ | 6 ↪ | 7 ↪ |
| `/admin/product-labels` | 7 DP | 17 | 7 DP | 16 | 17 |
| `/admin/product-packs` | 7 D | 14 | 7 D | 13 | 14 |
| `/admin/product-specs` | 17 P | 19 | 17 P | 17 | 18 |
| `/admin/products` | 7 DP | 24 | 7 DP | 16 | 17 |
| `/admin/profile` | 12 | 13 | 12 | 12 | 13 |
| `/admin/promotions` | 7 | 15 | 7 | 15 | 16 |
| `/admin/purchase` | 7 DP | 13 | 7 DP | 10 | 11 |
| `/admin/quotations` | 7 DP | 9 | 7 DP | 7 DP | 8 DP |
| `/admin/receivables` | 9 P | 11 | 7 DP | 9 | 8 DP |
| `/admin/report-schedule` | 23 ↪ | 15 ↪ | 23 ↪ | 14 ↪ | 15 ↪ |
| `/admin/reports` | 7 DP | 17 | 7 DP | 13 | 8 DP |
| `/admin/restaurant-floor` | 7 | 8 | 7 | 7 | 8 |
| `/admin/restock-subscriptions` | 15 P | 16 | 15 P | 15 | 16 |
| `/admin/retail-kiosk` | 7 | 8 | 7 | 7 | 8 |
| `/admin/retail-local-license` | 4 | 5 | 4 | 5 | 5 |
| `/admin/retail-local-licenses` | 23 ↪ | 23 ↪ | 23 ↪ | 14 ↪ | 15 ↪ |
| `/admin/retail-local-releases` | 23 ↪ | 7 ↪ | 23 ↪ | 14 ↪ | 15 ↪ |
| `/admin/retail-local-runtime-releases` | 23 ↪ | 7 ↪ | 23 ↪ | 14 ↪ | 14 ↪ |
| `/admin/revisions` | 7 P | 11 | 7 P | 10 | 11 |
| `/admin/roles` | 7 DP | 32 | 7 DP | 7 DP | 8 DP |
| `/admin/search` | 15 | 16 | 15 | 15 | 16 |
| `/admin/settings` | 23 | 24 | 23 | 23 | 24 |
| `/admin/shipment` | 7 DP | 13 | 7 DP | 10 | 13 |
| `/admin/stock-counts` | 7 D | 10 | 7 D | 7 D | 11 |
| `/admin/stock-models` | 7 P | 11 | 7 P | 10 | 11 |
| `/admin/stock-transfers` | 7 D | 18 | 7 D | 7 D | 18 |
| `/admin/support-diagnostics` | 7 ↪ | 10 | 7 ↪ | 21 ↪ | 8 ↪ |
| `/admin/support-tickets` | 23 ↪ | 15 ↪ | 23 ↪ | 14 ↪ | 15 ↪ |
| `/admin/system-health` | 6 ↪ | 7 ↪ | 6 ↪ | 14 ↪ | 15 ↪ |
| `/admin/tax-documents` | 7 P | 18 | 15 | 16 | 8 P |
| `/admin/tenants` | 7 P | 8 P | 7 P | 7 P | 8 P |
| `/admin/users` | 11 DP | 19 | 11 DP | 11 DP | 12 DP |
| `/admin/users/[id]/edit` | 7 DP | 9 | 7 DP | 7 DP | 8 DP |
| `/admin/users/new` | 10 DP | 8 | 10 DP | 10 DP | 11 DP |
| `/admin/wastage` | 7 D | 10 | 7 D | 10 | 10 |
| `/admin/weighted-prices` | 7 P | 9 | 7 P | 7 | 8 |
