import type { PoolClient } from "pg";

/**
 * Two kitchen rounds each give back their table's old reservation and book a new one, so their
 * stock rows cannot follow one order. Take this once per branch before touching any of them.
 */
export async function lockKitchenStockInTx(client: PoolClient, tenantId: string, locationId: string): Promise<void> {
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 1010))", [`kitchen-stock:${tenantId}:${locationId}`]);
}

export const isDeadlock = (error: unknown) => (error as { code?: string } | null)?.code === "40P01";
export const DEADLOCK_ATTEMPTS = 4;
export const deadlockPause = (attempt: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, 25 * attempt + Math.random() * 75));

/** PostgreSQL rolled the whole transaction back, so a work that is one transaction is safe to repeat. */
export async function retryOnDeadlock<T>(work: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try { return await work(); }
    catch (error) {
      if (!isDeadlock(error) || attempt >= DEADLOCK_ATTEMPTS) throw error;
      await deadlockPause(attempt);
    }
  }
}
