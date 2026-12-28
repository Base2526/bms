# Central Docker scheduler

Release G extends the existing `operation-checklists` job, not its schedule: after checklist/team/
production follow-up, `runMaterialFollowups()` claims confirmed plans with SKIP LOCKED (100 tenants,
100 plans each), notifies eligible canonical-task assignee/supervisor for overdue/cancelled unfilled
supply or due plan review, and deduplicates by plan version. Failure contributes to the same job
failure record. No supplier calls, stock receipt, external messages or new environment knobs.

The opt-in `scheduler` Compose service runs 27 authenticated BMS cron APIs. The flag-off e-Tax
submission endpoint uses the same cron guard and job history, but remains deliberately unscheduled
until a verified signing/submission provider and rollout gate exist.
It owns timing and dispatch only: all SQL, tenant selection, permissions, business rules,
idempotency and `recordJobRun()` remain in the Web services. It receives no database,
AI-provider or GitHub credentials and has no host ports or Docker socket.

The service builds the `scheduler` target in `apps/web/Dockerfile`. This target uses Node 24,
the committed Web dependency lock, the existing `sharedRedisClient`, and the scheduler files;
it does not compile Next.js. The final/default Dockerfile target is still the Web application.

## Cloud deployment boundary

Standard Cloud deploys publish `web` and `ws`. Run `deploy/cloud/deploy.sh --scheduler` (Windows: `deploy.ps1 -Scheduler`)
to build and send the optional scheduler image for the release already running on Cloud. Start it separately after approval
using the active runtime Compose files under `runtime/current/`.

## Enable on a self-hosted Compose checkout

1. Select one scheduler owner. Set GitHub repository **variable** `BMS_CRON_RUNNER=docker`
   before starting this service and wait for any existing BMS scheduled jobs to finish.
   `.github/workflows/bms-cron.yml` now runs automatically only when this variable is
   explicitly `github`; `docker` also blocks manual dispatch. An unset variable permits
   manual dispatch only. This is a change from the previous automatic GitHub schedule.
2. Set `BMS_CRON_SECRET` in the deployment environment to the same nonempty value used by
   Web. Set `REDIS_URL` to the same Redis deployment as Web, including its password if enabled.
   `BMS_SCHEDULER_BASE_URL` defaults to `http://web:3000`; supply an HTTP(S) origin only.
   These values are injected into the scheduler by all three Cloud Compose files.
3. Set `BMS_SCHEDULER_JOBS`: comma-separated job names from `jobs.json`, or `all`. The production Compose file sends
   `none` when it is not set, and the scheduler then refuses to start. An unknown name is refused too. Base and
   development Compose files run every job when it is not set.
4. Production: follow [the first-start plan below](#เปิดครั้งแรกบน-production). The image is built on a developer machine
   and shipped with `deploy/cloud/deploy.sh --scheduler` (Windows: `deploy.ps1 -Scheduler`); never build on the server.
   Development: `docker compose -f docker-compose.yml -f docker-compose.dev.yml --profile scheduler up -d --build scheduler`.
   Starting the profile performs real scheduled work against the configured Web;
   point development at a sandbox, never at production.
5. Inspect `docker compose ... logs scheduler`, container health, and
   `/admin/operations-schedule` run history. A configured schedule is not proof that a job ran.

Missing secrets fail startup. Redis or Web unavailability prevents dispatch and makes health
unhealthy; the scheduler waits for recovery. Readiness uses the existing `/admin/login` surface
(HEAD, no credential) as Retail Local does. A ready Web process does not prove its DB is healthy;
the actual cron response is checked separately. No secret, response body or customer data is logged.

## เปิดครั้งแรกบน production

**สถานะ 2026-12-28: ยังไม่เปิด และยังไม่ได้รับอนุมัติ** ตัวตั้งเวลาทำงานกับทุกร้านจริง และงานที่เลือกไว้จะรันทันทีหลังเปิด ไม่รอรอบถัดไป

### เลือกตัวรันแบบไหน

แนะนำ **Docker `scheduler`** ห้ามเปิดพร้อม GitHub Actions

| | Docker `scheduler` | GitHub Actions `bms-cron.yml` |
| --- | --- | --- |
| รายการงาน | ตรงกับเว็บรุ่นที่รันอยู่ | ใช้ไฟล์จาก `main` ซึ่งขาด 5 งาน: อีเมลสถานะออร์เดอร์, ลบประวัติ AI, log, ไฟล์ Support, เคสยา |
| เปิดทีละงาน | ได้ ด้วย `BMS_SCHEDULER_JOBS` | ไม่ได้ เปิดทีละกลุ่ม |
| กันรันซ้อน | จองรอบใน Redis | จองต่อกลุ่มใน GitHub เท่านั้น |
| ความลับ | อยู่บนเซิร์ฟเวอร์เดิม | ต้องเก็บ `BMS_CRON_SECRET` ใน GitHub และเรียกผ่านอินเทอร์เน็ต |
| ข้อเสีย | ใช้แรมเพิ่มบนเซิร์ฟเวอร์ 1.9 GB และต้องส่ง image ใหม่เมื่อ `scheduler/` เปลี่ยน | เวลาอาจคลาดเคลื่อนเมื่อ GitHub งานเยอะ |

### รอบแรกจะเกิดอะไร

"ไม่จำกัดอายุ" คือทำกับของค้างทั้งหมดไม่ว่าเก่าแค่ไหน · หยุดเฉพาะงานได้โดยเอาชื่อออกจาก `BMS_SCHEDULER_JOBS`

| งาน | รอบแรกทำอะไรกับของค้าง | ถึงลูกค้าหรือไม่ | รอบละ | ย้อนได้ไหม |
| --- | --- | --- | --- | --- |
| `release-expired` | **ไม่จำกัดอายุ** ยกเลิกออร์เดอร์ `PENDING` เกิน 30 นาทีที่ไม่มีมัดจำหรือการแจ้งจ่าย แล้วคืนสต็อกที่จอง | อีเมลแจ้งยกเลิกทันทีทุกใบที่ลูกค้ามีอีเมล กฎ 24 ชั่วโมงไม่ช่วย เพราะอีเมลเพิ่งถูกสร้าง · เปิดแจ้งเตือนของเข้าให้ผู้ที่สมัครไว้ | ไม่จำกัด | ไม่ได้ |
| `followups-run` | **ไม่จำกัดอายุ** แชทที่ยังเปิดและตรงกับกฎที่ร้านเปิด เริ่มจากเก่าที่สุด | ส่ง LINE, Facebook, Instagram (เฉพาะเวลาทำการ ถ้ากฎตั้งไว้) · ใช้แต้ม AI ของร้าน | แชทใหม่ 50 ต่อร้าน รวม 200 | ไม่ได้ |
| `tax-request-email` | **ไม่จำกัดอายุ** ใบกำกับที่รอส่ง | อีเมลพร้อม PDF | ร้านละ 1 ใน 20 วินาที | ไม่ได้ |
| `order-status-email` | ปิดฉบับที่เกิน 24 ชั่วโมงโดยไม่ส่ง และส่งฉบับที่ใหม่กว่า | อีเมล | ร้านละ 50 ใน 20 วินาที | ไม่ได้ |
| `board-game-reservation-expiry` | ปิดคำขอจองที่เลยเวลา และตั้งการจองที่เลย 6 ชั่วโมงเป็นไม่มา **มัดจำที่จ่ายแล้วกลายเป็นถูกริบ** | ไม่ส่งข้อความ | ร้านละ 200 ต่อประเภท | ไม่ได้จากงานนี้ |
| `board-game-reservation-reminders` | เตือนเฉพาะการจองที่ยังไม่ถึงเวลา · ผลยืนยันหรือปฏิเสธที่ส่งไม่สำเร็จ **ไม่จำกัดอายุ** | อีเมล | ผลการจอง 100, เตือน 100 ต่อร้าน | ไม่ได้ |
| `board-game-pass-renewals` | ต่ออายุแพ็กที่ถึงกำหนดรอบเดียว ไม่คิดเงินวันที่ผ่านไปแล้ว | **ตัดเครดิตร้านของลูกค้า** ไม่ส่งข้อความ | 100 | ต้องแก้ทีละรายการ |
| `loyalty-maintenance` | ตัดแต้มที่หมดอายุทั้งหมด และทบทวนระดับสมาชิกทุกคน เฉพาะร้านที่เปิดระบบแต้ม | แต้มและระดับเปลี่ยนทันที ไม่ส่งข้อความ | ไม่จำกัด | แต้มต้องปรับคืนเอง |
| `report-digest` | ส่งเฉพาะงวดล่าสุดเมื่อถึงชั่วโมงที่ร้านตั้ง ไม่ส่งย้อนหลัง | ส่งถึงเจ้าของร้าน ไม่ใช่ลูกค้า | ร้านละ 1 | ไม่ได้ |
| `meta-inbound-process` | **ไม่จำกัดอายุ** ข้อความ Facebook, Instagram ที่ค้าง · ข้อความที่อาจสร้างผลไปแล้วส่งให้คนตรวจ | AI อาจตอบแชทเก่าและใช้แต้ม AI | 25 | ไม่ได้ |
| `delivery-events-process` | ประมวลผลเหตุการณ์จากแพลตฟอร์มที่ค้าง | อาจสร้างหรือยกเลิกงานของร้าน | 25 | ตรวจทีละรายการ |
| `delivery-commands-process` | ส่งคำสั่งที่ค้างให้แพลตฟอร์ม เฉพาะการเชื่อมต่อ `LIVE` | ลูกค้าเห็นผลผ่านแพลตฟอร์ม | 25 | ไม่ได้ |
| `delivery-intake-auto-resume` | เปิดรับงานสาขาที่พักครบเวลา ถ้าร้านยังรับออร์เดอร์ | รับออร์เดอร์ใหม่ได้ | 25 | พักใหม่ได้ |
| `delivery-scheduled-preparation` | **ไม่จำกัดอายุ** ส่งออร์เดอร์ที่เลยเวลาเริ่มทำเข้าครัว | ไม่ส่งข้อความ | 50 | ยกเลิกตั๋วครัวเอง |
| `delivery-acceptance-timeout` | ตั้งออร์เดอร์ที่เลยเวลารับเป็นรอพนักงานจัดการ ไม่คืนสต็อก | ไม่ส่งข้อความ | 50 | พนักงานจัดการต่อ |
| `carrier-tracking-sync` | ถามสถานะ Flash, Kerry · ข้ามถ้ายังไม่ได้ตั้งค่าขนส่ง | สถานะพัสดุเปลี่ยน | 100 | ไม่จำเป็น |
| `menu-availability-reset` | เมนูที่ปิดชั่วคราวและเลยเวลาแล้วกลับมาขาย | เห็นเมนูอีกครั้ง | ไม่จำกัด | ปิดใหม่ได้ |
| `operation-checklists` | สร้างงานตามตาราง และเตือนงานที่เลยกำหนด | แจ้งพนักงานในระบบเท่านั้น | 100 ร้าน | ยกเลิกงานได้ |
| `channel-profile-sync` | อ่านชื่อและรูปลูกค้าจาก LINE, Facebook | ไม่ส่งข้อความ | ช่องทางละ 20 | ไม่จำเป็น |
| `channel-health` | ตั้งช่องทางที่เงียบเกิน 3 วันเป็น `no_events` | ไม่ส่งข้อความ | ไม่จำกัด | กลับเองเมื่อมีข้อความเข้า |
| `ai-health` | ทดสอบ key ของผู้ให้บริการ AI สี่ชุด มีค่าใช้จ่ายเล็กน้อย | ไม่ส่งข้อความ | 4 | ไม่จำเป็น |
| `inventory-intelligence-maintenance` | บันทึกภาพพยากรณ์ใหม่ของทุกร้าน | ไม่ส่งข้อความ | 25 ร้านต่อหน้า จนครบ | ไม่จำเป็น |
| `ai-answer-evidence-retention` | ลบหลักฐานคำตอบ AI ที่หมดอายุ | ไม่ส่งข้อความ | ร้านละ 10,000 แถว ครบทุกร้าน | ไม่ได้ |
| `ai-request-history-retention` | ลบประวัติ AI ที่หมดอายุ | ไม่ส่งข้อความ | ร้านละ 10,000 แถว ครบทุกร้าน | ไม่ได้ |
| `support-diagnostics-retention` | ลบไฟล์ Support ที่เลย 90 วัน และรายงานตัวติดตั้งที่หมดอายุ · ชะลอด้วย `BMS_SUPPORT_RETENTION_HOLD=true` | ไม่ส่งข้อความ | 100 ไฟล์, 1,000 แถว | ไม่ได้ |
| `log-retention` | นับอย่างเดียว จนกว่าจะตั้ง `BMS_LOG_RETENTION_ENABLED=true` | ไม่ส่งข้อความ | 50,000 ต่อชนิด | ไม่ได้ เมื่อเปิดลบ |
| `pharmacy-expire-stale` | ไม่ทำอะไรขณะ `PHARMACY_INTAKE_ENABLED` ปิด · เมื่อเปิดจะปิดเคสที่เลยกำหนดทั้งหมด | ไม่ส่งข้อความ | ไม่จำกัด | ไม่ได้ |

### เปิดทีละชุด

| ชุด | งาน | เหตุผล |
| --- | --- | --- |
| 1 | `report-digest` | ส่งถึงเจ้าของร้านที่ตั้งไว้เองเท่านั้น และใช้พิสูจน์ก่อนโฆษณาฟีเจอร์ |
| 2 | `operation-checklists`, `menu-availability-reset`, `channel-profile-sync`, `channel-health`, `ai-health`, `inventory-intelligence-maintenance`, `carrier-tracking-sync`, `log-retention` | ไม่ส่งข้อความหาลูกค้า และไม่ลบข้อมูล |
| 3 | `order-status-email`, `tax-request-email`, `board-game-reservation-reminders`, `meta-inbound-process` และงาน `delivery-*` | ถึงลูกค้าหรือแพลตฟอร์ม |
| 4 | `release-expired`, `followups-run`, `loyalty-maintenance`, `board-game-reservation-expiry`, `board-game-pass-renewals`, งานลบข้อมูล และ `pharmacy-expire-stale` | ย้อนไม่ได้ อนุมัติทีละงาน |

**ทางเลือกสำหรับของเก่าในชุด 4 เจ้าของต้องเป็นคนเลือก:** (ก) ให้ร้านจัดการออร์เดอร์และแชทเก่าให้หมดก่อนเปิด (ข) เพิ่มกฎให้งานข้ามของที่เกิดก่อนวันเปิด
ซึ่งต้องแก้โค้ดและเทส และของเก่าจะค้างจนมีคนจัดการ (ค) ยอมให้งานทำกับของเก่าทั้งหมดตามตัวเลขที่นับได้ · ยังไม่ได้เลือกหรือแก้กฎใดในโค้ด

### ขั้นตอน

แตะเฉพาะ `scheduler` ไม่ต้อง restart `web`, `ws`, `postgres` หรือ `redis` เว็บและ POS ไม่หลุด ทุกคำสั่งในข้อ 2–7 รันบนเซิร์ฟเวอร์ในโฟลเดอร์โปรเจกต์

```bash
bms_compose() {
  docker compose --project-directory "$PWD" --env-file .env.prod \
    -f runtime/current/docker-compose.yml -f runtime/current/docker-compose.prod.yml "$@"
}
```

1. **ส่ง image** จากเครื่องนักพัฒนา หลัง deploy commit เดียวกันแล้ว คำสั่งนี้ไม่เปิดตัวตั้งเวลา: `deploy/cloud/deploy.sh --scheduler` หรือ `deploy.ps1 -Scheduler`
2. **สำรองฐาน** และตรวจว่าไฟล์อ่านได้

   ```bash
   backup_file=~/bms-deploy/bms-before-scheduler-$(date +%Y%m%d-%H%M).dump
   bms_compose exec -T postgres sh -c 'exec pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > "$backup_file"
   bms_compose exec -T postgres pg_restore -l < "$backup_file" | grep "TABLE DATA public bms_orders "
   ```

3. **นับของค้าง** อ่านอย่างเดียว คืนเฉพาะจำนวน คัดลอก `db/checks/scheduler-backlog.sql` จาก checkout รุ่นที่ deploy ไปยัง `~/bms-deploy/scheduler-backlog.sql` บนเซิร์ฟเวอร์ก่อน

   ```bash
   bms_compose exec -T postgres sh -c 'exec psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -f -' < ~/bms-deploy/scheduler-backlog.sql
   ```

4. **เจ้าของอนุมัติตัวเลขและรายชื่องาน** เปิดเฉพาะงานที่อนุมัติ งานที่ไม่มีของค้างจะไม่ขึ้นในผล
5. **เปิด** ตั้ง variable `BMS_CRON_RUNNER=docker` ใน GitHub ใส่ `BMS_SCHEDULER_JOBS=report-digest` ใน `.env.prod` และดูว่า `BMS_CRON_SECRET` มีค่าอยู่แล้ว
   (ถ้ายังไม่มี ต้องสร้าง `web` ใหม่ด้วย ให้หยุดและขออนุมัติแยก) แล้วดูแรมด้วย `free -m` ก่อนรัน

   ```bash
   bms_compose --profile scheduler up -d --no-build --no-deps scheduler
   ```

6. **ตรวจว่างานรันจริง** container ที่ทำงานอยู่ไม่ใช่หลักฐาน ดูหน้า `/admin/operations-schedule` หรือ SQL นี้ ชื่องานในตารางอาจสั้นกว่าใน `jobs.json` เช่น `followups`

   ```sql
   SELECT job_name, status, count(*), max(started_at) FROM bms_job_runs
    WHERE triggered_by = 'cron' AND started_at > now() - interval '1 day' GROUP BY 1, 2 ORDER BY 1, 2;
   SELECT channel, status, count(*), max(created_at) FROM bms_report_deliveries
    WHERE created_at > now() - interval '1 day' GROUP BY 1, 2 ORDER BY 1, 2;
   ```

   ร้านทดสอบต้อง **ได้รับรายงานจริง** จึงตั้ง `BMS_REPORT_SCHEDULE_AVAILABLE=true` ซึ่งต้องสร้าง `web` ใหม่ ให้ทำพร้อม deploy รอบถัดไป
7. **เพิ่มชุดถัดไป** ทำข้อ 2–6 ซ้ำ หลังชุดก่อนไม่มี error ครบหนึ่งวัน

**หยุด:** งานเดียว ให้เอาชื่อออกจาก `BMS_SCHEDULER_JOBS` แล้วรันคำสั่งข้อ 5 ซ้ำ · ทั้งหมด:

```bash
bms_compose --profile scheduler stop scheduler
```

คำขอที่ส่งไปแล้วอาจทำงานต่อใน `web` จนจบ · หยุดแล้วไม่ทำให้ข้อความที่ส่ง ออร์เดอร์ที่ยกเลิก แต้มที่ตัด มัดจำที่ริบ เครดิตที่ตัด หรือไฟล์ที่ลบกลับมา
restore จากไฟล์สำรองเฉพาะเมื่อข้อมูลเสีย เพราะบิลหลังจุดสำรองจะหาย

## Schedule and failure semantics

`apps/web/scheduler/jobs.json` is the Docker schedule registry. A contract test checks exact
name/path/group parity with the existing GitHub workflow. `scripts/scheduled-jobs-coverage-contract.test.mts`
additionally fails when a cron-guarded route is neither scheduled nor exempt with a reason, or when
`/admin/operations-schedule` disagrees with this registry.

| Group | UTC schedule | Bangkok time | Jobs |
| --- | --- | --- | --- |
| frequent | Every 15 minutes | Every 15 minutes | 17 order, order status email, follow-up, shipping, menu, delivery, board-game, tax-request email and operation-checklist jobs |
| hourly | Top of each hour | Top of each hour | Report digest (each tenant's configured local send hour is checked by the Web service) |
| daily | 20:00 | 03:00 next day | Loyalty maintenance, channel health, AI health, inventory intelligence, answer-evidence retention, AI request-history retention, support-diagnostics retention, log retention (counts only until enabled), pharmacy stale-case expiry (answers `skipped` while `PHARMACY_INTAKE_ENABLED` is off) |

### Jobs that remove or close data

These have no undo. The first run after a rollout also handles everything that expired while nothing called them,
so count it first with the read-only queries in the
[rollout plan](release-blockers-recheck-2026-12-22.md#แผน-rollout-ยังไม่ได้ทำ-ต้องได้รับอนุมัติก่อน).

| Job | What it does | Per run | How to hold it |
| --- | --- | --- | --- |
| `support-diagnostics-retention` | Deletes the stored file of support bundles past `expires_at` (90 days) and expired installer reports | 100 bundles, 1,000 reports | `BMS_SUPPORT_RETENTION_HOLD=true` on `web` |
| `log-retention` | Counts expired `system_logs` and `bms_support_events`; deletes them only when enabled ([periods](logging-and-triage.md#volume-and-retention)) | 50,000 rows per kind | Off unless `BMS_LOG_RETENTION_ENABLED=true`; `BMS_SUPPORT_RETENTION_HOLD=true` also stops it |
| `pharmacy-expire-stale` | Closes every open pharmacy case past `expires_at` as `CLOSED` | No limit | Does nothing while `PHARMACY_INTAKE_ENABLED` is off; the first run after it is switched on closes the whole backlog |

Polling is every 10 seconds with at most three concurrent requests. Startup/recovery catches up
only the latest quarter-hour, hourly and daily period, including the previous UTC day's daily slot before
20:00. It never replays a historical dispatcher backlog. The checklist service itself catches up
bounded missed checklist occurrences, preserving original due times (see its business runbook).
The same checklist route also runs Release C reminders/escalations: up to 100 tenants and 100
open runs per tenant, oldest follow-up sweep first, `SKIP LOCKED` within tenant transactions.
Assignment/review notices are normally committed with task changes; clock-based due/overdue
reminders and opt-in escalation are checked by this sweep. Backlogs may take multiple invocations.
Release D adds pending overdue handover sweeps (100 tenants × 100 submitted handovers per invocation,
oldest sweep first, SKIP LOCKED). Recipient and configured/on-duty supervisor notices are deduplicated;
an unchanged sweep does not resend. Failure counts cover schedules, checklist follow-up and handovers;
a failed tenant does not undo other commits.
There is no external notification provider or new scheduler job.
A first deployment can therefore run every job in `BMS_SCHEDULER_JOBS`
soon after startup rather than waiting for the next daily boundary.

Before any POST, one Redis Lua command claims both the job's UTC slot and an in-flight lease.
Slots survive scheduler restarts for three days. All replicas must use the **same base origin and
Redis database** so they share the same keys. Redis errors fail closed; there is no local-lock
fallback. The job lease lasts its HTTP timeout plus two minutes, and release checks its owner.
Frequent and hourly requests have a five-minute limit; daily requests have ten minutes total, including
retention pagination (at most 100 pages, validated tenant cursors). Responses are bounded to 1 MiB
per page. HTTP errors, malformed JSON, `ok:false` and top-level `error` are failures. Successful
transport is not proof that every provider is healthy: inspect the endpoint's domain run results.

There is **no automatic retry within a claimed slot**, including after a lost response. Unknown
outcomes retain the lease until expiry because aborting HTTP does not stop server work. Failures
are logged and make container health unhealthy until that process observes a later successful
attempt for the affected job. SIGTERM/SIGINT abort outbound requests and stop new dispatches.

These claims prevent ordinary concurrent/restarted dispatch, not exactly-once business execution:
Redis data loss, lease expiry while server work continues, differing origins, manual API calls,
or another scheduler can still cause another request. Existing backend transaction claims and
idempotency remain authoritative. Do not clear Redis claims to force a retry of an unknown outcome
without checking the actual job result first. Endpoint run history covers requests that reached
Web; scheduler logs/health cover failures before reaching Web.

## Diagnostics and retention

Scheduler stdout is structured JSON. Each actual attempt records its start, each HTTP page's
start/result, final outcome, UTC slot, route (without tenant cursor), duration, timeout, stage,
and lease/retry decision. Skipped claims are summarized once per job/slot/process. Readiness
changes and continuing outages are recorded with separate Redis/Web status; repeated outages
are summarized once per minute. Network diagnostics include allowlisted cause codes such as
`ENOTFOUND`, `ECONNREFUSED` and `ETIMEDOUT`; Redis authentication and command-timeout failures are
distinct. Unknown errors remain UNKNOWN instead of guessing their cause.
Allowlisted aggregate counts (processed/sent/failed/retried and similar) are logged without result
rows. Reported failed items or provider results produce a `JOB_RESULT_REQUIRES_ATTENTION` warning
even with HTTP 200. The final `warnings` count distinguishes this from a clean response; transport
success and container health do not assert that every domain item/provider succeeded.

Every dispatch has a `runId`, and every page a separate `requestId`. Web accepts only valid UUIDs
on the 27 registered cron paths for correlation. These headers grant no authority; the existing
cron-secret guard still decides whether the handler may execute. AsyncLocalStorage isolates
simultaneous requests. When `recordJobRun()` inserts history, Web returns `x-bms-job-run-id`;
on a recognized error it also returns a safe machine code such as SQLSTATE `42703`.

The evidence is stored in these locations:

| Place | Evidence | Limitation |
| --- | --- | --- |
| Docker logs for `scheduler` | Dispatch, HTTP/network/Redis failure, trace IDs, stage and remediation hint | Local driver rotates at 10 MiB x 5 files per container; retained over restart, removed with that container |
| Docker logs for `web` | Matching trace IDs, DB job-run ID, execution/history-write stage, safe code and file/line frames | Same rotation; remains available when database logging fails |
| `bms_job_runs` / `/admin/operations-schedule` | Existing job result/error plus `output.scheduler` trace metadata; failure diagnostic and stage | Requires the DB write to succeed; backup/retention is the deployment's DB policy |
| `system_logs` / `/admin/logs` | Best-effort scheduler backend failure, correlation ID, safe diagnostic and frames, including errors caught by the route | Requires a working DB; enters the existing error-log collector when that workflow is configured |

The original business return value is unchanged. For traced runs, stored success output is
`{ result, scheduler }`; failure output includes `{ scheduler, diagnostic, stage }`. Manual and
legacy untraced job output keeps its existing shape. If recording an error also fails, the
original exception remains primary and the history-write failure is logged separately.

Use the same deployment files as startup to inspect both sides:

```sh
docker compose --env-file .env.prod -f docker-compose.yml -f docker-compose.prod.yml logs --since 1h scheduler web
```

Find an error's `runId`/`requestId` in both streams and open the job's history using `jobRunId`.
For example, `HTTP_500` with `serverCode: "42703"` means to inspect schema readiness and the
matching Web frames; `stage: "record-start"` means no business job started, while
`stage: "record-success"` means business work returned but recording its success failed. A lost
HTTP response never proves the business work was rolled back.

This is bounded operational evidence, not a permanent archive of every payload. New diagnostic
events never copy raw response bodies, free-form exception messages, SQL, credentials, customer
data, tenant cursors or full filesystem paths. The existing protected job-history error field
retains its original exception-message behavior. Only file/line stack frames and known codes are
added to the new log surfaces. Export/ship Docker logs before removing containers if longer
incident retention is required. Failures before Web is reachable exist in Docker logs only;
they cannot be guaranteed in a database that is itself unavailable.

## Scope and rollback

The daily error-log/Claude/draft-PR workflow remains `.github/workflows/daily-log-triage.yml`.
Its missing database/API credentials are a separate setup task; this service does not enable it.
Continuous realtime and delivery workers retain their existing roles; the 15-minute delivery
jobs are recovery polling. Retail Local's separate Compose/release manifests and its existing
in-process evidence-retention timer are unchanged by this Cloud scheduler profile.

To return scheduling to GitHub, stop the Docker scheduler, inspect any in-flight/unknown jobs,
then set repository variable `BMS_CRON_RUNNER=github`. Configure the existing GitHub
`BMS_APP_BASE_URL` and `BMS_CRON_SECRET` secrets. Never enable both owners concurrently.

## Verification

From `apps/web`: `node --import tsx --test ../../scripts/central-scheduler-contract.test.mts`.
This suite is also discovered by `npm run test:pure`. It verifies UTC boundaries, config refusal,
atomic-claim adapter behavior, multiple runners/restarts, error privacy, shutdown, pagination,
bounded concurrency, API/catalog parity and deployment selection without production calls.

For a local container integration check, build the scheduler target as `bms-scheduler:review`,
then run `node scripts/testing/scheduler-smoke.mjs` from the repository root. It creates and
removes its own network, fake Web and disposable Redis (no host ports or deployment env files),
and checks two replicas, restart deduplication, retention pagination, Redis failure and SIGTERM.
`scripts/scheduler-diagnostics-contract.test.mts` also exercises request isolation, correlation,
SQLSTATE/network classification, safe result summaries, caught backend failures and failures
of the history/system-log sinks with an in-memory query boundary. The container smoke test
checks a real HTTP 500 response carrying diagnostic headers; it never calls a production API.
