import { posDeviceStorageNamespace } from "./deviceTokenClient";
import { readQueueBoardSoundEnabled } from "./queueBoardSoundPreference";
import { hasLiveQueueBoardAudio } from "./queueBoardAudioPresence";

/** A managed queue screen owns the announcement when it is open and unmuted. */
export async function shouldPlayCashierQueueAnnouncement(token: string): Promise<boolean> {
  if (typeof window === "undefined") return true;
  const namespace = await posDeviceStorageNamespace(token);
  if (!readQueueBoardSoundEnabled(namespace)) return true;
  const liveBoard = hasLiveQueueBoardAudio(namespace);
  if (liveBoard !== null) return !liveBoard;
  if (!window.bmsDesktop?.getQueueDisplayState) return true;
  try {
    const state = await window.bmsDesktop.getQueueDisplayState();
    if (!state?.audioDisplayId || !state.activeDisplayIds?.includes(state.audioDisplayId)) return true;
    return false;
  } catch {
    return true;
  }
}
