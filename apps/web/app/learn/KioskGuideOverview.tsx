import Link from "next/link";
import { localizedPublicPath } from "@/lib/publicSeo";
import { KioskFlowOverview } from "./KioskFlowOverview";
import s from "./learning.module.css";

export function KioskGuideOverview({ lang }: { lang: "th" | "en" }) {
  const th = lang === "th";
  const rows = th ? [
    ["Restaurant Desktop / Android", "ลูกค้าส่งคำขอ DINE_IN หรือ TAKEAWAY; พนักงานรับ ส่งครัวและรับเงินใน POS; Android อ่านสถานะ POS และเลขคิวที่ออกจริง", "ลูกค้าจ่าย QR รายบิลหรือพิมพ์ใบเสร็จขายจาก Android", "ฐาน restore, POS/KDS/คิว/ใบเสร็จ, เครื่องและ MDM จริง"],
    ["Retail Kiosk", "ร้านอาหาร/เครื่องดื่มหน้าเคาน์เตอร์รับคำขอ TAKEAWAY; พนักงานขายเงินสดผ่าน Retail POS", "บิลโต๊ะ ครัว KDS หรือชำระบนจอลูกค้า", "ฐาน restore, POS/ใบเสร็จ และเครื่องเป้าหมาย"],
    ["QR โต๊ะ DINE_IN", "QR ผูกโต๊ะและบิลเปิด; ลูกค้าส่งรายการให้พนักงานตรวจรับ", "QR รับเงินหรือส่งครัวทันทีจากการสแกน", "โต๊ะ/บิล/การรับคำขอและครัวบนฐานทดสอบ"],
    ["QR self-checkout", "ค่าเตรียมสาขาปิดเป็นค่าเริ่มต้นและมีเพียง contract ออกแบบ", "สร้าง QR รับเงิน ยืนยัน provider ปิดบิลหรือสั่งพิมพ์ใบเสร็จ", "merchant sandbox, adapter, checkout กันสต็อก, สิทธิ์ settlement และอุปกรณ์จริง"],
  ] : [
    ["Restaurant Desktop / Android", "Guests submit DINE_IN or TAKEAWAY proposals; staff accept, send kitchen work and settle in POS. Android reads POS status and an issued queue number.", "Bill-bound guest QR payment or Android sale-receipt printing.", "Restored DB, POS/KDS/queue/receipt, target device and MDM."],
    ["Retail Kiosk", "Food and beverage counters take TAKEAWAY proposals; staff complete a cash sale in Retail POS.", "Table checks, KDS or guest-screen payment.", "Restored DB, POS/receipt and target device."],
    ["DINE_IN table QR", "A QR binds to an open table check; guests submit lines for staff acceptance.", "Payment QR or automatic kitchen send on scan.", "Table/check/review/kitchen on a test database."],
    ["QR self-checkout", "The branch preference defaults off; only a design contract exists.", "Payment QR creation, provider confirmation, POS settlement or receipt print job.", "Merchant sandbox, adapter, reserved checkout, settlement policy and physical hardware."],
  ];
  const roles = th ? [
    ["ผู้ติดตั้ง", "เตรียมสาขา → จับคู่เครื่องและ PIN", "kiosk-prepare-branch"],
    ["พนักงาน", "ตรวจและรับคำขอ → ส่งครัว → รับเงินใน POS → คิว/ใบเสร็จ", "kiosk-request-pos"],
    ["ผู้จัดการ", "ค้นรหัสคำขอ → รายงาน → ตรวจ No-Go", "kiosk-manager-report"],
  ] : [
    ["Installer", "Prepare branch → pair device and PIN", "kiosk-prepare-branch"],
    ["Staff", "Review and accept → kitchen → settle in POS → queue/receipt", "kiosk-request-pos"],
    ["Manager", "Trace code → report → review No-Go gates", "kiosk-manager-report"],
  ];
  return <>
    <section className={`${s.callout} ${s.kioskPilotNotice}`}>
      <h2>{th ? "คู่มือเฉพาะงาน · Assisted pilot ยัง No-Go" : "Specialist guide · Assisted pilot remains No-Go"}</h2>
      <p>{th ? "บทเรียนปฏิบัติด้านล่างใช้ตัวอย่าง Android Restaurant TAKEAWAY แบบพนักงานช่วย; Retail และ QR โต๊ะใช้ workflow ต่างกันตามตารางและคู่มือที่ลิงก์ไว้ การอ่านคู่มือไม่เปิดฟีเจอร์หรืออนุมัติให้รับลูกค้าจริง QR self-checkout ยังไม่เปิด และ PIN ดูแลจอไม่ใช่ PIN แคชเชียร์" : "The practical lessons below follow staff-assisted Android Restaurant TAKEAWAY. Retail and table QR use different workflows shown in the table and linked guides. Reading does not enable a feature or authorize live customer use. QR self-checkout is off; the device maintenance PIN is not a cashier PIN."}</p>
      <p><Link href={localizedPublicPath("/learn/restaurant", lang)}>{th ? "คู่มือร้านอาหาร" : "Restaurant guide"}</Link> · <Link href={localizedPublicPath("/learn/retail", lang)}>{th ? "คู่มือค้าปลีก" : "Retail guide"}</Link></p>
    </section>
    <KioskFlowOverview lang={lang} />
    <section className={s.kioskMatrixSection} aria-labelledby="kiosk-status-title">
      <h2 id="kiosk-status-title">{th ? "แต่ละแบบทำอะไรได้ตอนนี้" : "What each variant can do now"}</h2>
      <div className={s.kioskMatrixScroll} role="region" aria-label={th ? "ตารางสถานะ Kiosk" : "Kiosk status table"} tabIndex={0}>
        <table className={s.kioskMatrix}><thead><tr>
          <th scope="col">{th ? "รูปแบบ" : "Variant"}</th>
          <th scope="col">{th ? "ทำได้ตอนนี้ใน source pilot" : "Available in source pilot"}</th>
          <th scope="col">{th ? "ยังไม่รองรับ" : "Not available"}</th>
          <th scope="col">{th ? "ต้องทดสอบก่อนเปิดจริง" : "Evidence before live use"}</th>
        </tr></thead><tbody>{rows.map(([name, current, missing, evidence]) => <tr key={name}>
          <th scope="row">{name}</th><td>{current}</td><td>{missing}</td><td>{evidence}</td>
        </tr>)}</tbody></table>
      </div>
    </section>
    <section className={s.kioskRoles} aria-labelledby="kiosk-roles-title">
      <h2 id="kiosk-roles-title">{th ? "เริ่มตามหน้าที่ของคุณ" : "Start with your role"}</h2>
      <div className={s.kioskRoleGrid}>{roles.map(([role, description, slug]) => <Link key={slug} href={localizedPublicPath(`/learn/guides/${slug}?track=kiosk`, lang)}>
        <strong>{role}</strong><span>{description}</span><b aria-hidden="true">→</b>
      </Link>)}</div>
    </section>
  </>;
}
