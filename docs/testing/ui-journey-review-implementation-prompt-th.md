# Prompt: สร้าง UI Journey Review ให้ครบ BMS

คัดลอกข้อความในกรอบไปให้ coding agent ที่เปิด BMS repository ใช้ได้ทันที เป้าหมายคือ **ลงมือทำระบบและตรวจผล** ไม่ใช่เขียนแผนเพิ่ม งานครอบคลุม Web frontend, backend, POS, Kiosk และหน้าแอดมินอ่านผล โดยมีข้อจำกัดของหลักฐานจริงตาม [แผน](ui-journey-review-plan-th.md)

```text
ทำ UI Journey Review ใน BMS ให้ครบตาม docs/testing/ui-journey-review-plan-th.md โดยลงมือแก้ source, tests และ docs จริง ไม่หยุดที่การวิเคราะห์หรือ prototype ใช้เวลาได้เต็มที่ ทำต่อจนเกณฑ์ส่งงานด้านล่างครบ และรายงานช่องว่างที่ต้องใช้ DB/อุปกรณ์/provider ซึ่งสภาพแวดล้อมนี้ไม่มีอย่างตรงไปตรงมา

เป้าหมาย: ทีมพัฒนารันเครื่องมือเพื่อสร้าง review artifact จากหลักฐานจริงได้; ผู้ตรวจเปิด viewer แล้วเห็นหน้าจอ ลำดับการกระทำ ทางแยก error/retry หลักฐาน backend และขอบเขตที่ยังไม่พิสูจน์; platform admin เปิด review ที่เผยแพร่โดยตั้งใจผ่านหน้าแอดมินแบบอ่านอย่างเดียวได้ ทุก surface ของ BMS มีทะเบียน flow และสถานะ coverage ไม่สร้างภาพหรือ PASS เพื่อปิดช่องว่าง

0. เตรียมงานและกติกา
- อยู่บน branch `codex/ui-journey-review-plan` ถ้า branch นี้มีอยู่; ตรวจ git status ก่อนแก้ ห้ามเขียนทับงานที่ยังไม่ commit ของผู้ใช้ ถ้าเริ่มจาก branch อื่นและมีงานค้าง ให้แยกงานอย่างปลอดภัยตามกติกา repo
- อ่าน AGENTS.md, apps/web/AGENTS.md, CLAUDE.md, docs/agent-invariants.md หัวข้อที่เกี่ยว, docs/testing/ui-journey-review-plan-th.md, docs/testing/browser-smoke-coverage.md, scripts/README.md, docs/architecture/release-evidence-review.md และ README ของ Mobile/Desktop/Kiosk ก่อนออกแบบ อ่าน docs/AI_GUIDELINES.md หากแตะ AI orchestration/tool/customer response; อ่าน pharmacy README หากแตะ pharmacy
- สำรวจ service → API/GraphQL → UI caller → tests → docs ของจุดที่จะเปลี่ยน ตาม AGENTS.md ถ้าต้องแก้ Next.js อ่าน guide ใน apps/web/node_modules/next/dist/docs/ ก่อน
- สร้าง progress ledger ใต้ docs/testing/ ตั้งแต่ต้น: งาน, เจ้าของ surface, หลักฐาน, สถานะ TODO/IN_PROGRESS/VERIFIED/BLOCKED, revision, เหตุผลที่ block อัปเดตเมื่อจบแต่ละช่วง เพื่อให้ทำต่อได้แม้ context ถูกสรุป
- ใช้ rg สำหรับค้นหา ไม่มีการ deploy production, apply migration กับฐานจริง, เปิด flag, merge, ส่งภาพไป third-party, หรือเผยแพร่ภาพจริงโดยอัตโนมัติ ห้าม commit .env, token, PIN, PII, database dump, screenshot/trace จาก tenant จริง
- ประเมิน upstream ui-journey-review จาก repository/package ปัจจุบันก่อนเลือกใช้: license, version pin, Node/React/Next compatibility, CSP, build size และ offline behavior หากเหมาะให้ใช้เป็น renderer/builder ถ้าไม่เหมาะให้ทำ adapter/viewer เฉพาะที่จำเป็นและบันทึกเหตุผล ห้ามรันคำสั่ง npx จากภาพโซเชียลโดยไม่ตรวจ source

1. ทำทะเบียนทุก surface ก่อน capture
- รวบรวม flow จาก docs/feature-inventory.md, browser-smoke-catalog.json, scripts/*-browser-smoke.mjs, Web REST/GraphQL/service contracts, apps/mobile, apps/desktop, apps/kiosk-desktop และ apps/kiosk-android รวมถึง release-evidence gates
- แยก Web public/admin, backend, Web POS, Mobile POS, Desktop POS, Restaurant/Retail Kiosk Web, Kiosk Desktop/Android ระบุ entry point, actor, branch/permission, happy path, denial, error, retry, service/API, test และหลักฐานที่ขาด
- ให้ flowId เสถียรและจับคู่ test ได้จริง Flow ที่ไม่มี test/capture ต้องอยู่ในทะเบียนด้วยสถานะ not-covered; ห้ามนับจำนวน test file เป็นความพร้อมของ feature
- ตรวจ dependency ข้าม surface โดยเฉพาะ Customer → AI → CRM → Order → Inventory → Payment → Shipping, sale/return/void, POS offline replay และ Kiosk proposal → staff acceptance → POS payment → receipt/queue อย่าสรุป request code เป็น queue number หรือการจ่ายเงิน

2. สร้าง artifact contract และ CLI สำหรับทีมพัฒนา
- นิยาม versioned schema ของ journey: metadata (flowId, commit/revision, environment, fixture vs real, tenant scope, actor, platform/device, locale, viewport/theme, timestamp, reviewer), graph nodes/edges, evidence reference, capture provenance, checksum และ privacy classification
- Node รองรับ screen/action/decision/backend/outcome/gap; evidence status แยก observed, test-backed, source-confirmed, unverified; test-backed ต้องอ้างผลรันของ revision เดียวกัน ไม่ยกระดับ status จากชื่อไฟล์หรือ screenshot ล้วน
- ตัว validate ปฏิเสธ graph ที่อ้าง node หาย, asset path หลุด directory, symlink/path traversal, URL ภายนอก, checksum ผิด, MIME/ขนาดเกิน, provenance ขาด, duplicate ID, malformed JSON และการอ้างผล test ที่ไม่มีจริง ออก error ที่ชี้จุดแก้ได้
- สร้าง CLI สำหรับ init/validate/build/preview หรือคำสั่งเทียบเท่า พร้อมตัวอย่างจาก synthetic fixtures และ README ที่รันได้บน Windows PowerShell และ CI; output ใน .test-output หรือ private directory เท่านั้น
- Static viewer ต้องเปิดผ่าน local HTTP, ใช้งาน desktop/mobile, keyboard, pan/zoom, fit/reset, เปิดภาพขยาย, ทางแยก, error/retry, detail ของ backend/gap และการบอก fixture/unverified ที่เด่นชัด ห้ามโหลด asset/network ภายนอกโดยไม่จำเป็น ห้ามเขียน business state

3. ต่อกับหลักฐานที่ BMS มีอยู่
- เพิ่ม opt-in capture/export ใน scripts/run-browser-smokes.mjs และ scripts/testing/playwright-browser-smoke.cjs โดยไม่เปลี่ยน default gate: `npm run gate` ยังลบ success captures ตามเดิมและไม่ช้าลงอย่างมีนัยสำคัญ; โหมด review เก็บ captures ของ run ที่เลือกพร้อม result/trace/provenance แยก PASS/FAIL และไม่ทับ attempt เก่า
- อย่าใช้ final screenshot ของ smoke แทนทุกขั้นของ flow เพิ่มจุด capture ที่ระบุชื่อ state/step อย่างชัดเจนในเส้นทางนำร่อง และขยายตามทะเบียน ตรวจภาพจริงด้วยการเปิดดู ไม่ใช่แค่เช็คว่ามีไฟล์
- จับคู่ backend node กับผล pure/DB/API/GraphQL contracts ตาม revision โดยแสดงการปฏิเสธ permission, tenant isolation, transaction rollback, duplicate/idempotency, money/stock และ realtime ตามความเสี่ยง; viewer ไม่รัน SQL หรือเปลี่ยน business logic
- Mobile/desktop/kiosk native ใช้ผล Jest/Node/Android source tests และภาพ simulator/device แยกชนิด ระบุ OS/build/hardware; สิ่งที่ยังไม่มี physical device, signed build หรือ target tenant ให้เป็น unverified ห้ามปลอม capture
- ทำ review ที่ตรวจได้จริงอย่างน้อยสาม end-to-end slices: Web order → signed checkout, POS sale → return/void, Kiosk proposal → staff acceptance → POS payment แต่ละ slice มี happy path, denial/failure, retry ที่มีหลักฐานจริงหรือ gap ที่ติดป้ายชัด ครอบคลุม th/en และ desktop/mobile ในจุดที่ UI รองรับ

4. หน้าแอดมินและที่เก็บแบบ private
- สำรวจระบบ files/storage เดิมก่อนเลือกออกแบบ ใช้ private store ที่รองรับ multi-instance และมีขนาด/retention จำกัด ไม่มีภาพใน apps/web/public หรือ generic public file route ใช้ dedicated authenticated streaming route สำหรับ image/JSON
- รุ่นแรกให้ platform admin ที่ยืนยันกับ DB เท่านั้นเปิดรายการ/รายละเอียด review; endpoint ทุกตัวมี 401/403, ตรวจ scope และ path, content-type, size, cache policy, no-store ตามความเหมาะสม หากมี tenant-owned table ใหม่ต้องมี tenant_id, fail-closed RLS, bms_app grants และ migration หมายเลขใหม่ตามกติกา repo
- การเผยแพร่/ถอน review เป็นขั้นตอนแยกจาก viewer และมี audit ใน transaction เดียวกับ metadata write; ต้องผ่านการตรวจ metadata และ pixels เพื่อกัน PII/secret ไม่มี auto-publish จาก CI หน้า viewer เป็น read-only ไม่มีปุ่มทำ business mutation
- ใส่ navigation, th/en i18n keys ตาม namespace, permission visibility, คู่มือในแอปถ้า workflow operator เปลี่ยน และเอกสารสถาปัตยกรรม/API/DB เมื่อมี data model ใหม่ route/layout/CSS Module ต้องเปิดจริงใน browser ที่ desktop/mobile
- ถ้าสภาพแวดล้อมไม่มี private store/DB สำหรับทดสอบ ให้ implement source + isolated fixture และทดสอบ denial ให้มากที่สุด ระบุ live/target storage เป็น BLOCKED; ห้ามแสดง admin page ว่ามี published review ทั้งที่ไม่มี

5. ทดสอบและแก้จนจบ
- เริ่ม narrow tests: schema validator valid/invalid/path traversal/checksum, CLI build/preview, opt-in capture success/failure, unchanged default runner, artifact privacy, API 401/403/cross-tenant, publish/revoke/audit, viewer interaction/accessibility/mobile overflow
- รัน Web typecheck, pure contracts, build, browser catalog และ affected browser smokes; เมื่อแก้ Web route/CSS ให้เปิด route จริงที่ desktop/mobile; รัน `cd apps/web && npm run gate` ก่อนจบหรือบันทึก blocker ที่เกิดจริง
- รัน mobile typecheck/Jest, Desktop Node tests, Kiosk Desktop tests และ Android source tests ที่สภาพแวดล้อมรองรับ ถ้าแก้ native; DB contract เฉพาะ throwaway instance ตาม runbook ห้ามใช้ production
- ตรวจความปลอดภัยของ artifact: ไม่มี network call ไป origin ภายนอก, ไม่มี token/PII ใน filenames/JSON/ภาพ, ไม่มี public access, symlink/path traversal fail closed, unauthorized image streaming fail, revocation ตัดการเข้าถึง ตรวจ bytes และ pixels ก่อนใช้ภาพจริง
- ใช้ release-evidence-review.md เป็นเกณฑ์ภายนอก Journey Review เป็น evidence index ไม่เปลี่ยน gate status อัตโนมัติ ห้ามอ้างว่า browser fixture พิสูจน์เงิน/สต็อก/เครื่องพิมพ์/เภสัชกร/provider จริง

6. เกณฑ์ส่งงาน
- มี source, tests, docs และคำสั่งรันที่ทำซ้ำได้ ไม่ใช่แค่ proposal; branch มี diff ที่ review ได้และไม่แตะ user changes
- เปิด review ตัวอย่างอย่างน้อยสาม slices ใน viewer จริงได้ ตรวจ visual desktop/mobile แล้ว พร้อม provenance, ทางแยก, backend evidence และ gaps ที่อ่านเข้าใจทันที
- ทะเบียนทุก surface ที่ระบุในข้อ 1 ครบ มี coverage status ตามหลักฐานจริง; ไม่มี false PASS หรือภาพจำลองที่ไม่ได้ติดป้าย
- หน้าแอดมินแสดงเฉพาะ published/private artifacts, platform-admin only, read-only, ผ่าน auth/denial tests; unpublished/revoked/cross-tenant assets อ่านไม่ได้
- ผล test ที่รันจริง, exit code, environment, revision และข้อจำกัดที่ยัง BLOCKED บันทึกใน ledger และสรุปท้ายงาน; ถ้า hardware/provider/target DB ไม่มี ให้ปิด source task เท่าที่ตรวจได้และระบุ external acceptance ที่ยังต้องทำ ไม่กล่าวว่า production-ready
- สรุปไฟล์ที่เปลี่ยน วิธีเปิด viewer/หน้าแอดมิน ผลทดสอบ และความเสี่ยงคงเหลือด้วยภาษาที่ผู้ใช้ทำตามได้

ทำงานต่ออัตโนมัติเมื่อเจอข้อผิดพลาด แก้และ retest ไม่หยุดเพื่อถามเรื่อง implementation choice ที่ตัดสินจาก repo ได้ และอย่าหยุดหลังทำได้เพียงหนึ่ง surface
```
