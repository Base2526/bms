import { createHash, randomBytes } from "node:crypto";
import { getClient } from "@/lib/db";
import { beginTenantTx } from "./tenant";
import { allowedLocationIdsForUser } from "./locations";
import { parseBigserialId } from "./bigserialId";

const RETAIL_ARCHETYPES = new Set([
  "mini_mart", "fashion", "home_kitchen", "beauty_personal_care", "gadgets_accessories",
  "b2b_wholesale", "gifts_seasonal", "pet_supply", "building_materials",
]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const tokenHash = (value: string) => createHash("sha256").update(`return-request-v1\0${value}`).digest("hex");
const payloadHash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

async function assertBranch(tenantId: string, actorId: string, locationId: string) {
  const allowed = await allowedLocationIdsForUser(tenantId, actorId);
  if (allowed && !allowed.includes(locationId)) throw new Error("BRANCH_FORBIDDEN");
}

export async function issueCustomerReturnToken(input: {
  tenantId: string; actorId: string; orderId: string; conversationId: string; evidenceMessageId: string | number;
}) {
  const messageId = parseBigserialId(input.evidenceMessageId);
  if (!UUID.test(input.orderId) || !UUID.test(input.conversationId) || !messageId)
    throw new Error("CUSTOMER_VERIFICATION_REQUIRED");
  const client = await getClient();
  try {
    await beginTenantTx(client, input.tenantId, { editorId: input.actorId });
    const order = await client.query<any>(`SELECT o.id,o.location_id,o.customer_id,o.status,o.channel,p.business_archetype
      FROM bms_orders o JOIN bms_store_profile p ON p.tenant_id=o.tenant_id
      WHERE o.tenant_id=$1 AND o.id=$2 FOR UPDATE OF o`, [input.tenantId, input.orderId]);
    const row = order.rows[0];
    if (!row || !row.customer_id || !RETAIL_ARCHETYPES.has(row.business_archetype) ||
        !["SHIPPED", "COMPLETED"].includes(row.status) || ["shopee", "lazada"].includes(row.channel)) {
      throw new Error("RETURN_LINK_UNAVAILABLE");
    }
    await assertBranch(input.tenantId, input.actorId, row.location_id);
    const currentScope = await client.query<{ restricted: boolean; allowed: boolean }>(
      `SELECT EXISTS(SELECT 1 FROM bms_user_allowed_locations WHERE tenant_id=$1 AND user_id=$2) AS restricted,
        EXISTS(SELECT 1 FROM bms_user_allowed_locations
          WHERE tenant_id=$1 AND user_id=$2 AND location_id=$3) AS allowed`,
      [input.tenantId, input.actorId, row.location_id]);
    if (!currentScope.rows[0] || (currentScope.rows[0].restricted && !currentScope.rows[0].allowed))
      throw new Error("BRANCH_FORBIDDEN");
    const evidence = await client.query(`SELECT 1 FROM bms_conversations c
      JOIN bms_customer_identities ci ON ci.tenant_id=c.tenant_id AND ci.customer_id=c.customer_id
        AND ci.channel='line' AND c.customer_ref=ci.external_ref
      JOIN bms_messages m ON m.tenant_id=c.tenant_id AND m.conversation_id=c.id
        AND m.direction='IN' AND m.sender='customer' AND m.id=$4
        AND m.body IN ('ขอลิงก์คืนสินค้า','Request a return link')
      WHERE c.tenant_id=$1 AND c.id=$2 AND c.customer_id=$3 AND c.channel='line'
        AND c.customer_ref NOT LIKE 'FAKE-%' AND m.created_at>=now()-interval '30 days'
      LIMIT 1`, [input.tenantId, input.conversationId, row.customer_id, messageId]);
    if (!evidence.rowCount) throw new Error("CUSTOMER_VERIFICATION_REQUIRED");
    await client.query(`UPDATE bms_customer_return_tokens SET revoked_at=now()
      WHERE tenant_id=$1 AND order_id=$2 AND revoked_at IS NULL`, [input.tenantId, input.orderId]);
    const token = `${input.tenantId}.${randomBytes(32).toString("base64url")}`;
    const created = await client.query<{ expires_at: Date }>(`INSERT INTO bms_customer_return_tokens
      (tenant_id,order_id,token_hash,issued_by,expires_at) VALUES($1,$2,$3,$4,now()+interval '7 days')
      RETURNING expires_at`, [input.tenantId, input.orderId, tokenHash(token), input.actorId]);
    await client.query(`INSERT INTO bms_audit_log(tenant_id,actor,action,target,meta)
      VALUES($1,$2,'customer_return.token_issue',$3,$4::jsonb)`, [input.tenantId, input.actorId,
      input.orderId, JSON.stringify({ verificationChannel: "line", conversationId: input.conversationId,
        evidenceMessageId: messageId, expiresAt: created.rows[0].expires_at })]);
    await client.query("COMMIT");
    return { token, expiresAt: created.rows[0].expires_at.toISOString() };
  } catch (error) { try { await client.query("ROLLBACK"); } catch {} throw error; }
  finally { client.release(); }
}

export async function revokeCustomerReturnTokens(input: { tenantId: string; actorId: string; orderId: string }) {
  if (!UUID.test(input.orderId)) throw new Error("INVALID_ORDER");
  const client = await getClient();
  try {
    await beginTenantTx(client, input.tenantId, { editorId: input.actorId });
    const order = await client.query<any>(`SELECT location_id FROM bms_orders WHERE tenant_id=$1 AND id=$2 FOR UPDATE`,
      [input.tenantId, input.orderId]);
    if (!order.rows[0]) throw new Error("ORDER_NOT_FOUND");
    await assertBranch(input.tenantId, input.actorId, order.rows[0].location_id);
    const updated = await client.query(`UPDATE bms_customer_return_tokens SET revoked_at=now()
      WHERE tenant_id=$1 AND order_id=$2 AND revoked_at IS NULL`, [input.tenantId, input.orderId]);
    await client.query(`INSERT INTO bms_audit_log(tenant_id,actor,action,target,meta)
      VALUES($1,$2,'customer_return.token_revoke',$3,$4::jsonb)`,
      [input.tenantId, input.actorId, input.orderId, JSON.stringify({ revokedCount: updated.rowCount })]);
    await client.query("COMMIT");
    return { status: "REVOKED", count: updated.rowCount };
  } catch (error) { try { await client.query("ROLLBACK"); } catch {} throw error; }
  finally { client.release(); }
}

function parseToken(token: unknown): { tenantId: string; digest: string } | null {
  if (typeof token !== "string" || token.length > 128) return null;
  const [tenantId, random, extra] = token.split(".");
  if (!UUID.test(tenantId ?? "") || !/^[A-Za-z0-9_-]{43}$/.test(random ?? "") || extra !== undefined) return null;
  return { tenantId, digest: tokenHash(token) };
}

async function tokenOrderInTx(client: any, token: unknown) {
  const parsed = parseToken(token);
  if (!parsed) return null;
  const found = await client.query(`SELECT order_id FROM bms_customer_return_tokens
    WHERE tenant_id=$1 AND token_hash=$2 AND purpose='RETURN_REQUEST'
      AND revoked_at IS NULL AND expires_at>now()`, [parsed.tenantId, parsed.digest]);
  return found.rows[0]?.order_id as string | undefined;
}

async function readPublicViewInTx(client: any, tenantId: string, orderId: string) {
  const order = await client.query(`SELECT o.id,o.status,o.channel,o.location_id,p.business_archetype
    FROM bms_orders o JOIN bms_store_profile p ON p.tenant_id=o.tenant_id
    WHERE o.tenant_id=$1 AND o.id=$2`, [tenantId, orderId]);
  const row = order.rows[0];
  if (!row || !RETAIL_ARCHETYPES.has(row.business_archetype)) return null;
  const lines = await client.query(`SELECT i.id,i.product_sku,p.name,i.size,COALESCE(i.pack_qty,i.qty)::int sold_qty,
      COALESCE((SELECT SUM(COALESCE(ri.pack_qty,ri.qty)) FROM bms_pos_return_items ri
        JOIN bms_pos_returns r ON r.tenant_id=ri.tenant_id AND r.id=ri.pos_return_id
        WHERE ri.tenant_id=i.tenant_id AND r.order_id=i.order_id AND ri.order_item_id=i.id),0)::int returned_qty,
      COALESCE((SELECT SUM(q.requested_qty) FROM bms_customer_return_requests q
        WHERE q.tenant_id=i.tenant_id AND q.order_item_id=i.id
          AND q.status IN ('REQUESTED','NEEDS_INFO','APPROVED_FOR_PROCESSING')),0)::int pending_qty
    FROM bms_order_items i JOIN bms_products p ON p.tenant_id=i.tenant_id AND p.sku=i.product_sku
    LEFT JOIN bms_product_stock_policies policy ON policy.tenant_id=i.tenant_id AND policy.product_sku=i.product_sku
    WHERE i.tenant_id=$1 AND i.order_id=$2 AND COALESCE(policy.stock_policy,'DIRECT')='DIRECT'
    ORDER BY i.id LIMIT 100`, [tenantId, orderId]);
  const requests = await client.query(`SELECT q.id,q.order_item_id,q.requested_qty,q.status,q.created_at,q.updated_at,
      (SELECT e.id FROM bms_customer_return_evidence e WHERE e.tenant_id=q.tenant_id AND e.request_id=q.id LIMIT 1) evidence_id
    FROM bms_customer_return_requests q WHERE q.tenant_id=$1 AND q.order_id=$2 ORDER BY q.created_at DESC LIMIT 100`, [tenantId, orderId]);
  const events = await client.query(`SELECT e.request_id,e.status,e.public_note,e.created_at
    FROM bms_customer_return_events e JOIN bms_customer_return_requests q
      ON q.tenant_id=e.tenant_id AND q.id=e.request_id
    WHERE e.tenant_id=$1 AND q.order_id=$2 ORDER BY e.id DESC LIMIT 200`, [tenantId, orderId]);
  return {
    order: { id: row.id, status: row.status },
    lines: lines.rows.map((item: any) => ({ id: item.id, sku: item.product_sku, name: item.name, size: item.size,
      soldQty: Number(item.sold_qty), requestableQty:
        // One open request per line; more can be asked for once staff finish the first.
        row.status === "RETURNED" || Number(item.pending_qty) > 0 ? 0
        : Math.max(0, Number(item.sold_qty) - Number(item.returned_qty)) })),
    requests: requests.rows.map((request: any) => ({ ...request, evidenceUrl: request.evidence_id
      ? `/api/bms/return-requests/evidence/${request.evidence_id}` : null,
      events: events.rows.filter((event: any) => event.request_id === request.id).map((event: any) => ({
        status: event.status, note: event.public_note, at: event.created_at,
      })) })),
  };
}

export async function getCustomerReturnView(token: unknown) {
  const parsed = parseToken(token);
  if (!parsed) return null;
  const client = await getClient();
  try {
    await beginTenantTx(client, parsed.tenantId);
    const orderId = await tokenOrderInTx(client, token);
    const view = orderId ? await readPublicViewInTx(client, parsed.tenantId, orderId) : null;
    await client.query("COMMIT");
    return view;
  } catch (error) { try { await client.query("ROLLBACK"); } catch {} throw error; }
  finally { client.release(); }
}

function decodeEvidence(value: unknown): { bytes: Buffer; mime: string } | null {
  if (value == null || value === "") return null;
  if (typeof value !== "string" || value.length > 2_800_000) throw new Error("INVALID_IMAGE");
  const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (!match) throw new Error("INVALID_IMAGE");
  const bytes = Buffer.from(match[2], "base64");
  if (bytes.length < 8 || bytes.length > 2_097_152) throw new Error("INVALID_IMAGE");
  const hex = bytes.subarray(0, 12).toString("hex");
  const valid = match[1] === "image/jpeg" ? hex.startsWith("ffd8ff")
    : match[1] === "image/png" ? hex.startsWith("89504e470d0a1a0a")
      : hex.startsWith("52494646") && bytes.subarray(8, 12).toString() === "WEBP";
  if (!valid) throw new Error("INVALID_IMAGE");
  return { bytes, mime: match[1] };
}

export async function submitCustomerReturnRequest(input: {
  token: unknown; orderItemId: string | number; qty: number; reason: string; imageDataUrl?: unknown; idempotencyKey: string;
}) {
  const parsed = parseToken(input.token);
  if (!parsed) return { status: "INVALID_TOKEN" };
  const orderItemId = parseBigserialId(input.orderItemId);
  const reason = typeof input.reason === "string" ? input.reason.trim() : "";
  if (!orderItemId || !Number.isSafeInteger(input.qty) || input.qty <= 0 ||
      reason.length < 5 || reason.length > 1000 || !/^[A-Za-z0-9_-]{16,100}$/.test(input.idempotencyKey)) return { status: "INVALID_INPUT" };
  const evidence = decodeEvidence(input.imageDataUrl);
  const digest = payloadHash({ orderItemId: input.orderItemId, qty: input.qty, reason,
    image: evidence ? createHash("sha256").update(evidence.bytes).digest("hex") : null });
  const client = await getClient();
  try {
    await beginTenantTx(client, parsed.tenantId);
    const orderId = await tokenOrderInTx(client, input.token);
    if (!orderId) { await client.query("ROLLBACK"); return { status: "INVALID_TOKEN" }; }
    const order = await client.query<any>(`SELECT o.id,o.location_id,o.customer_id,o.status,o.channel,p.business_archetype
      FROM bms_orders o JOIN bms_store_profile p ON p.tenant_id=o.tenant_id
      WHERE o.tenant_id=$1 AND o.id=$2 FOR UPDATE OF o`, [parsed.tenantId, orderId]);
    const row = order.rows[0];
    if (!row || !row.customer_id || !RETAIL_ARCHETYPES.has(row.business_archetype) ||
        !["SHIPPED", "COMPLETED"].includes(row.status) || ["shopee", "lazada"].includes(row.channel)) {
      await client.query("ROLLBACK"); return { status: "NOT_ELIGIBLE" };
    }
    const replay = await client.query<any>(`SELECT id,payload_hash FROM bms_customer_return_requests
      WHERE tenant_id=$1 AND idempotency_key=$2`, [parsed.tenantId, input.idempotencyKey]);
    if (replay.rows[0]) {
      await client.query("COMMIT");
      return replay.rows[0].payload_hash === digest
        ? { status: "REQUESTED", requestId: replay.rows[0].id, replayed: true }
        : { status: "IDEMPOTENCY_CONFLICT" };
    }
    const item = await client.query<any>(`SELECT i.id,COALESCE(i.pack_qty,i.qty)::int sold_qty
      FROM bms_order_items i LEFT JOIN bms_product_stock_policies policy
        ON policy.tenant_id=i.tenant_id AND policy.product_sku=i.product_sku
      WHERE i.tenant_id=$1 AND i.order_id=$2 AND i.id=$3 AND COALESCE(policy.stock_policy,'DIRECT')='DIRECT'
      FOR SHARE OF i`, [parsed.tenantId, orderId, orderItemId]);
    if (!item.rows[0]) { await client.query("ROLLBACK"); return { status: "LINE_NOT_FOUND" }; }
    const used = await client.query<any>(`SELECT
      COALESCE((SELECT SUM(COALESCE(ri.pack_qty,ri.qty)) FROM bms_pos_return_items ri JOIN bms_pos_returns r
        ON r.tenant_id=ri.tenant_id AND r.id=ri.pos_return_id
        WHERE ri.tenant_id=$1 AND r.order_id=$2 AND ri.order_item_id=$3),0)::int returned,
      COALESCE((SELECT SUM(requested_qty) FROM bms_customer_return_requests
        WHERE tenant_id=$1 AND order_item_id=$3 AND status IN ('REQUESTED','NEEDS_INFO','APPROVED_FOR_PROCESSING')),0)::int pending`,
      [parsed.tenantId, orderId, orderItemId]);
    if (Number(used.rows[0].pending) > 0) { await client.query("ROLLBACK"); return { status: "ALREADY_REQUESTED" }; }
    const remaining = Number(item.rows[0].sold_qty) - Number(used.rows[0].returned);
    if (input.qty > remaining) { await client.query("ROLLBACK"); return { status: "OVER_REQUEST", remaining }; }
    const inserted = await client.query<{ id: string }>(`INSERT INTO bms_customer_return_requests
      (tenant_id,order_id,location_id,order_item_id,customer_id,requested_qty,reason,idempotency_key,payload_hash)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
      [parsed.tenantId, orderId, row.location_id, orderItemId, row.customer_id,
        input.qty, reason, input.idempotencyKey, digest]);
    const requestId = inserted.rows[0].id;
    if (evidence) await client.query(`INSERT INTO bms_customer_return_evidence(tenant_id,request_id,mime_type,bytes)
      VALUES($1,$2,$3,$4)`, [parsed.tenantId, requestId, evidence.mime, evidence.bytes]);
    await client.query(`INSERT INTO bms_customer_return_events(tenant_id,request_id,status,actor)
      VALUES($1,$2,'REQUESTED','customer:return-token')`, [parsed.tenantId, requestId]);
    await client.query(`INSERT INTO bms_audit_log(tenant_id,actor,action,target,meta)
      VALUES($1,'customer:return-token','customer_return.request',$2,$3::jsonb)`,
      [parsed.tenantId, requestId, JSON.stringify({ orderId, orderItemId, qty: input.qty, hasEvidence: Boolean(evidence) })]);
    await client.query("COMMIT");
    return { status: "REQUESTED", requestId, replayed: false };
  } catch (error: any) {
    try { await client.query("ROLLBACK"); } catch {}
    if (error?.code === "23505") return { status: "ALREADY_REQUESTED" };
    throw error;
  } finally { client.release(); }
}

export async function listCustomerReturnRequests(input: { tenantId: string; actorId: string; status?: string | null; limit?: number; offset?: number }) {
  const allowed = await allowedLocationIdsForUser(input.tenantId, input.actorId);
  const client = await getClient();
  try {
    await beginTenantTx(client, input.tenantId);
    const result = await client.query(`SELECT q.id,q.order_id,q.location_id,q.order_item_id,q.requested_qty,q.reason,
      q.status,q.version,q.created_at,q.updated_at,q.staff_note,
      (SELECT e.id FROM bms_customer_return_evidence e WHERE e.tenant_id=q.tenant_id AND e.request_id=q.id LIMIT 1) evidence_id
      FROM bms_customer_return_requests q WHERE q.tenant_id=$1
        AND ($2::uuid[] IS NULL OR q.location_id=ANY($2))
        AND ($3::text IS NULL OR q.status=$3)
      ORDER BY q.created_at DESC LIMIT $4 OFFSET $5`,
      [input.tenantId, allowed, input.status ?? null, Math.min(Math.max(input.limit ?? 50, 1), 100), Math.max(input.offset ?? 0, 0)]);
    await client.query("COMMIT");
    return result.rows;
  } catch (error) { try { await client.query("ROLLBACK"); } catch {} throw error; }
  finally { client.release(); }
}

export async function reviewCustomerReturnRequest(input: {
  tenantId: string; actorId: string; id: string; status: "NEEDS_INFO" | "REJECTED" | "APPROVED_FOR_PROCESSING";
  note: string; expectedVersion: number; confirmed: boolean;
}) {
  if (!input.confirmed || !UUID.test(input.id) || !Number.isSafeInteger(input.expectedVersion) ||
      input.expectedVersion < 1 || !["NEEDS_INFO", "REJECTED", "APPROVED_FOR_PROCESSING"].includes(input.status)) return { status: "INVALID_INPUT" };
  const note = String(input.note ?? "").trim();
  if (note.length < 5 || note.length > 500) return { status: "INVALID_INPUT" };
  const client = await getClient();
  try {
    await beginTenantTx(client, input.tenantId, { editorId: input.actorId });
    const found = await client.query<any>(`SELECT id,location_id,status,version FROM bms_customer_return_requests
      WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [input.tenantId, input.id]);
    const row = found.rows[0];
    if (!row) { await client.query("ROLLBACK"); return { status: "NOT_FOUND" }; }
    await assertBranch(input.tenantId, input.actorId, row.location_id);
    if (Number(row.version) !== input.expectedVersion || !["REQUESTED", "NEEDS_INFO", "APPROVED_FOR_PROCESSING"].includes(row.status)) {
      await client.query("ROLLBACK"); return { status: "STALE" };
    }
    const changed = await client.query<any>(`UPDATE bms_customer_return_requests
      SET status=$3,version=version+1,staff_note=$4,reviewed_by=$5,reviewed_at=now(),updated_at=now()
      WHERE tenant_id=$1 AND id=$2 RETURNING version`, [input.tenantId, input.id, input.status, note, input.actorId]);
    await client.query(`INSERT INTO bms_customer_return_events(tenant_id,request_id,status,actor,public_note)
      VALUES($1,$2,$3,$4,$5)`, [input.tenantId, input.id, input.status, input.actorId, note]);
    await client.query(`INSERT INTO bms_audit_log(tenant_id,actor,action,target,meta)
      VALUES($1,$2,'customer_return.review',$3,$4::jsonb)`,
      [input.tenantId, input.actorId, input.id, JSON.stringify({ from: row.status, to: input.status, version: changed.rows[0].version })]);
    await client.query("COMMIT");
    return { status: input.status, version: changed.rows[0].version };
  } catch (error) { try { await client.query("ROLLBACK"); } catch {} throw error; }
  finally { client.release(); }
}

export async function reconcileCustomerReturnRequest(input: { tenantId: string; actorId: string; id: string }) {
  if (!UUID.test(input.id)) return { status: "INVALID_INPUT" };
  const client = await getClient();
  try {
    await beginTenantTx(client, input.tenantId, { editorId: input.actorId });
    const found = await client.query<any>(`SELECT q.id,q.order_id,q.order_item_id,q.location_id,q.requested_qty,q.created_at,q.status,
      o.status order_status,o.channel FROM bms_customer_return_requests q
      JOIN bms_orders o ON o.tenant_id=q.tenant_id AND o.id=q.order_id
      WHERE q.tenant_id=$1 AND q.id=$2 FOR UPDATE OF q`, [input.tenantId, input.id]);
    const row = found.rows[0];
    if (!row) { await client.query("ROLLBACK"); return { status: "NOT_FOUND" }; }
    await assertBranch(input.tenantId, input.actorId, row.location_id);
    if (row.status === "RETURN_RECORDED") { await client.query("COMMIT"); return { status: "RETURN_RECORDED", replayed: true }; }
    if (row.status !== "APPROVED_FOR_PROCESSING") { await client.query("ROLLBACK"); return { status: "INVALID_STATE" }; }
    const actual = await client.query<any>(`SELECT SUM(COALESCE(ri.pack_qty,ri.qty))::int qty,(array_agg(r.id ORDER BY r.created_at DESC))[1] pos_return_id
      FROM bms_pos_returns r JOIN bms_pos_return_items ri ON ri.tenant_id=r.tenant_id AND ri.pos_return_id=r.id
      WHERE r.tenant_id=$1 AND r.order_id=$2 AND ri.order_item_id=$3 AND r.created_at>=$4`,
      [input.tenantId, row.order_id, row.order_item_id, row.created_at]);
    const posEnough = Number(actual.rows[0]?.qty ?? 0) >= Number(row.requested_qty);
    const omsEnough = row.channel !== "pos" && row.order_status === "RETURNED";
    if (!posEnough && !omsEnough) { await client.query("ROLLBACK"); return { status: "RETURN_NOT_RECORDED" }; }
    await client.query(`UPDATE bms_customer_return_requests SET status='RETURN_RECORDED',version=version+1,
      pos_return_id=$3,updated_at=now() WHERE tenant_id=$1 AND id=$2`,
      [input.tenantId, input.id, posEnough ? actual.rows[0].pos_return_id : null]);
    await client.query(`INSERT INTO bms_customer_return_events(tenant_id,request_id,status,actor)
      VALUES($1,$2,'RETURN_RECORDED',$3)`, [input.tenantId, input.id, input.actorId]);
    await client.query(`INSERT INTO bms_audit_log(tenant_id,actor,action,target,meta)
      VALUES($1,$2,'customer_return.reconcile',$3,$4::jsonb)`, [input.tenantId, input.actorId, input.id,
      JSON.stringify({ orderId: row.order_id, posReturnId: posEnough ? actual.rows[0].pos_return_id : null,
        refundStatus: "NOT_VERIFIED" })]);
    await client.query("COMMIT");
    return { status: "RETURN_RECORDED", refundStatus: "NOT_VERIFIED" };
  } catch (error) { try { await client.query("ROLLBACK"); } catch {} throw error; }
  finally { client.release(); }
}

export async function readCustomerReturnEvidence(input: { id: string; token?: unknown; tenantId?: string; actorId?: string }) {
  if (!UUID.test(input.id)) return null;
  const parsed = input.token ? parseToken(input.token) : null;
  const tenantId = parsed?.tenantId ?? input.tenantId;
  if (!tenantId) return null;
  const client = await getClient();
  try {
    await beginTenantTx(client, tenantId);
    const found = await client.query<any>(`SELECT e.bytes,e.mime_type,q.order_id,q.location_id
      FROM bms_customer_return_evidence e JOIN bms_customer_return_requests q
        ON q.tenant_id=e.tenant_id AND q.id=e.request_id
      WHERE e.tenant_id=$1 AND e.id=$2`, [tenantId, input.id]);
    const row = found.rows[0];
    if (!row) { await client.query("ROLLBACK"); return null; }
    if (parsed) {
      const tokenOrder = await tokenOrderInTx(client, input.token);
      if (tokenOrder !== row.order_id) { await client.query("ROLLBACK"); return null; }
    } else if (input.actorId) {
      await assertBranch(tenantId, input.actorId, row.location_id);
    } else { await client.query("ROLLBACK"); return null; }
    await client.query("COMMIT");
    return { bytes: row.bytes as Buffer, mime: row.mime_type as string };
  } catch (error) { try { await client.query("ROLLBACK"); } catch {} throw error; }
  finally { client.release(); }
}
