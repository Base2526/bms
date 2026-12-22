const CHANNEL = "bms-pos-pickup-queue-refresh";

/** A hint to reread the server after a committed queue action; it carries no queue data. */
export function notifyQueueBoardRefresh(): void {
  if (typeof BroadcastChannel === "undefined") return;
  try {
    const channel = new BroadcastChannel(CHANNEL);
    channel.postMessage("refresh");
    channel.close();
  } catch {
    // The regular board poll remains the fallback.
  }
}

export function onQueueBoardRefresh(refresh: () => void): () => void {
  if (typeof BroadcastChannel === "undefined") return () => {};
  try {
    const channel = new BroadcastChannel(CHANNEL);
    channel.onmessage = (event) => { if (event.data === "refresh") refresh(); };
    return () => channel.close();
  } catch {
    return () => {};
  }
}
