# แผนพัฒนาฟีเจอร์ BMS POS+ สำหรับร้านค้าปลีก

สถานะ: **ข้อเสนอเพื่อวางแผน ยังไม่ได้พัฒนาหรือเปิดใช้** · จัดทำ 14 ธันวาคม 2026

Prompt สำหรับให้ coding agent ลงมือทำและทดสอบครบ A–E:
[retail-growth-implementation-prompt-th.md](retail-growth-implementation-prompt-th.md)

เอกสารนี้ขยายข้อเสนอ 5 เรื่องสำหรับร้านค้าปลีกที่ขายหน้าร้านและรับออร์เดอร์ผ่านแชท:
งานผิดปกติที่ตรวจปิดได้, การเริ่มใช้ร้านจริง, คำขอหลังการขาย, ร่างใบสั่งซื้อจากหลักฐาน,
และแคมเปญซื้อซ้ำที่วัดผลได้ การเลือกกลุ่มร้านค้าปลีกเป็นสมมติฐานผลิตภัณฑ์สำหรับ pilot
ไม่เปลี่ยนสถานะความพร้อมของฟีเจอร์ใน [ทะเบียนฟีเจอร์](../feature-inventory.md)
หรือ [แผนปิดงานเดิม](../feature-completion-plan.md)

## 1. เป้าหมายและการจัดลำดับ

เป้าหมายหลักคือให้ร้านเริ่มใช้ BMS ได้, เห็นงานที่ค้างอยู่, จัดการงานนั้นจนเสร็จ,
และดูได้ว่าการตัดสินใจเรื่องเติมสินค้า/ติดต่อลูกค้าได้ผลหรือไม่ ทุกฟีเจอร์ต้องใช้
บริการธุรกิจและข้อมูลที่ตรวจสอบได้เป็นแหล่งความจริง AI อาจช่วยอธิบายหรือเสนอข้อความ
ผ่าน tool ที่อนุมัติแล้วเท่านั้น และไม่เป็นผู้อนุมัติการเคลื่อนไหวเงิน สต็อก หรือการส่งข้อความ

| ลำดับ | งาน | ผลลัพธ์ที่ต้องเห็น | ขนาดโดยประมาณ | เงื่อนไขก่อน pilot |
| --- | --- | --- | --- | --- |
| P0 | A. ปิดงานผิดปกติพร้อมหลักฐาน | ผู้จัดการเปิดรายการต้นทาง แก้ และเห็นผลตรวจหลังแก้ | M | แหล่งข้อมูลและสิทธิ์ของแต่ละรายการชัดเจน |
| P0 | B. เริ่มใช้ร้านจริง | ร้านตั้งค่าครบและเห็นข้อผิดพลาดของข้อมูลก่อนวันขายจริง | M | เส้นทางนำเข้า/ตั้งค่าที่มีอยู่ผ่าน DB และ browser gate |
| P1 | C. คำขอหลังการขาย | ลูกค้าส่งคำขอได้ พนักงานตรวจและตอบผลโดยไม่สร้าง refund เอง | L | เส้นทางคืนสินค้า POS/OMS และไฟล์ส่วนตัวผ่าน DB gate |
| P1 | D. ร่างใบสั่งซื้อจากหลักฐาน | ผู้ซื้อเห็นที่มาของจำนวนและยืนยัน PO ผ่านบริการเดิม | M | ข้อมูลสินค้า/ผู้ขาย/ต้นทุนและสต็อกสาขาเชื่อถือได้ |
| P2 | E. แคมเปญซื้อซ้ำ | ส่งเฉพาะลูกค้าที่มีสิทธิรับ วัดการส่งจริงและยอดซื้อซ้ำ | L | consent, กติกาช่องทาง และ delivery evidence พร้อม |

ขนาดเป็นการเทียบภายในแผน ไม่ใช่กำหนดวันส่งมอบ แนะนำให้ทำ pilot ร้านค้าปลีก **หนึ่งร้าน
หนึ่งสาขา** ก่อน แล้วขยายสาขาและช่องทางหลังผ่านการทดสอบ isolation/permission และงานจริง
ข้อ A และ B ทำคู่กันได้ ส่วน C และ D เริ่มหลังฐานธุรกรรมผ่านเกณฑ์ ส่วน E ต้องรอหลักฐาน
ช่องทางส่งข้อความและการยินยอม

### งานฐานที่ต้องปิดก่อนสัญญาขาย

ตาม [ผลตรวจ 10 ธันวาคม](../architecture/full-feature-recheck-2026-12-10.md)
ยังต้องพิสูจน์ migration, การแข่งขันขายชิ้นสุดท้าย, rollback/idempotency, browser กับฐานทดสอบ,
อุปกรณ์ และ tenant เป้าหมาย งานอีเมลสถานะออร์เดอร์ยังไม่มี outbox แบบทนทาน และ Click & Collect
ยังต้องทดสอบ DB/browser/provider กับร้านจริง งานเหล่านี้เป็น release gate ของฟีเจอร์ที่พึ่งพา
ผลดังกล่าว ไม่ถือว่าผ่านเพียงเพราะมีโค้ดหรือ pure test

## 2. กติกาที่ใช้ร่วมกัน

1. ธุรกิจและ SQL อยู่ใน `apps/web/lib/bms/*.ts`; REST/GraphQL ทำ auth, permission,
   validation และเรียก service เดียวกัน หน้าเว็บไม่ตัดสินยอดเงิน/สต็อกเอง
2. ข้อมูลทุกตารางใหม่ที่เป็นของร้านมี `tenant_id`, RLS, grant ให้ `bms_app` และ migration
   เลขใหม่ที่ idempotent ตรวจเลขชนกันก่อนตั้งชื่อ ใช้ `beginTenantTx()` กับ write,
   บันทึก audit ที่ต้องผูกกับการตัดสินใจใน transaction เดียวกัน
3. ตัวอ่านและคำสั่งต้องตรวจสิทธิ์สาขา/ลูกค้า/ช่องทางจาก server การเห็น Action Center หรือ
   URL ของรายการไม่ให้สิทธิ์เปิดรายการต้นทางเอง การ replay ต้องตรวจสิทธิ์ปัจจุบันก่อนคืนผลเดิม
4. งานที่มีผลต่อเงิน สต็อก การคืนเงิน การอนุมัติ PO หรือการส่งข้อความจำนวนมากต้องมี
   ผู้ใช้ที่มีสิทธิ์ยืนยันอย่างชัดเจน พร้อม idempotency key ที่ผูกกับ payload
5. สถานะ `PENDING` ของเงิน, ข้อความที่บันทึก, อีเมลที่เข้าคิว และคำขอคืนสินค้า
   ไม่ใช่หลักฐานว่ารับเงิน ส่งถึงลูกค้า คืนเงิน หรือคืนสต็อกสำเร็จ
6. ถ้าจะเปิดให้ Work Assistant หรือ AI Inbox ใช้ฟีเจอร์ใด ต้องเพิ่ม wrapper ใน
   `lib/bms/tools/catalog.ts`, ตรวจ permission/arg/tenant และ audit ตาม
   [AI Guidelines](../AI_GUIDELINES.md) ก่อน รุ่นแรกของทั้ง 5 เรื่องใช้คนกดผ่าน UI
7. UI ใหม่ใช้ dictionary ไทย/อังกฤษตาม namespace, server-backed search สำหรับรายการใหญ่,
   และตรวจหน้า desktop/mobile จริงหลังเปลี่ยน route, layout หรือ CSS Module

## 3. A — งานผิดปกติที่ตรวจปิดได้

### สิ่งที่มีอยู่แล้วและช่องว่าง

`actionCenter.ts` และ migration `9.12` มี `bms_actions`, owner, due date, สถานะ
`NEW/ACCEPTED/COMPLETED/DISMISSED/EXPIRED`, audit, events และตัวชี้ไปหน้าที่เกี่ยวข้องแล้ว
Dashboard แสดงสัญญาณรายวัน เช่น สลิปรอตรวจ แพ็กเกินกำหนด และสินค้าจะหมด
ข้อเสนอเดิมว่าให้ “เพิ่มคิวพร้อมผู้รับผิดชอบ” จึงซ้ำของเดิม

ช่องว่างคือ action หลายชนิดเก็บเพียงยอดรวมใน `evidence.count`, `action_key` ผูกกับวัน,
และ `deep_link` ไปหน้ารายการรวม ผู้ใช้กด `COMPLETED` ได้โดยยังไม่มีหลักฐานว่า
รายการต้นทางใดถูกแก้จริง จึงวัดงานค้างซ้ำข้ามวันและเวลาปิดปัญหารายรายการได้ยาก

### ขอบเขตรุ่นแรก

- ใช้ action เดิมเป็นหน้าสรุป และเพิ่มรายการย่อยที่อ้างแหล่งจริงเฉพาะ 2 สัญญาณ:
  **สลิปที่รอพนักงานตรวจ** และ **ออร์เดอร์แพ็กเกินกำหนด** เลือกเฉพาะรายการที่มี
  tenant/branch ชัดเจน ปิด source อื่นไว้จนกำหนดสิทธิ์และความหมายของการแก้ได้
- รายการย่อยเก็บ `source_type`, `source_id`, `location_id`, first/last seen,
  source state ล่าสุด และผลตรวจหลังแก้ โดยไม่คัดลอกชื่อ/เบอร์/ข้อความลูกค้าลง action
- ปุ่ม “เปิดรายการ” ไปยัง payment/order ที่ระบุแน่นอน และ endpoint ปลายทางตรวจ
  `payment.confirm` หรือ `order.view` รวมถึงสาขาใหม่ทุกครั้ง
- เมื่อ operator ทำงานใน service ต้นทางสำเร็จ ให้ worker/read model ตรวจ state จากฐานจริง
  แล้วจึงทำเครื่องหมายรายการย่อยว่าแก้แล้ว; `COMPLETED` ของ action รวมต้องมีรายการย่อย
  ครบ หรือมีเหตุผลปิดแบบตรวจสอบด้วยคน ผู้ใช้ไม่สามารถกดปิดแล้วสร้างหลักฐานเทียม
- รายการที่ยังค้างข้ามวันคง identity เดิมและเวลาเริ่มพบเดิม การ refresh ซ้ำไม่สร้างงานซ้ำ
  การเปลี่ยน source state ระหว่างกดปิดต้องตอบ conflict ให้ refresh
- หน้าจอมีตัวกรองสถานะ/เจ้าของ/สาขา/กำหนดเสร็จ, จำนวนงานที่ค้างจริง และเหตุผล
  “ตรวจไม่ได้” แยกจาก “แก้แล้ว”

### ออกแบบงานและเกณฑ์รับ

1. สร้าง source-item model และ migration พร้อม unique key `(tenant_id, source_type, source_id)`;
   ระบุความสัมพันธ์กับ `bms_actions` และ event append-only ให้ชัดใน spec ก่อนเขียน SQL
2. เพิ่มตัวอ่านรายการต้นทางแบบจำกัดหน้าและ branch scope; งาน refresh ใช้ claim/lock ที่
   ป้องกัน job หลาย instance ชนกัน โดยไม่ทำให้ payment/order transaction ย้อนกลับเมื่อ
   Action Center ล้มเหลว
3. ทำ UI บน Action Center เดิมพร้อมลิงก์ตรงและผลตรวจล่าสุด ไม่เพิ่มระบบ task อีกชุด
4. DB test: tenant/branch denial, source ถูกแก้ระหว่าง refresh, concurrent refresh,
   action เดิมข้ามวัน, audit rollback; API test: 401/403/invalid id/success; browser desktop/mobile
5. Pilot: สุ่มเทียบรายการย่อยทุกตัวกับ payment/order ต้นทางอย่างน้อยหนึ่งรอบกะ
   และบันทึกจำนวน “ปิดแล้วแต่ปัญหายังคงอยู่” ซึ่งต้องเป็นศูนย์ก่อนขยาย source

ตัวชี้วัด: เวลาจากพบปัญหาถึงเปิดรายการ, เวลาถึงแก้จริง, สัดส่วนงานค้างข้ามวัน,
และจำนวนงานที่ปิดโดยไม่มี source evidence; ค่าเป้าหมายเชิงธุรกิจให้ตกลงกับร้าน pilot
ก่อนเริ่ม ไม่สร้าง baseline ย้อนหลังจากข้อมูลที่ไม่มี

## 4. B — ตัวช่วยเริ่มใช้ร้านจริง

### สิ่งที่มีอยู่แล้วและช่องว่าง

`onboarding.ts` เก็บขั้น `shop/payment/products/channels/restock`; `productImport.ts`
และ Import Modal นำเข้า CSV/XLSX แบบ preview แล้ว commit โดยใช้ `upsertProduct()`
สินค้าที่นำเข้าเริ่มเป็น draft และการ commit อาจสำเร็จบางแถว มี sample data และคู่มือ
ร้านค้าหลายแบบอยู่แล้ว ช่องว่างคือขั้นตอนเหล่านี้ยังไม่เป็นการตรวจ “พร้อมขายจริง”
แบบเดียวกัน และผู้ใช้ต้องตามแก้ผลนำเข้าที่สำเร็จบางส่วนเอง

### ขอบเขตรุ่นแรก

- หน้า setup แสดง **ตรวจแล้ว / ต้องแก้ / ยังไม่ได้ตรวจ / ข้ามโดยผู้ใช้** สำหรับ:
  ข้อมูลร้านและสาขา, วิธีรับเงินที่ตั้งค่าจริง, สินค้า draft ที่ยังไม่พร้อมเผยแพร่,
  ราคา/pack/บาร์โค้ดที่ผิด, POS device+cashier permission, ช่องทางแชทที่เปิดใช้จริง
  และสต็อกเริ่มต้นที่ผ่านกระบวนการตรวจนับ/รับเข้า
- ดึงผลจาก service ที่เป็นเจ้าของข้อมูล ไม่ใช้ checkbox ที่กดแล้วถือว่าพร้อมทันที
  `onboarding_progress` เดิมยังใช้เก็บการเรียนรู้/การข้าม แต่ readiness มี evidence และเวลา
- นำเข้าสินค้าใช้ parser/validator เดิม เพิ่มรายงาน batch ที่แสดง CREATE/UPDATE/ERROR,
  แถวที่สำเร็จ, แถวที่ต้องแก้ และลิงก์ไปสินค้า draft; retry เฉพาะแถวที่ผิดหรือยังไม่บันทึก
  โดย re-preview ก่อน commit ห้ามอธิบาย batch ว่า atomic เมื่อ service ยังทำ partial success
- เพิ่มเส้นทาง “ซ้อมก่อนเปิดขาย” ที่ใช้ข้อมูลจำลองใน tenant ทดสอบหรือ fixture browser,
  แยกจากยอดขายจริง ร้าน pilot ทำรายการเงินจริงขนาดเล็กภายใต้ operator แล้วตรวจ
  order/payment/stock/receipt/shift กับบริการจริงตาม checklist
- ข้อมูลลูกค้าเป็นระยะถัดไป: import ได้เฉพาะเมื่อมีกติกา identity, consent,
  duplicate review และ rollback/evidence ที่ชัด; ห้าม auto-merge จากชื่อ เบอร์ หรืออีเมล

### ออกแบบงานและเกณฑ์รับ

1. ทำ readiness service แบบ read-only มี `check code`, ผล, แหล่งอ้างอิง, เวลา,
   และแนวทางแก้; `UNKNOWN` เมื่ออ่านไม่ได้ ไม่แปลงเป็น `PASS`
2. ผูกหน้า setup กับลิงก์ editor/service เดิม; permission ของแต่ละ check อาจต่างกัน
   ผู้ใช้ที่ไม่มีสิทธิ์เห็นเพียงว่าต้องให้ผู้จัดการตรวจ ไม่เห็นข้อมูลที่ตนอ่านไม่ได้
3. ถ้าต้องเก็บ batch/job ให้ใช้ตาราง tenant-scoped, file access ส่วนตัว, retention policy,
   audit และ idempotent retry; ไม่เก็บไฟล์/ข้อมูลลูกค้าเกินที่จำเป็น
4. Test: import file ซ้ำ, duplicate SKU/barcode, plan quota, partial success,
   preview เปลี่ยนก่อน commit, draft ไม่เปิดขายเอง, สิทธิ์สาขา, setup check ที่ service ล้มเหลว
5. Pilot: บันทึกเวลาเริ่ม setup ถึงบิลจริงแรก, จำนวน error ต่อไฟล์, จำนวนครั้งที่ต้องให้
   support แก้ข้อมูล และรายการที่ operator ต้องแก้ด้วยมือ

Exit: ร้าน pilot สร้างสินค้า ตั้งราคา/วิธีรับเงิน เปิดกะ ขายและปิดกะได้ตามขั้นตอน
โดย readiness ไม่แสดง “ผ่าน” หากหลักฐานสำคัญขาด

## 5. C — คำขอหลังการขายของลูกค้า

### ปัญหาและขอบเขต

ระบบมี `returnOrder()` สำหรับออร์เดอร์และ `processPosReturn()` สำหรับ POS
รวมกติกาคืนเงิน/สต็อก/lot/serial ที่ละเอียดอยู่แล้ว ลูกค้ายังไม่มีเส้นทางส่ง
**คำขอ** พร้อมหลักฐานและติดตามผลด้วยตนเอง รุ่นแรกให้ใช้กับสินค้าค้าปลีกธรรมดา
ที่อ้างออร์เดอร์ได้ก่อน ตัดร้านยา อาหาร/ร้านอาหาร marketplace และการคืนแบบไม่มีบิลออกจาก pilot

### การทำงานรุ่นแรก

1. ลูกค้าเปิดหน้าสถานะจากลิงก์ที่ออกโดย server ให้ตัวตนที่ตรวจแล้วหรือผ่าน
   การยืนยันที่กำหนดสำหรับ guest token ต้องมี purpose, tenant/order binding, อายุ,
   rotation/revocation และ rate limit; ห้ามนำ signed checkout HMAC มาใช้เป็นสิทธิ์คืนสินค้า
2. หน้าแสดงเฉพาะสถานะที่เผยแพร่ได้และรายการที่ขอคืนได้ตามหลักฐานปัจจุบัน
   ไม่แสดง PII เพิ่มจากการรู้เลขออร์เดอร์ และไม่รับยอดเงินคืนจาก browser
3. ลูกค้าเลือก line/จำนวน/เหตุผลและแนบภาพส่วนตัวได้ ส่งแล้วได้เลขคำขอ
   สถานะเริ่ม `REQUESTED` ไม่ลดสต็อก ไม่สร้าง refund หรือ credit note
4. พนักงานตรวจออร์เดอร์และหลักฐาน เลือก `NEEDS_INFO`, `REJECTED` หรือ
   `APPROVED_FOR_PROCESSING`; การอนุมัติคำขอไม่ได้ข้าม PIN, RBAC,
   lot reconciliation, tax-document rule หรือการยืนยันการคืนเงินจริง
5. เมื่อรับสินค้าคืน พนักงานใช้บริการ return ของ POS/OMS ที่ตรงกับ origin
   พร้อม idempotency key และ transaction เดิม คำขอเก็บ reference ไปผลคืนจริง;
   ถ้า service ปฏิเสธเพราะ `STOCK_REVIEW_REQUIRED` หรือเอกสารภาษี คำขอยังคงรอตรวจ
6. ลูกค้าเห็นเหตุการณ์ที่เผยแพร่ได้: รับคำขอ, ขอข้อมูลเพิ่ม, อนุมัติให้ตรวจสินค้า,
   ดำเนินการคืน, ปิดเรื่อง การส่งอีเมล/แชทเป็น outbox หลัง commit และแสดง delivery status จริง

แผนระยะสองคือเคลมประกัน โดยต้องกำหนดนโยบายร้าน, serial ของชิ้นที่ขายจริง,
วันที่เริ่ม/หมดประกัน, ผู้รับผิดชอบซ่อมและผลเคลมก่อน ห้ามอนุมานสิทธิ์ประกันจาก
lot หรือ serial ที่ไม่ผูกกับบิลที่ตรวจแล้ว

### ข้อมูล สิทธิ์ และเกณฑ์รับ

- เพิ่ม request + event + private evidence reference ที่มี `tenant_id`, order/line reference,
  status, version และ idempotency key; event เป็น append-only และไฟล์เปิดผ่าน route เฉพาะ
  ผู้ร้องที่ยืนยันตัวตนหรือพนักงานที่มี `order.return` และ branch access
- Public API ตรวจ token/rate limit/ขนาดไฟล์ก่อนอ่านหรือบันทึก; server ตรวจจำนวนที่ขาย,
  จำนวนที่เคยคืน, ต้นทางออร์เดอร์ และสถานะ ณ เวลาตัดสินใจอีกครั้ง
- DB test: ส่งซ้ำ, ขอเกินจำนวน, หลายคนขอ line เดียวกัน, tenant/branch denial,
  return fail แล้วไม่เกิดเงิน/สต็อก/เหตุการณ์ครึ่งชุด, tax document block, lot/serial mismatch;
  browser test มือถือและ desktop; pilot คืนจริงหนึ่งรายการพร้อมหลักฐานบัญชี
- ตัวชี้วัด: เวลาถึงคำตอบแรก, เวลาปิดเรื่อง, อัตราข้อมูลไม่ครบ,
  จำนวนคำขอที่ไม่ตรงกับผลคืนจริง ต้องเก็บสาเหตุปฏิเสธแยกจาก failure ของระบบ

## 6. D — ร่างใบสั่งซื้อจากหลักฐานขายจริง

### สิ่งที่มีอยู่แล้วและช่องว่าง

`inventoryIntelligence.ts` มี `suggestedQty`, สต็อกใช้ได้, ยอดขาย, demand,
incoming ที่จัดสรรแล้ว, lead time, safety stock และ data-quality label
`branch-requisitions` เชื่อมคำขอหลายสาขากับ transfer/PO ที่คนอนุมัติ
`purchase.ts` เป็นเจ้าของ PO/การรับสินค้า ดังนั้นงานใหม่คือ **ทำร่าง PO ที่ตรวจทานได้**
จากคำแนะนำเดิม ไม่สร้างสูตร forecast หรือ stock ledger อีกชุด

### การทำงานรุ่นแรก

- ผู้ซื้อเลือกหนึ่งสาขาและหนึ่ง supplier ที่จับคู่กับสินค้าจริง ระบบแสดงเฉพาะ SKU/size
  ที่มี supplier/cost/unit mapping ยืนยันแล้ว และ stock policy ที่รองรับ
- แต่ละ line แสดง usable stock, reserved, incoming ที่จัดสรร, ยอดขายช่วงที่ใช้,
  demand ที่ยืนยัน, lead time, safety stock, suggestedQty, data quality,
  ราคา/หน่วยซื้อจาก supplier และวันตรวจข้อมูล ถ้าต้นทุนหรือ conversion ไม่ชัด
  ให้ “ต้องกรอก/ตรวจ” ไม่เติมค่าเดา
- ผู้ซื้อปรับจำนวนได้ภายใต้ MOQ/pack/unit ที่ยืนยันแล้ว บันทึกเหตุผลเมื่อ
  ต่างจากคำแนะนำมาก และเห็นยอดรวมที่ service คำนวณก่อนกดยืนยัน
- preview มี digest และอายุสั้น; confirm re-read stock, incoming, supplier mapping,
  ต้นทุนและ branch permission ใต้ transaction ถ้าเปลี่ยนจนมีผลต่อคำสั่งซื้อ
  ให้กลับไป preview ใหม่
- เมื่อยืนยัน ใช้ `createPurchaseOrderInTx()`/บริการ PO ที่เป็นเจ้าของ workflow
  และ audit transaction เดียวกัน; การสร้างร่าง/PO ไม่รับสินค้า ไม่เพิ่มสต็อก
  และไม่ส่งให้ supplier อัตโนมัติ
- Multi-branch consolidation, lot-specific demand, recipe/production material และ
  supplier optimization อยู่หลัง pilot; คำขอสาขาที่มีอยู่ต้องไม่ถูกนับซ้ำกับ draft

### เกณฑ์รับ

DB test ต้องครอบคลุม reserved/incoming, stock เปลี่ยนระหว่าง preview-confirm,
supplier cost เปลี่ยน, pack conversion, duplicate confirm, PO rollback/audit,
branch denial และ insufficient-data path; browser ต้องแสดงที่มาของทุกจำนวน
Pilot เทียบ draft กับ PO ที่ผู้ซื้อเคยทำจริง และดู stockout, overstock,
อัตราคำแนะนำที่ถูกแก้ และความคลาดเคลื่อนของ forecast ตามสาขา

## 7. E — แคมเปญซื้อซ้ำที่ส่งจริงและวัดผลได้

### สิ่งที่มีอยู่แล้วและช่องว่าง

`retention.ts` มี RFM/ความเสี่ยง, ข้อความแนะนำ, `TREATMENT/HOLDOUT`,
สถานะ `NEW/ACCEPTED/CONTACTED/CONVERTED` และ conversion ภายใน 30 วัน
สิ่งที่ยังต้องเพิ่มก่อนเรียกว่า campaign คือหลักฐาน consent ตามวัตถุประสงค์,
การอนุมัติกลุ่ม/ข้อความ, delivery status ต่อผู้รับ, opt-out และการกระทบยอดผลส่ง
การกด `CONTACTED` ด้วยมือไม่พิสูจน์ว่าผู้ให้บริการรับหรือส่งข้อความถึงลูกค้า

### รุ่นแรกและระยะขยาย

**รุ่นแรก:** แคมเปญแบบ staff-assisted สำหรับร้าน pilot และช่องทางเดียวที่มี
provider contract/สิทธิ์การส่งพร้อม ผู้จัดการ preview segment snapshot,
จำนวนที่ติดต่อได้จริง, holdout, ข้อความ/ข้อเสนอ/งบ, แล้วอนุมัติ
ผู้ปฏิบัติงานส่งทีละรายจากคิวที่ตรวจ permission/consent/opt-out ล่าสุด
บันทึก `PENDING/SENT/FAILED/DELIVERED` ตามหลักฐานที่ช่องทางให้ได้
หากช่องทางไม่มี delivery receipt ให้แสดง `SENT_TO_PROVIDER` อย่างตรงไปตรงมา

**ระยะขยาย:** ส่งเป็น batch ผ่าน outbox ที่ claim งาน, rate limit,
retry/idempotency และ reconciliation; กำหนด cap ผู้รับ/วันและหยุดแคมเปญได้
ก่อนส่งแต่ละรายการตรวจ consent, channel identity, policy, holdout และ suppression
อีกครั้ง ห้ามส่งหลัง opt-out หรือใช้ช่องทางที่มีสิทธิ์แค่รับข้อความเข้า

- ใช้ retention case/holdout เดิมเป็นฐาน ไม่สร้างกลุ่มเปรียบเทียบใหม่ที่ปะปนกับ
  cohort เดิม บันทึก campaign version, recipient decision และ provider message id
  แบบ tenant-scoped โดยไม่เก็บ raw PII ใน audit/log
- ข้อเสนอราคา/คูปองต้อง preview ผ่านบริการ promotion/coupon ที่มีอยู่
  ผู้จัดการยืนยันตาม RBAC; AI เขียนข้อความช่วยได้เฉพาะ draft ที่คนตรวจและ
  ผ่าน [AI Guidelines](../AI_GUIDELINES.md)
- วัด accepted-to-send, provider acceptance, delivery ที่พิสูจน์ได้,
  opt-out/complaint, conversion และยอดสุทธิหลังคืนเงินในช่วงที่กำหนด
  แสดงขนาด cohort และความไม่แน่นอน ผลต่าง treatment/holdout
  เป็นสัญญาณทดลอง ไม่อ้างว่าเกิดจากแคมเปญแน่นอน

### เกณฑ์รับ

ทดสอบไม่มี consent, ถอน consent ระหว่างรอส่ง, holdout, ช่องทางปิด,
provider timeout/duplicate webhook, retry หลังผลไม่แน่ชัด, tenant/identity mix,
ข้อความผิด template, การคืนเงินหลัง conversion และสถานะส่งที่ provider ไม่ยืนยัน
Pilot ต้องตรวจ log ผู้รับทุกคนกับ consent และสถานะจาก provider ก่อนขยาย batch

## 8. แผนส่งงานเป็นชุดที่ตรวจรับได้

| ชุด | สิ่งส่งมอบ | Gate ที่ต้องผ่านก่อนเดินต่อ |
| --- | --- | --- |
| 0. ฐานข้อมูลและ pilot | เลือกร้าน/สาขา/อุปกรณ์, เก็บ baseline, ตรวจ target schema/flags, กำหนดเจ้าของ release และข้อมูลอ่อนไหว | DB/branch/POS/Click & Collect gates ของฟีเจอร์ที่ใช้ผ่านบนฐานทดสอบและ tenant เป้าหมาย |
| 1. A1 + B1 | source-linked Action Center สำหรับ 2 สัญญาณ, setup readiness แบบอ่านอย่างเดียว | pure + DB denial/concurrency + browser desktop/mobile; operator เทียบรายการกับต้นทาง |
| 2. B2 + D1 | import recovery/readiness workflow, PO draft จาก inventory intelligence หนึ่งสาขา | import replay/partial evidence, PO preview/confirm/rollback, pilot สินค้าจริง |
| 3. C1 | customer return request และ staff review สำหรับค้าปลีกที่อ้างบิลได้ | public token/file security, return money/stock/tax DB suites, คืนจริงที่ร้าน pilot |
| 4. E1 | consent/suppression + staff-assisted campaign ช่องทางเดียว | provider send evidence, holdout, opt-out race และผลวัดที่ไม่อ้างเกินหลักฐาน |

แต่ละชุดต้องมี service, API/GraphQL adapter, UI, migration, permission, tests,
คู่มือ operator, `docs/architecture/database.md` และเอกสารธุรกิจที่เกี่ยวข้องใน change เดียวกัน
ถ้า GraphQL surface เปลี่ยน ให้ regenerate `schema.graphql`; ถ้าเพิ่มหน้าจอ/route
ให้เปิดใน browser ที่ desktop และ mobile ตาม [AGENTS.md](../../AGENTS.md)

## 9. คำถามผลิตภัณฑ์ที่ต้องตัดสินใจก่อนลงมือแต่ละชุด

1. ร้าน pilot แรกเป็นร้านประเภทใด มีหนึ่งหรือหลายสาขา และใช้ช่องทางแชทใดจริง?
2. A: ผู้จัดการต้องการให้รายการใดอยู่ในคิวก่อน และใครมีสิทธิ์ปิดแบบมีเหตุผล?
3. B: ข้อมูลตั้งต้นมาจากระบบใด ปริมาณไฟล์/จำนวน SKU เท่าใด และใครตรวจ
   ราคากับจำนวนคงเหลือก่อนขายจริง?
4. C: นโยบายรับคืนของร้านคืออะไร ใครรับของและคืนเงิน และจะยืนยันตัวตน
   ลูกค้าที่ไม่มีบัญชีหรือแชทเดิมอย่างไร?
5. D: supplier, MOQ, pack/unit, ต้นทุน และ lead time มีข้อมูลที่เชื่อถือได้
   มากแค่ไหน และผู้ใดอนุมัติ PO?
6. E: ร้านมีหลักฐานการยินยอมและช่องทางส่งออกที่อนุญาตจริงหรือไม่
   ต้องการจำกัดจำนวน/งบแคมเปญอย่างไร?

คำตอบเหล่านี้เป็น input ของ pilot spec และ acceptance criteria ไม่ใช่เหตุให้
ลดกติกา tenant, RBAC, เงิน, สต็อก หรือการยืนยันของคน
