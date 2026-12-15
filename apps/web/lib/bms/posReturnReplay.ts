import { parseBigserialId } from "./bigserialId";

type ReturnLine = { orderItemId: string | number; packQty: number };

/** POS open-item receipt ids are the negative of their BIGSERIAL row id. */
export function parsePosReturnOrderItemId(value: unknown): string | null {
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value) || value === 0) return null;
    value = String(value);
  }
  if (typeof value !== "string") return null;
  if (value.startsWith("-")) {
    const id = parseBigserialId(value.slice(1));
    return id ? `-${id}` : null;
  }
  return parseBigserialId(value);
}

/** The same return key may replay only the same partial-return selection. */
export function matchesPosReturnReplayLines(
  mode: "FULL" | "PARTIAL",
  requested: ReturnLine[],
  committed: ReturnLine[],
): boolean {
  if (mode === "FULL") return true;
  const quantities = (lines: ReturnLine[]) => {
    const result = new Map<string, number>();
    for (const line of lines) {
      const id = parsePosReturnOrderItemId(line.orderItemId);
      if (!id) return null;
      result.set(id, (result.get(id) ?? 0) + line.packQty);
    }
    return result;
  };
  const wanted = quantities(requested);
  const actual = quantities(committed);
  return wanted !== null && actual !== null && wanted.size === actual.size
    && [...wanted].every(([id, qty]) => actual.get(id) === qty);
}
