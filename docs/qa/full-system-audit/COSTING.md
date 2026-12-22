# ผลตรวจต้นทุนร้านอาหารผ่านเบราว์เซอร์ วันที่ 12 ธ.ค. 2569

ชุด `isolated-costing` ผ่าน 3/3 ไฟล์ รวม 8 กรณีตามภาษาและขนาดหน้าจอ ใช้ Chrome, Caddy HTTPS บน loopback, Next.js 16.4.6 production build, Redis แยก และ PostgreSQL 16 ชั่วคราวบน tmpfs จาก init.sql และ migration 444 รายการ สร้างร้านจำลองแยกแต่ละชุด สองสาขาต่อร้าน ผู้ใช้โดเมน example.invalid และข้อมูล POS จาก service จริง ใช้การล็อกอินและ GraphQL ตามสคริปต์ ไม่ได้จำลองผลตอบกลับ API

| รหัส | ไฟล์ใน scripts | ผล |
|---|---|---|
| C01 | restaurant-costing-live-browser-smoke.mjs | PASSED ไทยและอังกฤษที่ 1280 และ 390 พิกเซล ตรวจยอดขายสุทธิ 200 ต้นทุน 40 กำไร 160 บาท แยกสาขา ยืนยันยอดเปิด ดูสูตรและขั้นตอน คำนวณ VAT/GP จุดคุ้มทุน และเผยแพร่ราคา BASE, PACK, PROMOTION |
| C02 | restaurant-costing-gaps-live-browser-smoke.mjs | PASSED อังกฤษ 1280 และ 390 พิกเซล เปิดหน้า 21 จากสินค้า ZZ-PAGE 1,007 รายการ ค้นหา SKU เฉพาะ ตรวจต้นทุนถ่วงน้ำหนัก 40 และ 60 บาท สาขาที่ไม่มีหลักฐานคงสถานะไม่ทราบต้นทุน ตรวจโปรโมชันตามสาขา ขนาด ช่องทางและช่วงเวลา |
| C03 | restaurant-completion-live-browser-smoke.mjs | PASSED อังกฤษ 1280 และ 390 พิกเซล ตรวจการทบทวนใหม่เมื่อแก้หลักฐาน ยืนยันกำไรสุทธิรายเมนู ราคาแยกสาขา ชุดอาหารจากสูตรผสม และคู่มือ |

ทวนด้วย SQL ก่อนทำลายฐาน พบคำสั่งซื้อ COMPLETED 3 รายการ มูลค่าเปิด FAKE-LIVE-OPEN 4 รายการ รายการละ 100 หน่วย มูลค่า 1,000 บาท และการจัดสรรกำไร 2 รายการ ประวัติเผยแพร่ 10 รายการตรงกับ audit ครบ 10 รายการ โดยจับคู่ tenant กับ request ID ของ BASE 4, PACK 1, PROMOTION 3 และใช้ request ID ใน meta พร้อม SKU ของ MENU_BUNDLE 2

## การทวน HTTPS และขอบเขต

พบ HTTP 500 ในการโหลดหน้าคู่มือล่วงหน้าเมื่อกำหนด hostname ภายใน Next เป็น 127.0.0.1 หลัง Caddy สาเหตุจาก NextURL แปลง IP เป็น localhost ทำให้ชื่อโฮสต์ที่ใช้เทียบการ rewrite ต่างกัน และ proxy พยายามเชื่อม TLS ไปยังพอร์ต HTTP ภายใน เมื่อใช้ hostname ตาม server.mjs และจำกัดการฟังของ socket ให้เป็น loopback โดยคงค่า Next ตามโปรเจกต์ เปิดหน้าแรก, /learn/getting-started และ /learn/guides/sign-in-account ภายใต้ /th และ /en ที่ 1280 และ 390 พิกเซล ได้ HTTP 200 และภาษาเอกสารถูกต้องครบ 12/12 ผ่าน Chrome และ Caddy จึงไม่ได้แก้ middleware

เก็บภาพ 66 ไฟล์และสรุป JSON 3 ไฟล์ชั่วคราวนอก Git ใน `/tmp/costing.yQwwjKOo/.test-output/` พร้อม `guides.log` ในโฟลเดอร์แม่ ปิดบริการ ลบฐานและข้อมูลเข้าสู่ระบบชั่วคราวแล้ว การตรวจนี้ไม่ครอบคลุมการชำระเงินจริง ระบบภายนอก หรือการติดตั้ง production
