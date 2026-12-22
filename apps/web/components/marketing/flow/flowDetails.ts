type Copy = { step: string; actors: string; requirements: string };
type FlowDetail = { href: string; th: Copy; en: Copy };

// Keep a node's next step and release boundary beside its destination. Existing
// lessons are used where they cover the node; the remaining destinations have
// their own /how-it-works/details/[id] page.
export const flowDetails: Record<string, FlowDetail> = {
  "ch-line": {
    href: "/how-it-works/details/ch-line",
    th: { step: "ข้อความเข้า Inbox; ผู้ช่วย AI ตรวจข้อมูลผ่านเครื่องมือที่อนุมัติ แล้วส่งต่อให้คนตรวจเมื่อจำเป็น", actors: "ลูกค้า · ผู้ดูแล LINE OA · พนักงานตอบแชท", requirements: "ร้านต้องเชื่อม LINE OA และตั้งค่าสิทธิ์; AI ไม่ยืนยันเงิน สต็อก หรือคำสั่งซื้อจากข้อความลอย ๆ" },
    en: { step: "Messages enter Inbox; AI checks approved tools and hands off to staff when needed.", actors: "Customer · LINE OA administrator · inbox staff", requirements: "Connect the shop's LINE OA and permissions; a message alone does not verify payment, stock, or an order." },
  },
  "ch-facebook": {
    href: "/how-it-works/details/ch-facebook",
    th: { step: "ข้อความจากเพจเข้า Inbox เพื่อให้พนักงานอ่าน ตอบ และติดตามงานในช่องทางเดิม", actors: "ลูกค้า · ผู้ดูแล Facebook Page · พนักงาน Inbox", requirements: "ต้องเชื่อมเพจและสิทธิ์ของช่องทาง; สถานะการเชื่อมต่อของแต่ละร้านต้องตรวจจริง" },
    en: { step: "Page messages enter Inbox for staff to read, reply to, and track in the original channel.", actors: "Customer · Facebook Page administrator · inbox staff", requirements: "The Page and channel permissions must be connected; check each shop's actual connection health." },
  },
  "ch-instagram": {
    href: "/how-it-works/details/ch-instagram",
    th: { step: "ข้อความ Instagram เข้า Inbox และอยู่ในประวัติสนทนาที่พนักงานติดตามได้", actors: "ลูกค้า · ผู้ดูแลบัญชี Instagram · พนักงาน Inbox", requirements: "ต้องเชื่อมบัญชีและตรวจสิทธิ์ส่งข้อความก่อนอ้างว่าใช้งานได้" },
    en: { step: "Instagram messages enter Inbox and remain in a conversation staff can follow.", actors: "Customer · Instagram account administrator · inbox staff", requirements: "Connect the account and verify messaging permissions before claiming the channel is usable." },
  },
  "ch-tiktok": {
    href: "/how-it-works/details/ch-tiktok",
    th: { step: "ระบบรับข้อความเข้า Inbox ให้พนักงานเห็นและติดตาม", actors: "ลูกค้า · ผู้ดูแลช่องทาง · พนักงาน Inbox", requirements: "รองรับรับเข้าเท่านั้น; ยังส่งคำตอบกลับ TikTok จาก BMS POS+ ไม่ได้ และต้องตรวจการเชื่อมต่อของร้าน" },
    en: { step: "Inbound messages appear in Inbox for staff to review and track.", actors: "Customer · channel administrator · inbox staff", requirements: "Inbound only: BMS POS+ cannot reply to TikTok yet. Verify the shop's connection." },
  },
  "ch-web": {
    href: "/how-it-works/details/ch-web",
    th: { step: "ลูกค้าส่งข้อความจากเว็บร้าน; พนักงานติดตามต่อใน Inbox เดียวกับช่องทางอื่น", actors: "ลูกค้า · ผู้ดูแลเว็บไซต์ · พนักงาน Inbox", requirements: "ต้องตั้งค่า web channel ของร้าน; ประวัติใช้ session ที่ลงนามและผูกกับ tenant" },
    en: { step: "A customer chats on the shop website; staff follow the conversation in the shared Inbox.", actors: "Customer · website administrator · inbox staff", requirements: "Configure the shop's web channel; conversation identity uses a signed tenant-bound session." },
  },
  "in-qr": {
    href: "/learn/guides/restaurant-floor",
    th: { step: "ลูกค้าสแกน QR โต๊ะและส่งรายการให้พนักงานตรวจรับก่อนเข้าครัว", actors: "ลูกค้า · พนักงานร้านอาหาร", requirements: "QR เป็นช่องเสนอรายการของโต๊ะ ไม่ใช่หลักฐานชำระเงินหรือส่งครัวทันที" },
    en: { step: "The guest scans a table QR and sends items for staff acceptance before kitchen work.", actors: "Guest · restaurant staff", requirements: "A table QR submits a proposal; it is not payment or immediate kitchen dispatch." },
  },
  "in-kiosk": {
    href: "/learn/guides/kiosk-request-pos",
    th: { step: "ลูกค้าส่งคำขอ PENDING; พนักงานตรวจและรับ จากนั้นชำระเงินจริงที่ POS", actors: "ลูกค้า · พนักงานรับรายการ · แคชเชียร์", requirements: "Assisted pilot ยัง No-Go; รหัสคำขอไม่ใช่เลขคิว ใบเสร็จ หรือหลักฐานชำระ" },
    en: { step: "The guest sends a PENDING request; staff accept it and take real payment at POS.", actors: "Guest · accepting staff · cashier", requirements: "Assisted pilot remains No-Go; a request code is not a queue number, receipt, or payment proof." },
  },
  "in-grabfood": {
    href: "/how-it-works/details/in-grabfood",
    th: { step: "มีโครงเชื่อมต่อในระบบ แต่ยังไม่รับออร์เดอร์ร้านจริงจนกว่าเอกสารและสิทธิ์จากผู้ให้บริการจะผ่านการตรวจ", actors: "ทีม Integration · ผู้ดูแลร้าน · ผู้ให้บริการ", requirements: "ยังติดสัญญา/สิทธิ์และการตรวจรับ provider; ห้ามเปิดใช้เป็นช่องทางขายจริง" },
    en: { step: "The integration foundation exists, but it cannot take live shop orders until provider documents and access are verified.", actors: "Integration team · shop administrator · provider", requirements: "Provider contract, access, and acceptance are outstanding; do not present it as a live sales channel." },
  },
  "in-lineman": {
    href: "/how-it-works/details/in-lineman",
    th: { step: "ยังไม่มีเส้นทางรับออร์เดอร์จริง; ต้องนิยามและตรวจสัญญา API ก่อนเริ่มเชื่อมต่อ", actors: "ทีมผลิตภัณฑ์ · ทีม Integration · ผู้ให้บริการ", requirements: "ยังไม่เปิดใช้งาน; อย่าสร้างออร์เดอร์หรือแสดงว่ามีการเชื่อมต่อแล้ว" },
    en: { step: "There is no live order-intake path; the API contract and access must be established first.", actors: "Product team · integration team · provider", requirements: "Not available; do not create an order or imply an active connection." },
  },
  "intake-accept": {
    href: "/learn/guides/kiosk-request-pos",
    th: { step: "พนักงานตรวจคำขอ ราคา และรายการก่อนกดรับ; งานครัวและบิลเกิดตาม workflow ที่อนุญาต", actors: "พนักงานสาขา · แคชเชียร์", requirements: "คำขอลูกค้าไม่ใช่การขาย; ชำระเงินและใบเสร็จต้องมาจาก POS" },
    en: { step: "Staff review the request, price, and items before acceptance; kitchen work and bills follow their authorized workflows.", actors: "Branch staff · cashier", requirements: "A guest request is not a sale; payment and receipts must come from POS." },
  },
  "pos-web": {
    href: "/learn/guides/retail-pos-sale",
    th: { step: "แคชเชียร์สแกนสินค้า ตรวจราคาและสต็อก รับชำระ แล้วตรวจบิลที่บันทึกจริง", actors: "แคชเชียร์ · ผู้อนุมัติเมื่อเป็นรายการเสี่ยง", requirements: "เครื่องต้องจับคู่ เปิดกะ และยืนยัน PIN/สิทธิ์; การขายบางชนิดต้องคนที่สองอนุมัติ" },
    en: { step: "The cashier scans items, reviews price and stock, takes payment, and checks the committed bill.", actors: "Cashier · second approver for sensitive actions", requirements: "Pair the device, open a shift, and verify PIN/permissions; some actions require a second person." },
  },
  "pos-desktop": {
    href: "/learn/guides/desktop-hardware",
    th: { step: "แอป Desktop จับคู่เครื่องและเปิดหน้า POS ที่ใช้บริการ backend เดียวกับ Web", actors: "ผู้ดูแลเครื่อง · แคชเชียร์", requirements: "ตัวแอปไม่เก็บกฎราคา/ภาษี/สต็อก และยังไม่มี Desktop Emergency Offline; ต้องตรวจ release/hardware จริง" },
    en: { step: "The Desktop shell pairs the device and hosts the same backend-backed POS as Web.", actors: "Device administrator · cashier", requirements: "The shell owns no price, tax, or stock rules and has no Desktop Emergency Offline; release and hardware need verification." },
  },
  "pos-mobile": {
    href: "/how-it-works/details/pos-mobile",
    th: { step: "แอปมือถือทำงานผ่าน Server; เมื่อเน็ตล่ม คิวที่เข้ารหัสรับได้เฉพาะขายปลีกเงินสดพื้นฐานและต้อง sync ให้ Server ตรวจซ้ำ", actors: "แคชเชียร์ · ผู้ดูแลเครื่อง · ผู้ตรวจรายการค้าง", requirements: "ยังเป็น rollout/pilot; การพิมพ์และสแกนต้องตรวจอุปกรณ์จริง และคิว Offline ไม่ครอบคลุมร้านอาหาร/ร้านยา/คืนเงิน" },
    en: { step: "The app normally uses the server; during an outage its encrypted queue holds only basic retail cash sales for server revalidation.", actors: "Cashier · device administrator · reconciliation reviewer", requirements: "Rollout/pilot: printer and scanner need real-device checks; offline excludes restaurant, pharmacy, and refunds." },
  },
  "ai-inbox": {
    href: "/ai-business-system",
    th: { step: "AI อ่านเจตนา เรียก approved tools ที่ตรวจสิทธิ์ และอธิบายผลที่ backend ยืนยัน", actors: "ลูกค้า · พนักงาน Inbox · ผู้อนุมัติรายการอ่อนไหว", requirements: "AI ไม่ query ฐานข้อมูลหรือแต่งราคา/สต็อกเอง; การกลายเป็นคำสั่งซื้อใช้ขั้นตอนยืนยัน" },
    en: { step: "AI interprets intent, calls permission-checked approved tools, and explains backend-verified results.", actors: "Customer · inbox staff · sensitive-action approver", requirements: "AI does not query the database or invent price/stock; order creation follows a confirmation flow." },
  },
  "cloud-pos": {
    href: "/how-it-works/details/cloud-pos",
    th: { step: "ทุกเครื่อง POS ส่งรายการให้บริการ backend ตรวจและบันทึกบิลในธุรกรรมเดียว", actors: "แคชเชียร์ · พนักงานสาขา · ผู้ดูแลระบบ", requirements: "Web/Desktop/Mobile มีขอบเขต release ต่างกัน; Retail Local ใช้ฐานข้อมูลในร้าน ไม่ใช่ cloud replica" },
    en: { step: "Each POS register asks backend services to validate and commit the bill in one transaction.", actors: "Cashier · branch staff · administrator", requirements: "Web, Desktop, and Mobile have different release gates; Retail Local uses an in-store database, not a cloud replica." },
  },
  "confirm": {
    href: "/how-it-works/details/confirm",
    th: { step: "ตรวจข้อมูลปัจจุบัน แสดงสิ่งที่จะทำ และให้คนที่มีสิทธิ์ยืนยันก่อนเปลี่ยนสถานะ", actors: "ลูกค้าหรือพนักงานตามช่องทาง · ผู้อนุมัติเมื่อจำเป็น", requirements: "คำขอ Kiosk ต้องรอพนักงาน; การเปลี่ยนเงิน/สต็อก/ภาษียึด backend และสิทธิ์จริง" },
    en: { step: "Check current facts, show the proposed action, and obtain confirmation from an authorized person before state changes.", actors: "Customer or staff by channel · approver when required", requirements: "Kiosk requests await staff; money, stock, and tax changes follow backend rules and real permissions." },
  },
  "bms-core": {
    href: "/how-it-works/details/bms-core",
    th: { step: "บริการธุรกิจบันทึกข้อมูลลูกค้า ออร์เดอร์ สต็อก การชำระและรายงานจากธุรกรรมที่ตรวจแล้ว", actors: "บริการ backend · พนักงานตามสิทธิ์ · ผู้ดูแลร้าน", requirements: "ฐานข้อมูลของ deployment นั้นเป็นแหล่งจริง; ทุกการทำงานต้อง scope ตาม tenant และตรวจสิทธิ์" },
    en: { step: "Business services commit verified customer, order, stock, payment, and report evidence.", actors: "Backend services · authorized staff · shop administrator", requirements: "Each deployment's database is authoritative; operations must be tenant-scoped and permission-checked." },
  },
  "m-crm": {
    href: "/how-it-works/details/m-crm",
    th: { step: "รวมประวัติสนทนาและซื้อที่เชื่อมตัวตนได้จริง เพื่อให้พนักงานดูแลลูกค้าต่อ", actors: "พนักงาน CRM · ลูกค้า · ผู้ตรวจการรวมข้อมูล", requirements: "ห้ามเดาตัวตนจากชื่อ/เบอร์; การรวมลูกค้าต้องมีหลักฐานและคนยืนยันตามสิทธิ์" },
    en: { step: "Link verified conversations and purchases so staff can continue customer service.", actors: "CRM staff · customer · merge reviewer", requirements: "Do not infer identity from name/phone; merging customers needs evidence, permission, and human confirmation." },
  },
  "m-loyalty": {
    href: "/learn/guides/members-coupons",
    th: { step: "ตรวจสมาชิกและสิทธิ์ ณ เวลาใช้ แล้วบันทึกแต้ม/คูปองตามกติกาของร้าน", actors: "ลูกค้า · แคชเชียร์ · ผู้ดูแลโปรโมชัน", requirements: "สิทธิ์ต้องตรวจบน Server; แต้มและ Store Credit เป็นหนี้สิน ไม่ใช่สินค้าในสต็อก" },
    en: { step: "Check member eligibility at use time, then record points and coupons under shop rules.", actors: "Customer · cashier · promotion administrator", requirements: "The server checks eligibility; points and store credit are liabilities, not inventory products." },
  },
  "m-stock": {
    href: "/learn/guides/inventory-overview",
    th: { step: "แยกยอดมีจริง จอง และพร้อมขาย พร้อม Movement ของทุกการเปลี่ยนสต็อก", actors: "พนักงานคลัง · แคชเชียร์ · ผู้อนุมัติผลต่าง", requirements: "ทุกการเปลี่ยนต้องผูก tenant/สาขา; โอนสาขาต้องส่งแล้วรับและตรวจ lot ที่เกี่ยวข้อง" },
    en: { step: "Track physical, reserved, and available stock with a movement for every change.", actors: "Warehouse staff · cashier · variance approver", requirements: "Every change is tenant/branch-scoped; transfers require send then receive and relevant lot checks." },
  },
  "m-payment": {
    href: "/learn/guides/payments-qr",
    th: { step: "แคชเชียร์เลือกวิธีที่ร้านตั้งค่า รับเงินจริง แล้วระบบบันทึก settlement และหลักฐานในธุรกรรมเดียว", actors: "ลูกค้า · แคชเชียร์ · ผู้ตรวจการชำระ", requirements: "ไม่แสดงวิธีรับเงินที่ร้านไม่ได้ตั้งค่า; งานยืนยันชำระที่อ่อนไหวต้องมีสิทธิ์และคนยืนยัน" },
    en: { step: "The cashier uses a configured tender, collects payment, and records settlement with evidence in one transaction.", actors: "Customer · cashier · payment reviewer", requirements: "Do not name an unconfigured payment method; sensitive confirmation requires permission and human approval." },
  },
  "m-tax": {
    href: "/learn/guides/tax-receipts",
    th: { step: "ออกเอกสารภาษีจากบิลที่เข้าเกณฑ์และเก็บฉบับที่ออกแล้วแบบแก้ย้อนหลังไม่ได้", actors: "แคชเชียร์ · ผู้มีสิทธิ์ออกเอกสาร · ผู้ซื้อ", requirements: "ใบกำกับเต็มต้องอิงบิลที่เสร็จและไม่ถูกคืน/ยกเลิก; e-Tax ยื่นผู้ให้บริการยังไม่พร้อมจริง" },
    en: { step: "Issue eligible tax documents from settled bills and keep issued copies immutable.", actors: "Cashier · authorized issuer · buyer", requirements: "A full invoice needs a completed, unreturned bill; live e-Tax provider submission remains pending." },
  },
  "m-purchase": {
    href: "/learn/guides/inventory-purchase-receiving",
    th: { step: "สร้าง PO ตาม Supplier/สาขา; เมื่อของมาจึงตรวจรับจำนวนจริงและบันทึกสต็อกกับ Movement ครั้งเดียว", actors: "ผู้จัดซื้อ · ผู้ตรวจรับ · ผู้อนุมัติ", requirements: "PO ไม่ใช่หลักฐานรับของหรือจ่ายเงิน; ต้องตรวจจำนวน หน่วย lot/serial และสิทธิ์ก่อนรับ" },
    en: { step: "Create a supplier/branch PO; on arrival receive actual quantities and record stock plus movement once.", actors: "Buyer · receiver · approver", requirements: "A PO is not receipt or payment proof; check quantity, units, lot/serial, and permissions before receiving." },
  },
  "o-kds": {
    href: "/learn/guides/restaurant-service",
    th: { step: "รายการที่พนักงานรับส่งไปยังสถานีครัวที่กำหนดเพื่อติดตามรอบทำอาหาร", actors: "พนักงานรับออร์เดอร์ · ทีมครัว", requirements: "การชำระเงินอย่างเดียวไม่สร้างงานครัว; ต้องยืนยันรอบครัวตาม workflow ร้านอาหาร" },
    en: { step: "Staff-accepted items reach the configured kitchen station for round tracking.", actors: "Order-taking staff · kitchen team", requirements: "Payment alone does not create kitchen work; kitchen rounds follow the restaurant workflow." },
  },
  "o-shipping": {
    href: "/learn/guides/retail-orders-shipping",
    th: { step: "พนักงานแพ็กและสร้างการจัดส่งจากออร์เดอร์ที่ตรวจแล้ว พร้อมติดตามสถานะพัสดุ", actors: "ทีมแพ็ก · ผู้ดูแลจัดส่ง · ลูกค้า", requirements: "การจองขนส่ง Flash/Kerry อัตโนมัติยังรอ live adapter; อย่าอ้างว่าจัดส่งสำเร็จจากการสร้างใบงาน" },
    en: { step: "Staff pack a verified order, create a shipment, and follow parcel status.", actors: "Packing staff · shipping staff · customer", requirements: "Automatic Flash/Kerry booking still awaits a live adapter; creating a shipment is not proof of delivery." },
  },
  "o-live": {
    href: "/live-dashboard",
    th: { step: "แสดงยอดขาย ออร์เดอร์ และงานที่รอจากข้อมูลระบบที่เปลี่ยนล่าสุด", actors: "เจ้าของร้าน · ผู้จัดการ · พนักงานที่มีสิทธิ์", requirements: "หน้า public มีการ์ดผู้ชมไลฟ์ Conversion และคอมเมนต์ที่ยังเป็นตัวเลขตัวอย่าง; อย่าอ่านเป็นข้อมูลร้านจริง" },
    en: { step: "Show recent sales, orders, and waiting work from the system's latest data.", actors: "Shop owner · manager · authorized staff", requirements: "The public viewer, conversion, and live-comment tiles still use sample numbers; do not treat them as shop evidence." },
  },
  "o-reports": {
    href: "/learn/guides/reports-ai",
    th: { step: "รวมยอดจากบิลและต้นทุนที่บันทึกไว้ แล้วส่งออกรายงานตามสิทธิ์", actors: "เจ้าของร้าน · ผู้จัดการ · ผู้มีสิทธิ์ดูรายงาน", requirements: "ตัวเลขกำไรเป็นประมาณการเมื่อข้อมูลต้นทุนไม่ครบ; AI อธิบายข้อมูล ไม่สร้างยอดธุรกรรม" },
    en: { step: "Aggregate committed bills and recorded costs, then export reports under permission.", actors: "Shop owner · manager · report viewer", requirements: "Profit is an estimate when costs are incomplete; AI explains data but does not invent transactions." },
  },
  "o-action": {
    href: "/how-it-works/details/o-action",
    th: { step: "เรียงคำแนะนำจากข้อมูลขาย สต็อก และงานค้าง ให้คนเลือกทำและติดตามผล", actors: "เจ้าของร้าน · ผู้จัดการ · ผู้รับมอบหมาย", requirements: "เป็นคำแนะนำเท่านั้น; การแก้สต็อก/เงินหรือส่งข้อความยังต้องใช้ workflow และสิทธิ์จริง" },
    en: { step: "Prioritize suggestions from sales, stock, and pending work for people to review and track.", actors: "Shop owner · manager · assignee", requirements: "Advisory only; stock/money changes or messages still require their real workflow and permissions." },
  },
  "loop-retention": {
    href: "/how-it-works/details/loop-retention",
    th: { step: "ระบุกลุ่มที่เสี่ยงหายและเสนอรายการติดตามให้พนักงานตรวจ ก่อนติดต่อผ่านช่องทางที่ยินยอม", actors: "พนักงาน CRM · ผู้จัดการ · ลูกค้าที่ให้ consent", requirements: "ระบบไม่ส่งข้อความเองจากคำแนะนำ; ต้องตรวจตัวตน สิทธิ์ติดต่อ และผลลัพธ์จริง" },
    en: { step: "Identify at-risk customers and propose a follow-up queue for staff review before consented outreach.", actors: "CRM staff · manager · consenting customer", requirements: "Suggestions do not send messages themselves; verify identity, contact consent, and actual outcomes." },
  },
};

export function flowDetailCopy(id: string, lang: "th" | "en"): Copy {
  return flowDetails[id][lang];
}
