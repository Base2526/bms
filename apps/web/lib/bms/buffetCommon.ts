// Shared rules for buffet services (10.178): tenant transaction, branch scope, exactly-once commands.
import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import { getClient } from "@/lib/db";
import { insertAuditInTx } from "./audit";
import { beginTenantTx } from "./tenant";
import { BuffetInputError } from "./buffetCalc";
import { ChecklistError } from "./operationChecklistPolicy";

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const DATE = /^20\d{2}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
export const sha = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
export const fail = (code: string): never => { throw new Error(`BUFFET_${code}`); };
export const iso = (value: Date | string | null) => value == null ? null : new Date(value).toISOString();
export const text = (value: unknown, min: number, max: number, field: string): string => {
  const v = typeof value === "string" ? value.trim() : "";
  if (v.length < min || v.length > max) throw new BuffetInputError(field);
  return v;
};
export const optionalText = (value: unknown, max: number, field: string) => value == null || value === "" ? null : text(value, 1, max, field);
export const uuid = (value: unknown, field: string): string => {
  if (typeof value !== "string" || !UUID.test(value)) throw new BuffetInputError(field);
  return value.toLowerCase();
};
export const optionalUuid = (value: unknown, field: string) => value == null || value === "" ? null : uuid(value, field);
export const wholeNumber = (value: unknown, min: number, max: number, field: string): number => {
  const v = typeof value === "number" ? value : typeof value === "string" && /^\d+$/.test(value) ? Number(value) : NaN;
  if (!Number.isSafeInteger(v) || v < min || v > max) throw new BuffetInputError(field);
  return v;
};
export const realDate = (value: unknown, field: string): string => {
  if (typeof value !== "string" || !DATE.test(value) || new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) !== value) throw new BuffetInputError(field);
  return value;
};

export type BuffetStatus<T extends object> = ({ status: "OK" } & T) | { status: string; field?: string };

/** Expected refusals come back as `{ status }`; anything else is a real failure and is thrown. */
export async function buffetTx<T extends object>(tenantId: string, actorId: string | null, fn: (c: PoolClient) => Promise<T>,
  options: { serializable?: boolean } = {}): Promise<BuffetStatus<T>> {
  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId, { ...(actorId ? { editorId: actorId } : {}), ...options });
    const result = await fn(client);
    await client.query("COMMIT");
    return { status: "OK", ...result };
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch {}
    if (error instanceof BuffetInputError) return { status: "INVALID_INPUT", field: error.field };
    if (error instanceof ChecklistError) return { status: error.status };
    const code = error instanceof Error ? /^(?:BUFFET|VALUATION|PRICE_PUBLISH|RETURN)_[A-Z_]+$/.exec(error.message)?.[0] : null;
    if (code) return { status: code.replace(/^BUFFET_/, "") };
    if ((error as { code?: string })?.code === "23505") return { status: "CONFLICT" };
    if (["40001", "40P01"].includes((error as { code?: string })?.code ?? "")) return { status: "TRY_AGAIN" };
    throw error;
  } finally { client.release(); }
}

/** Runs once per requestId. A retry returns the first result; the same id with another body is refused. */
export async function buffetCommand<T extends object>(tenantId: string, actorId: string, action: string, input: any, fn: (c: PoolClient) => Promise<T>) {
  return buffetTx<T & { replayed: boolean }>(tenantId, actorId, async c => {
    const requestId = uuid(input?.requestId, "requestId"), hash = sha({ action, input });
    await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 1078))", [`${tenantId}:${requestId}`]);
    const prior = (await c.query("SELECT payload_hash,result FROM bms_buffet_requests WHERE tenant_id=$1 AND request_key=$2", [tenantId, requestId])).rows[0];
    if (prior) return prior.payload_hash === hash ? { ...prior.result, replayed: true } : fail("REQUEST_REUSED");
    const result = await fn(c);
    await c.query("INSERT INTO bms_buffet_requests(tenant_id,request_key,action,payload_hash,result,created_by) VALUES($1,$2,$3,$4,$5::jsonb,$6)",
      [tenantId, requestId, action, hash, JSON.stringify(result), actorId]);
    return { ...result, replayed: false };
  });
}

export const auditBuffet = (c: PoolClient, tenantId: string, actorId: string, action: string, target: string, meta: Record<string, unknown>) =>
  insertAuditInTx(c, { tenantId, actor: `user:${actorId}`, actorKind: "STAFF", actorUserId: actorId, action: `buffet.${action}`,
    target, targetKind: "BUFFET", source: "BUFFET_SERVICE", meta });

/** null = every branch. */
export async function allowedBranches(c: PoolClient, tenantId: string, actorId: string): Promise<string[] | null> {
  const rows = (await c.query<{ location_id: string }>("SELECT location_id FROM bms_user_allowed_locations WHERE tenant_id=$1 AND user_id=$2", [tenantId, actorId])).rows;
  return rows.length ? rows.map(r => r.location_id) : null;
}
/** `closedToo`: a round that already exists must still be closed and read after its branch is switched off. */
export async function assertBranch(c: PoolClient, tenantId: string, actorId: string, locationId: string | null, closedToo = false) {
  const allowed = await allowedBranches(c, tenantId, actorId);
  if (allowed && (!locationId || !allowed.includes(locationId))) fail("BRANCH_FORBIDDEN");
  if (locationId && !(await c.query("SELECT 1 FROM bms_locations WHERE tenant_id=$1 AND id=$2 AND (active OR $3)", [tenantId, locationId, closedToo])).rowCount) fail("BRANCH_NOT_FOUND");
}
/** Packages, plans and shared prices reach every branch, so a branch-restricted user may not change them. */
export async function assertAllBranches(c: PoolClient, tenantId: string, actorId: string) {
  if (await allowedBranches(c, tenantId, actorId)) fail("ALL_BRANCH_ACCESS_REQUIRED");
}
