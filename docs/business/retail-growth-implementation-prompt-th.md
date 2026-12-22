# Prompt ลงมือทำแผนฟีเจอร์ร้านค้าปลีกทั้ง 5 เรื่อง

คัดลอกข้อความในกรอบด้านล่างให้ coding agent ที่เปิด BMS repository ได้เลย
ขอบเขตคือ [แผนฟีเจอร์ร้านค้าปลีก](retail-growth-feature-plan-th.md) **ครบทั้ง A–E**
รวมฐานข้อมูล, backend, API/GraphQL, UI, งานเบื้องหลัง, สิทธิ์, เอกสาร และการทดสอบ
ผลลัพธ์ที่ต้องการคือ source ที่ทำงานและหลักฐานทดสอบบนสภาพแวดล้อมทิ้งได้
การทดสอบใน repo ไม่ใช่การรับรอง production, provider หรืออุปกรณ์จริง

```text
คุณเป็น coding agent ใน BMS repository ภารกิจคือ IMPLEMENT แผน
docs/business/retail-growth-feature-plan-th.md ทั้งหมด ไม่ใช่เพียงออกแบบหรือเขียนแผนเพิ่ม
ทำ A–E ให้ครบตามขอบเขตและเกณฑ์รับในแผน รวม bug ที่พบระหว่างพัฒนา/ทดสอบ
ให้แก้แล้ว retest เองจนไม่มีข้อผิดพลาดที่ทราบในขอบเขตนี้ ไม่กำหนดเวลาหยุดเอง
ห้ามจบหลังทำฟีเจอร์แรกหรือหลัง pure tests ผ่าน หาก context ถูกสรุปให้กลับไปอ่าน ledger
และทำต่อจากงานค้างโดยไม่เริ่มใหม่

ขอบเขตงาน:
A. ขยาย Action Center เดิมให้ action รายวันผูก exact source item และพิสูจน์การแก้จริง
   เริ่มจากสลิปรอตรวจและออร์เดอร์แพ็กเกินกำหนด รวมการค้างข้ามวัน/refresh ซ้ำ/สิทธิ์สาขา
B. ทำ go-live readiness จาก service จริง และนำเข้าสินค้าที่เห็นผลสำเร็จบางแถว
   แก้แถวที่ผิดและ retry อย่างปลอดภัย; ใช้ onboarding/product import เดิม
C. ทำคำขอคืนสินค้าหลังการขายจากลูกค้า พร้อม private evidence, staff review,
   สถานะที่ลูกค้าติดตามได้ และเชื่อม return service POS/OMS เมื่อคนดำเนินการจริง
D. ทำ PO draft จาก inventory intelligence สำหรับหนึ่งสาขา/หนึ่ง supplier
   มี evidence, preview, stale recheck, human confirm และใช้ purchase service เดิม
E. ทำ retention campaign ที่ตรวจ consent/opt-out/holdout, review ข้อความและกลุ่ม,
   บันทึกผลส่งจาก provider และวัดผลจริง; เริ่มแบบ staff-assisted ช่องทางที่พิสูจน์แล้ว
   จากนั้นทำ batch outbox ตามแผนเมื่อเงื่อนไขช่องทางพร้อม

0. เตรียมงานและสถานะจริง
0.1 อ่าน AGENTS.md ทั้ง root และ subdirectory ที่แตะ, CLAUDE.md,
    docs/business/retail-growth-feature-plan-th.md, docs/feature-inventory.md,
    docs/feature-completion-plan.md, docs/architecture/full-feature-recheck-2026-12-10.md,
    docs/agent-invariants.md เฉพาะหมวดที่เกี่ยวข้อง, docs/AI_GUIDELINES.md
    ก่อนแตะข้อความ/เครื่องมือ AI, scripts/README.md และเอกสารรายโดเมน
    order, payment, pos, inventory, purchase/branch requisitions, crm, files,
    database, API และ release control ที่เกี่ยวข้อง
0.2 ตรวจ git status, branch, migration filenames แบบเรียงเลข, schema/flags, test inventory
    และ code จริงก่อนออกแบบแต่ละฟีเจอร์ แยก “มีอยู่แล้ว” กับ “ต้องเพิ่ม”
    อย่าเขียนระบบซ้ำหรือเชื่อเอกสารเก่าทันทีเมื่อ code/migration ต่างกัน
    รักษางานที่ผู้ใช้แก้ค้างอยู่ ไม่แก้ secrets, local env, generated artifacts
    ที่ไม่จำเป็น, dumps หรือข้อมูลลูกค้า
0.3 สร้าง ledger ใน docs/architecture สำหรับงานนี้ตั้งแต่ต้น มีแถว A–E และ
    cross-cutting พร้อมสถานะ TODO / IN_PROGRESS / FIXED / VERIFIED(source) /
    VERIFIED(DB) / VERIFIED(browser/native) / BLOCKED(reason)
    บันทึก commit/ไฟล์, test command+ผลจริง, defect→fix→retest และหลักฐานที่ยังขาด
    อัปเดตทุกครั้งที่ปิด work package เพื่อให้ทำต่อหลัง context compaction ได้
0.4 หากต้องเลือกนโยบายร้านที่แผนยังไม่กำหนด ให้ใช้ค่าเริ่มต้นที่ปลอดภัยและปิด
    ฟีเจอร์ที่เสี่ยงไว้ ถ้านโยบายจำเป็นต่อความถูกต้องให้ถามผู้ใช้หนึ่งครั้งแบบเจาะจง
    พร้อมทางเลือก/ผลกระทบ แล้วทำส่วนอิสระต่อไป อย่าใช้การขาด provider,
    hardware หรือ production access เป็นเหตุหยุดงาน source/test ที่ยังทำได้

1. วิธีทำงานในแต่ละ work package
1.1 ไล่ UI caller → REST/GraphQL adapter → service → SQL/RLS/migration →
    cron/outbox/realtime (ถ้ามี) → test/docs ก่อนแก้ เขียน acceptance scenarios
    และ fault scenarios ที่พิสูจน์ bug ได้จริง ไม่เขียน test ที่เพียงสะท้อน implementation
1.2 เปลี่ยนเล็กพอให้ review ได้ แต่ทำ end-to-end ให้จบหนึ่ง workflow แล้วจึงขยาย
    ใช้ service เดิมและ business transaction เดียวกัน REST/GraphQL ห้าม fork กติกา
    เพิ่ม permission ใน BMS_PERMISSIONS เท่านั้น และตรวจสิทธิ์ที่ server ทุกครั้ง
1.3 ทุก tenant-owned table ต้องมี tenant_id, RLS, bms_app grants, index/constraint
    ที่ป้องกัน duplicate และ migration ใหม่ที่ idempotent อย่าแก้ migration ที่อาจ deploy แล้ว
    ตรวจเลขชนข้าม branch และบันทึกการจัดการชื่อ migration หากมี collision
    ทุก write ใช้ beginTenantTx และ sensitive decision audit ใน transaction เดียวกับ write
    idempotency key ต้องผูก exact payload; retry หลังคำตอบไม่แน่ชัดใช้ key เดิม
1.4 Public routes ต้อง rate limit, purpose-bound token, no-store และไม่เผยข้อมูล
    ข้ามลูกค้า/ร้าน/สาขา ไฟล์หลักฐานหลังการขายเป็น private route ที่ตรวจสิทธิ์
    ห้ามถือว่า checkout token คือสิทธิ์คืนเงิน/สินค้า
1.5 AI ไม่ query DB/สร้าง SQL/อนุมัติคำสั่ง ใช้ approved tool wrapper เท่านั้น
    หากเพิ่ม AI tool หรือ customer response ให้อ่าน AI_GUIDELINES และเพิ่ม
    validation, server-derived tenant, permission, confirmation และ audit
    ถ้ารุ่นแรกไม่ต้องใช้ AI อย่าเพิ่ม AI เพียงเพื่อให้ชื่อฟีเจอร์ดูครบ
1.6 ถ้าเปลี่ยน GraphQL ให้ regenerate schema.graphql และตรวจ resolver wiring;
    ถ้าเปลี่ยน route/layout/CSS Module เปิดหน้าจริง desktop+mobile
    dictionary ไทย/อังกฤษต้อง parity และ key อยู่ namespace ที่เรียก
    อัปเดต docs/architecture/database.md, business doc, in-app manual,
    feature inventory/release registry ตามสถานะที่พิสูจน์ได้ใน change เดียวกัน

2. Acceptance ที่ต้องพิสูจน์รายฟีเจอร์
A. exact source identity ไม่ซ้ำเมื่อ refresh หรือข้ามวัน; source เปลี่ยนระหว่าง
   refresh/close แล้วไม่รายงานว่าหาย; action ปิดโดยไม่มีหลักฐานไม่ได้;
   เปิด exact record ด้วยสิทธิ์ปัจจุบันเท่านั้น; tenant/branch denial และ audit rollback
B. readiness ใช้ผลจาก service จริง; read failure = UNKNOWN ไม่ใช่ PASS;
   import duplicate SKU/barcode/quota/stale preview/partial success/retry เฉพาะแถว;
   draft ไม่เปิดขายเอง; ข้อมูลจำลองไม่ปนเงินจริง; operator ทำบิลจริงและปิดกะได้
C. token หมดอายุ/ผิด purpose/ข้าม tenant ถูกปฏิเสธ; rate/size/file validation;
   ขอเกินจำนวนหรือส่งซ้ำไม่สร้างคำขอซ้ำ; concurrent requests ไม่คืนเกินที่ขาย;
   staff review ไม่ขยับเงิน/สต็อก; return จริงเคารพ lot/serial/tax/PIN/RBAC;
   failure rollback ทั้งก้อนและสถานะลูกค้าไม่อ้างว่าคืนเงินแล้ว
D. คำแนะนำแสดง stock/reserved/incoming/demand/data quality/ต้นทุน/หน่วยครบ;
   ขาด supplier/cost/pack แล้วไม่เดา; stale preview กลับไปตรวจใหม่;
   duplicate confirm ได้ PO เดิมหรือ conflict ตาม payload; PO ไม่รับสินค้าเอง;
   scope สาขา, audit และ rollback ถูกต้อง
E. ไม่มี consent/opt-out/holdout หรือช่องทางไม่อนุญาตแล้วไม่มีการส่ง;
   ถอน consent ระหว่างคิวแล้วหยุด; timeout/retry/duplicate webhook ไม่ส่งซ้ำ;
   local saved ≠ provider accepted ≠ delivered; campaign/version/recipient trace ได้;
   วัดผลแยก cohort, ยอดคืน และข้อมูลไม่ครบโดยไม่อ้าง causal certainty

3. วงรอบ test → fix → retest (ทำเองทั้งหมด)
3.1 รัน test แคบของ service/adapter/migration ที่แตะก่อน; ทุก bug ที่พบ
    เพิ่ม regression ที่จับความผิดจริงถ้าเหมาะสม แล้วแก้ root cause และ rerun
    test แคบ + flow ที่กระทบ อย่าปิดด้วยการเปลี่ยนคำคาดหวังให้ test เขียว
3.2 ทำ DB contracts บน dedicated throwaway PostgreSQL เท่านั้น
    (ห้าม production/staging/customer DB และห้ามใช้ dump ที่มีข้อมูลลูกค้าจริง)
    ตรวจ migration ordering/idempotency/RLS/grants/isolation,
    concurrent request, changed replay, transaction rollback, audit, money/stock totals
    ทำ seed/cleanup เฉพาะ FAKE fixture ที่ตัว test เป็นเจ้าของ ตาม runbook ของ repo
3.3 ทดสอบ API 401/403/bad input/success, public rate-limit/token abuse,
    GraphQL business rejection, branch scoping, file access; test provider/cron
    ด้วย fake transport และ failure injection โดยไม่ส่งข้อความจริง
3.4 ทดสอบ browser flow ของทุกหน้าใหม่ใน desktop และ mobile width
    ด้วย disposable fixture: happy path, error, stale data, reload/retry,
    accessibility ของปุ่มยืนยันและข้อความสถานะ; ตรวจ CSS Module build
3.5 เมื่อ A–E จบ รัน full Web gate จาก apps/web: `npm run gate`
    (ติดตั้ง pinned browser ด้วย `npm run browser:install` ถ้าจำเป็น),
    แล้ว full `npm run test:db` เฉพาะฐานทิ้งได้ พร้อม script DB เฉพาะทาง
    (suite ที่ต้องใช้ฐานแยกให้รันบนฐานแยกตาม guard ของตัวเอง)
    รัน Mobile `cd apps/mobile && npm run typecheck && npm test -- --runInBand`
    และ Desktop `cd apps/desktop && npm test` แม้ไม่ได้แก้ native
    เพื่อตรวจว่า contract ที่ client ใช้ยังทำงาน
3.6 ทำ end-to-end integration run จากร้าน fixture เดียว:
    setup/import → POS sale/shift + online/chat order → payment review →
    Action Center source resolve → stock demand/PO draft/receive →
    customer return request/staff return → retention campaign eligibility/send outcome
    ตรวจ order line amount, payment, stock movements, reservations, refunds,
    loyalty, audit, action/campaign events และ report totals ให้สอดคล้อง
    ทดสอบ failure/retry กลางทางแล้ว reconcile ซ้ำ
3.7 ทุกครั้งที่ full gate หรือ integration fail ให้บันทึกสาเหตุ แก้ และ
    rerun จาก test แคบจนถึง gate/integration ที่เคย fail ซ้ำจนเขียว
    ถ้าเจอ defect เก่าที่ขวาง flow นี้ให้แก้ด้วย หากไม่เกี่ยวให้แยกหลักฐาน
    และไม่อ้างว่า test ผ่าน อย่าข้าม failing check หรือทำให้ test อ่อนลงเพื่อจบงาน

4. Release evidence และจุดหยุดที่ถูกต้อง
4.1 ห้าม deploy production, apply migration บนฐานจริง, เปิด flag ให้ลูกค้าจริง,
    publish app/installer, ส่งอีเมล/LINE/SMS จริง, เรียก payment/carrier/e-Tax จริง
    หรือ merge โดยถือว่า prompt นี้อนุญาต ถ้าต้องทำขั้นนั้น เตรียมผลและหลักฐาน
    ให้ตรวจได้ก่อน แล้วขอ approval เฉพาะขั้นสุดท้ายตามสิทธิ์ที่มีอยู่
4.2 Hardware, provider credentials/contract, ร้าน pilot และ target deployment
    ที่ไม่มีในเครื่องให้ทำ fake/contract tests ให้สุด แล้วลง `BLOCKED` พร้อม
    รายการหลักฐานภายนอกและ owner ที่ต้องใช้ อย่าทำเครื่องหมาย VERIFIED(provider),
    VERIFIED(hardware) หรือ production-ready จาก mock/pure/DB test
4.3 ส่งงานได้เมื่อ A–E มี code+docs+focused tests ครบ, gate และ DB/integration
    ที่รันได้ผ่าน, bug ในขอบเขตที่พบถูก fix+retest, และ ledger บอกชัดทุก
    external dependency ที่ยังไม่ผ่าน ถ้ายังมีงาน source/test ที่ทำได้ ให้ทำต่อ
    อย่าจบเพราะเวลาหรือจำนวนรอบเยอะ
4.4 สรุปท้ายงานเป็นตาราง A–E: สิ่งที่ทำ, tests ที่รันพร้อมผล,
    bug ที่แก้/retest, migration/schema/flag, ความเสี่ยงที่ยังเหลือ,
    สิ่งที่ต้องใช้จากคนหรือภายนอก และคำแนะนำลำดับ pilot
    ห้ามเขียนว่า “ทดสอบครบทุกระบบ” หากไม่มี DB/browser/native/provider/hardware
    ตามหลักฐานจริง
```
