# Prompt ปิดช่องว่าง implementation ร้านค้าปลีก A–E

ใช้ prompt นี้ต่อจากงานที่มีอยู่ใน repository และผล independent recheck วันที่
2026-12-14 ไม่ใช่คำสั่งให้เริ่ม implementation ใหม่หรือเชื่อว่า ledger เดิมเป็นหลักฐานว่า
ผ่านแล้ว ขอบเขตคือแก้ช่องว่างที่ยังทำได้ ตรวจซ้ำ และรายงาน dependency ภายนอกตามจริง

```text
คุณเป็น coding agent ที่เปิด BMS repository ได้ ภารกิจคือ COMPLETE → VERIFY → FIX → RETEST
implementation ร้านค้าปลีก A–E ตามแผนและผล independent recheck ปัจจุบัน
ทำต่อจนงาน source, test, docs และ verification ที่ทำได้ใน workspace เสร็จ
ไม่จำกัดเวลา ไม่หยุดเพราะผ่าน pure tests, build หรือ Web gate เพียงอย่างเดียว
ถ้า context ถูกสรุป ให้กลับไปอ่าน ledger แล้วทำงานต่อจากสถานะล่าสุด
อย่าตอบว่าเสร็จหรือ “ทดสอบครบทุกระบบ” เมื่อยังไม่มีหลักฐานตามเกณฑ์รับจริง

เอกสารอ้างอิงที่ต้องอ่านก่อนแก้:
- AGENTS.md ที่ root และใน subdirectory ที่แตะ, CLAUDE.md
- docs/agent-invariants.md เฉพาะทุกหมวดที่เกี่ยวข้อง และ
  docs/AI_GUIDELINES.md ก่อนแตะ prompt, AI tool, slip analysis หรือ customer response
- docs/business/retail-growth-feature-plan-th.md
- docs/business/retail-growth-implementation-prompt-th.md
- docs/architecture/retail-growth-implementation-2026-12-14.md
- docs/architecture/database.md, scripts/README.md, runbook DB/realtime/โดเมนที่แตะ
- โค้ด, migration 10.165–10.168, GraphQL schema, browser fixtures และ tests ปัจจุบัน

กติกาเริ่มต้น:
1. ตรวจ git status/branch/diff ก่อนทำอะไร แยกการเปลี่ยนของผู้ใช้กับงานที่จะทำ
   รักษาไฟล์ที่แก้ค้างอยู่ ห้ามแก้ไฟล์ลับ .env, dump หรือข้อมูลลูกค้า
   ตรวจเลข migration ทั้ง repo แบบเรียงตัวเลขและค้นเลขชนข้าม branch ก่อนเพิ่ม migration
2. อ่าน UI → REST/GraphQL → service → SQL/RLS → event/audit → test/docs ของแต่ละงาน
   เทียบ acceptance ในแผนทีละข้อและเพิ่มสถานะพร้อมหลักฐานใน ledger
   อย่าสรุปจากข้อความ VERIFIED เก่าหรือจาก mock ว่า integration ผ่าน
3. เลือกการแก้ root cause ที่เล็กและครบ workflow ใช้ service เจ้าของธุรกรรมเดิม
   ทุก write ต้อง tenant-scoped ผ่าน beginTenantTx; sensitive audit อยู่ transaction เดียวกัน
   server ตรวจ RBAC, branch, customer/channel scope และ human confirmation ทุกครั้ง
   idempotency key ผูก payload และ replay ต้องตรวจสิทธิ์ปัจจุบัน
4. AI ไม่มีสิทธิ์อนุมัติ, query DB ตรง, สร้าง SQL หรือส่งข้อความจริงเอง
   อย่าเพิ่ม AI tool โดยไม่ผ่าน catalog wrapper, permission, validation, audit และ
   human confirmation ตาม AI_GUIDELINES; หากไม่จำเป็น อย่าเพิ่ม AI surface
5. การทดสอบหรือ fixture ห้ามส่ง LINE/อีเมล/SMS จริง เปิด flag ของร้านจริง,
   ใช้ production/staging/ข้อมูลลูกค้าจริง, deploy, apply migration บนฐานจริง หรือ merge
   prompt นี้ไม่อนุญาตขั้นเหล่านั้น เตรียมผลให้ตรวจได้ก่อนขออนุมัติขั้นสุดท้าย

งาน A — Action Center ที่ branch-scoped และปิดได้จากหลักฐาน:
- แก้ bmsActions/read model ให้ operator ที่จำกัดสาขาเห็นเฉพาะ source item ในสาขา
  ที่ server อนุญาต โดยไม่รั่ว whole-shop aggregate หรือ action ที่ไม่มี branch ชัดเจน
  ตัวอ่านต้อง bounded, server-backed, paginate/filter สถานะ เจ้าของ สาขา กำหนดเสร็จ
  และแสดงจำนวนค้างที่ตรงกับ filter จาก server; UI ไทย/อังกฤษและ mobile ใช้งานได้
- ตรวจสิทธิ์ปัจจุบันของ source และ branch อีกครั้งก่อน transition รวมถึง direct link
  ไป payment/order ห้ามอาศัยการเห็น action เป็นสิทธิ์อ่านหรือยืนยันต้นทาง
- ทดสอบ refresh พร้อมกันหลาย instance, source เปลี่ยน/หายระหว่าง refresh/close,
  identity ข้ามวัน, stale action, duplicate event, rollback audit และ denied branch
  พิสูจน์ว่า COMPLETED/DISMISSED/EXPIRED ไม่สร้างหลักฐานแก้ปัญหาเทียม
  ถ้านโยบาย human dismissal ระบุได้ ให้แยกเหตุผลปิดโดยคนจาก RESOLVED ที่ตรวจจาก source
- ใช้ exact source type/id/tenant/branch, ไม่คัดลอก PII ลง action และไม่ให้ Action Center
  error ย้อนธุรกรรม payment/order; อัปเดต schema.graphql, manual, dictionary และ tests

งาน B — readiness/import ถึง POS/ปิดกะ:
- ยืนยันว่าทุก readiness check อ่าน service เจ้าของข้อมูลจริงและแยก PASS/FAIL/UNKNOWN/
  SKIPPED ตามหลักฐาน; การอ่านล้มเหลวรวม getClient failure ต้องเป็น UNKNOWN
  ผู้ไม่มีสิทธิ์ต้องไม่เห็นรายละเอียดที่อ่านไม่ได้ และ UI ห้ามเสนอ PASS จาก checkbox
- ทำ partial import ให้รายงาน CREATE/UPDATE/ERROR ตามแถวจริง; corrected-file retry
  ต้อง re-preview, ตรวจ stable row identity, duplicate SKU/barcode, quota, pack/price,
  stale preview, file ซ้ำ, ผล commit ที่หาย/ซ้ำ และ draft visibility
  ห้ามบอกว่า commit atomic หากบริการเดิมสำเร็จบางแถว
- เพิ่ม/รัน flow ด้วยร้าน fixture เดียว: setup → import → แก้แถวผิด → publish ตามสิทธิ์ →
  pair POS/cashier → เปิดกะ → bill เล็กหนึ่งรายการ → receipt/payment/stock → ปิดกะ
  ข้อมูลจำลองต้องแยกจากยอดจริง; ตรวจ order/payment/shift totals กับบริการต้นทาง
- Fault tests ต้องครอบคลุม DB read failure, denied role/branch, retry หลังผลไม่แน่ชัด,
  การนำเข้าซ้ำ และ POS/shift failure โดยไม่ทิ้งยอด/stock ครึ่งชุด

งาน C — คำขอคืนสินค้าและหลักฐานยืนยันตัวตน:
- ตรวจเส้นทาง token ที่ออกโดย server ว่า purpose, tenant/order/customer binding,
  expiry, rotation/revocation, rate limit และ no-store ครบ; public route/file ต้องไม่รั่ว
  PII หรือไฟล์ส่วนตัวจากการรู้ order id/token ของคนอื่น
- ออกแบบและลงมือทำวิธียืนยันผู้ร้องที่ตรวจสอบย้อนหลังได้สำหรับ staff-assisted path
  ตาม identity/verification service และนโยบายร้านที่มีจริง; เก็บ method/reference/actor/time
  เท่าที่จำเป็นใน audit ห้ามใช้ boolean customerVerified ที่พนักงานติ๊กเองเป็นหลักฐานเดียว
  ถ้านโยบายร้านยังไม่กำหนด ให้ปิดทาง staff-assisted ที่พิสูจน์ไม่ได้และบันทึก BLOCKED(policy)
  โดยรักษา server-issued verified token path ที่ปลอดภัย
- ทดสอบ token ผิด purpose/หมดอายุ/ถูก revoke, ส่งซ้ำ, ขอเกินยอด, ขอพร้อมกันหลายคน,
  tenant/branch/file denial, rejected evidence, request-only review ที่ไม่ขยับเงิน/สต็อก
  และการเชื่อม POS/OMS return จริงด้วย idempotency key เดิม
- ยืนยัน lot/serial/tax-document/second PIN/RBAC/rollback และ reconciliation:
  REQUESTED/APPROVED_FOR_PROCESSING ไม่ใช่ refund หรือ stock receipt;
  ลูกค้าเห็น RETURNED/refunded ตามผลที่บริการต้นทาง commit แล้วเท่านั้น

งาน D — PO draft จากหลักฐาน:
- ตรวจ line evidence ว่ามี usable/reserved/incoming/sales/demand/lead time/safety stock,
  suggestedQty/data quality, supplier/cost/unit/pack/MOQ และ timestamp ที่ตรวจได้
  ข้อมูล supplier/cost/conversion ไม่ครบต้องหยุดหรือให้ตรวจ ไม่เดาราคา/หน่วย
- Confirm ต้องล็อก/re-read branch permission, mapping, cost, stock, reserved, incoming
  และ preview digest/expiry ใน tenant transaction; เมื่อเปลี่ยนแล้วกลับ preview ใหม่
  duplicate confirm payload เดิมให้ผลเดิมตาม contract, payload ต่างต้อง conflict
- ใช้ purchase service เจ้าของ PO, human confirm และ audit ใน transaction เดียว
  PO creation ห้ามรับสินค้า/ขยับ stock เอง; คำขอสาขา/PO draft ห้ามนับ incoming ซ้ำ
  หาก pilot รองรับเพียง pack_qty=1 ให้ UI/เอกสารบอกข้อจำกัดชัดและทดสอบ reject conversion
  ที่ยังไม่รองรับ; หากแผนบังคับ conversion ให้ทำผ่าน mapping ที่ตรวจแล้ว
- DB/browser fault tests: missing supplier/cost/unit, stock/incoming/cost drift,
  stale preview, confirm race/replay, branch denial, rollback ของ PO/audit/stock

งาน E — consent และผลส่งที่พิสูจน์ได้:
- Consent ที่ใช้ส่งต้องมีหลักฐาน explicit opt-in จากวิธีที่ตรวจได้ ไม่อาศัยเพียง
  inbound message id ที่มีอยู่และ staff assertion; กำหนด source/purpose/channel/
  version/time/withdrawal ที่ตรวจได้โดยไม่คัดลอก PII หรือให้ AI อนุมาน consent
  ถ้ายังไม่มีนโยบายหรือหลักฐานจริง ให้แสดง NOT_ELIGIBLE/BLOCKED(consent)
  และไม่ส่งข้อความ แม้ transport ถูก mock หรือ flag ถูกเปิดใน test
- ตรวจ consent, opt-out, holdout, channel permission, identity และ suppression หลัง claim
  และก่อน provider call ทุก recipient; provider timeout/uncertain ห้าม auto-resend
  โดยไม่มี reconciliation/idempotency evidence; duplicate callback ไม่สร้างผลซ้ำ
- แยก QUEUED/CLAIMED/SENT_TO_PROVIDER/DELIVERED/FAILED/UNCERTAIN อย่างซื่อตรง
  provider acceptance ไม่เท่ากับ delivery; ไม่มี receipt ต้องไม่แสดง delivered
  ใช้ fake transport ใน test เท่านั้นจนกว่าจะมี provider contract จริง
- ตรวจ cohort denominator, holdout, conversion window, refunds จาก POS และ non-POS,
  ยอดสุทธิ, complaint/opt-out, missing data และ uncertainty; ห้ามอ้างผลเชิงเหตุจาก
  treatment/holdout อย่างเด็ดขาดโดยไม่มีหลักฐานรองรับ

ฐานข้อมูลและ integration ที่ต้องทำ:
1. ตรวจ migration 10.165–10.168 กับ migration BMS เต็ม: ordering, rerun, RLS/forced RLS,
   bms_app grants/sequence, composite FK, unique/index, enum/state, trigger rollback,
   tenant isolation และความเข้ากันได้กับ parent schema ที่ deploy จริง
   ห้ามแก้ migration ที่อาจถูก apply แล้ว; ถ้าต้องแก้ให้เพิ่มเลขใหม่
2. ค้นหา/จัดเตรียมฐาน BMS เต็มแบบ disposable และ sanitized จาก fixture/runbook/schema-only
   ที่ได้รับอนุญาต ห้ามใช้ production/staging หรือ dump ที่มีข้อมูลลูกค้าจริง
   synthetic bootstrap ที่มีเฉพาะตารางสำหรับ 10.165–10.168 ใช้พิสูจน์ migration เฉพาะส่วน
   แต่ห้ามนับเป็น full DB fixture หากหาไม่ได้ ให้ลง BLOCKED(full DB fixture) ระบุสิ่งที่
   ลองหาและสิ่งที่ต้องใช้จากเจ้าของ environment แล้วทำ source/fixture tests ที่เหลือให้สุด
3. เมื่อมีฐานเต็ม: รัน `cd apps/web && npm run test:db` และ flow A–E จากร้าน fixture เดียว
   ตรวจ order line amount, payments, shifts, stock movements, reservations, PO/receipts,
   return/refund, action/event/audit และ report totals ให้ตรงกัน ทั้ง success/failure/replay
   เก็บ query/checksum/assertion ที่พิสูจน์ยอดและ rollback; ไม่อ้างว่าผ่านจาก log ทั่วไป
4. ทดสอบ provider/hardware/pilot เฉพาะเมื่อมี contract, credential, อุปกรณ์หรือร้านที่
   ได้รับอนุญาตจริง; มิฉะนั้นลง BLOCKED(provider/hardware/pilot) แยกจาก source/test pass

วงรอบตรวจและเกณฑ์จบ:
- ทุก defect: ทำ regression ที่ fail ด้วยโค้ดเดิมก่อนถ้าทำได้ → แก้ root cause →
  รัน test แคบ → impacted flow → full gate อีกครั้ง ห้ามลด assertion, skip test,
  หรือเปลี่ยน expected ให้เขียวโดยไม่ได้แก้พฤติกรรม
- รัน Web `cd apps/web && npm run gate`; Mobile `cd apps/mobile && npm run typecheck
  && npm test -- --runInBand`; Desktop `cd apps/desktop && npm test` หลังแก้เสร็จ
  เปิดทุกหน้าที่เปลี่ยนด้วย browser ที่ desktop/mobile width รวม Thai/English,
  success, denial, stale/error/retry; หาก full gate fail ให้แก้แล้วรันใหม่จนผ่าน
- อัปเดต docs/architecture/retail-growth-implementation-2026-12-14.md ต่อเนื่อง:
  acceptance checklist A–E ทีละข้อ, code path, test command/exit/count, red→fix→green,
  DB schema/fixture provenance, browser widths, native result และ BLOCKED ที่เหลือ
  อัปเดต docs/architecture/database.md, business docs, in-app manual, release inventory
  และ schema.graphql ใน change ที่เกี่ยวข้อง; ตรวจ `git diff --check` และ git status ท้ายงาน
- ก่อนจบให้ไล่ acceptance ใน feature plan ทั้งหมดอีกรอบ งาน source/test ที่ทำได้ต้องไม่ค้าง
  ถ้าขาด input จำเป็นจากผู้ใช้หรือ dependency ภายนอก ให้ถามเฉพาะข้อมูลที่ขาดพร้อม
  ผลที่ทำไว้แล้วและเหตุผลว่าทำต่อส่วนใดไม่ได้; ระหว่างรอให้ทำส่วนอิสระต่อ
- สรุปเป็นตาราง A–E: ผ่านด้วยหลักฐานอะไร, bug ที่แก้และ retest, ยังไม่พิสูจน์อะไร,
  BLOCKED โดยใคร/ต้องใช้อะไร ห้ามใช้คำว่า “ทดสอบครบทุกระบบ” หาก full DB, provider,
  hardware หรือ pilot ยังไม่มีหลักฐาน และห้ามถือว่า prompt นี้อนุญาต rollout/merge
```
