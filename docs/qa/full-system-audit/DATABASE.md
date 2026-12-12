# ตรวจฐานข้อมูล 12 ธันวาคม 2569

**ผล DB mode รวมตามกรณีที่ไม่ซ้ำ** ผ่าน 1,126/1,126 จาก 135 ไฟล์ รวมการทดสอบบน PostgreSQL 1,119 กรณีและตรวจ source 7 กรณี ชุดที่กำหนดฐานหรือรุ่น schema ต่างกันแยกรันตามเงื่อนไข [ดูผลแยกตามไฟล์](#ผลแยกตามไฟล์) ผลนี้ยังไม่ยืนยันการอัปเกรดบนข้อมูลร้านเดิม การเชื่อมต่อภายนอก หรือความพร้อมใช้งานจริงทั้งระบบ

อ้างอิง `b82aa3fe5` และไฟล์ใน working tree ขณะรัน

`node scripts/run-contract-tests.mjs db --list` พบ 135 ไฟล์ รอบแรกตรวจ 15 ไฟล์ ผ่าน 93/93 กรณีหลังแก้ fixture ไม่มี skip ประกอบด้วย 86 กรณีบน PostgreSQL 16 Alpine แยกชั่วคราว และ 7 กรณีตรวจ source อย่างเดียว ส่วน 120 ไฟล์ที่ต้องเตรียมเพิ่มอยู่ในรอบถัดไป ตัวเลขนี้นับกรณีของ Node test runner รวม subtest ไม่ใช่สัดส่วนฟีเจอร์

| ID | ตัวกรองชื่อไฟล์ก่อน `-db-contract.test.mts` | สิ่งที่ตรวจ | ผลล่าสุด |
|---|---|---|---|
| DB01 | freemium-plan | รัน migration ซ้ำและรักษาทรัพยากรเดิม | 5/5 |
| DB02 | freemium-feature | สิทธิ์ฟีเจอร์และ rollback เมื่อบันทึก audit ไม่สำเร็จ | 7/7 |
| DB03 | freemium-capacity | การรับสาขาและอุปกรณ์พร้อมกันตามเพดานแพ็กเกจ | 8/8 |
| DB04 | freemium-review | การลดระดับแพ็กเกจพร้อมการให้เครดิตและ quota | 9/9 |
| DB05 | fake-package | สร้างข้อมูลตัวอย่างตามข้อจำกัดแพ็กเกจ | 6/6 |
| DB06 | restaurant-pickup | คิดค่าส่งใหม่ การแข่งกันรับสินค้า การปฏิเสธข้ามร้านและการแยก retail pickup | 8/8 |
| DB07 | inventory-intelligence-sql | RLS รับของบางส่วนและระยะพยากรณ์ | 1/1 |
| DB08 | retail-local-release-identity-migration | ซ่อน release ที่ข้อมูลเดิมผิดและรัน 10.139 ซ้ำ | 1/1 |
| DB09 | ai-request-history | ปกปิดอีเมล ตรวจเครดิต ค่าใช้จ่ายที่ไม่ทราบ การแยกร้านด้วย RLS และประวัติการเรียก | 1/1 |
| DB10 | product-food-array | INSERT/UPDATE ค่าแพ้อาหารและ dietary tags รวมถึงจำลองการถอด cast ให้เกิด 42804 | 5/5 |
| DB11 | operation-checklists | งานติดตาม ทีม สิทธิ์ และการย้อนธุรกรรมเมื่อ audit ล้มเหลว | 32/32 |
| DB12 | installer-reports | รับรายงานซ้ำ ค้นหา เปลี่ยนสถานะ และอายุการเก็บข้อมูล | 1/1 |
| DB13 | customer-answer-evidence | หลักฐานแยกร้าน จับคู่ข้อความ savepoint และหมดอายุ | 1/1 |
| DB14 | generated-report-branch-scope | ทดสอบ SQL กำหนดขอบเขตสาขากับ JSON สังเคราะห์ | 1/1 |
| DB15 | pos-scan-manager | ตรวจ source ของ migration และเส้นทางรับสินค้าเท่านั้น | 7/7 |

## ปัญหาที่พบและผลทดสอบซ้ำ

DB06 ครั้งแรกผ่าน 5/7 กรณี อีกสองกรณีเกิด PostgreSQL `42703` ขณะอ่านสถานะพร้อมรับสินค้าใน `shipOrderInTx()` เพราะตารางจำลองขาด `retail_pickup_ready_at` ที่เพิ่มใน migration 10.160 แก้เฉพาะ [fixture และกรณีทดสอบ](../../../scripts/restaurant-pickup-db-contract.test.mts) ให้มีคอลัมน์ชนิด TIMESTAMPTZ และเพิ่มกรณีที่สถานะพร้อมรับ retail ต้องไม่ทำให้ส่งมอบผ่าน `shipOrder()` ได้ ตรวจว่าออเดอร์ยังเป็น PACKING สต็อกคงเดิม 5 จอง 2 และไม่มี movement หลังคำสั่งถูกปฏิเสธ รัน DB ใหม่ผ่าน 8/8 และ pure กรอง `restaurant-pickup` ผ่าน 8/8 ไม่มีการแก้ service หรือ migration จากปัญหานี้

## สภาพแวดล้อมและหลักฐาน

ใช้ Docker ใหม่ที่ bind เฉพาะ loopback, tmpfs 384 MiB และ role `bms_app NOLOGIN NOBYPASSRLS` ทุกครั้ง ใช้ข้อมูลสังเคราะห์ทั้งหมด ไม่ได้เรียกฐานเดิมหรืออ่าน dump ลบ container ที่ใช้ทดสอบแล้ว ตรวจซ้ำด้วย `docker ps --filter label=bms.audit=synthetic-db` ไม่พบ container ที่ยังทำงาน

- เรียก `node scripts/run-contract-tests.mjs db <ชื่อ>-db-contract.test.mts` ทีละไฟล์ผ่านตัวตรวจ host ของ repo หลังตั้งค่าเฉพาะ process ให้ชี้ไปยังฐานชั่วคราว หลักฐานในเครื่องอยู่ที่ `.test-output/qa-db/<ชื่อ>/db.tap` และ `db.run.txt` สำหรับ DB06 ผลรอบใหม่อยู่ใน `restaurant-pickup-retest/` แยกจากรอบที่พบปัญหา
- DB01–05 ใช้ `bms_freemium_test` และ DB06 ใช้ `bms_restaurant_readiness_test` บนพอร์ต 5547 ตามคู่มือของ [scripts](../../../scripts/README.md) ตัวทดสอบ DB06 จำลองขนส่ง การจัดการล็อต และตัวบันทึก movement ส่วน DB07–08 ใช้ schema ชั่วคราวของแต่ละชุดใน `bms_qa_component_test`
- DB09 ใช้ `bms_realtime_test` พอร์ต 5433 บน instance ใหม่ ใช้เฉพาะ DDL ของ tenants และ audit จาก 4.0 และ 5.1 พร้อมตารางพึ่งพาขั้นต่ำ users, plans, usage monthly จากนั้นใช้ 7.27, 7.82, 10.54, 10.131 และ 10.164 ซ้ำสองครั้งสำหรับไฟล์สุดท้าย หลังทดสอบเหลือ 0 tenant ไม่ได้ทดสอบ trigger realtime
- DB10 สร้างตารางสินค้าแยกโดยใช้เฉพาะ DDL สินค้าที่จำเป็นจาก 3.2, 3.4, 4.0, 5.9, 7.47, 7.88, 10.43 และ 10.44 ใน `bms_qa_component_test` แล้วทดสอบ SQL จาก service บนตารางชั่วคราว ไม่มีข้อมูลร้านจริง

- DB11 ใช้ `bms_operations_test` และ fixture ของ repo ใน `scripts/testing/operation-checklists-fixture.sql` ส่วน DB12 ใช้ `bms_installer_reports_test` ทั้งคู่ใช้ฐานว่างบนพอร์ต 5547 ก่อนรันชุดของตัวเอง DB13 ใช้ container ใหม่แยกต่างหากที่พอร์ต 55453 ชื่อ `evidence_test` และตั้ง `BMS_EVIDENCE_DISPOSABLE_DB=1` ให้ชุดทดสอบสร้าง role และตารางเอง DB14 และ DB15 รันก่อนสร้างตารางของ DB09 ในรอบตรวจซ้ำ
- ตรวจรายชื่อ 135 ไฟล์เทียบตาราง guard ใน scripts/README.md แล้วค้นทั้งตัวทดสอบและ helper ที่เตรียมฐานด้วย CREATE SCHEMA, CREATE TABLE, TEMP TABLE, search_path รวมถึงตรวจกลุ่มที่ไม่ใช้ตารางธุรกิจโดยตรง อีก 120 ไฟล์ต้องเตรียม schema หรือ fixture เพิ่ม เช่น ฐานย่อยของคลินิกและฐานที่ restore สำหรับ Inbox โดย `inbox-inbound-claim` ระบุว่าต้อง restore และมีสอง tenant ส่วน `freemium-restored` ต้องใช้สำเนาที่มี marker แยกต่างหาก การสร้าง schema เฉพาะส่วนเพิ่มอาจทดสอบบางกรณีได้ แต่ใช้ยืนยัน baseline เต็มไม่ได้

## ทำซ้ำ DB09

รันจากราก repo ด้วย zsh และ Docker ที่มี image อยู่แล้ว ใช้ชื่อและพอร์ตตาม guard ของตัวทดสอบ หากพอร์ตมีผู้ใช้งานอยู่ให้หยุด การรันซ้ำบน instance ใหม่ผ่านอีก 1/1 ใน `.test-output/qa-db/ai-request-history-recheck/` ไม่นับซ้ำในยอดรวม คำสั่งด้านล่างอ้างตำแหน่ง DDL ที่ commit ข้างต้น

```zsh
(
export POSTGRES_DB=bms_realtime_test POSTGRES_PORT=5433
set -eu
export POSTGRES_PASSWORD="$(openssl rand -hex 20)" POSTGRES_USER=app POSTGRES_HOST=127.0.0.1 POSTGRES_POOL_IDLE_TIMEOUT_MS=1000
cid=$(docker run --pull=never --rm -d --label bms.audit=synthetic-db --tmpfs /var/lib/postgresql/data:rw,size=384m -p "127.0.0.1:$POSTGRES_PORT:5432" -e POSTGRES_PASSWORD -e POSTGRES_USER -e POSTGRES_DB postgres:16-alpine)
trap 'docker stop "$cid" >/dev/null' EXIT
for i in {1..40}; do docker exec "$cid" pg_isready -h 127.0.0.1 -U app -d "$POSTGRES_DB" >/dev/null && break; sleep 1; done
function fixture_sql { docker exec -i "$cid" psql -v ON_ERROR_STOP=1 -U app -d "$POSTGRES_DB" "$@"; }
fixture_sql -c 'CREATE ROLE bms_app NOLOGIN NOBYPASSRLS'

sed -n '12,19p' db/migrations/4.0__* | fixture_sql
sed -n '40,53p' db/migrations/5.1__* | fixture_sql
fixture_sql <<'EOF'
CREATE TABLE users(id uuid PRIMARY KEY, tenant_id uuid,email text);
GRANT SELECT ON users TO bms_app;
CREATE TABLE bms_plans(code text PRIMARY KEY);
CREATE TABLE bms_ai_usage_monthly(count int);
EOF
for file in db/migrations/{7.27,7.82,10.54,10.131,10.164,10.164}__*.sql; do
fixture_sql -q -1 -f - < "$file"
done
export BMS_TEST_OUTPUT_DIR="$PWD/.test-output/qa-db/ai-request-history-reproduce"
node scripts/run-contract-tests.mjs db ai-request-history-db-contract.test.mts
fixture_sql -c 'SELECT count(*) FROM bms_tenants'
)
```

## รอบเพิ่มบนฐานสังเคราะห์ที่มี schema ครบตาม readiness

ไฟล์โครงสร้างเดือนกรกฎาคมมีตาราง BMS เพียง 44 ตาราง ขาดชุด POS, หมวดรายงาน และ realtime ที่ต้องใช้ ส่วน `db/scripts/schema_*.sql` ไม่พบ DDL ตาราง BMS ใช้ [ตัวสร้างฐานของ Retail Local](../../../apps/web/scripts/retail-local-migrate.mjs) ตาม [เอกสารการติดตั้ง](../../business/retail-local.md) ที่ใช้ `001_normalize_roles_phase1.sql` และยกเว้น `1.24__roles.sql` เพื่อหลีกเลี่ยงโครงสร้าง role ที่ขัดกัน ไม่ได้แก้หรือใช้ข้อมูลจาก dump เดิม

1. เปิด PostgreSQL 16 Alpine แยกชั่วคราวบน tmpfs 768 MiB bind ที่ loopback พอร์ต 5433 และ 5544 ด้วยรหัสสุ่ม ตั้ง POSTGRES_USER=app, POSTGRES_DB=bms_qa_base ตั้ง BMS_DEPLOYMENT_MODE=retail-local, BMS_MIGRATIONS_DIR และ BMS_DB_INIT_FILE ให้ชี้ไปยัง db/migrations และ db/init.sql เฉพาะตอนเรียก `node apps/web/scripts/retail-local-migrate.mjs` สองครั้ง มี 444 รายการใน ledger ครั้งที่สองข้ามรายการเดิมและ schema readiness ครบ
2. สร้าง `bms_qa_restored` ใน instance ชั่วคราว แล้วส่งผล `pg_dump -U app -Fc -d bms_qa_base` ตรงเข้า `pg_restore --exit-on-error -U app -d bms_qa_restored` ผ่าน pipe โดยคง ACL และ function owner ตรวจ `db/checks/schema-readiness.sql` ครบอีกครั้ง ตรวจเจ้าของ trigger business, POS device และ POS shift เป็น `bms_realtime_dispatcher` และมี BYPASSRLS ตรงตาม [runbook](../../architecture/realtime-test-database.md)
3. ฐานใหม่มีร้านเริ่มต้น 1 ร้าน สาขา 1 แห่ง สินค้า 2 รายการ ไม่มี user และลูกค้า เพิ่มร้าน FAKE อีก 1 ร้านและผู้ดูแลสังเคราะห์ 2 คนต่อร้านโดยใช้โดเมน example.invalid และ password hash ที่ล็อกการเข้าสู่ระบบ จากนั้นทำสำเนาด้วย CREATE DATABASE ... TEMPLATE แยกตามชื่อที่ตัวทดสอบกำหนด ใช้เครือข่ายเฉพาะ PostgreSQL ของ instance นี้และแยก storage ชั่วคราว
4. เรียก `node scripts/run-contract-tests.mjs db <ชื่อ>-db-contract.test.mts` ทีละชุด ตั้ง guard เฉพาะสำเนาสำหรับทีม, Inbox, audit, Kiosk และคลินิก ตรวจ TAP, db.run.txt และ db.failures.txt ใน `.test-output/qa-db/retail-local-synthetic/<ชื่อ>/` ทวนการเขียน realtime เมื่อ commit และไม่มี event เมื่อ rollback ผ่านทั้ง realtime-domain และ realtime-outbox
5. แยก [Freemium](../../architecture/freemium-rehearsal.md) ที่พอร์ต 55476 บนสำเนา `bms_rehearsal_workflow_after` หลัง restore ก่อนเพิ่มร้าน FAKE ข้อ 3 ตั้ง marker เฉพาะสำเนาและเปิดโหมด cloud ตาม runbook ผ่าน 9/9 รวมถึงขาย รับชำระ ตัดสต็อก audit outbox ส่งคำสั่งซ้ำ และปิดกะ ตรวจการลดแพ็กเกจและการรักษาสิทธิ์เดิมด้วย ดู `.test-output/qa-db/retail-local-synthetic-rehearsal/freemium-restored/` ยืนยันเฉพาะสำเนาสังเคราะห์หลัง migration ยังไม่มีหลักฐานก่อนอัปเกรดจากฐานรุ่นเก่าหรือข้อมูลของร้านจริง

## ผลแก้ไขรอบฐานที่ restore

| ชุดที่พบปัญหา | สาเหตุและวิธีแก้ | ผลที่ตรวจซ้ำ |
|---|---|---|
| restaurant-pos | การปิดโต๊ะหลังเปลี่ยนกะปฏิเสธใบจองเดิมเพราะเทียบ request hash ผิดขั้นตอน แก้ที่ POS ให้แยกใบจองครัวที่ยังค้างชำระออกจากการส่งคำสั่งชำระซ้ำ เพิ่มการยืนยันว่า retry เดิมได้บิลเดิม และการแก้จำนวนเงินที่รับหลังปิดโต๊ะถูกปฏิเสธ | 33/53 → 53/53 |
| retail-kiosk | การแก้ยอดเงินสดหลังพบยอดไม่ตรงถูกมองเป็นรายการขายคนละรายการ แยก hash ของใบจองออกจากการยืนยันขาย โดยคงรายละเอียดตะกร้าและข้อมูลอ้างอิงการชำระไว้ ตรวจการเปลี่ยนจำนวนสินค้าและการขายซ้ำ | 4/5 → 5/5 |
| inbox-read | Fixture ไม่มีตัวจำกัดอัตราก่อนตรวจลายเซ็น เพิ่มกรณี 429 พร้อมยืนยันว่าไม่ยึด event id และการส่งซ้ำตามปกติยังทำงานได้ | 0/1 → 1/1 |
| inventory-multilocation | Fixture เรียกฟังก์ชัน key ที่ไม่มี เปลี่ยนเป็นคีย์คงที่ตาม TAG ของชุดทดสอบ ตรวจขอบเขตสาขาเมื่อขอนับและยกเลิกซ้ำ | 17/18 → 18/18 |
| payment-confirm-replay | แบบทดสอบใช้ parameter เดียวเป็น text และ UUID ในคำสั่งตรวจผลสุดท้าย ทำให้เกิด 42883 ผูก audit กับ tenant และ id จากแถวชำระโดยตรงแล้วแปลงเฉพาะ id ที่เทียบกับ target | 0/1 → 1/1 |
| retail-local-release-purge | ชื่อไฟล์จำลองไม่ตรงเวอร์ชันและแพลตฟอร์มตาม 10.139 ปรับให้ version, ชื่อไฟล์ และ windows-x64 ตรงกัน | 0/1 → 1/1 |
| sales-quotations | ใบเสนอราคาที่แปลงเป็นสั่งรับสินค้าหน้าร้านต้องผ่าน readiness ตาม 10.160 เพิ่มตรวจการปฏิเสธก่อนพร้อมรับและให้ส่งมอบได้หลังเจ้าหน้าที่ยืนยัน | 7/8 → 8/8 |
| store-credit | Cleanup ลบร้านก่อนลูกค้าเกิด FK error จึงลบลูกค้าที่สร้างด้วย tenant และ customer id ก่อนลบร้าน | 12/13 → 13/13 |
| cross-sku-promotion | ชุดทดสอบใช้ 2 สาขาและ 2 เครื่อง แต่สร้างร้านแพ็กเกจ Free ที่ให้ 1 เครื่อง แก้เฉพาะร้านจำลองเป็น Business ใช้สำเนา legacy แยกตาม scripts/README.md และทดสอบกรณีก่อน 10.41 โดยคงข้อจำกัด 8.7 | ปัจจุบัน 11 ผ่าน และ legacy 2 ผ่าน รวม 12 กรณีเมื่อนับ setup ครั้งเดียว |

การเตรียมสภาพแวดล้อมเพิ่มเติมมีสองจุด

- order-list-batch ต้องมีใบสั่งซื้ออย่างน้อยสองร้าน จึงสร้างหกใบในสองร้าน พร้อมสินค้า สต็อกประจำสาขา ลูกค้า ที่อยู่ รายการสินค้าและส่วนลดในสำเนาชั่วคราว ตรวจการอ่านเป็นชุดเทียบทีละใบและการแยกร้าน ผ่าน 1/1
- clinic-pilot ใช้เฉพาะ fixture ฐานเปล่าตาม [คู่มือคลินิก](../../business/clinic-phase1-acceptance-2026-11-26-th.md) การใช้สำเนา schema เต็มครั้งแรกติด NOT NULL ที่ชื่อร้าน จึงเปิด instance ใหม่เฉพาะที่พอร์ต 5544 ใช้ `scripts/infra/clinic-pilot-fixture-base.sql` ตามด้วย 10.141–10.143 สองรอบ และ `BMS_CLINIC_FIXTURE_DB=1` ผ่าน 4/4 การทดสอบนี้ยังไม่ยืนยันการติดตั้งคลินิกบนข้อมูลร้านเดิม

ชุด pure ที่กรองเพิ่มหลังแก้ fixture ผ่าน 54/54 ได้แก่ inbox-read, inbox-scaffold-webhook, webhook-rate-limit-stage, branch-inventory-transfer และ inventory-tenant-scope ตรวจ type ของไฟล์ทดสอบ 8 ไฟล์ที่ปรับ fixture เพิ่มโดยขยาย `scripts/tsconfig.db-verification.json` ในเครื่อง พบชนิดผลลัพธ์ไม่ชัดใน 3 ไฟล์ จึงระบุชนิด query และเพิ่ม assertion ยืนยัน id และผลอ่านกลับ ตรวจซ้ำผ่าน เก็บผลใน `.test-output/qa-db/`

ตัวรันกลางใช้ตัวกรองแบบค้นชื่อบางส่วน จึงมีสองกรณีที่ต้องแยกการนับ ตัวกรอง ar เลือก clinic-pilot-calendar มาด้วยและชน guard พอร์ต 5544 ในรอบแรก รัน AR ใหม่บนฐานแยกโดยไม่ส่ง flag คลินิก นับเฉพาะ AR 26 กรณีและใช้ผลคลินิกจากฐานที่ถูกต้อง ตัวกรอง loyalty เลือก pos-loyalty ซ้ำ 13 กรณี จึงนับแยกตามไฟล์เพียงครั้งเดียว การส่ง Redis, webhook และการเรียกภายนอกถูกกั้นในชุด PostgreSQL จึงมีคำเตือนการส่ง event บางรายการใน log ผล DB ใช้ยืนยันข้อมูลและ outbox ของกรณีที่ระบุเท่านั้น

หลังแก้การชำระเงิน POS รันทวน restaurant-pos และ retail-kiosk บนสำเนาใหม่อย่างละสองรอบ ตรวจเพิ่มอีก 104 กรณีใน 8 ชุด ได้แก่ pos-loyalty, deposits, pos-serial, pharmacy-counter-authorization, pos-offline-product, pos-open-item, pos-cross-branch-return และ board-game-billing-group กรณี pos-open-item รอบแยกต้องสร้างโปรไฟล์ร้านค้าปลีกซึ่งชุดรวมมีอยู่แล้ว จึงใช้โปรไฟล์เริ่มต้นที่ไม่มีประเภทเฉพาะและตรวจซ้ำทั้ง 11 กรณี ไม่มีการเปลี่ยน constraint หรือใช้ฐานของร้านจริง

## ผลแยกตามไฟล์

ใช้ชื่อชุดจากรายการ runner โดยตัด `scripts/` และ `-db-contract.test.mts` ออก ดูหลักฐานในเครื่องที่ `.test-output/qa-db/<โฟลเดอร์>/<ชื่อชุด>/db.tap` และ `db.run.txt` เครื่องหมาย `.` หมายถึงรากของ qa-db ส่วน restaurant-pickup ใช้ชื่อโฟลเดอร์ย่อย restaurant-pickup-retest และ cross-sku-promotion มีผลคู่จาก retail-local-synthetic-legacy-types เพิ่มเติม ตารางด้านล่างนับผลตรวจซ้ำเพียงครั้งเดียว

| ชุด | ผ่าน | ฐานชั่วคราว | โฟลเดอร์ |
|---|---:|---|---|
| `ai-budget` | 14 | `bms_realtime_test` | `retail-local-synthetic` |
| `ai-entitlement-authority` | 5 | `bms_realtime_test` | `retail-local-synthetic` |
| `ai-limit-notices` | 7 | `bms_realtime_test` | `retail-local-synthetic` |
| `ai-request-history` | 1 | `bms_realtime_test` | `retail-local-synthetic` |
| `ai-usage` | 11 | `bms_realtime_test` | `retail-local-synthetic` |
| `ar` | 26 | `bms_qa_ar_test` | `retail-local-synthetic-ar` |
| `audit-traceability` | 3 | `bms_realtime_test` | `retail-local-synthetic` |
| `board-game-analytics` | 1 | `bms_realtime_test` | `retail-local-synthetic` |
| `board-game-billing-group` | 32 | `bms_realtime_test` | `retail-local-synthetic-pos-final` |
| `board-game-chat-actions` | 7 | `bms_realtime_test` | `retail-local-synthetic` |
| `board-game-identity` | 9 | `bms_realtime_test` | `retail-local-synthetic` |
| `board-game-identity-status-matrix` | 7 | `bms_realtime_test` | `retail-local-synthetic` |
| `board-game-library-media` | 1 | `bms_realtime_test` | `retail-local-synthetic` |
| `board-game-pass` | 15 | `bms_realtime_test` | `retail-local-synthetic` |
| `board-game-seating` | 13 | `bms_realtime_test` | `retail-local-synthetic` |
| `board-game-waitlist` | 10 | `bms_realtime_test` | `retail-local-synthetic` |
| `branch-requisitions` | 22 | `bms_requisition_test` | `retail-local-synthetic` |
| `bundles` | 7 | `bms_realtime_test` | `retail-local-synthetic` |
| `clinic-pilot-access` | 1 | `clinic_pilot_test` | `retail-local-synthetic-retest` |
| `clinic-pilot-calendar` | 1 | `clinic_pilot_test` | `retail-local-synthetic-retest` |
| `clinic-pilot` | 2 | `clinic_pilot_test` | `retail-local-synthetic-retest` |
| `cloud-tax-request` | 19 | `bms_realtime_test` | `retail-local-synthetic` |
| `commission` | 11 | `bms_realtime_test` | `retail-local-synthetic` |
| `cross-sku-promotion` | 12 | `bms_gift_test_audit + legacy` | `retail-local-synthetic-types` |
| `customer-answer-evidence` | 1 | `evidence_test` | `.` |
| `dashboard-refund` | 1 | `bms_realtime_test` | `retail-local-synthetic` |
| `data-integrity` | 2 | `bms_realtime_test` | `retail-local-synthetic` |
| `db-role-grants` | 3 | `bms_realtime_test` | `retail-local-synthetic` |
| `delivery-platform-hardening` | 1 | `bms_realtime_test` | `retail-local-synthetic` |
| `deposits` | 12 | `bms_realtime_test` | `retail-local-synthetic-pos-final` |
| `emergency-facilities` | 9 | `bms_realtime_test` | `retail-local-synthetic` |
| `expense-documents` | 6 | `bms_realtime_test` | `retail-local-synthetic` |
| `fake-package` | 6 | `bms_freemium_test` | `.` |
| `fake-user-cleanup` | 3 | `bms_realtime_test` | `retail-local-synthetic` |
| `fish-dock` | 9 | `bms_realtime_test` | `retail-local-synthetic` |
| `freemium-capacity` | 8 | `bms_freemium_test` | `.` |
| `freemium-feature` | 7 | `bms_freemium_test` | `.` |
| `freemium-plan` | 5 | `bms_freemium_test` | `.` |
| `freemium-restored` | 9 | `bms_rehearsal_workflow_after` | `retail-local-synthetic-rehearsal` |
| `freemium-review` | 9 | `bms_freemium_test` | `.` |
| `generated-report-access` | 1 | `bms_realtime_test` | `retail-local-synthetic` |
| `generated-report-branch-scope` | 1 | `bms_realtime_test` | `.` |
| `inbox-inbound-claim` | 1 | `bms_realtime_test` | `retail-local-synthetic` |
| `inbox-read` | 1 | `bms_realtime_test` | `retail-local-synthetic-retest` |
| `installer-reports` | 1 | `bms_installer_reports_test` | `.` |
| `inventory-intelligence-sql` | 1 | `bms_qa_component_test` | `.` |
| `inventory-multilocation` | 18 | `bms_realtime_test` | `retail-local-synthetic-retest` |
| `kiosk-desktop-release` | 1 | `bms_realtime_test` | `retail-local-synthetic` |
| `kitchen-station` | 17 | `bms_realtime_test` | `retail-local-synthetic` |
| `loyalty` | 24 | `bms_realtime_test` | `retail-local-synthetic` |
| `master-data-phase1` | 3 | `bms_realtime_test` | `retail-local-synthetic` |
| `master-data-phase2` | 2 | `bms_realtime_test` | `retail-local-synthetic` |
| `master-data-phase3` | 3 | `bms_realtime_test` | `retail-local-synthetic` |
| `master-data-phase4` | 3 | `bms_realtime_test` | `retail-local-synthetic` |
| `master-data-phase5` | 2 | `bms_realtime_test` | `retail-local-synthetic` |
| `master-data-phase6` | 3 | `bms_realtime_test` | `retail-local-synthetic` |
| `master-data-phase7` | 4 | `bms_realtime_test` | `retail-local-synthetic` |
| `master-data-phase8` | 7 | `bms_realtime_test` | `retail-local-synthetic` |
| `master-data-write` | 2 | `bms_realtime_test` | `retail-local-synthetic` |
| `multi-store-stock` | 18 | `bms_realtime_test` | `retail-local-synthetic` |
| `operation-checklists` | 32 | `bms_operations_test` | `.` |
| `operation-improvement` | 18 | `bms_realtime_test` | `retail-local-synthetic` |
| `operation-material` | 22 | `bms_realtime_test` | `retail-local-synthetic` |
| `operation-production` | 38 | `bms_realtime_test` | `retail-local-synthetic` |
| `operation-quality` | 17 | `bms_realtime_test` | `retail-local-synthetic` |
| `order-confirmation` | 5 | `bms_realtime_test` | `retail-local-synthetic` |
| `order-extra-lines` | 9 | `bms_realtime_test` | `retail-local-synthetic` |
| `order-list-batch` | 1 | `bms_realtime_test` | `retail-local-synthetic-order` |
| `payment-confirm-replay` | 1 | `bms_realtime_test` | `retail-local-synthetic-retest` |
| `payment-slip-tenant` | 1 | `bms_realtime_test` | `retail-local-synthetic` |
| `pharmacy-approval-reuse` | 9 | `bms_realtime_test` | `retail-local-synthetic` |
| `pharmacy-clinical-evidence` | 10 | `bms_realtime_test` | `retail-local-synthetic` |
| `pharmacy-counter-authorization` | 17 | `bms_realtime_test` | `retail-local-synthetic-pos-final` |
| `pharmacy-guidance` | 15 | `bms_realtime_test` | `retail-local-synthetic` |
| `pos-approvals` | 5 | `bms_realtime_test` | `retail-local-synthetic` |
| `pos-blind-return` | 9 | `bms_realtime_test` | `retail-local-synthetic` |
| `pos-cash-formula` | 6 | `bms_realtime_test` | `retail-local-synthetic` |
| `pos-cross-branch-return` | 4 | `bms_realtime_test` | `retail-local-synthetic-pos-final` |
| `pos-loyalty` | 13 | `bms_realtime_test` | `retail-local-synthetic-pos-final` |
| `pos-offline-product` | 3 | `bms_realtime_test` | `retail-local-synthetic-pos-final` |
| `pos-open-item` | 11 | `bms_realtime_test` | `retail-local-synthetic-open` |
| `pos-scan-manager` | 7 | `source only` | `.` |
| `pos-serial` | 12 | `bms_realtime_test` | `retail-local-synthetic-pos-final` |
| `pos-shift-ops` | 26 | `bms_realtime_test` | `retail-local-synthetic` |
| `price-tiers` | 18 | `bms_realtime_test` | `retail-local-synthetic` |
| `product-barcode` | 9 | `bms_realtime_test` | `retail-local-synthetic` |
| `product-food-array` | 5 | `bms_realtime_test` | `retail-local-synthetic` |
| `product-technical-specs` | 6 | `bms_realtime_test` | `retail-local-synthetic` |
| `product-vat-category` | 8 | `bms_realtime_test` | `retail-local-synthetic` |
| `promotions` | 17 | `bms_realtime_test` | `retail-local-synthetic` |
| `purchase-supplier-units` | 1 | `bms_realtime_test` | `retail-local-synthetic` |
| `realtime-domain` | 1 | `bms_realtime_test` | `retail-local-synthetic` |
| `realtime-outbox` | 1 | `bms_realtime_test` | `retail-local-synthetic` |
| `receipt-delivery` | 7 | `bms_realtime_test` | `retail-local-synthetic` |
| `recipe-versioning` | 5 | `bms_realtime_test` | `retail-local-synthetic` |
| `report-email-attempt` | 1 | `bms_realtime_test` | `retail-local-synthetic` |
| `reserve-stock` | 9 | `bms_realtime_test` | `retail-local-synthetic` |
| `restaurant-actual-costs` | 21 | `bms_realtime_test` | `retail-local-synthetic` |
| `restaurant-completion` | 10 | `bms_realtime_test` | `retail-local-synthetic` |
| `restaurant-costing` | 25 | `bms_realtime_test` | `retail-local-synthetic` |
| `restaurant-costing-migrations` | 3 | `bms_realtime_test` | `retail-local-synthetic` |
| `restaurant-floor-admin` | 9 | `bms_realtime_test` | `retail-local-synthetic` |
| `restaurant-kiosk-attribution` | 1 | `bms_kiosk_fixture_audit` | `retail-local-synthetic` |
| `restaurant-kiosk` | 1 | `bms_kiosk_fixture_audit` | `retail-local-synthetic` |
| `restaurant-kiosk-device` | 3 | `bms_kiosk_fixture_audit` | `retail-local-synthetic` |
| `restaurant-pickup` | 8 | `bms_restaurant_readiness_test` | `.` |
| `restaurant-pos` | 53 | `bms_realtime_test` | `retail-local-synthetic-retest` |
| `restaurant-request` | 1 | `bms_realtime_test` | `retail-local-synthetic` |
| `retail-cart` | 5 | `bms_realtime_test` | `retail-local-synthetic` |
| `retail-kiosk` | 5 | `bms_kiosk_fixture_audit` | `retail-local-synthetic-retest` |
| `retail-local-ai` | 7 | `bms_realtime_test` | `retail-local-synthetic` |
| `retail-local-lead` | 5 | `bms_retail_local_commercial_test` | `retail-local-synthetic` |
| `retail-local-license` | 3 | `bms_realtime_test` | `retail-local-synthetic` |
| `retail-local-onboarding-all-archetypes` | 15 | `bms_realtime_test` | `retail-local-synthetic` |
| `retail-local-release-flow` | 1 | `bms_realtime_test` | `retail-local-synthetic` |
| `retail-local-release-identity-migration` | 1 | `bms_qa_component_test` | `.` |
| `retail-local-release-purge` | 1 | `bms_realtime_test` | `retail-local-synthetic-retest` |
| `retail-local-sample-data` | 5 | `bms_realtime_test` | `retail-local-synthetic` |
| `sales-quotations` | 8 | `bms_qa_types_test` | `retail-local-synthetic-types` |
| `shipment-lot` | 1 | `bms_realtime_test` | `retail-local-synthetic` |
| `shop-archetype` | 10 | `bms_realtime_test` | `retail-local-synthetic` |
| `shop-signup-owner` | 2 | `bms_realtime_test` | `retail-local-synthetic` |
| `staff-stock-transfer-route` | 2 | `bms_requisition_test` | `retail-local-synthetic` |
| `stock-integrity` | 17 | `bms_realtime_test` | `retail-local-synthetic` |
| `stock-ledger` | 9 | `bms_realtime_test` | `retail-local-synthetic` |
| `store-credit` | 13 | `bms_qa_types_test` | `retail-local-synthetic-types` |
| `tax-backoffice-guards` | 6 | `bms_realtime_test` | `retail-local-synthetic` |
| `tax-document-numbering` | 10 | `bms_realtime_test` | `retail-local-synthetic` |
| `tax-report-persistence` | 1 | `bms_realtime_test` | `retail-local-synthetic` |
| `tax-sales-report` | 21 | `bms_realtime_test` | `retail-local-synthetic` |
| `team-assistant-access` | 1 | `bms_realtime_test` | `retail-local-synthetic` |
| `test-shop-lifecycle` | 1 | `bms_realtime_test` | `retail-local-synthetic` |
| `user-admin-audit` | 2 | `bms_realtime_test` | `retail-local-synthetic` |
| `variant-reservations` | 13 | `bms_realtime_test` | `retail-local-synthetic` |
| `weighted-kg-pricing` | 6 | `bms_realtime_test` | `retail-local-synthetic` |
