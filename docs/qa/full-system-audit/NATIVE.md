# ผลตรวจแอปและแพ็กเกจร่วม วันที่ 12 ธ.ค. 2569

ตรวจจากฐาน `b82aa3fe5` บน macOS สถานะรวม PARTIALLY VERIFIED ผลในตารางจำกัดตามขอบเขตที่รัน

| รหัส | เกณฑ์และวิธีตรวจ | ผลที่พบ |
|---|---|---|
| N01 | POS core ต้องคอมไพล์แบบ NodeNext และโหลด entry point ได้ | PASSED หลังแก้ TS2835 ทั้งสองจุด สร้างผลลัพธ์ในโฟลเดอร์ชั่วคราวและ import `index.js` ได้ ตะกร้าว่างคืนยอด 0 |
| N02 | Mobile POS ต้องโหลดโมดูลราคาได้บน Android และ iOS และผ่านชุด Jest | PASSED ทั้งสอง Metro dependency graph พบ `crossSkuPromotion.ts` ชุด `cartPricing` ผ่าน 20/20 และ `npm test -- --ci --runInBand` ผ่าน 535/535 ใน 68 ชุดทั้งก่อนและหลังแก้ `npm run typecheck` และ `npm run lint` ผ่าน |
| N03 | ราคา โปรข้าม SKU เงินทอน และยอดชำระต้องตรงกับสัญญาเดิม | PASSED เมื่อรัน pure ด้วยตัวกรอง `pos-client-core-contract` 36, `cross-sku-promotion` 5, `mobile-cart-pricing-contract` 21, `mobile-checkout-tender` 4 และ `desktop-checkout-summary` 7 รวม 73 กรณี ซึ่งซ้ำกับส่วนหนึ่งของ Web gate |
| N04 | Mobile GraphQL ต้องตรงกับ SDL ที่ commit | PASSED หลังสร้างใหม่ตามที่ผู้ใช้อนุญาต เฉพาะ `apps/mobile/src/graphql/generated.ts` เดิมคำสั่ง `node_modules/.bin/graphql-codegen --config codegen.ts --check` ใน apps/mobile คืน 1 เมื่อสร้างสำเนาเทียบในโฟลเดอร์ชั่วคราว พบว่าขาด 60 บรรทัดของ AI request history และ legacy usage หลังแก้รันคำสั่งเดิมคืน 0 ไฟล์ตรงกับสำเนาที่สร้างแยก |
| N05 | Electron POS ตรวจการจับคู่ การพิมพ์ สิทธิ์ bridge และหน้าตั้งค่า | PASSED `npm test` 189/189 และ `npm run lint` ผ่าน Playwright Chrome รัน `test/setup-browser-smoke.mjs` ด้วย IPC จำลอง ตรวจ win32/linux/darwin, local/cloud, TH/EN, recovery และจอเล็ก ผ่าน |
| N06 | Electron Kiosk ตรวจโหมดหน้าต่าง การตั้งค่า PIN และการกู้คืน | PASSED `npm test` 14/14 และ `npm run lint` ผ่าน Electron รัน `test/smoke.mjs` ด้วย IPC จำลอง ผ่าน 10 ภาพแนวตั้งและแนวนอน TH/EN |
| N07 | Android Kiosk บน JDK 17 และ Gradle 9.4.1 | PASSED หลังดาวน์โหลด dependency ที่ไม่มีในแคช รัน `:app:testDebugUnitTest :app:lintDebug` ผ่าน 38/38 ไม่มีข้าม lint พบ 0 errors และ 22 warnings ยังต้องตรวจอุปกรณ์จริง |
| N08 | Retail Local agent ตรวจการ staging การคืนสถานะ และหลักฐาน licence | PASSED ตามขอบเขต macOS `go vet ./...` และ `go test -count=1 ./...` ผ่าน 48 ข้าม 5 เมื่อรันไบนารีทดสอบ Linux arm64 ใน Docker ปิดเครือข่าย ผ่าน 51 ข้าม 2 ได้แก่ WSL และ helper ที่ใช้เป็น subprocess |
| N09 | WS, graphql-core, realtime ต้องผ่านการตรวจชนิดข้อมูล | PASSED ใช้ TypeScript จาก apps/web รัน `tsc --noEmit -p tsconfig.json` แยกครบทั้งสามโครงการ |

## สิ่งที่แก้และจุดที่ต้องตรวจต่อ

N01 เกิดจาก import ใน `cartPricing.ts` และ `checkoutPayment.ts` ไม่ระบุนามสกุลตาม NodeNext เมื่อเติม `.js` แล้ว Jest หาโมดูลโปรโมชันไม่พบ จึงเพิ่มการจับคู่กับต้นฉบับ TypeScript ใน Jest และ Metro พร้อมเพิ่มการตรวจ tsconfig ของแพ็กเกจในคำสั่ง typecheck ของ Mobile เพื่อป้องกันปัญหาเดิม โดยคงสูตรคำนวณเดิมไว้

ยังไม่รับรองเครื่อง POS จริง เครื่องพิมพ์ WSL, Android MDM หรือการติดตั้งแพ็กเกจที่ลงนาม

## N10–N14 ชุด retail-local-ci

ใช้ไฟล์ `scripts/retail-local-*.test.*` ตามทะเบียน regression และคอนเทนเนอร์ชั่วคราวจาก `node:24-bookworm-slim` ที่มีอยู่ในเครื่อง ไม่เชื่อมเครือข่ายภายนอก

| รหัส | ไฟล์ | ผล |
|---|---|---|
| N10 | bootstrap-behavior | macOS ผ่าน 16 ข้าม 26 ทวนบน Debian หลังติดตั้ง jq แล้ว การติดตั้งซ้ำจำร้านที่ลงทะเบียนแล้วได้ |
| N11 | unix-diagnostics | macOS ผ่าน 9 ข้าม 2 ทวนบน Debian รวม sudo และสร้างแล้วแตก DEB จำลองเพื่อตรวจ helper กับเวอร์ชัน ผ่านทั้งคู่ รวม N10–N11 บน Linux ผ่าน 23 จาก 53 ข้าม 30 |
| N12 | license-container | PASSED 2/2 อ่านสถานะและส่งคำขอด้วย mailbox จำลองใน Compose ทั้งสองแบบ |
| N13 | update-transaction | PASSED สคริปต์ทดสอบการอัปเดตและ rollback ใน Docker ใช้คำสั่งบริการจำลอง |
| N14 | uninstall-container | PASSED ทั้ง shell และ prerm เมื่อจำลองบริการค้างไว้ 10 วินาที เก็บข้อมูลตัวอย่างครบ ใช้ prerm จาก heredoc ใน build-deb.sh โดยตรง จึงยังไม่รับรองไฟล์ติดตั้งจริง |

## N15 Electron POS ที่ใช้ข้อมูลจำลอง

แยกโปรไฟล์และโฟลเดอร์ภาพชั่วคราว รัน `apps/desktop/test/*-smoke.mjs` ใน Electron ด้วย fixture โดยไม่มีการพิมพ์จริง

- PASSED `receipt` ตรวจภาพใบเสร็จ 58 และ 80 มม. โลโก้ ไทย ยอดเงิน QR และบาร์โค้ด
- PASSED `restaurant-header`, `restaurant-kitchen`, `restaurant-hover`, `restaurant-service-mode` ตรวจจอเล็กและเดสก์ท็อป รวม 8 รูปแบบปุ่มในธีมสว่างและมืด
- PASSED `customer-display` ตรวจ 4 สถานะใน 6 ขนาด รวมความเป็นส่วนตัวและการเชื่อมต่อใหม่ และ `managed-display` ตรวจการสลับหน้าที่จอและเปิดตัวอย่างพร้อมกัน
- PASSED `queue-board` และ `queue-manager` ตรวจเสียงเรียกคิว การกู้คืนเมื่อข้อมูลช้า สิทธิ์จอและการเรียกซ้ำ ยกเลิก ลองใหม่ โดยใช้เซิร์ฟเวอร์จำลอง การกดเรียกจนจอเปลี่ยนใช้ 50 มิลลิวินาทีในรอบนี้
- PASSED `queue-board-route` กับ Next server ที่ 1440×900 และ 1024×768 ไม่มีส่วนควบคุมของพนักงานบนจอลูกค้า เปิด /pos แล้วยังมีคู่มือ
- BLOCKED `keystore-smoke` บน macOS ใช้โปรไฟล์แยกและข้อความจำลอง ไม่มีผลลัพธ์หลังเกิน watchdog 30 วินาที จึงยุติเฉพาะ process ทดสอบ ยังไม่ทราบสาเหตุ
- Retail Local agent สร้างไบนารีชุดทดสอบ Windows amd64 ด้วย `GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go test -c` ผ่าน ยังไม่ได้รันบน Windows
