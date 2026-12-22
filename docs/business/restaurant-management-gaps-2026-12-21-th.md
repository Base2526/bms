# ช่องว่างการบริหารร้านอาหาร/คาเฟ่ — สำรวจ ทำจริง ทดสอบ และข้อจำกัดก่อน rollout (2026-12-21)

branch `codex/restaurant-management-gaps-20261221` (แตกจาก `develop` @ `77236b9db`) · migration ใหม่ `10.174`, `10.175`
· **merge เข้า `develop` แล้ว (#498) แต่ยังไม่ได้ apply/deploy กับ production** · ฐานที่ใช้ทดสอบ = ฐาน throwaway ที่ restore จาก dump
(`bms_restmgmt_test_20261221`) เท่านั้น

## 1. ผลสำรวจก่อนลงมือ (มีอยู่แล้ว / มีบางส่วน / ยังไม่มี)

| ส่วน | มีอยู่แล้ว | มีบางส่วน | ยังไม่มี (ก่อนงานนี้) |
| --- | --- | --- | --- |
| Payroll & OT | ตารางกะ `bms_operation_rosters` (`10.93`, เป็นแผน ไม่ใช่หลักฐานเวลาทำงาน) · หมวดค่าใช้จ่าย WAGES · วันหยุดกลาง (`10.80`, แสดงผลอย่างเดียว) | กะ POS (`7.87`) เป็นลิ้นชักเงินสด ไม่ใช่เวลาแรงงาน | อัตราค่าจ้าง กฎ OT/วันหยุด เวลาทำงานที่ยืนยันแล้ว การคำนวณ สรุป อนุมัติ export — ไม่มีเลย |
| Marketing Campaign | retention campaign (`10.167`, `10.173`): RFM segment, consent LINE `marketing-v2`, DRAFT→APPROVED, ส่งผ่าน flag `BMS_RETENTION_SEND_ENABLED`, outcome ราย cohort | อ้างอิงคูปอง/โปรได้แต่ไม่แจก · segment RFM ตายตัว | ตัวกรองตามประวัติซื้อ/ความถี่/ยอด · แจกคูปองจริง · ผลรายแคมเปญ (conversion, ยอด, คูปอง, แต้ม) · pilot gate · **bug: ส่งแล้วไม่ตั้ง `contacted_at` ทำให้ conversion ฝั่ง treatment หาย** |
| Business Planning | แผนเปิดร้าน (`10.173`): scenario/version, cash-flow projection, runway, workbook Excel · จุดคุ้มทุนรายเมนู (`restaurantPricePlanning.ts`) · รายงานจริง (`reports.ts`, `netProfit.ts`) | เทียบ scenario ได้แต่ไม่มีกำไร/คุ้มทุน | จุดคุ้มทุนทั้งร้าน · ระยะคืนทุน · ลูกค้า×บิลเฉลี่ย×การใช้โต๊ะ · ฐานข้อมูลจริงจากรายงาน · เทียบสาขา · PDF |
| Templates 55 รายการ | สูตร/BOM/SOP (`10.62`), checklist (`10.91`), ของเสีย, นับสต็อก, PO, โอน/เบิก, รายงาน, ค่าใช้จ่าย, กะ, แคมเปญ, คูปอง, แผนเปิดร้าน | workbook มี "Opening form" หนึ่งชีต | แบบฟอร์มที่เหลือ เช่น food cost รายวัน, yield test, menu engineering, อุณหภูมิตู้เย็น, allergen, prime cost, labour %, ประเมินทำเล |

Q4 Profit/Growth Simulation ยังเป็น roadmap ([roadmap](../../apps/web/app/(main)/roadmap/page.tsx), [feature-completion-plan](../feature-completion-plan.md) ข้อ [07]) — งานนี้ **ไม่ได้** ปิดข้อนั้น
เป็นแค่การต่อยอด planner เดิมด้วยตัวเลขคุ้มทุน/คืนทุน/ความจุและฐานข้อมูลจริง

## 2. สิ่งที่ทำจริง

### 2.1 Payroll & OT — migration `10.174` · [payroll.md](payroll.md)

- ตารางใหม่ 7 ตาราง ได้แก่ `bms_payroll_rule_sets`, `_employee_rates`, `_holidays`, `_time_entries`, `_runs`, `_run_lines` และ `_events`
- ความปลอดภัยของตาราง
  - ทุกตารางใช้ FORCE RLS แบบ fail-closed
  - `bms_app` ได้สิทธิ์ UPDATE รายคอลัมน์เท่านั้น
  - events และ rates เป็นแบบ append-only
- ไฟล์ที่เพิ่ม
  - service: `lib/bms/payrollCalc.ts` (pure) + `lib/bms/payroll.ts`
  - GraphQL: `graphql/bmsPayroll.ts`
  - REST export: `GET /api/bms/payroll/runs/[id]/export?format=xlsx|pdf`
  - หน้า `/admin/payroll` (TH/EN)
- กติกาสำคัญ
  - กะ (แผน) แยกจากเวลาทำงานจริง และการนำเข้าจากกะยังต้องยืนยันอีกครั้ง
  - ห้ามยืนยันเวลาของตัวเอง ฐานข้อมูลบังคับด้วย CHECK
  - OT ที่ไม่อนุมัติจะไม่จ่ายและถูก flag
  - run ที่อนุมัติแล้วล็อกเดือนนั้น
  - สรุปรายพนักงาน และสรุปรายสาขาตามสาขาหลักของพนักงาน (สาขาบนอัตราค่าจ้าง) ทั้งบนหน้าจอและเป็นชีต "รายสาขา" ใน Excel/PDF — พนักงานที่ไปทำกะสาขาอื่นยังนับที่สาขาหลักครั้งเดียว
  - fingerprint ของ input ต้องตรงตอนอนุมัติ
  - ตั้งให้ต้องมีผู้อนุมัติคนที่สองได้
- สิทธิ์ `payroll.view` / `payroll.manage` / `payroll.approve` **ไม่ได้ seed ให้ role ใด** (ข้อมูลเงินเดือนอ่อนไหว)

### 2.2 Marketing Campaign — migration `10.175` · [retention-engine.md](../ui/retention-engine.md)

- **ตัวกรองตามประวัติซื้อ**: ความถี่ ยอดซื้อ จำนวนวันตั้งแต่ซื้อล่าสุด และ SKU ที่เคยซื้อภายใน N วัน
  - ตัวกรองแคบกลุ่มได้อย่างเดียว ไม่เพิ่มคน
  - ค่าตัวกรองเก็บไว้กับแคมเปญ (`audience_filter`)
- **แก้ bug**: เมื่อผู้ให้บริการรับข้อความแล้ว เคสจะเป็น `CONTACTED` และตั้ง `contacted_at` ทำให้ conversion ฝั่ง treatment นับได้จริง
- **แจกคูปองที่ผูกไว้** (opt-in ต่อแคมเปญ): แจกหลังส่งสำเร็จเท่านั้น
  - ถ้าลูกค้ามีคูปองนี้อยู่แล้วไม่ว่าสถานะใด ให้ข้ามเป็น `ALREADY_IN_WALLET` เพื่อไม่ reset คูปองที่ใช้แล้ว
  - ถ้าแจกล้มเหลวจะไม่ย้อนผลการส่ง
- **ผลรายแคมเปญ** (`bmsRetentionCampaignAttribution`):
  - funnel, ผู้ซื้อและ conversion ภายใน 30 วันหลังส่ง
  - ยอดขายรวม/คืน/สุทธิ, การใช้คูปอง, แต้มที่ได้/ใช้, งบที่วางไว้
  - เทียบ holdout พร้อมคำเตือนว่าเป็นความสัมพันธ์ ไม่ใช่เหตุผล
- **pilot gate**: การส่งจริงต้องมี `BMS_RETENTION_SEND_ENABLED=true` **และ** tenant ต้องอยู่ใน `BMS_RETENTION_SEND_PILOT_TENANTS`
- **แก้ bug เดิมใน `develop`**: draft ที่ไม่เลือก tier ส่ง NULL เข้า `target_membership_tier_ids` (NOT NULL) ทำให้สร้างแคมเปญไม่ได้

### 2.3 Business Planning — ไม่มี migration · [restaurant-launch-planning.md](restaurant-launch-planning.md)

- **สิ่งที่คำนวณเพิ่ม** (บล็อก `economics` ใน projection):
  - จุดคุ้มทุน (ยอดขาย/เดือน และบิล/วัน)
  - กำไรดำเนินงานรายเดือน
  - ระยะคืนทุน
  - ความจุที่นั่ง (ที่นั่ง × ชั่วโมงเปิด ÷ เวลานั่ง) และ % การใช้ที่นั่งเดือนแรก/สูงสุด/ณ จุดคุ้มทุน
- **ช่องกรอกใหม่** (ไม่บังคับ): ที่นั่ง ชั่วโมงเปิด เวลานั่งเฉลี่ย ลูกค้าต่อบิล
  - แผนเก่าที่ไม่มีช่องเหล่านี้ normalize ออกมาเหมือนเดิมทุกตัวอักษร จึงไม่กระทบ idempotency hash
- **ฐานข้อมูลจริง** (`bmsRestaurantPlanningBaseline`): ดึงตามสาขาที่ผู้ใช้มีสิทธิ์
  - รายได้สุทธิและต้นทุนขายมาจาก `getProfitSummary` จึงตรงกับหน้ารายงาน
  - ข้อมูลอื่น: จำนวนบิล วันที่มีขาย บิลโต๊ะ ลูกค้า เวลานั่ง ที่นั่ง
  - ระบบแนะนำค่าเริ่มต้น แต่ผู้ใช้ต้องกด "ใช้เป็นสมมติฐาน" เอง และตรวจทุกค่าก่อนบันทึก
- **ตารางเปรียบเทียบสาขา**: ใช้ฐานข้อมูลจริงข้างบน ส่วนตารางเปรียบเทียบ scenario เพิ่มคอลัมน์คุ้มทุน/คืนทุน/ความจุ
- **Export**: workbook เพิ่มชีต "จุดคุ้มทุนและคืนทุน" และ route เดิมรับ `format: "pdf"`

### 2.4 Templates 55 รายการ — ไม่มี migration

- **Catalog**: `lib/bms/restaurantTemplates.ts` แบ่งเป็น 8/8/10/9/5/5/4/6 ตามหมวดที่กำหนด
  - **22 รายการ** ที่ BMS ทำอยู่แล้ว เป็นลิงก์ไปหน้าระบบจริง (ไม่ทำซ้ำ)
  - **33 รายการ** ที่ยังไม่มี เป็นแบบฟอร์มดาวน์โหลด
- **Excel**: มีชีตแบบฟอร์มเปล่า 20 แถวพร้อมสูตร และชีตตัวอย่าง
- **PDF**: มีตัวอย่าง และแถวเว้นว่างสำหรับเขียน
- **ภาษา**: ไทย/อังกฤษ
- **ที่อยู่**: route `GET /api/bms/restaurant-templates/[id]?format=xlsx|pdf&lang=th|en` (สิทธิ์ `report.view`, ไม่อ่าน/เขียนข้อมูลร้าน) และหน้า `/admin/restaurant-templates`

## 3. ผลทดสอบ (รันจริงในเครื่องนี้ 2026-12-21)

| ชุด | ผล |
| --- | --- |
| `npm run typecheck` | ผ่าน |
| `payroll-contract` (pure) | 12/12 — รวมสรุปรายสาขา (BigInt ตรงกับยอดรวม, พนักงานไม่มีอัตรา, ไม่มีสาขาอยู่ท้าย) |
| `payroll-db-contract` (ฐาน throwaway) | ผ่าน — apply migration ซ้ำ 2 รอบ, ข้าม tenant, record→confirm→compute→approve→lock→void; **เจอและแก้** สิทธิ์ UPDATE `rule_set_id/currency` ที่ขาดใน migration |
| `retention-campaign-audience-contract` (pure) | 7/7 |
| `retention-campaign-attribution-db-contract` (ฐาน throwaway) | ผ่าน — ตัวกรอง, pilot gate, `CONTACTED`, คูปอง `ISSUED`/`ALREADY_IN_WALLET`, attribution; **เจอและแก้** bug NULL tier |
| `retail-growth-purchase-retention` (pure, ของเดิม) | 14/14 — ปรับ mock ที่ค้างจาก `10.173` และเพิ่ม pilot tenant |
| `restaurant-launch-economics-contract` (pure) | 7/7 |
| `restaurant-planning-baseline-db-contract` (ฐาน throwaway) | ผ่าน — 2 สาขา, บิลโต๊ะ PAID/CANCELLED, ออเดอร์ข้ามเที่ยงคืนตามเวลาไทย, ต้นทุน snapshot, ที่นั่ง (ไม่นับโต๊ะปิด/ถูกบล็อก), ผู้ใช้จำกัดสาขาเห็นเฉพาะสาขาตัวเอง, ช่วงวันที่ผิดถูกปฏิเสธ; ลบ fixture หมด |
| `restaurant-launch-planning-contract`, `restaurant-campaign-planning`, `retention-engine-contract` (ของเดิม) | ผ่าน |
| `restaurant-templates-contract` (pure) | 6/6 |
| PDF จริง (ฟอนต์ Sarabun) แบบฟอร์มไทย + สรุปแผนภาษาอังกฤษ | สร้างได้ อ่านภาษาไทยถูก |
| `release:features:check`, `regression:inventory`, `schema:export` | ผ่าน / regenerate แล้ว |
| `npm run build` (Next production build) | ผ่าน — มี `/admin/payroll`, `/admin/restaurant-templates` และ route export ทั้งสอง |
| `work-assistant-knowledge-contract`, `work-assistant-question-corpus` | ผ่าน — เพิ่ม guide `payroll.run-month`, `restaurant.plan-opening` (แก้ช่องว่างเดิมของ `/admin/restaurant-planning`), `restaurant.business-templates` พร้อมคำถามใน corpus |
| pure ทั้งชุด (`run-contract-tests.mjs pure`) | 4,212 ok · **6 ไม่ผ่าน และทั้ง 6 ไม่ผ่านบน `develop` เดิมอยู่แล้ว** (ตรวจด้วย worktree ของ `77236b9db`): i18n leak, archetype emphasis (`/admin/restaurant-planning`), Alert ไม่มี `closable`, contract-runner, เลข `10.170` ซ้ำ, realtime coverage — รายการที่ค้างไม่มีไฟล์ใหม่ของงานนี้แล้ว |

## 4. ข้อจำกัดก่อน rollout

1. **ยังไม่ได้ apply `10.174`/`10.175` กับ production**
   - ลำดับ: `10.174` → `10.175` ด้วย `psql -1`
   - `10.175` เพิ่มคอลัมน์ที่โค้ดแคมเปญใหม่อ่านทุกครั้ง จึงต้อง apply ก่อน deploy
2. **Payroll คำนวณแค่ค่าจ้างก่อนหัก**
   - ไม่มีภาษี ประกันสังคม กองทุน และไม่ใช่สลิปเงินเดือน
   - ค่าเริ่มต้น 8 ชม./30 วัน/1.5×/1×/2×/3× ต้องให้ผู้รับผิดชอบตรวจกับกฎหมายและสัญญาจ้างก่อนอนุมัติ
   - ควรรันคู่ขนานกับระบบเดิมอย่างน้อย 1 เดือน
3. **ต้องให้สิทธิ์ `payroll.*` เองต่อร้าน** — ไม่ seed ไว้ ถ้าลืม หน้าจะ 403
4. **pilot gate เปลี่ยนพฤติกรรม**: environment ที่ตั้ง `BMS_RETENTION_SEND_ENABLED=true` ไว้แล้วจะ **หยุดส่ง** จนกว่าจะใส่ tenant ใน `BMS_RETENTION_SEND_PILOT_TENANTS`
   - ต้องทดสอบ provider LINE และ pilot ร้านเดียวก่อนขยาย
   - ไม่ได้ทดสอบกับ LINE จริงในงานนี้
5. **Attribution 30 วันเป็นความสัมพันธ์** — การเทียบ holdout เป็นแค่ตัวประมาณ
6. **ฐานข้อมูลจริงของ planner ยังไม่ได้รันกับข้อมูลร้านอาหารจริง**
   - `restaurant-planning-baseline-db-contract` ทดสอบ SQL กับ schema จริงด้วย fixture แล้ว
   - ยังไม่ได้เทียบตัวเลขกับร้านที่เปิดขายจริง — ตรวจกับ `/admin/reports` ของสาขานั้นก่อนใช้
7. **เปิดในเบราว์เซอร์กับข้อมูลจำลองแล้ว 2026-12-22** — `/admin/payroll`, `/admin/restaurant-templates` และ `/admin/restaurant-planning` มี browser smoke (ไทย/อังกฤษ, 1280/390 px) ที่ mock API · ยังไม่ได้กดกับฐานข้อมูลจริงหรือร้านจริง
8. **Templates เป็นแบบฟอร์มเปล่า**
   - ไม่ใช่หลักฐานว่าเกิดขึ้นจริง
   - ตัวเลขเกณฑ์ (อุณหภูมิ, % เป้า) และรายการใบอนุญาตเป็นตัวอย่าง ต้องตรวจกับหน่วยงานในพื้นที่
9. **แก้แล้ว 2026-12-22**: เลข migration `10.170` เคยซ้ำสองไฟล์ — ไฟล์ RLS ย้ายเป็น `10.176__bms_inventory_restock_rls_fail_closed.sql` (เนื้อ SQL เดิม) ส่วน `10.170` เหลือเฉพาะรหัสจับคู่เครื่อง POS
10. **ไม่ได้รัน DB contract ชุดอื่นทั้งหมด** — รันเฉพาะชุดที่เกี่ยวข้อง และ CI ไม่มีโหมด DB
