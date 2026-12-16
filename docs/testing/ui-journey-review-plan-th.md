# แผน UI Journey Review สำหรับ BMS

สถานะ: **มี source implementation บน branch `codex/ui-journey-review-plan`; ยังไม่ได้ deploy, apply migration หรือยืนยันกับ DB/อุปกรณ์เป้าหมาย** · 2026-12-16

คำสั่งสำหรับลงมือทำครบทุกระยะ: [implementation prompt](ui-journey-review-implementation-prompt-th.md)

## การตัดสินใจ

ตรวจ [upstream `ui-journey-review` รุ่น 0.1.7](https://github.com/OffloopHQ/ui-journey-review/blob/main/package.json) แล้ว: MIT, Node 22+, dependency ศูนย์, มี Python exporter และ Web Component สำหรับ React 19 ตาม [README](https://github.com/OffloopHQ/ui-journey-review). รุ่นต้นทางบังคับภาพ Light/Dark เป็นคู่ ขณะที่ BMS มี capture บาง surface เพียง theme เดียวและต้องผูกผลทดสอบ revision เดียวกันกับ private publishing จึงใช้ schema/viewer ขนาดเล็กใน repo ก่อน โดยไม่รัน `npx skills add` จากภาพโซเชียลและไม่เพิ่ม runtime dependency. ต้องประเมิน CSP และขนาด bundle อีกครั้งถ้าจะเปลี่ยนไป embed Web Component ของ upstream ภายหลัง

เพิ่มความสามารถในการ **ทบทวนเส้นทางการใช้งานจากหลักฐานจริง** เป็นเครื่องมือของทีมพัฒนาและผู้ตรวจงาน BMS ก่อน ไม่ให้แผนภาพหรือภาพหน้าจอกลายเป็นคำรับรองว่าระบบพร้อมใช้จริง เครื่องมือนี้ประกอบกับ Playwright, API/DB contracts และการทดสอบ native; ไม่แทนที่ชุดใดชุดหนึ่ง

เป้าหมายครอบคลุม Web frontend, backend, POS และ Kiosk ทุก surface ที่ BMS รองรับ คำว่า “ครอบคลุม” หมายถึงมีทะเบียนเส้นทางและสถานะหลักฐานของทุก surface; แต่ละเส้นทางจะระบุสิ่งที่ยังตรวจไม่ได้อย่างชัดเจน ไม่สร้างภาพจำลองเพื่อให้ดูเหมือนผ่านการทดสอบ

## สิ่งที่มีอยู่แล้วและขอบเขต

- Web มี [browser smoke catalog](../../scripts/browser-smoke-catalog.json), [runner](../../scripts/run-browser-smokes.mjs) และ [coverage ledger](browser-smoke-coverage.md) พร้อม fixture และ isolated groups; ผลผ่านของ smoke หนึ่งรายการไม่ยืนยันธุรกรรม DB หรืออุปกรณ์จริง
- Backend มี service/API/GraphQL และ pure/DB contracts; ไม่มีหน้าจอให้ capture ให้แสดงจุดตัดสินใจ สถานะ และลิงก์ไปยังผลทดสอบแทน
- POS มี Web `/pos`, React Native ใน `apps/mobile`, Electron ใน `apps/desktop` และชุดทดสอบแยกจาก Web gate
- Kiosk มีหน้า Web, Desktop shell และ Android source pilot; request code, การรับเข้าครัว, การชำระที่ POS และใบเสร็จเป็นหลักฐานคนละขั้น
- [release evidence review](../architecture/release-evidence-review.md) เป็นเกณฑ์ปล่อยงานเดิม Journey Review เป็นดัชนีและตัวช่วยอ่านหลักฐาน ไม่เพิ่มสถานะ `PASS` หรือเปลี่ยนการอนุมัติ release เอง

## รูปแบบหนึ่งเส้นทาง

หนึ่ง journey ต้องระบุ `flowId`, ชื่อ, จุดเริ่ม, revision/commit, surface, actor, `tenantScope`, `privacyClassification`, environment, locale, viewport/device/theme, วันเวลา, และ `reviewer` แต่ละ node ระบุประเภท `screen | action | decision | backend | outcome | gap` และเชื่อมด้วย edge ที่มีเหตุการณ์หรือเงื่อนไขกำกับ

หลักฐานของ node ต้องบอก `observed` (เห็นใน browser/device), `test-backed` (มีผล test ของ revision เดียวกัน), `source-confirmed` (ตรวจโค้ดแต่ยังไม่รัน), หรือ `unverified` ห้ามแปลงสถานะเหล่านี้เป็นคำว่า “ผ่านทั้งหมด” อัตโนมัติ ภาพต้องมีที่มา, fixture/real-device flag, checksum และชื่อไฟล์ที่ตรวจสอบได้ ภาพ Light/Dark ให้ใช้เฉพาะ theme ที่จับได้จริง; ถ้าเครื่องมือแสดงผลบังคับสอง theme ให้บันทึกช่องว่างแทนการสร้างภาพทดแทน

สำหรับ backend node ให้ชี้ service, adapter, contract/DB test และผลรันของ commit เดียวกัน ระบุ denial, rollback, duplicate/retry, tenant isolation และ RBAC ตามความเสี่ยงของ flow; ภาพหน้า UI หรือ trace ไม่ใช่หลักฐานว่าเงิน/สต็อก/การชำระถูกต้อง

## ทะเบียนความครอบคลุมที่ต้องทำ

| Surface | เส้นทางตั้งต้น | หลักฐานหลัก | ขอบเขตที่ยังต้องพิสูจน์แยก |
| --- | --- | --- | --- |
| Public Web / Admin | สมัคร/ล็อกอิน/ตั้งร้าน, catalog → order → signed checkout, Inbox, admin order/payment/shipping | Playwright fixture captures และ API denial/success | session, provider, tenant/permission และการชำระจริง |
| Backend | Customer → AI → CRM → order → inventory → payment → shipping; return/void; realtime | pure/DB contracts, API/GraphQL results, audit/outbox evidence | transaction, RLS, idempotency, provider และ target DB |
| Web POS | pairing/PIN → basket → sale → receipt; held bill, return/void, offline/replay | POS browser smokes, service/DB contracts | เครื่องพิมพ์, ลิ้นชักเงิน, cashier/device และเครือข่ายจริง |
| Mobile POS | pairing/PIN, sale, scan, receipt printing, reconnect/replay | Jest/native checks และภาพจาก simulator/device ที่ระบุที่มา | iOS/Android รุ่นเป้าหมาย, LAN printer และ OS keystore |
| Desktop POS | first-run pairing, `/pos`, printer/display, disconnect/recovery | Electron tests/smokes และภาพ desktop | signed build, OS, keystore และ hardware จริง |
| Restaurant / Retail Kiosk Web | browse/select → proposal → staff acceptance → POS payment → receipt/queue | Kiosk browser smokes และ backend contracts | request code ไม่ใช่ queue/payment; kitchen/printer/device pilot |
| Kiosk Desktop / Android | device pairing, guest flow, maintenance/recovery, display/print | Electron tests และ Android source tests/device captures | signed Android release, target screen/MDM, physical pilot |

ทะเบียนต้องอ้างอิง catalog และชุด native ที่มีจริง พร้อม `not-covered` สำหรับเส้นทางที่ยังไม่มี capture/test; ไม่คำนวณเปอร์เซ็นต์ความพร้อมจากจำนวนไฟล์ test

## วิธีพัฒนา

### ระยะ 1 — หลักฐานสำหรับทีมพัฒนา

1. นิยาม schema ของ journey และตัวตรวจไฟล์: node/edge ครบ, asset อยู่ในโฟลเดอร์ที่กำหนด, checksum ตรง, ไม่มี URL ภายนอกหรือ path หลุด, provenance ครบ
2. เพิ่มการ capture แบบ opt-in ให้ browser smoke ที่เลือก โดยคงพฤติกรรม `npm run gate` เดิม ผลสำเร็จ/ล้มเหลวต้องแยกกันและไม่ลบหลักฐานที่เลือกเก็บเพื่อ review; ไม่เก็บ production session หรือ customer data
3. สร้าง viewer แบบ static ภายใต้ `.test-output/` สำหรับตรวจในเครื่อง พร้อม pan/zoom, เปิดภาพเต็ม, ทางแยก, จุดผิดพลาดและ retry เลือกใช้ upstream `ui-journey-review` ได้หลังตรวจ license, package/version, Node/React/Next compatibility, CSP และผลต่อ build; ไม่จำเป็นต้องเพิ่มเป็น runtime dependency ของ BMS
4. ทดลองกับสามเส้นทางที่ตัดผ่านหลายระบบ: Web order → checkout, POS sale → return/void, และ Kiosk proposal → staff acceptance → POS payment โดยใส่ทางปฏิเสธอย่างน้อยหนึ่งทางต่อเส้นทาง

**ผ่านระยะ 1 เมื่อ:** เปิด viewer ได้จาก artifact ที่ตรวจ schema แล้ว, ภาพทุกภาพมีที่มาและ fixture label, link หลักฐานชี้ผลรันจริง, ผู้ตรวจแยก observed/test-backed/unverified ได้ และไม่มีการส่งข้อมูลไปบริการภายนอกโดยอัตโนมัติ

### ระยะ 2 — ขยายให้ครบ surface

1. สร้าง flow inventory จาก product/workflow map และ [browser coverage ledger](browser-smoke-coverage.md); จับคู่แต่ละ flow กับ Web, service, API, native และ Kiosk tests ที่เกี่ยวข้อง
2. เติม captures และกรณี error/retry ตามความเสี่ยง ไม่ใช้การจับภาพหน้าสุดท้ายของ smoke แทนเส้นทางทั้งหมด
3. สำหรับ POS/Kiosk native ใช้ simulator และอุปกรณ์จริงเป็นหลักฐานคนละชนิด ระบุ OS, app build, hardware และ network; source-only Android หรือ unsigned installer ไม่ถูกยกระดับเป็น pilot ผ่าน
4. เพิ่มการตรวจภาษาไทย/อังกฤษและขนาด desktop/mobile ตาม route ที่มีจริง; ไม่บังคับ Light/Dark คู่เมื่อ surface ไม่รองรับ

**ผ่านระยะ 2 เมื่อ:** ทุก surface ในตารางมีทะเบียน flow และสถานะหลักฐาน, flow สำคัญมี happy path + denial/failure/retry, รายการที่ยังไม่พิสูจน์มองเห็นได้, และการเปลี่ยนโค้ดทำให้ review ของ revision เก่าถูกระบุว่าเก่า

### ระยะ 3 — หน้าแอดมินแบบอ่านอย่างเดียว

เริ่มเมื่อ artifact format และกระบวนการคัดข้อมูลในระยะ 1–2 นิ่งแล้ว หน้าแอดมินแสดงเฉพาะ review ที่ผู้ตรวจเผยแพร่โดยตั้งใจ จำกัด platform-admin ในรุ่นแรก หากจะให้ tenant admin ดูภายหลังต้องแยก tenant และทดสอบการปฏิเสธข้ามร้านก่อน

จัดเก็บ artifact ใน private store ที่ใช้งานได้หลาย instance; route ทุกตัวต้องยืนยันสิทธิ์, จำกัดขนาด/ชนิดไฟล์, ตรวจ path และ tenant scope, ส่งภาพผ่าน private route โดยไม่วางใน `public/` หรือ URL ที่เดาได้ ห้ามให้หน้า review เรียก business mutation, provider หรือ AI pipeline การเผยแพร่/ถอน artifact เป็น workflow แยกที่มี audit; หน้าแสดงผลยังคง read-only

**ผ่านระยะ 3 เมื่อ:** 401/403/ข้าม tenant ถูกปฏิเสธ, ไม่มี URL ภาพสาธารณะ, screenshot ที่มี PII ถูกคัดออกหรือปิดบังและตรวจซ้ำ, viewer เปิดได้ desktop/mobile, การถอน review ทำให้ asset เข้าถึงไม่ได้ และหน้าแอดมินไม่ส่งคำสั่งธุรกิจ

## การยอมรับและข้อจำกัด

- การรัน UI Journey Review ไม่เปลี่ยน `browser:pr`, `test:pure`, `test:db`, mobile Jest, Desktop/Kiosk tests หรือ release gate ให้เป็นผ่านโดยปริยาย
- กรณีเงิน/สต็อก/สิทธิ์/AI/pharmacy ต้องใช้หลักฐานจาก service และ DB ที่เกี่ยวข้อง; clinical decision ยังเป็นของเภสัชกรที่มีใบอนุญาต
- ไม่ capture tenant จริงเพื่อเติมช่องว่างของ fixture และไม่เผยแพร่ภาพ/trace จาก isolated หรือ live test ก่อนตรวจข้อมูลส่วนตัวครบทั้ง metadata และ pixels
- เริ่มแบบ opt-in เพื่อคุมเวลา CI และปริมาณ artifact; กำหนด retention ของ review เมื่อมี private store โดยไม่ลบ release evidence ที่ต้องเก็บตามนโยบายเดิม
- ทุก implementation PR ต้องระบุ flow ที่เพิ่ม, ผลตรวจเฉพาะจุด, Web gate และชุด mobile/desktop/kiosk/DB ที่รันจริง พร้อมรายการที่ไม่ได้รัน

## งานรับรองก่อนใช้งานจริง

1. รัน migration `10.169` และทดสอบ publish/revoke/อ่าน asset/สิทธิ์บน disposable DB ที่ restore จาก schema เป้าหมาย รวมถึง audit transaction และ grant
2. เก็บ review แบบ end-to-end ของสามเส้นทางนำร่องจากระบบทดสอบที่มี DB พร้อมผล API/GraphQL/DB revision เดียวกัน ตรวจ denial และ retry ทุกจุดที่มีผลต่อเงิน สต็อก หรือสิทธิ์
3. ตรวจ Mobile POS, Desktop POS, Kiosk Desktop/Android บนอุปกรณ์และ OS เป้าหมาย รวมถึง printer, keystore และเครือข่าย; source test ไม่แทนหลักฐานเครื่องจริง
4. กำหนด retention/purge ของ private artifacts และให้ผู้ตรวจตรวจภาพทุก pixel/metadata ก่อนเผยแพร่

สถานะ source และช่องว่างล่าสุดอยู่ใน [implementation ledger](ui-journey-review-progress-2026-12-16.md)

## วิธีดูเมื่อ deploy ขึ้น live

ลิงก์ `http://127.0.0.1:43192/` ถึง `:43195/` และไฟล์ `.test-output/ui-journey/` เป็นผลตรวจ **ในเครื่องผู้พัฒนาเท่านั้น** โฟลเดอร์นี้ถูก Git ignore; การ commit/push หรือ deploy Web ไม่ย้ายภาพและ bundle ขึ้นเซิร์ฟเวอร์เอง

1. ก่อนเปิดใช้ ตรวจ migration `10.169__bms_ui_journey_reviews.sql` และ publish/revoke/สิทธิ์/การอ่าน asset กับฐานข้อมูล disposable ที่ตรงกับ schema เป้าหมาย แล้วจึงนำ migration ขึ้น environment เป้าหมายตามขั้นตอน release ของ BMS
2. ผู้ตรวจเปิดไฟล์ `.test-output/ui-journey/review-*.bundle.json` จากเครื่องที่สร้าง artifact ตรวจ `flowId`, revision, fixture/tenant scope, metadata, ไฟล์ผลทดสอบ และ **ทุกภาพ** เพื่อคัด PII, token, PIN หรือข้อมูลลูกค้าออกก่อนเผยแพร่ การทดสอบแบบ fixture ต้องติดป้ายว่าเป็น fixture ต่อไป
3. เข้าสู่ Web ที่ deploy แล้วด้วยบัญชี platform admin ที่ผ่านการตรวจจากฐานข้อมูล เปิด `/admin/ui-journeys/import` เลือกไฟล์ bundle ตรวจภาพ preview ในหน้า ติ๊กยืนยัน แล้วกด Publish ขั้นนี้เป็นการเผยแพร่โดยคน ไม่ใช่งานอัตโนมัติของ CI
4. เปิด `/admin/ui-journeys` เพื่อดูรายการที่เผยแพร่ เลือกรายการเพื่อดูเส้นทาง ภาพ หลักฐาน backend และช่องว่างที่ยังไม่พิสูจน์ หน้า list/detail เป็นแบบอ่านอย่างเดียว; หน้า import แยกสำหรับเผยแพร่หรือถอน review การถอนทำให้ asset ของรายการนั้นอ่านไม่ได้

หากยังไม่ import รายการจะไม่ปรากฏบน live แม้โค้ดจะ deploy แล้ว ปัจจุบันยังไม่มีผลทดสอบ migration และการ publish/อ่าน/ถอนบนฐานข้อมูลเป้าหมายตาม [ledger](ui-journey-review-progress-2026-12-16.md) จึงต้องผ่านขั้นตอนรับรองด้านบนก่อนอ้างว่า live ใช้งานได้จริง

แผนนี้ไม่ใช่คำยืนยันว่า feature, pilot หรือ production deployment ใดผ่านแล้ว
