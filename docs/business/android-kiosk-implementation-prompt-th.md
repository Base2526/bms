# Prompt สำหรับพัฒนา BMS Android Kiosk

สถานะ: **ข้อกำหนดสำหรับต่อยอด source pilot ใน `apps/kiosk-android/`; debug APK build ได้,
ยังไม่มี signed release หรือ Android Kiosk ที่ติดตั้งใช้งานจริง** · 30 พ.ย. 2026

ใช้ prompt ส่วนนี้เป็น checklist ของ change ถัดไปหลังกรอกข้อมูลเครื่องเป้าหมายด้านล่าง.
Android shell รอบแรกทำแล้วบางส่วน; ตรวจ [README ของ source](../../apps/kiosk-android/README.md)
และ [prompt recheck พร้อมผลตรวจ source](android-kiosk-recheck-prompt-th.md)
ก่อนสั่งงานซ้ำ. อ่าน
[แผนงาน](android-kiosk-install-plan-th.md), [คู่มือติดตั้งและกู้คืน](android-kiosk-install-runbook-th.md)
และ [pilot gate](restaurant-kiosk-pilot-checklist.md) ประกอบ. Prompt นี้ไม่อนุญาตให้
deploy production หรือเปลี่ยนสถานะจาก No-Go ด้วยผล emulator อย่างเดียว.

## ข้อมูลที่เจ้าของงานต้องใส่ใน task

| ข้อมูล | ค่าที่ต้องระบุ |
| --- | --- |
| รุ่นเครื่อง/ผู้ผลิต/firmware | `[MODEL, OEM, BUILD]` |
| Android API level / WebView provider และ version | `[API, WEBVIEW]` |
| มี Google Mobile Services/managed Play หรือเป็น AOSP | `[GMS หรือ AOSP]` |
| MDM/DPC และวิธี enroll ที่ IT ใช้จริง | `[ชื่อ, รุ่น, policy owner]` |
| หน้าจอ/touch/แนว/ความละเอียด | `[นิ้ว, px, portrait หรือ landscape, USB หรือ built-in]` |
| ทางติดตั้ง/อัปเดตและผู้ถือ signing key | `[managed Play หรือ OEM MDM; ทีมผู้ถือ key]` |
| staging origin และสาขาทดลอง | `[host ทดสอบที่ได้รับอนุญาต; synthetic tenant/branch]` |
| เกณฑ์การออกจาก lock task สำหรับ IT | `[MDM remote action หรือ OEM recovery procedure]` |

ถ้าข้อมูลเครื่อง/MDM ยังไม่ครบ ให้ทำส่วนที่ทดสอบแยกได้และติดป้าย
**PENDING HARDWARE** ในผลส่งมอบ. อย่าสมมติว่า policy ของ Android Enterprise ใช้กับ AOSP
หรือว่าแอป fullscreen คือ lock task.

## Prompt ที่คัดลอกไปใช้ได้

> ทำงานใน BMS repository บน branch `codex/android-kiosk-pilot` โดยอ่าน
> `AGENTS.md`, `CLAUDE.md`, `docs/agent-invariants.md` ส่วน Restaurant/POS,
> `docs/business/restaurant-kiosk-pilot-checklist.md`,
> `docs/business/android-kiosk-install-plan-th.md` และ
> `docs/business/android-kiosk-install-runbook-th.md` ก่อนแก้ไข. ตรวจ git status
> และรักษาการแก้ของผู้ใช้อื่น. ห้ามแตะ `.env*`, secret, signing key, ข้อมูลลูกค้า,
> database dump หรือ deploy production.
>
> **วัตถุประสงค์:** สร้าง `apps/kiosk-android/` เป็น Android app สำหรับจอลูกค้า
> สั่งอาหารแบบ assisted pilot. ใช้หน้าเว็บ `/kiosk/[token]` และ API Kiosk ที่มีอยู่.
> Android app เป็น thin shell: จับคู่เครื่อง, เก็บ credential, จำกัด WebView,
> ตรวจสถานะ, PIN ดูแลจอ, ฟื้นตัวจาก failure และทำงานกับ DPC/MDM. ไม่ย้ายกฎ
> ราคา, เมนู, โต๊ะ, stock, คำขอ, POS acceptance, payment, refund, KDS หรือ
> receipt เข้าแอป. ไม่ใช้ `apps/mobile/` ซึ่งเป็น POS พนักงาน และไม่ใช้ POS
> device credential หรือ cashier PIN เพื่อปลดล็อกจอลูกค้า.
>
> **ตรวจ contract ก่อนแก้:** อ่าน `apps/kiosk-desktop/src/device-api.mjs`,
> `url-policy.mjs`, `main.mjs`; `apps/web/app/api/bms/restaurant-kiosk-device/route.ts`,
> `apps/web/lib/bms/restaurantKioskDevices.ts`, public kiosk route/service,
> migrations `10.144`–`10.152` และ tests ของ Kiosk. Endpoint device ปัจจุบันคือ
> `GET /api/bms/restaurant-kiosk-device` สำหรับ status และ `POST` action
> `bind`/`verifyPin`, credential อยู่ใน header `x-kiosk-device-token`.
> `bind` รับ `publicToken` กับ `pinVersion`; public menu อ่านจาก
> `GET /api/bms/restaurant-kiosk/[token]`. อ่าน schema/response จริงก่อนเขียน
> parser; อย่าคัดลอกเพียงตัวอย่างนี้. เก็บคำว่า `Desktop` ในชื่อ service เดิม
> ได้ถ้าเป็นเพียงชื่อ แต่ไม่ fork backend หรือเปลี่ยน business contract โดยไม่จำเป็น.
>
> **โครงแอป:** ระบุ package ID, min/target SDK, Kotlin/Gradle/AndroidX versions
> ที่รองรับรุ่นจริงและบันทึกเหตุผล; ไม่ใช้ dependency ที่หมดการดูแล. แยก
> `Setup`, `Guest`, `Maintenance`, `Recovery` เป็น state ชัดเจน. กำหนด state
> transition และ generation/epoch guard สำหรับ network callback ที่มาช้า.
> สร้าง interface สำหรับ device API, secure store, clock และ WebView host เพื่อ
> test โดยไม่ต้องใช้ production backend. Release build ปิด debug, WebView
> debugging, backup/restore ของ credential และ cleartext traffic; ไม่มีค่า
> URL/credential/PIN ฝังใน source, asset, manifest, MDM policy หรือ crash log.
>
> **Provision:** รับ URL สาขาและ one-time credential จาก IT เท่านั้น. ตรวจ URL
> แบบ canonical: HTTPS, origin allowlist จาก release config ที่ review ได้,
> path `/kiosk/<43-char-token>` เท่านั้น, ไม่มี userinfo/query/fragment,
> ไม่มี redirect ไป origin อื่น; localhost exception เฉพาะ debug build.
> ตรวจรูป credential `bmsk_...` แล้วเรียก public menu, status, bind ตาม
> contract. ต้อง server ยืนยันร้าน/สาขาเดียวกันและแสดงชื่อให้ IT เทียบก่อน
> กดยืนยัน. `NO_PIN`, `PIN_CHANGED`, `WRONG_BRANCH`, `URL_UNAVAILABLE`,
> `REVOKED`, invalid response และ redirect ต้อง fail closed. อย่าบันทึก config
> จนยืนยันครบ. บันทึก URL, credential, PIN revision แบบ atomic หรือ
> recoverable transaction; ถ้าเขียนครึ่งเดียวให้เข้า Recovery.
>
> **Credential:** ใช้ Android Keystore สร้าง key ที่ export ไม่ได้ และ
> authenticated encryption สำหรับ credential/config. ตัดสิน key invalidation,
> backup exclusion, uninstall/reinstall และ recovery โดยทดสอบจริง. ห้าม
> plaintext fallback, external storage, clipboard, implicit Intent, logcat,
> analytics หรือ screenshot ที่เห็น credential. ถอดรหัสไม่ได้ให้ fail closed
> และให้ IT revoke/rotate เครื่องจาก BMS แล้ว provision ใหม่; อย่าลบ
> server-side proposals, orders หรือ audit. Credential ของแต่ละจอต้องแยกกัน
> แม้ใช้ URL สาขาเดียวกัน.
>
> **Guest WebView:** สร้าง guest session ใหม่หลัง setup/maintenance/recovery
> ตามนิยาม lifecycle. จำกัด top-level navigation ตาม URL ที่ผูกไว้และ
> resource policy ที่จำเป็นจริง; ทดสอบทั้ง redirect, target blank, iframe,
> POST, deep link, `intent:`, `file:`, `content:`, `javascript:` และ download.
> ปิด file/content access, universal file URL access, popup/new window,
> external intents, geolocation, camera/mic และ mixed content เว้นแต่มี
> contract ที่พิสูจน์ว่าต้องใช้. ห้าม `addJavascriptInterface` ใน guest.
> SSL error ต้อง cancel เสมอ. อย่าใช้ `shouldOverrideUrlLoading` เพียงจุดเดียว
> เป็น security boundary เพราะ Android ไม่เรียก callback นี้กับทุก navigation.
> ตรวจ CSP, referrer, รูป/ฟอนต์ภายนอก และ network trace ว่า branch token
> ไม่รั่ว. WebView cookie/storage/session แยกจาก native credential; guest
> ไม่มี header `x-kiosk-device-token` และเข้าถึง `/pos`, `/admin`, `/api` ที่
> ต้อง auth, เว็บไซต์อื่น หรือแอปภายนอกไม่ได้.
>
> **สถานะและความล้มเหลว:** ก่อนเปิด guest, เมื่อ resume, หลังเครือข่ายกลับมา
> และตามช่วงที่วัดแล้ว ให้ revalidate status/PIN revision/binding.
> แยก 401 revoke, 409/410 binding/PIN/URL, 423 PIN lock, 429, Redis 503,
> 5xx, timeout, TLS, captive portal และ parse error. Revoke/rotate ต้องปิด
> guest และหยุดรับสัมผัสทันทีเมื่อทราบผล. Failure ชั่วคราวต้องแสดงจอปลอดภัย
> โดยไม่ลบตะกร้าหรือส่ง `submit` อัตโนมัติ. ถ้าผล submit ไม่แน่ชัด ให้
> Web Kiosk คง `idempotencyKey` เดิมและให้พนักงานค้น request code; shell
> ไม่สร้าง retry ของ business action. ทดสอบ race ระหว่าง status response,
> PIN screen, pause/resume, URL rotation และ destroy Activity.
>
> **Maintenance:** เปิดได้ผ่านทางเจ้าหน้าที่ที่ DPC อนุญาตและไม่เปิดช่อง
> escape ให้ลูกค้า; ตรวจ `verifyPin` ที่ server ทุกครั้ง, rate limit/lock
> ตาม server, offline ไม่ปลดล็อก, PIN ไม่ใช่ cashier PIN. Session ดูแลจอ
> หมดอายุเร็ว (ค่าตั้งต้นสองนาทีตาม Desktop pilot) และกลับ Guest แล้ว
> recheck + สร้าง guest ใหม่. แสดงคำเตือนก่อนล้างตะกร้าที่ยังไม่ส่ง.
> ห้ามลบ request ที่ส่งแล้ว. การ reset config ต้องต้องการ PIN ที่ตรวจผ่าน
> และมีขั้น revoke credential ฝั่ง server; กุญแจเสียหรือเครื่องหายใช้
> manager revoke/rotate จากเครื่องอื่น ไม่ใช้ offline bypass.
>
> **OS lockdown:** ให้ MDM/DPC allowlist package และเปิด lock task จริง
> ก่อนให้ลูกค้าใช้. ตรวจ `isLockTaskPermitted()` ก่อน `startLockTask()`;
> ถ้าไม่ permitted หยุดที่ setup/Recovery เพื่อ IT แก้ policy ไม่ตกไปเป็น
> screen pinning. กำหนด boot/reboot, orientation, status/navigation bar,
> notifications, gesture, USB keyboard, power menu, accessibility,
> external browser, app settings, crash restart และ exit/recovery ของ IT
> ตามความสามารถรุ่นจริง. MDM/OEM เป็นเจ้าของ policy; app ห้ามอ้างว่าควบคุม
> OS ได้เอง. ทดสอบทั้ง Google Enterprise/managed Play หรือ AOSP/OEM MDM
> ตามเครื่องที่ระบุใน task เท่านั้น.
>
> **Release/install:** แยก Android channel จาก POS mobile และ private
> Windows installer `10.147`; อย่าส่ง APK ผ่าน Windows Authenticode route.
> สร้าง signed release ผ่านระบบที่ทีมควบคุม signing key โดยไม่ commit key;
> บันทึก package ID, versionCode/versionName, SHA-256 ของไฟล์, certificate
> fingerprint, build provenance, MDM policy revision และ rollback build.
> ทดสอบ update ที่ใช้ signing identity เดิม, failed update, reinstall,
> key invalidation, remote revoke และ rollout 1 จอ → 1 สาขา → หลายจอ.
> หาก BMS-hosted Android release จำเป็น ให้เสนองานแยกที่มี release type,
> signature/hash verification, tenant/branch grant, RBAC, migration,
> tests และเอกสาร; อย่าแอบขยายเส้นทาง Windows.
>
> **Tests:** เริ่มจาก unit tests ของ URL parser, device response mapping,
> secure store failure, state machine/races และ idempotency boundary.
> ทำ Android instrumentation/UI tests กับ local fake server สำหรับ
> redirect/TLS/401/409/410/423/429/503/timeout, WebView escapes,
> process death และ lifecycle. รัน `apps/kiosk-desktop` suite หากแก้ shared
> contract/desktop, Web pure contract suites ที่เกี่ยวข้องหากแก้ backend,
> และ `apps/web` gate เมื่อแตะ Web. หากแก้ route/layout/CSS ให้เปิด desktop
> และ mobile browser ตาม `AGENTS.md`. DB suite ให้รันเฉพาะ restored
> throwaway DB ที่ตรวจ host/name แล้ว; บันทึกว่าไม่ได้รันหากไม่มีฐาน.
> ทดสอบบนจอจริงด้วย touch, reboot, Wi-Fi drop, captive portal, DPC
> lock task, POS acceptance, KDS, payment และ receipt แบบ synthetic data.
> เก็บหลักฐานที่ตัด token/PIN/PII. ห้ามรายงานว่าผ่านหากไม่ได้รันจริง.
>
> **ส่งมอบ:** source/build instructions, test results พร้อมคำสั่งและจำนวน
> ผ่าน/ไม่ผ่าน, device matrix, threat/failure-state table, signed artifact
> manifest (ไม่มี key), MDM policy export ที่ลบ secret, runbook IT, rollback
> และ checklist pilot ที่อัปเดต. ระบุ blocker, ความเสี่ยง, จุดที่ยังไม่มี
> physical evidence และสถานะ No-Go/Go ตามหลักฐานจริง. ห้าม deploy
> production โดยคำสั่งนี้.

## เกณฑ์ตรวจงานขั้นต่ำ

1. ทุกหน้า guest ใช้ public Kiosk contract; native token ไม่ปรากฏใน WebView.
2. เครื่องผิดสาขา, PIN เปลี่ยน, credential ถูก revoke หรือ URL ถูกหมุน เปิด guest ไม่ได้.
3. ความล้มเหลวชั่วคราวไม่สร้างคำขอใหม่และไม่ลบคำขอที่ server รับแล้ว.
4. หลายจอใช้ URL สาขาร่วมกันได้ แต่ credential และการ revoke แยกรายจอ.
5. เครื่องที่ไม่ได้รับ DPC allowlist ไม่เข้าสู่โหมดลูกค้า และมีทางกู้โดย IT.
6. หลักฐานจริงครอบคลุม install, update, rollback, lock task, touch, POS/KDS/receipt.

อ้างอิงแพลตฟอร์ม: [Lock task](https://developer.android.com/work/dpc/dedicated-devices/lock-task-mode),
[Android Keystore](https://developer.android.com/privacy-and-security/keystore),
[WebViewClient และ SSL errors](https://developer.android.com/reference/android/webkit/WebViewClient),
[app signing](https://developer.android.com/studio/publish/app-signing).
