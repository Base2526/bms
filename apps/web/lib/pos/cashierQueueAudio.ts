import { posDeviceStorageNamespace } from "./deviceTokenClient";
import { readQueueBoardSoundEnabled } from "./queueBoardSoundPreference";

/** A managed queue screen owns the announcement when it is open and unmuted. */
export async function shouldPlayCashierQueueAnnouncement(token: string): Promise<boolean> {
  if (typeof window === "undefined" || !window.bmsDesktop?.getQueueDisplayState) return true;
  try {
    const state = await window.bmsDesktop.getQueueDisplayState();
    if (!state?.audioDisplayId || !state.activeDisplayIds?.includes(state.audioDisplayId)) return true;
    const namespace = await posDeviceStorageNamespace(token);
    return !readQueueBoardSoundEnabled(namespace);
  } catch {
    return true;
  }
}
