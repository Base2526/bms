/** Browser retry coordination only. The server remains the authority for point adjustments. */
export type LoyaltyAdjustment = { actorId: string; customerId: string; points: number; note: string };
type StoredAttempt = { v: 1; digest: string; key: string };
export type JournalEnvironment = {
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem">;
  locks: { request<T>(name: string, callback: () => Promise<T>): Promise<T> };
  randomUUID: () => string;
  digest: (value: string) => Promise<string>;
};
export type PreparedLoyaltyAdjustment =
  | { status: "READY"; key: string; storageKey: string }
  | { status: "CONFLICT" | "UNAVAILABLE" };

const PREFIX = "bms:loyalty-adjust:v1:";
const SHA256 = /^[0-9a-f]{64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function browserDigest(value: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function browserEnvironment(): JournalEnvironment {
  if (typeof window === "undefined" || !navigator.locks || !crypto.subtle) throw new Error("retry journal unavailable");
  return {
    storage: window.localStorage,
    locks: navigator.locks,
    randomUUID: () => crypto.randomUUID(),
    digest: browserDigest,
  };
}

async function scopeKey(input: LoyaltyAdjustment, env: JournalEnvironment): Promise<string> {
  return `${PREFIX}${await env.digest(JSON.stringify([input.actorId, input.customerId]))}`;
}

function parseStored(raw: string): StoredAttempt | null {
  try {
    const value = JSON.parse(raw) as Partial<StoredAttempt>;
    return value?.v === 1 && typeof value.digest === "string" && SHA256.test(value.digest) &&
      typeof value.key === "string" && UUID.test(value.key) ? value as StoredAttempt : null;
  } catch { return null; }
}

export async function hasPendingLoyaltyAdjustment(
  input: LoyaltyAdjustment, provided?: JournalEnvironment,
): Promise<boolean> {
  try {
    const env = provided ?? browserEnvironment();
    return env.storage.getItem(await scopeKey(input, env)) !== null;
  } catch { return false; }
}

/** Persist before transport. A changed request cannot replace an unknown outcome. */
export async function prepareLoyaltyAdjustment(
  input: LoyaltyAdjustment, provided?: JournalEnvironment,
): Promise<PreparedLoyaltyAdjustment> {
  try {
    if (!input.actorId || !input.customerId || !Number.isSafeInteger(input.points) || !input.note.trim())
      return { status: "UNAVAILABLE" };
    const env = provided ?? browserEnvironment();
    const storageKey = await scopeKey(input, env);
    const digest = await env.digest(JSON.stringify([input.points, input.note.trim()]));
    if (!SHA256.test(digest)) return { status: "UNAVAILABLE" };
    return await env.locks.request(storageKey, async () => {
      const raw = env.storage.getItem(storageKey);
      if (raw !== null) {
        const saved = parseStored(raw);
        if (!saved) return { status: "UNAVAILABLE" } as const;
        return saved.digest === digest
          ? { status: "READY", key: saved.key, storageKey } as const
          : { status: "CONFLICT" } as const;
      }
      const key = env.randomUUID();
      if (!UUID.test(key)) return { status: "UNAVAILABLE" } as const;
      const record = JSON.stringify({ v: 1, digest, key } satisfies StoredAttempt);
      env.storage.setItem(storageKey, record);
      // Storage failure or a competing tab must never create a second transport key.
      if (env.storage.getItem(storageKey) !== record) return { status: "UNAVAILABLE" } as const;
      return { status: "READY", key, storageKey } as const;
    });
  } catch { return { status: "UNAVAILABLE" }; }
}

/** Clear only after a confirmed server response, and only the exact attempt that completed. */
export async function finishLoyaltyAdjustment(
  storageKey: string, key: string, provided?: JournalEnvironment,
): Promise<boolean> {
  try {
    const env = provided ?? browserEnvironment();
    if (!storageKey.startsWith(PREFIX) || !UUID.test(key)) return false;
    return await env.locks.request(storageKey, async () => {
      const raw = env.storage.getItem(storageKey);
      if (!raw) return true;
      if (parseStored(raw)?.key !== key) return false;
      env.storage.removeItem(storageKey);
      return env.storage.getItem(storageKey) === null;
    });
  } catch { return false; }
}
