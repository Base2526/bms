# ทวนแพลตฟอร์ม 13 ธันวาคม 2569

ทวนต่อจาก [ผลเดิม](NATIVE.md) บนฐาน `e552c62bf` ด้วยข้อมูลสมมติ แยกโปรไฟล์และใช้เครื่องมือชั่วคราวนอก repository ขอบเขต L04 และ L05 ยังเป็น **PARTIALLY VERIFIED**

## L04 การติดตั้งและการกู้คืน Retail Local

ก่อนแก้ เมื่อมี PowerShell 7 ใน PATH บน macOS แล้ว ตัวทดสอบเดิมยังข้าม 4 กรณีเพราะตรวจเฉพาะ Windows เปลี่ยนเป็นตรวจว่าเรียก `pwsh` ได้สำหรับกรณีที่ใช้ .NET หรือคำสั่งจำลอง บน Windows ใช้ interpreter เดิม รวม Windows PowerShell 5.1 สำหรับสคริปต์เดิม ถ้าไม่มี pwsh บนระบบอื่นจึงรายงาน skip ตัวทดสอบจะยังล้มเมื่อ shell ที่พบทำงานผิดพลาด

ใช้ PowerShell 7.5.4 arm64 บน macOS และใน Debian สำหรับตรวจวินิจฉัย ตรวจ SHA-256 ของ archive เทียบกับไฟล์ hashes.sha256 ของ release ก่อนใช้

| ID | ชุดและเงื่อนไข | หลักฐาน |
|---|---|---|
| P01 | `installer-reports-contract.test.mts` ตรวจ ZIP ที่สร้างด้วย .NET และปฏิเสธรายการเกินขนาด | เดิมผ่าน 13 ข้าม 1 หลังแก้ผ่าน 14/14 |
| P02 | `retail-local-optional-activation.test.mts` รักษาใบอนุญาตที่เปิดใช้แล้วก่อนรีบูต และจำลองการตั้ง Scheduled Task เพื่อเก็บหลักฐาน | เดิมผ่าน 2 ข้าม 2 หลังแก้ผ่าน 4/4 |
| P03 | `retail-local-release-urls.test.mts` ตรวจรุ่น โครงสร้างโฟลเดอร์ x86 และการปฏิเสธ URL ไม่ถูกต้อง | เดิมผ่าน 1 ข้าม 1 หลังแก้ผ่าน 2/2 |
| P04 | `retail-local-bootstrap-behavior.test.mjs` ตรวจการเริ่มงาน bridge, รหัสประเภทร้าน 2 ทาง, ข้อความหลังติดตั้ง, WSL จำลองที่นำเข้าล้มเหลวและต้องเก็บดิสก์เดิม | ผ่าน 5/5 กรณีที่เลือกบน macOS |
| P05 | `retail-local-setup-diagnostics.test.ps1` ด้วย helper ตัวจริงใน Debian แยกเครือข่าย รับกรณีไม่พบข้อมูล Windows ตรวจ timeout, การล้าง worker และรายงาน ZIP ที่ปกปิดข้อมูล | ผ่านด้วยข้อความ diagnostics checks passed |

ทำซ้ำ P01–P04 จาก root เมื่อมี pwsh บน PATH

```sh
for name in installer-reports-contract retail-local-optional-activation retail-local-release-urls; do
  node scripts/run-contract-tests.mjs pure "$name.test.mts" || exit 1
done
node --test --test-name-pattern='Windows (license bridge|English shop-type|completion shows|retries unregistered)' scripts/retail-local-bootstrap-behavior.test.mjs
```

P05 เรียก `pwsh -NonInteractive -NoProfile -File scripts/retail-local-setup-diagnostics.test.ps1 -Helper ./deploy/retail-local/managed-runtime/windows/setup-diagnostics.ps1 -Root <temporary-directory>` บนฐานทดสอบแยก กรณีเหล่านี้ไม่ยืนยัน Windows Registry, WMI, WSL, Scheduled Task จริง การเปิด EXE ติดตั้งและถอนการติดตั้ง หรือการทำงานบน Windows ทั้ง 32 และ 64 บิต

## L05 การเก็บข้อมูลจับคู่และเครื่องลูกข่าย

- P06 ใช้ Debian Bookworm arm64 แบบชั่วคราว ตัดเครือข่ายก่อนตรวจ ใช้ผู้ใช้สิทธิ์ปกติภายใน Xvfb กับ D-Bus session แยกและ GNOME Keyring ใหม่ สุ่มรหัสปลดล็อกเฉพาะการทดสอบ ใช้ Electron 43.8.8 ที่ตรวจ checksum แล้ว ตั้ง `--password-store=gnome-libsecret` และปิด GPU กับ sandbox เฉพาะตัวเรียกของ container ชั่วคราว ทวนการเข้ารหัสและถอดรหัสของ `safeStorage` จริงผ่านก่อนและหลังแก้ watchdog ทั้งสองครั้ง เก็บแค่ข้อความสมมติ ไม่เปิด pairing จริง
- P07 จำลองการบล็อก event loop ด้วย Atomics.wait พบว่า timer ใน process เดียวกันไม่สามารถยุติงานค้างได้ ย้ายการจำกัดเวลา 30 วินาทีของ `npm run test:keystore-smoke` ไปยัง Node ที่เรียก Electron และลบโปรไฟล์ชั่วคราวเมื่อจบ เพิ่มการทดสอบการส่งต่อ exit code กับการตัดงานที่ค้าง ทั้งสองกรณีผ่าน
- P08 `npm test` และ `npm run lint` ใน apps/desktop และ apps/kiosk-desktop ผ่าน 190/190 และ 14/14 ตามลำดับ
- macOS Keychain ของผู้ใช้ยังไม่ได้รับการยืนยัน สาเหตุการค้างรอบก่อนยังไม่ทราบ ผลของ watchdog พิสูจน์การยุติ process ที่ค้างเท่านั้น การตรวจ Windows DPAPI การติดตั้งแบบอัปเกรดบนเครื่องเป้าหมาย เครื่องพิมพ์ จอแยก และ MDM ยังค้าง
- P09 Android Kiosk บน JDK 17 และ Gradle 9.4.1 ใช้สำเนา source จาก Git ในโฟลเดอร์ชั่วคราว โดยรัน `:app:testDebugUnitTest :app:assembleDebug :app:assembleDebugAndroidTest :app:lintDebug` แบบ offline ได้ APK debug และ APK สำหรับ instrumentation สำเร็จ ตรวจผล XML รวม 38/38 ไม่ข้าม พบ lint 0 errors และ 22 warnings ไม่มีการเซ็น release
- P10 `apps/retail-local-agent` ผ่าน `go vet ./...` และ `go test -count=1 -v ./...` บน macOS ผ่าน 48 รวมกรณีย่อย ข้าม 5 กรณี `GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go test -c` สร้าง PE32+ สำหรับ x86-64 ได้ ยังไม่ได้ทดสอบบน Windows
- P11 ทวน Go โดยคอมไพล์สำหรับ Linux arm64 และรันใน Debian Bookworm แยกเครือข่าย ผ่าน 51 รวมกรณีย่อย ข้าม 2 ได้แก่ WSL บน Windows และตัวช่วยที่เรียกเป็น subprocess ของการทดสอบจำลอง process ล้ม
- P12 Mobile POS รอบที่เปิดหลายระบบพร้อมกันมีกรณีเกิน timeout 5 วินาทีที่ ReceiptPreview และ SaleDetailReturns จึงหยุดรอบนั้นและรันใหม่ทั้งชุดเมื่อภาระลดลง โดยไม่แก้ timeout หรือ assertion ผ่าน 535/535 ใน 68 ชุดด้วย `npm test -- --ci --runInBand` ตรวจ `npm run typecheck`, `npm run lint` และ `graphql-codegen --config codegen.ts --check` ผ่าน ไม่มีการสร้างโค้ดใหม่

## P13 Android Kiosk บนอุปกรณ์จำลอง

ใช้ AVD ที่สร้างใหม่จาก Android API 37 arm64, memory page 16,384 ไบต์, 800×1280 ที่ 240 dpi แยก ADB server และ profile ไม่ใช้เครื่องจริง ปิดเครือข่ายด้วยโหมดเครื่องบิน ปิด Wi-Fi และข้อมูลมือถือก่อนติดตั้ง APK ตรวจ WebView 145.0.7632.218 ตั้งให้แสดงแป้นพิมพ์เสมือนและปิด animation บน emulator

ทวนจาก APK debug กับ APK androidTest ใน P09 โดยเรียก `adb -s <isolated-emulator> shell am instrument -w -r com.jachoei.bms.kiosk.debug.test/androidx.test.runner.AndroidJUnitRunner` อ่านผล JUnit ใน stream แทนการใช้ exit code ของ adb

| ชุดทดสอบ | สิ่งที่ตรวจ | ผลรอบสุดท้าย |
|---|---|---|
| DemoKioskOfflineInstrumentedTest | เมนูไทยและหน้าสาธิตจาก asset ภายในเมื่อไม่มีเครือข่าย | 1/1 |
| KioskAttemptStoreInstrumentedTest | เก็บคำขอเข้ารหัส แยกตาม URL เปิด store ใหม่แล้วยังอ่านได้ | 1/1 |
| KioskStartupReviewInstrumentedTest | ทวนค่าที่บันทึกก่อนเปิด WebView, วางข้อมูลเมื่อกดเอง, กลับจากแอปอื่น, เลื่อนปุ่มเหนือแป้นพิมพ์และคงค่าหลังออฟไลน์ | 5/5 |
| RestaurantKioskGuestErrorInstrumentedTest | สื่อสารปัญหากับลูกค้าสองภาษาและลองใหม่ | 1/1 |
| RestaurantKioskIdlePrivacyInstrumentedTest | ปิดข้อมูลแขกเมื่อหน้าจอว่างและคงคำขอเข้ารหัสให้พนักงาน | 1/1 |
| SecureConfigStoreInstrumentedTest | ใช้ Android Keystore อ่านกลับหลังเขียน ตรวจว่าไฟล์ไม่เก็บ credential แบบข้อความ การเขียนสะดุดรักษาข้อมูลเดิม และการแก้ ciphertext ทำให้อ่านไม่ได้ | 1/1 |

ครั้งแรกหลังเปิด emulator ผ่าน 9/10 กรณี หน้าสาธิตออฟไลน์พบ `WebView did not answer JavaScript` ทวนเฉพาะกรณีนี้ผ่าน 1/1 ทวนทุกกรณีสองรอบผ่าน 10/10 ทั้งสองครั้ง จากนั้นถอนและติดตั้ง APK ทั้งสองใหม่บน emulator เดิมแล้วผ่าน 10/10 อีกครั้ง ไม่แก้ timeout หรือ assertion ยังมีความเสี่ยงระหว่างเปิด WebView ครั้งแรกเมื่อเพิ่งบูต ยังยืนยันสาเหตุไม่ได้ ไม่ได้ทดสอบเครื่องเป้าหมายและเครือข่ายจริง ปิด emulator และ ADB server ที่ใช้ทดสอบแล้ว
