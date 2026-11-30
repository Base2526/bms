export type KioskHandoff = { pendingCount: number; openShiftCount: number };

/** Treat a missing or malformed server count as unknown, never as zero. */
export function readKioskHandoff(value: unknown): KioskHandoff | null {
  if (!value || typeof value !== "object") return null;
  const { pendingCount, openShiftCount } = value as Record<string, unknown>;
  if (typeof pendingCount !== "number" || !Number.isSafeInteger(pendingCount) || pendingCount < 0
    || typeof openShiftCount !== "number" || !Number.isSafeInteger(openShiftCount) || openShiftCount < 0) {
    return null;
  }
  return { pendingCount, openShiftCount };
}
