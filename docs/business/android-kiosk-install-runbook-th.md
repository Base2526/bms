# Runbook ติดตั้งและกู้คืน BMS Android Kiosk

สถานะ QR self-checkout: migration `10.156` เพิ่มเพียงการผูก assisted
idempotency key กับรายการและค่า QR สาขาที่ปิดไว้ ไม่มีขั้นตอนเปิด QR ให้
ลูกค้าใช้จริง ยังไม่มี provider/sandbox, ฐาน restore ที่ทิ้งได้ หรือรุ่น
Android/printer สำหรับตรวจรับ จึงต้องใช้ flow พนักงานรับเงินใน POS ตามคู่มือ
หลังอัปเดตแอป ให้เก็บคำขอที่ผลส่งไม่แน่ใจไว้ตามเดิม; body รุ่นเก่าที่บันทึก
ไว้ใช้ retry ด้วย key เดิมได้. หน้าสถานะลูกค้าอ่านได้ 24 ชั่วโมงหลังส่ง;
กรณีเก่ากว่านั้นให้พนักงานค้นจากรหัสคำขอใน POS ก่อนเริ่มรายการใหม่.

ขั้นตอนปฏิบัติงานของผู้จัดการและพนักงาน ตั้งแต่ลงทะเบียนเครื่อง/ตั้ง PIN
จนถึงรับคำขอ POS ใบเสร็จ เลขคิว และรายงาน อยู่ใน
[คู่มือ Android Restaurant Kiosk](android-kiosk-operator-guide-th.md).
หน้า `/learn/kiosk` มีบทเรียนไทย/อังกฤษ 8 บทและ Flow 11 จุดสำหรับซ้อม
ลำดับเดียวกัน; ขณะนี้มี transcript และเสียงจากอุปกรณ์เมื่อรองรับ ยังไม่มี
ไฟล์เสียง Google AI Studio ที่เผยแพร่หรือไฟล์ Word/PDF Kiosk ให้ดาวน์โหลด.

สถานะ: **ร่างขั้นตอนสำหรับ pilot; มี debug APK สำหรับพัฒนา แต่ยังไม่มี signed
release, MDM policy หรือเครื่อง Android ที่ผ่านการตรวจรับ** · 1 ธ.ค. 2026

เอกสารนี้ใช้เมื่อพัฒนาและตรวจรับแอปตาม
[implementation contract](android-kiosk-implementation-prompt-th.md) และ
[source README](../../apps/kiosk-android/README.md) ครบแล้วเท่านั้น.
ห้ามใช้ debug APK เป็นหลักฐานว่า Android Kiosk พร้อมติดตั้ง. เป้าหมายคือจอ
ลูกค้าสั่งอาหาร: ลูกค้าส่งคำขอ, พนักงานตรวจและรับใน POS, POS ชำระและพิมพ์
ใบเสร็จ. Android shell ไม่มี cashier PIN, POS device token หรือ payment key.

## ทางเลือก food_beverage รับที่เคาน์เตอร์ (10.154, assisted source pilot)

สำหรับร้าน `food_beverage` ใช้ URL `/retail-kiosk/[token]` และเครื่องจากหน้า
หลังบ้าน **จอ Kiosk** ของสาขาเดียวกัน ไม่ใช้ URL/credential ของ restaurant.
ผู้จัดการที่มี `retail.kiosk.manage` เปิด URL ลงทะเบียนเครื่อง ตั้ง PIN ดูแลจอ
และเลือก SKU ที่ให้แสดงเป็นรายสาขา. Android shell เลือก endpoint
`/api/bms/retail-kiosk-device` จาก URL ที่ตรวจรูปแบบแล้ว; server ยืนยัน
ชนิดร้าน สาขา และ credential. ลูกค้าส่งได้เฉพาะคำขอ TAKEAWAY; พนักงานเปิด
inbox ใน `/pos` ตรวจรหัส/สินค้า/ราคา/สต็อกด้วย PIN พนักงานและ `pos.sell`,
รับเงินสดและขายผ่าน POS เท่านั้น. จอไม่มีโต๊ะ ครัว KDS ชำระเงินหรือใบเสร็จ.

หลัง restart/process death/renderer crash หรือผลส่งคำขอไม่แน่ชัด ให้หยุด
หน้าลูกค้า ตรวจรหัสล่าสุด/คำขอค้างใน POS สาขา แล้วผ่าน recovery gate และ
PIN ดูแลจอที่ server ตรวจใหม่ก่อนเปิดจออีกครั้ง. ห้ามกดส่งใหม่ด้วย key ใหม่
เพื่อแก้ความไม่แน่ชัด. หาก URL ถูกหมุน/เพิกถอน, PIN เปลี่ยน, branch ปิด,
หรือ server/Redis/เครือข่ายไม่พร้อม ให้คงจอปิดและให้ผู้จัดการแก้ต้นเหตุ.
ดูเกณฑ์ลงชื่อใน [food/beverage pilot checklist](retail-kiosk-pilot-checklist.md).
**ยังไม่มีรุ่นจอ/MDM ที่ผ่านการเลือก จึงเป็น PENDING HARDWARE / No-Go**.

## 0. บันทึกข้อมูลก่อนทำงาน

ให้ IT เปิด change record ที่มีข้อมูลต่อไปนี้โดย **ไม่แนบ URL เต็ม, credential,
PIN, screenshot ที่เห็น secret หรือข้อมูลลูกค้า**.

| รายการ | บันทึก |
| --- | --- |
| สภาพแวดล้อม | staging/restored DB หรือ production pilot ที่ได้รับอนุญาต |
| สาขาและรหัสจอในทะเบียน | ชื่อสาขาที่ไม่เป็นความลับ, asset ID, device record ID |
| Hardware | OEM, รุ่น, serial ในทะเบียน IT, Android build/API, WebView provider/version |
| จอ/อินพุต | resolution, แนว, touch controller, keyboard, network adapter |
| การจัดการ | MDM/DPC, enrollment mode, policy ID/revision, ผู้อนุมัติ |
| แอป | package ID, versionCode/versionName, artifact SHA-256, signing certificate fingerprint |
| เครือข่าย | DNS, HTTPS endpoint, proxy/captive portal, certificate policy, NTP |
| Rollback | รุ่นก่อนหน้าที่ signed ด้วย identity ที่อัปเดตได้, ผู้ดูแลเครื่อง |
| หลักฐาน | test case, เวลา, ผล, redacted log/clip, ผู้ลงชื่อรับผล |

เก็บ public Kiosk URL และ one-time device credential ผ่านช่องทางลับของทีม
ติดตั้งเท่านั้น. อย่าใส่ใน MDM managed configuration ถ้า policy export, fleet
admin หรือ support log อ่านได้. URL สาขาเป็น bearer public token แม้ไม่ใช่
device credential; ปิดบังทั้งสองค่าในหลักฐาน.

### เครื่องพิมพ์ LAN ใน source pilot

หลังพนักงานตรวจคำขอใน POS และผ่าน PIN ดูแลจอที่ server ยืนยันแล้ว ให้เข้า
**ดูแลจอ → ตั้งค่าเครื่องพิมพ์ใบเสร็จ**. ใช้ค้นหาเฉพาะเครื่องที่ประกาศ
`_pdl-datastream._tcp.` หรือกรอก IPv4 ภายในและพอร์ต TCP เอง (ปกติ 9100),
เลือก 58/80 มม. แล้วกดตรวจการเชื่อมต่อและบันทึก. เครื่องต้องตอบสถานะ
ESC/POS `DLE EOT` สำหรับ online, cover และ paper; แค่เปิด TCP ได้ไม่ถือว่า
พร้อมพิมพ์. กดพิมพ์ใบทดสอบที่ระบุว่า **ไม่ใช่ใบเสร็จรับเงิน** และตรวจ
ภาษาไทย/QR/กระดาษจริง. การจับคู่จอใหม่ล้างค่าปรินเตอร์เดิม.

ฟังก์ชันนี้ยังไม่พิมพ์ใบเสร็จจากบิลที่ชำระจริง และไม่รองรับ USB, Bluetooth
หรือเครื่องพิมพ์ในตัวจอโดยไม่มี SDK รุ่นเป้าหมาย. หากผลส่งใบทดสอบไม่แน่ชัด
ให้ตรวจกระดาษก่อนพิมพ์ซ้ำ; ห้ามใช้ผลส่งข้อมูลเป็นหลักฐานว่าใบพิมพ์ออกแล้ว.
หลัง migration `10.155` คำขอใหม่จากหน้าร้านอาหาร native จะส่ง credential ของ
เครื่องผ่าน HTTPS เฉพาะตอนส่งคำขอ; server เก็บเพียง device record ID ที่ตรวจ
tenant/สาขาแล้วใน Trace. คำขอจาก URL สาธารณะหรือข้อมูลเก่าจะไม่ทราบเครื่อง.
การระบุเครื่องนี้ยังไม่สร้าง print job หรือให้สิทธิ์ Android พิมพ์ใบเสร็จขาย.

## 1. เลือกช่องทางติดตั้งตามเครื่องจริง

ในไทย ณ พ.ย. 2026 Android developer verification มีผลกับร้านแอปที่เข้าร่วม
บน certified devices; Google ระบุว่าแอปองค์กรที่ส่งผ่าน organization store
บน managed device ไม่ต้องผ่านข้อกำหนดนี้ในช่องทางดังกล่าว แต่แนะนำให้
register/claim package เผื่อใช้ช่องทางอื่น. IT ต้องตรวจสถานะของ package,
developer account และช่องทาง MDM ที่เลือกก่อน rollout; อย่าสรุปว่า APK ที่
ลงด้วย ADB บนเครื่องพัฒนาจะติดตั้งผ่าน store หรือ MDM ได้เหมือนกัน.
ดู [Android developer verification](https://developer.android.com/developer-verification)
และ [FAQ สำหรับ enterprise app](https://developer.android.com/developer-verification/guides/faq).

### A. Android Enterprise + Google services + managed Play

1. ยืนยันจาก OEM/IT ว่าเครื่องรองรับ **fully managed dedicated device**,
   Google Play services, Android Device Policy หรือ DPC/EMM ที่เลือก และ
   managed Play. ตรวจข้อกำหนดของ MDM vendor กับ Android build รุ่นนี้.
2. สร้าง enterprise/MDM enrollment สำหรับเครื่องขององค์กร. Provision
   แบบ dedicated/fully managed ตามคู่มือ MDM; QR enrollment ต้องทำในจังหวะ
   setup ของเครื่องใหม่หรือที่ factory reset ตามวิธี provisioning ที่เลือก.
   Factory reset ลบข้อมูลเครื่อง จึงต้องตรวจ asset ID และ revoke credential
   เดิมก่อนทำกับจอที่เคยใช้งาน.
3. เผยแพร่แอป Android Kiosk เป็น **private app** ใน managed Play/EMM.
   ใช้ track pilot จำกัดเครื่องก่อน. ตั้ง policy ให้ติดตั้งแอป, อนุญาต
   package นี้ใน lock task และ launch เป็น kiosk ตามความสามารถ MDM.
   ตั้งข้อกำหนดอัปเดต, Wi-Fi, เวลา, certificate และ remote recovery.
4. IT ตรวจในเครื่องว่า package/version ตรง manifest, DPC รายงาน
   compliant และ lock task เป็น `LOCK_TASK_MODE_LOCKED` จริง. หากแอป
   ไม่อยู่ใน allowlist ให้หยุด provisioning; fullscreen/screen pinning
   ไม่ผ่านเกณฑ์.

Android Management API มี policy แบบ `installType=KIOSK` แต่การเลือก policy
และวิธีติดตั้งต้องตรวจใน MDM ที่ใช้จริง. Managed web app + Chrome เหมาะกับ
การทดลองจอ/touch แบบมีคนกำกับเท่านั้น: browser ล้วนยังไม่ทำการ bind และ
เก็บ per-device credential ตาม contract ของ BMS.

### B. AOSP / ไม่มี Google services

1. ขอหลักฐานจาก OEM ว่า DPC/MDM เป็น device owner หรือมีสิทธิ์จัดการ
   dedicated device, allowlist lock task, boot launch, remote update,
   exit/recovery และการตั้งค่า USB/notification/system UI ได้บน build นี้.
2. เลือกช่องทางส่ง **signed APK** ผ่าน OEM MDM/private enterprise store.
   ตรวจว่า MDM ยืนยัน package ID, signature, version, checksum และ
   update/rollback ได้. ห้ามสมมติว่า managed Play หรือ Android Management
   API ใช้ได้บน AOSP.
3. สร้าง policy ของรุ่นนี้และทดสอบกับเครื่องเดียว. ผู้พัฒนาอาจใช้ `adb`
   เพื่อตรวจ local test build บนเครื่องทดสอบที่ IT ควบคุม แต่ `adb install`
   ไม่ใช่ขั้นตอน deployment หรือหลักฐานการ lockdown ของสาขา.
4. ถ้า OEM/DPC ล็อกแอปจริงไม่ได้หรือกู้เครื่องไม่ได้ ให้หยุดที่ No-Go และ
   เลือกรุ่น/MDM อื่น. อย่าแก้โดยใช้ overlay, immersive fullscreen หรือ
   screen pinning แทน policy.

อ้างอิง: [Android dedicated devices](https://developers.google.com/android/management/policies/dedicated-devices),
[provisioning](https://developers.google.com/android/management/provision-device),
[private apps](https://developers.google.com/android/work/play/emm-api/private-apps),
[lock task](https://developer.android.com/work/dpc/dedicated-devices/lock-task-mode).

## 2. เตรียม release ที่ติดตั้งได้

1. CI ที่ได้รับอนุญาตสร้าง release APK หรือ Play App Bundle จาก commit/tag
   ที่ review แล้ว; ใช้ Android signing key ที่เก็บภายนอก repo. แยก
   upload key กับ Play App Signing key ตามช่องทางเผยแพร่จริง.
2. ฝ่าย release ตรวจ `package ID`, `versionCode` (เพิ่มสำหรับ upgrade),
   `versionName`, minimum/target SDK, signing certificate fingerprint,
   SHA-256 artifact, provenance และผล tests. Manifest ต้องไม่มี URL สาขา,
   credential, PIN หรือสิทธิ์ Android ที่ไม่ได้ใช้.
3. เปิด track เฉพาะ pilot device หนึ่งเครื่อง. ถ้าใช้ OEM MDM ให้ upload
   signed APK ไปช่องทาง private ของ OEM พร้อม hash ที่ตรวจแยกได้.
4. เก็บ rollback release และขั้นตอน revoke/reprovision ไว้ก่อน rollout.
   Update ปกติต้องใช้ signing identity ที่ Android รับว่าอัปเดต package
   เดิมได้. การเปลี่ยน certificate/package หรือ clear app data อาจบังคับ
   ติดตั้งใหม่และจับคู่ใหม่; ต้องวางแผนก่อนนำเครื่องไปสาขา.
5. ห้ามนำ Android artifact ไปใส่ Windows private installer route
   (`10.147`), เปลี่ยน extension หรืออ้างว่า Authenticode ตรวจ APK ได้.

อ้างอิง: [Android app signing และข้อกำหนดการอัปเดต](https://developer.android.com/studio/publish/app-signing).

### คำสั่งตรวจ APK บนเครื่องพัฒนาที่ IT ควบคุม (เมื่อมี artifact แล้ว)

ตัวอย่าง PowerShell นี้ใช้ตรวจ **test device** ก่อน upload เข้า MDM;
ไม่ใช่ขั้นตอนติดตั้ง fleet หรือการข้าม DPC. เปลี่ยน path/serial ให้เป็น
ค่าจริงหลังตรวจว่าไฟล์เป็น release ที่ถูกต้อง. ห้ามใส่ credential ใน shell.

```powershell
$apkPath = 'C:\release\bms-kiosk-android-pilot.apk'
$apkSignerPath = 'C:\Android\Sdk\build-tools\<version>\apksigner.bat'
$testDeviceSerial = '<ADB_SERIAL_OF_TEST_DEVICE>'

Get-FileHash -LiteralPath $apkPath -Algorithm SHA256
& $apkSignerPath verify --verbose --print-certs $apkPath
adb devices
adb -s $testDeviceSerial shell getprop ro.build.version.release
adb -s $testDeviceSerial shell getprop ro.build.version.sdk
adb -s $testDeviceSerial install -r $apkPath
adb -s $testDeviceSerial shell pm list packages
```

เทียบ SHA-256/certificate fingerprint กับ release manifest **จากอีกช่องทาง**,
ตรวจ exit code ของ `apksigner` และ `adb`, ดู package/version ที่ติดตั้งผ่าน
MDM หรือ `dumpsys package <packageId>` บน test device. ถ้า Play ส่ง AAB,
ให้ตรวจ Play track และ app signing certificate ใน Play Console/EMM;
อย่าเอา AAB ไปสั่ง `adb install` ตรง ๆ. ปิด USB debugging ก่อนย้ายเครื่อง
ไปพื้นที่ลูกค้า และพิสูจน์ lock task ผ่าน DPC อีกครั้ง.

อ้างอิงคำสั่ง: [apksigner verify](https://developer.android.com/tools/apksigner),
[adb install](https://developer.android.com/tools/adb).

## 3. ตรวจ backend และสาขาก่อนจับคู่

1. สำหรับ staging ให้ยืนยันชื่อ host/database ของ restored throwaway DB
   ก่อนรัน DB tests ตาม [pilot checklist](restaurant-kiosk-pilot-checklist.md).
   สำหรับ production pilot ต้องมี change approval, backup/recovery และ
   ผล gate ที่ผ่านแล้ว; runbook นี้ไม่อนุญาต deploy เอง.
2. ตรวจ migration Kiosk `10.144`–`10.156` ตามลำดับ (รวม `10.154` ของจอรับที่เคาน์เตอร์),
   RLS/token locator, HTTPS,
   Redis/rate limiting, backend health และ POS ที่จับคู่/เปิดกะอยู่.
   ถ้า Redis rate limiting ใช้ไม่ได้ public/device route อาจตอบ 503;
   อย่า bypass rate limit เพื่อเปิดจอ.
3. ผู้จัดการที่มี `restaurant.floor.manage` และสิทธิ์สาขา สร้าง device
   **หนึ่ง record ต่อหนึ่งจอ** ใน `/admin/restaurant-floor`, ตั้ง PIN
   ดูแลจอ 6–8 หลัก, รับ credential ที่แสดงครั้งเดียว. เก็บใน vault ของ
   ทีมติดตั้งจนจับคู่สำเร็จแล้วลบสำเนาชั่วคราวตามนโยบาย.
4. พนักงานบน POS ที่จับคู่และเปิดกะออก public URL ของสาขาจาก
   `/pos/restaurant` → Kiosk. IT เทียบสาขา/ชื่อร้านกับใบงาน.
5. ทดสอบว่าจอ A และ B มี credential ต่างกันแม้ใช้ URL สาขาเดียวกัน.
   บันทึกเฉพาะ device record ID; ไม่คัดลอก credential ไปอีกจอ.

## 4. ติดตั้งและจับคู่หนึ่งจอ

1. ปิดพื้นที่ลูกค้า ใช้ข้อมูลสังเคราะห์และติดป้าย **pilot / ห้ามลูกค้าใช้**.
   ตรวจไฟ, UPS ถ้ามี, Wi-Fi/LAN, DNS, เวลาเครื่อง, HTTPS certificate และ
   WebView provider. Captive portal ต้องแก้ที่เครือข่าย ไม่กดยอมรับผ่าน
   guest WebView.
2. Enroll เครื่องใน MDM/DPC ตามเส้นทาง A หรือ B. ตรวจ owner/policy
   หลัง reboot. ติดตั้ง release ที่ signed และตรวจ version/hash จากระบบ
   release. บันทึก policy revision และผู้ติดตั้ง.
3. เปิดแอป setup ผ่านช่องทาง IT. กรอก public URL และ credential แบบ
   one-time; หลีกเลี่ยง clipboard ที่ sync ไป cloud, MDM remote screenshot
   และการบันทึกจอขณะกรอก. แอปตรวจ HTTPS, exact origin/path, public menu,
   device status/PIN revision และ `bind` กับ server.
4. แอปแสดงชื่อร้าน/สาขาที่ server ยืนยัน. IT เทียบกับเครื่องและใบงานแล้ว
   ยืนยันการบันทึก. ถ้าไม่ตรง ให้ยกเลิกและตรวจ device record/URL; ห้าม
   เปลี่ยน tenant/branch ใน request body เพื่อให้ผ่าน.
5. หลังบันทึก config แอปแสดงหน้า **ตรวจคำขอใน POS ก่อนเปิดจอ**. พนักงาน
   เปิด POS ของสาขา ตรวจรายการรอรับ/ล่าสุด แล้วติ๊กยืนยันว่าได้ตรวจ
   จากนั้นใส่ PIN ดูแลจอให้ server ตรวจใหม่. การติ๊กเป็นคำรับรองของคน
   ไม่ใช่หลักฐานจาก server ว่า POS ไม่มีคำขอค้าง. ถ้าตรวจ POS ไม่ได้,
   PIN ล้ม/ล็อก, หรือ device/binding ตรวจไม่ผ่าน ให้ปิด guest ต่อไป.
6. เข้าจอ guest หลังตรวจ lock task permitted. ทดสอบ Home, Back, recents,
   gesture, notification shade, external keyboard, USB, long press,
   external link, popup และ reboot. ถ้าออกไป settings/browser/launcher ได้
   ให้หยุด. อย่าปล่อยลูกค้าใช้เพราะจอแค่ fullscreen.
7. ทดสอบ PIN ดูแลจอ: ผิดหลายครั้ง/lock, ถูก, timeout, offline, เปลี่ยน
   PIN จาก server, ออกจาก maintenance แล้ว session ลูกค้าเริ่มใหม่.
   PIN นี้ไม่ให้สิทธิ์ขาย, รับคำขอ, รับเงิน หรือพิมพ์ใบเสร็จ. หลัง reboot,
   update หรือ process death ที่มี config เดิม จอจะค้างหน้า review จน
   พนักงานทำขั้นตอน 5 อีกครั้ง; MDM auto-launch ไม่เท่ากับพร้อมให้ลูกค้าใช้.
8. ส่งคำขอทดสอบแล้วปล่อยจอ Android 2 นาที: รหัสคำขอ/ยอด/คิวต้องหายจาก
   จอลูกค้า แต่คำขอเดิมยังอยู่ใน POS. ใช้ PIN ดูแลจอเข้า **ดูแลจอ**,
   ตรวจคำขอใน POS ก่อนกด **ตรวจ POS แล้วเริ่มลูกค้าคนถัดไป** และยืนยัน.
   ถ้าผลส่งยังไม่ชัด ต้องตรวจรหัสเดิมก่อนล้าง เพราะเครื่องจะกู้ key เดิมไม่ได้.

## 5. ทดสอบธุรกรรมและ failure ก่อนเปิด pilot

| กรณี | ผลที่ต้องเห็น |
| --- | --- |
| สั่ง TAKEAWAY/DINE_IN จากจอด้วยข้อมูลสังเคราะห์ | ได้ request code; เป็น proposal จนพนักงานรับใน POS; ไม่สร้าง payment จากจอ |
| POS รับด้วย cashier PIN + permission | ผูกคำขอกับ check สาขาเดียว, KDS ตาม flow, รับเงิน/receipt จาก POS |
| กดส่งซ้ำ/response หาย | ใช้ idempotency key เดิม; ค้น request code ใน POS ก่อนคีย์ใหม่; ไม่มีบิลซ้ำ |
| URL ผิดสาขา/หมุน URL | bind fail; guest ปิด; จออื่นที่ยังใช้ URL ที่ถูกต้องไม่ถูก revoke โดยพลการ |
| revoke credential จอ A | A เข้า recovery; B ใช้ต่อได้; proposal ที่ส่งแล้วอยู่ต่อ |
| PIN เปลี่ยน/ถูก lock | maintenance เดิมหมดอายุ; ต้องตรวจ server ใหม่; offline ปลดล็อกไม่ได้ |
| Wi-Fi หลุด, timeout, 429, Redis 503, 5xx | มีข้อความปลอดภัยและทางให้พนักงานช่วย; ไม่ส่งคำขออัตโนมัติหรือ reset ตะกร้าอย่างเงียบ ๆ |
| process death, sleep/wake, reboot, ไฟดับ | sleep/wake คงตะกร้าขณะ revalidate; cold start ปิด guest จนพนักงานตรวจ POS, ยืนยันและผ่าน PIN; ไม่ auto-submit หรือสร้าง key ใหม่เอง |
| TLS/captive portal/external navigation | ไม่ข้าม certificate error, ไม่เปิด browser/intent/ไฟล์หรือ admin/POS route |
| update/rollback/reinstall | version/signature ถูกต้อง; ไม่สูญเสีย business record; หาก config ใช้ไม่ได้ให้ revoke และจับคู่ใหม่ |

ให้หลักฐาน redacted ตามแถวใน [pilot checklist](restaurant-kiosk-pilot-checklist.md).
ห้ามสร้างคำสั่งทดสอบบน production ด้วยเงินจริงหรือข้อมูลลูกค้า. ต้องพิสูจน์
restored DB, RLS, POS/KDS/receipt, touch และ OS lockdown จริงก่อนขอเปิดใช้.

## 6. เปิดใช้แบบจำกัดและเฝ้าดู

เมื่อทุก P0 ใน pilot checklist ผ่านและผู้จัดการ/IT ลงชื่อแล้ว ให้เปิดหนึ่งจอ
หนึ่งสาขาพร้อมพนักงานกำกับ. ติดป้ายเรียกพนักงานเมื่อจอมีปัญหา. เฝ้าดู
pending proposal age, failed accept, 429/503, KDS/print, device revoke,
app crash และ MDM compliance จากระบบที่มีอยู่. อย่าอ้างว่า monitoring
มีครบก่อนตรวจระบบจริง. ขยายหลายจอ/หลายสาขาเมื่อพบและแก้ปัญหาของ
หนึ่งจอแล้วเท่านั้น. หากขาดหลักฐานใด ให้คง **No-Go**.

## 7. Recovery และ rollback

| อาการ | ผู้ดำเนินการและขั้นตอน |
| --- | --- |
| เครือข่าย/Redis/backend ชั่วคราว | พนักงานหยุดรับคำขอใหม่บนจอ, ตรวจ request code ใน POS, IT ตรวจ network/health; เมื่อกลับมาให้แอป revalidate ก่อนเปิด guest; ห้ามล้าง cart/สร้าง submit ใหม่เอง |
| URL ถูกหมุนหรือ credential ถูก revoke | ผู้จัดการตรวจสาขาและ device ID, ออก URL/credential ใหม่ตามสิทธิ์; IT provision ใหม่; ไม่เปิด guest ด้วย cache เดิม |
| PIN ถูกล็อก/ลืม | ผู้จัดการใช้ workflow server ที่มีสิทธิ์เพื่อเปลี่ยน PIN; IT รอ recheck; ไม่มี offline master PIN |
| Keystore/config เสีย, app data ถูกล้าง, reinstall | เข้า recovery, ผู้จัดการ revoke/rotate credential เดิม, IT ติดตั้ง/จับคู่ใหม่; ตรวจ request ที่ส่งแล้วใน POS; ห้าม export key หรือ plaintext fallback |
| แอปค้าง/black screen | IT ใช้ MDM remote command หรือ OEM recovery ที่ทดสอบแล้ว, ตรวจ version/log แบบ redacted, reboot; แอปต้อง revalidate ก่อน guest |
| เปิดแอปใหม่แล้วเห็นหน้า review | พนักงานค้นรายการรอรับ/ล่าสุดใน POS ของสาขา จัดการคำขอที่ผลไม่แน่ชัดก่อน แล้วติ๊กยืนยันและใส่ maintenance PIN; หากไม่มีพนักงานหรือ POS ใช้ไม่ได้ ให้จอปิด guest ต่อไป |
| MDM policy หลุดหรือ lock task ใช้ไม่ได้ | ปิดจอจากลูกค้าและหยุด pilot, IT แก้ policy; อย่าเปิด guest ด้วย screen pinning |
| release ใหม่เสีย | หยุด rollout, ใช้ MDM rollback ไป signed build ที่ Android อนุญาต; ถ้า downgrade ติดตั้งทับไม่ได้ ให้จัดการ uninstall/reprovision และ revoke credential ตาม change record; ตรวจ request ใน POS ก่อนกลับมา |
| เครื่องหาย/ถูกขโมย | ผู้จัดการ revoke device credential ทันที, IT remote lock/wipe ตาม MDM, บันทึก incident; URL สาขาอาจต้อง rotate ตามการประเมิน; จออื่นต้อง rebind หากหมุน URL |

การออกจาก lock task สำหรับช่างต้องมาจาก MDM/DPC หรือ OEM procedure ที่
บันทึกและทดสอบบนรุ่นจริง. PIN ใน BMS มีหน้าที่ตรวจสิทธิ์ดูแลแอป ไม่ใช่
สิทธิ์ OS device owner. ก่อนส่งเครื่องคืนลูกค้าให้ตรวจ policy, version,
binding, POS request lookup และจอลูกค้าใหม่อีกครั้ง.

## 8. เกณฑ์ปิดงานติดตั้ง

- มี record ของเครื่อง, release และ MDM policy ที่ตรวจย้อนกลับได้โดยไม่มี secret.
- ผลจอจริงครอบคลุม lock task, reboot, touch, network, PIN/revoke/rotation,
  upgrade/rollback และ one-device independence.
- ผล backend restored DB/RLS และ POS → KDS → payment → receipt เป็นหลักฐานจริง.
- ผู้จัดการสาขา, IT และเจ้าของ pilot รับทราบ recovery และลงชื่อใน checklist.
- รายการที่ไม่ได้ทดสอบยังเขียนว่า **ไม่ได้ทดสอบ**; คง No-Go จน P0 ครบ.
