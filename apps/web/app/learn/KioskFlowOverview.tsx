"use client";

import Link from "next/link";
import type { CSSProperties } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { RecordedNarration } from "@/components/marketing/restaurant/recordedNarration";
import { kioskFlowLanes, kioskFlowNodes, type KioskFlowLang } from "@/lib/learning/kioskGuideFlow";
import { localizedPublicPath } from "@/lib/publicSeo";
import { LearningFlowFullscreen } from "./LearningFlowFullscreen";
import audioManifest from "./kioskThaiAudio.json";
import s from "./learning.module.css";
import k from "./kiosk-flow.module.css";

type Recording = { text: string; file: string; duration: number; sha256: string };
const recordings = audioManifest as Record<string, Recording>;

export function KioskFlowOverview({ lang }: { lang: KioskFlowLang }) {
  const th = lang === "th";
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [speechSupported, setSpeechSupported] = useState(false);
  const [voiceError, setVoiceError] = useState(false);
  const audioElement = useRef<HTMLAudioElement>(null);
  const audioPlayer = useRef<RecordedNarration | undefined>(undefined);
  const activeKey = useRef<string | null>(null);
  const recorded = th && kioskFlowNodes.every((node, index) => recordings[String(index)]?.text === node.narration.th);
  const current = kioskFlowNodes[step];

  const stopAudio = useCallback(() => {
    activeKey.current = null;
    audioPlayer.current?.stop();
    if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();
  }, []);

  const playStep = useCallback((target: number) => {
    const key = `${lang}:${target}:${speed}:${recorded ? "recorded" : "device"}`;
    if (activeKey.current === key) return;
    stopAudio();
    activeKey.current = key;
    const done = () => {
      if (activeKey.current !== key) return;
      activeKey.current = null;
      if (target === kioskFlowNodes.length - 1) setPlaying(false);
      else setStep(target + 1);
    };
    const failed = () => {
      if (activeKey.current !== key) return;
      stopAudio();
      setVoiceError(true);
      setPlaying(false);
    };
    if (recorded) {
      const clip = recordings[String(target)];
      if (!clip || !audioElement.current) { failed(); return; }
      audioPlayer.current ??= new RecordedNarration(audioElement.current);
      audioPlayer.current.play(key, clip.file, speed, done, failed);
      return;
    }
    if (!("speechSynthesis" in window) || !("SpeechSynthesisUtterance" in window)) { failed(); return; }
    const utterance = new SpeechSynthesisUtterance(kioskFlowNodes[target].narration[lang]);
    utterance.lang = th ? "th-TH" : "en-US";
    utterance.rate = speed;
    const voice = window.speechSynthesis.getVoices().find((item) => item.lang.toLowerCase().startsWith(lang));
    if (voice) utterance.voice = voice;
    utterance.onend = done;
    utterance.onerror = failed;
    window.speechSynthesis.speak(utterance);
  }, [lang, recorded, speed, stopAudio, th]);

  useEffect(() => {
    setSpeechSupported(recorded || ("speechSynthesis" in window && "SpeechSynthesisUtterance" in window));
    setVoiceError(false);
    setPlaying(false);
    setStep(0);
    return stopAudio;
  }, [lang, recorded, stopAudio]);

  useEffect(() => {
    if (!playing) return;
    playStep(step);
    return stopAudio;
  }, [playStep, playing, step, stopAudio]);

  useEffect(() => {
    if (!playing || document.querySelector("dialog[data-learning-fullscreen][open]")) return;
    document.getElementById(`kiosk-flow-${current.id}`)?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "center" });
  }, [current.id, playing]);

  function move(next: number) {
    stopAudio();
    setPlaying(false);
    setVoiceError(false);
    setStep(Math.max(0, Math.min(next, kioskFlowNodes.length - 1)));
  }

  function togglePlaying() {
    if (playing) { stopAudio(); setPlaying(false); return; }
    if (!speechSupported || voiceError) return;
    if (step === kioskFlowNodes.length - 1) setStep(0);
    setPlaying(true);
  }

  function renderDiagram(fullscreen = false) {
    let offset = 0;
    return <div className={`${s.inventoryFlowDiagram} ${s.businessFlowDiagram} ${k.diagram}`} data-track="kiosk">
      {kioskFlowLanes.map((lane, laneIndex) => {
        const start = offset;
        offset += lane.nodes.length;
        return <div className={`${s.inventoryFlowLane} ${s.businessFlowLane} ${k.lane}`} key={lane.label.en}>
          <span className={s.inventoryFlowBranch} aria-hidden="true">{laneIndex === 0 ? "" : "↳"}</span>
          <div className={k.laneContent}>
            <span className={k.laneLabel}>{lane.label[lang]}</span>
            <ol style={{ "--flow-columns": String(lane.nodes.length) } as CSSProperties}>
              {lane.nodes.map((node, index) => {
                const active = step === start + index;
                return <li key={node.id} id={fullscreen ? undefined : `kiosk-flow-${node.id}`} data-tone={node.tone} data-active={active} data-flow-active={active}>
                  {active && playing && <span className={s.inventoryFlowSpeaker} aria-hidden="true">♪</span>}
                  <button type="button" className={k.node} onClick={() => move(start + index)} aria-current={active ? "step" : undefined}>
                    <span className={s.inventoryFlowIcon} aria-hidden="true">{node.icon}</span>
                    <span><strong>{node.title[lang]}</strong><small>{node.detail[lang]}</small></span>
                  </button>
                  {index < lane.nodes.length - 1 && <span className={s.inventoryFlowArrow} aria-hidden="true">→</span>}
                </li>;
              })}
            </ol>
          </div>
        </div>;
      })}
    </div>;
  }

  return <section className={`${s.inventoryOverview} ${k.overview}`} aria-labelledby="kiosk-flow-overview-title">
    <div className={s.inventoryOverviewHeading}>
      <div><span className={s.inventoryAiEyebrow}>KIOSK · ASSISTED PILOT</span>
        <h2 id="kiosk-flow-overview-title">{th ? "จากตั้งเครื่องถึงรับอาหาร โดยพนักงานยืนยัน POS" : "From device setup to pickup, with staff POS settlement"}</h2>
        <p>{th ? "ตัวอย่าง Android Restaurant TAKEAWAY กดแต่ละกล่องเพื่ออ่านคำอธิบาย; Flow นี้ไม่ใช่การชำระ QR บนจอลูกค้า" : "An Android Restaurant TAKEAWAY example. Select a node to read its transcript; this is not guest-screen QR payment."}</p>
      </div>
      <div className={s.inventoryNarration}>
        <button type="button" onClick={togglePlaying} disabled={!speechSupported || voiceError} aria-pressed={playing}>{playing ? (th ? "❚❚ หยุดเสียง" : "❚❚ Pause audio") : (th ? "▶ เล่นพร้อมภาพ" : "▶ Play with visual")}</button>
        <span role="status">{voiceError || !speechSupported ? (th ? "เล่นเสียงไม่ได้ เลือกขั้นเพื่ออ่านคำบรรยาย" : "Audio unavailable; select a step to read its transcript") : recorded ? (th ? "เสียงไทยสร้างด้วย Google AI Studio · Gemini 3.8 Flash TTS" : "Thai audio generated with Gemini 3.8 Flash TTS") : (th ? "เสียงจากอุปกรณ์ · ไฟล์ Google AI Studio ยังไม่ครบ" : "Device speech · Google AI Studio recordings pending")}</span>
      </div>
    </div>
    <audio ref={audioElement} preload="none" data-kiosk-narration />
    <nav className={k.tabs} aria-label={th ? "หัวข้อภาพ Flow Kiosk" : "Kiosk flow sections"}>
      <a href="#kiosk-flow">{th ? "ภาพรวม" : "Overview"}</a>
      <a href="#kiosk-guest">{th ? "สำหรับลูกค้า" : "For guests"}</a>
      <a href="#kiosk-staff">{th ? "สำหรับพนักงาน" : "For staff"}</a>
    </nav>
    <section className={s.inventoryFlowPanel} id="kiosk-flow" aria-labelledby="kiosk-flow-title">
      <div className={s.flowPanelHeading}>
        <h3 id="kiosk-flow-title">{th ? "Flow Android Restaurant TAKEAWAY" : "Android Restaurant TAKEAWAY flow"}</h3>
        <LearningFlowFullscreen lang={lang} title={th ? "Flow Android Restaurant TAKEAWAY" : "Android Restaurant TAKEAWAY flow"}
          cueText={current.narration[lang]} step={step} total={kioskFlowNodes.length} playing={playing}
          canPlay={speechSupported && !voiceError} onTogglePlaying={togglePlaying}
          onPrevious={() => move(step - 1)} onNext={() => move(step + 1)} renderDiagram={() => renderDiagram(true)}
          detailNote={th ? "คู่มือทดลอง · คำขอและยอดเป็นตัวอย่าง ไม่ใช่หลักฐานการชำระจริง" : "Pilot guide · sample requests and amounts are not payment evidence"} />
      </div>
      <div className={s.inventoryPlayback} data-playing={playing}>
        <div className={s.inventoryPlaybackHeading}>
          <span>{th ? "ขั้น" : "Step"} {step + 1} / {kioskFlowNodes.length}</span>
          <div className={s.inventoryPlaybackControls}>
            <button type="button" onClick={() => move(step - 1)} disabled={step === 0}>{th ? "ก่อนหน้า" : "Previous"}</button>
            <button type="button" onClick={() => move(step + 1)} disabled={step === kioskFlowNodes.length - 1}>{th ? "ถัดไป" : "Next"}</button>
            <button type="button" onClick={() => move(0)}>{th ? "เริ่มใหม่" : "Restart"}</button>
            <label>{th ? "ความเร็ว" : "Speed"}<select value={speed} onChange={(event) => { stopAudio(); setPlaying(false); setSpeed(Number(event.target.value)); }}><option value="0.75">0.75×</option><option value="1">1×</option><option value="1.25">1.25×</option></select></label>
          </div>
        </div>
        <p aria-live={playing ? "off" : "polite"}>{current.narration[lang]}</p>
        <Link className={k.lessonLink} href={localizedPublicPath(`/learn/guides/${current.lesson}?track=kiosk`, lang)}>{th ? "อ่านบทเรียนขั้นนี้" : "Read this lesson"} →</Link>
      </div>
      {renderDiagram()}
      <p className={s.inventoryFlowNote}>{th ? "ลูกค้าส่งคำขอ → พนักงานรับและส่งครัว → แคชเชียร์รับเงินจริงใน POS → จึงตรวจใบเสร็จและคิว; QR self-checkout และใบเสร็จขายจาก Android ยังไม่เปิด" : "Guest submits → staff accept and send kitchen work → cashier takes payment in POS → then verify receipt and queue. Guest QR checkout and Android sale-receipt printing are off."}</p>
    </section>
    <div className={k.roleCards}>
      <section id="kiosk-guest"><h3>{th ? "ลูกค้าเห็นอะไร" : "What guests see"}</h3><p>{th ? "รายการและยอด quote, รหัสคำขอ, สถานะที่อ่านจาก server และเลขคิวเมื่อออกจริง จอไม่เปลี่ยนเป็น PAID จากการกดตรวจสถานะ" : "A quote, request code, server-backed status and a queue number only after issuance. Refresh never marks a bill PAID."}</p></section>
      <section id="kiosk-staff"><h3>{th ? "พนักงานทำอะไร" : "What staff do"}</h3><p>{th ? "ตรวจราคา รับหรือปฏิเสธคำขอ ส่งครัว รับเงินใน POS ด้วย cashier PIN ตรวจใบเสร็จ/คิว และกู้บิลเดิมเมื่อมีปัญหา" : "Recheck price, accept or reject the proposal, send kitchen work, settle in POS with their own cashier PIN, verify receipt/queue and recover the same bill."}</p></section>
    </div>
  </section>;
}
