"use client";

import Image from "next/image";
import Link from "next/link";
import type { CSSProperties } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { RecordedNarration } from "@/components/marketing/restaurant/recordedNarration";
import { recipeFoodCostAi as ai, recipeFoodCostExample as example, recipeFoodCostLanes, recipeFoodCostNodes as nodes } from "@/lib/learning/recipeFoodCostFlow";
import { recipeWorkbookIssueText } from "@/lib/bms/recipeWorkbookMessages";
import { FOOD_COST_WORKBOOK } from "@/lib/learning/downloads";
import { localizedPublicPath } from "@/lib/publicSeo";
import { LearningFlowFullscreen } from "./LearningFlowFullscreen";
import audioManifest from "./recipeFoodCostThaiAudio.json";
import s from "./learning.module.css";
import k from "./kiosk-flow.module.css";
import r from "./recipe-food-cost.module.css";

type Recording = { text: string; file: string; duration: number; sha256: string };
const recordings = audioManifest as Record<string, Recording>;
// A changed narration line without a new recording turns the whole page back to the device voice.
const packComplete = nodes.every((node, index) => recordings[String(index)]?.text === node.narration.th);

// Captured with the example data by scripts/capture-recipe-food-cost-guide.mjs.
const screens = [
  { file: "yield", lesson: "recipe-yield", width: 736, height: 160,
    th: ["1. ใส่ Yield และใช้ได้จริง", "กุ้ง Yield 60% ใช้ได้จริง 80 กรัม ระบบเติมจำนวนตัดสต็อกเป็น 134"], en: ["1. Enter yield and usable amount", "Shrimp at 60% yield with 80 g usable fills the stock quantity with 134"] },
  { file: "q-factor", lesson: "recipe-q-factor", width: 736, height: 334,
    th: ["2. ใส่ Q-Factor พร้อมที่มา", "เลือกช่องนี้ ใส่ 5% และเขียนว่าคำนวณจากอะไร"], en: ["2. Enter Q-Factor with its source", "Check the box, enter 5% and say how you worked it out"] },
  { file: "cost", lesson: "recipe-food-cost-read", width: 736, height: 643,
    th: ["3. อ่านต้นทุนอาหารและ Food cost %", "ต้นทุนอาหาร 50.95 บาท รายรับก่อน VAT 129.91 บาท Food cost 39.22%"], en: ["3. Read food cost and food cost %", "Food cost ฿50.95, revenue before VAT ฿129.91, food cost 39.22%"] },
  { file: "price", lesson: "recipe-target-price", width: 876, height: 556,
    th: ["4. จำลองราคาจากเป้า 35%", "ราคาขั้นต่ำรวม VAT 155.77 บาท ยังไม่เปลี่ยนราคาขายจริง"], en: ["4. Try prices against a 35% target", "Minimum price ฿155.77 including VAT. The real price has not changed"] },
  { file: "import-errors", lesson: "recipe-excel-import", width: 896, height: 246,
    th: ["5. นำเข้า Excel: ดูจุดที่ต้องแก้", "บอกช่อง ค่าที่พบ ผิดอะไร และแก้อย่างไร ยังไม่บันทึกอะไร"], en: ["5. Excel import: see what to fix", "Shows the cell, the value found, the problem and the fix. Nothing is saved"] },
  { file: "import-compare", lesson: "recipe-excel-import", width: 896, height: 477,
    th: ["6. นำเข้า Excel: เทียบผลก่อนยืนยัน", "ผลในไฟล์กับผลที่ BMS คิดใหม่ตรงกันทุกบรรทัด"], en: ["6. Excel import: compare before confirming", "The file and the fresh BMS calculation agree on every line"] },
] as const;

const dineIn = example.scenarios[0];
// Worded by the import screen itself, so the guide cannot drift from what the shop sees.
const wrongCells = [
  { cell: "D5", found: "80 กรัม", code: "NOT_A_NUMBER", params: { label: "ใช้ได้จริง" } },
  { cell: "E8", found: "180", code: "YIELD_RANGE", params: { label: "Yield %" } },
] as const;
const excelSteps = [
  { th: ["ดาวน์โหลด", "ไม่ต้องสมัคร ใช้ตัวอย่างข้าวผัดกุ้ง"], en: ["Download", "No account needed. Uses the shrimp fried rice example (file in Thai)"] },
  { th: ["คิดเอง", "กรอกช่องเหลือง 25 ข้อ ไฟล์บอกว่าตรงไหม และมีเฉลยพร้อมสูตร"], en: ["Work it out", "Fill in 25 yellow cells. The file marks each one and shows the formula"] },
  { th: ["ใส่เมนูของร้าน", "แก้ชีต “4 เมนูของคุณ” 1 ไฟล์ = 1 เมนู"], en: ["Add your own item", "Edit the last sheet. One file = one menu item"] },
  { th: ["นำเข้าและเทียบ", "BMS คิดใหม่ทุกค่า ตรงกันจึงกดบันทึกได้"], en: ["Import and compare", "BMS recalculates everything. You can save only when it agrees"] },
] as const;

export function RecipeFoodCostOverview({ lang }: { lang: "th" | "en" }) {
  const th = lang === "th";
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const recorded = th && packComplete;
  const [speechReady, setSpeechReady] = useState(recorded);
  const audioElement = useRef<HTMLAudioElement>(null);
  const audioPlayer = useRef<RecordedNarration | undefined>(undefined);
  const current = nodes[step];
  const flowTitle = th ? "Flow ต้นทุนสูตร: ข้าวผัดกุ้งหนึ่งจาน" : "Recipe cost flow: one shrimp fried rice";
  const lesson = (slug: string) => localizedPublicPath(`/learn/guides/${slug}?track=recipe-food-cost`, lang);

  useEffect(() => { setSpeechReady(recorded || ("speechSynthesis" in window && "SpeechSynthesisUtterance" in window)); }, [recorded]);

  // The player ignores a repeated key, so the click handler and the effect below may both call this.
  const playRecording = useCallback((target: number) => {
    if (!audioElement.current) return;
    audioPlayer.current ??= new RecordedNarration(audioElement.current);
    audioPlayer.current.play(`${target}:${speed}`, recordings[String(target)].file, speed,
      () => { if (target === nodes.length - 1) setPlaying(false); else setStep(target + 1); },
      () => { setPlaying(false); setSpeechReady(false); });
  }, [speed]);

  // One cue per step. Cleanup detaches its handlers first, so a cancelled cue never advances the flow.
  useEffect(() => {
    if (!playing) return;
    if (!document.querySelector("dialog[data-learning-fullscreen][open]")) {
      document.getElementById(`recipe-flow-${nodes[step].id}`)?.scrollIntoView({ block: "center",
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    }
    if (recorded) {
      playRecording(step);
      return () => audioPlayer.current?.stop();
    }
    const utterance = new SpeechSynthesisUtterance(nodes[step].narration[lang]);
    utterance.lang = th ? "th-TH" : "en-US";
    utterance.rate = speed;
    const voice = window.speechSynthesis.getVoices().find((item) => item.lang.toLowerCase().startsWith(lang));
    if (voice) utterance.voice = voice;
    utterance.onend = () => { if (step === nodes.length - 1) setPlaying(false); else setStep(step + 1); };
    utterance.onerror = () => { setPlaying(false); setSpeechReady(false); };
    window.speechSynthesis.speak(utterance);
    return () => { utterance.onend = null; utterance.onerror = null; window.speechSynthesis.cancel(); };
  }, [lang, playRecording, playing, recorded, speed, step, th]);

  const move = useCallback((next: number) => {
    setPlaying(false);
    setStep(Math.max(0, Math.min(next, nodes.length - 1)));
  }, []);
  function togglePlaying() {
    if (playing) { setPlaying(false); return; }
    const target = step === nodes.length - 1 ? 0 : step;
    // Start inside the tap itself: phones refuse audio that begins later.
    if (recorded) playRecording(target);
    setStep(target);
    setPlaying(true);
  }

  function renderDiagram(fullscreen = false) {
    return <div className={`${s.inventoryFlowDiagram} ${s.businessFlowDiagram} ${k.diagram} ${r.flow}`} data-track="recipe-food-cost">
      {recipeFoodCostLanes.map((lane, laneIndex) => <div className={`${s.inventoryFlowLane} ${s.businessFlowLane} ${k.lane}`} key={lane.label.en}>
        <span className={s.inventoryFlowBranch} aria-hidden="true">{laneIndex === 0 ? "" : "↳"}</span>
        <div className={k.laneContent}>
          <span className={k.laneLabel}>{lane.label[lang]}</span>
          <ol style={{ "--flow-columns": String(lane.nodes.length) } as CSSProperties}>
            {lane.nodes.map((node, index) => {
              const position = nodes.indexOf(node);
              const active = step === position;
              return <li key={node.id} id={fullscreen ? undefined : `recipe-flow-${node.id}`} data-tone={node.tone} data-active={active} data-flow-active={active}>
                {active && playing && <span className={s.inventoryFlowSpeaker} aria-hidden="true">♪</span>}
                {node.ai && <span className={s.inventoryFlowAiBadge}><b aria-hidden="true">✦</b> {node.ai === "customer" ? (th ? "AI ลูกค้า" : "Customer AI") : (th ? "AI เจ้าของร้าน" : "Owner AI")}</span>}
                <button type="button" className={k.node} onClick={() => move(position)} aria-current={active ? "step" : undefined}>
                  <span className={s.inventoryFlowIcon} aria-hidden="true">{node.icon}</span>
                  <span><strong>{node.title[lang]}</strong><small>{node.detail[lang]}</small></span>
                </button>
                {index < lane.nodes.length - 1 && <span className={s.inventoryFlowArrow} aria-hidden="true">→</span>}
              </li>;
            })}
          </ol>
        </div>
      </div>)}
    </div>;
  }

  return <>
    <section className={r.section} id="recipe-excel" aria-labelledby="recipe-excel-title">
      <h2 id="recipe-excel-title">{th ? "คิดเองก่อน แล้วค่อยเชื่อระบบ" : "Work it out first, then trust the system"}</h2>
      <ol className={r.path}>{excelSteps.map((item, index) => <li key={item.en[0]}>
        <b aria-hidden="true">{index + 1}</b><div><strong>{item[lang][0]}</strong><span>{item[lang][1]}</span></div>
      </li>)}</ol>
      <dl className={r.proof}>
        {([[th ? "ต้นทุนอาหารต่อจาน" : "Food cost per plate", example.foodCost], ["Food cost %", dineIn.percent]] as const).map(([label, value]) => <div key={label}>
          <dt>{label}</dt><dd>{th ? "ในไฟล์" : "File"} {value} · BMS {value} <span>✓ {th ? "ตรงกัน" : "Match"}</span></dd></div>)}
      </dl>
    </section>
    <section className={`${s.inventoryOverview} ${s.businessOverview} ${k.overview} ${r.overview}`} aria-labelledby="recipe-overview-title">
      <div className={s.inventoryOverviewHeading}>
        <div><span className={s.inventoryAiEyebrow}>AI · FOOD COST</span>
          <h2 id="recipe-overview-title">{th ? "จากกุ้งหนึ่งตัว ถึงราคาขายหนึ่งจาน" : "From one shrimp to the price of one plate"}</h2>
          <p>{th ? "กดแต่ละกล่องเพื่ออ่านคำอธิบาย ใช้ตัวอย่างข้าวผัดกุ้งจานเดียวกันตลอดหน้า ราคาทั้งหมดเป็นข้อมูลสมมติ" : "Select a box to read it. The whole page uses the same shrimp fried rice, and every price is fictional."}</p>
        </div>
        <div className={s.inventoryNarration}>
          <button type="button" onClick={togglePlaying} disabled={!speechReady} aria-pressed={playing}>{playing ? (th ? "❚❚ หยุดเสียง" : "❚❚ Pause audio") : (th ? "▶ เล่นพร้อมภาพ" : "▶ Play with visual")}</button>
          <span role="status">{speechReady ? (recorded ? "เสียงบรรยายไทยสร้างด้วย AI สำหรับคู่มือนี้ และกล่องจะเลื่อนตามคำบรรยาย" : th ? "ใช้เสียงอ่านของอุปกรณ์ และกล่องจะเลื่อนตามคำบรรยาย" : "Uses your device's voice; the box follows the narration") : (th ? "อุปกรณ์นี้เล่นเสียงไม่ได้ เลือกกล่องเพื่ออ่านแทน" : "This device cannot play speech; select a box to read")}</span>
        </div>
      </div>
      {recorded && <audio ref={audioElement} preload="none" data-recipe-recorded-narration />}
      <nav className={`${k.tabs} ${r.tabs}`} aria-label={th ? "หัวข้อคู่มือต้นทุนสูตร" : "Recipe cost guide sections"}>
        <a href="#recipe-flow">{th ? "ภาพรวม" : "Overview"}</a>
        <a href="#recipe-workbook">{th ? "นำเข้าจาก Excel" : "Import from Excel"}</a>
        <a href="#recipe-customer-ai">{th ? "สำหรับลูกค้า" : "For customers"}</a>
        <a href="#recipe-owner-ai">{th ? "สำหรับเจ้าของร้าน" : "For owners"}</a>
        <a href="#recipe-example">{th ? "ตัวอย่างคำนวณ" : "Worked example"}</a>
        <a href="#recipe-screens">{th ? "หน้าจอจริง" : "Real screens"}</a>
      </nav>
      <section className={s.inventoryFlowPanel} id="recipe-flow" aria-labelledby="recipe-flow-title">
        <div className={s.flowPanelHeading}>
          <h3 id="recipe-flow-title">{flowTitle}</h3>
          <LearningFlowFullscreen lang={lang} title={flowTitle} cueText={current.narration[lang]} step={step} total={nodes.length} playing={playing}
            canPlay={speechReady} onTogglePlaying={togglePlaying} onPrevious={() => move(step - 1)} onNext={() => move(step + 1)} renderDiagram={() => renderDiagram(true)}
            detailNote={th ? "ตัวเลขเป็นตัวอย่าง ใช้ต้นทุนและ Yield ของร้านเองก่อนตั้งราคา" : "Example figures. Use your own costs and yields before pricing"} />
        </div>
        <div className={s.inventoryPlayback} data-playing={playing}>
          <div className={s.inventoryPlaybackHeading}>
            <span>{th ? "ขั้น" : "Step"} {step + 1} / {nodes.length}</span>
            <div className={s.inventoryPlaybackControls}>
              <button type="button" onClick={() => move(step - 1)} disabled={step === 0}>{th ? "ก่อนหน้า" : "Previous"}</button>
              <button type="button" onClick={() => move(step + 1)} disabled={step === nodes.length - 1}>{th ? "ถัดไป" : "Next"}</button>
              <button type="button" onClick={() => move(0)}>{th ? "เริ่มใหม่" : "Restart"}</button>
              <label>{th ? "ความเร็ว" : "Speed"}<select value={speed} onChange={(event) => { setPlaying(false); setSpeed(Number(event.target.value)); }}><option value="0.75">0.75×</option><option value="1">1×</option><option value="1.25">1.25×</option></select></label>
            </div>
          </div>
          <p aria-live={playing ? "off" : "polite"}>{current.narration[lang]}</p>
          <Link className={k.lessonLink} href={lesson(current.lesson)}>{th ? "อ่านบทเรียนขั้นนี้" : "Read this lesson"} →</Link>
        </div>
        {renderDiagram()}
        <p className={s.inventoryFlowNote}><span aria-hidden="true">⇪</span> <span>{th ? "ขั้น 1 ถึง 4 กรอกเองในระบบ หรือนำเข้าจาก Excel แทนได้" : "Enter steps 1 to 4 yourself, or import them from Excel."} <a className={r.inlineLink} href="#recipe-workbook">{th ? "ดูวิธีนำเข้า" : "See how"}</a></span></p>
        <p className={s.inventoryFlowNote}><span aria-hidden="true">▣</span> {th ? "ทั้งสามค่าใช้วางแผน ไม่เปลี่ยนบิล ราคาขาย หรือรายงานต้นทุนจริง มีเพียงจำนวนในสูตรที่กำหนดการตัดสต็อก" : "All three values are for planning. They do not change bills, prices or actual cost reports. Only the recipe quantity controls stock."}</p>
      </section>

      <h3 className={s.inventoryAiTitle}><span aria-hidden="true">✦</span> {th ? "AI ช่วยลูกค้าและเจ้าของร้านคนละขอบเขต" : "AI helps customers and owners within different boundaries"}</h3>
      <div className={s.inventoryAiGrid}>
        <section className={`${s.inventoryAudienceCard} ${s.inventoryCustomerCard}`} id="recipe-customer-ai" aria-labelledby="recipe-customer-title" data-active={current.id === ai.customer.focus}>
          <div className={s.inventoryAudienceHeading}><h4 id="recipe-customer-title"><span aria-hidden="true">●</span> {ai.customer.title[lang]}</h4><span>{th ? "ต้องเชื่อมต่อและเปิดใช้งาน" : "Must be connected and enabled"}</span></div>
          <div className={s.inventoryChannels}><span>LINE OA</span><span>Facebook</span><span>Instagram</span><span>Web chat</span></div>
          <div className={s.inventoryCustomerPath}><span>{th ? "ลูกค้าถาม" : "Customer asks"}</span><b aria-hidden="true">→</b><span>{th ? "AI เรียกเครื่องมือ" : "AI calls a tool"}</span><b aria-hidden="true">→</b><span>{th ? "ตอบข้อมูลที่อนุญาต" : "Approved facts only"}</span></div>
          <div className={s.inventoryChatExample}><p><strong>{th ? "ลูกค้า" : "Customer"}</strong>{ai.customer.question[lang]}</p><p><strong>AI</strong>{ai.customer.answer[lang]}</p></div>
          <strong className={s.businessCapabilityTitle}>{th ? "สิ่งที่ AI ทำได้" : "What AI can do"}</strong>
          <ul className={s.inventoryCapabilities}>{ai.customer.capabilities[lang].map((item) => <li key={item}>{item}</li>)}</ul>
          <p className={s.inventoryAudienceLimit}><span aria-hidden="true">🔒</span> {ai.customer.limit[lang]}</p>
        </section>
        <section className={`${s.inventoryAudienceCard} ${s.inventoryOwnerCard}`} id="recipe-owner-ai" aria-labelledby="recipe-owner-title" data-active={current.id === ai.owner.focus}>
          <div className={s.inventoryAudienceHeading}><h4 id="recipe-owner-title"><span aria-hidden="true">●</span> {ai.owner.title[lang]}</h4><span>{th ? "ตรวจสิทธิ์ก่อนอ่านข้อมูล" : "Permission checked before every read"}</span></div>
          <blockquote className={s.inventoryOwnerQuestion}>{ai.owner.question[lang]}</blockquote>
          <strong className={s.businessCapabilityTitle}>{th ? "AI ช่วยเจ้าของร้านได้" : "What owners can ask AI"}</strong>
          <ul className={s.inventoryCapabilities}>{ai.owner.capabilities[lang].map((item) => <li key={item}>{item}</li>)}</ul>
          <div className={s.inventoryReportExample}>
            <div className={s.inventorySampleHeading}><span>{th ? "ตัวอย่างโครงสร้างคำตอบ" : "Sample answer structure"}</span><strong>{th ? "เมื่อใช้งานจริง ตัวเลขมาจากข้อมูลที่ตรวจสอบแล้ว" : "Live use replaces these labels with verified system data."}</strong></div>
            <dl>{ai.owner.metrics[lang].map((metric) => <div key={metric.label}><dt>{metric.label}</dt><dd>{metric.value}</dd></div>)}</dl>
            <div className={s.inventoryExportRow}><span>{th ? "ส่งออกรายงานกำไร" : "Export profit report"}</span><b>XLSX</b><b>CSV</b><b>PDF</b></div>
          </div>
          <p className={s.inventoryAudienceLimit}><span aria-hidden="true">🔒</span> {ai.owner.limit[lang]}</p>
        </section>
      </div>
      <section className={s.businessAuthority} aria-labelledby="recipe-authority-title">
        <h3 id="recipe-authority-title"><span aria-hidden="true">!</span> {th ? "ข้อมูลสำคัญที่ควรรู้" : "Important authority boundaries"}</h3>
        <ul>{ai.authority[lang].map((item) => <li key={item}>{item}</li>)}</ul>
      </section>
      <div className={s.inventoryArchitecture} role="group" aria-label={th ? "ภาพรวมการทำงาน" : "How it fits together"}>
        {ai.architecture[lang].map((item, index) => <span key={item}>{item}{index < ai.architecture[lang].length - 1 && <b aria-hidden="true">→</b>}</span>)}
      </div>
      <Link className={s.inventoryGuideLink} href={lesson("recipe-food-cost-overview")}>{th ? "เปิดบทเรียนที่เกี่ยวข้อง" : "Open the related lesson"} →</Link>
    </section>

    <section className={r.section} id="recipe-example" aria-labelledby="recipe-example-title">
      <h2 id="recipe-example-title">{th ? "ตัวอย่างคำนวณ: ข้าวผัดกุ้งหนึ่งจาน" : "Worked example: one shrimp fried rice"}</h2>
      <div className={r.formulas}>
        <p><strong>{th ? "ต้นทุนอาหารต่อหน่วย" : "Food cost per unit"}</strong>{th ? "(วัตถุดิบทั้งสูตร + Q-Factor) ÷ จำนวนผลผลิต" : "(recipe ingredients + Q-Factor) ÷ output quantity"}</p>
        <p><strong>Food cost %</strong>{th ? "ต้นทุนอาหารต่อหน่วย ÷ รายรับก่อน VAT × 100" : "food cost per unit ÷ revenue before VAT × 100"}</p>
      </div>
      <div className={r.scroll} role="region" aria-label={th ? "ตารางต้นทุนวัตถุดิบ" : "Ingredient cost table"} tabIndex={0}>
        <table className={r.table}><thead><tr>
          <th scope="col">{th ? "วัตถุดิบ" : "Ingredient"}</th><th scope="col">{th ? "ใช้ได้จริง" : "Usable"}</th><th scope="col">Yield</th>
          <th scope="col">{th ? "ตัดสต็อก" : "From stock"}</th><th scope="col">{th ? "บาทต่อหน่วย" : "฿ per unit"}</th><th scope="col">{th ? "ต้นทุน" : "Cost"}</th>
        </tr></thead><tbody>
          {example.ingredients.map((item) => <tr key={item.name.en}><th scope="row">{item.name[lang]}</th>
            <td>{item.usable ? `${item.usable} ${item.unit[lang]}` : "–"}</td><td>{item.yieldPercent ? `${item.yieldPercent}%` : "–"}</td>
            <td>{item.qty} {item.unit[lang]}</td><td>{item.unitCost.toFixed(2)}</td><td>{item.cost}</td></tr>)}
          <tr><th scope="row" colSpan={5}>{th ? "รวมวัตถุดิบ" : "Ingredients"}</th><td>{example.ingredientTotal}</td></tr>
          <tr><th scope="row" colSpan={5}>Q-Factor {example.qFactorPercent}%</th><td>{example.qFactor}</td></tr>
          <tr className={r.total}><th scope="row" colSpan={5}>{th ? "ต้นทุนอาหารต่อจาน" : "Food cost per plate"}</th><td>{example.foodCost}</td></tr>
        </tbody></table>
      </div>
      <h3>{th ? `เทียบราคา เป้า Food cost ${example.targetPercent}%` : `Compare prices against a ${example.targetPercent}% target`}</h3>
      <div className={r.scroll} role="region" aria-label={th ? "ตารางเทียบราคาขาย" : "Price comparison table"} tabIndex={0}>
        <table className={r.table}><thead><tr>
          <th scope="col">{th ? "สถานการณ์" : "Scenario"}</th><th scope="col">{th ? "ราคา" : "Price"}</th><th scope="col">{th ? "รายรับก่อน VAT" : "Before VAT"}</th>
          <th scope="col">Food cost %</th><th scope="col">{th ? "ราคาขั้นต่ำถึงเป้า" : "Minimum price"}</th><th scope="col">{th ? "กำไรส่วนเกินต่อจาน" : "Contribution"}</th>
        </tr></thead><tbody>
          {example.scenarios.map((item) => <tr key={item.name.en}><th scope="row">{item.name[lang]}</th><td>{item.price}</td><td>{item.net}</td><td>{item.percent}</td><td>{item.target}</td><td>{item.contribution}</td></tr>)}
        </tbody></table>
      </div>
      <p className={r.note}>{th ? `กำไรส่วนเกินหักค่าแรง ${example.labor.toFixed(2)} บาท แก๊ส ${example.gas.toFixed(2)} บาท GP และค่ากล่องแล้ว แต่ยังไม่หักค่าเช่า แถวเดลิเวอรีเลือกฐานคำนวณ GP เป็นยอดลูกค้าจ่ายรวม VAT เดลิเวอรีมี Food cost % ต่ำกว่าแต่เหลือเงินน้อยกว่า จึงต้องดูสองค่านี้คู่กัน` : `Contribution is after ฿${example.labor.toFixed(2)} labor, ฿${example.gas.toFixed(2)} gas, GP and packaging, but before rent. The delivery row uses Customer payment including VAT as the GP calculation base. Delivery has the lower food cost % yet leaves less money, so read both together.`}</p>
    </section>

    <section className={r.section} id="recipe-workbook" aria-labelledby="recipe-workbook-title">
      <h2 id="recipe-workbook-title">{th ? "นำเข้าสูตรจาก Excel" : "Import a recipe from Excel"}</h2>
      <p className={r.note}>{th ? "BMS อ่านเฉพาะชีต “4 เมนูของคุณ” จะนำเข้าตัวอย่างข้าวผัดกุ้งที่มีอยู่แล้ว หรือแก้เป็นเมนูของร้านก่อนก็ได้ 1 ไฟล์ = 1 เมนู วัตถุดิบไม่เกิน 12 รายการ ช่อง % ให้พิมพ์ 5 ไม่ใช่ 5%" : "BMS reads only the last sheet, “4 เมนูของคุณ” (your menu item). Import the shrimp fried rice already in it, or change it to your own item first. One file holds one menu item with up to 12 ingredients. In % cells type 5, not 5%."}</p>
      <ol className={r.steps}>
        <li>{th ? "เปิดหลังบ้าน → รูปแบบสต็อก แล้วเปิดความสามารถ “สูตร” ถ้ายังไม่เปิด" : "Open back office → Stock models and turn on the Recipe capability if it is off."}</li>
        <li>{th ? "ร้านจด VAT เปิด ร้านจด VAT ที่ ความพร้อมก่อนเปิด → ค่าตั้งภาษีของร้าน ก่อน ถ้าข้าม หน้าสูตรจะคิดแบบไม่มี VAT" : "If the shop is VAT registered, turn that on first in Open-for-business check → Store tax settings. Otherwise the recipe screen calculates without VAT."}</li>
        <li>{th ? "กด นำเข้าสูตรจาก Excel แล้วเลือกไฟล์ที่บันทึกไว้" : "Select Import a recipe from Excel and choose your saved file."}</li>
        <li>{th ? "ถ้ามีจุดผิด แก้ในไฟล์แล้วเลือกใหม่ ถ้าไม่มี ดูผลเทียบทีละบรรทัดแล้วกดยืนยัน" : "If anything is wrong, fix it in the file and choose the file again. Otherwise read the line-by-line comparison and confirm."}</li>
        <li>{th ? `เพิ่มค่าแรงและค่าแก๊สที่หน้าสูตร และใส่ไฟฟ้าเป็น 0 พร้อมที่มา เพราะไฟล์ไม่มีค่าเหล่านี้ กำไรส่วนเกิน ${dineIn.contribution} บาทในตัวอย่างจึงจะตรง` : `Add labor and gas on the recipe screen, and enter electricity as 0 with a source. The file has none of them, and the example contribution of ฿${dineIn.contribution} needs all three.`}</li>
      </ol>
      <h3>{th ? "ถ้ากรอกผิด ระบบบอกช่องที่ต้องแก้" : "A wrong entry is reported by its cell"}</h3>
      <ul className={r.issues}>{wrongCells.map((item) => {
        const { problem, fix } = recipeWorkbookIssueText(item, lang);
        return <li key={item.cell}><b>{item.cell}</b><span>{th ? "พบ" : "Found"} “{item.found}”</span><span>{problem}</span><span>{th ? "แก้: " : "Fix: "}{fix}</span></li>;
      })}</ul>
      <p className={r.note}>{th ? "ระบบบอกครบทุกจุดในครั้งเดียว และยังไม่บันทึกอะไรจนกว่าจะแก้หมด" : "Every problem is listed at once, and nothing is saved until all are fixed. The file is in Thai, so column names appear in Thai."}</p>
      <h3>{th ? "การนำเข้าไม่เปลี่ยนอะไรเอง" : "What an import never changes by itself"}</h3>
      <ul className={r.kept}>{(th ? [
        "วัตถุดิบและเมนูใหม่เป็นฉบับร่าง ยังไม่ขาย", "ต้นทุนของร้านเปลี่ยนเฉพาะรายการที่ติ๊กเลือก", "ราคาขายและสูตรที่ใช้อยู่ไม่ถูกแตะ", "นำเข้าไฟล์เดิมซ้ำ ไม่สร้างอะไรเพิ่ม",
      ] : [
        "New ingredients and menu items are drafts, not on sale", "Shop costs change only for the items you tick", "Selling prices and the recipe in use stay as they are", "Importing the same file again adds nothing",
      ]).map((item) => <li key={item}><span aria-hidden="true">✓</span> {item}</li>)}</ul>
      <div className={r.actions}>
        <a className={s.businessDownload} href={FOOD_COST_WORKBOOK} download>{th ? "ดาวน์โหลดแบบฝึก Excel (.xlsx)" : "Download the Excel exercise in Thai (.xlsx)"} ↓</a>
        <Link className={s.inventoryGuideLink} href={lesson("recipe-excel-import")}>{th ? "อ่านบทเรียนนำเข้า" : "Read the import lesson"} →</Link>
      </div>
      <p className={r.note}>{th ? "ข้อมูลในไฟล์เป็นข้อมูลสมมติ ข้อ 20 ถึง 25 ต้องรับของและขายจริง ให้ใช้ร้านทดลอง เพราะยอดขายจะอยู่ในรายงานของร้านนั้น" : "The data in the file is fictional. Use a trial shop for questions 20 to 25, because their purchases and sale stay in that shop's reports."}</p>
    </section>

    <section className={r.section} id="recipe-screens" aria-labelledby="recipe-screens-title">
      <h2 id="recipe-screens-title">{th ? "หน้าจอจริงที่ต้องกรอกและอ่าน" : "The real screens to fill in and read"}</h2>
      <p className={r.note}>{th ? "ถ่ายจากระบบทดสอบด้วยตัวอย่างเดียวกัน กดภาพเพื่อเปิดขนาดเต็ม ทุกหน้าอยู่ที่ หลังบ้าน → รูปแบบสต็อก" : "Captured from a test system with the same example. Select an image for full size. Every screen is under Back office → Stock models."}</p>
      <div className={r.screens}>{screens.map((screen) => {
        const src = `/guides/recipe-food-cost/${lang}-${screen.file}.png`;
        const [title, detail] = screen[lang];
        return <figure key={screen.file}>
          <a href={src} target="_blank" rel="noopener noreferrer"><Image src={src} alt={`${title}: ${detail}`} width={screen.width} height={screen.height} unoptimized /></a>
          <figcaption><strong>{title}</strong><span>{detail}</span><Link href={lesson(screen.lesson)}>{th ? "ดูขั้นตอน" : "See the steps"} →</Link></figcaption>
        </figure>;
      })}</div>
    </section>
  </>;
}
