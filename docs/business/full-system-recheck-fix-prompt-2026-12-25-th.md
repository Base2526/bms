# Prompt: แก้สิ่งที่พบจาก recheck หลังรอบสาม (2026-12-25)

> เอกสารนี้เป็นคำสั่งงาน ไม่ใช่หลักฐานว่าแก้แล้ว ทุกข้อมาจากการอ่านโค้ดที่ `develop` = `0d8a62abb` และเทียบซอร์สซ้ำแล้ว
> แต่ยังไม่ได้รันเพื่อทำซ้ำอาการ ข้อ 3.4 ยังเป็นข้อสงสัย คัดลอกข้อความใต้เส้นทั้งหมดไปใช้ได้เลย

---

แก้ข้อบกพร่องของ BMS POS+ ตามรายการด้านล่าง ทดสอบ และทดสอบซ้ำจนจบ ไม่ต้องถามกลับ เว้นแต่ติดข้อห้าม

## จุดเริ่มต้น

- ทำต่อบน branch `claude/recheck-fixes-20261225` (แตกจาก `0d8a62abb` และมีเอกสารนี้อยู่) · เริ่มด้วย `git fetch` และ `git status` ถ้า `develop` เดินหน้าไปแล้วให้รายงาน
- อ่านก่อน: `AGENTS.md`, `docs/agent-invariants.md`, `scripts/README.md`, `docs/architecture/full-system-recheck-2026-12-24.md`
- รายการนี้เป็นข้ออ้าง เลขบรรทัดอาจเลื่อน ให้ค้นด้วยชื่อฟังก์ชัน ถ้าพิสูจน์แล้วไม่ใช่บั๊กให้ลง `NOT-A-BUG` พร้อมเหตุผล
- เรื่องที่เจ้าของตัดสินใจแล้วใน ledger รอบสาม (หัวข้อ Decisions for the owner) ห้ามเปลี่ยน
- พาธย่อเริ่มจาก `apps/web/` เว้นแต่ระบุเป็นอย่างอื่น

## ข้อห้าม

- ห้าม reset, stash, checkout ทับ, ลบ หรือย้อนงานที่มีอยู่
- ห้าม deploy, SSH, apply migration หรือเขียนข้อมูลกับฐานจริง ใช้เฉพาะฐานที่ `npm run test:db:suite` สร้าง
- ห้ามเรียก provider จริง หรือส่งอีเมล/LINE/Slack จริง
- ห้าม commit secret, `.env*`, token, PIN, ข้อมูลลูกค้า หรือ database dump · ห้ามพิมพ์ค่าใน `.env.prod` ให้ดูได้เฉพาะชื่อตัวแปร
- ห้ามลบเทส, skip, ลด assertion หรือแก้ production code เพียงให้ mock เก่าผ่าน
- ใช้ `npm` เท่านั้น · ห้าม amend, force-push, merge

## 1. ทำก่อน

### 1.1 อีเมลจากฟอร์ม Support ถูกส่งไปโดเมนของคนอื่น
- **ที่:** `graphql/resolvers.ts` `createSupportTicket`: `to: process.env.SUPPORT_TO_EMAIL ?? "support@yourdomain.com"` · `app/(main)/pdpa/page.tsx` และ
  `app/(main)/support/page.tsx` แสดงที่อยู่เดียวกันทั้งไทยและอังกฤษ
- **อาการ:** ไม่มี compose ไฟล์ใดส่ง `SUPPORT_TO_EMAIL` เข้า `web` ค่าจึงว่างเสมอ ชื่อ อีเมล เบอร์โทร และข้อความของผู้ติดต่อถูกส่งออกไปนอกระบบ ·
  คนที่ใช้สิทธิ PDPA ก็ได้ที่อยู่ผิด · ตั๋วยังอยู่ในตาราง `support_tickets` จึงไม่หาย
- **แก้:** ใช้ `NEXT_PUBLIC_SUPPORT_TO_EMAIL` ซึ่ง compose ส่งให้อยู่แล้วและ `lib/bms/supportDiagnostics.ts` ใช้อยู่ · ถ้าว่างให้ไม่ส่ง และบันทึก log ที่ไม่มีข้อมูลส่วนตัว ·
  หน้าเว็บที่ไม่มีค่าให้ชี้ไปฟอร์ม `/support` · ลบที่อยู่ตัวอย่างออกจากโค้ดที่ใช้จริงทั้งหมด · ดู fallback ใน `app/(main)/data-deletion/page.tsx` ด้วย และถามเจ้าของว่ายังใช้ที่อยู่นั้นไหม
- **เทส:** ไม่มีค่า → ไม่เรียกตัวส่ง และตั๋วยังถูกบันทึก · มีค่า → ส่งไปค่านั้น · ไม่มี `yourdomain.com` ใน `app`, `lib`, `graphql`

### 1.2 การแจ้งเตือนระบบล่มไม่มีวันส่ง เพราะ compose ไม่ส่งค่าให้
- **ที่:** `lib/log/alertSlackServer.ts` และ `lib/bms/failureAlert.ts` อ่าน `SLACK_WEBHOOK_URL` แต่ไม่มีใน `docker-compose.yml`, `.prod.yml`, `.dev.yml`
- **อาการ:** ตั้งค่าใน `.env.prod` แล้วก็ยังเงียบ ทั้ง process ล่ม, route ล้ม, หน้าจอ POS ล้มหลายเครื่อง และการขายที่ไม่รู้ผล ·
  `docs/agent-invariants.md` เขียนกฎนี้ไว้แล้ว (ต้องมีใน `environment:` ของ `web` ทุกไฟล์)
- **แก้:** เพิ่ม `SLACK_WEBHOOK_URL`, `BMS_FAILURE_ALERT_COOLDOWN_MINUTES`, `BMS_BARCODE_LOOKUP_API_KEY`, `RETAIL_LOCAL_MACOS_ARM64_DOWNLOAD_URL`,
  `RETAIL_LOCAL_MACOS_X64_DOWNLOAD_URL` แบบ `${X:-}` ในสามไฟล์ · ตรวจว่าโค้ดตีความค่าว่างเหมือนไม่ได้ตั้ง
- **เทสใหม่:** เทียบ `process.env.X` ที่โค้ด `web` ใช้ กับ `environment:` ของ `web` ตัวที่ตั้งใจไม่ส่งต้องอยู่ในรายการยกเว้นพร้อมเหตุผล (เช่น `ETAX_*`, `FLASH_*`, `KERRY_*`, `NEXTAUTH_SECRET`,
  `VERCEL_URL`) · ห้ามเปิดฟีเจอร์ที่ยังไม่พร้อมด้วยการแก้นี้
- **ไม่ทำแทน:** เจ้าของต้องใส่ค่าใน `.env.prod` เอง ให้เขียนลงรายงาน

### 1.3 หลังบ้านคืนเงินมัดจำได้ทั้งที่มัดจำยังเปิด
- **ที่:** `lib/bms/payments.ts` `setStatus` (ใช้โดย `refundPayment`) ไม่เรียก `hasOpenDepositInTx`
- **อาการ:** บิล 1,000 มัดจำ 500 → หลังบ้านกดคืน 500 → มัดจำยัง `OPEN` ว่าจ่ายแล้ว 500 → เก็บส่วนที่เหลือไม่ได้ตลอดไป (`ยอดที่รับไว้แล้วไม่ตรง (คาด 500 พบ 0)`)
- **ตัวชักนำ:** `lib/bms/actionCenter.ts` `paymentConflicts` นับมัดจำที่เปิดอยู่ทุกใบเป็นเหตุ CRITICAL แล้วพาไปหน้าที่มีปุ่มคืนเงิน ให้ตัดออร์เดอร์ที่มีมัดจำ `OPEN` ออก
- **แก้:** ปฏิเสธการคืนเมื่อมัดจำของออร์เดอร์ยัง `OPEN` พร้อมบอกให้ไปปิดที่ POS ทั้ง REST, GraphQL และหน้า `/admin/payment` · อ่าน `order_id` ก่อน แล้วล็อกมัดจำก่อน payment
  เพราะการปิดบิลล็อกมัดจำ → ออร์เดอร์ → payment
- **ต้องยังทำได้:** คืนเงินโอนหรือเงินที่ไม่ได้ออกจากลิ้นชักจากหลังบ้าน หลังมัดจำ `CANCELLED` แล้ว
- **เทส:** `deposit-recheck-db` (รวม refund ชนกับ settle พร้อมกัน ต้องไม่มี `40P01`), `phase1-action-center`

### 1.4 เงินสดมัดจำที่คืนจากลิ้นชักแล้ว คืนซ้ำได้อีก (แก้ก่อน deploy ครั้งถัดไป)
- **ที่:** `lib/bms/deposits.ts` `closeDeposit` บันทึกเงินออกจากกะ แต่ไม่แตะ `bms_payments`
- **อาการ:** ปิดมัดจำเงินสด 500 → ลิ้นชักถูกต้อง แต่ payment ยัง `CONFIRMED` และ `refunded_amount = 0` → หลังบ้านกดคืน 500 ได้อีก · รายงานรับเงินแสดงว่ายังไม่คืน
- **มากับ:** `bfe1c39a2` (Base2526/bms#523) รุ่นที่บันทึกว่าใช้บน production ล่าสุดคือ `4f2af9087` ยังไม่มีโค้ดนี้ ตรวจอีกครั้งก่อนสรุปว่าไม่ต้องซ่อมข้อมูล
- **แก้:** ใน transaction เดียวกัน ตั้ง `refunded_amount` และ `refunded_at` ของ payment เงินสดที่จ่ายคืน คงสถานะ `CONFIRMED` เพราะรายงานยอดขายสุทธิหัก `REFUNDED` ·
  `setStatus` และปุ่มต้องปฏิเสธรายการที่คืนครบแล้ว · คำนวณ `owedCash` ใหม่ไม่ให้ลบยอดที่บันทึกซ้ำสองครั้ง · ไล่ดูทุกที่ที่อ่าน `refunded_amount` ก่อนเปลี่ยน
- **เทส:** `deposit-recheck-db`: ปิด → คืนอีกครั้งถูกปฏิเสธ · ปิดซ้ำได้ผลเดิมและ `refundableCash` ไม่ติดลบ · รายงานรับเงินแสดงคืน 500 · ยอดลิ้นชักไม่เปลี่ยน

### 1.5 หน้าหลังบ้านเปิด ย้าย หรือรวมโต๊ะที่มีการจองไม่ได้เลย
- **ที่:** `app/api/bms/board-game/sessions/route.ts`, `sessions/[id]/route.ts` และ `app/(admin)/admin/board-game/page.tsx` (`submitOpen`, `sessionAction`, `relocateSeating`)
- **อาการ:** รอบสามเพิ่ม `BoardGameReservationConflictError` ที่ต้องยืนยัน POS และ Mobile แก้แล้ว แต่หลังบ้านตอบ 400 "กรุณายืนยัน" โดยไม่มีปุ่มยืนยัน ·
  โค้ดนี้อยู่ใน `4f2af9087` แล้ว จนกว่าจะแก้ให้เปิดโต๊ะจาก POS
- **แก้:** ตอบ 409 พร้อม `status: "RESERVATION_CONFLICT"` แล้วให้หน้าถามยืนยันและส่งซ้ำด้วย `allowReservationConflict: true` กับคีย์ใหม่ แบบเดียวกับ `components/pos/BoardGamePanel.tsx`
- **เทส:** `board-game-reservation-hold-db` และสโมคเบราว์เซอร์ของหน้าหลังบ้าน (เปิด ย้าย รวม)

### 1.6 แคมเปญตัดลูกค้าทิ้งทั้งเดือนเพราะปัญหาชั่วคราวของร้าน
- **ที่:** `lib/bms/retentionCampaigns.ts` `eligibilityOf`, `approveRetentionCampaign`, `dispatchRetentionCampaignRecipient`
- **อาการ:** ช่อง LINE ที่ไม่ใช่ `connected` ทำให้ผู้รับเป็น `SUPPRESSED` ซึ่งไม่มีทางกลับ และลูกค้าเข้าแคมเปญอื่นในเดือนนั้นไม่ได้ · สถานะนี้เกิดง่าย: ไม่มีข้อความเข้า 3 วัน (`no_events`),
  ส่งล้มครั้งเดียว, หรือมีคนยิง webhook ลายเซ็นผิดหนึ่งครั้ง · คูปองที่ยังไม่เริ่ม, นอกช่วงเวลา, แคมเปญพัก และ URL ที่ไม่ใช่ https ก็ให้ผลเดียวกัน
- **แก้:** แยกเหตุของร้าน (`CHANNEL_UNAVAILABLE`, `PLANNING_REFERENCE_UNAVAILABLE`, `OUTSIDE_SCHEDULE`, `PUBLIC_URL_UNAVAILABLE`, `CAMPAIGN_PAUSED`) ออกจากเหตุของลูกค้า
  - ตอนอนุมัติ: rollback คืนเหตุผล แคมเปญยังเป็นร่าง
  - ก่อน claim: rollback ผู้รับยัง `QUEUED`
  - หลัง claim แต่ยังไม่เรียก provider: `SENDING` → `QUEUED` · ถ้าเรียกไปแล้วห้ามย้อน
  - เหตุของลูกค้า (ไม่ยินยอม, opt-out, ระดับสมาชิก, เคสเปลี่ยน) ยังเป็น `SUPPRESSED`
  - ตัดสินว่าช่องใช้ได้จาก `active` และมี token และไม่ใช่ `token_expired` ไม่ใช่ทุกสถานะสุขภาพ
- **หน้าเดียวกัน:** `app/(admin)/admin/retention-campaigns/page.tsx` เปลี่ยน `draftKey` เฉพาะเมื่อได้ `DRAFT` ถ้าคำตอบหายแล้วแก้ฟอร์มจะได้ `IDEMPOTENCY_CONFLICT` จนกว่าจะโหลดหน้าใหม่
  ให้เปลี่ยนคีย์เมื่อได้ `IDEMPOTENCY_CONFLICT` หรือ `CANCELLED` และบอกให้ดูรายการแคมเปญก่อน
- **เทส:** `retention-campaign-fairness-db` ครบทุกเหตุ และผู้รับหนึ่งคนไม่ได้รับสองข้อความ

## 2. ผลกระทบปานกลาง

1. **ภาพรวมกะหักบิลเงินสดที่ void แล้วซ้ำ** · `lib/bms/pos.ts` `posShiftOverviewBaseSql` ส่วน `cash_refunds` ไม่มี `pr.is_void = FALSE` ต่างจาก `POS_SHIFT_CASH_SQL` · เงินทอนตั้งต้น 1,000
   ขาย 100 แล้ว void → หน้าภาพรวมบอก 900 แต่ POS บอก 1,000 (เฉพาะกะที่ยังเปิด) · **เทส:** `pos-cash-formula`, `pos-shift-ops-db`
2. **รายงานคอมมิชชันผ่าน GraphQL ไม่จำกัดสาขา** · `graphql/bmsMobileOperations.ts` `bmsCommissionReport` ไม่ส่ง `allowedLocationIds` และค่าเริ่มต้นคือทุกสาขา · ledger รอบสามลง `VERIFIED`
   แต่ตรวจเฉพาะ REST · **แก้:** ส่งขอบเขตสาขา และทำพารามิเตอร์ใน `lib/bms/commission.ts` ให้บังคับ · **เทส:** `record-branch-scope-db` · แก้แถวใน ledger ด้วย
3. **ปิดมัดจำค้างแล้วยกเลิกออร์เดอร์ที่จ่ายครบ** · `closeDeposit` → `cancelOrderInTx` รับทั้ง `PENDING`, `PAID`, `PACKING` · เกิดกับข้อมูลเก่าที่สลิปเต็มยอดถูกยืนยันทับมัดจำ ·
   **แก้:** ยกเลิกเฉพาะ `PENDING` ถ้าเลยแล้วให้ปิดเฉพาะมัดจำ และคืนได้เฉพาะเงินของมัดจำเอง · ใส่ `SELECT` นับแถวที่เข้าข่ายใน ledger ให้เจ้าของรันเอง · **เทส:** `deposit-recheck-db` กับ `PAID` และ `SHIPPED`
4. **Sales ให้ผู้ช่วย AI สรุปแชทของคนอื่นได้** · `summarize_conversation` ใน `lib/bms/tools/catalog.ts` เรียก `getConversation` และ `listMessages` โดยไม่ส่ง `restrictedUserId` ·
   **แก้:** ใช้ `staffInboxMutationOptions(ec)` เหมือน tool ข้างเคียง · **เทส:** `inbox-conversation-access`
5. **คิวติดตามลูกค้าแสดงยอดซื้อทุกสาขาและแชทของคนอื่น** · `bmsFollowupQueue` → `listFollowupQueue` · **แก้:** ใช้ `inboxReadScopeSql` กับ Sales และกรองยอด/จำนวนตามสาขาแบบ Customer 360 ·
   ตรวจว่า `score` ไม่เผยยอดที่ซ่อน · **เทส:** `customer-branch-scope-db`
6. **ลูกค้าบอร์ดเกมกดเรียกพนักงานแล้วแท็บเล็ตไม่เตือน** · `mintPosRealtimeTicket` ใน `lib/bms/realtimeAuth.ts` ไม่มี `board_game.session.manage` แต่ event `board_game.table_call.*` และ
   `board_game.waitlist.changed` บังคับ และ Mobile ไม่มี polling สำรอง · **แก้:** เพิ่มสิทธิ์ใน ticket (ยังจำกัดสาขาของเครื่อง) ·
   **เทส:** `realtime-subscription-auth` ตรวจทุก subscription ที่ Mobile ใช้ ด้วยรายการสิทธิ์จริงของ ticket
7. **คนที่จำกัดสาขานำเข้าใบสรุปเดลิเวอรีแล้วทำของทั้งร้านเพี้ยน** · `lib/bms/deliverySettlements.ts` · ส่งได้เฉพาะแถวสาขาตัวเอง แต่ตัวหา "รายการที่หายไป" นับทุกสาขา จึงเป็น `MISMATCH`
   และเลขอ้างอิงถูกใช้ไปจนสำนักงานใหญ่นำเข้าไม่ได้ · **แก้:** ปฏิเสธ `import_manual` สำหรับบัญชีที่จำกัดสาขา ใช้กฎเดียวกับการตั้งค่าที่ใช้ร่วมทั้งร้าน และซ่อนปุ่ม · **เทส:** `delivery-branch-scope-db`
8. **deploy ใช้ image ที่ฝัง `NEXT_PUBLIC_*` ค่าเก่า** · `deploy/cloud/deploy.sh` ฟังก์ชัน `built` และ `HAS_IMAGES` ดูแค่ commit · build แล้วส่งไม่สำเร็จหรือตอบ `no` → แก้ `.env.prod` ทั้งสองเครื่อง →
   สั่งใหม่ → ข้าม build และขึ้นค่าเดิมโดยไม่เตือน · **แก้:** ใส่ label เป็น digest ของค่า `NEXT_PUBLIC_*` ตอน build แล้วเทียบทั้งในเครื่องและบนเซิร์ฟเวอร์ ไม่ตรงให้ build ใหม่ ห้ามพิมพ์ค่า ·
   bash 3.2 ต้องใช้ได้ · **เทส:** `cloud-deploy` และอัปเดตคู่มือ Windows/Mac
9. **payment ของมัดจำจองโต๊ะและแพ็กบอร์ดเกมไม่มี event สด** · `bms_realtime_payments_trigger` ใน `9.71` หาสาขาจากออร์เดอร์เท่านั้น เมื่อ `order_id` เป็น NULL event ถูกปฏิเสธและค้าง `FAILED` ใน outbox ·
   **แก้:** migration ใหม่ (เลขว่างตอนเขียนคือ `10.186`) หาสาขาจากการจอง ถ้าไม่มีสาขา (เช่น แพ็กที่ใช้ได้ทั้งร้าน) ให้ข้าม event แบบสาขาแต่ยังส่ง `dashboard.invalidated` ·
   **ระวัง:** function เป็นของ `bms_realtime_dispatcher` ต้อง `GRANT SELECT` คอลัมน์ที่อ่านให้ครบ ไม่งั้นการรับเงินจะ rollback · **เทส:** `realtime-domain-db`
10. **ร้านเดียวกินคิวลองใหม่ของ Meta ทั้งรอบ** · `runMetaInboundBatch` ใน `lib/bms/metaInboundJobs.ts` วนร้านแรกจนเต็มโควตา และ error นอก `try` หยุดร้านที่เหลือ ·
    **แก้:** หยิบร้านละหนึ่งงานต่อรอบ เรียงร้านตามงานที่รอนานสุด และจับ error แยกร้าน · **เทส:** `inbox-durability-db`

## 3. เดลิเวอรี (ยังไม่มีร้านใช้จริง แต่ต้องแก้ก่อนเปิด pilot)

ไฟล์อยู่ใน `lib/bms/deliveryPlatforms/` เทสหลักคือ `delivery-platform-hardening-db`

1. **โดน 429 ครั้งเดียว ออร์เดอร์ใหม่ไม่เข้าอีก** · `eventWorker.ts` ตั้ง `RATE_LIMITED` แล้ว `recheckIntegrationInTx` รับเฉพาะ `HEALTHY`/`DEGRADED` แม้ลองใหม่สำเร็จ · **แก้:** รับ `RATE_LIMITED` ด้วย
   ทั้งที่นี่และการเปิดรับอัตโนมัติใน `intake.ts` · `AUTH_FAILED` ยังต้องบล็อก
2. **กดพร้อมส่งและส่งมอบได้ทั้งที่แพลตฟอร์มยกเลิกแล้ว** · `orderOperations.ts` ดูแค่ `local_status` · **แก้:** หลังล็อกแถว ถ้า `provider_status` เป็น `CANCELLED`, `REJECTED` หรือ `EXPIRED`
   ให้คืน `PROVIDER_CANCELLED` และเพิ่มข้อความใน REST, GraphQL และ Mobile
3. **event ยกเลิกปิดไม่ได้ตลอดไป** · `eventWorker.ts` ตั้ง `ACTION_REQUIRED` ทุกครั้งที่ลองใหม่ แม้ยกเลิกในร้านแล้ว · **แก้:** ถ้าสองฝั่งเป็น `CANCELLED` ให้ `PROCESSED` และเพิ่มปุ่ม "จัดการแล้ว"
   ที่มีสิทธิ์และ audit สำหรับ `PROVIDER_CANCELLED_BEFORE_INTAKE` และ `TERMINAL_STATE_CONFLICT`
4. **ต้องพิสูจน์ก่อน: deadlock ระหว่าง worker กับพนักงาน** · worker ล็อก integration → order ส่วน POS ล็อก order แล้ว insert command ซึ่งต้องล็อก integration ผ่าน FK · เขียนเทสสอง connection
   ถ้าเกิด `40P01` ให้ใช้ `FOR NO KEY UPDATE` ใน `recheckIntegrationInTx`
5. **หยุดรับออร์เดอร์ที่ต้องทำเองบนแพลตฟอร์มไม่ขึ้นแจ้งเตือน** · `lib/bms/actionCenter.ts` `pause_failures` ใช้ `MANUAL_ACTION_REQUIRED` แต่ค่าจริงของตารางนี้คือ
   `MANUAL_PROVIDER_ACTION_REQUIRED` · บรรทัดของ `failed_commands` ถูกแล้วห้ามแก้ · **เทส:** `phase1-action-center`

## 4. ผลกระทบต่ำ

1. **ลงค่าใช้จ่ายซ้ำหลังเปลี่ยนกะ** · `graphql/bmsPosDevice.ts` ใช้กะที่เปิดอยู่ก่อน `input.shiftId` ตรงข้ามกับ REST การยิงซ้ำจึงได้ conflict แทนผลเดิม · ใช้ลำดับแบบ REST และให้ Mobile ส่ง `shiftId` ·
   `bmsPosSale` มีลำดับเดียวกัน ให้ตรวจด้วย
2. **ไฟล์ export กะขาดบิลเว็บที่มาปิดที่ POS** · `getPosShiftExportData` กรอง `o.channel = 'pos'` ทำให้ยอดรวมไม่ตรงกับรายการ · เอาตัวกรองออกเฉพาะ query รายการบิล
3. **สาขาปลายทางไม่รู้ว่ามีของโอนมา** · `bms_realtime_transfer_trigger` ส่ง `sent` ให้สาขาต้นทางเท่านั้น · แก้ใน migration เดียวกับ 2.9 ให้ส่งถึงทั้งสองสาขา
4. **ข้อความเดิมที่พิมพ์ใหม่ภายหลังขึ้นว่าส่งแล้วแต่ไม่ได้ส่ง** · `requestKey` ใน `app/(admin)/admin/inbox/inboxDrafts.ts` · เมื่อช่องข้อความว่างและไม่มีไฟล์แนบ ให้ล้าง `request`
   การกดส่งซ้ำของข้อความที่ยังไม่ถูกแก้ต้องใช้คีย์เดิม
5. **บันทึก token ไม่สำเร็จแต่ขึ้นว่าเชื่อมต่อได้** · `submit` ใน `app/(admin)/admin/settings/page.tsx` ทดสอบต่อด้วย token เก่า · หยุดเมื่อ mutation ไม่มี `data`
6. **เอกสารไม่ตรง**
   - `docs/architecture/scheduler.md` บอก Node 22 (จริงคือ 24) และสั่ง build `scheduler` ด้วยไฟล์ prod ซึ่งขัดกับกฎห้าม build บนเซิร์ฟเวอร์ · สคริปต์ deploy ไม่อัปเดต `scheduler` ให้ ต้องเขียนไว้ใน `cloud-deploy.md`
   - `CLAUDE.md` หลายแถวยังบอกว่าไม่ได้ apply บน production แต่บันทึก 2026-12-24 บอกว่า readiness ครบและ `10.184`/`10.185` apply แล้ว · แก้เฉพาะไฟล์ที่มีหลักฐาน
     ไฟล์ที่อยู่ใน `READINESS_EXEMPTIONS` ให้เขียนว่ายังไม่ได้ตรวจ

## วิธีทำงาน

- ลำดับ: หมวด 1 → 2 → 3 → 4
- ทุกข้อ: อ่านโค้ดและผู้เรียกทุกทาง (REST, GraphQL, AI tool, Mobile, Desktop, หลังบ้าน) → เทสที่ล้มก่อน → แก้น้อยที่สุด → เทสแคบ → ชุดเต็ม
- service ที่ได้พารามิเตอร์หรือ error ใหม่ ต้องค้นผู้เรียกทั้ง repo ข้อ 1.5 และ 2.2 เกิดจากแก้ผู้เรียกไม่ครบ
- ถ้าเทสใหม่ผ่านตั้งแต่แรก ให้ commit ก่อน แล้วทำโค้ดให้พังเพื่อพิสูจน์ว่าเทสจับได้ ตรวจ SHA-256 หลังคืนไฟล์
- รันชุดที่ไม่พึ่งกันพร้อมกันได้ แต่ห้ามรัน DB suite สองรอบพร้อมกัน และห้ามแก้ซอร์สระหว่างรอบสุดท้าย
- migration: ตรวจเลขว่างอีกครั้ง, รันซ้ำได้, ลงใน `scripts/schemaReadiness.mts` หรือ exemption พร้อมเหตุผล, อัปเดต `database.md`, `CLAUDE.md`, `CLAUDE.local.md`
- แก้ GraphQL schema: `npm run schema:export` และสร้าง `apps/mobile/src/graphql/generated.ts` ใหม่

## ยังไม่มีใครตรวจ

ตรวจต่อถ้าทำข้อข้างบนครบ ไม่งั้นให้ลง ledger ว่ายังไม่ได้ตรวจ

- ย้ายสาขาของเครื่อง POS ขณะกะยังเปิด (`upsertPosDevice`): มัดจำและกะอาจอยู่คนละสาขา
- ยกเลิกโต๊ะบอร์ดเกมเมื่อกลุ่มหนึ่งจ่ายแล้วแต่อีกกลุ่มเดินออก: มัดจำที่เหลือไปไหน
- คืนสินค้าของออร์เดอร์เว็บที่มาปิดที่ POS (`processPosReturn`)
- สิทธิ์ของไฟล์ใน `/api/files/[id]`

## เกณฑ์จบงาน

1. ทุกข้อในหมวด 1–4 มีผลสรุปพร้อมหลักฐาน
2. บน commit สุดท้าย: `npm run gate` exit 0, `npm run test:db:suite` exit 0 และชุด Mobile/Desktop/Kiosk ที่ถูกกระทบผ่าน
3. หน้าที่แก้ตรวจในเบราว์เซอร์ที่ 1280px และ 390px ทั้งไทยและอังกฤษ
4. `git diff --check` สะอาด, เลข migration ไม่ซ้ำ, `schema.graphql` และ readiness ตรงกับโค้ด
5. ledger ใหม่ `docs/architecture/full-system-recheck-2026-12-25.md` หนึ่งแถวต่อประเด็น ใช้เฉพาะ `TODO`, `IN-PROGRESS`, `FIXED`, `VERIFIED`, `NOT-A-BUG`, `BLOCKED(เหตุผล)` ·
   `VERIFIED` ใช้ได้เมื่อมีเทสที่ตรวจอาการนั้นตรง ๆ **ในทุกทางเข้าที่กระทบ** · เพิ่มลิงก์ใน `CLAUDE.md`
6. commit แยกตามเรื่อง ตรวจ secret แล้ว push branch

## รายงานสุดท้าย

ภาษาไทยไม่เกินหนึ่งหน้า: ความพร้อม production, บั๊กที่แก้, ผลเทสพร้อมจำนวนและ exit code, สิ่งที่ยัง BLOCKED, ค่าที่เจ้าของต้องใส่ใน `.env.prod`,
เรื่องที่เจ้าของต้องตัดสินใจ, commit และ branch · ห้ามสรุปว่าพร้อม production จากผลบนเครื่อง dev
