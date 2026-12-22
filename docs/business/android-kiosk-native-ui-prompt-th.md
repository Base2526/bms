# Prompt: ปรับ BMS Kiosk Android ให้ครบและสร้าง APK ทดสอบ

> ทำงานต่อบน branch `codex/android-kiosk-ui-redesign` จากสถานะปัจจุบัน รักษาไฟล์ที่ยังไม่ commit ห้าม reset, stash, ทับงานเดิม, deploy หรือติดตั้งบนเครื่องร้าน อ่าน `AGENTS.md`, `RTK.md` ถ้ามี, `apps/kiosk-android/README.md` และ `docs/agent-invariants.md` ส่วน Restaurant/Kiosk ก่อนแก้ ตรวจ branch, HEAD, status ของ repo หลักและ Mac worktree
>
> ใช้ `android-kiosk-all-screens.html` เป็นแนวทาง **รูปลักษณ์** เท่านั้น ตัวเลือก 7 หน้าใน mockup เป็นสถานะสำหรับดูแบบ ไม่ใช่ 7 ขั้นตอนที่ต้องผ่านจริง ให้โค้ดและคู่มือใช้ flow ล่าสุด: **จับคู่ URL/รหัสเครื่อง → ตรวจและยืนยันสาขาที่ server ระบุ → ตรวจคำขอใน POS พร้อมกรอก PIN ในหน้าเดียว → เปิดจอลูกค้าเมื่อ server ตรวจผ่าน** เมื่อเปิดแอปที่จับคู่แล้ว เริ่มที่หน้าตรวจ POS พร้อม PIN หน้าเดียว ไม่แสดงหน้าจับคู่ซ้ำ
>
> ทำ Android native shell ให้ครบทุกสถานะ: ตั้งค่าและปุ่มวางรหัส, ยืนยันสาขา, ตรวจ POS/PIN, ดูแลเครื่อง, กู้คืน, โหลดหน้าเว็บ, ขัดข้อง และ guest cover ใช้ส่วนหัว BMS Kiosk, ข้อความสั้นตรงเหตุ, ปุ่มหลักชัดเจน, label ที่อ่านได้, พื้นที่กดอย่างน้อย 44dp, การ scroll และตัวอักษรขยาย รองรับจอแคบโดยไม่ตัดปุ่มสำคัญ หน้าเมนูและราคาเป็น WebView จาก `/kiosk/[token]` หรือ `/retail-kiosk/[token]`; ห้ามสร้างข้อมูลร้าน เมนู ราคา หรือผลชำระใน native UI
>
> ระหว่างจับคู่ครั้งแรก ถ้าผู้ติดตั้งสลับไป LINE เพื่อคัดลอกรหัส ให้ล้าง URL/รหัสที่กรอกไว้และกลับฟอร์มจับคู่ทันทีโดยไม่ผ่านหน้ากู้คืน ปุ่ม “วาง” อ่านคลิปบอร์ดเฉพาะเมื่อกด ตรวจรูปแบบก่อนกรอก ห้ามแสดงหรือ log รหัส หากกำลังรอผลตรวจจาก server หรือเป็นเครื่องที่จับคู่แล้ว ให้คง recovery gate เดิมเมื่อออกจาก foreground
>
> ปุ่มเปิดจอลูกค้าบนหน้าตรวจ POS/PIN ต้องปิดจนพนักงานติ๊กยืนยันว่าได้ตรวจคำขอรอรับและรายการล่าสุด กรอก PIN 6–8 หลัก ตรวจ PIN กับ server ทุกครั้ง และเปิด WebView เฉพาะหลัง PIN และ device status/binding ผ่าน หาก PIN ผิดหรือ request ล้มเหลว ให้ล้าง PIN และกลับหน้าตรวจ POS ที่ต้องยืนยันใหม่ การติ๊กเป็นคำยืนยันของพนักงาน ไม่ใช่หลักฐานจาก server ว่าได้รับคำขอแล้ว
>
> รักษา URL allowlist, tenant/branch binding, PIN revision/lockout, 15-second heartbeat, POS review gate หลัง cold start/guest disposal/ผลส่งคำขอไม่แน่ชัด, retry และ idempotency ฝั่งเว็บ, `FLAG_SECURE`, MDM lock task และ guest WebView isolation ห้ามส่ง device credential ให้ WebView, เปิด POS/cashier authority, ข้าม PIN, reload วน, หรือแสดง “พร้อมสั่ง” เมื่อสถานะไม่พร้อม หาก URL ถูกเพิกถอน, network ล้ม, TLS ผิด หรือ renderer ว่าง ให้แสดงสถานะและทางให้พนักงานช่วยโดยไม่เผย secret
>
> เพิ่มหรือแก้ regression tests สำหรับ: เริ่มเครื่องที่มี/ไม่มี config, วางรหัสเมื่อกดเท่านั้น, ออกไป LINE แล้วกลับ, สาขาไม่ตรง/URL ใช้ไม่ได้, POS review และ PIN อยู่หน้าเดียว, ปุ่มปิดจนยืนยัน, PIN ผิด/หมดสิทธิ์/ถูกเพิกถอน, ไม่มี WebView ก่อน gate ผ่าน, heartbeat และการตอบกลับล่าช้า ตรวจ UI บน emulator disposable ที่ความกว้างปกติและแคบ รวมการ scroll, focus, ขนาดปุ่ม และ accessibility หากไม่มี target hardware/MDM ให้บันทึกว่า **ยังไม่ได้ทดสอบเครื่องจริง** ห้ามอ้างว่าพร้อมใช้ในร้าน
>
> หลังแก้รอบสุดท้าย รัน Android JVM tests, lint, `assembleDebug`, `assembleDebugAndroidTest`, instrumented tests เฉพาะ emulator/เครื่องทดสอบที่ยืนยันว่าปลอดภัย และ `git diff --check` สร้าง **debug APK** พร้อมตรวจ package ID, ลายเซ็น debug และ SHA-256 ระบุ path ที่เปิดได้ หากต้องการ signed release ต้องมีขั้นตอนลงนามที่อนุมัติและทดสอบจริงก่อน ห้ามใช้หรือสร้าง keystore/credential จริงเพื่อทำให้ดูเหมือนพร้อมเผยแพร่
>
> รายงานไฟล์ที่แก้ จำนวน test ผ่าน/ล้ม ผล lint/build/emulator จริง path และ checksum ของ APK แยกข้อจำกัด target hardware, DPC/MDM, WebView จริง, POS/KDS/payment และฐานข้อมูล restore ยืนยันว่าไม่ได้ deploy, ไม่ติดตั้งบนเครื่องร้าน และไม่ใช้ secret จริง
