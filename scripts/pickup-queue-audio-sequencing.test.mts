import assert from "node:assert/strict";
import test from "node:test";
import {
  playPickupQueueAnnouncement,
  playPickupQueueVoice,
  preloadPickupQueueVoice,
  speakPickupQueueWithSystemVoice,
} from "../apps/web/lib/pos/pickupQueueVoice.ts";

test("system voice finishes each call before the next and honors configured repeats", () => {
  const previousWindow = globalThis.window;
  const previousUtterance = globalThis.SpeechSynthesisUtterance;
  const spoken: Array<{ onend?: () => void; text: string }> = [];
  let cancelled = 0;
  class Utterance {
    text: string;
    onend?: () => void;
    constructor(text: string) { this.text = text; }
  }
  globalThis.SpeechSynthesisUtterance = Utterance as unknown as typeof SpeechSynthesisUtterance;
  globalThis.window = {
    SpeechSynthesisUtterance: Utterance,
    speechSynthesis: {
      getVoices: () => [],
      speak: (utterance: { text: string }) => spoken.push(utterance),
      cancel: () => { cancelled += 1; },
    },
  } as unknown as Window & typeof globalThis;
  let completed = 0;
  try {
    assert.equal(speakPickupQueueWithSystemVoice("005", { voiceRepeat: 2 }, () => { completed += 1; }), true);
    assert.equal(speakPickupQueueWithSystemVoice("006", { voiceRepeat: 1 }), true);
    assert.equal(cancelled, 0, "a new call must not cut off the preceding utterance");
    assert.equal(spoken.length, 3);
    assert.equal(spoken[0].text, spoken[1].text);
    assert.notEqual(spoken[1].text, spoken[2].text);
    spoken[1].onend?.();
    assert.equal(completed, 1);
  } finally {
    globalThis.window = previousWindow;
    globalThis.SpeechSynthesisUtterance = previousUtterance;
  }
});

test("missing release voice pack falls back without refetching missing segments on every call", async () => {
  const previousFetch = globalThis.fetch;
  const requested: string[] = [];
  globalThis.fetch = async (input) => {
    requested.push(String(input));
    return new Response("", { status: 404 });
  };
  try {
    const context = {} as AudioContext;
    assert.equal(await preloadPickupQueueVoice(context, "005", "th", "AOEDE"), false);
    assert.equal(await playPickupQueueVoice(context, "005", { profile: "AOEDE" }), false);
    assert.equal(await preloadPickupQueueVoice(context, "006", "th", "AOEDE"), false);
    assert.deepEqual(requested, ["/audio/pickup-queue/th/aoede/manifest.json"]);
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test("recorded voice and its optional chime are scheduled after earlier audio", async () => {
  const previousFetch = globalThis.fetch;
  const starts: number[] = [];
  const chimes: number[] = [];
  const context = {
    currentTime: 10,
    state: "running",
    resume: async () => {},
    destination: {},
    decodeAudioData: async () => ({ duration: 0.2 }),
    createGain: () => ({ gain: { value: 0, setValueAtTime: () => {}, exponentialRampToValueAtTime: () => {} },
      connect: () => ({}) }),
    createBufferSource: () => ({ buffer: null, connect: () => {}, start: (at: number) => starts.push(at) }),
    createOscillator: () => ({ frequency: { value: 0 }, type: "sine", connect: () => ({ connect: () => {} }),
      start: (at: number) => chimes.push(at), stop: () => {} }),
  } as unknown as AudioContext;
  globalThis.fetch = async () => new Response(new ArrayBuffer(4), { status: 200 });
  try {
    const first = await playPickupQueueAnnouncement(context, "005", { voiceRepeat: 2 });
    assert.equal(first.played, true);
    const firstEndsAt = starts.at(-1)! + 0.2;
    const second = await playPickupQueueAnnouncement(context, "006", { voiceMode: "VOICE_CHIME" });
    assert.equal(second.played, true);
    assert.ok(starts[starts.length - 5] >= firstEndsAt, "next call must wait for the first call's final segment");
    assert.ok(chimes[0] >= starts.at(-1)! + 0.2, "the optional chime follows the spoken sentence");
  } finally {
    globalThis.fetch = previousFetch;
  }
});
