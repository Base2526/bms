import Link from "next/link";
import { businessTrackIds, categoryLabels, lessons, localize, roleLabels, searchLessons, specialistTrackIds, tracks, trackOrder, isTrack, type Role } from "@/lib/learning/catalog";
import { learningLang, learningMetadata, LessonCard, Sidebar } from "./shared";
import s from "./learning.module.css";
import { localizedPublicPath } from "@/lib/publicSeo";
import StructuredData from "@/components/seo/StructuredData";
import { breadcrumbJsonLd } from "@/lib/seoJsonLd";
import { posGuideFile } from "@/lib/learning/downloads";

type Params = { q?: string; track?: string; role?: string };
export async function generateMetadata() {
  const lang = await learningLang();
  const th = lang === "th";
  return learningMetadata(th ? "ศูนย์เรียนรู้และคู่มือ BMS POS+" : "BMS POS+ learning center & guides", th ? "เริ่มตั้งแต่สมัครร้าน ข้อมูลร้าน ทีม ช่องทาง POS และตรวจความพร้อม พร้อมคู่มือตามประเภทร้าน อ่านฟรีโดยไม่ต้องเข้าสู่ระบบ" : "Public guides from shop signup through staff, channels, POS and go-live checks, plus guides by business type. No sign-in required.", "/learn", lang);
}
export default async function LearnPage(props: { searchParams: Promise<Params> }) {
  const searchParams = await props.searchParams;
  const lang = await learningLang();const th = lang === "th";
  const q = typeof searchParams.q === "string" ? searchParams.q.trim().slice(0, 200) : "";
  const track = typeof searchParams.track === "string" && isTrack(searchParams.track) ? searchParams.track : undefined;
  const role = typeof searchParams.role === "string" && Object.hasOwn(roleLabels, searchParams.role) ? searchParams.role as Role : undefined;
  const filtered = Boolean(q || track || role);
  const results = searchLessons(q, lang, track, role);
  const factoryResult = Boolean(q && !track && /โรงงาน|เชือก|หลอด|factory|twine|straw/i.test(q));
  const clinicResult = Boolean(q && !track && /คลินิก|ผู้ป่วยนอก|clinic|outpatient/i.test(q));
  const twentyResult = Boolean(q && !track && /20\s*บาท|ยี่สิบบาท|ร้าน\s*20|twenty.baht|20.baht/i.test(q));
  return <>
    <StructuredData id="learning-home-breadcrumb-jsonld" data={breadcrumbJsonLd(lang, [
      { name: th ? "หน้าหลัก" : "Home", path: "/" },
      { name: th ? "ศูนย์เรียนรู้" : "Learning center", path: "/learn" },
    ])} />
    <section className={s.homeHero}>
      <span className={s.eyebrow}>{th ? "อ่านฟรี · ไม่ต้องสมัคร · เริ่มได้ทีละขั้น" : "Free to read · No signup · Step by step"}</span>
      <h1>{th ? "ศูนย์เรียนรู้และคู่มือ BMS POS+" : "BMS POS+ learning center & guides"}</h1>
      <p>{th ? "เลือกคู่มือให้ตรงประเภทร้าน ตั้งค่าครั้งแรก ฝึกพนักงาน และหาคำตอบระหว่างทำงาน ทุกบทบอกขั้นตอน สิ่งที่ต้องตรวจ และข้อจำกัดตามระบบจริง" : "Choose your business guide, set up your shop, train your team and find help during service. Every lesson includes steps, checks and actual limitations."}</p>
      <form key={`${q}:${track || ""}:${role || ""}`} className={s.homeSearch} action={localizedPublicPath("/learn", lang)} method="get" role="search">
        <label htmlFor="learning-query">{th ? "ค้นหาวิธีใช้งาน" : "Search guides"}
        <input id="learning-query" type="search" name="q" defaultValue={q} maxLength={200} placeholder={th ? "เช่น แยกบิล, สมัครสมาชิก, QR รับเงิน" : "Try split bills, member signup, payment QR"} />
        </label>
          <label>{th ? "ประเภทคู่มือ" : "Guide type"}<select name="track" defaultValue={track || ""}><option value="">{th ? "ทุกคู่มือ" : "All guides"}</option><option value="getting-started">{localize(tracks["getting-started"].title, lang)}</option><optgroup label={th ? "ตามประเภทร้าน" : "By business type"}>{businessTrackIds.map((id) => <option key={id} value={id}>{localize(tracks[id].title, lang)}</option>)}</optgroup><optgroup label={th ? "คู่มือเฉพาะงาน" : "Specialist guides"}>{specialistTrackIds.map((id) => <option key={id} value={id}>{localize(tracks[id].title, lang)}</option>)}</optgroup></select></label>
          <label>{th ? "บทบาทของคุณ" : "Your role"}<select name="role" defaultValue={role || ""}><option value="">{th ? "ทุกบทบาท" : "All roles"}</option>{(Object.keys(roleLabels) as Role[]).map((id) => <option key={id} value={id}>{localize(roleLabels[id], lang)}</option>)}</select></label>
        <button type="submit" className={s.button}>{th ? "ค้นหาคู่มือ" : "Search guides"}</button>
        {filtered && <Link href={localizedPublicPath("/learn", lang)} className={s.clearFilters}>{th ? "ล้างตัวกรอง" : "Clear filters"}</Link>}
      </form>
    </section>
    <div className={`${s.layout} ${s.homeLayout}`}>
      <Sidebar lang={lang} />
      <div className={s.homeContents}>
        <section className={s.callout}><h2>{th ? "เริ่มต้นใช้งานและตั้งค่าร้าน" : "Getting started & shop setup"}</h2><p>{th ? "อ่านตามลำดับตั้งแต่สมัครและเข้าใช้งาน กรอกข้อมูลร้าน เพิ่มทีม เชื่อม LINE/Facebook/Instagram/TikTok ตั้ง POS และตรวจผลก่อนเปิดจริง" : "Follow the path from signup and sign-in through shop profile, staff, LINE/Facebook/Instagram/TikTok, POS and go-live checks."}</p><Link className={s.button} href={localizedPublicPath("/learn/getting-started", lang)}>{th ? "เปิดเส้นทางเริ่มต้น" : "Open getting-started path"} →</Link></section>
        {filtered ? <section>
          <h2 className={s.sectionTitle}>{th ? "ผลการค้นหา" : "Search results"} · {results.length + Number(factoryResult) + Number(twentyResult) + Number(clinicResult)}</h2>
          {results.length || factoryResult || twentyResult || clinicResult ? <div className={s.grid}>{clinicResult && <Link className={s.card} href={localizedPublicPath("/learn/clinic", lang)}><span className={s.tag}>Technical pilot</span><h3>{th ? "คลินิกผู้ป่วยนอก" : "Outpatient clinic"}</h3><p>{th ? "ลงทะเบียน นัดหมาย เวชระเบียน และค่าบริการ ด้วยข้อมูลสังเคราะห์เท่านั้น" : "Registration, appointments, records and charges with synthetic data only."}</p><span className={s.arrow}>{th ? "เปิดคู่มือ" : "Open guide"} →</span></Link>}{twentyResult && <Link className={s.card} href={localizedPublicPath("/learn/twenty-baht-shop", lang)}><span className={s.tag}>{th ? "คู่มือทดลอง" : "Pilot guide"}</span><h3>{th ? "ร้าน 20 บาท" : "Twenty-baht shop"}</h3><p>{th ? "แยก SKU นำเข้า นับสต็อก ขาย คืน และปิดกะ" : "SKUs, import, stock count, sales, returns and shifts."}</p><span className={s.arrow}>{th ? "เปิดคู่มือ" : "Open guide"} →</span></Link>}{factoryResult && <Link className={s.card} href={localizedPublicPath("/learn/factory-twine-straw", lang)}><span className={s.tag}>{th ? "คู่มือทดลอง" : "Pilot guide"}</span><h3>{th ? "โรงงานเชือกพลาสติกและหลอดพลาสติก" : "Plastic twine & straw factory"}</h3><p>{th ? "สมัคร สร้างสินค้า รับวัตถุดิบ ผลิต ตรวจ QC และตรวจยอดสต็อก" : "Signup, catalog, receiving, production, QC and stock balances."}</p><span className={s.arrow}>{th ? "เปิดคู่มือ" : "Open guide"} →</span></Link>}{results.map((lesson) => <LessonCard key={lesson.slug} lesson={lesson} lang={lang} track={track} />)}</div> : <div className={s.empty}><h3>{th ? "ยังไม่พบบทเรียนที่ตรงกัน" : "No matching lesson"}</h3><p>{th ? "ลองคำสั้นลง เช่น โต๊ะ, PIN หรือ คืนเงิน หรือเลือกดูเส้นทางตามประเภทร้าน" : "Try shorter terms such as table, PIN or refund, or browse a business learning path."}</p><Link className={s.secondary} href={localizedPublicPath("/learn", lang)}>{th ? "ดูคู่มือทั้งหมด" : "Browse all guides"}</Link></div>}
        </section> : <>
          <section><h2 className={s.sectionTitle}>{th ? "เริ่มจากร้านของคุณ" : "Start with your business"}</h2>
            <div className={s.grid}>{businessTrackIds.map((id) => <article className={`${s.card} ${s.businessCard}`} key={id}>
              <Link className={s.businessCardMain} href={localizedPublicPath(`/learn/${id}`, lang)}>
                <h3><span className={s.icon} aria-hidden="true">{tracks[id].icon}</span> {localize(tracks[id].title, lang)}</h3>
                <p>{localize(tracks[id].description, lang)}</p><div className={s.businessMeta}><span className={s.tag}>{trackOrder[id].length} {id === "building-materials" ? (th ? "บทเรียน · คู่มือทดลอง ยังไม่พร้อมเปิดใช้ครบ" : "lessons · Pilot guide, incomplete for rollout") : (th ? "บทเรียน · ตั้งค่าถึงเปิดจริง" : "lessons · Setup to launch")}</span><span className={s.arrow}>{th ? "เริ่มเรียน" : "Start learning"} →</span></div>
              </Link>
              <a className={s.businessDownload} href={posGuideFile(id, "docx")} download>{th ? "ดาวน์โหลด Word ภาษาไทย (.docx)" : "Download Thai Word (.docx)"}{id === "building-materials" ? " · PILOT" : ""} ↓</a>
              <a className={s.businessDownload} href={posGuideFile(id, "pdf")} download>{th ? "ดาวน์โหลด PDF ภาษาไทย" : "Download Thai PDF"}{id === "building-materials" ? " · PILOT" : ""} ↓</a>
            </article>)}<Link className={`${s.card} ${s.businessCard}`} href={localizedPublicPath("/learn/clinic", lang)}><h3><span className={s.icon} aria-hidden="true">🩺</span> {th ? "คลินิกผู้ป่วยนอก" : "Outpatient clinic"}</h3><p>{th ? "คู่มือทดลองหนึ่งสาขา: ลงทะเบียน นัดหมาย เวชระเบียน และค่าบริการ ใช้ข้อมูลสังเคราะห์เท่านั้น" : "One-branch technical pilot for registration, appointments, records and charges. Synthetic data only."}</p><div className={s.businessMeta}><span className={s.tag}>{th ? "Technical pilot · ยังไม่พร้อมใช้กับผู้ป่วยจริง" : "Technical pilot · Not ready for real patients"}</span><span className={s.arrow}>{th ? "เปิดคู่มือ" : "Open guide"} →</span></div></Link></div>
          </section>
          <section><h2 className={s.sectionTitle}>{th ? "คู่มือเฉพาะงาน" : "Specialist guides"}</h2>
            <div className={s.grid}><Link className={`${s.card} ${s.businessCard}`} href={localizedPublicPath("/learn/twenty-baht-shop", lang)}><h3><span className={s.icon} aria-hidden="true">🏷️</span> {th ? "ร้าน 20 บาท" : "Twenty-baht shop"}</h3><p>{th ? "คู่มือสแกน ขาย รับเข้า คืน และปิดกะ พร้อมตัวอย่างสามสินค้าและเสียงบรรยาย" : "Scan, sell, receive, return and close the shift with a three-product example and narration."}</p><div className={s.businessMeta}><span className={s.tag}>{th ? "คู่มือทดลอง · ต้องตรวจอุปกรณ์จริง" : "Pilot guide · Hardware check needed"}</span><span className={s.arrow}>{th ? "เปิดคู่มือ" : "Open guide"} →</span></div></Link>{specialistTrackIds.map((id) => <Link className={`${s.card} ${s.businessCard}`} href={localizedPublicPath(`/learn/${id}`, lang)} key={id}>
              <h3><span className={s.icon} aria-hidden="true">{tracks[id].icon}</span> {localize(tracks[id].title, lang)}</h3>
              <p>{localize(tracks[id].description, lang)}</p><div className={s.businessMeta}><span className={s.tag}>{trackOrder[id].length} {id === "kiosk" ? (th ? "บทเรียน · คู่มือทดลอง · ยัง No-Go" : "lessons · Pilot guide · No-Go") : (th ? "บทเรียน · ใช้ร่วมหลายประเภทร้าน" : "lessons · Cross-business workflow")}</span><span className={s.arrow}>{th ? "เปิดคู่มือ" : "Open guide"} →</span></div>
            </Link>)}<Link className={`${s.card} ${s.businessCard}`} href={localizedPublicPath("/learn/factory-twine-straw", lang)}>
              <h3><span className={s.icon} aria-hidden="true">🏭</span> {th ? "โรงงานเชือกพลาสติกและหลอดพลาสติก" : "Plastic twine & straw factory"}</h3>
              <p>{th ? "ตัวอย่างกรอกข้อมูลตั้งแต่สมัคร สร้าง SKU รับวัตถุดิบ ตั้ง BOM ผลิต ตรวจ QC จนถึงยอดสต็อก" : "Worked examples from signup and SKUs through receiving, BOMs, production, QC and stock balances."}</p>
              <div className={s.businessMeta}><span className={s.tag}>{th ? "คู่มือทดลอง · ยังไม่เปิดใช้ production" : "Pilot guide · Not deployed to production"}</span><span className={s.arrow}>{th ? "เปิดคู่มือ" : "Open guide"} →</span></div>
            </Link></div>
          </section>
          <section className={s.callout}><h2>{th ? "เพิ่งเริ่มใช้ BMS POS+?" : "New to BMS POS+?"}</h2><p>{th ? "อ่านภาพรวมก่อน แล้วตั้งสาขา พนักงาน สินค้า และเครื่องขายตามลำดับ ทดลองในร้านทดสอบก่อนเริ่มรับเงินจริง" : "Start with the overview, then configure branches, staff, products and registers. Rehearse in a test shop before taking real payments."}</p><div className={s.links}><Link href={localizedPublicPath("/learn/guides/start-here", lang)}>{th ? "เริ่มบทแรก →" : "First lesson →"}</Link><Link href={localizedPublicPath("/learn/guides/launch-checklist", lang)}>{th ? "Checklist เปิดร้าน →" : "Launch checklist →"}</Link></div></section>
          {(Object.keys(categoryLabels) as (keyof typeof categoryLabels)[]).map((category) => <section className={s.section} key={category}>
            <h2 className={s.sectionTitle}>{localize(categoryLabels[category], lang)}</h2><div className={s.grid}>{lessons.filter((lesson) => lesson.category === category).map((lesson) => <LessonCard key={lesson.slug} lesson={lesson} lang={lang} />)}</div>
          </section>)}
        </>}
        <section className={s.callout}><h2>{th ? "มีผู้ช่วยแนะนำการใช้งานอยู่ในระบบ" : "In-app guidance when you need it"}</h2>
          <p>{th ? "ถามวิธีใช้เมนูหรือข้อมูลร้านผ่านผู้ช่วยหลังเข้าสู่ระบบตามสิทธิ์ ศูนย์เรียนรู้นี้ค้นบทความสาธารณะได้ทันที และไม่อ่านข้อมูลของร้าน" : "After signing in, ask the assistant about workflows or authorized shop data. This public learning center searches published articles without accessing shop records."}</p>
          <div className={s.links}><Link href={localizedPublicPath("/learn/guides/reports-ai", lang)}>{th ? "ดูตัวอย่างคำถามและขอบเขต AI →" : "Example questions & AI limits →"}</Link><Link href={localizedPublicPath("/support", lang)}>{th ? "ยังหาคำตอบไม่เจอ? ติดต่อทีมงาน" : "Still need help? Contact support"}</Link></div>
        </section>
      </div>
    </div>
  </>;
}
