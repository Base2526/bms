# BMS Daily Log Triage (AI → draft PR)

อัตโนมัติทุกวัน: อ่าน error ของ server จาก `system_logs` และเหตุการณ์จากเครื่องจาก `bms_support_events`
→ ให้ Claude วิเคราะห์ + เสนอแพตช์ → เปิด **draft PR เข้า `develop`** ให้คนรีวิว

## ส่วนประกอบ
| ไฟล์ | หน้าที่ |
| --- | --- |
| [`report-data.mjs`](report-data.mjs) | SQL อ่านอย่างเดียว ตรวจสิทธิ์ก่อนอ่าน จัดกลุ่ม และเรียงตามผลกระทบ |
| [`report-format.mjs`](report-format.mjs) | เขียนรายงานและ**ปิดบัง secret/PII ทุกฟิลด์** |
| [`collect-error-logs.mjs`](collect-error-logs.mjs) | ตัวเรียก เขียน `bms-log-report.md` และ output `has_errors`, `groups` |
| [`patch-scope.mjs`](patch-scope.mjs) | รายชื่อไฟล์ที่แพตช์ของ AI แตะได้ เกินขอบเขต = ปฏิเสธทั้งรอบ |
| [`open-draft-pr.sh`](open-draft-pr.sh), [`pr-body.mjs`](pr-body.mjs) | ลงแพตช์ ตรวจขอบเขต commit และเปิด draft PR |
| [`notify-line.mjs`](notify-line.mjs) | แจ้งทีมผ่าน LINE เมื่อเปิด PR แล้ว |

[Workflow](../../.github/workflows/daily-log-triage.yml) แยกเป็นสองงาน งาน `triage` มี AI แต่ token อ่านได้อย่างเดียว
งาน `publish` push ได้แต่ไม่มี AI และรับเฉพาะไฟล์แพตช์

## อ่านรายงานอย่างไร
- กลุ่มหนึ่ง = แหล่งที่มา + action + route + ชนิด error/SQLSTATE + ตำแหน่งโค้ด + release
- **จำนวนแถวไม่ใช่จำนวนครั้งจริง** เพราะ server งดเขียน error ซ้ำใน 10 วินาทีต่อ process
- เรียงตามผลกระทบ: เงิน/สต็อก/ขายไม่ได้ → หลายร้าน → เพิ่งเกิดใน release ใหม่ → ที่เหลือ กลุ่มที่ถูกตัดจะบอกจำนวนไว้
- ร้านและเครื่องแสดงเป็นจำนวนเท่านั้น ไม่มี id หรือชื่อ
- เหตุการณ์จาก Kiosk, หน้าจอ POS ที่พัง และเครื่องพิมพ์อยู่ใน Device events บรรทัด `Evidence` บอกชนิด error, ตำแหน่ง, HTTP status หรือเลข error ของ platform
- "Print result unknown" = ส่งงานพิมพ์แล้วแต่ไม่รู้ว่ากระดาษออกไหม ให้ดูกระดาษก่อนพิมพ์ซ้ำ
- "Outcome unknown" = เครื่องไม่รู้ผลของรายการ ให้ตรวจว่ารายการสำเร็จไปแล้วหรือไม่ก่อนทำอย่างอื่น
- "เครื่องไม่ได้รับคำตอบและไม่พบใน server log" ไม่ได้พิสูจน์ว่า server พัง
- ตารางหายไป คอลัมน์ขาด ไม่มีสิทธิ์ หรือ RLS ซ่อนแถว = งานล้มพร้อมเหตุผล ไม่รายงานว่า "ไม่พบ error"

## ตั้งค่าครั้งเดียว (GitHub → Settings → Secrets and variables → Actions)
| Secret | ค่า |
|---|---|
| `BMS_LOG_DATABASE_URL` | connection string ของ user **อ่านอย่างเดียว** ตามด้านล่าง |
| `ANTHROPIC_API_KEY` | API key ของ Claude |
| `LINE_OPS_TOKEN` | (ทางเลือก) Channel access token ของ LINE OA สำหรับทีม ops |
| `LINE_OPS_TO` | (ทางเลือก) userId / groupId ปลายทางที่ให้ OA push แจ้งเตือน |

> **LINE:** ใช้ **Messaging API push** — ไม่ใช่ LINE Notify (ปิดบริการแล้ว มี.ค. 2025) · ไม่ตั้งสองค่านี้ = ข้ามการแจ้งเตือน

> ⚠️ GitHub-hosted runner ต้องต่อ DB ได้ — Cloud SQL ต้องเปิด public IP + authorized networks
> หรือใช้ Cloud SQL Auth Proxy / self-hosted runner ในวงเน็ตเวิร์ก (ดีต่อ data residency AU/UK)

### สิทธิ์ของ user (เจ้าของฐานเป็นผู้รัน)
ต้องอ่านได้**สองตาราง** ตรวจก่อนว่ามีสิทธิ์อะไรอยู่แล้ว (แทน `bms_log_reader` ด้วยชื่อ user จริง):

```sql
SELECT has_table_privilege('bms_log_reader', 'system_logs', 'SELECT')        AS server_logs,
       has_table_privilege('bms_log_reader', 'bms_support_events', 'SELECT') AS device_events;
```

ถ้าคอลัมน์ใดเป็น `f` ให้เพิ่มสิทธิ์ คำสั่งนี้ไม่ล็อกตารางและไม่ต้อง restart service ใด:

```sql
GRANT SELECT ON system_logs, bms_support_events TO bms_log_reader;
-- ถอยกลับ: REVOKE SELECT ON bms_support_events FROM bms_log_reader;
```

**ให้สิทธิ์ก่อนที่ workflow ฉบับนี้จะถึง `main`** ไม่เช่นนั้นงานรายวันจะล้มพร้อมข้อความ `no SELECT on the table`
ห้ามให้สิทธิ์เขียนหรือ `BYPASSRLS` ถ้ารายงานแจ้งว่า RLS ซ่อนแถว ให้ตรวจ policy ก่อน

## เลขบรรทัดกับ release
Server เขียน commit ลงทุกแถว (`meta.serverRelease`) เมื่อ image ถูก build พร้อมค่านี้:

```bash
BMS_SOURCE_COMMIT=$(git rev-parse HEAD) docker compose --env-file .env.prod -f docker-compose.yml -f docker-compose.prod.yml build web ws
```

ไม่ใส่ก็ build ได้ แต่ release จะเป็น `unknown` และ AI จะเทียบเลขบรรทัดกับโค้ดที่พังจริงไม่ได้

## ทดสอบ
- **test:** `node scripts/run-contract-tests.mjs pure log-triage` และ
  `cd apps/web && npm run test:db:suite -- log-triage-report` (ฐานชั่วคราว ข้อมูลสังเคราะห์)
- **local:** `BMS_LOG_DATABASE_URL=... node scripts/bms-log-triage/collect-error-logs.mjs` แล้วดู `bms-log-report.md`
- **บน GitHub:** Actions → *Daily Log Triage* → **Run workflow** — ส่งรายงานให้ Claude และเปิด PR จริง

GitHub รัน `schedule` จากไฟล์ workflow บน `main` เท่านั้น แก้ workflow แล้วต้อง merge ถึง `main` ก่อนจึงมีผล
ส่วนสคริปต์และโค้ดที่วิเคราะห์ checkout จาก `develop`

## ปรับแต่ง
- เวลา: แก้ `cron` ใน workflow (ตอนนี้ 22:00 UTC ≈ 09:00 AEST)
- ช่วง/ขนาด: env `LOG_WINDOW_HOURS` (24), `LOG_MAX_GROUPS` (30)
- ไฟล์ที่ AI แก้ได้: `ALLOWED` ใน `patch-scope.mjs`
- วิธีอ่าน log และตรวจเหตุขัดข้องจริง: [logging-and-triage.md](../../docs/architecture/logging-and-triage.md)

## กติกาความปลอดภัย (ยึดตาม production safety)
- เปิดเป็น **draft PR เสมอ** — คนต้องรีวิว/merge เอง (ไม่มี auto-merge, ไม่มี deploy)
- PR ที่เปิดด้วย `GITHUB_TOKEN` ไม่ทำให้ workflow อื่นรัน ผู้รีวิวต้องสั่ง gate เอง เช่น push commit หรือปิดแล้วเปิด PR ใหม่
- รายงานและบทวิเคราะห์ถูก **redact** ก่อนส่งออก (email/phone/token/api-key/enc/hex/ip)
- ข้อความใน log ทุกฟิลด์เป็นข้อมูลที่ไม่เชื่อถือ ไม่ใช่คำสั่งให้ AI ทำตาม; จำกัดช่วง 1–168 ชม. และกลุ่ม 1–100
- AI แก้ได้เฉพาะซอร์สแอปและ test ไม่เกิน 10 ไฟล์ แตะ migration/secret/config/workflow = ปฏิเสธทั้งรอบ
- ถ้าไม่มีอะไรมั่นใจพอ → PR มีแค่บทวิเคราะห์และรายงาน
