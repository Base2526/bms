# จอสั่งอาหารหน้าร้าน: ใบตรวจ pilot 1 สาขา

เอกสารนี้เป็นเกณฑ์ของ restaurant kiosk ที่มี check/ครัว.
`food_beverage` TAKEAWAY ใช้
[ใบตรวจแยก](retail-kiosk-pilot-checklist.md) และห้ามเปิด restaurant guard
หรือสรุปว่า food/beverage ผ่านจากผลของร้านอาหาร.

สถานะเอกสาร: ขั้นตอนตรวจที่ต้องทำบนฐานที่ restore และฮาร์ดแวร์จริง ยังไม่ใช่ผลผ่านการทดสอบ

`10.156` เพิ่ม fingerprint ป้องกัน replay ของคำขอ assisted และค่า QR รายสาขา
default off เท่านั้น. Pure contract ของ replay ผ่าน แต่ DB contract ที่ apply
migration ซ้ำ, ตรวจ default/constraint/RLS ยังไม่รันเพราะไม่มีฐาน restore ที่
ทิ้งได้. ต้องพิสูจน์ก่อนเปิด assisted pilot; QR self-checkout ยังไม่มี
checkout, stock reservation, provider, staff settlement หรือ Android print job.

Android source pilot แยกจาก Desktop shell: [README](../../apps/kiosk-android/README.md),
[คู่มือปฏิบัติงานตั้งแต่ตั้งเครื่องถึงรายงาน](android-kiosk-operator-guide-th.md),
[คู่มือสาธารณะ Kiosk และ Flow 11 จุด](../ui/learning-center.md#kiosk-pilot-guide),
[แผนงาน](android-kiosk-install-plan-th.md),
[prompt พัฒนา](android-kiosk-implementation-prompt-th.md),
[prompt recheck](android-kiosk-recheck-prompt-th.md) และ
[runbook ติดตั้ง/กู้คืน](android-kiosk-install-runbook-th.md). มี debug APK สำหรับพัฒนา;
ยังไม่มี signed release/MDM policy/หลักฐานจอ Android จริง และสถานะยัง No-Go.

ผลตรวจ source วันที่ 30 พ.ย. 2026: Desktop POS `npm test` ผ่าน 185/185,
`npm run lint` และ Electron setup/recovery smoke ผ่านบน Windows. Kiosk Desktop
`npm test` ผ่าน 11/11, lint, renderer smoke (10 ภาพ desktop/mobile ไทย/อังกฤษ)
และ native-main integration ทั้ง 6 fixture ผ่านบน Windows รวมกรณีผลตรวจ setup ที่มาช้า
หลังยกเลิก และ recovery gate ของทั้ง restaurant/food_beverage ที่ cold start, reload,
renderer crash, Retry และ PIN พร้อมกัน; fixture สำหรับโหมดที่บันทึกไว้
ตรวจว่า Windows คง locked mode. เพิ่มการปฏิเสธ Linux keyring backend ที่ไม่รู้จัก
และตรวจซ้ำก่อนอ่าน/เขียน credential. ผลนี้ยังไม่ใช่ผลทดสอบ Linux/macOS จริง,
ฐาน restore, เครื่องพิมพ์หรือจอสัมผัส และไม่เปลี่ยนสถานะ **No-Go**

ผลตรวจในเครื่องพัฒนา 27 พ.ย. 2026: browser fixture ของ `/kiosk/[token]` ดีไซน์แดง–ขาว
ผ่านที่ 1440×900, 1920×1080, 1080×1920 และ 390×844 px บน production build โดยตรวจ
การกรองหมวดจาก field ใน API fixture, รูปเสีย, ขนาดหมด, modifier บังคับ, ตะกร้า, response หาย,
สถานะคำขอ, idle reset, browser back/bfcache และหน้าเครือข่ายล้ม. ภาพ HOME, MENU, modal,
CART, PENDING/ACCEPTED/REJECTED/EXPIRED, unavailable และ network อยู่ใน
`.test-output/restaurant-kiosk-browser/`. Browser fixture ของ `/pos/restaurant?screen=kiosk`
และ `/admin/restaurant-floor` ผ่านที่ 1440/390 px โดยจำลอง API ใน Playwright
รวมการค้นรหัสคำขอ, หลักฐานแต่ละรายการหลังแยกบิล, บิล/ชำระ, คำเตือนและสถานะเมื่ออ่าน trace ไม่ได้
ไม่ได้ใช้ฐานหรือเครื่อง POS จริง; ภาพอยู่ใน
`.test-output/restaurant-kiosk-pos-browser/` และ
`.test-output/restaurant-kiosk-admin-browser/`. `cd apps/web && npm run gate` ผ่าน:
pure 4,040 (ผ่าน 4,034, ข้าม 6, ล้ม 0), typecheck และ production build ผ่าน.
`cd apps/mobile && npm test -- --runInBand` ผ่าน 524/524, typecheck ผ่าน; Desktop
`npm test` ผ่าน 179/179 และ lint ผ่าน. Kiosk Desktop lint/unit 7/7, Electron smoke,
native-main fixture และ Windows x64 package ผ่าน แต่ installer ล่าสุดยัง `NotSigned`.
ผลเหล่านี้ยังเป็น fixture/automated tests.
ยัง **ไม่ได้ทดสอบ** migration/DB service tests บนฐาน restore, Caddy ingress จริง, Redis หลาย instance,
จอ USB touch, KDS/เครื่องพิมพ์, การชำระเงินจริงหรือใบเสร็จจริง จึงยังเป็น **No-Go**

## ขอบเขตและผู้รับผิดชอบ

หลักฐานที่มาของบิลอยู่คนละชั้นกับ `channel=pos`: ตรวจ Kiosk line link (`10.149`),
staff/QR append-only link และตัวกรอง Orders (`10.152`) ตาม
[decision table](order-origin.md) โดยแยกบิลผสมที่พิสูจน์ได้จากบิลที่มีรายการไร้หลักฐาน
ก่อนใช้จริงต้องพิสูจน์ migration และ POS settlement บนฐาน restore ที่ทิ้งได้;
การผ่าน isolated fixture ไม่ใช่การผ่าน payment/VAT จริง

- ผู้จัดการสาขา: เลือกสาขา เครื่อง POS พนักงานรับคำขอ และอนุมัติเปิด/ปิดจอ
- พนักงานหน้าร้าน: ช่วยลูกค้า เฝ้า badge และค้นรหัสคำขอ ยืนยันโต๊ะ/บิล แจ้งราคาที่เปลี่ยน
- แคชเชียร์: เปิดกะ ใช้ PIN รับคำขอเมื่อพร้อมดำเนินการ เปิดบิลจากแผงจอสั่ง รับเงิน ตรวจใบเสร็จ/เลขรับอาหาร
- ครัว: ตรวจ KDS/station และงานพิมพ์ครัว; เมื่อผลพิมพ์ไม่แน่ใจ ตรวจถาดกับ journal ก่อน retry ด้วยคน
- วิศวกร: เตรียมฐานทิ้งได้ที่ restore จาก dev ที่เหมาะสม ตรวจ migration/rollback/audit และบันทึกผล

การรับคำขอส่งครัว **ก่อน** รับเงิน จึงให้แคชเชียร์รับเมื่อแขกยืนพร้อมชำระหรือพนักงานโต๊ะยืนยันว่าแขกยังอยู่จริง หากแขกไม่จ่าย ให้ผู้จัดการจัดการบิลผ่านการยกเลิก/void เดิมตามสถานะจริง อย่าลบ submission หรือแก้ stock เอง

## หลักฐานเริ่มต้น

บันทึกวันเวลา สาขาทดสอบ (รหัสสังเคราะห์), commit/working-tree hash, ฐาน restore และคำยืนยันว่าไม่ใช่ production, migration ที่ apply, เครื่อง POS/กะ/ผู้ทดสอบ, รุ่น/ขนาด/ความละเอียดจอ, OS/browser, HDMI/USB touch, network path, KDS/station/printer, การตั้งค่าเลขรับอาหาร และรูป/คลิป/SQL assertion พร้อมเวลาแต่ละกรณี อย่าใส่ token, PIN, raw note หรือข้อมูลลูกค้าจริงในหลักฐาน

รอบตรวจทั้งระบบ 7 ธ.ค. 2026 ([ledger](../architecture/kiosk-recheck-2026-12-07.md)) แก้การเก็บรหัสคำขอเมื่อโดน 429,
token ขยะที่กินโควตารวม, ป้ายเครื่องที่ส่งคำขอใน POS, สถานะตรวจแยกตามคำขอบน Mobile และการตรวจ POS ซ้ำทุกครั้งบน Desktop Kiosk
ทั้งหมดเป็นหลักฐานระดับ source/ฐานทิ้งได้ ยังไม่ใช่การรับรองภาคสนาม และ Android ยัง build ไม่ได้ในรอบนั้น

รอบตรวจ connection/printer ในวันเดียวกันมี [ledger เพิ่มเติม](../architecture/kiosk-backend-printer-recheck-2026-12-07.md):
Web ตรวจรูปแบบ JSON/status ก่อนแสดงข้อมูล, จอซ่อนตะกร้าหลังคำขอที่ผลไม่แน่ชัดค้าง 2 นาที,
Desktop/Android แยก protocol error จาก URL ปิดและ PIN ผิด, Android unit/build/lint ผ่าน.
ฐาน restore ท้องถิ่นผ่านชุดทดสอบที่บันทึกใน ledger แล้ว; ยังต้องตรวจฐานเป้าหมายและอนุมัติ migration,
จอเป้าหมาย, KDS และใบเสร็จ/เครื่องพิมพ์จริง; สถานะลูกค้าจริง **No-Go**.

## ฐานข้อมูลที่ทิ้งได้

เพิ่ม `10.147`, `10.148` และ `10.149` ในการ apply/reapply บนฐาน restore: ตรวจ release identity
ไม่ซ้ำ, branch grant composite FK, RLS/grants/revision/audit ภายใต้
`bms_app` ทั้ง tenant GUC ถูก/ผิด/ว่าง และตรวจว่า migration ไม่เผยแพร่
installer ใดเอง; ตรวจ accepted_order_id ผูก tenant/branch ถูกต้อง บังคับใน accept ใหม่
แก้ย้อนหลังไม่ได้ และรายการเก่าที่ไม่รู้ order เดิมยังเป็น NULL; ตรวจ mapping รายบรรทัด
`10.149` ว่า FK/unique/trigger/RLS/revision/grants บังคับสาขาและตัวตนรายการจริง
รีรันแล้วไม่ซ้ำ ห้ามรันบน production

## ไฟล์ติดตั้งและการเผยแพร่

| ขั้นตอน | ผลที่ต้องเห็น | หลักฐาน |
| --- | --- | --- |
| Platform admin อัปโหลด Windows x64 NSIS พร้อม SHA-256 แล้วตรวจไฟล์จริง | release เป็น draft; SHA-256 และ Authenticode มีผลตรวจจริง; unsigned/corrupt เผยแพร่ไม่ได้ | hash, signature status, release id ที่ไม่ใช่ token |
| ตรวจใบรับรองผู้ลงนามกับ allowlist บน server | publish ได้เฉพาะ thumbprint ที่ IT อนุมัติ; ค่าว่าง/ผิดรูป/ใบรับรองอื่นหรือการถอนอนุมัติทำให้ publish/download ถูกปฏิเสธ | thumbprint สาธารณะของใบรับรอง, HTTP code โดยไม่เก็บ credential |
| Publish ให้สาขา pilot แล้วเข้าหลังบ้าน `/admin/restaurant-floor` ด้วยผู้จัดการสาขา | เห็นเฉพาะรุ่นที่เผยแพร่ของสาขานั้น, วันเผยแพร่, ขนาด, hash, minimum OS และคู่มือ | screenshot ที่ตัดข้อมูลอ่อนไหว, HTTP status |
| ลอง session ไม่มีสิทธิ์/ผิดสาขา/ไม่มี session/public kiosk URL, draft/hidden/ID เดา | ไม่ดาวน์โหลด; 401/403/404 ตามเหตุ; Redis rate limit ล้มได้ 503 | HTTP trace ที่ตัด cookie/token |
| ดาวน์โหลดไฟล์ขนาดจริงและตรวจบนเครื่อง IT | stream สำเร็จ, SHA-256 ตรง, Authenticode Valid และ signer ที่อนุมัติ | hash/signature, ขนาดไฟล์, memory profile |
| ติดตั้ง/อัปเกรด/rollback บัญชี OS เดิม, reboot และ OS lockdown | config ที่เข้ารหัสอยู่ครบ; หน้าลูกค้าเปิดได้เฉพาะ URL ที่ผูก; หลุดไป desktop ไม่ได้ | คลิปและ checklist เครื่อง pilot |

ไฟล์ที่เคยแพ็กได้ยัง `NotSigned`: คงเป็น draft จนลงลายเซ็นและทดสอบบน
เครื่องจริงผ่าน ห้ามใช้ gate/build หรือ browser fixture แทนผลนี้

| ขั้นตอน | ผลที่ต้องเห็น | หลักฐาน |
| --- | --- | --- |
| Restore ฐาน dev ที่เหมาะสมใน instance แยก; ตรวจ hostname/database ก่อนเริ่ม | ไม่มีการต่อ production; schema ตั้งต้นครบ | คำสั่ง restore ที่ปิดรหัสผ่าน, fingerprint dump, hostname/db |
| Apply `10.144` และ `10.145` แล้ว reapply | รอบสอง idempotent; ตาราง/index/policy/grant/revision trigger ครบ | log migration, `pg_indexes`, `pg_policies`, `information_schema` |
| สร้าง URL 2 ครั้งสาขาเดียวกันพร้อมกัน | active เพียงหนึ่ง URL; URL เดิมใช้ไม่ได้หลังหมุน/ปิด | SQL count, HTTP status, audit/revision |
| ใช้ `SET ROLE bms_app` กับ tenant GUC ที่ถูก/ผิด/ว่าง และ token-hash GUC | submission ไม่มี GUC ต้องไม่เห็นข้อมูล; locator เห็นเฉพาะ token hash ที่ตรงและ active; ห้ามใช้ token GUC เขียน | SQL matrix, current role/GUC |
| ป้อน kiosk/check ข้าม tenant/branch | composite FK และ service ปฏิเสธ ไม่มีข้อมูลข้ามสาขา | SQLSTATE, count ก่อน/หลัง |
| Submit key เดิมพร้อมกัน/ส่งซ้ำ | submission เดียวและรหัสเดิม | count/idempotency result |
| รับคำขอเดียวกันจาก POS สองเครื่องพร้อมกันและทำให้ response แรกหาย | check/order/reservation/ticket/audit อย่างละชุด; replay ชี้ check เดิม; accepted_order_id ตรง order ที่สร้างใน transaction | row ids/count/stock movement |
| ส่งครัวรอบถัดไปแล้วค้นรหัสคำขอเดิม | accepted_order_id คงเดิม ส่วน current_order_id ชี้รอบล่าสุด; การชำระอ้างบิลและ order ปัจจุบัน ไม่อ้าง order แรกเป็นยอดขาย | before/after SQL และภาพ trace |
| เปิดหน้า Orders หลังส่งคำขอ Kiosk แบบ PENDING/EXPIRED/REJECTED และหลังรับเข้าบิล | สามสถานะแรกยังไม่ใช่ออเดอร์จึงไม่อยู่ใน Orders; บิลที่มี immutable check-item link แสดงรหัสคำขอ Kiosk และลิงก์ไป trace ตามสิทธิ์สาขา; บิลไร้ link ไม่เดาต้นทาง | SQL join รายบรรทัด, GraphQL/HTTP fixture, ภาพ desktop/mobile ไทย/อังกฤษ |
| แยกบิลหลังรับคำขอ แล้วยืนยันว่าบิลต้นทางชำระแล้ว | หลังบ้านแสดงบิลปัจจุบันของแต่ละรายการ; คำขอยังคงให้ตรวจ POS หากรายการที่ย้ายยังไม่ชำระ และเป็น PAID ได้เมื่อทุกรายการมีหลักฐานขายครบ | ภาพ trace, check-item IDs, บิลต้นทาง/บิลลูก, payment IDs |
| 20 บรรทัดโดยบรรทัดท้ายผิด, หมดสต็อก, sold-out, modifier/size เปลี่ยน | transaction rollback; ไม่มี check/order/stock/KDS/audit ครึ่งชุด | before/after SQL และ error |
| DINE_IN ไม่มี check, เปิด check, ย้ายโต๊ะ, split, ปิด check, มี NEW ค้าง, สั่งเพิ่ม | ใช้ได้เฉพาะ check ที่ OPEN/DINE_IN/สาขาถูกและตรง preview; กรณีเปลี่ยนไม่มี partial write | check version/table/opened_at และผลแต่ละกรณี |
| ราคาเปลี่ยนหลัง submit และหลัง preview | ต้องเห็นยอดเดิม/ใหม่; accept ที่ใช้ fingerprint เก่าถูกปฏิเสธ; ยืนยันราคาใหม่ก่อนรับ | ราคา/quote fingerprint, audit ที่ไม่เก็บ note |
| ยกเลิก/return/void หลังส่งหรือหลังขาย | ใช้บริการ POS เดิม สต็อก/เงิน/ตั๋ว/ภาษีสอดคล้อง | movement, payment, receipt/return IDs |

**ยังต้องพิสูจน์:** `10.145` เปลี่ยน RLS fallback ของ `10.144` เป็น fail closed พร้อม token-hash locator ที่ตั้งค่าเฉพาะ transaction ต้องทดสอบภายใต้ `bms_app` และ public API จริงบนฐาน restore ก่อนเปิด URL กว้าง

หลังยืนยันว่า `POSTGRES_HOST`/`POSTGRES_DB` ชี้ instance ที่ restore และทิ้งได้ ให้รัน `BMS_KIOSK_RESTORED_DB=1 node scripts/run-contract-tests.mjs db restaurant-kiosk-db-contract` จาก root (PowerShell ตั้ง `$env:BMS_KIOSK_RESTORED_DB='1'` ก่อน) ชุดนี้ตรวจ reapply migration, RLS ภายใต้ `bms_app`, token locator, unique และ composite FK ใน transaction ที่ rollback ทั้งหมด จากนั้นรัน `node scripts/run-contract-tests.mjs db restaurant-pos-db-contract` ด้วย fixture ร้านอาหารแยก ซึ่งรวมสองคำขอ TAKEAWAY, duplicate accept และ 20-line rollback. ทั้งสองชุดยังต้องรันจริงและเพิ่มหลักฐานของ route/PIN, DINE_IN race, settlement/return และ pickup queue ก่อนผ่าน gate pilot

## จอสัมผัสและเส้นทางจริง

| ขั้นตอน | ผลที่ต้องเห็น | หลักฐาน |
| --- | --- | --- |
| ต่อ HDMI/DisplayPort และ USB touch, reboot | ภาพและ touch ผูกกับจอที่ถูก ไม่แตะแล้วไป POS; kiosk mode กลับมาได้ | คลิปก่อน/หลัง reboot, display map |
| ตรวจ calibration ทั้ง 4 มุม, scaling 100/125/150%, ความละเอียดจริง | ปุ่มขนาด/ตัวเลือก/จำนวน/ส่งแตะได้; ไม่มีปุ่มถูกตัดหรือ horizontal overflow | ภาพ 4 มุม, resolution/scaling |
| เปิดดีไซน์ใหม่ที่ 1080×1920, 1920×1080 และ 390 px | HOME/MENU/modal/CART/STATUS อ่านได้ ปุ่มหลักแตะง่าย sticky cart ไม่บังการ์ดใบสุดท้าย | ภาพแต่ละขนาด, touch recording |
| ตั้งหมวดและรูปใน catalog ของร้าน แล้วลองหมวดว่าง/รูปเสีย | เห็นเฉพาะหมวดจริงจาก `bms_products.category`; เมนูไร้หมวดยังอยู่ใน ทั้งหมด; hero/การ์ดใช้รูปของร้านหรือ fallback กลาง ไม่มีรูป demo หรือป้ายโปรโมชันปลอม | API response ที่ตัด token, ภาพจอ |
| ขนาดราคาถูกหมดและ modifier บังคับ | ราคาเริ่มต้นมาจากขนาดที่ขายได้; ขนาดหมดกดไม่ได้; เพิ่มตะกร้าไม่ได้จนเลือก modifier บังคับ; ราคา modal มาจาก detail API | request/response ที่ตัด token, ภาพ modal |
| เปิด browser kiosk mode และ virtual keyboard ไทย/อังกฤษ | พิมพ์ค้นหา/หมายเหตุได้ focus ไม่หลุด modal; screen reader อ่าน label ที่ใช้ได้ | คลิปและรายการปัญหา |
| เลือกทั้งโหมด เมนูหลายขนาด modifier บังคับ ภาพโหลดไม่ขึ้น | การ์ดหลายขนาดบอก “ราคาเริ่มต้น”; modifier ที่บังคับต้องเลือก; ภาพล้มไม่บังชื่อ/ราคา | screenshot สองภาษาและเมนูตัวอย่าง |
| ส่งแล้วกดซ้ำ, ตัด Wi-Fi ระหว่างส่ง, refresh/back/restart | ไม่สื่อว่าแน่นอนว่าล้ม; พนักงานค้นรหัสก่อนคีย์ใหม่; ลูกค้าคนถัดไปไม่เห็น cart/note/status เดิม | network trace, screen recording, submission/check count |
| ปล่อยจอไม่มีการใช้งาน 2 นาที และลอง browser back | กลับหน้าแรก ไม่มีข้อมูลก่อนหน้า | คลิปพร้อมเวลา |
| เปิดกะ ใช้ PIN ถูก/ผิด/ไม่มีสิทธิ์/ผิดสาขา; ปิดกะ | รับ/จัดการ URL ได้เฉพาะผู้มีสิทธิ์และกะเปิด; Web/Desktop/Mobile แสดงจำนวนจาก server ก่อนปิดกะและให้ตรวจรหัส pending (ถ้าอ่านไม่ได้ต้องบอกว่าไม่ทราบ ไม่แสดง 0); ปิดกะสุดท้ายพักคำขอใหม่ชั่วคราวโดยไม่ปิด URL | POS/HTTP/audit screenshot |
| API จำนวนคำขอค้างตอบไม่ครบหรือผิดรูปแบบก่อนปิดกะ | POS เตือนว่าอ่านจำนวนไม่ได้และให้ตรวจ inbox; ห้ามแสดง 0 เหมือนตรวจแล้ว | HTTP fixture และภาพ modal |
| สองกะเปิดในสาขา ปิดหนึ่งกะ แล้วปิดกะสุดท้าย เปิดกะใหม่ด้วย PIN พนักงานใหม่ | กะอื่นยังเปิดจอสั่งรับคำขอได้; เมื่อหมดกะจอพักรับคำขอใหม่และรักษา PENDING เดิม 30 นาที; เปิดกะใหม่กลับมาพร้อมด้วย URL/credential/PIN ดูแลจอเดิม | HTTP/status และรหัสคำขอที่ปิดข้อมูลลับ |
| TAKEAWAY สองคำขอติดกัน | ค้นแต่ละรหัส เปิดบิลตรงใบ ชำระเงินแยกและพิมพ์ใบเสร็จถูกใบ | รหัส→check→order→receipt ทั้งสอง |
| DINE_IN เปิดโต๊ะก่อนรับ, split/move/close ระหว่าง preview | UI บอก area/โต๊ะ/เลขบิลและบังคับยืนยัน; server ปฏิเสธ stale preview | คลิป/SQL before-after |
| KITCHEN_WORKFLOW เปิด/ปิด, station, KDS, printer timeout | ตั๋วตาม branch/station; ไม่พิมพ์ซ้ำอัตโนมัติเมื่อผลไม่แน่ใจ | KDS screenshot, print journal, ถาดจริง |
| รับ cash/split tender, VAT/ส่วนลดที่ต้องอนุมัติ, receipt | ยอดจริง/ภาษี/ส่วนลด/เงินทอนจาก POS; kiosk ไม่รับเงิน | receipt และ settlement response |
| เลขรับอาหารปิด/เปิด, ออกเลขล้มหลังขาย, issue-again, READY/call/collect | ไม่สร้างเลขจากรหัสคำขอ; ขายสำเร็จไม่กลายเป็นล้ม; retry คืนเลขเดิม | order/queue ids, จอคิว, ใบเสร็จ |
| หมุน/ปิด URL ขณะมี pending | URL เก่าตอบ 410; จอเก่าล้างข้อมูลและบอกให้ติดต่อพนักงาน; pending ไม่เข้าครัว | HTTP/status, audit, ticket count |
| Desktop เปิด `/pos/restaurant?screen=kiosk` จาก pairing จริงและเน็ตหลุด | ค้นรหัส เปิด check ที่ผูก และกลับมา refresh ได้; journal บันทึก route แต่ไม่มี token/PIN/note | คลิป Desktop, journal ที่ redacted |
| Mobile Restaurant Ops → จอสั่งอาหาร บนเครื่องจับคู่ | badge/เสียงขึ้นภายในรอบ poll; ค้นรหัสนอก 100 แถว; quote ราคา/ตัวเลือก/โต๊ะหลัง split ตรง server; รับ/ปฏิเสธด้วย PIN และเปิด check ที่ผูกไป Checkout ได้ | คลิป iOS/Android, GraphQL trace ที่ตัด PIN, check/receipt ids |
| หลังบ้านหน้าจัดผังร้านเลือกสาขาที่มี/ไม่มี URL | แสดงสถานะและ pending count เฉพาะสาขาที่มีสิทธิ์; URL เดิมไม่ปรากฏ; ลิงก์พาไป POS เพื่อจัดการจอ | ภาพสองสาขา, denial ข้ามสาขา |
| หลังบ้านค้นรหัสคำขอ TAKEAWAY และ DINE_IN ก่อนและหลังชำระ | PENDING ไม่เป็นยอดขาย; ACCEPTED มี mapping ครบทุกบรรทัด; PAID ต้องมี order item บนบิล PAID, order COMPLETED และ paid_at สำหรับทุกรายการ; payment ID/ใบเสร็จด้านบนเป็นของบิลตอนรับคำขอเท่านั้น; เลขรับอาหารแสดงเมื่อมีจริง | รหัสคำขอ→submission→check-item→current check/order→payment→receipt→queue ที่ตัด note/PIN/token |
| ส่งครัวรอบใหม่, แยก/รวมบิล, ยกเลิก/คืนบางส่วนหรือทั้งหมด แล้วค้นรหัสเดิม | check-item ID คงเดิม ขณะที่บิลและ order ปัจจุบันเปลี่ยนได้; คืนบางส่วน/หลักฐานไม่ครบไม่แสดง PAID; คำขอเก่าที่ไม่มี mapping เป็น REVIEW | before/after IDs, return quantities และสถานะจาก DB/POS |
| ใช้ manager ผิดสาขาหรือปิดเน็ตระหว่างดู trace | API ปฏิเสธ 403 หรือจอแจ้งตรวจ POS; ไม่แสดงผลเก่าราวกับเป็นสถานะใหม่ | HTTP status, screenshot สองสาขา |

## Go / No-Go

### Desktop Kiosk shell และ PIN ดูแลจอ (เพิ่มใน pilot gate)

บนฐาน dev restore ที่ทิ้งได้และยืนยัน host/database แล้ว รัน `BMS_KIOSK_RESTORED_DB=1 node scripts/run-contract-tests.mjs db restaurant-kiosk-device-db-contract` จาก root (PowerShell ตั้ง environment variable ก่อนรัน) เพื่อพิสูจน์ `10.146` และ `10.150`, การลงทะเบียนหลายเครื่องพร้อมกัน, การลอง PIN, การล็อก, การเปลี่ยน PIN, การหมุน credential และ audit; ถ้าไม่มีฐานดังกล่าวให้บันทึกว่า **ไม่ได้ทดสอบ**

| ขั้นตอน | ผลที่ต้องเห็น | หลักฐาน |
| --- | --- | --- |
| Apply/reapply `10.146` แล้ว `10.150` บนฐาน restore ที่ทิ้งได้ | ลงทะเบียน active ได้อย่างน้อย 3 เครื่องต่อสาขา, hash credential ไม่ซ้ำ, FK, grants, RLS เมื่อไม่มี tenant GUC, locator เฉพาะ credential, revision ไม่มี hash | SQL assertion และ migration log |
| ลงทะเบียนเครื่องในหลังบ้านเฉพาะสาขาที่มีสิทธิ์ ตั้ง PIN และคัดลอกรหัสเครื่องครั้งเดียว | รายการแสดงสถานะ/เวลาเปลี่ยน แต่ไม่แสดง PIN/hash; ผู้ไม่มีสิทธิ์หรือผิดสาขาถูกปฏิเสธ | ภาพหลังบ้านและ HTTP status ที่ปิดบัง credential |
| ติดตั้ง URL จาก POS และรหัสเครื่องบน Desktop Kiosk | backend ยืนยันว่าสาขาเดียวกันก่อนเปิด `/kiosk/[token]`; guest ไม่มี preload/IPC/POS token | ภาพจอ, process inspection, network trace ที่ปิด token |
| เปิด 2–3 เครื่องในสาขาเดียวด้วย URL เดียวกันและรหัสคนละตัว; เพิกถอน/หมุนรหัส/เปลี่ยน PIN เครื่อง A | เครื่อง B/C ยังใช้ได้; เพิ่มเครื่องไม่หมุน URL หรือทำคำขอค้างหมดอายุ; หมุนหรือปิด URL ระดับสาขากระทบทุกเครื่องและคำขอค้าง | HTTP status, audit และภาพจอที่ปิดบังรหัส |
| กรอก PIN ถูก/ผิด 5 ครั้งพร้อมกัน/ล็อก/เปลี่ยน PIN/เพิกถอนเครื่อง | ถูกเปิดตั้งค่าได้ 2 นาทีเท่านั้น; PIN เก่าและ credential เก่าใช้ไม่ได้; customer page ปิดเมื่อเพิกถอน | วิดีโอ, audit ที่ไม่เก็บ PIN, count/lock timestamp |
| ปิดหน้าตั้งค่า, restart แอป, เน็ตล้ม, secure storage เสีย | ไม่คืนสถานะปลดล็อก; PIN ที่ตรวจไม่ได้ fail closed; IT กู้ผ่านบัญชี OS โดยไม่ลบคำขอขาย | คลิปและคู่มือ recovery |
| จับคู่/เปิดใหม่, รีโหลด, renderer crash, ย่อและกลับจอลูกค้า | ทั้ง URL ร้านอาหารและ food/beverage ต้องปิด guest รอพนักงานตรวจคำขอรอรับ/ล่าสุดใน POS และผ่าน PIN ดูแลจอที่ server ตรวจใหม่; Retry อย่างเดียวเปิดไม่ได้ | Electron fixture แยก workflow และคลิปเครื่องจริงพร้อมรหัสที่ตัดข้อมูล |
| โหลดหน้าลูกค้าช้าระหว่างเปิดหน้า PIN/กู้จอ; HTTP 429, Redis 503, timeout, server 5xx, URL ผิดสาขา | callback เก่าไม่แย่งหน้าจอ; ข้อความระบุเหตุและการแก้ที่ตรงกัน; 429 ไม่แสดงเป็น PIN ล็อก | คลิปและ HTTP trace ที่ไม่เผย token/PIN |
| ต่อ HDMI/USB touch, calibration, scaling, reboot และกลับจากเน็ตล้ม | จอลูกค้าแสดงถูกต้อง, ตั้งค่าต้องใช้ PIN, พนักงานตรวจคำขอใน POS ก่อนคีย์ซ้ำ | คลิป/ภาพจอและรหัสคำขอที่ตัดข้อมูล |
| ตรวจ Windows edition และเลือก OS lockdown สำหรับ Electron | แยกบัญชีจอลูกค้าแบบ standard จาก IT admin; ถ้าใช้ Shell Launcher ต้องเป็น edition ที่รองรับและตั้งนโยบายล็อกเพิ่ม; ทดสอบ Alt+Tab/Alt+F4/Windows key/USB keyboard | edition/build, policy, วิดีโอทุกปุ่ม; อ้างอิง Microsoft Learn ใน README ของแอป |
| อัปเกรด/rollback installer และ login/reboot ด้วยบัญชีจอลูกค้า | เปิดเองหลัง sign-in, URL encrypted เดิมยังอ่านได้เมื่อ upgrade, downgrade ไม่ทำ config เสียเงียบ | installer hash/version, screenshot หลัง reboot, ผล getLoginItemSettings/OS policy |

ชุด Electron smoke ใช้ fixture และหน้าต่างที่สร้างในเครื่องพัฒนาเท่านั้น ไม่เท่ากับการทดสอบจอ 1080×1920, USB touch หรือเครื่องพิมพ์จริง
GUI integration fixture แยกชื่อแอปและ userData ชั่วคราวจาก BMS Kiosk ที่ติดตั้งอยู่ เพื่อไม่แย่ง single-instance lock หรือแตะ config ของจอจริง

### Android Kiosk shell (source pilot; PENDING HARDWARE)

วันที่ 30 พ.ย. 2026: `apps/kiosk-android` รัน JVM tests 19/19 และ instrumentation
tests 5/5 บน Pixel_6a API 37 emulator แยกข้อมูล ผ่าน และ 5/5 บน AVD แยกที่ใช้
skin Pixel 9 Pro ขนาด 1280×2856/480 dpi กับ API 37 ผ่าน, lint ไม่พบ issue,
และ build debug APK กับ Android test APK ได้. หน้าตรวจ POS และกรอก PIN อยู่หน้าเดียว;
emulator ไม่มี DPC จึงเปิด guest ภายใต้ lock task ไม่ได้. การกดสัมผัสบนจอจริง,
DPC/lock task บนรุ่นเป้าหมาย, signed release และ end-to-end บนจอจริง
**ยังไม่ได้ทดสอบ**. ไม่มีรุ่นจอหรือ MDM ที่เลือก. หน้าตั้งค่าผ่านการตรวจ inset
ของ status bar/รอยบากและการเลื่อนเหนือคีย์บอร์ดบน emulator ขนาดปกติและจอแคบ
พร้อมตัวอักษร 1.3 เท่า; ยังต้องตรวจคีย์บอร์ดไทยและรอยบากบนเครื่องจริง.
AVD API 37 อีกชุดหนึ่งตั้ง DPC fixture เป็น Device Owner, allowlist เฉพาะ DPC
fixture กับแพ็กเกจ Kiosk debug, ตรวจ `isLockTaskPermitted()` เป็นจริง และเมื่อ
เปิดแอป `mLockTaskModeState=LOCKED`; ยังไม่ได้ใช้ URL/รหัส fixture เพื่อเปิด
guest WebView หรือทดสอบคำขอ end-to-end.

วันที่ 1 ธ.ค. 2026: debug APK `0.1.0-pilot.6` มีตัวเลือกทดสอบ server บนโทรศัพท์
ส่วนตัวโดยไม่ใช้ DPC หลังจับคู่เครื่อง ตรวจสาขา ทบทวน POS และยืนยัน PIN กับ server
พร้อมคำยอมรับแยกว่าเครื่องไม่ถูกล็อก โหมดนี้อยู่ใน debug package เท่านั้น;
release ยังต้อง `LOCK_TASK_MODE_LOCKED` ตามเดิม ตัวเลือก launcher แยก
**BMS Kiosk · Server** กับ **BMS Kiosk ออฟไลน์** เพื่อไม่ให้เข้าใจว่า synthetic
`PENDING` เป็นคำขอจริง การจับคู่เครื่องอ่านเฉพาะชื่อร้าน/สาขาจาก token ที่
server ตรวจ ไม่อ่านเมนูเต็มผ่านตัวอ่าน native ที่จำกัด 16 KiB; จอลูกค้าโหลด
catalog จาก server หลังผ่านการตรวจเครื่องและ PIN แล้ว JVM tests 21/21,
Android instrumentation 7/7 บน emulator,
lint และ build debug ผ่าน แต่ยังไม่มี tenant/DB fixture ที่แยกและกู้คืนได้
จึง **ยังไม่ได้ทดสอบ DB หรือคำขอจริงตั้งแต่ Android → POS → check → payment**;
ยังไม่ได้ทดสอบบนโทรศัพท์/จอจริง โหมดนี้ไม่เปลี่ยนสถานะ No-Go.

งานต่อวันที่ 1 ธ.ค. 2026: `0.1.0-pilot.10` เปลี่ยน guest ร้านอาหารใน Android
เป็น UI native ที่เรียก public restaurant Kiosk API สำหรับเมนู รายละเอียด
modifier ตะกร้า ส่งคำขอ และ private status โดยไม่มี device credential ในคำขอ
guest. คำขอที่ผลไม่แน่ชัดเก็บ body/key แบบเข้ารหัสและ retry ด้วย key เดิม;
สถานะชำระเงินอ่านจาก POS-backed status เท่านั้น และ QR ยังปิด. เส้นทาง
food/beverage retail ยังคงเป็น WebView. การทดสอบ parser, emulator และการ build
ไม่ใช่หลักฐาน Android → server → POS → check/order; ยังต้องมี tenant/DB fixture
ที่แยกและกู้คืนได้ รวมถึงจอ Android/MDM เป้าหมายก่อนเปลี่ยน No-Go.
ผลตรวจ APK รุ่นนี้: JVM 30/30, lint 0 errors/9 warnings, emulator แยก 9/9;
ภาพหน้าสถานะ server ขัดข้องไทย/อังกฤษเก็บใน Android build output. ภาพนี้ใช้
fixture ตอบ 503 เพื่อพิสูจน์ UI เมื่อผิดพลาด ไม่ได้พิสูจน์เมนูหรือคำขอจริง.

หลังรวม PR งาน printer: Android maintenance เพิ่มการค้นหา DNS-SD/กรอก private
IPv4 สำหรับ LAN ESC/POS, ตรวจ `DLE EOT` และพิมพ์ใบ **ทดสอบ** ภาษาไทย/QR;
ยังไม่มีงานพิมพ์ใบเสร็จจริง. หน้าลูกค้า native แสดงสถานะคิวจาก POS/KDS
เมื่อ private status ยืนยัน `PAID`; เลขคิวที่ยังไม่ออกต้องแจ้งพนักงาน.
ข้อเสนอ self-checkout และ gate อยู่ใน [แบบระบบ](android-kiosk-self-checkout-design-th.md).
ผลทดสอบ source printer บน branch เดิมวันที่ 30 พ.ย.: Android JVM 21/21,
Web gate 4,062 ผ่าน/6 ข้าม และ browser fixture 8 ขนาดจอผ่าน; ตัวเลขนี้
เป็นผลก่อนรวม native guest flow และไม่ใช่ผลทดสอบเครื่องพิมพ์จริง.
หลังรวมทั้งสองงานวันที่ 1 ธ.ค. รัน Android JVM 32/32, lint, debug app และ
Android test APK ผ่าน; `adb devices` ไม่พบเครื่องในรอบนี้ จึงยังไม่ใช่ผล
instrumentation หรือเครื่องพิมพ์จริงของโค้ดที่รวมแล้ว.
`cd apps/web && npm run gate` หลังรวมผ่าน pure 4,063/4,069 (6 ข้าม,
0 ล้มเหลว), typecheck และ build; browser fixture ของร้านอาหารผ่าน 8 ขนาดจอ
ทั้ง desktop/mobile ด้วย API จำลอง. ยังไม่ได้ตรวจเงินจริง/DB restore/เครื่องพิมพ์จริง.

| ขั้นตอน | ผลที่ต้องเห็น | หลักฐานที่ยังต้องเก็บ |
| --- | --- | --- |
| รัน instrumentation test บน debug app เครื่องทดสอบ และตรวจ backup policy | Keystore roundtrip, tamper fail closed; manifest และ restore test ยืนยันว่า credential ไม่ถูกสำรอง/ย้ายเครื่อง | device/build, test report และ manifest/restore evidence ที่ไม่มี credential |
| provision 2 จอ URL สาขาเดียว credential แยกกัน | bind แยก, revoke จอ A ไม่กระทบ B, rotate URL กระทบทั้งคู่ | server audit, redacted network trace |
| Android native ส่งคำขอพร้อมหลักฐานเครื่องหลัง `10.155` | Trace แสดง device record ของเครื่องที่ส่งจริง; คำขอ public/legacy เป็น unknown; credential อีกสาขาหรือถูก revoke ใช้ไม่ได้; replay จากเครื่องอื่นไม่ย้ายคำขอ | restored-DB/FK/RLS, API และ Android network trace ที่ปกปิด credential |
| DPC allowlist และ lock task บนรุ่นจริง | ลูกค้าออกด้วย Home/Back/gesture/notification/USB ไม่ได้; IT กู้ได้ | policy revision, คลิปบนเครื่องจริง |
| ส่ง proposal → POS accept → KDS → payment/receipt | ขอบเขตธุรกิจอยู่ที่ Web/POS, ส่งซ้ำได้คำขอเดิม | restored DB/POS/KDS/receipt fixture |
| คู่มือผู้ปฏิบัติงานซ้อมตั้งค่า → สั่ง → POS → คิว → รายงาน | บันทึกผลทุกแถวใน [ใบซ้อมภาษาไทย](android-kiosk-operator-guide-th.md) รวม Products, สาขา, PIN, LAN printer, POS receipt และเวลาส่งคำขอ/เวลาชำระ | รหัสคำขอ/บิลที่ปกปิดข้อมูล, เวลา, ผลผ่าน/ไม่ผ่าน/ไม่ได้ทดสอบ; ไม่มี URL, PIN หรือข้อมูลลูกค้า |
| Android ตรวจรายการก่อนส่ง | quote ใหม่มาจาก server, แสดงสาขา/บรรทัด/ยอด, fingerprint เปลี่ยนเมื่อราคา/ตัวเลือก/สาขาเปลี่ยน, คำขอใหม่ถูกปฏิเสธเมื่อ quote เปลี่ยน | API/Android contract, browser fixture และ DB ที่กู้คืนได้; quote นี้ไม่กันสต็อกหรือพิสูจน์ยอด POS |
| Android ส่งคำขอแล้วปล่อยจอ 2 นาที | จอซ่อนรหัสคำขอ/ชำระ/คิว; คำขอยังคงใน server และ attempt เข้ารหัสบนเครื่อง; พนักงานตรวจ POS และผ่าน PIN ดูแลจอก่อนล้าง attempt เพื่อเริ่มลูกค้าคนถัดไป | วิดีโอเครื่องจริงก่อน/หลัง idle, POS trace และทดสอบ reboot/เน็ตหลุด; source/JVM build ไม่พิสูจน์การซ่อนจริง |
| ตั้งค่า LAN printer ด้วย PIN ดูแลจอ; ค้นหา/กรอก IP, ตรวจสถานะ, พิมพ์ใบทดสอบ | ต้องเห็นกระดาษจริง ภาษาไทยและ QR สแกนได้; กระดาษหมด/ฝาเปิด/timeout ไม่กลายเป็นผลสำเร็จ | รุ่น printer/firmware, ภาพถาด, scan result, network trace ที่ตัดข้อมูล |
| network 429/503/TLS, revoke/PIN change, sleep/reboot/update | ไม่เปิด guest ผิดสถานะ, ไม่ล้าง cart ชั่วคราว, ไม่ submit ซ้ำ, signed update/recovery ได้ | คลิปและ HTTP trace ที่ตัด token/PIN |
| kill process/reboot ระหว่างส่ง proposal ที่ผลตอบรับไม่แน่ชัด | startup review gate ปิด guest; พนักงานค้น POS, ยืนยันด้วยคนและผ่าน PIN ก่อนเริ่มคำขอใหม่; ไม่มี auto retry | ทดสอบบนจอจริง, idempotency key ที่ตัดข้อมูล, POS proposal audit; source gate มีแล้วแต่ Web page ยังเก็บ retry key ใน memory |

**Go เฉพาะ pilot มีพนักงานกำกับ 1 สาขา** เมื่อฐาน restore ผ่านทุกกรณี P0 ที่มีเงินจริง/สต็อก, จอ touch + POS + KDS/เครื่องพิมพ์ + receipt/queue ผ่านจริง, พนักงานซ้อม fallback, มีผู้เฝ้าคำขอทุกช่วงเปิดจอ และผู้จัดการลงชื่อรับความเสี่ยงที่ยังเหลือ หากข้อใดไม่มีผลทดสอบ ให้เป็น **No-Go** แม้ `npm run gate` ผ่าน

**QR self-checkout No-Go (1 ธ.ค. 2026):** เจ้าของระบบแจ้งว่ายังไม่มี merchant/sandbox provider, ยังไม่เลือกรุ่น Android/เครื่องพิมพ์ และยังไม่อนุมัติ backend auto settlement. Pilot ต้องให้พนักงานที่มีสิทธิ์ยืนยัน POS ด้วย PIN ของตน. ต้องมีบัญชี provider สำหรับสาขาทดสอบ, สัญญา webhook/lookup/refund ที่ตรวจสอบได้, อุปกรณ์จริง และผลทดสอบเงิน/กระดาษก่อนเปิด QR หรือรับรองว่าใบเสร็จพิมพ์ได้.

หลักฐาน source รอบ `10.155`: Web gate ผ่าน pure 4,065/4,071 (6 ข้าม) และ build;
Android JVM 34/34 กับ lint ผ่าน; browser fixture หน้า trace ไทย/อังกฤษ 1440/800/390 px
และ in-app manual ไทย/อังกฤษ 1440/390 px ผ่าน. DB contract เริ่มไม่ได้เพราะไม่มี
`POSTGRES_HOST`/`POSTGRES_DB` สำหรับฐาน restore; `adb devices` ว่างและไม่มี
emulator executable ใน SDK รอบนี้. ยังไม่มี provider sandbox, กระดาษจริง,
POS/KDS end-to-end หรือ MDM บนเครื่องเป้าหมาย จึงไม่เปลี่ยน Go/No-Go.

หลักฐาน source รอบ `10.156` (1 ธ.ค. 2026):
`cd apps/web && node ../../scripts/run-contract-tests.mjs pure restaurant-kiosk-contract`
ผ่าน 17/17; `npx tsc --noEmit` ผ่าน; `cd apps/web && npm run gate` ผ่าน
pure 4,066/4,072 (6 ข้าม), typecheck และ production build; และ
`node scripts/android-kiosk-manual-browser-smoke.mjs` ผ่าน 4 รูปแบบ
(ไทย/อังกฤษ × 1440/390 px) บน local build โดยจำลอง admin API เท่านั้น.
`restaurant-kiosk-db-contract` มี assertion ใหม่สำหรับ reapply/default/
constraint แต่ **ไม่ได้รัน** เพราะยังไม่มีฐาน PostgreSQL restore ที่ทิ้งได้.
ไม่มีหลักฐาน provider, POS settlement ใหม่หรือกระดาษจาก Android; Go/No-Go
ไม่เปลี่ยน.
Pure contract อีกชุดสำหรับ binding ของ provider attempt, late/duplicate result
และ print UNKNOWN ผ่าน 3/3 ด้วย
`cd apps/web && node ../../scripts/run-contract-tests.mjs pure restaurant-kiosk-self-checkout-policy-contract`;
`npx tsc --noEmit` ผ่านหลังเพิ่มชุดนี้. ยังไม่มี adapter ที่ใช้ contract
ดังกล่าว จึงไม่ใช่ผลทดสอบรับเงินหรือพิมพ์ใบเสร็จ.

Recheck source รอบถัดมา: Android ส่ง quote version `1` ในคำขอใหม่และคง body
เก่าสำหรับ replay; public/private guest status จำกัด 24 ชั่วโมงและ `no-store`;
manager trace ไม่แสดง PAID/สถานะคิวจากบิล void หรือบิลที่ไม่มี payment ยืนยัน.
ยังต้องพิสูจน์ replay พร้อมกัน, RLS และ SQL read บนฐาน restore ที่ทิ้งได้;
pure tests ไม่ยืนยัน transaction หรือ payment ใน PostgreSQL.

Recheck ความเป็นส่วนตัวของ Android: source เดิมไม่ reset จอหลังส่งคำขอ ทำให้
สถานะ/คิวค้างเห็นได้เมื่อไม่มีคนแตะจอ. แก้ให้หลัง idle 120 วินาทีซ่อน
รายละเอียดโดยเก็บ attempt เดิม และเพิ่มทางให้พนักงานตรวจ POS ผ่าน PIN
แล้วล้าง attempt ก่อนเปิดลูกค้าคนถัดไป. `:app:testDebugUnitTest :app:lintDebug`
ผ่าน JVM 34/34 และ lint; ยังไม่ได้ทดสอบ idle บนเครื่อง Android จริง.
เพิ่ม instrumentation สำหรับสถานะจำลองที่แสดงคิวก่อน idle แล้วตรวจว่า
หน้าพักซ่อนรหัส/คิวและยังเก็บ encrypted attempt; test APK compile ผ่าน
แต่ `adb devices` ว่าง จึง **ยังไม่ได้รัน** instrumentation นี้.
`cd apps/web && npm run gate` ผ่าน pure 4,070/4,076 (ข้าม 6), typecheck
และ production build; คู่มือ `/admin/manual` บน browser fixture ไทย/อังกฤษ
1440/390 px ผ่าน 4/4. ผลนี้ไม่พิสูจน์การกู้คำขอหรือการซ่อนจอบนเครื่องจริง.

ผลตรวจ source รอบนี้ (1 ธ.ค. 2026):
`cd apps/web && npm run gate` ผ่าน pure 4,070/4,076 (ข้าม 6), typecheck
และ production build. Narrow contracts ของ kiosk request, payment และ trace
ผ่าน 17/17, 4/4 และ 5/5 ตามลำดับ. Android ใช้ JDK/SDK ในเครื่องรัน
`gradlew :app:testDebugUnitTest :app:lintDebug` ผ่าน JVM 34/34 และ lint.
Browser บน local build: `android-kiosk-manual-browser-smoke.mjs` ผ่าน 4
รูปแบบไทย/อังกฤษ 1440/390 px; `restaurant-kiosk-admin-browser-smoke.mjs`
ผ่าน 6 รูปแบบไทย/อังกฤษ 1440/800/390 px;
`restaurant-kiosk-pos-browser-smoke.mjs` ผ่าน 6 รูปแบบ;
`restaurant-kiosk-browser-smoke.mjs` ผ่าน 8 ขนาดจอ. Browser scripts ใช้
fixture API จึงไม่พิสูจน์ฐาน POS หรือเงิน. `node --check` ของ
`restaurant-pos-db-contract.test.mts` ผ่าน แต่ **ไม่ได้รัน DB mode**:
`POSTGRES_HOST`, `POSTGRES_DB` และ restored-DB marker ไม่ได้ตั้ง.
Assertions ที่ยังต้องรันบนฐาน restore: apply/reapply 10.155/10.156,
tenant RLS/grants/FK, replay key เดิมทั้งปกติและสอง payload แข่งกัน,
24 ชั่วโมง guest status, manager trace หลัง void และ POS sale/queue uniqueness.
`adb devices` ไม่พบเครื่องและ SDK นี้ไม่มี emulator executable จึง **ไม่ได้รัน
instrumentation**. Provider sandbox, เงินจริงและกระดาษจริงยังไม่ได้ทดสอบ.

ก่อนขยายหลายสาขา: พิสูจน์ RLS/token locator ที่เพิ่มแล้ว; เสนอให้แปลง `PENDING` ที่เกิน 30 นาทีเป็น `EXPIRED` แล้วลบ proposal ที่ปฏิเสธ/หมดอายุเมื่อเกิน 30 วัน และลบ proposal ที่รับแล้วเมื่อเกิน 365 วัน โดยคง check/order/payment/receipt/audit ตามนโยบายหลักของระบบและเก็บ mapping ใน audit — ต้องให้เจ้าของข้อมูลอนุมัติช่วงเวลาและทดสอบ cleanup/restore ก่อนเปิด worker; เพิ่ม monitoring อายุ pending, acceptance failure, rate-limit, queue issue, KDS/print โดยใช้ metrics/structured logs ที่มีอยู่แทนการเขียน per-request ลง Postgres; load test Redis outage/429/503 หลาย instance และ fleet ceiling, 100 pending. URL ระดับสาขายังคงใช้ร่วมกันทุกเครื่อง. Kiosk throttling ไม่ใช้ `x-forwarded-for` เป็นฐาน IP limit

P2 ต้องทำ discovery แยก: เลือกโต๊ะเอง, ชำระที่จอ, พิมพ์ใบรับคำขอ/เลขคิวจากจอ, คาดการณ์เวลารอ

## ภาพประชาสัมพันธ์เมื่อจอว่าง

- ผู้จัดการที่มีสิทธิ์จัดผังร้านอัปโหลดภาพนิ่งได้สูงสุด 3 ภาพต่อสาขาเป็นฉบับร่างแบบ private
  ดูตัวอย่าง ตั้งช่วงเวลาตามเวลาเอเชีย/กรุงเทพ แล้วเผยแพร่หรือยกเลิกเผยแพร่ได้
- จอ READY ที่ไม่มีตะกร้า หน้าต่างรายละเอียด Help สถานะคำขอ หรือผลส่งที่ไม่แน่นอน
  จะแสดงภาพที่เผยแพร่หลังว่าง 60 วินาที สัมผัสแรกปิดภาพและกลับไปเลือกวิธีรับอาหาร
  หาก URL ถูกเพิกถอน อ่าน readiness ไม่ได้ พักรับคำขอ หรือภาพเสีย จะไม่แสดงสื่อ
- ตรวจชิ้นงานประชาสัมพันธ์แยกต่างหาก ราคา/ส่วนลดที่ฝังในภาพไม่ใช่ข้อมูลจาก catalog
  หรือ POS วิดีโอยังไม่เปิดจนกว่าจะตรวจไฟล์และทดสอบบนเครื่องเป้าหมายได้จริง
