# แผนติดตั้ง BMS Android Kiosk สำหรับจอสั่งอาหาร

สถานะ: **มี source Android shell และ debug build สำหรับพัฒนา; ยังไม่มี signed release,
รุ่นจอ/MDM ที่เลือก หรือช่องทางติดตั้งใช้งานจริง** · 1 ธ.ค. 2026

เอกสารใช้งานร่วมกัน: [prompt พัฒนา Android](android-kiosk-implementation-prompt-th.md) ·
[prompt recheck และผล source audit](android-kiosk-recheck-prompt-th.md) ·
[runbook ติดตั้ง/กู้คืน](android-kiosk-install-runbook-th.md) ·
[pilot gate](restaurant-kiosk-pilot-checklist.md). แผนนี้เป็นข้อเสนอ ไม่ใช่คำสั่ง deploy.

## เป้าหมายและขอบเขต

ติดตั้งจอ Android สำหรับลูกค้าสั่งอาหารที่สาขาเดียวก่อน แล้วขยายเมื่อผ่านหลักฐานจริง.
ใช้หน้า `/kiosk/[token]` และ backend คำขอ Kiosk ที่มีอยู่: ลูกค้าส่งข้อเสนอ,
พนักงานรับเข้าบิลด้วยเครื่อง POS, PIN และสิทธิ์เดิม, จากนั้น POS รับเงินและออกใบเสร็จ.
แอป Android ใช้ UI native สำหรับร้านอาหาร และ WebView สำหรับ food/beverage retail;
ทั้งคู่จับคู่เครื่อง เก็บ credential และกู้หน้าจอโดยไม่ถือกฎธุรกิจ;
ไม่คำนวณราคา ไม่ถือกฎสต็อก ไม่รับเงิน ไม่พิมพ์ใบเสร็จขาย และไม่ใช้ POS device token.
หน้าดูแลจอมีการตั้งค่า LAN ESC/POS และใบทดสอบสังเคราะห์แล้ว แต่ยังไม่มีงานพิมพ์
ใบเสร็จจากบิลจริงหรือการเชื่อมผู้ให้บริการ QR รายบิล.
แยก source เป็น `apps/kiosk-android/` จาก `apps/mobile/` ซึ่งเป็น POS พนักงาน.

สิ่งที่ลงมือแล้ว: [Android source](../../apps/kiosk-android/README.md) มี setup,
API client, Keystore storage, WebView policy ของ retail, native restaurant guest,
PIN/recovery และ lock-task gate. หลังรวมงาน printer กับ native guest,
JVM tests 32/32, lint, debug APK และ Android test APK build ผ่านบนเครื่องพัฒนา.
source เพิ่ม review gate หลังจับคู่หรือ cold start: พนักงานต้องตรวจ POS,
ยืนยันด้วยคนและผ่าน PIN ดูแลจอที่ server ตรวจใหม่ก่อนเปิด guest. ยังไม่ได้
พิสูจน์ขั้นตอนนี้บนจอ/MDM จริง.
งาน native guest เดิมผ่าน instrumentation 9/9 บน emulator แยกแล้ว แต่โค้ดที่รวม
printer ยังไม่ได้รันบน emulator หรืออุปกรณ์จริงในรอบนี้. ยังไม่มี MDM เป้าหมาย,
signed artifact หรือ end-to-end test บนจอจริง; **No-Go** สำหรับลูกค้า.

เส้นทางข้อมูลที่ต้องคงไว้:

```text
Android guest native (restaurant) / WebView (retail) → GET menu / POST proposal ผ่าน public kiosk URL
                    → พนักงานตรวจและ accept ใน POS ด้วย cashier PIN + permission
                    → check / KDS / payment / receipt โดยบริการ Web/POS เดิม
Android maintenance → status / bind / verifyPin ด้วย per-device credential; LAN printer test เท่านั้น
MDM/DPC             → enroll / install / lock task / update / recovery ของ OS
```

จอไม่มีสิทธิ์ยืนยันราคา, ตัดสต็อก, รับเงิน หรือเปลี่ยนสถานะคำขอโดยลำพัง.
การแยกหน้าที่นี้ต้องอยู่ใน architecture review และ automated tests.

ฐาน backend ปัจจุบันคือหน้า Web Kiosk ที่มี browser fixture หลายขนาด, ตาราง
`bms_restaurant_kiosk_devices` (`10.146`, `10.150`), URL สาขา, maintenance PIN,
และ endpoint `GET/POST /api/bms/restaurant-kiosk-device`. ยังไม่ได้พิสูจน์บนจอ
Android จริง, ฐาน restore, KDS, เครื่องพิมพ์ หรือการชำระจริง. สถานะยัง **No-Go**
ตาม [pilot checklist](restaurant-kiosk-pilot-checklist.md).

## เลือกเครื่องและวิธีล็อกก่อนเขียนแอป

1. เลือก Android kiosk รุ่นเป้าหมายหนึ่งรุ่น บันทึกผู้ผลิต, OS/API level,
   ขนาดและแนวจอ, touch, คีย์บอร์ดไทย/อังกฤษ, Chrome/Google services,
   การจัดการ certificate, Wi-Fi/LAN, การเปิดหลังไฟดับ และช่องทางอัปเดต.
2. ให้ IT ระบุ MDM/DPC หรือระบบจัดการเครื่องของผู้ผลิต. บนเครื่องที่รองรับ
   Android Enterprise ให้ลงทะเบียนเป็น **fully managed dedicated device**
   และกำหนดแอป Kiosk เป็นแอปที่ล็อกไว้. การเปิดเต็มจอหรือ screen pinning
   อย่างเดียวไม่ใช่การล็อกเครื่องสำหรับลูกค้า.
3. หากเครื่องมี Chrome และ Android Enterprise/MDM พร้อม อาจทดลอง Web Kiosk
   ใน managed web app เพื่อทดสอบ touch, คีย์บอร์ด, เครือข่าย และความละเอียด.
   ขั้นนี้ยังไม่มีการผูก credential/PIN และเพิกถอนเป็นรายเครื่องแบบ native shell;
   ใช้ URL ทดสอบและมีพนักงานกำกับ ไม่ถือว่าเป็นการปล่อย Android Kiosk.
4. หากเป็น AOSP หรือเครื่องไม่มี Google services ให้ตรวจความสามารถของ
   OEM MDM/DPC และทางติดตั้ง signed APK จริงก่อนเลือกสถาปัตยกรรม. ห้ามสมมติ
   ว่า Android Management API หรือ managed web app ใช้ได้กับเครื่องทุกรุ่น.

อ้างอิงแพลตฟอร์ม: [Android lock task mode](https://developer.android.com/work/dpc/dedicated-devices/lock-task-mode),
[dedicated device policy และ web app](https://developers.google.com/android/management/policies/dedicated-devices),
[การลงทะเบียนเครื่อง](https://developers.google.com/android/management/provision-device).

## งานพัฒนา Android app

| ลำดับ | งานและผลส่งมอบ | เกณฑ์ยอมรับ |
| --- | --- | --- |
| A | สร้างแอป Android แยก มีหน้า setup, ตรวจเครื่อง, maintenance PIN และ recovery แบบ native; หน้า guest เป็น WebView | APK ไม่มี URL/token/PIN ของร้านฝังอยู่; ไม่เรียก service ขายหรือ POS API |
| B | รับ URL สาขาและ one-time kiosk credential จาก IT; ตรวจรูป URL/HTTPS และเรียก `status` → `bind` → public menu; แสดงชื่อร้าน/สาขาที่ server ส่งกลับให้คนติดตั้งยืนยันก่อนบันทึก | URL กับ credential ผิดสาขาหรือถูกหมุนแล้วบันทึกไม่ได้; token ไม่อยู่ใน log หรือ screenshot |
| C | เข้ารหัส credential ด้วยกุญแจใน Android Keystore และเขียนคู่ URL/credential อย่างเป็นชุดเดียว; แยกข้อมูล guest จากข้อมูลตั้งค่า | อ่านไม่ได้หรือกุญแจหายให้เปิด recovery โดยไม่ลบข้อมูลเดิม; ไม่ fallback เป็น plaintext; ถอนติดตั้งแล้วต้องออก credential ใหม่ |
| D | จำกัด WebView ให้นำทางได้เฉพาะ URL Kiosk ที่ผูกไว้; ปิด popup, download, file/content access, external intent และ native JS bridge ใน guest; คง TLS validation ปกติ | ลูกค้าไป `/pos`, หลังบ้าน, เว็บภายนอกหรือแอปอื่นผ่าน WebView ไม่ได้; SSL error ไม่ถูกข้าม; ตรวจ network trace ว่า URL token ไม่หลุดใน `Referer` ของรูปภายนอก |
| E | ตรวจ credential, PIN revision และ URL binding เมื่อเริ่มแอป/กลับจาก background และตามรอบที่กำหนด; แยก transient network จาก revoke/rotate | เครือข่ายล้มชั่วคราวไม่ล้างตะกร้าหรือส่งคำขอซ้ำเอง; revoke/rotate ปิด guest; callback ที่มาช้าไม่เปิด guest ทับหน้า PIN/recovery |
| F | PIN ดูแลจอเรียก backend `verifyPin`; ปลดล็อกเฉพาะตั้งค่าในเวลาสั้น; ออกจากตั้งค่าแล้วสร้าง guest session ใหม่ | PIN ไม่ให้สิทธิ์รับคำขอ, ขายหรือรับเงิน; offline ตรวจ PIN ไม่ได้; ลูกค้าถัดไปไม่เห็นตะกร้า/สถานะเดิม |
| G | ตั้งค่า device policy ให้เปิดแอปหลัง boot, เข้า lock task, ควบคุม status/navigation bar และทางออกสำหรับ IT | reboot/ไฟดับกลับสู่หน้าจอปลอดภัย; ลูกค้าออกด้วย Home, Back, gesture, notification shade หรือ USB keyboard ไม่ได้; IT กู้เครื่องได้ตาม runbook |

### แบ่งงานเป็น change ที่ตรวจรับได้

1. **สำรวจและตัดสินอุปกรณ์:** สร้าง device matrix, ถ่ายผลทดสอบจริงของ OS,
   WebView, touch, network, MDM และวิธีกู้เครื่อง. ผลคือเลือก track A
   (Android Enterprise + managed Play) หรือ B (AOSP + OEM DPC), พร้อม
   owner ของ key/release. ไม่มีการตั้ง `minSdk` จากการคาดเดา.
2. **Contract และ state machine:** เขียนตารางสถานะ Setup/Guest/Maintenance/
   Recovery และ transition ต่อ HTTP code, network failure, PIN revision,
   revoke/rotation, resume/reboot. ทำ API client กับ fake-server tests;
   ตรวจ service และ migration เดิมก่อนเปลี่ยน backend. ถ้าพบช่องโหว่ใน
   public Kiosk ให้แก้ที่ Web service/route ด้วย tenant/RBAC/idempotency
   contract เดิมและ update docs ใน change เดียวกัน.
3. **Secure shell:** ทำ URL validation, native setup confirmation,
   Keystore encryption, atomic config, guest WebView isolation, lifecycle
   revalidation, maintenance PIN และ recovery. ให้ CI ตรวจ no secret ใน
   APK/log; instrumentation ทดสอบ TLS, redirect, deep link และ race.
4. **Device policy และ release:** ตั้ง private distribution, DPC allowlist,
   boot launch, lock task, policy revision, signed build manifest,
   staged update และ rollback. ทดสอบบนรุ่น/firmware ที่ระบุ; policy export
   ต้องลบ secret. APK ที่แค่เปิด fullscreen ไม่ผ่านขั้นนี้.
5. **End-to-end pilot:** ทดสอบด้วย synthetic data บน restored DB และจอจริง
   จาก proposal → POS accept → KDS → settlement/receipt พร้อมกรณีซ้ำ,
   offline, Redis ล้ม, revoke จอเดียว, rotate URL, PIN เปลี่ยน, ไฟดับ.
   เก็บหลักฐาน redacted ใน checklist แล้วจึงตัดสิน Go/No-Go.

ทุก change ควรมี code review, test evidence และ rollback note ของตนเอง.
ไม่ผูกการอนุมัติทั้งงานเข้ากับ test suite ชุดเดียว.

### สิ่งที่ต้องออกแบบให้ชัดก่อน merge

| หัวข้อ | คำตอบที่ต้องบันทึก |
| --- | --- |
| ระยะ recheck และสถานะ offline | ค่าจริงกับเหตุผลด้านโหลด/ความเสี่ยง; revoke มีผลเมื่อใด; cart ที่ยังไม่ส่งอยู่ที่ไหน |
| WebView navigation | top-level URL/redirect/resource ที่อนุญาตจริง; POST และ subframe ไม่ถูก `shouldOverrideUrlLoading` ครบทุกกรณี |
| ข้อมูล guest | การล้าง cookie/storage เมื่อเปลี่ยนลูกค้า, maintenance, URL และ recovery โดยไม่ลบ proposal ฝั่ง server |
| Secret lifecycle | key alias, encryption, key invalidation, backup exclusion, revoke หลังเครื่องหาย/ล้างข้อมูล |
| PIN maintenance | วิธีเปิดที่ลูกค้ากดไม่ถึงหรือใช้ไม่ได้, server verify, timeout, offline denial, audit ที่ server |
| Lock task | DPC allowlist, exit ของ IT, boot/crash recovery, ตรวจว่าไม่ใช่ screen pinning |
| Release | app ID, signing ownership, versionCode, hash/cert fingerprint, MDM policy revision, rollback compatibility |

Android `shouldOverrideUrlLoading` ไม่ครอบคลุมทุก navigation รวมถึง POST และ
`loadUrl()` ที่แอปเริ่มเอง; ต้องใช้หลายชั้นของ WebView policy และ server
authorization ร่วมกัน. ดู [WebViewClient](https://developer.android.com/reference/android/webkit/WebViewClient).

Android Keystore เก็บ key ที่ส่งออกไม่ได้ตาม
[เอกสาร Android](https://developer.android.com/privacy-and-security/keystore).
WebView guest ไม่ควรมี `addJavascriptInterface`; Android ระบุความเสี่ยงของ
[native bridge](https://developer.android.com/privacy-and-security/risks/insecure-webview-native-bridges)
เมื่อหน้าเว็บหรือเนื้อหาที่โหลดถูกโจมตี.

## ช่องทาง build และ install

- กำหนด package ID, minimum Android version, release signing key และผู้ถือ key
  ก่อนสร้าง release. เก็บ key ในระบบจัดการความลับของทีม ไม่ใส่ใน repo/installer.
- เครื่องที่รองรับ Google/Android Enterprise: ใช้ MDM เผยแพร่แอป private
  ผ่าน managed Play และกำหนด dedicated-device policy. เครื่อง AOSP: ใช้
  OEM MDM ที่พิสูจน์ได้ว่าติดตั้ง/อัปเดต signed APK และล็อกเครื่องได้.
- แยกช่องทาง Android Kiosk ออกจาก public Android/iOS POS app และจาก
  `10.147` ซึ่งขณะนี้ตรวจ Authenticode และปล่อยไฟล์ Windows เท่านั้น.
  ไม่เปลี่ยนนามสกุล APK ให้ผ่านเส้นทาง Windows. หากต้องการปุ่มดาวน์โหลดจาก
  BMS ให้ทำ release type, signature/hash verification, RBAC/branch grant,
  migration และ rollout gate ของ Android แยกในงานถัดไป.
- ทดสอบ upgrade และ rollback ด้วย signing identity เดิม. การ reinstall หรือ
  ล้าง app data อาจทำให้ Keystore/config เดิมใช้ไม่ได้: IT ต้องเพิกถอนหรือหมุน
  credential เครื่องนั้น และ provision ใหม่; คำขอที่ส่งถึง POS แล้วไม่ถูกลบ.

## ขั้นตอนติดตั้งหนึ่งเครื่องในสาขา pilot

1. ใช้ staging/ฐาน restore ที่ทิ้งได้ ตรวจ migration `10.144`–`10.156` ตามลำดับ, RLS,
   Redis, HTTPS และเส้นทาง POS ก่อนแตะเครื่องลูกค้า.
2. IT ลงทะเบียน Android เครื่องเป้าหมายใน MDM/DPC และใช้ policy สำหรับ
   dedicated device. ติดตั้ง release ที่ลงนามและตรวจ version/hash จากช่องทาง
   ที่เลือก; ยังไม่เปิดจอให้ลูกค้า.
3. ผู้จัดการที่มี `restaurant.floor.manage` และสิทธิ์สาขา ลงทะเบียน
   Kiosk device ใน `/admin/restaurant-floor`, ตั้ง maintenance PIN และคัดลอก
   credential ที่แสดงครั้งเดียว. เครื่อง POS ที่จับคู่และเปิดกะออก URL สาขา
   ใน `/pos/restaurant` → Kiosk.
4. IT กรอก URL และ credential บน Android. แอปตรวจ backend และแสดงชื่อร้าน/
   สาขาที่ server ยืนยัน; IT เทียบกับสาขาที่ติดตั้งแล้วกดยืนยัน. อย่าเก็บ
   credential ใน MDM policy, APK, รูปถ่ายหรือหลักฐานทดสอบ.
5. ทดสอบสั่งจากจอด้วยข้อมูลสังเคราะห์: ส่งซ้ำ/response หายต้องได้คำขอเดียว;
   POS รับด้วย PIN/permission, ส่งครัว, รับเงิน, ออกใบเสร็จและเลขคิวตาม flow
   ปัจจุบัน. ก่อนคีย์ใหม่หลังเน็ตล้ม ให้ค้นรหัสคำขอใน POS.
6. ทดสอบ PIN ผิด, เปลี่ยน PIN, หมุน URL, เพิกถอนเครื่อง A โดยมีเครื่อง B
   ใช้ URL สาขาเดียวกัน, เน็ตล้ม, Redis 503, HTTP 429/5xx, reboot, sleep/wake,
   ไฟดับ, touch ทุกมุม, คีย์บอร์ดไทย/อังกฤษ และทางหนีจาก kiosk mode.
7. บันทึกผลจริงใน [pilot checklist](restaurant-kiosk-pilot-checklist.md).
   เปิดเฉพาะหนึ่งสาขาและหนึ่งจอพร้อมพนักงานกำกับเมื่อทุก P0 ผ่านและผู้จัดการ
   ลงชื่อรับผล. หากข้อใดไม่มีหลักฐาน ให้คง **No-Go**.

## ลำดับงานและเวลาประเมิน

| ช่วง | ผลส่งมอบ | เวลาประเมินสำหรับทีมที่รู้ BMS |
| --- | --- | --- |
| 0. เลือกเครื่อง/MDM และทดลองเว็บ | device matrix, วิธี enroll/lock/update ที่ทดสอบบนรุ่นจริง | 1–2 วัน |
| 1. ทำ thin Android shell | setup, Keystore, binding, WebView isolation, PIN, recovery | 6–10 วัน |
| 2. ทำ release/install | signed build, MDM policy, upgrade/rollback, คู่มือ IT | 3–5 วัน |
| 3. ตรวจ pilot | native tests, restored-DB/POS/KDS/receipt, touch และ reboot บนเครื่องจริง | 4–8 วัน |

กรอบรวมประมาณ **2–4 สัปดาห์ของงานพัฒนา** และ **อีก 1–2 สัปดาห์ตรวจ pilot**
บวกเวลารอจัดหาเครื่อง/MDM และฐาน restore. เป็นการประเมินจาก source ปัจจุบัน ไม่ใช่
กำหนดส่งหรือเวลาคงเหลือหลังทำ source shell รอบแรก. งาน release registry/download ใน BMS และการรองรับหลายรุ่นจอเพิ่ม
เวลาแยกต่างหาก.

## เงื่อนไขก่อนเริ่มและก่อนเปิดใช้

ก่อนเริ่ม implementation ต้องทราบรุ่นจอ/Android build, มีหรือไม่มี Google
services/Chrome, MDM/DPC ที่ IT ใช้, แนวจอ, ช่องทางติดตั้ง/อัปเดต และผู้ดูแล
signing key. ระหว่างรอข้อมูลเหล่านี้ทำ WebView/Keystore และ fake-server tests
ได้ แต่ยังตัดสินวิธี lock task และ rollout ไม่ได้.

ก่อนเปิดให้ลูกค้าจริงต้องผ่าน restored-DB/RLS/API, การรับข้อเสนอจนถึง
POS settlement/return, MDM lockdown, signed release, upgrade/recovery,
network failure และ USB touch บนรุ่นเป้าหมาย. ผ่าน unit/browser fixture
อย่างเดียวไม่ยกสถานะจาก No-Go.
