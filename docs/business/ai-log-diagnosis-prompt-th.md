# Prompt: ทำ log ให้ AI วิเคราะห์ปัญหา POS และ Kiosk ได้ (code → test → fix → retest)

คัดลอกข้อความในกล่องด้านล่างไปใช้กับ coding agent ที่ทำงานใน BMS repository ได้ทันที

- **ที่มา:** อ่านซอร์สเมื่อ 2026-12-23 ที่ commit `6fe70ca79` ยังไม่ได้ดู log จริงบน production
- **ผลลัพธ์ที่ต้องการ:** source, test และเอกสารบน branch แยก โดยแบ่ง commit ตามเฟส
- **ไม่ใช่:** การรับรองว่า production เปิดใช้แล้ว หรือว่า AI แก้ปัญหาให้เองได้โดยไม่มีคนตรวจ
- **ทำทีละเฟสได้:** ถ้าต้องการแค่ส่วนที่คุ้มที่สุด ให้เพิ่มบรรทัด "ทำเฉพาะเฟส 1–3" ไว้บนสุดของ prompt

```text
ทำงานใน BMS repository เพื่อให้ log ที่เก็บได้ตอบคำถาม 6 ข้อนี้เมื่อ POS หรือ Kiosk มีปัญหา:
  1) พังที่ไหน   route/operation และตำแหน่งในโค้ด
  2) พังแบบไหน  ชนิด error, SQLSTATE หรือรหัสเหตุการณ์
  3) เวอร์ชันใด  commit ของ server และเวอร์ชันแอปของเครื่อง
  4) กระทบแค่ไหน จำนวนร้าน จำนวนเครื่อง ครั้งแรกและครั้งล่าสุด
  5) เกิดอะไรก่อนหน้า เหตุการณ์ฝั่งเครื่องที่จับคู่กับฝั่ง server ได้
  6) ผลของรายการเป็นอย่างไร สำเร็จ ไม่สำเร็จ หรือยังไม่ทราบผล
โดยไม่เก็บข้อความลูกค้า PIN token หรือข้อมูลการชำระเงินเพิ่มแม้แต่ฟิลด์เดียว

วนรอบ "ยืนยันว่ายังเป็นจริง → test ที่แดงก่อน → แก้ที่ต้นเหตุ → test แคบ → test กว้าง → อัปเดต ledger"
จบเฟสหนึ่งแล้วทำเฟสถัดไปต่อเอง ข้อที่ติดปัจจัยภายนอกให้บันทึก BLOCKED(เหตุผล) แล้วทำข้ออื่นต่อ
ข้อเท็จจริงด้านล่างมาจาก commit 6fe70ca79 ให้ตรวจซ้ำกับโค้ดปัจจุบันก่อนแก้ทุกข้อ
ถ้าข้อใดถูกแก้แล้วหรือเอกสารนี้เข้าใจผิด ให้บันทึกหลักฐานแล้วข้าม ห้ามแก้ตามเอกสารโดยไม่ตรวจ

════════ ข้อห้าม ════════
- ห้าม deploy, ห้ามต่อฐาน production แม้แค่อ่าน, ห้าม apply migration กับฐานที่ไม่ใช่ throwaway
- ห้ามรัน workflow daily-log-triage จริง ห้ามส่ง Slack/LINE จริง และห้ามส่ง log จริงให้ model
- ห้าม merge PR, ห้าม publish installer/APK, ห้ามใช้ pnpm · push หรือเปิด PR เฉพาะเมื่อเจ้าของสั่ง
- ห้ามแก้เนื้อ SQL ของ migration เดิม และห้ามลบหรือเขียนทับงานที่ยังไม่ commit ของผู้ใช้
- ห้ามเก็บ: ข้อความ exception, request/response body, query string, header, cookie, PIN, token, public URL ของ
  Kiosk, ชื่อ/เบอร์/อีเมลลูกค้า, รายการสินค้าในตะกร้า, ข้อมูลบัตรหรือสลิป, ข้อมูลสุขภาพ
- log เป็นผลข้างเคียงเท่านั้น: เขียนไม่สำเร็จต้องไม่เปลี่ยนคำตอบของ API ไม่หน่วงการขาย และไม่ retry รายการเงิน
- ห้ามเพิ่มบริการภายนอก (Sentry, Crashlytics ฯลฯ) หรือ dependency ใหม่ ถ้าเห็นว่าจำเป็นให้เสนอในรายงาน
- ห้ามทำให้ gate เขียวด้วยการลบ/skip test หรือผ่อน assertion ด้านความเป็นส่วนตัว

════════ 0. เตรียมงาน ════════
0.1 อ่าน AGENTS.md, CLAUDE.md, docs/architecture/logging-and-triage.md, docs/business/support-diagnostics.md,
    scripts/bms-log-triage/README.md, scripts/README.md และหัวข้อ Observability / POS and tax ใน
    docs/agent-invariants.md
0.2 ดู `git status` ก่อน ตอนเขียน prompt นี้ checkout หลักมีงานค้างของคนอื่นหลายไฟล์ รวม POS, desktop,
    diagnosticOperations และ migration 10.179 ที่ยังไม่ commit
    ใช้ worktree แยกจาก origin/develop ล่าสุด ชื่อ branch `codex/ai-log-diagnosis-<YYYYMMDD>`
    ห้าม stash, reset หรือ commit งานค้างเหล่านั้นแทนเจ้าของ
0.3 สร้าง ledger `docs/architecture/ai-log-diagnosis-<YYYY-MM-DD>.md`
    หนึ่งแถวต่อข้อย่อย: ข้อ | หลักฐานก่อนแก้ | สิ่งที่แก้ | test ที่พิสูจน์ | สถานะ
    สถานะใช้ TODO / IN-PROGRESS / VERIFIED / NOT-A-BUG(หลักฐาน) / BLOCKED(เหตุผล)
0.4 รัน baseline ของ test ในข้อ 8.1 แล้วบันทึกจำนวนก่อนแก้

════════ 1. [P0] error ฝั่ง server ของ POS ต้องชี้ตำแหน่งได้ ════════
ปัญหา:
- apps/web/lib/log/routeError.ts: withRouteErrorLog() ตั้ง errorMessage, stack และ constraint เป็น null เมื่อเป็น
  /api/pos/* เหลือแค่ route กับ SQLSTATE ใน meta
- apps/web/graphql/metricsPlugin.ts: scope pos ตั้ง message, stack, path เป็น null และไม่เก็บ SQLSTATE
- stack ใน stdout มีเฉพาะ REST และ log ของ container หมุนทิ้งตามขนาด
- scripts/pos-server-log-privacy-contract.test.mts ล็อก `meta.stack === null` ไว้โดยตั้งใจ

1.1 ทำตัวช่วยกลางตัวเดียวที่แปลง error เป็นหลักฐานปลอดภัย: ชื่อชนิด error จาก allowlist, SQLSTATE ที่ตรง
    ^[0-9A-Z]{5}$ และ frame แบบ `ไฟล์:บรรทัด:คอลัมน์`
    ดูของเดิมก่อนเขียนใหม่: diagnoseError() ใน apps/web/scheduler/diagnostics.mjs ดึงเฉพาะชื่อไฟล์กับเลข
    ส่วน reportRouteFailure() กรองทั้งบรรทัดด้วย regex ซึ่งบรรทัดในข้อความ error อาจปลอมเป็น frame ได้
    ต้องตัดส่วนข้อความออกจาก stack ก่อนหา frame และไม่เก็บ path เต็มของเครื่อง
    ใช้ตัวช่วยนี้ใน withRouteErrorLog, reportRouteFailure และ metricsPlugin
1.2 GraphQLError มักห่อ error จริงไว้ใน originalError/cause ให้ไล่แบบจำกัดชั้นและกันวงวน
1.3 เปลี่ยน privacy contract จาก "stack ต้องเป็น null" เป็น "มีเฉพาะ frame ที่ปลอดภัย" โดยคง assertion เดิมทุกข้อ
    ที่ห้าม PIN, อีเมล, เบอร์, token และเพิ่มกรณีโจมตี: ข้อความ error หลายบรรทัดที่มีบรรทัดหน้าตาเหมือน frame,
    ชื่อ error ที่ฝังข้อมูล, code ที่ไม่ใช่ SQLSTATE, cause ที่วนกลับหาตัวเอง
1.4 พิสูจน์ว่า frame ใช้ได้จริงบน production build ไม่ใช่แค่ตอน dev
    next.config มี productionBrowserSourceMaps: false และไม่พบการตั้ง source map ฝั่ง server
    จึงน่าจะได้ `.next/server/chunks/xxx.js:1:98765` ซึ่ง AI อ่านไม่ออก ให้ build แล้วจำลอง error จริงหนึ่งครั้ง
    ถ้าเป็นแบบนั้น ให้เลือกทางที่ Next เวอร์ชันที่ติดตั้งรองรับ โดยอ่านเอกสารของเวอร์ชันนั้นก่อน
    source map ต้องอยู่ฝั่ง server เท่านั้น ตรวจว่าเปิดผ่าน URL สาธารณะไม่ได้
    วัดเวลา build, ขนาด image และหน่วยความจำก่อน/หลัง ถ้าแพงเกินไปให้เก็บ chunk:บรรทัด:คอลัมน์ คู่กับ commit
    แล้วทำสคริปต์แปลงย้อนหลังแทน บันทึกเหตุผลที่เลือก
1.5 คงกฎเดิม: การปฏิเสธตามกฎธุรกิจไม่เป็น level=error, log ถูก throttle และข้อความที่ตอบผู้ใช้ไม่เปลี่ยน
1.6 resolveErrorTenant() รู้จักเฉพาะ session แอดมินกับ x-pos-device-token ทำให้ error ของ Kiosk ไม่รู้ร้าน
    ให้หา tenant จาก credential ของ Kiosk ฝั่ง server ได้ด้วย ห้ามเชื่อค่า tenant จาก client
    ถ้าหาไม่ได้ให้เป็น null และห้ามบันทึก token หรือ hash ของ token

════════ 2. [P0] ทุก log ต้องรู้เวอร์ชัน ════════
ปัญหา: system_logs มีคอลัมน์ app_version แต่ log ที่เกิดฝั่ง server ไม่ได้ใส่ค่า
apps/web/Dockerfile และ apps/ws/Dockerfile มี ARG BMS_SOURCE_COMMIT แต่ใช้เป็น LABEL เท่านั้น process จึงอ่านไม่ได้
2.1 ส่งค่าเป็น env ตอน runtime และเติม server release ให้ทุกแถวที่ writeLogServer() เขียน
    เก็บแยกจากเวอร์ชันแอปของ client ห้ามเขียนทับ app_version ที่ client ส่งมา
    ค่าต้องผ่านรูปแบบ commit hash หรือเป็น "unknown" เท่านั้น
2.2 ตรวจ docker-compose.prod.yml ว่าส่ง build arg นี้หรือยัง (ตอนตรวจพบเฉพาะสคริปต์ของ Retail Local)
    ถ้าไม่ได้ส่ง ให้ log ใช้ "unknown" ได้โดยไม่พัง และเขียนคำสั่ง build ที่ถูกต้องไว้ใน rollout note
2.3 ใส่ release ใน log ของ apps/ws ด้วย

════════ 3. [P0] รายงานรายวันที่ AI อ่าน ════════
ไฟล์: scripts/bms-log-triage/{collect-error-logs,report-format}.mjs และ .github/workflows/daily-log-triage.yml
ปัญหา: อ่านเฉพาะ system_logs, จัดกลุ่มด้วยข้อความอย่างเดียว, ไม่มี SQLSTATE/เวอร์ชัน/จำนวนร้าน/ช่วงเวลา
และ prompt สั่งเปิด PR เข้า main ซึ่งตามหลัง origin/develop 172 commit ตอนตรวจ
3.1 จัดกลุ่มด้วย source + action + route + SQLSTATE หรือชนิด error + frame บนสุด + release
    แสดง: จำนวนแถว, จำนวนร้านและเครื่องที่ต่างกัน, ครั้งแรก/ล่าสุด, release ที่พบ, frame ตัวอย่าง
    เขียนกำกับว่า "จำนวนแถวไม่ใช่จำนวนครั้งจริง" เพราะ log ถูก throttle ต่อ process
    ห้ามใส่ tenant id, device id หรือชื่อร้านในรายงาน ใช้จำนวนเท่านั้น
3.2 เพิ่มส่วน "เหตุการณ์จากเครื่อง" จาก bms_support_events เฉพาะ status error/warning
    จัดกลุ่มตาม action + errorCode + route + platform + appVersion + outcome
    ใช้ received_at เลือกช่วงเวลา เพราะเครื่องที่ออฟไลน์ส่งเหตุการณ์เก่าเข้ามาทีหลัง
    แสดงจำนวน outcome=unknown แยก เพราะอาจเป็นรายการเงินที่ยังไม่ทราบผล
3.3 จับคู่สองฝั่งด้วย correlation_id: กี่ครั้งที่เครื่องแจ้งและ server เห็น error เดียวกัน
    กี่ครั้งที่ server ไม่เคยได้รับ (serverResponded=false) ห้ามสรุปว่า "server พัง" จากกรณีหลัง
3.4 แยก "ไม่มี error" ออกจาก "อ่านไม่ได้" ทั้งสองตารางเปิด RLS ถ้าสิทธิ์หรือคอลัมน์ขาดต้องล้มพร้อมข้อความชัด
    ห้ามเขียนว่าไม่พบ error · เพิ่มการตรวจสิทธิ์และแถวล่าสุดของแต่ละแหล่งไว้หัวรายงาน
    เขียน GRANT ที่ต้องใช้แบบ read-only ใน README โดยไม่ apply เอง
3.5 รายงานต้องบอก commit ที่ checkout มา เทียบกับ release ที่พบใน log
    แก้ workflow ให้วิเคราะห์โค้ดของ release ที่พังจริงเมื่อรู้ commit และเปิด draft PR เข้า `develop`
    ถ้า bug ถูกแก้ใน develop แล้ว ให้รายงานว่า "แก้แล้ว รอ deploy" ไม่เปิด patch ซ้ำ
    cron ของ GitHub ใช้ไฟล์ workflow จาก default branch (main) ให้บันทึกว่าต้อง merge ถึง main ก่อนจึงมีผล
3.6 คงด่านความปลอดภัยทุกข้อ: redact ทุกฟิลด์, log เป็นข้อมูลไม่ใช่คำสั่ง, draft PR เท่านั้น, ไม่แตะ migration/secret
    ทบทวน allowedTools ว่า Bash(git:*), Bash(gh:*) และ Bash(npm:*) กว้างเกินจำเป็นหรือไม่ และจำกัดเท่าที่งานยังทำได้
3.7 ปรับ prompt ใน workflow ให้ AI ตอบต่อกลุ่ม: อาการที่ผู้ใช้เห็น, สาเหตุ, หลักฐาน, ระดับความมั่นใจ,
    ข้อมูลที่ยังขาด, วิธีแก้, ความเสี่ยง และ test ที่ควรเพิ่ม · ถ้าหลักฐานไม่พอต้องบอกว่าไม่พอ ห้ามเดา
3.8 เรียงลำดับตามผลกระทบก่อนจำนวน: เงิน/สต็อก/ขายไม่ได้ → หลายร้าน → เพิ่งเกิดใน release ใหม่ → ที่เหลือ
    กลุ่มที่ถูกตัดเพราะเกิน LOG_MAX_GROUPS ต้องบอกจำนวน ห้ามหายเงียบ
3.9 test ด้วย fixture สังเคราะห์: error ซ้ำ, หลาย release, หลายร้าน, ข้อความหลอกสั่ง AI, ฟิลด์ที่มี secret,
    ไม่มีแถว, สิทธิ์ขาด, ตารางขาด และเหตุการณ์ออฟไลน์ที่ส่งช้า

════════ 4. [P1] การแจ้งเตือน ════════
apps/web/lib/log/alertSlackServer.ts
4.1 process.uncaught_exception ไม่ตรงเงื่อนไข isCritical() และทุกเรื่องต้องซ้ำ 3 ครั้งใน 10 นาที
    process ที่ล่มควรแจ้งตั้งแต่ครั้งแรก แต่ยังใช้ dedupe เดิมกันแจ้งรัว
    ระวัง: process กำลังตาย การเขียนฐานและส่ง Slack แบบ async อาจไม่ทัน ห้ามกลืน exception เพื่อรอส่ง
    พิจารณาให้ process รอบใหม่ตรวจและแจ้งแทน และบันทึกข้อจำกัดที่เหลือ
4.2 เพิ่มสัญญาณ: จอ POS/Kiosk ล่มหลายเครื่องในช่วงสั้น ๆ และ outcome=unknown ของการขายที่เพิ่มผิดปกติ
    ข้อความแจ้งห้ามมีชื่อร้าน id หรือข้อความ error ให้ชี้ไปหน้าที่มีสิทธิ์ดู
4.3 เรื่องที่แจ้งจากในระบบไม่ได้ เช่น ฐานล่มทั้งตัว ให้เขียนใน runbook ว่าต้องใช้ตัวเฝ้าจากภายนอก

════════ 5. [P1] Kiosk ส่งเหตุการณ์กลับมา ════════
ปัญหา: apps/kiosk-desktop และ apps/kiosk-android ไม่มีการเก็บหรือส่งเหตุการณ์ มีแค่ console.error ไม่กี่จุดบน Windows
แบบอ้างอิง: apps/desktop/src/connection-diagnostics.mjs และ POST /api/pos/diagnostics/events
5.1 ทำ endpoint รับเหตุการณ์ของ Kiosk ยืนยันตัวด้วย x-kiosk-device-token เท่านั้น
    server หา tenant, สาขา, เครื่อง และ workflow (restaurant/retail) เอง ทิ้งค่าพวกนี้จาก client
    ห้ามใช้ token ของ Kiosk กับ endpoint ของ POS และห้ามให้ token นี้อ่าน log ได้
    ใช้ withRouteErrorLog, rate limit, เพดาน 256 KiB, สูงสุด 100 เหตุการณ์ และตอบผลรายรายการแบบ endpoint ของ POS
5.2 เก็บใน bms_support_events ด้วย category `kiosk` ตารางไม่มี CHECK ที่จำกัดชื่อ category แต่ service มี allowlist
    device_id ไม่มี foreign key จึงเก็บ id ของเครื่อง Kiosk ได้ ต้องแยกประเภทเครื่องให้ชัด ห้ามปนกับเครื่อง POS
    ตรวจหน้า /admin/pos-devices, support bundle และ query ที่ join bms_pos_devices ว่าไม่พังหรือติดป้ายผิด
    หลีกเลี่ยง migration ถ้าไม่จำเป็น ถ้าจำเป็นให้ใช้เลขว่างจริงและทำตาม checklist ใน CLAUDE.local.md
5.3 allowlist เหตุการณ์ โดยใช้รหัสที่แอปมีอยู่แล้ว:
    - shell เริ่มไม่สำเร็จ, หน้าลูกค้าล่ม (CRASH), โหลดไม่ได้ (NETWORK/PAGE_UNAVAILABLE), หน้าเปล่า, โหลดเกินเวลา
    - server/Redis ไม่พร้อม, ถูกจำกัดคำขอ, คำตอบผิดรูป, ใบรับรอง HTTPS ผิด
    - การผูกเครื่องไม่ผ่าน (BINDING/URL_UNAVAILABLE/WRONG_BRANCH/PIN_CHANGED)
    - PIN ดูแลจอถูกล็อก (ส่งแค่รหัส ห้ามส่ง PIN หรือจำนวนหลัก)
    - ส่งคำขอแล้วยังไม่ทราบผล, เครื่องพิมพ์ LAN ล้ม (Android), กลับมาใช้ได้
    แนบได้เฉพาะ: รหัส, HTTP status, เวลาที่ใช้, เวอร์ชันแอป, platform, workflow, attempt id, จำนวนที่ตกหล่น
5.4 คิวในเครื่อง: ใส่ UUID ต่อเหตุการณ์, จำกัดจำนวนและอายุ, เขียนแบบ atomic, ไฟล์เสียแล้วเปิดแอปได้
    เต็มแล้วต้องทิ้งแบบมีบันทึกช่องว่าง, ส่งใหม่แบบ backoff, ลบเฉพาะรายการที่ server ยืนยัน
    ปลดหรือเปลี่ยนการจับคู่แล้วห้ามส่งเหตุการณ์เก่าเข้าร้านหรือเครื่องใหม่
    credential ถูกเพิกถอนแล้วให้หยุดส่งแต่เก็บไว้ให้พนักงาน export จากหน้าดูแลหลังใส่ PIN
5.5 Kiosk Windows: จับ render-process-gone, did-fail-load, หน้าเปล่า, startup และ health check ใน src/main.mjs
    package นี้บรรจุเฉพาะ src/ และ renderer/ ถ้าใช้โค้ดจาก packages/ ต้องพิสูจน์ว่าอยู่ใน build ที่แพ็กแล้ว
    อย่าส่ง credential ของเครื่องเข้าไปในหน้าลูกค้า ปัจจุบันหน้าลูกค้าไม่ได้รับ และต้องเป็นแบบนั้นต่อ
5.6 Kiosk Android: จับ onRenderProcessGone, onReceivedError, HTTP/SSL error, timeout, เครื่องพิมพ์ และแอปล่ม
    ตัวดักแอปล่มต้องเก็บแค่ชนิดกับ frame ที่ปลอดภัยแบบ synchronous แล้วส่งต่อให้ handler เดิมเสมอ
    ส่งตอนเปิดรอบถัดไป ไม่ทำ network ในช่วงที่แอปกำลังล่ม และไม่ block UI thread
5.7 JavaScript error ในหน้า /kiosk และ /retail-kiosk: app/error.tsx เรียก /api/logs ซึ่งต้อง login จึงไม่ถูกบันทึก
    ค่าเริ่มต้นคือให้ shell รายงานอาการแทน ไม่เปิด endpoint สาธารณะใหม่ บันทึกส่วนที่ยังมองไม่เห็นใน ledger
5.8 หลังบ้านต้องดูเหตุการณ์ของ Kiosk ได้ตามเครื่อง ช่วงเวลา และรหัส ภายใต้สิทธิ์ support.logs.view และสาขาที่เข้าถึงได้
    ใช้ UI ของไทม์ไลน์ POS ซ้ำแทนการสร้างหน้าใหม่ · ข้อความไทย/อังกฤษครบ
5.9 ห้ามเพิ่มคำอ้างว่า Kiosk พร้อมใช้กับลูกค้าจริง สถานะยังเป็น assisted pilot

════════ 6. [P1] POS: จุดที่ยังมองไม่เห็น ════════
6.1 หน้า /pos บนเบราว์เซอร์ปกติ: posDiagnosticFetch() ไม่ทำอะไรเมื่อไม่มี window.bmsDesktop
    ให้เก็บเหตุการณ์ชนิดเดียวกันในเบราว์เซอร์และส่งด้วย device token ใช้ supportActivity.ts เดิมถ้าเข้ากันได้
    ใน Desktop ห้ามบันทึกซ้ำสองทาง
6.2 POS ร้านอาหารบนเบราว์เซอร์: เหตุการณ์อยู่ในเครื่องจนกว่าพนักงานจะใส่ PIN แล้วกด Export/Send
    เพิ่มการส่งเหตุการณ์ category `pos` อัตโนมัติผ่าน /api/pos/diagnostics/events
    การส่ง bundle ให้ Support ยังต้องใช้ PIN, สิทธิ์ และการยืนยันเหมือนเดิม ห้ามลดด่านนี้
    endpoint นี้ตั้ง source ได้แค่ desktop-pos/native-pos ให้เพิ่มค่าที่ถูกต้องสำหรับเบราว์เซอร์
6.3 หน้าจอ POS พังตอน render: app/(pos)/pos/error.tsx เขียนแค่ console และ addLog() ข้าม /pos โดยตั้งใจ
    ให้ส่งเหตุการณ์รหัสคงที่ + digest + frame ที่ปลอดภัย คงการกู้ asset และข้อความเตือนห้ามรับเงินซ้ำ
    ดัก window error และ unhandledrejection ของ POS ด้วย พร้อมกันส่งรัว
6.4 Mobile: ไม่พบ ErrorBoundary หรือ global error handler เพิ่มทั้งสอง โดยเรียก handler เดิมต่อเสมอ
    หลังจอพังต้องไม่สร้างบิลใหม่และไม่ล้างรายการที่ยังไม่ทราบผล
    คิวเก็บได้ 25 เหตุการณ์ใน Keychain ให้วัดว่าพอไหมก่อนขยาย และให้เรื่องล่ม/เงินไม่ถูกดันทิ้งด้วยเหตุการณ์เน็ตหลุด
    native crash ที่ JavaScript จับไม่ได้ให้บันทึกเป็นข้อจำกัด
6.5 เครื่องพิมพ์: ส่งรหัสผลพิมพ์ใบเสร็จและใบงานครัวจาก Desktop และ Mobile แยก: ยังไม่ตั้งค่า, หาเครื่องไม่เจอ,
    กระดาษหมด/ฝาเปิด, ต่อไม่ได้, เกินเวลา, ไม่แน่ใจว่าพิมพ์แล้ว ("ส่งงานแล้ว" ไม่เท่ากับ "กระดาษออก")
    ห้ามส่งชื่อเครื่องพิมพ์, IP, เนื้อใบเสร็จ หรือข้อความจาก driver และห้ามพิมพ์ซ้ำอัตโนมัติ
6.6 รหัสใหม่ต้องเพิ่มใน packages/pos-client-core/src/diagnosticOperations.ts, allowlist ของ Desktop และตัวรับฝั่ง server
    พร้อมกัน เพิ่ม contract ว่ารหัสที่แอปส่งได้ทุกตัวต้องเป็นรหัสที่ server รู้จัก
    ตัวอย่างที่น่าจะหลุดแล้ว: POS_UI_NOT_READY มีใน Desktop แต่ไม่มีใน POS_DIAGNOSTIC_CODES จึงอาจกลายเป็น
    POS_UNKNOWN_ERROR ที่ server ให้พิสูจน์ก่อนแก้

════════ 7. [P1] ปริมาณและอายุข้อมูล ════════
7.1 ไม่พบงานลบ system_logs และ bms_support_events เพิ่มงานรายวันที่ป้องกันด้วย BMS_CRON_SECRET
    ค่าเริ่มต้นที่เสนอ: error/warn 90 วัน, info/debug 14 วัน, เหตุการณ์จากเครื่อง 90 วัน ปรับได้ด้วย env ที่มีเพดานต่ำสุด
    แถว category `log-admin` ห้ามลบ · นี่เป็นค่าที่เสนอ เจ้าของต้องยืนยันก่อนเปิดใช้จริง
7.2 งานลบต้องปิดไว้ก่อน (dry run รายงานจำนวนที่จะลบ) และเปิดด้วย env แยก
    ลบเป็นชุดเล็ก มีเพดานต่อรอบ กันรันซ้อน เคารพ BMS_SUPPORT_RETENTION_HOLD และไม่ใช้ TRUNCATE
    bms_app ไม่มีสิทธิ์ DELETE และตารางเปิด RLS ให้ใช้ connection ตามแบบ purgeExpiredSupportBundles()
    ตรวจ EXPLAIN บนฐาน throwaway ก่อนตัดสินใจเพิ่ม index
7.3 ลงทะเบียนให้ตรงกันใน apps/web/scheduler/jobs.json, .github/workflows/bms-cron.yml และ operationsSchedule.ts
7.4 DB_LOG=true เขียน info สองแถวต่อ resolver ระดับ Query/Mutation หนึ่งครั้ง เพราะค่าเริ่มต้นรวม info
    เปลี่ยนค่าเริ่มต้นเป็น error,warn และให้เปิด info ได้เมื่อระบุ DB_LOG_LEVELS เอง
    เส้นทางนี้เก็บ err.message ของ resolver ด้วย ตรวจว่า error ของ POS ไม่รั่วข้อความที่ข้อ 1 ตั้งใจตัดออก
    และเอกสารต้องบอกค่าที่แนะนำบน production

════════ 8. ทดสอบ ════════
8.1 test ที่ต้องผ่านเป็นอย่างน้อย (รันด้วย `node scripts/run-contract-tests.mjs pure <name-filter>`):
    pos-server-log-privacy, route-error-log-coverage, logger, log-tenant-id, graphql-error, client-log-category,
    scheduler-diagnostics, scheduled-jobs-coverage, pos-diagnostic-fetch, pos-diagnostics-ingest,
    pos-diagnostics-route, support-diagnostics, support-activity-browser, pos-client-core
    แล้วเพิ่ม test ใหม่ของตัวรวบรวมรายงาน, endpoint ของ Kiosk, คิว Kiosk และงานลบ
8.2 ใน apps/desktop, apps/kiosk-desktop และ apps/mobile รัน `npm test` เมื่อแตะแพ็กเกจนั้น
    Kiosk Windows รัน `npm run test:integration` ด้วย · Android รัน unit test และ instrumentation ถ้ามี emulator
8.3 DB contract บนฐาน throwaway: เครื่อง Kiosk ร้าน A เขียนหรืออ่านของร้าน B ไม่ได้, eventId ซ้ำไม่เพิ่มแถว,
    credential ที่เพิกถอนถูกปฏิเสธ, งานลบไม่แตะแถวใหม่และ log-admin, และ role read-only อ่านรายงานได้
8.4 ทดสอบทั้งเส้น (ฐานและค่าจำลองเท่านั้น) สร้างปัญหาที่รู้คำตอบอย่างน้อย 8 แบบ:
    คอลัมน์ขาด 42703 ตอนขาย · exception ใน GraphQL ของมือถือ · หมดเวลาหลังส่งรายการขาย · เน็ตหลุดก่อนถึง server
    จอ POS render ล้ม · หน้า Kiosk ล่ม · เครื่องพิมพ์ไม่ตอบ · bug ที่มีเฉพาะ release เดียว
    สร้างรายงานแล้วให้ agent อีกตัวที่ไม่เห็นคำตอบอ่านเฉพาะรายงานกับซอร์ส ระบุสาเหตุ แล้วบันทึกผลตามจริง
    เป้าหมาย: ชี้ไฟล์หรือขอบเขตถูกอย่างน้อย 6 ใน 8 และไม่มีข้อใดเดาแบบมั่นใจผิด
    ถ้าไม่ถึง ให้ดูว่าหลักฐานใดขาดแล้วกลับไปแก้ ห้ามใส่คำใบ้ในรายงานเพื่อให้ผ่าน
8.5 ตรวจข้อมูลรั่ว: ใส่ค่าหลอก (PIN, เบอร์, อีเมล, token, public URL ของ Kiosk, ชื่อสินค้า) ในทุกช่องที่ client คุมได้
    แล้วค้นใน DB, stdout, คิวในเครื่อง, ไฟล์ export, Slack payload และรายงาน ต้องไม่พบแม้แต่ค่าเดียว
8.6 mutation check: ถอดการกรอง frame, ถอด allowlist และสลับ tenant ทีละอย่าง test ต้องแดง แล้วคืนโค้ด
    commit หรือสำรองก่อน mutate เสมอ
8.7 ปิดท้ายด้วย `cd apps/web && npm run gate` และ `npm run test:db:suite` (ต้องมี Docker)

════════ 9. เกณฑ์ส่งงาน ════════
[ ] ledger ไม่มี TODO ค้าง ทุกข้อเป็น VERIFIED, NOT-A-BUG หรือ BLOCKED พร้อมหลักฐาน
[ ] error ของ POS ทั้ง REST และ GraphQL มีชนิด, SQLSTATE (ถ้ามี), frame ที่ใช้ได้จริง และ release
[ ] Kiosk ทั้งสองแบบส่งเหตุการณ์หลังออฟไลน์แล้วกลับมาได้ โดยไม่ซ้ำและไม่ข้ามร้าน
[ ] รายงานรวมสองแหล่ง และแยก "ไม่พบ" ออกจาก "อ่านไม่ได้"
[ ] ข้อ 8.4 และ 8.5 มีผลจริงบันทึกไว้
[ ] gate ผ่าน และ DB suite ผ่านหรือ BLOCKED พร้อมเหตุผล
[ ] อัปเดต logging-and-triage.md, support-diagnostics.md, api.md, README ของ log triage และ Kiosk, CLAUDE.md,
    status-log.md, release feature registry และ schema readiness/schema.graphql เฉพาะเมื่อมีการเปลี่ยนที่เกี่ยว

════════ 10. รายงานปิดงาน (ภาษาไทย) ════════
1) สรุปหนึ่งย่อหน้า: ตอนนี้ AI ตอบคำถาม 6 ข้อด้านบนได้แค่ไหน แยก POS เว็บ/Desktop/มือถือ และ Kiosk Windows/Android
2) ตาราง: ข้อ | สถานะ | สิ่งที่แก้ | หลักฐาน
3) ผลทดสอบเป็นจำนวนจริง พร้อมชุดที่ไม่ได้รันและเหตุผล รวมคะแนนข้อ 8.4
4) แผน rollout: ลำดับ deploy (server รับรหัสใหม่ก่อน แล้วจึงปล่อยแอป), env/secret ที่ต้องตั้ง, service ที่ต้อง
   restart และผลต่อ downtime, SQL แบบ SELECT ก่อน/หลัง, จุดสำรองก่อนเปิดงานลบ และวิธีถอยกลับ
   การลบ log ย้อนคืนไม่ได้ ต้องแยกเป็นขั้นสุดท้าย
5) สิ่งที่เจ้าของต้องตัดสินใจ เฉพาะข้อที่ agent ตัดสินแทนไม่ได้
```

## สิ่งที่เจ้าของต้องเตรียมหรือตัดสินใจ

- **งานวิเคราะห์รายวันเปิดอยู่หรือไม่:** ดูที่ GitHub → Actions → *Daily Log Triage* และตรวจว่ามี
  `BMS_LOG_DATABASE_URL` (ใช้ user แบบอ่านอย่างเดียว) กับ `ANTHROPIC_API_KEY`
- **ข้อมูลออกนอกระบบ:** รายงานที่ปิดบังข้อมูลแล้วจะไปอยู่บน GitHub และส่งให้ Claude ต้องยืนยันว่ารับได้ตามนโยบายข้อมูลของแต่ละภูมิภาค
- **อายุ log:** ยืนยันตัวเลข 90/14/90 วันก่อนเปิดงานลบจริง
- **อุปกรณ์จริง:** Kiosk, เครื่องพิมพ์ และมือถือต้องทดสอบที่เครื่องจริง ผลจาก emulator ใช้แทนไม่ได้

## นอกขอบเขตของ prompt นี้

- ให้ AI แก้และ deploy เองโดยไม่มีคนตรวจ
- ระบบเฝ้าจากภายนอกสำหรับกรณีฐานข้อมูลหรือ server ล่มทั้งตัว
- การเตือนว่า Kiosk เงียบหายไป เพราะต้องเก็บเวลาที่เห็นเครื่องล่าสุด ซึ่งปัจจุบันยังไม่มี
