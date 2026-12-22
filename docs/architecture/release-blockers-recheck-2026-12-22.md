# Release-blocker recheck — 2026-12-22

บันทึกผลของ [prompt แก้ตัวกัน release](../business/release-blockers-fix-prompt-th.md) บน branch
`codex/release-blockers-20261222` (แตกจาก `develop` `4e542075d`) · ไม่มีการ push, deploy, apply migration
กับฐานจริง หรือเรียก provider ภายนอก

**ความหมายสถานะ:** `VERIFIED` = แก้แล้วและมี test พิสูจน์ · `NOT-A-BUG` = ตรวจแล้วไม่ต้องแก้ ·
`BLOCKED` = ต้องรอเจ้าของหรือของภายนอก

## ผลต่อข้อ

| ข้อ | หลักฐานก่อนแก้ | สิ่งที่แก้ | test ที่พิสูจน์ | สถานะ |
| --- | --- | --- | --- | --- |
| 1.1–1.3 readiness | โค้ดอ่าน schema ของ `10.117`–`10.175` หลายไฟล์ แต่ readiness ไม่รายงาน รวมถึง `9.97`, `10.67`, `10.119`, `10.131` ที่การขาย สต็อก และ login ใช้ | เพิ่มรายการพร้อม `impact` หรือเขียนเหตุผลใน `READINESS_EXEMPTIONS` · `10.46` เป็นข้อยกเว้น เพราะคำตอบฉุกเฉินมีเบอร์กลางสำรอง | `schema-readiness` 12/12 · ฐาน throwaway ที่ `10.163` รายงานขาด 10 ไฟล์ (`10.165`–`10.174`), ที่ `10.174` รายงานเฉพาะ `10.175`, ที่ head รายงานครบ | VERIFIED |
| 1.4 กันหลุดซ้ำ | contract เดิมดูเฉพาะคอลัมน์ของ `createOrderInTx()` | contract บังคับให้ migration ใหม่ทุกไฟล์อยู่ในลิสต์หรือมีเหตุผลยกเว้น | ใส่ปัญหาเดิมกลับแล้วแดง คืนแล้วเขียว | VERIFIED |
| 1.5 โน้ต `10.119` | โน้ตบอกว่ากระทบแค่หน้า fish-intake | แก้เป็นกระทบทุก movement | อ่านเทียบโค้ด | VERIFIED |
| 2.1 เลข `10.170` ซ้ำ | สองไฟล์ใช้เลขเดียวกัน | ย้ายไฟล์ RLS เป็น `10.176` เนื้อ SQL เดิม · runner ของ Retail Local เปลี่ยนชื่อแถว ledger เฉพาะเมื่อ SQL ตรงกันทุกตัวอักษร | `migration-order` ผ่าน · ฐาน throwaway เปลี่ยนชื่อโดยเก็บ `applied_at` เดิม และรัน `10.176` ซ้ำสองครั้งไม่ error | VERIFIED |
| 2.2–2.4 planner | รหัสดิบบนหน้าจอ, Alert ปิดไม่ได้, เมนูซ่อนตามประเภทร้าน | ข้อความไทย/อังกฤษ, Alert ปิดได้, เมนูตามสิทธิ์เดียวกับ API | `admin-client-i18n`, `admin-navigation`, `restaurant-launch` | VERIFIED |
| 2.5 realtime | การเขียน 6 รายการยังไม่จัดประเภท | จัดเป็นงานหลังบ้านพร้อมเหตุผล | `realtime-domain-coverage` | VERIFIED |
| 3.1–3.3 CRLF | desktop ผ่าน 197/202 บน Windows; pairing และ LAN gateway แดง | กฎ `eol=lf` สำหรับไฟล์ที่รันใน container หรือเทียบทีละ byte; test normalize บรรทัด | desktop 202/202, pairing 9/9, LAN gateway 9/9 | VERIFIED |
| 3.4 test ที่เคยล้มครั้งเดียว | ล้มหนึ่งครั้งใน session ก่อน | ไม่ได้แก้ | รันซ้ำ 12/12 ผ่าน ไม่พบสาเหตุ | NOT-A-BUG |
| 4.1–4.3 งานตั้งเวลา | การลบ support bundle ที่หมดอายุและปิดเคสร้านยาที่หมดเวลาไม่มีตัวเรียก | ตั้งให้รันทุกวันทั้งสอง scheduler และหน้า operations แสดงตรงกัน · e-Tax ไม่ตั้งเวลาเพราะยังไม่มี provider ที่รับรอง | `scheduled-jobs` 6/6, mutation แดง | VERIFIED |
| 5.1–5.4 error log | 16 route ไม่มีตัวบันทึกกลาง และหลายตัวกลืน error เงียบ | ครอบทุก route รวม NextAuth · log เฉพาะชนิด error, SQLSTATE และ stack | `route-error-log` 6/6, mutation แดง | VERIFIED |
| 6.1–6.4 smoke 5 หน้า | ไม่มี smoke ของ payroll, templates, planner, AI history, UI journeys | smoke ใหม่ 5 ชุด ไทย/อังกฤษ ที่ 1280 และ 390 px ลงทะเบียนในกลุ่ม pr | ทั้ง 5 ชุดผ่าน และดู § mutation | VERIFIED |
| 6 (พบระหว่างทำ) | หน้า payroll, AI history และ UI journeys แสดง "ว่าง" เมื่อโหลดล้ม · payroll ตัดยอดเงินบนมือถือ · planner ส่งซ้ำด้วย request ใหม่เมื่อคำตอบหาย | แสดงว่าโหลดล้มพร้อมปุ่มลองใหม่ · ยอดเงินไม่ถูกตัด · ใช้ `requestId` เดิมเมื่อเนื้อหาเดิม | smoke 5 ชุด | VERIFIED |
| 7.1 semver | advisory ระดับ moderate | web `7.8.6`, ws `7.8.6` เฉพาะ lockfile | `npm audit` web 0, ws 0; typecheck ผ่าน | VERIFIED |
| 7.2 mobile | 8 รายการ (high 1, moderate 7) | อัปเดต semver · ที่เหลือไม่มีรุ่นที่เข้ากันได้โดยไม่ข้าม major | `npm audit` เหลือ 8 | BLOCKED (รอ Metro ใช้ `image-size` ≥ 2.0.3 และ `react-native-svg` ใช้ `css-select` 7) |
| 7.3 `/help` | บอกตัวเองว่าเป็น mockup | หน้าช่วยเหลือจริง ลิงก์ `/learn`, `/admin/manual`, `/support` | `help` 8/8, `seo` 15/15 | VERIFIED |
| 7.4 `/donate` | ปลายทางรับเงินยังติด TODO | ไม่ได้แก้ | — | BLOCKED (เจ้าของต้องยืนยันปลายทาง) |
| 7.5 เอกสาร | area index ขาด `10.164`–`10.173` และสถานะเก่า | แก้ CLAUDE.md, CLAUDE.local.md, status-log, LAN และ gap review | ตรวจลิงก์กับ migration | VERIFIED |
| 7.6 branch ค้าง | `salon-pos` และ `pos-runtime-readiness` ยังไม่ merge | ไม่ได้ merge หรือลบ | เทียบไฟล์กับ `develop` | BLOCKED (เจ้าของตัดสินใจ — ดูด้านล่าง) |
| 8 planner บันทึกไม่ได้ | ฐาน throwaway: `permission denied for table bms_restaurant_launch_requests` ทุกครั้งที่บันทึก | เอา `FOR UPDATE` ออกจากตารางที่ `bms_app` เขียนต่อท้ายได้อย่างเดียว; advisory lock กันซ้ำอยู่แล้ว | `restaurant-launch-planning-db` แดงก่อนแก้ เขียวหลังแก้; contract กันใส่กลับ | VERIFIED |
| 8 contract DB ที่ล้าสมัย | 4 ชุดยังส่งคำขอแบบเดิม | ใช้คำขอเต็มชุดเดิม, `idempotencyKey` และ session ที่มีจริง พร้อม assert กรณีถูกปฏิเสธ | `pos-loyalty`, `pos-blind-return`, `operation-quality`, `staff-stock-transfer-route` | VERIFIED |

## ฐาน throwaway (ข้อ 8)

- PostgreSQL 16 ใน container ของรอบนี้เอง บน loopback สร้างจากศูนย์ด้วย
  `apps/web/scripts/retail-local-migrate.mjs` ถึง `10.176` แล้วเติมร้านจำลองสองร้าน ลบทิ้งแล้ว
- DB contract **142 ไฟล์: ผ่าน 141 ไฟล์ (1,310 test)** แต่ละไฟล์รันบนฐานสำเนาของตัวเอง
- ข้าม 2 test: `cross-sku-promotion` กรณี schema ก่อน migration และ `retail-transaction-trace` กรณีอัปเกรดจากแอปรุ่นเก่า
- `retail-transaction-trace` ครอบ รับของ → โอน → ขายหลายวิธีจ่าย → คืนสินค้า → รายงานวัน;
  void, แต้ม, มูลค่าสต็อก และ audit อยู่ในชุดของตัวเอง
- **ฐานนี้ไม่ใช่ข้อมูลร้านจริง** จึงไม่พิสูจน์ว่า migration ผ่านกับข้อมูลเก่าของ production

`BLOCKED (DB fixture)`: `freemium-restored` ต้องใช้สำเนา restore ของฐานจริงที่ตั้ง
`bms.rehearsal = 'isolated-restored-copy'` ไม่ได้ตั้งค่านี้ให้ฐานสังเคราะห์เพราะจะเป็นหลักฐานปลอม
เมื่อเจ้าของให้ dump ที่ใช้ทดสอบได้ ให้ restore เป็น `bms_rehearsal_workflow_after` ที่ `127.0.0.1:55476`
ตั้ง `POSTGRES_*` ของฐานนั้น แล้วรันจาก root ของรีโป (Git Bash):

```bash
BMS_RESTORED_REHEARSAL=1 BMS_DEPLOYMENT_MODE=cloud node scripts/run-contract-tests.mjs db freemium-restored
```

## Branch ที่เจ้าของต้องตัดสินใจ (7.6)

| Branch | เนื้อหา | ข้อสังเกต |
| --- | --- | --- |
| `origin/codex/salon-pos` | 1 commit (2026-10-22) โมดูลร้านเสริมสวย | ไม่มีใน `develop`; migration ใช้เลข `10.87` ที่ชนของเดิม ต้องเปลี่ยนเลขและ rebase ก่อนใช้ |
| `origin/codex/pos-runtime-readiness` | 2 commit (2026-08-17) `/api/pos/health` และ `docker-compose.pos.yml` | ไม่มีใน `develop`; งาน Local POS รุ่นหลังอาจทับแนวทางนี้ |

## Mutation check ของ smoke

ใส่ปัญหาเดิมกลับทีละหน้า build ใหม่ แล้วรัน smoke · คืนโค้ดแล้วรันผ่านใน gate

| Smoke | สิ่งที่ใส่กลับ | ผล |
| --- | --- | --- |
| `payroll` | เอาตัวกันกดซ้ำออก (ทั้ง guard และการปิดปุ่ม) | แดง: "a double click must compute once" |
| `restaurant-planning` | สร้าง `requestId` ใหม่ทุกครั้ง | แดง: "the same content after a lost answer must replay one request" |
| `restaurant-templates` | เอาการตรวจสิทธิ์ออก | แดง: ไม่เจอข้อความไม่มีสิทธิ์ |
| `ai-history` | โหลดล้มแสดงเป็นไม่มีประวัติ | แดง: "a failed read must not claim there is no history" |
| `ui-journeys` | โหลดล้มแสดงเป็นรายการว่าง | แดง: ไม่เจอข้อความแจ้งเปิดไม่ได้ |

payroll มีตัวกันกดซ้ำสองชั้น เอาออกชั้นเดียว smoke ยังเขียวเพราะอีกชั้นยังกันอยู่

## แผน rollout (ยังไม่ได้ทำ ต้องได้รับอนุมัติก่อน)

**ความเสี่ยงหลัก:** โค้ด `develop` อ่านคอลัมน์ใหม่ทุกบิล ถ้า deploy ก่อน apply migration การขาย คืนสินค้า และ
`/shop` จะล้ม · ไม่รู้ว่า production มี migration ถึงไหนหลัง `9.93` จึงต้องตรวจก่อนเสมอ

1. **ตรวจแบบอ่านอย่างเดียว** บนเซิร์ฟเวอร์ (แทน `<user>`/`<db>` ด้วยค่าจริง):

   ```bash
   docker compose exec -T postgres psql -U <user> -d <db> -f - < db/checks/schema-readiness.sql
   docker compose exec -T postgres psql -U <user> -d <db> -c "SHOW server_version"
   docker compose exec -T postgres psql -U <user> -d <db> -c "SELECT count(*) FROM bms_support_events WHERE message IS NOT NULL"
   ```

   นับของที่งานตั้งเวลาจะลบหรือปิดในรอบแรกหลัง deploy (อ่านอย่างเดียว · ตารางที่ยังไม่มีจะขึ้น `does not exist` แปลว่ายังไม่มีของค้าง):

   ```sql
   SELECT count(*) AS bundles, min(expires_at) AS oldest FROM bms_support_bundles
    WHERE status = 'SENT' AND file_id IS NOT NULL AND expires_at <= now();
   SELECT count(*) AS installer_reports, min(expires_at) AS oldest FROM bms_installer_reports WHERE expires_at <= now();
   SELECT count(*) AS pharmacy_cases, min(expires_at) AS oldest FROM bms_pharmacy_assessments
    WHERE expires_at IS NOT NULL AND expires_at < now() AND deleted_at IS NULL
      AND status NOT IN ('APPROVED','REJECTED','REFER_TO_DOCTOR','EMERGENCY_REFERRAL','CLOSED');
   ```

   readiness ตรวจโครงสร้าง ไม่ตรวจข้อมูล ไฟล์ที่เปลี่ยนเฉพาะข้อมูลหรือสิทธิ์จึงต้องตรวจเอง:

   ```sql
   -- 10.84: หลัง apply ต้องได้ GB|t และ UK|f
   SELECT code, active FROM bms_master_countries WHERE code IN ('GB','UK');
   -- 10.85: หลัง apply ต้องได้ 1
   SELECT count(*) FROM pg_trigger WHERE tgname = 'bms_store_profile_reference_issues_trg';
   -- 10.121: ก่อน apply นับร้านที่เจ้าของอาจถูกเลื่อน role (ตัวเลขนี้เป็นเพดานบน เงื่อนไขเต็มอยู่ในไฟล์ migration)
   SELECT count(DISTINCT u.tenant_id) FROM bms_pending_shop_signups p
     JOIN users u ON u.tenant_id = p.tenant_id AND lower(btrim(u.email)) = lower(btrim(p.email))
    WHERE p.verified_at IS NOT NULL AND u.role = 'Manager' AND u.is_email_verified;
   ```

2. **สำรอง** แล้วทดลอง restore ไปฐานแยกก่อน:

   ```bash
   docker compose exec -T postgres pg_dump -U <user> -d <db> -Fc > bms-before-$(date +%Y%m%d-%H%M).dump
   ```

3. **ซ้อมกับฐานที่ restore** — apply เฉพาะไฟล์ที่ขาด ทีละไฟล์ เรียงเลขถึง `10.176` ตามลำดับใน
   CLAUDE.local.md § ก่อน production แล้วรัน readiness ให้ครบ:

   ```bash
   docker compose exec -T postgres psql -U <user> -d <db> -v ON_ERROR_STOP=1 -1 -f - < db/migrations/<ไฟล์>.sql
   ```

4. **ทำจริงด้วยขั้นตอนเดียวกัน** แล้วจึง deploy `web`, `ws` พร้อมกัน และ `scheduler` ถ้าใช้ตัว Docker (มีงานใหม่สองงาน) ·
   service เหล่านี้ต้องสร้าง container ใหม่ จึงมีช่วงสั้นที่ POS และ realtime เชื่อมต่อไม่ได้ ให้ทำนอกเวลาขาย ·
   `postgres` และ `redis` ไม่ต้อง restart
5. **ตรวจหลัง deploy:** `npx tsx scripts/preflight-deploy.mts` ได้ exit 0, readiness ครบ, ขายและคืนบิลทดสอบหนึ่งบิล,
   และดู `system_logs` ที่ `action IN ('api.route.unhandled','api.route.failed')`

**Rollback:** ถอย image ของ `web`/`ws`/`scheduler` ก่อน และคงตารางหรือคอลัมน์ใหม่ไว้ · restore จาก dump เฉพาะเมื่อ
ข้อมูลเสีย เพราะบิลหลังจุดสำรองจะหาย

**ย้อนกลับไม่ได้ ต้องอนุมัติแยก**

| Migration | ผล |
| --- | --- |
| `10.106` | ลบข้อมูลติดต่อของ lead ตาม PDPA |
| `10.121` | เลื่อน role เจ้าของร้านบางคนเป็น Administrator และบังคับ login ใหม่ |
| `10.139` | ซ่อนแถว installer ที่ชื่อไม่ตรง metadata — รัน diagnostic ก่อน |
| `10.140` | ล้างข้อความใน `bms_support_events` และข้อความ log เก่าบางส่วน |
| `10.159` | ไฟล์แนบ Inbox/สลิปเป็น private ห้ามย้อนเป็นสาธารณะ |

| งานตั้งเวลา (เริ่มทำงานเองหลัง deploy) | ผล | วิธีเลื่อน |
| --- | --- | --- |
| `support-diagnostics-retention` วันละครั้ง | ลบไฟล์จริงของ support bundle ที่เลย 90 วัน (รอบละ 100) และแถว installer report ที่หมดอายุ (รอบละ 1,000) · ฝั่ง Cloud ไม่เคยมีตัวเรียกมาก่อน รอบแรกจึงลบของค้างย้อนหลัง | ตั้ง `BMS_SUPPORT_RETENTION_HOLD=true` ที่ `web` ก่อน deploy งานยังบันทึกประวัติเป็น `skipped` พร้อมจำนวนที่รออยู่ |
| `pharmacy-expire-stale` วันละครั้ง | ปิดเคสยาที่เลยกำหนดทุกเคสเป็น `CLOSED` | ไม่ทำอะไรขณะ `PHARMACY_INTAKE_ENABLED` ปิด · ก่อนเปิด flag ให้นับเคสค้างด้วย SQL ในขั้นที่ 1 |

## ผลรันสุดท้าย

โค้ดที่ทดสอบคือ commit `7ad28e6e0` · หลังจากนั้นมีแต่เอกสาร

| ชุด | ผล |
| --- | --- |
| release features, regression inventory, typecheck | ผ่าน |
| pure | 4,400 test: ผ่าน 4,394, ล้ม 0, ข้าม 6 (Redis และ S3 ไม่มีในเครื่อง, ชุดที่ต้องเปิดเอง) |
| production build | ผ่าน |
| browser smoke กลุ่ม pr | 90/90 |
| DB contract | 141/142 ไฟล์ (ดูข้อ 8) |
| desktop · kiosk-desktop · Go agent | ผ่าน |
| mobile | Jest 557/557 และ typecheck |
| ws | typecheck (แพ็กเกจนี้ไม่มีชุด test) |
| `schema.graphql` · เลข migration | ตรงกับ export · ไม่มีเลขซ้ำ |

`npm run gate` รอบสุดท้ายถูกตัดหลัง browser smoke ผ่าน 30 ชุด เพราะแอปปิด อีก 60 ชุดจึงรันแยกจาก build เดียวกัน
ทุกขั้นผ่านบน commit เดียวกัน แต่ไม่มีคำสั่ง `npm run gate` ครั้งเดียวที่จบ exit 0

**ไม่ได้ทดสอบ:** ฐานที่ restore จาก production, เครื่องพิมพ์/ลิ้นชัก/iPad/แท็บเล็ต, installer ที่ signed และ provider จริง

## รอบติดตาม

ผลของ [prompt เก็บงานที่ยังหลุด](../business/release-blockers-followup-prompt-th.md) บน branch เดิม ·
ไม่มีการ push, deploy หรือแตะฐานจริง · ทุก test ใหม่เคยแดงเมื่อใส่บั๊กกลับ

| ข้อ | หลักฐานก่อนแก้ | สิ่งที่แก้ | test ที่พิสูจน์ | สถานะ |
| --- | --- | --- | --- | --- |
| 1.1–1.3 งานลบข้อมูลที่เริ่มเองหลัง deploy | ไม่อยู่ในแผน rollout และไม่มีทางเลื่อน | เพิ่มในตาราง "ย้อนกลับไม่ได้", SQL นับก่อน deploy, `BMS_SUPPORT_RETENTION_HOLD` (ค่าเริ่มต้นคงพฤติกรรมเดิม) | `support-retention-db-contract` | VERIFIED |
| 1.4 ลบครั้งเดียว ไม่ลบซ้ำ | **บั๊กเดิม:** ลบไฟล์แล้วแต่ bundle ไม่เคยถูกปิดเป็น `PURGED` เพราะเวลา claim เสียไมโครวินาทีตอนผ่าน JavaScript `Date` · 100 รายการแรกจะขวางคิวทุกวัน | ส่งเวลา claim เป็นข้อความ | `support-retention-db-contract` (12 bundle, สอง worker) · installer report: `installer-reports-db-contract` | VERIFIED |
| 2 readiness มองไม่เห็น policy/function | ฐานที่ข้าม `10.176` ยังได้ผลครบ | ตรวจเนื้อ policy, signature และสิทธิ์ EXECUTE ของ `10.47`, `10.86`, `10.111`, `10.118`, `10.145`, `10.176` · `10.84`, `10.85`, `10.139` ยกเว้นพร้อมเหตุผล | `schema-readiness-db-contract`, `schema-readiness-coverage-contract` | VERIFIED |
| 3 CI ไม่รัน DB | เขียนไว้ว่าสร้างฐานไม่ได้ | `npm run test:db:suite` และ job `database` ใน `gate.yml` | ใส่ `FOR UPDATE` เดิมกลับแล้วคำสั่งเดียวกันได้ exit 1 · `db-suite-ci-contract` | VERIFIED ในเครื่อง · เวลาบน runner จริง BLOCKED จนกว่าจะ push |
| 4 route ตอบ 5xx เองโดยไม่ทิ้งร่องรอย | 32 จุด และอีก 4 จุดที่ซ่อนอยู่ใน helper (คลินิก, Kiosk อาหาร/เครื่องดื่ม, ข้อมูลตัวอย่าง) รวมถึงจ่ายเงินหน้า checkout, คำขอคืนสินค้า และเลิกรับข่าวสาร | เรียก `reportRouteFailure()` · อัปโหลดและงานตั้งเวลาไม่ส่งข้อความ error ดิบกลับ | `route-error-log-coverage-contract` สแกนทุก route · ยกเว้น `/api/pos/server-status` พร้อมเหตุผล | VERIFIED |
| 5 Slack ไม่เตือนเมื่อ API พัง | `isCritical()` ไม่รับ `api.route.*` | เตือนแยกตาม route หลังซ้ำ 3 ครั้ง ไม่ส่งข้อความ error ออกไป · แก้บั๊กเดิมที่ส่งไม่สำเร็จแล้วไม่ลองใหม่ (ไมโครวินาทีเหมือนข้อ 1.4) | `logger-contract`, `slack-alert-claim-db-contract` (webhook ปลอม) | VERIFIED |
| 6 ลบร้านทดสอบไม่ได้ | FK ขวาง 73 ตารางที่ลำดับลบไม่รู้จัก | เพิ่มลำดับลบใน transaction เดิม FK ไม่เปลี่ยน · ยังลบไม่ได้โดยตั้งใจ: โน้ตคลินิกที่ลงนามแล้ว, ร้านที่ผูกเครื่อง Retail Local, ผู้เผยแพร่ installer | `tenant-purge-order-db-contract` เทียบคำสั่งลบจริงกับ FK ทั้งฐาน | VERIFIED |
| 7 เอกสารและหน้างานตั้งเวลา | ข้อความเก่าและหน้าอังกฤษล้วน | แก้เอกสาร, `/admin/operations-schedule` ใช้คำแปลไทย/อังกฤษ | `scheduled-jobs-coverage-contract` | VERIFIED (render ไทย/อังกฤษ ไม่ได้เปิดในเบราว์เซอร์จริง) |

**ข้อสังเกตที่ไม่ได้แก้:** RLS policy 241 จาก 429 ตัวบนฐานที่สร้างจากศูนย์ยังเป็นแบบเดิมที่เปิดทุกร้านเมื่อไม่ได้ตั้ง
tenant context (`COALESCE(..., tenant_id)` ตั้งแต่ `4.2`) · `beginTenantTx()` ตั้ง context ให้ก่อนเข้า role `bms_app`
จึงไม่พบจุดที่รั่วในรอบนี้ แต่ตารางเหล่านี้ไม่มีด่านชั้นที่สองแบบที่ `10.176` เพิ่มให้โอน/นับ/เติมสต็อก

**ผลรันรอบติดตาม**

- DB (`npm run test:db:suite` ฐานสร้างจากศูนย์ถึง `10.176`, ร้านสมมุติ): **145 ไฟล์ · 1,332 ผ่าน · 0 แดง · 3 ข้าม · 309 วินาที · exit 0**
  - ข้าม: `cross-sku-promotion` กรณี schema ก่อน migration, `retail-transaction-trace` กรณีอัปเกรดจากแอปรุ่นเก่า และนัดคลินิก
    501 รายการซึ่งถูกข้ามเฉพาะตอนถูกหยิบซ้ำด้วยตัวกรองของ `ar-db-contract` (ผ่านในไฟล์ของตัวเอง)
  - ไม่ได้รัน: `freemium-restored` ต้องใช้สำเนา restore ของฐานจริง
- พิสูจน์ข้อ 4: เปลี่ยน `reportRouteFailure` ของ `/api/bms/checkout/payment` ออก แล้ว contract แดงและชี้ route นั้น คืนไฟล์แล้วเขียว
- เทสของ LINE webhook เจอช่องเพิ่มหนึ่งจุดที่การสแกน `catch` มองไม่เห็น: LINE ปฏิเสธตัวตนบอท (เช่น token ถูกเพิกถอน) แล้ว
  ตอบ 503 โดยไม่มี log ทั้งที่ข้อความลูกค้าไม่ถูกประมวลผล · แก้แล้ว รหัส `LINE_BOT_IDENTITY_UNAVAILABLE` (`line-webhook-ack-contract`)
- Gate: `npm run gate` จบในคำสั่งเดียวที่ commit `00b36732b` ด้วย **exit 0**: pure 4,401 ผ่าน · 0 แดง · 6 ข้าม, build ผ่าน,
  browser smoke 90/90 (รอบแรกแดง 4 เทสเพราะตัวจำลองไม่รู้จัก `reportRouteFailure`)
