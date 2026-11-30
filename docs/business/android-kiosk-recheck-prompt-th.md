# Prompt ตรวจซ้ำและแก้ Android Kiosk จนหลักฐานครบ

สถานะ: **ใช้ตรวจ source pilot; ยัง No-Go สำหรับลูกค้าจริง** · 30 พ.ย. 2026

เอกสารนี้เป็น prompt สำหรับ coding agent และใบงานสำหรับ reviewer. ใช้คู่กับ
[source README](../../apps/kiosk-android/README.md),
[implementation contract](android-kiosk-implementation-prompt-th.md),
[install/recovery runbook](android-kiosk-install-runbook-th.md) และ
[pilot checklist](restaurant-kiosk-pilot-checklist.md). ไม่มีข้อจำกัดเวลา:
ทำวงจรตรวจ → test ที่พิสูจน์ปัญหา → แก้ → retest → ตรวจผลกระทบ → retest
จนไม่มี defect ที่แก้ได้โดยอิสระเหลืออยู่. งานที่ต้องใช้จอ, MDM, signing key
หรือ restored DB ให้ระบุ **PENDING EVIDENCE** ตามจริง; อย่าแปลงเป็นผลผ่าน.

## Prompt ที่คัดลอกไปใช้ได้

> ตรวจและแก้ BMS Android customer Kiosk ใน `apps/kiosk-android/` อย่างละเอียด
> บน branch `codex/android-kiosk-pilot`. อ่าน `AGENTS.md`, `CLAUDE.md`,
> `docs/agent-invariants.md` ส่วน Restaurant/POS และเอกสาร Android Kiosk
> ทั้งแผน, implementation contract, runbook และ pilot checklist ก่อนแก้.
> ตรวจ `git status` แล้วรักษาการเปลี่ยนแปลงอื่นของผู้ใช้. ห้ามแตะ `.env*`,
> signing keys, token จริง, ข้อมูลลูกค้า, dump หรือ deploy production.
>
> ทำ **coding → test → retest → fix → retest** เป็นวงจรต่อเนื่องโดยไม่ตั้ง
> timebox. เริ่มด้วย baseline test ที่รันจริงและบันทึกคำสั่ง/exit code/
> จำนวน test. ไล่ source ของ Android พร้อม Web endpoint, service, migration,
> Web Kiosk route และ Desktop Kiosk contract ที่ Android ใช้ร่วมกัน.
> อย่าสรุปว่าฟีเจอร์พร้อมใช้จากการอ่าน source, build, emulator หรือ browser
> fixture เท่านั้น.
>
> สำหรับ defect ที่พบ: เขียนกรณีทดสอบที่ชี้พฤติกรรมผิดหรือเก็บ evidence
> จากเครื่องจริงก่อนแก้ถ้าทำได้; รันให้เห็น failure; แก้สาเหตุที่เล็กและ
> สอดคล้อง contract; รัน test เดิมให้ผ่าน; รัน test รอบข้าง, lint, debug
> build และ Android test APK build; ตรวจ diff; ทำซ้ำถ้าพบ defect ใหม่.
> ถ้าข้อผิดพลาดอยู่ใน Web ให้ใช้ service/permission helpers เดิม, รักษา
> tenant scope, RLS, idempotency, human PIN/RBAC, และอัปเดต docs ใน change
> เดียวกัน. Android shell ห้ามถือ business logic หรือใช้ POS token.
>
> ทดสอบ Android lifecycle เป็นลำดับจริง: cold start, setup cancel,
> double tap, delayed status/bind, pause/resume, process death, reboot,
> heartbeat, PIN screen, maintenance timeout, recovery, revoked credential,
> URL rotation, PIN revision, Wi-Fi drop/return, Redis 503, 429, 5xx,
> TLS/captive portal และ page-load failure. ทุก callback ที่มาช้าต้องไม่
> เปิด guest ทับหน้า PIN/recovery. Heartbeat ต้องไม่ทำลาย WebView/cart.
> ไม่ reload หรือ submit ใหม่อัตโนมัติหลังผลส่งคำขอไม่แน่ชัด.
>
> ทดสอบ WebView ทั้ง top-level, POST, iframe/subframe, popup/target blank,
> download, `file:`, `content:`, `intent:`, `javascript:`, `blob:`,
> cross-origin resource, HTTP redirect และ HTTPS error. guest ไม่มี
> `addJavascriptInterface`, native credential header, cookie session ของ
> staff หรือทางเข้า `/pos`/`/admin`. ตรวจ response และ network trace ว่า
> public URL token ไม่รั่วผ่าน `Referer` ไป host อื่น. ตรวจข้อจำกัดของ
> `shouldInterceptRequest`: Android เรียกเฉพาะ URL แรกของ resource ที่
> redirect; อย่าถือ callback เดียวเป็น network firewall. หากต้องใช้
> MDM network allowlist ให้ระบุ dependency และทดสอบบนรุ่นจริง.
>
> ตรวจ `SecureConfigStore`: Keystore key ใช้งาน/หาย/invalidated, ciphertext
> tamper, atomic write ที่ถูกขัดจังหวะ, config ใหญ่/เสีย, app backup/transfer,
> reinstall และการจับคู่ใหม่. ไม่มี plaintext fallback หรือ secret ใน log,
> crash report, APK, screenshots, clipboard หรือ MDM policy. ทดสอบด้วย
> debug package บน disposable device; ห้ามใช้ credential ลูกค้า.
>
> ตรวจ DPC/lock task: `isLockTaskPermitted()` ต้องเป็นจริงและ OS ต้องอยู่ใน
> `LOCK_TASK_MODE_LOCKED` ก่อน guest. ทดสอบ Home, Back/predictive back,
> recents, notification shade, gestures, USB keyboard, power/menu,
> external app/browser, crash, boot, remote exit และ IT recovery. Fullscreen
> หรือ screen pinning ไม่ถือว่าผ่าน. หากยังไม่มีรุ่นจอ/MDM ให้ตรวจ source
> เท่าที่ทำได้และบันทึก PENDING HARDWARE.
>
> ตรวจ release: package ID, min/target SDK, debug flag, backup/cleartext,
> versionCode, signing identity, SHA-256, private distribution, update,
> failed update, rollback และ developer verification ตามช่องทางที่เลือก.
> คำสั่ง release ที่ไม่มี key ต้อง fail closed. ห้ามใช้ Windows installer
> route `10.147` สำหรับ APK. ไม่มีการ sign, upload, enroll หรือ deploy
> โดย prompt นี้.
>
> ตรวจ server ด้วยข้อมูลสังเคราะห์: device credential แยกรายจอ, branch
> binding, revocation, PIN lockout, tenant/RLS, URL rotation, proposal
> idempotency, POS acceptance ด้วย cashier PIN + permission, KDS, payment,
> receipt. DB suites รันเฉพาะ restored throwaway DB หลังยืนยัน host/name;
> ถ้าไม่มีฐานให้ระบุว่าไม่ได้รัน. ถ้าแก้ Web route/layout/CSS ให้เปิด route
> ใน browser ที่ desktop และ mobile ตาม `AGENTS.md`.
>
> ก่อนจบให้ส่ง defect ledger (severity, root cause, test ก่อนแก้,
> ไฟล์ที่แก้, retest, remaining risk), คำสั่งทดสอบ/exit code จริง,
> test counts, device/build/MDM matrix, redacted evidence และ
> Go/No-Go พร้อมเหตุผล. หากยังมี P0/P1 ที่แก้ได้ ให้ทำต่อ. หากต้องรอ
> hardware, signing owner หรือฐาน restore ให้ระบุงานที่ทำได้ต่อทันที
> และรายการหลักฐานที่ยังขาด. อย่าอ้างว่า instrumentation test หรือ
> field test ผ่านเมื่อเพียง build APK ได้.

## วงจรทำงานสำหรับ reviewer

| รอบ | การกระทำ | หลักฐานที่ต้องเห็น |
| --- | --- | --- |
| 0. Baseline | บันทึก branch, git status, SDK/JDK/Gradle, URL contract และรัน JVM tests/lint/build เดิม | คำสั่ง, exit code, XML test count, lint report; แยก pre-existing changes |
| 1. Reproduce | เลือก failure path หนึ่งรายการ, เขียน regression test หรือบันทึกอาการบนอุปกรณ์ | ก่อนแก้ test fail ด้วยเหตุที่ตั้งใจ ไม่ใช่ build/tool failure |
| 2. Fix | แก้ source ที่เป็นเจ้าของกฎ, เพิ่ม input validation หรือ state guard | diff เล็ก, ไม่เพิ่ม business logic ใน Android, ไม่มี secret |
| 3. Narrow retest | รัน test ที่ fail และ case ข้างเคียง | test ผ่านจริง, ไม่มีการแอบ skip |
| 4. Broad retest | รัน JVM suite, lint, debug APK, Android test APK; Web/desktop suites เมื่อแตะ contract | รายงาน exit code, count, warning และ suite ที่ไม่ได้รัน |
| 5. Device retest | disposable device → target kiosk + MDM/DPC → restored DB/POS/KDS/receipt | device/firmware, policy revision, redacted network/video/DB evidence |
| 6. Review | ตรวจ diff, docs, release/no-go gate และสิ่งที่ไม่ได้ตรวจ | reviewer sign-off; หากพบ defect ให้กลับรอบ 1 |

## Matrix จุดตรวจ source และ test

| เส้นทาง | จุดที่ต้องตรวจ | กรณีทดสอบขั้นต่ำ |
| --- | --- | --- |
| URL และ setup | `KioskUrlPolicy`, origin/path, credential shape, status → bind → public menu, การยืนยันสาขาก่อน save | URL ผิดสาขา, redirect, query/fragment/userinfo, menu/status ชื่อผิด, callback มาหลัง cancel |
| API | `KioskDeviceApi`, timeout/size limit, no redirect, no raw error, HTTP mapping | 401, 409, 410, 423, 429, Redis 503, 5xx, malformed JSON, TLS, cleartext rejection |
| Secure storage | `SecureConfigStore`, AES-GCM, Keystore, `AtomicFile`, noBackup/manifest | read/write, tamper, interrupted write, missing key, corrupt/oversize, restore/reinstall |
| Guest state | `KioskSession`, `KioskActivity`, heartbeat, resume, page-load state | cart คงอยู่หลัง heartbeat/เน็ตหลุด, revocation ปิด guest, initial load retry, failure หลัง READY ต้องให้ staff ตรวจ POS |
| WebView | `GuestNavigationPolicy`, WebViewClient/ChromeClient, WebSettings | top-level exact URL, subresource, redirects, TLS cancel, file/content/intent, popup/download, no JS bridge/header |
| Maintenance | server `verifyPin`, PIN revision, two-minute window, background lock | ผิด/ถูก/lock/offline, timeout ระหว่าง setup, late response, return guest ล้าง cart หลังเตือน |
| OS | Manifest, DPC policy, lock-task gate, back gesture | unmanaged device เห็น Recovery, managed device เข้า lock task จริง, exit/reboot/IT recovery |
| Release | Gradle config, signing env, package/version, private distribution | unsigned release task fail, signed artifact verify, upgrade/rollback same identity |
| Backend | Web route/service/migrations and POS caller | tenant/branch isolation, multiple devices, proposal idempotency, POS PIN/RBAC, KDS/payment/receipt |

## คำสั่งตรวจซ้ำจาก repository root (PowerShell)

ใช้ JDK/SDK ที่ติดตั้งในเครื่องทดสอบ; ตัวอย่าง path นี้เป็นเครื่องพัฒนา
ปัจจุบัน ไม่ใช่ข้อกำหนดให้ทุกเครื่องใช้ path เดียวกัน. อย่าใส่ค่า secret
ในคำสั่งหรือผล log.

```powershell
$env:JAVA_HOME = 'C:\Program Files\Android\Android Studio\jbr'
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
& .\apps\mobile\android\gradlew.bat -p .\apps\kiosk-android :app:testDebugUnitTest
& .\apps\mobile\android\gradlew.bat -p .\apps\kiosk-android :app:lintDebug :app:assembleDebug :app:assembleDebugAndroidTest
& "$env:ANDROID_HOME\platform-tools\adb.exe" devices
git diff --check
```

ถ้ามี disposable device ที่เลือกแล้ว จึงรัน
`& .\apps\mobile\android\gradlew.bat -p .\apps\kiosk-android :app:connectedDebugAndroidTest`
และทดสอบ MDM/POS/KDS/receipt ตาม runbook. `assembleDebugAndroidTest`
แปลว่า **คอมไพล์ test APK** ไม่ใช่รัน instrumentation test.

Release-negative check ต้องล้างตัวแปร signing **เฉพาะ process ที่รันคำสั่ง**
แล้วสั่ง `:app:assembleRelease` และ `:app:packageRelease`; ทั้งสองต้อง fail
ด้วยข้อความว่า signing environment ไม่ครบ. ห้ามพิมพ์ค่าตัวแปรลง log.
การตรวจ signed release จริงต้องผ่าน signing owner และ approval แยก.

## ผล recheck รอบ source วันที่ 30 พ.ย. 2026

พบ heartbeat path ที่ `coverWhileChecking=false` แต่ตก `else` ทำลาย guest
WebView ทุก 15 วินาที. เพิ่ม regression test ให้ล้มก่อนแก้แล้วแก้การตัดสิน
presentation; test เดิมผ่านหลังแก้. แยกหน้าเว็บที่โหลดล้มเหลวก่อน READY
ออกจาก failure หลังอาจมีคำขอ: กรณีแรก revalidate แล้ว reload ได้,
กรณีหลังไม่ reload อัตโนมัติและต้องผ่าน PIN ดูแลจอ/ตรวจ POS.
แก้ `AtomicFile.openRead()` ให้กู้ incomplete write ได้และจำกัดขนาด
ciphertext; เพิ่ม test บนอุปกรณ์สำหรับ roundtrip/tamper/interrupted write.
ล็อก maintenance เมื่อ Activity ออกจาก foreground และปฏิเสธการส่ง credential
ผ่าน HTTP ใน native transport. ตรวจจำนวน tests และผล broad retest ใน
[source README](../../apps/kiosk-android/README.md) หลังรันจริง.

| ความรุนแรง | สิ่งที่พบและแก้ | หลักฐาน source test | ยังต้องพิสูจน์ |
| --- | --- | --- | --- |
| P1 | heartbeat ทำลาย WebView/cart ทุก 15 วินาที; แยกการคง guest ออกจากการแสดง panel | `heartbeatKeepsCustomerRendererAndCartVisible` ล้มก่อนแก้, ผ่านหลังแก้ | จอจริงและคำขอที่กำลังกรอก |
| P1 | recheck สำเร็จเคยเปิดหน้า error/blank และการ reload หลัง READY อาจทำให้ผลส่งคำขอไม่ชัด; เพิ่ม page state และบังคับ staff review | `failedPageNeedsDifferentRecoveryBeforeAndAfterCustomerUse` ผ่าน | WebView/เครือข่ายบนจอจริง |
| P1 | background ระหว่าง pairing/PIN/maintenance คงหน้าสำคัญไว้; ล็อกเมื่อออก foreground โดยไม่ล้าง guest ระหว่าง heartbeat | `maintenancePrivilegeLocksWhenAppLeavesForeground` ล้มก่อนแก้, ผ่านหลังแก้ | lifecycle บนจอจริง |
| P2 | resource path `//admin` ผ่านตัวกรอง; normalize slash และ path ก่อนตรวจ staff routes | `resourcesCannotLeaveOriginOrReachStaffRoutes` ล้มก่อนแก้, ผ่านหลังแก้ | redirect/subresource network trace |
| P2 | config read ข้าม interrupted atomic write; ใช้ `openRead()` ก่อนและจำกัดขนาด | Android instrumentation test คอมไพล์เท่านั้น | รัน test บน disposable device |
| P2 | native transport อาจส่ง credential ผ่าน HTTP หากถูกเรียกผิด; ปฏิเสธก่อนเชื่อมต่อ | `nativeTransportCannotSendCredentialOverCleartext` ผ่าน | network trace บนจอจริง |
| P1 | SSL error ของรูป/resource ย่อยเคยปิดทั้ง guest แม้ตะกร้ายังใช้งานได้; cancel resource ที่ผิดใบรับรองเสมอ และ cover เฉพาะ main document/URL ไม่ทราบ | `failedImageCertificateDoesNotLockWorkingGuest` ผ่าน; [Android WebViewClient](https://developer.android.com/reference/android/webkit/WebViewClient) ระบุ callback เกิดกับ resource ได้ | ทดสอบภาพเสียและ main TLS บน WebView รุ่นเป้าหมาย |
| P2 | ตัวกรอง WebView เคยยอม API สำหรับพนักงานที่อยู่ origin เดียวกัน; อนุญาตเฉพาะ public kiosk API ของ token ที่ผูกไว้ | `resourcesCannotLeaveOriginOrReachStaffRoutes` ล้มก่อนแก้, ผ่านหลังแก้ | network trace และ backend authorization บนเครื่องจริง |
| P2 | `:app:build` แบบรวมเคยผ่านโดยไม่มี release signing แม้มี release variant ใน task graph; ตรวจ graph จริงก่อน execute | `:app:build` ไม่มี signing env exit 0 ก่อนแก้, exit 1 หลังแก้; `assembleDebug` exit 0 | signed release ผ่าน signing owner ยังไม่ได้ทดสอบ |
| P1 source แก้แล้ว, hardware ค้าง | process death/reboot ระหว่าง Web proposal ทำ retry key ใน memory หาย; Android cold start เคยเปิด session ใหม่ | เพิ่ม startup review gate, operator acknowledgement และ server PIN ก่อน WebView; `savedConfigRequiresReviewAfterEveryColdStart`/`discardingReadyGuestNeedsNewPosReview` ผ่าน | [prompt และผล source](android-kiosk-process-recovery-prompt-th.md); ต้องทดสอบ kill/reboot/renderer crash บนจอจริงและ POS audit ก่อน Go |

ผลรอบล่าสุดที่รันจริง: JVM tests **19/19**, ไม่ fail/skip; `lintDebug`
รายงาน **No issues found**; `assembleDebug` และ `assembleDebugAndroidTest`
exit 0. shared Web pure contract filter `restaurant-kiosk` ผ่าน **34/34**
(8 ไฟล์, exit 0; ไม่ใช่ DB suite). `packageRelease` และ generic `build` โดยไม่มี signing env จบด้วย exit 1 และข้อความ
`Android Kiosk release signing environment is incomplete` ตามที่ตั้งใจ.
`connectedDebugAndroidTest` ไม่ได้รันเพราะ `adb devices` ไม่พบอุปกรณ์.

**ยังต้องพิสูจน์:** instrumentation test, WebView/touch/lock task บนจอและ
firmware ที่เลือก, network trace ของ redirect/`Referer`, signed release,
MDM install/update/recovery, restored-DB/RLS, POS/KDS/payment/receipt.
ไม่มีรุ่นจอ/MDM ในงานนี้ จึงคง No-Go.

อ้างอิง Android: [Lock task mode](https://developer.android.com/work/dpc/dedicated-devices/lock-task-mode),
[WebViewClient redirects และ thread](https://developer.android.com/reference/android/webkit/WebViewClient),
[Keystore](https://developer.android.com/privacy-and-security/keystore),
[app signing](https://developer.android.com/studio/publish/app-signing).
