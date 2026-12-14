import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { issueCustomerReturnToken, submitCustomerReturnRequest } from "../apps/web/lib/bms/customerReturnRequests.ts";
import { parseInboxEvidenceMessageId } from "../apps/web/lib/bms/inboxEvidenceId.ts";

const tenant = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const token = `${tenant}.${"A".repeat(43)}`;
const originalConnect = (globalThis as any).__bmsPostgresPool.connect;

test("inbox evidence preserves BIGSERIAL identifiers beyond GraphQL Int without accepting rounded numbers", () => {
  assert.equal(parseInboxEvidenceMessageId("4294967297"), "4294967297");
  assert.equal(parseInboxEvidenceMessageId("9223372036854775807"), "9223372036854775807");
  assert.equal(parseInboxEvidenceMessageId("9223372036854775808"), null);
  assert.equal(parseInboxEvidenceMessageId(Number.MAX_SAFE_INTEGER + 1), null);
  assert.equal(parseInboxEvidenceMessageId("01"), null);
});

test("a staff checkbox alone cannot issue a private return link", async () => {
  const pool = (globalThis as any).__bmsPostgresPool;
  const originalQuery = pool.query;
  const statements: string[] = [];
  pool.query = async () => ({ rows: [{ scoped: false }], rowCount: 1 });
  pool.connect = async () => ({ release() {}, async query(sql: string) {
    statements.push(sql);
    if (sql.includes("FROM bms_orders o JOIN bms_store_profile")) return { rows: [{
      id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", location_id: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb",
      customer_id: "cccccccc-cccc-cccc-cccc-cccccccccccc", status: "COMPLETED", channel: "web",
      business_archetype: "mini_mart",
    }], rowCount: 1 };
    if (sql.includes("RETURNING expires_at")) return { rows: [{ expires_at: new Date("2026-12-21T00:00:00Z") }], rowCount: 1 };
    return { rows: [], rowCount: 1 };
  } });
  try {
    await assert.rejects(issueCustomerReturnToken({
      tenantId: tenant, actorId: "dddddddd-dddd-dddd-dddd-dddddddddddd",
      orderId: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", customerVerified: true,
    } as any), /CUSTOMER_VERIFICATION_REQUIRED/);
    assert.equal(statements.some(sql => sql.includes("INSERT INTO bms_customer_return_tokens")), false);
  } finally { pool.connect = originalConnect; pool.query = originalQuery; }
});

test("return link issuance requires a matching verified LINE request and audits that evidence", async () => {
  const pool = (globalThis as any).__bmsPostgresPool;
  const originalQuery = pool.query;
  const statements: Array<{ sql: string; args: unknown[] }> = [];
  let hasEvidence = false;
  let revokedBranch = false;
  pool.query = async () => ({ rows: [{ scoped: false }], rowCount: 1 });
  pool.connect = async () => ({ release() {}, async query(sql: string, args: unknown[] = []) {
    statements.push({ sql, args });
    if (sql.includes("FROM bms_orders o JOIN bms_store_profile")) return { rows: [{
      id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", location_id: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb",
      customer_id: "cccccccc-cccc-cccc-cccc-cccccccccccc", status: "COMPLETED", channel: "web",
      business_archetype: "mini_mart",
    }], rowCount: 1 };
    if (sql.includes("AS restricted")) return { rows: [{ restricted: revokedBranch, allowed: false }], rowCount: 1 };
    if (sql.includes("FROM bms_conversations c")) return { rows: hasEvidence ? [{ found: 1 }] : [], rowCount: hasEvidence ? 1 : 0 };
    if (sql.includes("RETURNING expires_at")) return { rows: [{ expires_at: new Date("2026-12-21T00:00:00Z") }], rowCount: 1 };
    return { rows: [], rowCount: 1 };
  } });
  const input = { tenantId: tenant, actorId: "dddddddd-dddd-dddd-dddd-dddddddddddd",
    orderId: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
    conversationId: "eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee", evidenceMessageId: "4294967297" };
  try {
    await assert.rejects(issueCustomerReturnToken(input), /CUSTOMER_VERIFICATION_REQUIRED/);
    assert.equal(statements.some(call => call.sql.includes("INSERT INTO bms_customer_return_tokens")), false);
    const evidence = statements.find(call => call.sql.includes("FROM bms_conversations c"))!;
    assert.match(evidence.sql, /c\.customer_ref=ci\.external_ref/);
    assert.match(evidence.sql, /m\.sender='customer'/);
    assert.match(evidence.sql, /m\.body IN \('ขอลิงก์คืนสินค้า','Request a return link'\)/);
    assert.deepEqual(evidence.args, [tenant, input.conversationId, "cccccccc-cccc-cccc-cccc-cccccccccccc", "4294967297"]);
    hasEvidence = true;
    const issued = await issueCustomerReturnToken(input);
    assert.match(issued.token, new RegExp(`^${tenant}\\.`));
    const audit = statements.find(call => call.sql.includes("customer_return.token_issue"))!;
    assert.match(String(audit.args[3]), /"evidenceMessageId":"4294967297"/);
    revokedBranch = true;
    const tokensBefore = statements.filter(call => call.sql.includes("INSERT INTO bms_customer_return_tokens")).length;
    await assert.rejects(issueCustomerReturnToken(input), /BRANCH_FORBIDDEN/);
    assert.equal(statements.filter(call => call.sql.includes("INSERT INTO bms_customer_return_tokens")).length, tokensBefore);
  } finally { pool.connect = originalConnect; pool.query = originalQuery; }
});

test("a return request cannot exceed the sold line after returns and pending requests", async () => {
  const calls: string[] = [];
  (globalThis as any).__bmsPostgresPool.connect = async () => ({
    release() {},
    async query(sql: string) {
      calls.push(sql);
      if (sql.includes("FROM bms_customer_return_tokens")) return { rows: [{ order_id: "order-a" }], rowCount: 1 };
      if (sql.includes("FROM bms_orders o JOIN bms_store_profile")) return { rows: [{
        id: "order-a", location_id: "branch-a", customer_id: "customer-a", status: "COMPLETED", channel: "pos", business_archetype: "mini_mart",
      }], rowCount: 1 };
      if (sql.includes("SELECT id,payload_hash FROM bms_customer_return_requests")) return { rows: [], rowCount: 0 };
      if (sql.includes("COALESCE(i.pack_qty,i.qty)::int sold_qty")) return { rows: [{ id: 3, sold_qty: 2 }], rowCount: 1 };
      if (sql.includes("::int returned")) return { rows: [{ returned: 1, pending: 1 }], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    },
  });
  try {
    const result = await submitCustomerReturnRequest({ token, orderItemId: 3, qty: 1, reason: "Damaged item", idempotencyKey: "request-key-123456" });
    assert.deepEqual(result, { status: "OVER_REQUEST", remaining: 0 });
    assert.equal(calls.some(sql => sql.includes("INSERT INTO bms_customer_return_requests")), false);
    assert.equal(calls.at(-1), "ROLLBACK");
  } finally { (globalThis as any).__bmsPostgresPool.connect = originalConnect; }
});

test("an exact retry returns the original request and does not create another event", async () => {
  const calls: string[] = [];
  const digest = createHash("sha256").update(JSON.stringify({ orderItemId: 3, qty: 1, reason: "Damaged item", image: null })).digest("hex");
  (globalThis as any).__bmsPostgresPool.connect = async () => ({
    release() {},
    async query(sql: string) {
      calls.push(sql);
      if (sql.includes("FROM bms_customer_return_tokens")) return { rows: [{ order_id: "order-a" }], rowCount: 1 };
      if (sql.includes("FROM bms_orders o JOIN bms_store_profile")) return { rows: [{
        id: "order-a", location_id: "branch-a", customer_id: "customer-a", status: "COMPLETED", channel: "pos", business_archetype: "mini_mart",
      }], rowCount: 1 };
      if (sql.includes("SELECT id,payload_hash FROM bms_customer_return_requests")) return { rows: [{ id: "request-a", payload_hash: digest }], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    },
  });
  try {
    const result = await submitCustomerReturnRequest({ token, orderItemId: 3, qty: 1, reason: "Damaged item", idempotencyKey: "request-key-123456" });
    assert.deepEqual(result, { status: "REQUESTED", requestId: "request-a", replayed: true });
    assert.equal(calls.some(sql => sql.includes("INSERT INTO bms_customer_return_events")), false);
    assert.equal(calls.at(-1), "COMMIT");
  } finally { (globalThis as any).__bmsPostgresPool.connect = originalConnect; }
});

test("invalid purpose shape and forged image signatures fail before a database call", async () => {
  assert.deepEqual(await submitCustomerReturnRequest({ token: "checkout.invalid", orderItemId: 3, qty: 1, reason: "Damaged item", idempotencyKey: "request-key-123456" }), { status: "INVALID_TOKEN" });
  await assert.rejects(submitCustomerReturnRequest({ token, orderItemId: 3, qty: 1, reason: "Damaged item", idempotencyKey: "request-key-123456", imageDataUrl: "data:image/png;base64,SGVsbG8=" }), /INVALID_IMAGE/);
});

test("an expired or revoked return token cannot submit after the server lookup rejects it", async () => {
  const calls: string[] = [];
  (globalThis as any).__bmsPostgresPool.connect = async () => ({
    release() {},
    async query(sql: string) {
      calls.push(sql);
      if (sql.includes("FROM bms_customer_return_tokens")) return { rows: [], rowCount: 0 };
      return { rows: [], rowCount: 0 };
    },
  });
  try {
    const response = await submitCustomerReturnRequest({ token, orderItemId: 3, qty: 1,
      reason: "Damaged item", idempotencyKey: "request-key-123456" });
    assert.deepEqual(response, { status: "INVALID_TOKEN" });
    assert.ok(calls.some(sql => sql.includes("expires_at>now()") && sql.includes("revoked_at IS NULL") &&
      sql.includes("purpose='RETURN_REQUEST'")));
    assert.equal(calls.some(sql => sql.includes("INSERT INTO bms_customer_return_requests")), false);
  } finally { (globalThis as any).__bmsPostgresPool.connect = originalConnect; }
});
