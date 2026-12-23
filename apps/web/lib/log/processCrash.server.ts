// =============================================================
// A crash of the web process, recorded by whichever process still can
// -------------------------------------------------------------
// An asynchronous INSERT or webhook started while the process is dying usually never finishes.
// So the listener writes a small file synchronously, then tries the normal path; the file is
// removed only after the row is stored, and the next start reports a file that is still there.
// A container that is recreated (not restarted) loses the file; the stderr line remains.
// =============================================================

import "server-only";

import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { maybeAlertSlackForLog } from "./alertSlackServer";
import { errorEvidenceLabel, errorEvidenceStack, errorEvidenceTrail, framePosition, safeErrorEvidence } from "./errorEvidence";
import { locateEvidence, writeFaultLine } from "./faultEvidence.server";
import { serverRelease } from "./serverRelease";
import { writeLogServer } from "./writeLog.server";

const LABEL = /^[A-Za-z]{1,60}(?: \([A-Z0-9_]{1,40}\))?$/;

function crashFile(): string {
  return path.join(os.tmpdir(), "bms-web", "last-crash.json");
}

/** Synchronous and never throws: it runs between an exception and the end of the process. */
export function rememberCrash(error: unknown, file = crashFile()): void {
  try {
    const evidence = safeErrorEvidence(error);
    const label = errorEvidenceLabel(evidence);
    writeFaultLine("process.uncaught_exception", { error: label, trail: errorEvidenceTrail(evidence) });
    if (file === crashFile()) mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    writeFileSync(`${file}.tmp`, JSON.stringify({ at: new Date().toISOString(), release: serverRelease(), label, frames: evidence.frames }), { mode: 0o600 });
    renameSync(`${file}.tmp`, file);
  } catch { /* The stderr line is what is left. */ }
}

/** Every field is checked again: a file in a temp directory is input, not our own memory. */
function readCrash(file: string) {
  let text: string;
  try { text = readFileSync(file, "utf8"); } catch { return null; }
  let stored: { at?: unknown; release?: unknown; label?: unknown; frames?: unknown } = {};
  try { stored = JSON.parse(text) ?? {}; } catch { /* Damaged: still one crash worth reporting. */ }
  const at = Date.parse(String(stored.at));
  return {
    at: Number.isFinite(at) ? new Date(at).toISOString() : null,
    release: typeof stored.release === "string" && /^[0-9a-f]{12}$/.test(stored.release) ? stored.release : "unknown",
    label: typeof stored.label === "string" && LABEL.test(stored.label) ? stored.label : "Error",
    frames: (Array.isArray(stored.frames) ? stored.frames : []).slice(0, 12)
      .map((frame) => typeof frame === "string" ? framePosition(frame) : null)
      .filter((frame): frame is string => frame !== null),
  };
}

/** Stores and alerts the remembered crash. Safe to call at start-up and right after a crash. */
export async function reportCrash(file = crashFile()): Promise<void> {
  try {
    const crash = readCrash(file);
    if (!crash) return;
    const evidence = await locateEvidence({ name: "Error", sqlstate: null, code: null, frames: crash.frames, faultFrame: null });
    const signal = { action: "process.uncaught_exception", errorMessage: crash.label };
    const saved = await writeLogServer("error", "process", "uncaught exception", {
      ...signal,
      stack: errorEvidenceStack(evidence),
      faultFrame: evidence.faultFrame,
      crashedAt: crash.at,
      // serverRelease names the process that writes the row; this one names the code that failed.
      crashedRelease: crash.release,
    }, { alert: false });
    if (!saved) return;
    rmSync(file, { force: true });
    await maybeAlertSlackForLog({ level: "error", category: "process", message: "uncaught exception",
      action: signal.action, error_message: signal.errorMessage });
  } catch { /* Reporting must never affect start-up or the crash itself. */ }
}
