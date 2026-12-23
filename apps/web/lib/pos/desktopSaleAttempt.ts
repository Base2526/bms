import { storableAttemptBody, type PosAttemptBody } from "./pendingAttempt";

/** The Desktop sale whose answer has not arrived. Kept across a reload or crash, without any PIN. */
export type DesktopSaleAttempt = {
  key: string;
  shiftId: string | null;
  total: number;
  savedAt: number;
  input: PosAttemptBody;
};

const KEY = "bms.pos.desktopPendingSale";
type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function saveDesktopSaleAttempt(attempt: DesktopSaleAttempt, store: Store = window.localStorage) {
  store.setItem(KEY, JSON.stringify({ ...attempt, input: storableAttemptBody(attempt.input) }));
}

export function loadDesktopSaleAttempt(store: Store = window.localStorage): DesktopSaleAttempt | null {
  try {
    const saved = JSON.parse(store.getItem(KEY) ?? "null");
    return saved && typeof saved.key === "string" && saved.key && saved.input?.idempotencyKey === saved.key
      && typeof saved.input.cashierUserId === "string" ? saved : null;
  } catch { return null; }
}

/** Clears only the bill that was resolved, never a newer one. */
export function clearDesktopSaleAttempt(key: string, store: Store = window.localStorage) {
  if (loadDesktopSaleAttempt(store)?.key === key) store.removeItem(KEY);
}
