// =============================================================
// The two parts of error evidence that need the server: source positions and the process log
// -------------------------------------------------------------
// A production build runs minified chunks, so V8 reports ".next/server/chunks/12.js:1:98765".
// next.config writes maps next to those chunks (never into the public .next/static). They are read
// only when a throttled error is about to be stored: --enable-source-maps would instead parse
// every map at start-up and slow every `error.stack` in the process.
// =============================================================

import "server-only";

import { readFile } from "node:fs/promises";
import { SourceMap } from "node:module";
import path from "node:path";

import { framePosition, pickFaultFrame, type ErrorEvidence } from "./errorEvidence";
import { serverRelease } from "./serverRelease";

const BUILT = /^(?:apps\/web\/)?\.next\/server\/([^:]+\.js):(\d+):(\d+)$/;
const MAX_POSITIONS = 500;
/** A map is parsed and dropped; only the answers stay in memory. */
const positions = new Map<string, string>();

async function locateBuiltFile(file: string, frames: string[]): Promise<void> {
  let map: SourceMap | null = null;
  try {
    map = new SourceMap(JSON.parse(await readFile(path.join(process.cwd(), ".next", "server", `${file}.map`), "utf8")));
  } catch { /* No map in this build: chunk position plus release is still usable evidence. */ }
  for (const frame of frames) {
    let located = frame;
    try {
      const [, , line, column] = BUILT.exec(frame)!;
      const entry = map?.findEntry(Number(line) - 1, Number(column) - 1);
      if (entry && "originalSource" in entry && entry.originalSource) {
        located = framePosition(`${entry.originalSource}:${entry.originalLine + 1}:${entry.originalColumn + 1}`) ?? frame;
      }
    } catch { /* Keep the chunk position. */ }
    if (positions.size >= MAX_POSITIONS) positions.clear();
    positions.set(frame, located);
  }
}

/** Same evidence with chunk positions replaced by source positions where the build has maps. */
export async function locateEvidence(evidence: ErrorEvidence): Promise<ErrorEvidence> {
  const missing = new Map<string, string[]>();
  for (const frame of evidence.frames) {
    const file = positions.has(frame) ? undefined : BUILT.exec(frame)?.[1];
    if (file && !file.includes("..")) missing.set(file, [...(missing.get(file) ?? []), frame]);
  }
  for (const [file, frames] of missing) await locateBuiltFile(file, frames);
  const frames = evidence.frames.map((frame) => positions.get(frame) ?? frame);
  return { ...evidence, frames, faultFrame: pickFaultFrame(frames) };
}

/**
 * One JSON line in the container log, including when Postgres is the thing that failed.
 * `removeConsole` in next.config strips every console call from the production build, so
 * console.error cannot be this fallback. Callers pass evidence only, never a message.
 */
export function writeFaultLine(event: string, fields: Record<string, string | null>): void {
  try {
    process.stderr.write(`${JSON.stringify({ level: "error", component: "web", event, release: serverRelease(), at: new Date().toISOString(), ...fields })}\n`);
  } catch { /* Logging must never change the answer. */ }
}
