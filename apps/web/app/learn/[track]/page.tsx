import Link from "next/link";
import { notFound } from "next/navigation";
import { categoryLabels, getTrackLessons, isTrack, isTrackFormat, localize, tracks, type RestaurantFormat, type RetailFormat, type TrackFormat } from "@/lib/learning/catalog";
import { learningLang, learningMetadata, Sidebar } from "../shared";
import { ReadingChecklist } from "../Controls";
import { BusinessGuideOverview } from "../BusinessGuideOverview";
import { InventoryGuideOverview } from "../InventoryGuideOverview";
import { TaxAccountingGuideOverview } from "../TaxAccountingGuideOverview";
import { KioskGuideOverview } from "../KioskGuideOverview";
import { RecipeFoodCostOverview } from "../RecipeFoodCostOverview";
import type { BusinessTrackId } from "@/lib/learning/businessGuideFlow";
import s from "../learning.module.css";
import StructuredData from "@/components/seo/StructuredData";
import { localizedPublicPath } from "@/lib/publicSeo";
import { breadcrumbJsonLd } from "@/lib/seoJsonLd";
import { FOOD_COST_WORKBOOK, isDownloadablePosGuide, posGuideFile, posGuideReviewedAt } from "@/lib/learning/downloads";

export async function generateMetadata(props: { params: Promise<{ track: string }> }) {
  const params = await props.params;
  if (!isTrack(params.track)) return { robots: { index: false, follow: false } };
  const lang = await learningLang();const track = tracks[params.track];
  return learningMetadata(localize(track.title, lang), localize(track.description, lang), `/learn/${params.track}`, lang);
}
type FormatOption = { value: TrackFormat; icon: string; title: { th: string; en: string }; description: { th: string; en: string } };
const restaurantFormats: Record<RestaurantFormat, Omit<FormatOption, "value">> = {
  "dine-in": {
    icon: "🍽",
    title: { th: "ร้านอาหารนั่งทาน", en: "Dine-in restaurant" },
    description: { th: "ผังโต๊ะ QR โต๊ะ รอบส่งครัว แยกหรือรวมบิล และคิดเงิน", en: "Tables, table QR, kitchen rounds, split or merged checks and checkout." },
  },
  "counter-kitchen": {
    icon: "☕",
    title: { th: "เคาน์เตอร์ที่ใช้ครัว", en: "Counter with kitchen" },
    description: { th: "บิล TAKEAWAY สูตร ตัวเลือกสินค้า รอบส่งครัว และ Kitchen Board โดยไม่ใช้ผังโต๊ะ", en: "TAKEAWAY checks, recipes, modifiers, kitchen rounds and Kitchen Board without a floor plan." },
  },
  "pickup-delivery": {
    icon: "🥡",
    title: { th: "รับกลับและเดลิเวอรี", en: "Pickup & delivery" },
    description: { th: "เมนูตามช่องทาง ออร์เดอร์ออนไลน์ การตรวจชำระ และส่งมอบ", en: "Channel menus, online orders, payment review and handoff." },
  },
};
const retailFormats: Record<RetailFormat, Omit<FormatOption, "value">> = {
  general: {
    icon: "🛍",
    title: { th: "ค้าปลีกทั่วไปและมินิมาร์ท", en: "General retail & grocery" },
    description: { th: "สแกนสินค้า แพ็ก โปรโมชัน รับเข้า สต็อก และขายหน้าร้าน", en: "Scanning, packs, promotions, receiving, stock and counter sales." },
  },
  variants: {
    icon: "👕",
    title: { th: "รุ่น สี ไซซ์ และเลขเครื่อง", en: "Variants & serial goods" },
    description: { th: "แฟชั่น แก็ดเจ็ต ของใช้ และสินค้าที่ต้องเลือก Variant, Lot หรือ Serial", en: "Fashion, gadgets and goods using variants, lots or serials." },
  },
  "food-counter": {
    icon: "☕",
    title: { th: "อาหารและเครื่องดื่มหน้าเคาน์เตอร์", en: "Food & drink counter" },
    description: { th: "ขายเป็นสินค้าผ่าน Retail POS โดยไม่ใช้บิลโต๊ะหรือ Kitchen Board เต็มรูปแบบ", en: "Product sales through Retail POS without full table checks or Kitchen Board." },
  },
  wholesale: {
    icon: "📦",
    title: { th: "B2B และขายส่ง", en: "B2B & wholesale" },
    description: { th: "แพ็ก จำนวนมาก ราคาตามเงื่อนไข ขายเชื่อ และติดตามลูกหนี้", en: "Packs, bulk quantities, conditional pricing, credit sales and receivables." },
  },
};

const recipeCategoryLabels: Record<keyof typeof categoryLabels, { th: string; en: string }> = {
  setup: { th: "ทำความเข้าใจและเตรียมข้อมูล", en: "Understand and prepare" },
  daily: { th: "ใส่สูตร อ่านต้นทุน และตั้งราคา", en: "Enter, read and price" },
  growth: categoryLabels.growth,
  recovery: { th: "แก้สูตรเดิมและแก้ปัญหา", en: "Existing recipes and problems" },
};

function formatNotice(format: TrackFormat | undefined, lang: "th" | "en") {
  const th = lang === "th";
  if (format === "counter-kitchen") return th
    ? "เส้นทางนี้ใช้ Restaurant POS และ Kitchen Board หากขายเครื่องดื่มหน้าเคาน์เตอร์ด้วยบิลค้าปลีกทั่วไป ให้เลือกคู่มือค้าปลีก → อาหารและเครื่องดื่มหน้าเคาน์เตอร์"
    : "This path uses Restaurant POS and Kitchen Board. For ordinary product-style counter sales, use Retail → Food & drink counter.";
  if (format === "food-counter") return th
    ? "Food & Beverage ไม่ได้เปิด Restaurant POS เต็มรูปแบบโดยอัตโนมัติ หากต้องใช้รอบครัวหรือบิลโต๊ะ ให้ตรวจคู่มือร้านอาหารก่อนออร์เดอร์จริงแรก"
    : "Food & Beverage does not automatically enable full Restaurant POS. Review the restaurant guide before the first real order if you need kitchen rounds or table checks.";
  if (format === "pickup-delivery") return th ? "ตรวจความพร้อมช่องทางและผู้ให้บริการแยกกัน การมีชื่อเมนูไม่ได้แปลว่าเชื่อมต่อผู้ให้บริการแล้ว" : "Verify each channel/provider separately; a menu label does not prove a live integration.";
  if (format === "dine-in") return th ? "ผังโต๊ะและ QR โต๊ะใช้กับบิล DINE_IN เท่านั้น คำขอจากลูกค้าต้องผ่านการตรวจของพนักงาน" : "Floor plans and table QR apply only to DINE_IN checks; staff must review guest requests.";
  if (format === "wholesale") return th ? "ขายเชื่อสร้างลูกหนี้ ไม่ใช่เงินเข้าลิ้นชัก การเก็บเงินภายหลังต้องบันทึกที่ Receivables" : "A credit sale creates receivables, not drawer cash; later collections are recorded in Receivables.";
  if (format === "variants") return th ? "Variant, Pack, Lot และ Serial มีความหมายต่างกัน เลือกตามหลักฐานที่ต้องระบุตอนขายและคืน" : "Variants, packs, lots and serials are different; choose according to sale and return evidence.";
  return th ? "บททั่วไปใช้ร่วมกัน ส่วนบทเฉพาะจะแสดงตามรูปแบบร้านที่เลือก" : "Shared lessons apply across formats; specialized lessons appear for the selected format.";
}

export default async function TrackPage(
  props: { params: Promise<{ track: string }>; searchParams: Promise<{ format?: string }> }
) {
  const searchParams = await props.searchParams;
  const params = await props.params;
  if (!isTrack(params.track)) notFound();
  const id = params.track;const track = tracks[id];const lang = await learningLang();const th = lang === "th";
  const format = typeof searchParams.format === "string" && isTrackFormat(id, searchParams.format) ? searchParams.format : undefined;
  const formatOptions: FormatOption[] | undefined = id === "restaurant"
    ? (Object.keys(restaurantFormats) as RestaurantFormat[]).map((value) => ({ value, ...restaurantFormats[value] }))
    : id === "retail"
      ? (Object.keys(retailFormats) as RetailFormat[]).map((value) => ({ value, ...retailFormats[value] }))
      : undefined;
  const items = getTrackLessons(id, format);
  const lessonQuery = `track=${id}${format ? `&format=${format}` : ""}`;
  const categoryIcons = { setup: "◆", daily: "✓", growth: "✦", recovery: "▣" } as const;
  const heroChecklist = id === "getting-started"
    ? (th ? ["สมัครและเข้าใช้", "ตั้งร้านและทีม", "เชื่อมช่องทางและ POS", "ตรวจผลก่อนเปิดจริง"] : ["Sign up and sign in", "Set up shop and staff", "Connect channels and POS", "Verify before go-live"])
    : id === "inventory"
    ? (th ? ["รับสินค้า", "โอนย้ายสาขา", "นับสต็อก", "ตัดสต็อก"] : ["Receive", "Transfer", "Count", "Deduct"])
    : id === "kiosk"
    ? (th ? ["ตั้งร้านและเครื่อง", "รับคำขอใน POS", "คิว / ใบเสร็จ", "ซ้อมก่อนเปิด"] : ["Set up shop & device", "Review in POS", "Queue / receipt", "Rehearse first"])
    : id === "recipe-food-cost"
    ? (th ? ["ชั่งหา Yield", "อ่าน Food cost %", "ตั้งราคาจากเป้า", "เทียบผลกับ Excel"] : ["Weigh for yield", "Read food cost %", "Price from a target", "Check against Excel"])
    : id === "tax-accounting"
    ? (th ? ["ตรวจข้อยกเว้น", "เลือกงวด / สาขา", "ส่งออกรายงาน", "ส่งให้นักบัญชี"] : ["Review exceptions", "Period / branch", "Export reports", "Share with accountant"])
    : id === "retail"
      ? (th ? ["สินค้า / บาร์โค้ด", "POS", "คืนสินค้า", "รายงาน"] : ["Products / barcodes", "POS", "Returns", "Reports"])
      : id === "pet-supply"
      ? (th ? ["สินค้า / แพ็ก", "ล็อต / วันหมดอายุ", "Retail POS", "สต็อก / กะ"] : ["Products / packs", "Lots / expiry", "Retail POS", "Stock / shifts"])
      : id === "board-game"
        ? (th ? ["Walk-in และคิว", "จองโต๊ะ", "เล่นเป็นกลุ่ม", "คลังเกม"] : ["Walk-in & queue", "Bookings", "Group play", "Game library"])
        : id === "restaurant"
          ? (th ? ["เมนูและสูตร", "โต๊ะ / QR", "รอบครัว", "เคลียร์บิล"] : ["Menu & recipes", "Tables / QR", "Kitchen rounds", "Settlement"])
          : id === "building-materials"
            ? (th ? ["สินค้า / แพ็ก", "ใบเสนอราคา", "ขายเชื่อ", "ข้อจำกัด Pilot"] : ["Products / packs", "Quotations", "Credit sales", "Pilot limits"])
          : (th ? ["ใบอนุญาต", "เภสัชกร", "ล็อต / วันหมดอายุ", "หลักฐาน"] : ["Licences", "Pharmacist", "Lot / expiry", "Evidence"]);

  return <>
    <StructuredData id="learning-track-breadcrumb-jsonld" data={breadcrumbJsonLd(lang, [
      { name: th ? "หน้าหลัก" : "Home", path: "/" },
      { name: th ? "ศูนย์เรียนรู้" : "Learning center", path: "/learn" },
      { name: localize(track.title, lang), path: `/learn/${id}` },
    ])} />
    <div className={`${s.layout} ${s.trackLayout} ${s.inventoryFullLayout}`}>
    <Sidebar lang={lang} track={id} />
    <div className={`${s.trackContents} ${s.inventoryFullContent}`}>
      <nav className={s.breadcrumb} aria-label="Breadcrumb"><Link href={localizedPublicPath("/learn", lang)}>{th ? "ศูนย์เรียนรู้" : "Learning center"}</Link><span>/</span><span>{localize(track.title, lang)}</span></nav>
      <section className={`${s.trackHero} ${s.inventoryTrackHero} ${id === "inventory" ? "" : s.businessTrackHero}`} data-track={id}>
        <div className={s.inventoryHeroCopy}>
          <span className={s.eyebrow}>{items.length} {id === "building-materials" || id === "kiosk" ? (th ? "บทเรียน · คู่มือทดลอง · ยังไม่พร้อมเปิดจริง" : "lessons · Pilot guide · Not ready for live use") : (th ? "บทเรียน · อ่านได้โดยไม่ต้องสมัคร" : "lessons · No signup needed")}</span>
          <h1>{track.icon} {th ? "คู่มือ" : "Guide:"} {localize(track.title, lang)}</h1>
          <p>{localize(track.description, lang)}</p>
          {isDownloadablePosGuide(id) && <div className={s.guideDownloadActions} aria-label={th ? "ดาวน์โหลดคู่มือภาษาไทย" : "Download Thai-language guide"}>
            <a className={s.button} href={posGuideFile(id, "pdf")} download>{th ? "ดาวน์โหลด PDF ภาษาไทย" : "Download Thai PDF"}{id === "building-materials" ? " · PILOT" : ""} ↓</a>
            <a className={s.secondary} href={posGuideFile(id, "docx")} download>{th ? "ดาวน์โหลด Word ภาษาไทย (.docx)" : "Download Thai Word (.docx)"}{id === "building-materials" ? " · PILOT" : ""} ↓</a>
          </div>}
          {isDownloadablePosGuide(id) && <p className={s.guideDownloadNote}>{id === "building-materials" ? (th ? "PILOT · ยังไม่พร้อมใช้ครบ · " : "PILOT · Incomplete for rollout · ") : ""}{th ? `ไฟล์ภาษาไทย · ทบทวน ${posGuideReviewedAt(id)} · หน้าเว็บเป็นฉบับล่าสุด` : `Thai-language files · Reviewed ${posGuideReviewedAt(id)} · This page has the latest guidance`}</p>}
          {id === "recipe-food-cost" && <div className={s.guideDownloadActions}>
            <a className={s.button} href={FOOD_COST_WORKBOOK} download>{th ? "ดาวน์โหลดแบบฝึก Excel" : "Download the Excel exercise (Thai)"} ↓</a>
            <a className={s.secondary} href="#recipe-workbook">{th ? "วิธีนำเข้า BMS" : "How to import it"}</a>
          </div>}
          <Link className={s.guideStartLink} href={localizedPublicPath(`/learn/guides/${items[0].slug}?${lessonQuery}`, lang)}>{th ? "เริ่มจากบทแรก" : "Start the first lesson"} →</Link>
        </div>
        {id === "inventory" ? <div className={s.inventoryHeroVisual} aria-hidden="true">
          <div className={s.inventoryHeroShelf}><span>▰</span><span>▰</span><span>▰</span></div>
          <div className={s.inventoryHeroShelf}><span>▰</span><span>▰</span></div>
          <div className={s.inventoryHeroScanner}>▱</div>
          <ul>{heroChecklist.map((item) => <li key={item}>✓ {item}</li>)}</ul>
        </div> : <div className={s.businessHeroVisual} data-track={id} aria-hidden="true">
          <span className={s.businessHeroIcon}>{track.icon}</span>
          <div className={s.businessHeroBlocks}><i /><i /><i /><i /></div>
          <ul>{heroChecklist.map((item) => <li key={item}>✓ {item}</li>)}</ul>
        </div>}
      </section>

      {id === "inventory" && <section className={`${s.callout} ${s.inventorySpecialistCallout}`}>
        <span aria-hidden="true">▣</span><div><h2>{th ? "คู่มือเฉพาะงาน ไม่ใช่ประเภทร้าน" : "A specialist guide, not a business type"}</h2><p>{th ? "ใช้คู่มือนี้ร่วมกับคู่มือร้านของคุณเมื่อทำงานสินค้า รับเข้า โอน นับ จอง กักกัน ของเสีย และกระทบยอด การเปิดหน้านี้ไม่เปลี่ยนการตั้งค่าหรือความสามารถของร้าน" : "Use this alongside your business guide for catalog, receiving, transfers, counts, reservations, quarantine, wastage and reconciliation. Opening it changes no shop setting or capability."}</p></div>
      </section>}

      {id === "tax-accounting" && <section className={`${s.callout} ${s.inventorySpecialistCallout}`}>
        <span aria-hidden="true">▤</span><div><h2>{th ? "คู่มือเฉพาะงาน ใช้ร่วมทุกประเภทร้าน" : "A specialist guide for every shop type"}</h2><p>{th ? "หน้านี้เป็นคำแนะนำสาธารณะ ไม่อ่านข้อมูลร้าน การเปิดรายงานจริงต้องเข้าสู่ระบบ มีสิทธิ์ข้อมูลต้นทาง และอยู่ในขอบเขตสาขาที่ได้รับ" : "This public guide reads no shop data. Actual reports require sign-in, source-data permissions and access to the establishments involved."}</p></div>
      </section>}

      {formatOptions && <section className={`${s.formatPanel} ${s.businessFormatPanel}`} aria-labelledby="track-format-title">
        <div className={s.formatHeading}><div><h2 id="track-format-title">{id === "restaurant" ? (th ? "ร้านของคุณให้บริการแบบไหน?" : "How does your shop serve customers?") : (th ? "ร้านของคุณขายสินค้าแบบไหน?" : "How does your shop sell?")}</h2><p>{th ? "เลือกเพื่อซ่อนขั้นตอนที่ไม่เกี่ยวข้อง การเลือกนี้ไม่เปลี่ยนการตั้งค่าร้านจริง" : "Choose a format to hide unrelated steps. This does not change your actual shop settings."}</p></div>
          <Link href={localizedPublicPath(`/learn/${id}`, lang)} className={!format ? s.formatAllActive : s.formatAll} aria-current={!format ? "page" : undefined}>{th ? "ดูคู่มือทั้งหมด" : "View all lessons"}</Link>
        </div>
        <div className={`${s.formatChoices} ${formatOptions.length === 4 ? s.formatChoicesFour : ""}`}>{formatOptions.map((option) => <Link key={option.value} href={localizedPublicPath(`/learn/${id}?format=${option.value}`, lang)} className={`${s.formatCard} ${format === option.value ? s.formatCardActive : ""}`} aria-current={format === option.value ? "page" : undefined}>
          <span aria-hidden="true">{option.icon}</span><div><h3>{option.title[lang]}</h3><p>{option.description[lang]}</p></div>
        </Link>)}</div>
        <p className={s.formatNotice}>{formatNotice(format, lang)}</p>
      </section>}

      {id === "inventory" ? <InventoryGuideOverview lang={lang} /> : id === "kiosk" ? <KioskGuideOverview lang={lang} /> : id === "tax-accounting" ? <TaxAccountingGuideOverview lang={lang} /> : id === "recipe-food-cost" ? <RecipeFoodCostOverview lang={lang} /> : id === "getting-started" ? <section className={s.callout}><h2>{th ? "เดินตามลำดับ แล้วตรวจผลจริง" : "Follow the path and verify real results"}</h2><p>{th ? "ทุกบทอ่านได้โดยไม่ต้องล็อกอิน การตั้งค่าร้านและข้อมูลจริงยังต้องใช้บัญชีและสิทธิ์ของร้าน ใช้ร้านทดสอบและข้อมูลสมมติเมื่อซ้อมงาน" : "Every lesson is public. Shop settings and live records still require an authorized account. Rehearse in a test shop with fictional data."}</p></section> : <BusinessGuideOverview track={id as BusinessTrackId} lang={lang} />}

      {id !== "inventory" && id !== "kiosk" && id !== "tax-accounting" && id !== "recipe-food-cost" && id !== "getting-started" && <section className={`${s.callout} ${s.businessInventoryCallout}`}><div><h2>{th ? "ต้องทำงานสต็อกแบบละเอียด?" : "Need the full inventory workflow?"}</h2><p>{th ? "งานรับเข้า โอน ตรวจนับ ยอดจอง ล็อต กักกัน ของเสีย และกระทบยอดอยู่ในคู่มือเฉพาะงาน" : "Receiving, transfers, counts, reservations, lots, quarantine, wastage and reconciliation live in the specialist guide."}</p></div><Link href={localizedPublicPath("/learn/inventory", lang)}>{th ? "เปิดคู่มือสต็อกและคลังสินค้า →" : "Open inventory & warehouse guide →"}</Link></section>}

      <section className={s.inventoryLessonCatalog} aria-labelledby={`${id}-lessons-title`}>
        <div className={s.inventoryLessonCatalogHeading}><div><span aria-hidden="true">▣</span><h2 id={`${id}-lessons-title`}>{th ? "รายการบทเรียนทั้งหมด" : "All lessons"}</h2></div><strong>{items.length} {th ? "บทเรียน" : "lessons"}</strong></div>
        <div className={s.inventoryLessonGroups}>
          {(id === "getting-started" ? ["setup", "recovery"] as const : Object.keys(categoryLabels) as (keyof typeof categoryLabels)[]).map((category) => {
            const categoryItems = items.filter((lesson) => lesson.category === category);
            if (!categoryItems.length) return null;
            return <section className={s.inventoryLessonGroup} data-category={category} key={category}>
              <h2 className={s.sectionTitle}><span aria-hidden="true">{categoryIcons[category]}</span>{id === "recipe-food-cost" ? recipeCategoryLabels[category][lang] : id === "tax-accounting" && category === "setup" ? (th ? "เตรียมข้อมูลภาษี" : "Prepare tax records") : id === "tax-accounting" && category === "daily" ? (th ? "ส่งออกรายงานและส่งต่อ" : "Export and hand off") : id === "building-materials" && category === "recovery" ? (th ? "แก้ปัญหาและซ้อมก่อน pilot" : "Recovery & pilot rehearsal") : localize(categoryLabels[category], lang)}<small>{categoryItems.length} {th ? "บทเรียน" : "lessons"}</small></h2>
              <ol className={`${s.lessonList} ${s.compactLessons}`}>{categoryItems.map((lesson) => <li key={lesson.slug}>
                <Link className={s.lessonRow} href={localizedPublicPath(`/learn/guides/${lesson.slug}?${lessonQuery}`, lang)}><span>{String(items.indexOf(lesson) + 1).padStart(2, "0")}</span><div><h3>{localize(lesson.title, lang)}</h3><p>{localize(lesson.summary, lang)}</p></div><b aria-hidden="true">›</b></Link>
              </li>)}</ol>
            </section>;
          })}
        </div>
      </section>
      <details className={`${s.readingDetails} ${s.inventoryReadingDetails}`}><summary><span aria-hidden="true">▣</span> {th ? "Checklist การอ่าน" : "Reading checklist"} · {items.length} {th ? "บทเรียน" : "lessons"}</summary>
        <ReadingChecklist items={items.map(({ slug, title }) => ({ slug, title }))} track={id} format={format} lang={lang} />
      </details>
    </div>
    </div>
  </>;
}
