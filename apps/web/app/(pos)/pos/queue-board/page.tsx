"use client";

import { usePosText } from "@/lib/pos/usePosText";

/**
 * Customer-facing pickup call screen (`10.111`)
 *
 * Opened from the paired till (POS → ตั้งค่า → เปิดจอเรียกคิว) and dragged to a screen facing the
 * customers. It reads the same device token as the till, so it is never a public page, and the
 * board API returns numbers and status only: no names, phones, items or amounts.
 *
 * Polling, not WebSocket: a few seconds of delay is fine for "your order is ready", and a stale
 * screen recovers by itself on the next poll after the shop's internet comes back.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { posDeviceStorageNamespace, readPosDeviceToken, type DesktopQueueWindowPresentation } from "@/lib/pos/deviceTokenClient";
import {
  queueBoardSoundStorageKey,
  readQueueBoardSoundEnabled,
} from "@/lib/pos/queueBoardSoundPreference";
import {
  queueBoardLayoutStorageKey,
  readQueueBoardLayout,
  type QueueBoardLayout,
} from "@/lib/pos/queueBoardLayoutPreference";
import {
  applyQueueBoardAudioStyle,
  queueBoardAudioStorageKey,
  readQueueBoardAudioStyle,
  type QueueBoardAudioStyle,
} from "@/lib/pos/queueBoardAudioPreference";
import {
  playPickupQueueAnnouncement,
  playPickupQueueChime,
  preloadPickupQueueVoice,
} from "@/lib/pos/pickupQueueVoice";
import { onQueueBoardRefresh } from "@/lib/pos/queueBoardRefresh";
import { markQueueBoardAudioPresent, clearQueueBoardAudioPresent } from "@/lib/pos/queueBoardAudioPresence";

type BoardEntry = {
  label: string;
  status: "PREPARING" | "READY";
  readyAt: string | null;
  calledAt: string | null;
};
type BoardMedia = {
  enabled: boolean;
  defaultUrl: string | null;
  intervalSeconds: number;
  transition: "FADE" | "SLIDE" | "CUT";
  items: { url: string }[];
};
type BoardSettings = {
  enabled: boolean;
  autoHideMinutes: number;
  showPreparing: boolean;
  boardMessage: string | null;
  branchName: string;
  spotlightSeconds: number;
  voiceMode: "AI_STUDIO" | "VOICE_CHIME" | "CHIME" | "OFF";
  voiceLanguage: "th" | "en";
  voiceRepeat: number;
  voiceVolume: number;
};

type SoundStatusKind = "device-muted" | "authority-unknown" | "other-owner" | "branch-muted"
  | "ai-ready" | "system-voice" | "fallback-chime" | "chime-ready" | "preparing" | "activate";

function SoundStatusIcon({ kind }: { kind: SoundStatusKind }) {
  const muted = kind === "device-muted" || kind === "authority-unknown" || kind === "branch-muted";
  const bell = kind === "fallback-chime" || kind === "chime-ready";
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {bell ? <><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9" />
      <path d="M10 21h4" /></> : <><path d="M4 9v6h4l5 4V5L8 9H4" />
      {muted ? <path d="M17 9l5 6m0-6l-5 6" /> : <><path d="M17 9a5 5 0 0 1 0 6" />
        <path d="M19 6a9 9 0 0 1 0 12" /></>}</>}
    {kind === "other-owner" && <path d="M14 21h7m-3-3l3 3-3 3" />}
    {kind === "preparing" && <circle cx="19" cy="18" r="3" />}
    {kind === "activate" && <path d="m17 17 4 3-4 3z" />}
  </svg>;
}

const POLL_MS = 3000;
/** How long a freshly called number stays highlighted. */
/**
 * Only calls this recent are announced. A screen that reconnects after an outage (or opens late)
 * must not chime for a number called minutes ago: that customer has usually collected already.
 * Measured on the server clock, so a till with a wrong clock does not change the answer.
 */
const ANNOUNCE_WINDOW_MS = 30_000;
/**
 * The POS layout defines `--font-pos` (IBM Plex Sans Thai). Without a fallback inside var(), a
 * missing variable makes the whole declaration invalid and the browser drops to a serif default.
 */
const FONT = 'var(--font-pos, "IBM Plex Sans Thai"), system-ui, -apple-system, "Segoe UI", Tahoma, sans-serif';

const QUEUE_BOARD_CSS = `
  .pq-page {
    height: 100vh;
    box-sizing: border-box;
    overflow: hidden;
    padding: clamp(18px, 2.2vw, 36px);
    background: radial-gradient(circle at 82% 8%, #153158 0, #0f1f39 22%, #0b1425 62%);
    color: #f8fafc;
    font-family: ${FONT};
    font-variant-numeric: tabular-nums;
    display: flex;
    flex-direction: column;
    gap: clamp(14px, 1.8vw, 24px);
  }
  .pq-header { position: relative; z-index: 2; display: flex; align-items: center; justify-content: space-between; gap: 20px; min-width: 0; }
  .pq-brand { display: flex; align-items: center; gap: 14px; min-width: 0; }
  .pq-mark {
    width: 48px; height: 48px; border-radius: 14px; display: grid; place-items: center;
    background: #1f6b50; color: white; font-size: 24px; font-weight: 800; box-shadow: 0 10px 30px #02061755;
  }
  .pq-title { font-size: clamp(24px, 2.25vw, 38px); line-height: 1.12; font-weight: 750; letter-spacing: -.02em; }
  .pq-branch { margin-top: 3px; font-size: clamp(14px, 1.2vw, 19px); color: #9fb0c8; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .pq-controls { display: flex; align-items: center; justify-content: flex-end; gap: 10px; flex-wrap: wrap; color: #b7c3d4; font-size: 14px; }
  .pq-page .pq-sound-button {
    width: 44px; min-width: 44px; height: 44px; padding: 0; display: grid; place-items: center;
    border-radius: 12px; border: 1px solid #69819e;
    background: #15243a; color: #f8fafc; cursor: pointer; font: inherit; font-weight: 650;
  }
  .pq-page .pq-sound-button svg { width: 23px; height: 23px; }
  .pq-page .pq-fullscreen-button {
    width: 44px; min-width: 44px; height: 44px; padding: 0; display: grid; place-items: center;
    border-radius: 12px; border: 1px solid #69819e;
    background: #15243a; color: #f8fafc; cursor: pointer; font: inherit; font-weight: 650;
  }
  .pq-page .pq-fullscreen-button svg { width: 22px; height: 22px; }
  .pq-page .pq-fullscreen-button:hover:not(:disabled),
  .pq-page .pq-sound-button:hover:not(:disabled) { background: #1b3551; border-color: #6b849f; }
  .pq-page .pq-fullscreen-button:focus-visible,
  .pq-page .pq-sound-button:focus-visible,
  .pq-page .pq-sound-details summary:focus-visible { outline: 2px solid #9ff3c8; outline-offset: 2px; }
  .pq-page .pq-fullscreen-button:disabled { opacity: .65; cursor: wait; }
  .pq-sound-details { position: relative; flex: none; }
  .pq-sound-details summary {
    list-style: none; width: 44px; height: 44px; display: grid; place-items: center; position: relative;
    border-radius: 14px; background: #153b30; color: #9ff3c8; cursor: pointer;
    border: 1px solid #417a68;
  }
  .pq-sound-details summary::-webkit-details-marker { display: none; }
  .pq-sound-details summary svg { width: 22px; height: 22px; }
  .pq-sound-details[data-sound-status="device-muted"] summary,
  .pq-sound-details[data-sound-status="authority-unknown"] summary,
  .pq-sound-details[data-sound-status="other-owner"] summary,
  .pq-sound-details[data-sound-status="branch-muted"] summary { background: #2b3545; color: #cbd5e1; border-color: #526175; }
  .pq-sound-details[data-sound-status="system-voice"] summary,
  .pq-sound-details[data-sound-status="fallback-chime"] summary,
  .pq-sound-details[data-sound-status="preparing"] summary { background: #4b381d; color: #fcd34d; border-color: #9a763a; }
  .pq-sound-info {
    position: absolute; right: -4px; bottom: -4px; width: 16px; height: 16px;
    display: grid; place-items: center; border: 1px solid currentColor; border-radius: 50%;
    background: #0f172a; font-size: 10px; font-weight: 800; line-height: 1;
  }
  .pq-sound-popover {
    position: absolute; right: 0; top: calc(100% + 8px); z-index: 5; min-width: 220px;
    max-width: min(280px, calc(100vw - 36px)); padding: 10px 12px;
    border: 1px solid #526175; border-radius: 12px; background: #15243a;
    color: #f8fafc; box-shadow: 0 12px 32px #02061788; text-align: left; line-height: 1.35;
  }
  .pq-warning { color: #fcd34d; }
  .pq-error { color: #fecaca; max-width: 210px; font-size: 12px; line-height: 1.25; }
  .pq-message {
    margin-top: -4px; padding: 9px 16px; border: 1px solid #30435f; border-radius: 12px;
    background: #14223a; color: #d8e2ef; text-align: center; font-size: clamp(16px, 1.5vw, 23px);
  }
  .pq-grid {
    min-height: 0; flex: 1; display: grid; grid-template-columns: minmax(0, .82fr) minmax(0, 1.18fr);
    gap: clamp(14px, 1.7vw, 24px);
  }
  .pq-panel {
    min-width: 0; min-height: 0; overflow: hidden; border: 1px solid #2b3a52; border-radius: 22px;
    padding: clamp(18px, 2vw, 30px); box-shadow: 0 18px 45px #02061742;
  }
  .pq-preparing { background: linear-gradient(145deg, #1b293e, #162236); }
  .pq-ready { display: flex; flex-direction: column; background: linear-gradient(145deg, #123d2d, #0e3025); border-color: #256347; }
  .pq-panel-head { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; margin-bottom: clamp(14px, 1.6vw, 22px); }
  .pq-panel-title { margin: 0; font-size: clamp(24px, 2.2vw, 36px); font-weight: 700; letter-spacing: -.01em; }
  .pq-preparing .pq-panel-title { color: #d4deeb; }
  .pq-ready .pq-panel-title { color: #d6ffe7; }
  .pq-count { color: #94a3b8; font-size: clamp(14px, 1.15vw, 18px); }
  .pq-ready .pq-count { color: #8ed5af; }
  .pq-numbers { display: flex; align-content: flex-start; flex-wrap: wrap; gap: clamp(8px, 1vw, 14px); overflow: hidden; }
  .pq-number {
    display: inline-flex; align-items: center; justify-content: center; font-weight: 760; line-height: 1;
    border-radius: 14px; letter-spacing: .01em;
  }
  .pq-preparing-number { padding: .23em .42em; background: #2b3b53; color: #e2e8f0; border: 1px solid #3d4e67; }
  .pq-ready-number { padding: .18em .4em; background: #17613f; color: #fff; border: 1px solid #2b8059; }
  .pq-ready-number.pq-current { background: #21c76a; border-color: #73f0a7; box-shadow: 0 0 0 5px #22c55e25; }
  .pq-empty { color: #8392a7; font-size: clamp(20px, 2vw, 30px); }
  .pq-ready .pq-empty { color: #80c7a3; }
  .pq-spotlight {
    flex: 0 0 auto; display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center;
    gap: 18px; margin: 0 0 clamp(16px, 1.6vw, 24px); padding: clamp(16px, 2vw, 28px);
    border-radius: 18px; border: 1px solid #6cf39e; background: linear-gradient(125deg, #1cc763, #109449);
    color: white; box-shadow: 0 16px 42px #021b0d66;
  }
  .pq-spotlight-kicker { font-size: clamp(14px, 1.25vw, 19px); font-weight: 750; letter-spacing: .08em; text-transform: uppercase; opacity: .82; }
  .pq-spotlight-title { margin-top: 3px; font-size: clamp(24px, 2.4vw, 40px); font-weight: 700; line-height: 1.15; }
  .pq-spotlight-number { font-size: clamp(72px, 10vw, 164px); font-weight: 800; line-height: .8; letter-spacing: -.045em; }
  .pq-layout { min-height: 0; flex: 1; }
  .pq-board-and-media { flex: 1; min-height: 0; display: grid; grid-template-rows: minmax(0, 1fr); gap: clamp(12px, 1.3vw, 20px); }
  .pq-board-and-media.with-media { grid-template-rows: minmax(0, 1fr) clamp(100px, 16vh, 170px); }
  .pq-board-and-media.airport.with-media { grid-template-columns: minmax(0, 1fr) minmax(220px, 26%); grid-template-rows: minmax(0, 1fr); }
  .pq-board-and-media > .pq-layout, .pq-board-and-media > .pq-grid { min-height: 0; height: 100%; }
  .pq-media-slot { position: relative; min-width: 0; min-height: 0; overflow: hidden; border-radius: 18px; border: 1px solid #395044; background: #17291e; }
  .pq-media-slot img { width: 100%; height: 100%; display: block; object-fit: contain; }
  .pq-media-slot[data-transition="FADE"] img { animation: pq-media-fade .55s ease-out; }
  .pq-media-slot[data-transition="SLIDE"] img { animation: pq-media-slide .55s ease-out; }
  .pq-media-slot > span { position: absolute; left: 12px; bottom: 10px; padding: 3px 8px; border-radius: 6px; background: #07160dbb; color: #f8fafc; font-size: 11px; }
  .pq-board-and-media.calling .pq-media-slot { opacity: .65; }
  @keyframes pq-media-fade { from { opacity: .1; } to { opacity: 1; } }
  @keyframes pq-media-slide { from { opacity: .3; transform: translateX(12px); } to { opacity: 1; transform: translateX(0); } }
  @media (prefers-reduced-motion: reduce) { .pq-media-slot img { animation: none !important; } }
  .pq-call-card {
    min-width: 0; min-height: 0; padding: clamp(22px, 3vw, 42px); border-radius: 22px;
    background: linear-gradient(125deg, #176640, #18b85c); border: 1px solid #49dc89;
    display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 24px;
    box-shadow: 0 18px 48px #021b0d55;
  }
  .pq-call-copy { min-width: 0; }
  .pq-call-kicker { color: #b9f7d2; font-size: clamp(14px, 1.25vw, 19px); font-weight: 750; letter-spacing: .06em; }
  .pq-call-title { margin-top: 6px; font-size: clamp(25px, 2.5vw, 42px); font-weight: 750; line-height: 1.12; }
  .pq-call-number { font-size: clamp(94px, 13vw, 210px); font-weight: 800; line-height: .78; letter-spacing: -.045em; }
  .pq-call-card:not(.is-live) { background: linear-gradient(125deg, #14523b, #16824b); border-color: #2b8059; }
  .pq-overflow { margin-top: 12px; color: #94a3b8; font-size: clamp(12px, 1vw, 15px); }
  .pq-ready .pq-overflow { color: #8ed5af; }
  .pq-spotlight-layout { display: grid; grid-template-rows: minmax(210px, .82fr) minmax(0, 1.18fr); gap: clamp(14px, 1.7vw, 24px); }
  .pq-layout-lower { min-height: 0; display: grid; grid-template-columns: minmax(0, .85fr) minmax(0, 1.15fr); gap: clamp(14px, 1.7vw, 24px); }
  .pq-three-layout { display: grid; grid-template-columns: minmax(0, .8fr) minmax(280px, 1.25fr) minmax(0, 1fr); gap: clamp(12px, 1.3vw, 20px); }
  .pq-three-layout .pq-call-card { grid-template-columns: 1fr; place-content: center; text-align: center; }
  .pq-three-layout .pq-call-number { font-size: clamp(90px, 11vw, 190px); }
  .pq-ticker-layout { display: grid; grid-template-rows: minmax(0, 1fr) auto; gap: clamp(14px, 1.7vw, 24px); }
  .pq-ticker-upper { min-height: 0; display: grid; grid-template-columns: minmax(0, 1.3fr) minmax(280px, .7fr); gap: clamp(14px, 1.7vw, 24px); }
  .pq-ticker-preparing { min-height: 0; }
  .pq-ticker-preparing .pq-panel-head { margin-bottom: 10px; }
  .pq-ticker-preparing .pq-preparing.is-empty {
    min-height: 72px; box-sizing: border-box; padding: 14px 20px;
    display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 18px;
  }
  .pq-ticker-preparing .pq-preparing.is-empty .pq-panel-head { margin: 0; }
  .pq-ticker-preparing .pq-preparing.is-empty .pq-numbers { justify-content: flex-end; }
  .pq-ticker-preparing .pq-preparing.is-empty .pq-empty { font-size: clamp(20px, 2vw, 28px); }
  .pq-minimal-layout { display: grid; grid-template-rows: minmax(0, 1fr) auto; gap: clamp(14px, 1.7vw, 24px); }
  .pq-minimal-layout .pq-call-card { grid-template-columns: 1fr; place-content: center; text-align: center; }
  .pq-minimal-layout .pq-call-number { font-size: clamp(140px, 22vw, 360px); }
  .pq-minimal-rail {
    display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: 20px;
    padding: 16px 20px; border-radius: 18px; background: #123d2d; border: 1px solid #256347;
  }
  .pq-minimal-rail .pq-numbers { flex-wrap: nowrap; }
  .pq-minimal-preparing { color: #aebed1; white-space: nowrap; }
  .pq-airport-layout { min-height: 0; overflow: hidden; border-radius: 22px; background: #121f32; border: 1px solid #30415b; }
  .pq-board-row { display: grid; grid-template-columns: .55fr .85fr 1.4fr; align-items: center; gap: 18px; min-height: 54px; padding: 9px 24px; border-bottom: 1px solid #2a3950; }
  .pq-board-head { color: #94a3b8; font-size: 13px; background: #18273b; }
  .pq-board-no { font-size: clamp(27px, 3vw, 48px); font-weight: 800; }
  .pq-board-status { font-size: clamp(17px, 1.6vw, 25px); font-weight: 700; }
  .pq-board-row.ready .pq-board-no, .pq-board-row.ready .pq-board-status { color: #8ef0b6; }
  .pq-board-row.current { background: #176640; }
  .pq-board-row.current .pq-board-no { color: white; }
  .pq-board-note { color: #aebed1; font-size: clamp(14px, 1.2vw, 18px); }
  .pq-board-footer { padding: 10px 24px; color: #94a3b8; font-size: 13px; }
  @media (max-width: 900px) and (orientation: portrait) {
    .pq-page { overflow: auto; }
    .pq-header { align-items: flex-start; }
    .pq-mark { width: 42px; height: 42px; border-radius: 12px; }
    .pq-controls { max-width: 44%; }
    .pq-grid { grid-template-columns: 1fr; grid-template-rows: minmax(220px, .85fr) minmax(310px, 1.15fr); }
    .pq-spotlight-number { font-size: clamp(70px, 19vw, 132px); }
    .pq-spotlight-layout, .pq-ticker-layout, .pq-minimal-layout { grid-template-rows: auto auto; }
    .pq-layout-lower, .pq-ticker-upper { grid-template-columns: 1fr; }
    .pq-three-layout { grid-template-columns: 1fr; }
    .pq-three-layout .pq-call-card { order: -1; min-height: 260px; }
    .pq-minimal-rail { grid-template-columns: 1fr; }
    .pq-board-row { grid-template-columns: .7fr 1fr; }
    .pq-board-note { display: none; }
    .pq-board-and-media.airport.with-media { grid-template-columns: 1fr; grid-template-rows: minmax(0, 1fr) 120px; }
  }
  @media (max-height: 700px) {
    .pq-page { padding: 14px 18px; gap: 12px; }
    .pq-mark { width: 40px; height: 40px; border-radius: 11px; font-size: 20px; }
    .pq-panel { padding: 16px; border-radius: 16px; }
    .pq-panel-head { margin-bottom: 12px; }
    .pq-spotlight { padding: 14px 18px; margin-bottom: 14px; }
    .pq-spotlight-number { font-size: clamp(62px, 9vw, 110px); }
  }
`;

/**
 * A call screen is a TV across the room: it must never need scrolling. Numbers are as large as
 * the screen allows when the shop is quiet and shrink in steps as the board fills up.
 */
function numberSizes(count: number) {
  if (count <= 12) return { preparing: "clamp(28px, 3.2vw, 64px)", ready: "clamp(40px, 5vw, 96px)" };
  if (count <= 30) return { preparing: "clamp(22px, 2.4vw, 48px)", ready: "clamp(30px, 3.6vw, 72px)" };
  return { preparing: "clamp(18px, 1.8vw, 36px)", ready: "clamp(24px, 2.7vw, 54px)" };
}

export default function PickupQueueBoardPage() {
  const posText = usePosText();
  const [token, setToken] = useState<string | null>(null);
  const [entries, setEntries] = useState<BoardEntry[]>([]);
  const [settings, setSettings] = useState<BoardSettings | null>(null);
  const [media, setMedia] = useState<BoardMedia | null>(null);
  const [mediaIndex, setMediaIndex] = useState(0);
  const [failedMedia, setFailedMedia] = useState<string[]>([]);
  const [offline, setOffline] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [spotlight, setSpotlight] = useState<{ label: string; until: number } | null>(null);
  const [soundOn, setSoundOn] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState<boolean | null>(null);
  const [presentation, setPresentation] = useState<DesktopQueueWindowPresentation | null>(null);
  const [presentationResolved, setPresentationResolved] = useState(false);
  const [layout, setLayout] = useState<QueueBoardLayout>("SPOTLIGHT");
  const [audioStyle, setAudioStyle] = useState<QueueBoardAudioStyle>("AI_STUDIO");
  const [pageTick, setPageTick] = useState(0);
  const [voiceStatus, setVoiceStatus] = useState<"AI_STUDIO" | "SYSTEM" | "CHIME" | null>(null);
  const [boardReady, setBoardReady] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [fullscreenBusy, setFullscreenBusy] = useState(false);
  const [fullscreenError, setFullscreenError] = useState(false);
  const fullscreenBusyRef = useRef(false);
  const audioRef = useRef<AudioContext | null>(null);
  const audioSessionRef = useRef(0);
  const settingsRef = useRef<BoardSettings | null>(null);
  // calledAt already announced per number; empty until the first load so opening the screen
  // does not replay every number that was called earlier.
  const announcedRef = useRef<Map<string, string> | null>(null);
  const loadSequence = useRef(0);
  const appliedSequence = useRef(0);

  useEffect(() => {
    void readPosDeviceToken().then((value) => setToken(value || ""));
  }, []);

  useEffect(() => {
    const bridge = window.bmsDesktop;
    const update = () => {
      if (!presentation?.displayId || !bridge?.getQueueWindowFullscreen) setIsFullscreen(Boolean(document.fullscreenElement));
      setFullscreenError(false);
    };
    document.addEventListener("fullscreenchange", update);
    update();
    if (presentation?.displayId && bridge?.getQueueWindowFullscreen) {
      void bridge.getQueueWindowFullscreen().then((value) => { if (value !== null) setIsFullscreen(value); });
    }
    const unsubscribe = bridge?.onQueueWindowFullscreenChanged?.((value) => {
      setIsFullscreen(value);
      if (value) setFullscreenError(false);
    });
    return () => { document.removeEventListener("fullscreenchange", update); unsubscribe?.(); };
  }, [presentation?.displayId]);

  const toggleFullscreen = async () => {
    if (fullscreenBusyRef.current) return;
    fullscreenBusyRef.current = true;
    setFullscreenBusy(true);
    setFullscreenError(false);
    try {
      const native = presentation?.displayId && window.bmsDesktop?.setQueueWindowFullscreen;
      if (native) {
        const result = await native(!isFullscreen);
        setIsFullscreen(result.fullscreen);
        if (!result.ok) throw new Error("Native queue window fullscreen was rejected");
        return;
      }
      const entering = !document.fullscreenElement;
      const board = document.querySelector<HTMLElement>(".pq-page");
      if (entering && !board) throw new Error("Queue board unavailable");
      await new Promise<void>((resolve, reject) => {
        let settled = false;
        const finish = (error?: unknown) => {
          if (settled) return;
          settled = true;
          window.clearTimeout(timer);
          document.removeEventListener("fullscreenchange", onChange);
          if (error) reject(error);
          else resolve();
        };
        const onChange = () => {
          if (Boolean(document.fullscreenElement) === entering) finish();
        };
        const timer = window.setTimeout(() => finish(new Error("Fullscreen transition timed out")), 5000);
        document.addEventListener("fullscreenchange", onChange);
        try {
          const change = entering ? board!.requestFullscreen() : document.exitFullscreen();
          void change.then(() => finish(), (error) => finish(error));
        } catch (error) {
          finish(error);
        }
      });
      // macOS can finish its native window animation after the DOM reports fullscreen.
      await new Promise((resolve) => window.setTimeout(resolve, 1500));
    } catch (error) {
      console.warn("Queue board fullscreen failed", {
        name: error instanceof Error ? error.name : "UnknownError",
        message: error instanceof Error ? error.message : String(error),
        documentFullscreen: Boolean(document.fullscreenElement),
        managedDisplay: presentation?.displayId ?? null,
        focused: document.hasFocus(),
      });
      setFullscreenError(true);
    } finally {
      fullscreenBusyRef.current = false;
      setFullscreenBusy(false);
    }
  };

  useEffect(() => {
    const bridge = window.bmsDesktop;
    if (!bridge?.getQueueWindowPresentation) return;
    let active = true;
    void bridge.getQueueWindowPresentation().then((value) => {
      if (active) { setPresentation(value); setPresentationResolved(true); }
    }).catch(() => { if (active) setPresentationResolved(true); });
    const off = bridge.onQueueWindowPresentationChanged?.((value) => {
      if (active) { setPresentation(value); setPresentationResolved(true); }
    });
    return () => { active = false; off?.(); };
  }, []);

  const presentationPending = typeof window !== "undefined"
    && typeof window.bmsDesktop?.getQueueWindowPresentation === "function"
    && !presentationResolved;
  const desktopPresentationRequired = typeof window !== "undefined"
    && typeof window.bmsDesktop?.getQueueWindowPresentation === "function";
  const effectiveSoundEnabled = soundEnabled === null || presentationPending
    ? null : soundEnabled && (!desktopPresentationRequired || presentation?.audioEnabled === true);

  useEffect(() => {
    if (!token) {
      setSoundEnabled(null);
      return;
    }
    let active = true;
    let removeStorageListener = () => {};
    void posDeviceStorageNamespace(token).then((namespace) => {
      if (!active) return;
      const soundKey = queueBoardSoundStorageKey(namespace);
      const layoutKey = queueBoardLayoutStorageKey(namespace);
      const screenLayoutKey = queueBoardLayoutStorageKey(namespace, presentation?.displayId);
      const audioKey = queueBoardAudioStorageKey(namespace);
      setSoundEnabled(readQueueBoardSoundEnabled(namespace));
      setLayout(readQueueBoardLayout(namespace, presentation?.displayId));
      setAudioStyle(readQueueBoardAudioStyle(namespace));
      const onStorage = (event: StorageEvent) => {
        if (event.key === soundKey) setSoundEnabled(event.newValue !== "0");
        if (event.key === layoutKey || event.key === screenLayoutKey) {
          setLayout(readQueueBoardLayout(namespace, presentation?.displayId));
        }
        if (event.key === audioKey) setAudioStyle(readQueueBoardAudioStyle(namespace));
      };
      window.addEventListener("storage", onStorage);
      removeStorageListener = () => window.removeEventListener("storage", onStorage);
    });
    return () => {
      active = false;
      removeStorageListener();
    };
  }, [token, presentation?.displayId]);

  const startSound = useCallback(async (playFeedback: boolean) => {
    const session = audioSessionRef.current;
    try {
      const Ctor = window.AudioContext
        ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) throw new Error("AUDIO_CONTEXT_UNAVAILABLE");
      const context = audioRef.current ?? new Ctor();
      audioRef.current = context;
      await context.resume();
      if (session !== audioSessionRef.current) return;
      if (context.state !== "running") throw new Error("AUDIO_CONTEXT_BLOCKED");
      const voiceSettings = applyQueueBoardAudioStyle(settings, audioStyle);
      const mode = voiceSettings.voiceMode ?? "AI_STUDIO";
      if (mode === "CHIME") {
        setVoiceStatus("CHIME");
      } else if (mode !== "OFF") {
        const ready = await preloadPickupQueueVoice(
          context,
          "A042",
          voiceSettings.voiceLanguage ?? "th",
          voiceSettings.voiceProfile ?? "KORE",
        );
        if (session !== audioSessionRef.current) return;
        setVoiceStatus(ready ? "AI_STUDIO" : "SYSTEM");
      }
      if (playFeedback) playPickupQueueChime(
        context,
        voiceSettings.voiceVolume ?? 80,
        voiceSettings.chimeTone,
      );
      if (session === audioSessionRef.current) setSoundOn(true);
    } catch {
      if (session === audioSessionRef.current) setSoundOn(false);
    }
  }, [audioStyle, settings?.voiceLanguage, settings?.voiceMode, settings?.voiceRepeat, settings?.voiceVolume]);

  useEffect(() => {
    if (effectiveSoundEnabled === null) return;
    audioSessionRef.current += 1;
    if (effectiveSoundEnabled) {
      void startSound(false);
      return;
    }
    const context = audioRef.current;
    audioRef.current = null;
    if (context) void context.close().catch(() => {});
    if (typeof window.speechSynthesis !== "undefined") window.speechSynthesis.cancel();
    setSoundOn(false);
    setVoiceStatus(null);
  }, [effectiveSoundEnabled, startSound]);

  useEffect(() => {
    if (!token || !boardReady || !effectiveSoundEnabled || !soundOn || offline || error) return;
    let active = true;
    let timer: number | null = null;
    let namespace = "";
    let ownMark: string | null = null;
    void posDeviceStorageNamespace(token).then((value) => {
      if (!active) return;
      namespace = value;
      const mark = () => { ownMark = markQueueBoardAudioPresent(namespace); };
      mark();
      timer = window.setInterval(mark, 1000);
    });
    return () => {
      active = false;
      if (timer !== null) window.clearInterval(timer);
      clearQueueBoardAudioPresent(namespace, ownMark);
    };
  }, [token, boardReady, effectiveSoundEnabled, soundOn, offline, error]);

  const load = useCallback(async () => {
    if (!token) return;
    const sequence = ++loadSequence.current;
    try {
      const res = await fetch("/api/pos/pickup-queue?view=board", {
        headers: { "x-pos-device-token": token },
        cache: "no-store",
      });
      const data = await res.json().catch(() => null);
      // A slow poll is still useful until a newer response has actually been applied.
      if (sequence <= appliedSequence.current) return;
      appliedSequence.current = sequence;
      if (!res.ok) {
        if (res.status === 401 || res.status === 403) {
          // Keep the stored credential untouched because the cashier window may still need it.
          // Emptying only this page's local state stops polling and replaces a raw token error
          // with the operator workflow that can safely reopen the managed display.
          setEntries([]);
          setSettings(null);
          setMedia(null);
          settingsRef.current = null;
          setSpotlight(null);
          setError(null);
          setOffline(false);
          setBoardReady(false);
          loadSequence.current += 1;
          setToken("");
          return;
        }
        setError(data?.error ?? `HTTP ${res.status}`);
        return;
      }
      const next: BoardEntry[] = Array.isArray(data?.entries) ? data.entries : [];
      setEntries(next);
      const nextSettings = data?.settings && typeof data.settings === "object"
        ? data.settings as BoardSettings
        : settingsRef.current;
      if (nextSettings) {
        settingsRef.current = nextSettings;
        setSettings(nextSettings);
      }
      setMedia(data?.media && typeof data.media === "object" ? data.media as BoardMedia : null);
      setOffline(false);
      setError(null);

      const announced = announcedRef.current;
      const fresh: BoardEntry[] = [];
      const seen = new Map<string, string>();
      const serverNow = Date.parse(String(data?.serverTime ?? "")) || Date.now();
      for (const entry of next) {
        if (entry.status !== "READY" || !entry.calledAt) continue;
        seen.set(entry.label, entry.calledAt);
        const age = serverNow - Date.parse(entry.calledAt);
        if (announced && announced.get(entry.label) !== entry.calledAt && age <= ANNOUNCE_WINDOW_MS) {
          fresh.push(entry);
        }
      }
      announcedRef.current = seen;
      setBoardReady(true);
      if (fresh.length > 0) {
        const latest = fresh.sort((a, b) => String(b.calledAt).localeCompare(String(a.calledAt)))[0];
        setSpotlight({ label: latest.label, until: Date.now() + Math.max(5, nextSettings?.spotlightSeconds ?? 12) * 1000 });
        const context = audioRef.current;
        const voiceSettings = applyQueueBoardAudioStyle(nextSettings, audioStyle);
        if (effectiveSoundEnabled && soundOn && context && (voiceSettings.voiceMode ?? "AI_STUDIO") !== "OFF") {
          const session = audioSessionRef.current;
          void playPickupQueueAnnouncement(context, latest.label, voiceSettings).then((result) => {
            if (session === audioSessionRef.current) {
              setVoiceStatus(result.played ? "AI_STUDIO" : result.usedSystemVoice ? "SYSTEM" : "CHIME");
            }
          });
        }
      }
    } catch {
      if (sequence > appliedSequence.current) {
        appliedSequence.current = sequence;
        setOffline(true);
      }
    }
  }, [audioStyle, effectiveSoundEnabled, soundOn, token]);

  useEffect(() => {
    if (!token) return;
    void load();
    const timer = window.setInterval(() => void load(), POLL_MS);
    const stopRefresh = onQueueBoardRefresh(() => void load());
    return () => { window.clearInterval(timer); stopRefresh(); appliedSequence.current = ++loadSequence.current; };
  }, [token, load]);

  useEffect(() => {
    if (!spotlight) return;
    const timer = window.setTimeout(() => setSpotlight(null), Math.max(0, spotlight.until - Date.now()));
    return () => window.clearTimeout(timer);
  }, [spotlight]);

  useEffect(() => {
    const timer = window.setInterval(() => setPageTick((value) => value + 1), 8000);
    return () => window.clearInterval(timer);
  }, []);

  const preparing = entries.filter((entry) => entry.status === "PREPARING");
  const ready = entries
    .filter((entry) => entry.status === "READY")
    .sort((a, b) => String(b.calledAt ?? b.readyAt).localeCompare(String(a.calledAt ?? a.readyAt)));

  const sizes = numberSizes(entries.length);
  const currentLabel = spotlight?.label ?? ready[0]?.label ?? null;
  const mediaUrls = media?.enabled && Array.isArray(media.items)
    ? media.items.map((item) => item.url).filter((url) => /^\/api\/files\/\d+$/.test(url) && !failedMedia.includes(url))
    : [];
  const defaultMediaUrl = media?.enabled && media.defaultUrl && /^\/api\/files\/\d+$/.test(media.defaultUrl)
    && !failedMedia.includes(media.defaultUrl) ? media.defaultUrl : null;
  const displayedMediaUrl = mediaUrls.length ? mediaUrls[mediaIndex % mediaUrls.length] : defaultMediaUrl;
  const mediaSignature = [media?.enabled, media?.defaultUrl, ...(media?.items ?? []).map((item) => item.url)].join("|");
  useEffect(() => { setMediaIndex(0); setFailedMedia([]); }, [mediaSignature]);
  useEffect(() => {
    if (mediaUrls.length < 2 || spotlight) return;
    const timer = window.setTimeout(() => setMediaIndex((value) => value + 1),
      Math.min(30, Math.max(4, Number(media?.intervalSeconds ?? 8))) * 1000);
    return () => window.clearTimeout(timer);
  }, [mediaUrls.join("|"), mediaIndex, media?.intervalSeconds, spotlight]);
  useEffect(() => {
    if (mediaUrls.length < 2 || spotlight) return;
    const next = mediaUrls[(mediaIndex + 1) % mediaUrls.length];
    const image = new window.Image();
    image.onerror = () => setFailedMedia((values) => values.includes(next) ? values : [...values, next]);
    image.src = next;
  }, [mediaUrls.join("|"), mediaIndex, spotlight]);
  const effectiveVoiceSettings = applyQueueBoardAudioStyle(settings, audioStyle);
  const chimeReadyLabel = audioStyle === "DOUBLE_BEEP"
    ? posText("บี๊บสองครั้งพร้อม")
    : audioStyle === "SOFT_PING" ? posText("เสียงนุ่มพร้อม") : posText("กระดิ่งเคาน์เตอร์พร้อม");
  const soundStatus: { kind: SoundStatusKind; label: string } | null = (() => {
    if (soundEnabled === false) return { kind: "device-muted", label: posText("ปิดเสียงจากการตั้งค่าเครื่อง") };
    if (soundEnabled === true && desktopPresentationRequired && presentationResolved && !presentation) {
      return { kind: "authority-unknown", label: posText("ยืนยันจอประกาศเสียงไม่ได้") };
    }
    if (soundEnabled === true && presentation && !presentation.audioEnabled) {
      return { kind: "other-owner", label: posText("เสียงประกาศออกที่จอคิวอีกจอ") };
    }
    if (effectiveSoundEnabled !== true || !soundOn) return null;
    if (effectiveVoiceSettings.voiceMode === "OFF") {
      return { kind: "branch-muted", label: posText("ปิดเสียงจากการตั้งค่าสาขา") };
    }
    if (effectiveVoiceSettings.voiceMode === "CHIME") return { kind: "chime-ready", label: chimeReadyLabel };
    if (voiceStatus === "AI_STUDIO") return { kind: "ai-ready", label: posText("AI Studio voice พร้อม") };
    if (voiceStatus === "SYSTEM") return { kind: "system-voice", label: posText("ใช้เสียงพูดภาษาไทยของเครื่อง") };
    if (voiceStatus === "CHIME") return { kind: "fallback-chime", label: posText("ใช้กริ่งสำรอง") };
    return { kind: "preparing", label: posText("กำลังเตรียมเสียง…") };
  })();
  const pageRows = (rows: BoardEntry[], limit: number) => {
    const pages = Math.max(1, Math.ceil(rows.length / limit));
    const pageIndex = pageTick % pages;
    return { rows: rows.slice(pageIndex * limit, pageIndex * limit + limit), pageIndex, pages };
  };
  const renderNumbers = (rows: BoardEntry[], kind: "preparing" | "ready", limit: number) => {
    const visible = pageRows(rows, limit);
    const size = kind === "preparing" ? sizes.preparing : sizes.ready;
    return <>
      <div className="pq-numbers">
        {rows.length === 0 && <span className="pq-empty">—</span>}
        {visible.rows.map((entry) => (
          <span key={entry.label}
            className={`pq-number pq-${kind}-number${spotlight?.label === entry.label ? " pq-current" : ""}`}
            style={{ fontSize: size }}>{entry.label}</span>
        ))}
      </div>
      {visible.pages > 1 && <div className="pq-overflow">
        {posText("หน้า") + " "}{visible.pageIndex + 1}/{visible.pages} {" " + posText("· ทั้งหมด") + " "}{rows.length} {" " + posText("คิว · สลับทุก 8 วินาที") + " "}</div>}
    </>;
  };
  const preparingPanel = (limit = 12) => <section className={`pq-panel pq-preparing${preparing.length === 0 ? " is-empty" : ""}`}>
    <div className="pq-panel-head"><h2 className="pq-panel-title">{posText("กำลังเตรียม")}</h2><span className="pq-count">{preparing.length} {" " + posText("คิว")}</span></div>
    {renderNumbers(preparing, "preparing", limit)}
  </section>;
  const readyPanel = (limit = 10, includeLiveCall = false) => <section className="pq-panel pq-ready">
    {includeLiveCall && spotlight && <div role="status" aria-live="assertive" className="pq-spotlight">
      <div><div className="pq-spotlight-kicker">{posText("กำลังเรียก")}</div><div className="pq-spotlight-title">{posText("เชิญรับที่เคาน์เตอร์")}</div></div>
      <div className="pq-spotlight-number">{spotlight.label}</div>
    </div>}
    <div className="pq-panel-head"><h2 className="pq-panel-title">{posText("พร้อมรับ")}</h2><span className="pq-count">{ready.length} {" " + posText("คิว")}</span></div>
    {renderNumbers(ready, "ready", limit)}
  </section>;
  const callCard = <section className={`pq-call-card${spotlight ? " is-live" : ""}`}
    role={spotlight ? "status" : undefined} aria-live={spotlight ? "assertive" : undefined}>
    <div className="pq-call-copy">
      <div className="pq-call-kicker">{spotlight ? posText("กำลังเรียกตอนนี้") : posText("เรียกล่าสุด")}</div>
      <div className="pq-call-title">{spotlight
        ? posText("เชิญรับที่เคาน์เตอร์")
        : currentLabel ? posText("คิวพร้อมรับล่าสุด") : posText("ยังไม่มีคิวพร้อมรับ")}</div>
    </div>
    {currentLabel && <div className="pq-call-number">{currentLabel}</div>}
  </section>;
  const page: React.CSSProperties = {
    minHeight: "100vh", boxSizing: "border-box", padding: "24px 32px",
    background: "#0f172a", color: "#f8fafc", fontFamily: FONT, fontVariantNumeric: "tabular-nums",
    display: "flex", flexDirection: "column", gap: 20,
  };

  if (token === null) return <main style={page} />;
  if (!token) {
    return (
      <main style={{ ...page, alignItems: "center", justifyContent: "center", textAlign: "center" }}>
        <div style={{ fontSize: 30, fontWeight: 600 }}>{posText("เปิดจอเรียกคิวจากแอป BMS POS+")}</div>
        <div style={{ fontSize: 18, color: "#cbd5e1" }}>{posText("POS → ตั้งค่า → จอภายนอก → จอเรียกคิว")}</div>
        <div style={{ maxWidth: 680, fontSize: 16, lineHeight: 1.6, color: "#94a3b8" }}>
          {posText("แอปจะเปิดหน้าต่างบนจอที่เลือกและส่งสิทธิ์ของเครื่องขายให้อัตโนมัติ ไม่ต้องคัดลอก URL นี้ไปเปิดใน Chrome") + " "}</div>
      </main>
    );
  }

  return (
    <main className="pq-page" data-queue-layout={layout.toLowerCase()} data-queue-audio={audioStyle.toLowerCase()}
      data-queue-display-id={presentation?.displayId ?? undefined}>
      <style>{QUEUE_BOARD_CSS}</style>
      <header className="pq-header">
        <div className="pq-brand">
          <div className="pq-mark" aria-hidden="true">B</div>
          <div style={{ minWidth: 0 }}>
            <div className="pq-title">{posText("คิวรับของ")}</div>
            {settings?.branchName && <div className="pq-branch">{settings.branchName}</div>}
          </div>
        </div>
        <div className="pq-controls">
          <button type="button" className="pq-fullscreen-button" aria-pressed={isFullscreen}
            aria-label={isFullscreen ? posText("ออกจากเต็มหน้าจอ") : posText("เต็มหน้าจอ")}
            title={isFullscreen ? posText("ออกจากเต็มหน้าจอ") : posText("เต็มหน้าจอ")}
            disabled={fullscreenBusy}
            onClick={() => void toggleFullscreen()}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              {isFullscreen ? <path d="M9 3v6H3m12-6v6h6M3 15h6v6m12-6h-6v6" />
                : <path d="M3 9V3h6m6 0h6v6M3 15v6h6m12-6v6h-6" />}
            </svg>
          </button>
          {fullscreenError && <span className="pq-error" role="alert">
            {posText("เต็มจอไม่ได้ · ปิดแล้วเปิดจอคิวใหม่")}
          </span>}
          {offline && <span className="pq-warning">{posText("กำลังเชื่อมต่อใหม่…")}</span>}
          {error && <span className="pq-error">{error}</span>}
          {effectiveSoundEnabled === true && !soundOn && (
            <button type="button" onClick={() => void startSound(true)} className="pq-sound-button"
              data-sound-status="activate"
              aria-label={posText("แตะเพื่อเปิดเสียง")} title={posText("แตะเพื่อเปิดเสียง")}>
              <SoundStatusIcon kind="activate" />
            </button>
          )}
          {soundStatus && (
            <details className="pq-sound-details" data-sound-status={soundStatus.kind}>
              <summary aria-label={`${posText("รายละเอียดสถานะเสียง")}: ${soundStatus.label}`}
                title={`${posText("รายละเอียดสถานะเสียง")}: ${soundStatus.label}`}>
                <SoundStatusIcon kind={soundStatus.kind} />
                <span className="pq-sound-info" aria-hidden="true">i</span>
              </summary>
              <div className="pq-sound-popover">{soundStatus.label}</div>
            </details>
          )}
        </div>
      </header>

      {settings?.boardMessage && <div className="pq-message">
        {settings.boardMessage}
      </div>}

      <div className={`pq-board-and-media ${layout.toLowerCase()}${displayedMediaUrl ? " with-media" : ""}${spotlight ? " calling" : ""}`}>
      {layout === "SPOTLIGHT" && <div className="pq-layout pq-spotlight-layout">
        {callCard}<div className="pq-layout-lower">{preparingPanel(9)}{readyPanel(8)}</div>
      </div>}
      {layout === "THREE_ZONE" && <div className="pq-layout pq-three-layout">
        {preparingPanel(10)}{callCard}{readyPanel(8)}
      </div>}
      {layout === "TICKER" && <div className="pq-layout pq-ticker-layout">
        <div className="pq-ticker-upper">{callCard}{readyPanel(6)}</div>
        <div className="pq-ticker-preparing">{preparingPanel(14)}</div>
      </div>}
      {layout === "MINIMAL" && <div className="pq-layout pq-minimal-layout">
        {callCard}
        <section className="pq-minimal-rail">
          <div><div className="pq-panel-title">{posText("พร้อมรับ")}</div><div className="pq-count">{ready.length} {" " + posText("คิว")}</div></div>
          {renderNumbers(ready, "ready", 5)}
          <div className="pq-minimal-preparing">{posText("กำลังเตรียม") + " "}{preparing.length} {" " + posText("คิว")}</div>
        </section>
      </div>}
      {layout === "AIRPORT" && (() => {
        const ordered = [...ready, ...preparing];
        const visible = pageRows(ordered, 9);
        return <div className="pq-layout pq-airport-layout">
          <div className="pq-board-row pq-board-head"><span>{posText("หมายเลขคิว")}</span><span>{posText("สถานะ")}</span><span>{posText("จุดรับอาหาร")}</span></div>
          {visible.rows.map((entry) => <div key={`${entry.status}-${entry.label}`}
            className={`pq-board-row ${spotlight?.label === entry.label ? "current" : entry.status === "READY" ? "ready" : ""}`}>
            <div className="pq-board-no">{entry.label}</div>
            <div className="pq-board-status">{spotlight?.label === entry.label ? posText("กำลังเรียก") : entry.status === "READY" ? posText("พร้อมรับ") : posText("กำลังเตรียม")}</div>
            <div className="pq-board-note">{entry.status === "READY" ? posText("เชิญรับที่เคาน์เตอร์") : posText("กรุณารอสักครู่")}</div>
          </div>)}
          <div className="pq-board-footer">{posText("หน้า") + " "}{visible.pageIndex + 1}/{visible.pages} {" " + posText("· ทั้งหมด") + " "}{ordered.length} {" " + posText("คิว · สลับทุก 8 วินาที")}</div>
        </div>;
      })()}
      {layout === "SPLIT" && <div className="pq-grid">
        {preparingPanel(16)}{readyPanel(12, true)}
      </div>}
      {displayedMediaUrl && <aside className="pq-media-slot" data-transition={media?.transition ?? "FADE"} aria-hidden="true">
        <img key={displayedMediaUrl} src={displayedMediaUrl} alt=""
          onError={() => setFailedMedia((values) => values.includes(displayedMediaUrl) ? values : [...values, displayedMediaUrl])} />
        <span>{posText("ประชาสัมพันธ์")}</span>
      </aside>}
      </div>
    </main>
  );
}
