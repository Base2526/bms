# Prompt สำหรับทบทวน Roadmap BMS

อัปเดต 2 ธันวาคม 2026 · ใช้กับหน้า `/roadmap` ใน `apps/web/app/(main)/roadmap/page.tsx`

## ข้อวิเคราะห์รอบนี้

- หน้าเดิมอ้างอิง 14 กันยายน 2026 และใช้เปอร์เซ็นต์ที่คิดจากสถานะ `done`/`in_progress` เอง จึงอาจถูกอ่านผิดว่าเป็นความพร้อมเปิดใช้จริง
- รายการความสามารถรวมโค้ดที่มีแล้วกับงานที่ยังติด migration, feature flag, provider, hardware หรือการตรวจรับบนระบบเป้าหมาย
- ข้อความ Retail Local ว่าไม่มี local server ล้าสมัย: มี technical pilot แบบ self-hosted แล้ว แต่ยังไม่ใช่ Commercial/GA
- Kiosk ลูกค้าและคลินิกผู้ป่วยนอกมี pilot ในรีโป แต่ยังไม่ผ่านการตรวจรับเพื่อเปิดใช้กับลูกค้าจริง
- Q1–Q9 เป็นกลุ่มงานตามลำดับเนื้อหา ไม่ใช่กำหนดส่งตามไตรมาส; Q7 ประกันภัยยังเป็นงานศึกษาและต้องตรวจข้อกำกับก่อนสร้างคำมั่นต่อสาธารณะ

## บัญชีตรวจข้อความรอบ 2 ธันวาคม 2026

| ข้อความบนหน้า | หลักฐานในรีโป | สถานะที่ใช้ | ด่านที่ยังขาด |
| --- | --- | --- | --- |
| Q1–Q2 Action Center/สต็อก | `docs/architecture/system.md` § Phase 1, `lib/bms/actionCenter.ts`, migration `9.12`–`9.13` | มีโค้ด advisory | schema/flag/สิทธิ์ของร้านเป้าหมาย, เทส commit ที่ปล่อย, ผลนำร่อง |
| Q3 Retention | `docs/architecture/system.md` § Phase 2, `lib/bms/retention.ts`, migration `9.14` | มีโค้ด propose-only | ข้อมูลตัวตนลูกค้า, feature gate, ผลนำร่องและการวัดผลจริง |
| Q4 Profit/Growth | `docs/feature-inventory.md` § รายงาน, `docs/architecture/system.md` | วางแผนรวม; มีเพียงส่วนประกอบบางส่วน | นิยาม contribution margin, ข้อมูลต้นทุนและผลทดสอบ scenario |
| Q5–Q6 Board game/Mobile POS | `docs/architecture/system.md`, `apps/mobile/README.md`, `scripts/release-feature-registry.json` | โค้ดหลักมีแล้ว; mobile rollout ยังทำ | build ลงนาม, hardware, recovery/load และหลักฐานร้านจริง |
| Q8 Kiosk | `docs/business/restaurant-kiosk-pilot-checklist.md`, `docs/business/retail-kiosk-pilot-checklist.md`, `apps/kiosk-android/README.md` | assisted pilot / No-Go | DB restore, อุปกรณ์และ POS/ใบเสร็จจริง, signed release, ผู้อนุมัติสาขา |
| Retail Local/คลินิก/ร้านยา | `docs/business/retail-local-ga-readiness.md`, `docs/business/clinic-pilot-technical-th.md`, `apps/web/lib/bms/pharmacy/README.md` | technical pilot หรือ flag ปิด | ผู้เชี่ยวชาญ, ความเป็นส่วนตัว/ภาษี, ฐานและอุปกรณ์จริง, target rollout |
| Q7 ประกันภัย/Q9 release | ไม่พบ service ประกันภัยใน BMS; `docs/architecture/release-evidence-review.md` ระบุด่าน release | งานศึกษา / ด่านตรวจรับ | มติผลิตภัณฑ์และข้อกำกับ; commit, artifact, schema, pilot และอนุมัติปล่อยใช้ |

รายการนี้ตรวจสถานะจาก source tree และเอกสารเท่านั้น ไม่ใช่ผล deploy ของ tenant ใด

## Recheck หลังแก้หน้า

- พบและแก้: ป้ายสีเขียวของ “มีโค้ดแล้ว” อาจสื่อว่าผ่าน production จึงใช้สีน้ำเงิน; สีเหลืองระบุงานที่ยังทำ/ตรวจรับ
- พบและแก้: หัวข้อ “เกณฑ์ส่งมอบ” อาจสื่อว่าปิดด่านแล้ว จึงเปลี่ยนเป็น “ขอบเขตและสิ่งที่ต้องตรวจ” / “Scope and checks”
- พบและแก้: แท็กจัดหมวดภายใน เช่น `killer-feature` แสดงบนหน้าสาธารณะ จึงเอาแท็กเหล่านั้นออกจากข้อมูลหน้าและการแสดงผล
- Web gate บน commit `255ec9138` ก่อนการแก้สามจุดนี้ผ่าน: release registry, regression inventory, typecheck, pure 4,075 ผ่าน/10 ข้าม และ production build. หลังแก้ typecheck และ `board-game-cafe-contract` 25/25 ผ่าน; เปิด `/th/roadmap` และ `/en/roadmap` ที่ 1280/375 px แล้วไม่พบแนวนอนล้นและไม่เห็นแท็กภายใน
- Browser smoke scripts ของ Flow และ Header ยังไม่ได้รันในเครื่องนี้ เพราะไม่มีโมดูล `playwright` ที่สคริปต์ import; การตรวจหน้า Roadmap ผ่าน browser ไม่แทนการรันสคริปต์สองไฟล์นั้น

## Prompt คัดลอกไปใช้

```text
คุณเป็น product owner และวิศวกรตรวจหลักฐานของ BMS ในรีโปนี้ ช่วยทบทวนและปรับหน้า /roadmap ให้ตรงกับสถานะล่าสุด โดยทำงานจนแก้ไขและตรวจสอบเสร็จ

1. อ่าน AGENTS.md, CLAUDE.md, docs/agent-invariants.md เฉพาะหมวดที่เกี่ยวข้อง, docs/feature-inventory.md, docs/feature-completion-plan.md, docs/architecture/system.md, บันทึก system recheck ล่าสุด, release registry และเอกสารรายโดเมนก่อนแก้ไข ตรวจ code/service/migration/test ที่รองรับข้อความสำคัญ อย่าอนุมานสถานะ production จากการมีไฟล์หรือเทส
2. สร้างตารางตรวจภายในสำหรับแต่ละข้อความ: หลักฐานในรีโป, สถานะโค้ด, สิ่งที่ยังต้องเปิด/ตั้งค่า, ผลทดสอบจริง, ขอบเขต tenant/pilot และหลักฐาน deployment ที่ยังขาด หากหลักฐานไม่พอ ให้ใช้คำที่แคบลงหรือระบุว่ายังไม่ยืนยัน
3. แก้ข้อความไทยและอังกฤษให้ตรงกัน แยก implemented, pilot, beta, planned และ production-verified อย่างชัดเจน ห้ามใช้เปอร์เซ็นต์ความคืบหน้าที่ไม่มีเกณฑ์วัดหรือกำหนดวันส่งมอบที่ไม่มีเจ้าของอนุมัติ ระบุวันที่ตรวจหลักฐานและอย่าใช้คำว่า available สำหรับความสามารถที่ยังติด flag, migration, provider, hardware หรือ release gate
4. รักษาขอบเขตสำคัญ: AI เรียก approved tools เท่านั้น; เงิน/สต็อก/ภาษีมี backend เป็นแหล่งจริง; Kiosk เป็น proposal → staff acceptance → POS payment; Retail Local ยังเป็น technical pilot; คลินิกและร้านยาต้องผ่านผู้ประกอบวิชาชีพและเกณฑ์กำกับ; ประกันภัยยังเป็นแนวคิดจนกว่าจะมีขอบเขตและการตรวจทางกฎหมาย
5. ตรวจป้ายสถานะ สี และคำว่า “เกณฑ์ส่งมอบ” ว่าไม่สื่อว่าเปิดใช้ production แล้ว; อย่าแสดงแท็กสำหรับจัดหมวดโค้ดบนหน้าสาธารณะ ทำการแก้ไขเล็กที่สุดที่อ่านง่ายบนจอ desktop และ mobile เปิดหน้า /roadmap ใน browser ทั้งสองขนาดหลังแก้ route ตรวจ typecheck และ contract tests ที่เกี่ยวข้อง หาก browser smoke ขาด dependency ให้รายงานว่ารันไม่ได้และใช้ browser ตรวจหน้าจริงโดยไม่อ้างว่า smoke ผ่าน รายงานเฉพาะเช็กที่รันจริง
6. สรุป: ข้อความที่เปลี่ยน หลักฐานที่ใช้ สิ่งที่ยังไม่ยืนยัน และสิ่งที่ควรทำเป็นลำดับถัดไป ห้ามอ้างว่าผ่าน production rollout หากไม่มีหลักฐานของ target นั้น

อย่าแตะไฟล์ที่ผู้ใช้แก้ค้างอยู่โดยไม่เกี่ยวข้อง อย่าแก้ secrets, local env, generated artifacts หรือ database dumps
```
