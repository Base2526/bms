const PREFIX = "bms.pos.queueBoardAudioPresence.";
const FRESH_MS = 3000;

function key(namespace: string): string { return PREFIX + namespace; }

/** A short-lived local signal from the one queue window that can actually play sound. */
export function markQueueBoardAudioPresent(namespace: string): string | null {
  if (!namespace || typeof window === "undefined") return null;
  try {
    const mark = `${Date.now()}:${Math.random().toString(36).slice(2)}`;
    window.localStorage.setItem(key(namespace), mark);
    return mark;
  } catch { return null; }
}

export function clearQueueBoardAudioPresent(namespace: string, ownMark: string | null): void {
  if (!namespace || !ownMark || typeof window === "undefined") return;
  try {
    if (window.localStorage.getItem(key(namespace)) === ownMark) {
      window.localStorage.removeItem(key(namespace));
    }
  } catch { /* A stale mark expires on its own. */ }
}

/** null means local storage is unavailable, so Desktop state may be used as a fallback. */
export function hasLiveQueueBoardAudio(namespace: string): boolean | null {
  if (!namespace || typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(key(namespace));
    if (!raw) return false;
    const age = Date.now() - Number(raw.split(":", 1)[0]);
    return Number.isFinite(age) && age >= 0 && age <= FRESH_MS;
  } catch { return null; }
}
