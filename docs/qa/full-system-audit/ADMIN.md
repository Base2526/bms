# ตรวจหน้า Admin บนฐานจำลอง

ใช้ Chromium และบัญชี platform admin จำลองที่ login ผ่าน GraphQL บน Next production build ของสำเนาทดสอบ ตั้งภาษาของบัญชีและคุกกี้ให้ตรงกันก่อน login ทวน 98 เส้นทางจาก app/(admin)/admin ที่ไม่ต้องกรอก path parameter บนมือถือภาษาไทย 390×900 และ desktop ภาษาอังกฤษ 1366×900 เปิดด้วย URL โดยตรง รอเนื้อหาและเช็กความกว้าง document, ภาษา, URL หลังเปิด, ข้อผิดพลาด console และ HTTP การตรวจนี้ไม่ได้ทดสอบทุกปุ่มหรือพิสูจน์ยอดในรายงาน

ได้ HTTP 200 ภาษาตรง และหน้าไม่กว้างเกิน viewport ทั้ง 196 ครั้ง ช่องผ่านยืนยันเฉพาะการเปิดหน้า ถ้าเกิดการเปลี่ยนหน้าหรือคำขอย่อยผิดพลาดจะระบุแยกไว้

- บัญชี platform ที่ยังไม่เลือก tenant ไม่มีสิทธิ์ดู AI History โดยตรง ตาม requireAiRequestHistoryAdmin ตรวจเพิ่มโดยใช้บัญชี Administrator ของร้านพบหน้า AI History ในรอบภาษาอังกฤษ
- Board Game ต้องใช้ร้าน board_game_cafe ส่วนคลินิกต้องเปิด pilot และหน้า dev ต้องได้รับสิทธิ์เฉพาะ ชุดทดสอบไม่ได้เปิดระบบเหล่านี้ให้ร้านทั่วไป
- คู่มือไทยพบ ERR_SSL_PROTOCOL_ERROR ใน console ครั้งเดียวเมื่อใช้ HTTP ทวนใหม่แยกสองภาษาผ่าน ไม่พบซ้ำ ดูการตรวจผ่าน Caddy ใน [COSTING](COSTING.md) ข้อผิดพลาดครั้งแรกยังไม่มีหลักฐานว่าเกิดจาก resource ใด

| ID | เส้นทาง | ไทย | อังกฤษ |
|---|---|---|---|
| A001 | `/admin` | ไปที่ /admin/dashboard | ไปที่ /admin/dashboard |
| A002 | `/admin/ai-history` | ไปที่ /admin | ไปที่ /admin |
| A003 | `/admin/ai-quality` | ผ่าน | ผ่าน |
| A004 | `/admin/app-downloads` | ผ่าน | ผ่าน |
| A005 | `/admin/architecture` | ผ่าน | ผ่าน |
| A006 | `/admin/assistant` | ผ่าน | ผ่าน |
| A007 | `/admin/audit` | ผ่าน | ผ่าน |
| A008 | `/admin/auth-settings` | ผ่าน | ผ่าน |
| A009 | `/admin/bank-reconciliation` | ผ่าน | ผ่าน |
| A010 | `/admin/billing` | ผ่าน | ผ่าน |
| A011 | `/admin/board-game` | 400 จาก API | 400 จาก API |
| A012 | `/admin/branch-requisitions` | ผ่าน | ผ่าน |
| A013 | `/admin/clinic` | 404 จาก API | 404 จาก API |
| A014 | `/admin/commission` | ผ่าน | ผ่าน |
| A015 | `/admin/coupons` | ผ่าน | ผ่าน |
| A016 | `/admin/customers` | ผ่าน | ผ่าน |
| A017 | `/admin/dashboard` | ผ่าน | ผ่าน |
| A018 | `/admin/delivery-platforms` | ผ่าน | ผ่าน |
| A019 | `/admin/delivery-provider-settings` | ผ่าน | ผ่าน |
| A020 | `/admin/dev/fake` | 403 จาก API | 403 จาก API |
| A021 | `/admin/dev/sql-console` | ผ่าน | ผ่าน |
| A022 | `/admin/env` | ผ่าน | ผ่าน |
| A023 | `/admin/expenses` | ผ่าน | ผ่าน |
| A024 | `/admin/files` | ผ่าน | ผ่าน |
| A025 | `/admin/fish-intake` | ผ่าน | ผ่าน |
| A026 | `/admin/fish-owner` | ผ่าน | ผ่าน |
| A027 | `/admin/followup-queue` | ผ่าน | ผ่าน |
| A028 | `/admin/followup-rules` | ผ่าน | ผ่าน |
| A029 | `/admin/getting-started` | ผ่าน | ผ่าน |
| A030 | `/admin/inbox` | ผ่าน | ผ่าน |
| A031 | `/admin/inbox/mentions` | ผ่าน | ผ่าน |
| A032 | `/admin/inbox/realtime-diagnostics` | ผ่าน | ผ่าน |
| A033 | `/admin/installer-reports` | ผ่าน | ผ่าน |
| A034 | `/admin/kitchen` | ผ่าน | ผ่าน |
| A035 | `/admin/locations` | ผ่าน | ผ่าน |
| A036 | `/admin/login` | ไปที่ /admin/dashboard | ไปที่ /admin/dashboard |
| A037 | `/admin/logs` | ผ่าน | ผ่าน |
| A038 | `/admin/logs/timeline` | ผ่าน | ผ่าน |
| A039 | `/admin/loyalty` | ผ่าน | ผ่าน |
| A040 | `/admin/mail-log` | ผ่าน | ผ่าน |
| A041 | `/admin/manual` | TLS ทวนแล้วผ่าน | ผ่าน |
| A042 | `/admin/manual/building-materials` | ผ่าน | ผ่าน |
| A043 | `/admin/manual/clinic` | ผ่าน | ผ่าน |
| A044 | `/admin/master-data` | ผ่าน | ผ่าน |
| A045 | `/admin/operations` | ผ่าน | ผ่าน |
| A046 | `/admin/operations-schedule` | ผ่าน | ผ่าน |
| A047 | `/admin/orders` | ผ่าน | ผ่าน |
| A048 | `/admin/payment` | ผ่าน | ผ่าน |
| A049 | `/admin/permissions` | ผ่าน | ผ่าน |
| A050 | `/admin/pharmacy-guidance` | ผ่าน | ผ่าน |
| A051 | `/admin/pharmacy-intake-lab` | ผ่าน | ผ่าน |
| A052 | `/admin/pharmacy-manual` | ผ่าน | ผ่าน |
| A053 | `/admin/pharmacy-protocols` | ผ่าน | ผ่าน |
| A054 | `/admin/pharmacy-protocols/licenses` | ผ่าน | ผ่าน |
| A055 | `/admin/pharmacy-queue` | ผ่าน | ผ่าน |
| A056 | `/admin/pharmacy-review-mockup` | ผ่าน | ผ่าน |
| A057 | `/admin/playground` | ผ่าน | ผ่าน |
| A058 | `/admin/pos-devices` | ผ่าน | ผ่าน |
| A059 | `/admin/pos-manual` | ผ่าน | ผ่าน |
| A060 | `/admin/pos-readiness` | ผ่าน | ผ่าน |
| A061 | `/admin/pos-shifts` | ผ่าน | ผ่าน |
| A062 | `/admin/post/new` | ผ่าน | ผ่าน |
| A063 | `/admin/posts` | ผ่าน | ผ่าน |
| A064 | `/admin/product-labels` | ผ่าน | ผ่าน |
| A065 | `/admin/product-packs` | ผ่าน | ผ่าน |
| A066 | `/admin/product-specs` | ผ่าน | ผ่าน |
| A067 | `/admin/products` | ผ่าน | ผ่าน |
| A068 | `/admin/profile` | ผ่าน | ผ่าน |
| A069 | `/admin/promotions` | ผ่าน | ผ่าน |
| A070 | `/admin/purchase` | ผ่าน | ผ่าน |
| A071 | `/admin/quotations` | ผ่าน | ผ่าน |
| A072 | `/admin/receivables` | ผ่าน | ผ่าน |
| A073 | `/admin/report-schedule` | ผ่าน | ผ่าน |
| A074 | `/admin/reports` | ผ่าน | ผ่าน |
| A075 | `/admin/restaurant-floor` | ผ่าน | ผ่าน |
| A076 | `/admin/restock-subscriptions` | ผ่าน | ผ่าน |
| A077 | `/admin/retail-kiosk` | ผ่าน | ผ่าน |
| A078 | `/admin/retail-local-license` | ผ่าน | ผ่าน |
| A079 | `/admin/retail-local-licenses` | ผ่าน | ผ่าน |
| A080 | `/admin/retail-local-releases` | ผ่าน | ผ่าน |
| A081 | `/admin/retail-local-runtime-releases` | ผ่าน | ผ่าน |
| A082 | `/admin/revisions` | ผ่าน | ผ่าน |
| A083 | `/admin/roles` | ผ่าน | ผ่าน |
| A084 | `/admin/search` | ผ่าน | ผ่าน |
| A085 | `/admin/settings` | ผ่าน | ผ่าน |
| A086 | `/admin/shipment` | ผ่าน | ผ่าน |
| A087 | `/admin/stock-counts` | ผ่าน | ผ่าน |
| A088 | `/admin/stock-models` | ผ่าน | ผ่าน |
| A089 | `/admin/stock-transfers` | ผ่าน | ผ่าน |
| A090 | `/admin/support-diagnostics` | ผ่าน | ผ่าน |
| A091 | `/admin/support-tickets` | ผ่าน | ผ่าน |
| A092 | `/admin/system-health` | ผ่าน | ผ่าน |
| A093 | `/admin/tax-documents` | ผ่าน | ผ่าน |
| A094 | `/admin/tenants` | ผ่าน | ผ่าน |
| A095 | `/admin/users` | ผ่าน | ผ่าน |
| A096 | `/admin/users/new` | ผ่าน | ผ่าน |
| A097 | `/admin/wastage` | ผ่าน | ผ่าน |
| A098 | `/admin/weighted-prices` | ผ่าน | ผ่าน |
