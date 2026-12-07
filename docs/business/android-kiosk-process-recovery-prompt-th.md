# Prompt แก้ Android Kiosk หลัง process death และตรวจรับซ้ำ

สถานะ: **source recovery gate implement แล้ว; ยังไม่ได้พิสูจน์บนจอ/MDM** · 30 พ.ย. 2026

ใช้คู่กับ [source README](../../apps/kiosk-android/README.md),
[ผล recheck](android-kiosk-recheck-prompt-th.md),
[แผนติดตั้ง](android-kiosk-install-plan-th.md),
[runbook](android-kiosk-install-runbook-th.md) และ
[pilot gate](restaurant-kiosk-pilot-checklist.md). เป้าหมายคือปิดความเสี่ยง
ที่แอปเริ่มใหม่ระหว่างส่ง proposal แล้วเปิด guest session ใหม่ ทั้งที่ Web page
สูญเสีย retry key ใน memory. ยังไม่มีรุ่นจอ/MDM ที่เลือก จึงทำ source และ
fixture tests ได้ก่อน แต่ห้ามเปลี่ยนสถานะเป็น Go จากผลเหล่านั้นอย่างเดียว.

## ข้อเท็จจริงที่ต้องรักษา

- `apps/web/app/(kiosk)/kiosk/[token]/page.tsx` เก็บ `submitAttempt.current.body`
  และ `submissionKey.current` ใน memory. `reset()`, reload และ process death
  ทำให้ข้อมูลนี้หายได้. อย่าสมมติว่า `sessionStorage` อยู่ข้าม process death.
- `submitRestaurantKioskOrder()` ใน `apps/web/lib/bms/restaurantKiosk.ts`
  ใช้ `(tenant_id, kiosk_id, idempotency_key)` เพื่อคืน submission เดิม.
  การสร้าง key ใหม่หลังไม่รู้ผลของ POST เดิมอาจสร้าง proposal อีกใบ.
- `restaurantKioskPrivateStatus()` ต้องใช้ทั้ง `submissionId` และ key ใน POST;
  key ปัจจุบันตั้งใจอยู่ใน memory และไม่อยู่ใน URL. อย่าเพิ่ม API ค้นหาคำขอ
  ของสาขาจาก public token เพียงอย่างเดียว.
- Android shell ถือได้เฉพาะ per-device credential และสถานะการแสดงจอ;
  ไม่ถือ cashier PIN, POS token, ราคา, การรับ proposal, การชำระหรือใบเสร็จ.
  Maintenance PIN เปิด local settings เท่านั้น ไม่พิสูจน์ว่าพนักงานตรวจ POS แล้ว.
- รอบ source ล่าสุดตรวจ Android JVM tests 19/19 และ Web pure filter `restaurant-kiosk`
  34/34 ผ่าน, `lintDebug` ไม่มี issue. Source gate อยู่ใน `KioskActivity`
  และ `KioskReviewGate`; instrumentation APK คอมไพล์แล้วแต่ยังไม่รัน.
  ผลบนจอจริงยังไม่ได้ทดสอบ.

## Prompt ที่คัดลอกไปใช้ได้

> ทำงานใน BMS repository บน branch Android Kiosk ปัจจุบัน
> (`codex/android-kiosk-pilot` ใน repo นี้); หากแยก worktree/branch ใหม่
> ต้องรักษา uncommitted changes เดิม. อ่าน
> `AGENTS.md`, `CLAUDE.md`, `docs/agent-invariants.md` ส่วน POS/Restaurant,
> `docs/business/restaurant-kiosk-pilot-checklist.md`, README ของ
> `apps/kiosk-android/`, source Android, หน้า `/kiosk/[token]`, public route,
> `restaurantKiosk.ts`, `restaurantKioskPayment.ts`, migrations `10.144`–`10.156`
> และ tests ที่เกี่ยวข้องก่อนแก้. บันทึก `git status`; อย่าแตะการเปลี่ยนแปลง
> อื่นของผู้ใช้, `.env*`, signing keys, token/PIN จริง, ข้อมูลลูกค้า หรือ dump.
> ไม่ deploy production, ไม่ sign/publish APK และไม่เปลี่ยน Go/No-Go โดยไม่มี
> หลักฐานอุปกรณ์จริง.
>
> **เป้าหมายหลัก:** หลัง Android Activity/process ตาย, ถูก force-stop, update
> หรือ reboot ขณะ guest เคยเปิดอยู่ จอต้องไม่เปิด `/kiosk/[token]` ให้ลูกค้า
> เริ่มคำขอใหม่โดยอัตโนมัติ เพราะผล POST เดิมอาจ commit แล้วแต่ response
> ไม่กลับ. ต้องเห็นหน้าปิด guest ที่บอกให้พนักงานตรวจรายการค้างใน POS ก่อน.
> พนักงานต้องยืนยันการตรวจ POS อย่างชัดเจนและผ่าน maintenance PIN ที่
> server ตรวจใหม่ จึงเริ่ม guest session ใหม่ได้. อย่าอ้างว่า PIN อย่างเดียว
> เป็นหลักฐานว่าตรวจ POS แล้ว; UI ต้องแยกสองการกระทำและบันทึกข้อจำกัด
> ของการยืนยันด้วยคน. ถ้า backend ตรวจยืนยันแบบเชื่อถือได้ไม่ได้ ให้แสดงว่า
> เป็น operator acknowledgement ไม่ใช่ server-verified POS outcome.
>
> **แนวทางเริ่มต้นที่ปลอดภัย:** เมื่อ `onCreate` อ่าน secure config เดิมได้
> ให้เข้าสู่ startup review gate เสมอ ก่อนเรียก `verifySaved(true)`/สร้าง
> WebView. วิธีนี้ไม่ต้องเดาว่า POST ค้างอยู่หรือพึ่งพา lifecycle callback
> ที่ process death อาจไม่เรียก. ในการจับคู่เครื่องใหม่ครั้งแรก (ยังไม่มี
> config) ให้ setup ตาม contract เดิม แล้วเข้าหน้า review หลังบันทึกด้วย
> เพราะ config ที่หายหลังคำขอไม่แน่ชัดแยกจากการติดตั้งใหม่ไม่ได้.
> ถ้ามีวิธีที่ให้การเปิดอัตโนมัติ
> หลัง reboot ได้โดยยังพิสูจน์ว่าไม่มีคำขอค้าง ให้เสนอ design/evidence
> เทียบก่อนเลือก; อย่าลด fail-closed gate จากการคาดเดา.
>
> Startup gate ต้องไม่แสดง public URL token เต็ม, device credential,
> idempotency key หรือข้อมูลลูกค้า. แสดงเหตุผลและขั้นตอน: ให้เปิด POS ของ
> สาขา, ตรวจ pending/recent proposal และรหัสคำขอที่เกี่ยวข้อง, จัดการ
> duplicate/uncertain ด้วย workflow เดิม, แล้วกดรับรองว่าได้ตรวจ.
> ตรวจ maintenance PIN ผ่าน endpoint เดิมทุกครั้ง, เคารพ lockout,
> PIN revision, device revocation, wrong branch, rotated/disabled URL,
> Redis 503, 429, timeout และ TLS failure. กรณีตรวจไม่ได้ต้องคง guest ปิด;
> ไม่มี offline override, PIN cache หรือ button ลัดที่เปิด WebView.
>
> อย่า persist `submitAttempt` body, customer note, submission key, POS
> session หรือ device credential เพิ่มใน `localStorage`, `sessionStorage`,
> SharedPreferences หรือ log เพื่อแก้ปัญหานี้. ถ้าจะเสนอ durable journal
> แทน startup gate ต้องทำ threat model และพิสูจน์ encryption, lifecycle,
> key rotation, backup/restore, replay/expiry, XSS exposure และการลบ
> ข้อมูลก่อนอนุมัติ; ห้ามเพิ่ม public lookup ด้วย key เดี่ยวหรือ URL token.
> ไม่ส่ง POST ซ้ำอัตโนมัติหลัง restart. การ retry ที่ผู้ใช้กดใน session
> เดิมต้องใช้ frozen payload/key เดิมตาม Web contract ปัจจุบัน.
>
> ตรวจ `KioskActivity` ทุกทางที่ทำลาย WebView: `onRenderProcessGone`,
> main-frame HTTP/TLS/network error, 410, revoke/PIN change, maintenance,
> pause/resume และ page-load timeout. ถ้ามีโอกาสที่ POST อาจออกไปแล้ว
> ห้ามปุ่ม “ตรวจอีกครั้ง” เปิด guest ใหม่โดยข้าม POS review gate.
> Guest cart ที่ยังไม่ submit อาจถูกล้างหลัง staff acknowledgement โดย
> ต้องเตือนให้ชัด. ห้ามล้าง cart ระหว่าง heartbeat/เน็ตหลุดชั่วคราว.
> Callback เก่าหลังเปิด PIN/recovery ต้องไม่เปิด guest หรือ clear gate.
> ตรวจ DPC/lock task ก่อนแสดง guest; ทดสอบว่าหน้า review/PIN ไม่มีทาง
> หลุดไป browser, OS settings หรือ POS โดยไม่ได้รับสิทธิ์.
> ตรวจ regression จาก recheck ล่าสุดด้วย: SSL error ของรูปย่อยต้องถูก
> cancel โดยไม่ปิดตะกร้า แต่ main document TLS error ต้องปิด guest;
> WebView ต้องปฏิเสธ BMS staff API และ public kiosk API ของ token อื่น;
> Gradle `:app:build` และ release tasks ที่ไม่มี signing env ต้อง fail,
> ส่วน debug build ต้องผ่าน. อย่าเปลี่ยน guard เหล่านี้เพื่อให้ test ผ่าน.
>
> เขียน regression tests ที่พิสูจน์พฤติกรรมผิดก่อนแก้ถ้าทำได้:
> cold start พร้อม config, first-run setup, process death ก่อน/ระหว่าง/
> หลัง POST, renderer crash, app update/reboot, PIN ผิด/ล็อก/เปลี่ยน,
> revoke/URL rotate, network 429/503/TLS และ callback ที่มาช้า.
> ทดสอบว่า `verifySaved(true)` ไม่ถูกเรียกจาก startup gate ก่อน
> acknowledgement; guest ถูกปิดตลอดทางที่ผิดพลาด. การทดสอบ pure helper
> ไม่ใช่หลักฐานว่า Activity/MDM ทำงานจริง ต้องเพิ่ม instrumentation/UI
> test และ field test บน disposable managed device เมื่อมีอุปกรณ์.
>
> ตรวจ backend ด้วย synthetic tenant และ restored throwaway DB เท่านั้น:
> POST key เดิมพร้อมกัน/ซ้ำได้ submission เดียว; response หายหลัง commit;
> key ใหม่สร้างอีกใบจึงต้องถูกกั้นโดย UX; PENDING/ACCEPTED/REJECTED/
> EXPIRED; 30 นาที, URL rotation, tenant/branch/RLS isolation, PIN/RBAC
> ของ POS acceptance และ audit. ห้ามใช้ production DB หรือข้อมูลจริง.
> ถ้าแก้ route/layout/CSS ของ Web ให้เปิด `/kiosk/[token]` ใน browser
> ขนาด desktop และ mobile ตาม `AGENTS.md`; ใช้ token fixture เท่านั้น.
>
> หลังแก้ให้รัน narrow test → fix → retest ซ้ำจนผ่าน แล้วรัน Android JVM
> ทั้งชุด, `lintDebug`, debug APK, Android test APK, Web pure kiosk suites
> และ suite อื่นตามไฟล์ที่แตะ. รัน `apps/desktop/` หรือ
> `apps/kiosk-desktop/` suites เมื่อเปลี่ยน shared contract ที่กระทบ.
> รัน `connectedDebugAndroidTest` เฉพาะ disposable test device; ถ้าไม่มี
> ให้ระบุว่า **ไม่ได้รัน**. ตรวจ release-negative gate โดยไม่มี signing
> env; signed release ต้องรอ signing owner. อัปเดต README, runbook,
> pilot checklist และ defect ledger ใน change เดียวกัน.
>
> ส่งผลเป็นตาราง: case, ก่อนแก้, ไฟล์/สาเหตุ, test หลังแก้, หลักฐาน,
> ยังไม่ตรวจ. รายงานคำสั่งและ exit code จริง, test counts, รุ่นจอ/API/
> WebView/MDM เมื่อมี, branch/ไฟล์ที่แก้, ความเสี่ยง และ Go/No-Go.
> หากยังไม่มีจอ/MDM หรือ restored DB ให้ทำ source work ที่ตรวจได้ให้จบ
> แล้วระบุ PENDING HARDWARE/DB ตามจริง. ห้ามเรียกการ build test APK ว่า
> instrumentation passed และห้าม deploy production.

## Matrix ตรวจรับที่ต้องใช้ใน change นี้

| ช่วงเหตุการณ์ | ผลที่ต้องพิสูจน์ | หลักฐาน |
| --- | --- | --- |
| เปิดแอปใหม่พร้อม secure config เดิม | หน้า review ปิด guest จน PIN และ acknowledgement ครบ; ไม่ยิง POST เอง | Activity/UI test, network trace |
| first-run ยังไม่มี config | setup ตรวจ URL/credential/branch ตามเดิม; ไม่ข้าม DPC gate ก่อน guest | JVM/instrumentation, คลิปเครื่อง |
| kill ก่อนกดส่ง | ไม่มี POST; กลับมาเตือนว่าตะกร้าเดิมอาจหาย; ไม่กล่าวว่ามีคำขอ | request log ที่ตัดข้อมูล |
| kill หลังส่งแต่ก่อน server commit | ไม่มี auto POST ใหม่; staff ตรวจ POS ก่อนเริ่มใหม่ | server/HTTP fixture, UI clip |
| commit แล้ว response หาย | มี proposal เดียวจาก key เดิม; restart gate ไม่สร้าง key ใหม่โดยลำพัง | DB row count, redacted audit |
| ได้ response แต่ UI ยังไม่อัปเดต/ระหว่าง status poll | restart gate ไม่เดาว่าจ่ายแล้วหรือไม่มีคำขอ; staff ตรวจ POS | POS request code/trace |
| renderer crash, HTTP/TLS/410, revoke/PIN change | ไม่เปิดหน้าใหม่จากปุ่ม retry โดยข้าม gate; device ที่ใช้ไม่ได้ยังปิด | UI + synthetic responses |
| network 429/503/timeout ระหว่าง PIN/bind | ไม่มี offline override; PIN failure ไม่กลายเป็น logout หรือเปิด guest | route/client tests |
| URL shared สองจอ/สองสาขา | recovery ของจอหนึ่งไม่เปลี่ยน credential/tenant ของอีกจอ | restored DB test |
| update/reboot, Home/Back/USB/MDM exit | gate คงอยู่และ IT กู้ได้; lock task จริง ไม่ใช่ fullscreen | รุ่นเครื่อง, policy revision, คลิป |

## คำสั่งเริ่มตรวจจาก repository root (PowerShell)

```powershell
git status --short --untracked-files=all
$env:JAVA_HOME = 'C:\Program Files\Android\Android Studio\jbr'
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
& .\apps\mobile\android\gradlew.bat -p .\apps\kiosk-android :app:testDebugUnitTest
& .\apps\mobile\android\gradlew.bat -p .\apps\kiosk-android :app:lintDebug :app:assembleDebug :app:assembleDebugAndroidTest
node scripts/run-contract-tests.mjs pure restaurant-kiosk
& "$env:ANDROID_HOME\platform-tools\adb.exe" devices
git diff --check
```

ถ้าแก้ backend เพิ่ม ให้เลือก pure/DB suites ตามไฟล์ที่แตะจาก
`scripts/README.md`; DB mode เขียนข้อมูลและต้องใช้ restored throwaway DB
ที่ยืนยัน host/name ก่อน. ถ้าแก้ Web route/layout/CSS ให้ทำ browser smoke
ทั้ง desktop/mobile. `connectedDebugAndroidTest` และการซ้อม kill/reboot
รันเมื่อมี disposable managed device เท่านั้น.

## เกณฑ์ปิดงาน

Source fix จะถือว่าพร้อมให้ทดสอบภาคสนามเมื่อ test ใหม่และ suite ที่เกี่ยวข้อง
ผ่านจริง, guest ไม่เปิดหลัง cold start โดยข้าม gate, ไม่มี secret ใหม่ใน
persistent storage/log, และเอกสารตรงกับโค้ด. **Go สำหรับ assisted pilot**
ยังต้องมีจอ/MDM ที่เลือก, signed release, instrumentation, network trace,
restored-DB/POS/KDS/payment/receipt evidence และการลงชื่อรับผลตาม
[pilot checklist](restaurant-kiosk-pilot-checklist.md). ไม่มีหลักฐานข้อใด
ให้คง **No-Go**.

## ผล source รอบนี้ (ยังไม่ใช่ผลรับเครื่อง)

- `KioskReviewGate` ปิด guest ทุก cold start ที่อ่าน config เดิมได้;
  การจับคู่ใหม่ก็เข้าหน้า review ก่อนเปิด guest เพื่อครอบกรณี config หาย
  หลังคำขอที่ผลไม่แน่ชัด. การทำลาย WebView หลังหน้า READY และ recovery
  ของเครื่องที่มี config บังคับ gate อีกครั้ง.
- หน้า review ให้พนักงานยืนยันว่าได้ตรวจ POS แล้ว จากนั้น `verifyPin`
  ผ่าน endpoint device เดิม; PIN ผิด/ล็อก/network ล้มจะล้าง acknowledgement
  และกลับหน้า review. เฉพาะ callback ที่ได้ PIN revision ตรง config
  จึงปลด gate และ revalidate status/binding ก่อนสร้าง guest WebView.
- ไม่เพิ่มการเก็บ proposal body, key, note หรือ POS credential ใน Android/Web.
  คำรับรองการตรวจ POS เป็นของพนักงาน ไม่ใช่ server-verified POS outcome.
- Regression test `savedConfigRequiresReviewAfterEveryColdStart` และ
  `discardingReadyGuestNeedsNewPosReview` ล้มก่อน implement state gate,
  ผ่านหลังแก้; JVM suite ณ รอบแก้แรก 17/17 (รอบล่าสุด 19/19), `lintDebug` ไม่มี issue, debug APK และ
  Android test APK build ผ่าน. Instrumentation test ใหม่ตรวจว่ามี config
  แล้ว cold start แสดง review ก่อนสร้าง WebView แต่ยังไม่ได้รันเพราะ
  `adb devices` ไม่พบเครื่อง. Web pure `restaurant-kiosk` 34/34 และ
  `admin-navigation-contract` 26/26 ผ่าน, `apps/web npm run typecheck` ผ่าน.
  เปิด `/admin/manual` ด้วย Chrome จริงที่ 1440/390 px ทั้งไทย/อังกฤษผ่าน
  4/4 ไม่มีแนวนอนล้นจอ (`scripts/android-kiosk-manual-browser-smoke.mjs`).
  `apps/desktop npm test` ผ่าน 185/185, `apps/kiosk-desktop npm test`
  ผ่าน 11/11, lint ทั้งสองแอปและ Kiosk Desktop integration smoke ผ่าน.
  DB suite และ POS/KDS/receipt บนจอจริงยังไม่ได้รัน.
