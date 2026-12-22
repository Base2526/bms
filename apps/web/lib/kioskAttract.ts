export type KioskAttractState = {
  readiness: "READY" | "PAUSED" | null; screen: "HOME" | "MENU" | "CART" | "STATUS" | "UNAVAILABLE";
  imageCount: number; cartCount: number; menuError: boolean; selected: boolean; helpOpen: boolean;
  keyboardOpen: boolean; busy: boolean; hasSubmission: boolean; hasSubmitAttempt: boolean;
  submissionUncertain: boolean; unavailable: boolean; broken: boolean;
};

/** Presentation guard only; the API still validates tenant, branch and permission. */
export function isKioskAttractLocationId(value: unknown): value is string {
  return typeof value === "string"
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

/** Presentation only. This never changes a proposal, price, readiness or payment. */
export function canShowKioskAttract(state: KioskAttractState): boolean {
  return state.readiness === "READY" && (state.screen === "HOME" || state.screen === "MENU")
    && state.imageCount > 0 && state.cartCount === 0 && !state.menuError && !state.selected
    && !state.helpOpen && !state.keyboardOpen && !state.busy && !state.hasSubmission
    && !state.hasSubmitAttempt && !state.submissionUncertain && !state.unavailable && !state.broken;
}

export function normalizeKioskAttractSchedule(value: unknown): string | null {
  if (value == null || value === "") return null;
  const match = typeof value === "string"
    ? /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d):(\d\d)(?:\.\d{1,3})?(Z|[+-]\d\d:\d\d)$/.exec(value) : null;
  const parsed = typeof value === "string" ? Date.parse(value) : NaN;
  if (!match || !Number.isFinite(parsed)) throw new Error("เวลาไม่ถูกต้อง");
  const offset = match[7] === "Z" ? 0 : (match[7][0] === "+" ? 1 : -1)
    * (Number(match[7].slice(1, 3)) * 60 + Number(match[7].slice(4, 6)));
  const local = new Date(parsed + offset * 60_000);
  if (local.getUTCFullYear() !== Number(match[1]) || local.getUTCMonth() + 1 !== Number(match[2])
    || local.getUTCDate() !== Number(match[3]) || local.getUTCHours() !== Number(match[4])
    || local.getUTCMinutes() !== Number(match[5]) || local.getUTCSeconds() !== Number(match[6]))
    throw new Error("เวลาไม่ถูกต้อง");
  return new Date(parsed).toISOString();
}
