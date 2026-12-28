#!/usr/bin/env node
/**
 * Publish the Thai narration of /learn/recipe-food-cost from Google AI Studio recordings.
 * Usage: npx tsx scripts/import-recipe-food-cost-thai-audio.mts <folder with 1.wav ... 12.wav>
 * Record each line of recipeFoodCostNodes[].narration.th with the model and voice below. Listen to
 * every clip first: this script checks format and length, not pronunciation. Needs ffmpeg.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { recipeFoodCostNodes } from "../apps/web/lib/learning/recipeFoodCostFlow.ts";

const input = process.argv[2];
if (!input) throw new Error("Give the folder that holds 1.wav to 12.wav");
const model = "gemini-3.8-flash-tts";
const voice = "Kore";
const root = resolve(import.meta.dirname, "..");
const output = join(root, "apps/web/public/audio/learning-recipe-food-cost/th");
const sha256 = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");
const probe = (file: string) => {
  const stream = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_entries", "stream=sample_rate,channels:format=duration", "-of", "json", file], { encoding: "utf8" }));
  return { rate: Number(stream.streams[0].sample_rate), channels: Number(stream.streams[0].channels), duration: Number(stream.format.duration) };
};

// Check every source before the published pack is touched, so a missing clip never leaves half a pack.
const sources = recipeFoodCostNodes.map((node, index) => {
  const file = join(resolve(input), `${index + 1}.wav`);
  const { rate, channels, duration } = probe(file);
  if (rate !== 24000 || channels !== 1 || duration < 2 || duration > 60) throw new Error(`Unexpected recording ${index + 1}: ${rate} Hz, ${channels} channels, ${duration} s`);
  return { index, file, text: node.narration.th, id: sha256(`${model}\0${voice}\0${node.narration.th}`).slice(0, 24) };
});

mkdirSync(output, { recursive: true });
for (const old of readdirSync(output)) if (/^[a-f0-9]{24}\.mp3$/.test(old)) rmSync(join(output, old));
const cues = sources.map(({ index, file, text, id }) => {
  const target = join(output, `${id}.mp3`);
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", file, "-map_metadata", "-1", "-ac", "1", "-ar", "24000", "-b:a", "96k", target]);
  return { index, text, id, duration: Number(probe(target).duration.toFixed(3)), sha256: sha256(readFileSync(target)) };
});
writeFileSync(join(output, "provenance.json"), `${JSON.stringify({ provider: "google-ai-studio", model, voice, locale: "th-TH", cues }, null, 2)}\n`);
writeFileSync(join(root, "apps/web/app/learn/recipeFoodCostThaiAudio.json"), `${JSON.stringify(Object.fromEntries(cues.map(({ index, text, id, duration, sha256: hash }) =>
  [String(index), { text, file: `/audio/learning-recipe-food-cost/th/${id}.mp3`, duration, sha256: hash }])), null, 2)}\n`);
console.log(`Published ${cues.length} recordings, ${cues.reduce((sum, cue) => sum + cue.duration, 0).toFixed(1)} s in total.`);
