export type KioskFlowLang = "th" | "en";
type Copy = Record<KioskFlowLang, string>;

export type KioskFlowNode = {
  id: string;
  icon: string;
  title: Copy;
  detail: Copy;
  narration: Copy;
  lesson: string;
  role: "installer" | "guest" | "staff" | "manager";
  tone?: "green" | "orange" | "purple" | "red";
};

// One assisted Android Restaurant TAKEAWAY walkthrough. The diagram never mutates a shop record.
export const kioskFlowLanes: { label: Copy; nodes: KioskFlowNode[] }[] = [
  { label: { th: "เตรียมร้านและเครื่อง", en: "Prepare shop and device" }, nodes: [
    {
      id: "catalog-branch", icon: "▦", role: "installer", lesson: "kiosk-prepare-branch",
      title: { th: "สินค้าและสาขา", en: "Catalog & branch" },
      detail: { th: "ราคา ตัวเลือก ครัว และคิว", en: "Price, options, kitchen, queue" },
      narration: { th: "ผู้ติดตั้งเปิดรายการที่ขายบนร้านอาหาร ตรวจราคา ตัวเลือก สต็อก และสถานีครัว ตั้งสาขาและเลขคิวรับของ การตั้งค่าเหล่านี้ยังไม่สร้างยอดขาย", en: "The installer enables restaurant items, checks prices, options, stock and kitchen stations, then configures the branch and pickup queue. Setup does not create a sale." },
    },
    {
      id: "pos-shift", icon: "⌑", role: "staff", lesson: "kiosk-prepare-branch",
      title: { th: "POS และกะ", en: "POS & shift" },
      detail: { th: "สิทธิ์และ cashier PIN", en: "Permission & cashier PIN" },
      narration: { th: "จับคู่ POS กับสาขา เปิดกะ และให้พนักงานจริงมีสิทธิ์ขายกับ cashier PIN ของตน PIN ดูแลจอ Kiosk ไม่ใช้รับคำขอหรือรับเงิน", en: "Pair POS to the branch and open a shift. A real cashier needs the sell permission and their own PIN. The Kiosk maintenance PIN cannot accept requests or take payment." },
    },
    {
      id: "pair-device", icon: "▣", role: "installer", lesson: "kiosk-pair-device", tone: "purple",
      title: { th: "จับคู่ Android", en: "Pair Android" },
      detail: { th: "credential, PIN, ใบทดสอบ LAN", en: "Credential, PIN, LAN test" },
      narration: { th: "ลงทะเบียนหนึ่งเครื่องต่อหนึ่ง device record ใส่ credential และ PIN ดูแลจอของเครื่องนั้น ตรวจสาขาจาก server แล้วทดสอบ LAN printer ใบที่ออกเป็นใบทดสอบ ไม่ใช่ใบเสร็จขาย", en: "Register one device record per physical screen, pair its credential and maintenance PIN, verify the server-returned branch, and test the LAN printer. Its test page is not a sale receipt." },
    },
  ] },
  { label: { th: "ลูกค้าสั่ง · พนักงานปิดบิล", en: "Guest orders · cashier settles" }, nodes: [
    {
      id: "review", icon: "≡", role: "guest", lesson: "kiosk-request-pos",
      title: { th: "ตรวจรายการ", en: "Review items" },
      detail: { th: "ยอด quote ยังไม่ใช่ยอด POS", en: "Quote is not final POS total" },
      narration: { th: "ลูกค้าเลือก TAKEAWAY ตรวจเมนู จำนวน ตัวเลือก สาขา และยอด quote จาก server ยอดนี้เป็นราคาอ้างอิง ยังไม่กันสต็อกและยังไม่ใช่ยอดชำระสุดท้าย", en: "The guest selects TAKEAWAY and reviews items, quantities, options, branch and server quote. This is an estimate. It does not reserve stock or establish the final POS amount." },
    },
    {
      id: "submit", icon: "→", role: "guest", lesson: "kiosk-request-pos",
      title: { th: "ส่งคำขอ", en: "Submit request" },
      detail: { th: "รหัสคำขอ ≠ เลขคิว", en: "Request code ≠ queue" },
      narration: { th: "ลูกค้ากดส่งให้พนักงานตรวจหนึ่งครั้ง แล้วเก็บรหัสคำขอไว้ รหัสนี้ใช้ตามคำขอ ไม่ใช่เลขคิว ใบเสร็จ หรือหลักฐานว่าจ่ายแล้ว", en: "The guest submits once for staff review and keeps the request code. That code tracks the proposal; it is not a pickup number, receipt or payment evidence." },
    },
    {
      id: "accept-kitchen", icon: "♨", role: "staff", lesson: "kiosk-request-pos", tone: "orange",
      title: { th: "รับและส่งครัว", en: "Accept & send kitchen" },
      detail: { th: "พนักงานตรวจราคาและ PIN", en: "Staff recheck & PIN" },
      narration: { th: "พนักงานค้นรหัสใน POS ตรวจราคาและสาขาล่าสุด แล้วใช้ cashier PIN รับคำขอ การรับกันสต็อกและส่งครัวทันทีใน flow assisted แต่ยังไม่ได้รับเงิน", en: "Staff find the code in POS, recheck branch and current price, and accept with their cashier PIN. Assisted acceptance reserves stock and sends kitchen work immediately, before payment." },
    },
    {
      id: "pos-payment", icon: "฿", role: "staff", lesson: "kiosk-request-pos", tone: "green",
      title: { th: "รับเงินที่ POS", en: "Settle in POS" },
      detail: { th: "ยอดสุดท้ายและหลักฐานจริง", en: "Final amount & real evidence" },
      narration: { th: "แคชเชียร์เปิดบิลที่ผูก ตรวจยอด ภาษีและส่วนลดสุดท้าย รับเงินจริงและยืนยันใน POS ด้วย PIN ของตน การยืนยันยอดบน Kiosk หรือการสแกน QR ไม่ทำให้บิลนี้ชำระแล้ว", en: "The cashier opens the linked check, verifies its final amount, tax and discount, takes the tender and confirms settlement in POS with their own PIN. A Kiosk quote or QR scan does not mark this bill paid." },
    },
  ] },
  { label: { th: "หลักฐาน ส่งมอบ และกู้ปัญหา", en: "Evidence, pickup and recovery" }, nodes: [
    {
      id: "receipt-queue", icon: "▤", role: "staff", lesson: "kiosk-queue-receipt", tone: "green",
      title: { th: "ใบเสร็จและคิว", en: "Receipt & queue" },
      detail: { th: "จากบิล POS ที่ขายสำเร็จ", en: "From settled POS bill" },
      narration: { th: "ตรวจบิลขายสำเร็จและ payment ที่ยืนยันใน POS แล้วตรวจใบเสร็จของบิลนั้นแยกกัน ถ้าสาขาเปิดคิวและระบบออกเลขแล้วจึงแจ้งเลขคิวจริง Android แสดง PAID จากหลักฐานบิลและเงินบน server แม้เครื่องพิมพ์ขัดข้อง แต่ยังไม่พิมพ์ใบเสร็จขาย", en: "Verify the completed POS bill and confirmed payment, then check its receipt separately. Give a pickup number only when the branch queue issues one. Android reads PAID from server sale and payment evidence even if printing fails, but cannot print the sale receipt." },
    },
    {
      id: "pickup-status", icon: "✓", role: "staff", lesson: "kiosk-queue-receipt", tone: "green",
      title: { th: "พร้อมรับ / รับแล้ว", en: "Ready / collected" },
      detail: { th: "KDS หรือพนักงานเปลี่ยน", en: "KDS or staff updates" },
      narration: { th: "ครัวหรือพนักงานเปลี่ยนสถานะเป็นกำลังเตรียม พร้อมรับ และรับแล้วตามงานจริง จอไม่คาดเวลาเอง หากคิวไม่ออกให้ตามบิลเดิม ไม่ขายใหม่", en: "Kitchen or staff update preparing, ready and collected from actual work. The screen does not infer status from elapsed time. If the queue fails, recover on the same bill without another sale." },
    },
    {
      id: "trace-report", icon: "▥", role: "manager", lesson: "kiosk-manager-report", tone: "purple",
      title: { th: "Trace และรายงาน", en: "Trace & report" },
      detail: { th: "เวลาเสนอ ≠ เวลาจ่าย", en: "Submitted ≠ paid time" },
      narration: { th: "ผู้จัดการค้นรหัสคำขอ ตรวจบิล ครัว payment ใบเสร็จและคิวตามหลักฐานที่มี รายงานนับคำขอตามเวลาส่งและบิลตามเวลาจ่าย ยอดขายสุทธิแยก Kiosk ยังระบุไม่ได้", en: "The manager traces the code to available check, kitchen, payment, receipt and queue evidence. Reports use submission time for requests and POS payment time for bills. Kiosk-only net revenue remains unallocated." },
    },
    {
      id: "recover", icon: "!", role: "staff", lesson: "kiosk-recovery", tone: "red",
      title: { th: "กู้คำขอเดิม", en: "Recover existing request" },
      detail: { th: "timeout, reboot, printer เสีย", en: "Timeout, reboot, printer" },
      narration: { th: "เมื่อจอหลุดหรือส่งคำขอไม่แน่ใจ พนักงานตรวจ POS และใช้ PIN ดูแลจอก่อนล้าง attempt บนเครื่อง เครื่องพิมพ์เสียไม่ย้อนเงินหรือบิล QR self-checkout ยังปิดและ pilot ยัง No-Go", en: "After an uncertain submit or reboot, staff inspect POS and use the maintenance PIN before clearing the device attempt. Printer failure never reverses the sale. QR self-checkout stays off and the pilot remains No-Go." },
    },
  ] },
];

export const kioskFlowNodes = kioskFlowLanes.flatMap((lane) => lane.nodes);
