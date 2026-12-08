import Link from "next/link";
import { localizedPublicPath } from "@/lib/publicSeo";
import s from "./learning.module.css";

type Lang = "th" | "en";

const copy = {
  th: {
    eyebrow: "FINANCE · TAX & ACCOUNTING",
    title: "จากรายการในร้าน สู่ไฟล์ส่งให้นักบัญชี",
    description: "ตรวจข้อยกเว้นและหลักฐานก่อนส่งออก เพื่อให้ผู้ตรวจรู้ว่ายอดครอบคลุมงวดและสาขาใด",
    overview: "ภาพรวม",
    owner: "สำหรับเจ้าของร้าน",
    accountant: "สำหรับนักบัญชี",
    flowTitle: "Flow ส่งออกข้อมูลภาษี",
    step: "ขั้น 1 / 6",
    stepTitle: "ตรวจรายการ “ต้องตรวจสอบ” ก่อนส่งออก",
    stepDescription: "ดูบิลที่ชำระแล้วแต่ไม่มีใบกำกับ และรายการคืนที่ไม่มีใบลดหนี้ แล้วตรวจหลักฐานภาษีซื้อก่อนส่งยอด",
    path1: "ภาษีและใบกำกับ",
    path2: "เลือกเดือน / สาขา",
    path3: "ตรวจรายการผิดปกติ",
    sales: "รายงานภาษีขาย",
    salesDescription: "เอกสารภาษีที่ออก แยกรายสถานประกอบการ",
    purchase: "รายงานภาษีซื้อ",
    purchaseDescription: "ตามเดือนที่บันทึกใช้สิทธิ์ รวมใบปรับปรุงจากผู้ขาย",
    stock: "บัญชีสินค้าและวัตถุดิบ",
    stockDescription: "รายการรับ จ่าย ยอดคงเหลือ และการกระทบยอด",
    formats: "XLSX / CSV",
    warning: "ไฟล์ทั้งสามชนิดใช้ประกอบงานของนักบัญชี ไม่ใช่แบบ ภ.พ.30 หรือ ภ.ง.ด.3/53 ที่ยื่นได้ทันที และระบบไม่ได้ยื่นแบบภาษีให้อัตโนมัติ",
    ownerTitle: "เจ้าของร้านทำอะไรต่อ",
    ownerDescription: "เลือกงวดและสาขา ตรวจข้อยกเว้น ส่งออกไฟล์ แล้วเปิดไฟล์เช็กยอดก่อนส่ง",
    ownerLinks: ["เปิดภาษีขาย", "เปิดภาษีซื้อ", "เปิดประวัติรายงาน"],
    accountantTitle: "นักบัญชีได้รับอะไร",
    accountantDescription: "ไฟล์รายงานพร้อมงวด สถานประกอบการ และข้อยกเว้นที่ยังต้องตรวจ; ให้เทียบกับหลักฐานต้นทางก่อนจัดทำแบบ",
    accountantLimit: "รายงานสามชนิดยังไม่มี PDF ที่มีตารางครบ ส่วน e-Tax invoice เป็นกระบวนการส่งเอกสารอิเล็กทรอนิกส์แยกจากการยื่นแบบภาษี",
    lessons: "อ่าน 6 บทเรียนตามลำดับ",
  },
  en: {
    eyebrow: "FINANCE · TAX & ACCOUNTING",
    title: "From shop records to files for your accountant",
    description: "Review exceptions and source evidence before export so the reviewer knows which period and establishments the figures cover.",
    overview: "Overview",
    owner: "For shop owners",
    accountant: "For accountants",
    flowTitle: "Tax-report export flow",
    step: "Step 1 / 6",
    stepTitle: "Review items needing attention before export",
    stepDescription: "Check paid bills without tax invoices, returns without credit notes, and input-VAT evidence before sharing figures.",
    path1: "Tax invoices",
    path2: "Month / branch",
    path3: "Review exceptions",
    sales: "Sales-tax report",
    salesDescription: "Issued tax documents, separated by establishment",
    purchase: "Input-VAT report",
    purchaseDescription: "Recorded claim month, including supplier adjustments",
    stock: "Goods and materials ledger",
    stockDescription: "Receipts, issues, running balances and reconciliation",
    formats: "XLSX / CSV",
    warning: "These three reports support accountant review. They are not filing-ready PP.30 or PND.3/53 forms, and BMS does not file tax returns automatically.",
    ownerTitle: "What the shop owner does next",
    ownerDescription: "Choose the period and branches, review exceptions, export, and open each file to check its totals before sharing.",
    ownerLinks: ["Open sales tax", "Open input VAT", "Open report history"],
    accountantTitle: "What the accountant receives",
    accountantDescription: "Reports with a period, establishment scope and unresolved exceptions. Reconcile them to source evidence before preparing a return.",
    accountantLimit: "The three reports have no complete PDF table layout yet. e-Tax invoice delivery is a separate process from tax-return filing.",
    lessons: "Read the six lessons in order",
  },
} as const;

const reportCards = [
  { icon: "▥", lesson: "tax-accounting-sales-vat", key: "sales" },
  { icon: "▤", lesson: "tax-accounting-purchase-vat", key: "purchase" },
  { icon: "▦", lesson: "tax-accounting-stock-ledger", key: "stock" },
] as const;

export function TaxAccountingGuideOverview({ lang }: { lang: Lang }) {
  const t = copy[lang];
  const lesson = (slug: string) => localizedPublicPath(`/learn/guides/${slug}?track=tax-accounting`, lang);
  return <section className={`${s.inventoryOverview} ${s.taxOverview}`} aria-labelledby="tax-overview-title">
    <span className={s.inventoryAiEyebrow}>{t.eyebrow}</span>
    <h2 id="tax-overview-title">{t.title}</h2>
    <p className={s.taxOverviewLead}>{t.description}</p>
    <nav className={s.taxJumpLinks} aria-label={lang === "th" ? "หัวข้อคู่มือ" : "Guide sections"}>
      <a href="#tax-overview">{t.overview}</a>
      <a href="#tax-owner">{t.owner}</a>
      <a href="#tax-accountant">{t.accountant}</a>
    </nav>
    <div id="tax-overview" className={s.taxFlow}>
      <h3>{t.flowTitle}</h3>
      <Link href={lesson("tax-accounting-exceptions")} className={s.taxFirstStep}>
        <span>{t.step}</span><strong>{t.stepTitle}</strong><p>{t.stepDescription}</p>
        <span className={s.taxPath}><i>{t.path1}</i><b>→</b><i>{t.path2}</i><b>→</b><i>{t.path3}</i></span>
      </Link>
      <div className={s.taxReportCards}>{reportCards.map(({ icon, lesson: slug, key }) => <Link key={slug} href={lesson(slug)} className={s.taxReportCard}>
        <span aria-hidden="true">{icon}</span><strong>{t[key]}</strong><p>{t[`${key}Description`]}</p><small>{t.formats} →</small>
      </Link>)}</div>
      <p className={s.taxWarning}><span aria-hidden="true">ⓘ</span>{t.warning}</p>
    </div>
    <div className={s.taxAudienceGrid}>
      <section id="tax-owner" className={s.taxAudience}><h3>{t.ownerTitle}</h3><p>{t.ownerDescription}</p>
        <div className={s.taxActionLinks}><Link href="/admin/tax-documents">{t.ownerLinks[0]} →</Link><Link href="/admin/expenses">{t.ownerLinks[1]} →</Link><Link href="/admin/reports">{t.ownerLinks[2]} →</Link></div>
      </section>
      <section id="tax-accountant" className={s.taxAudience}><h3>{t.accountantTitle}</h3><p>{t.accountantDescription}</p><p>{t.accountantLimit}</p>
        <Link href={lesson("tax-accounting-exceptions")}>{t.lessons} →</Link>
      </section>
    </div>
  </section>;
}
