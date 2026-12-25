import assert from "node:assert/strict";
import test from "node:test";
import { BoardGameReservationConflictError } from "../apps/web/lib/bms/boardGameCafe.ts";
import { OpenDepositRefundError } from "../apps/web/lib/bms/payments.ts";
import { loadWithStubs } from "./testing/webhookHarness.mts";

const shared = {
  "next/server": { NextResponse: { json: (body: unknown, init?: { status?: number }) => ({ status: init?.status ?? 200, body }) } },
  "@/lib/bms/adminRouteAuth": { authorizeAdminRoute: async () => ({ ok: true, tenantId: "FAKE-tenant", adminId: "FAKE-admin", ctx: {} }) },
  "@/lib/bms/permissions": { requirePermission: async () => {} },
  "@/lib/log/routeError": { withRouteErrorLog: (_name: string, handler: Function) => handler },
};
const post = (route: any, body: unknown) => route.POST({ json: async () => body }, { params: Promise.resolve({ id: "FAKE-id" }) });

test("the back office is told a table is booked, and its confirmation reaches the service", async () => {
  const reservedFor = "2026-12-25T11:00:00.000Z";
  const received: any[] = [];
  const guarded = (input: any) => {
    received.push(input.allowReservationConflict);
    if (input.allowReservationConflict !== true) throw new BoardGameReservationConflictError(reservedFor);
    return { id: "FAKE-session" };
  };
  const cafe = { BoardGameReservationConflictError, locationOfBoardGameSession: async () => "FAKE-location",
    openBoardGameSession: async (_t: string, input: any) => guarded(input),
    moveBoardGameSeating: async (_t: string, _id: string, _table: string, input: any) => guarded(input),
    mergeBoardGameSeating: async (_t: string, _id: string, _table: string, input: any) => guarded(input) };
  const access = { canAccessBoardGameLocation: async () => true };
  const open = loadWithStubs("apps/web/app/api/bms/board-game/sessions/route.ts", { ...shared, "@/lib/bms/boardGameCafe": cafe, "../access": access });
  const session = loadWithStubs("apps/web/app/api/bms/board-game/sessions/[id]/route.ts", { ...shared, "@/lib/bms/boardGameCafe": cafe, "../../access": access });
  for (const [route, body] of [[open, {}], [session, { action: "move_seating" }], [session, { action: "merge_seating" }]] as const) {
    const refused = await post(route, body);
    assert.equal(refused.status, 409);
    assert.equal(refused.body.status, "RESERVATION_CONFLICT");
    assert.equal(refused.body.reservedFor, reservedFor);
    assert.equal((await post(route, { ...body, allowReservationConflict: true })).status, 200);
  }
  assert.deepEqual(received, [undefined, true, undefined, true, undefined, true]);
  cafe.openBoardGameSession = async () => { throw new Error("FAKE other refusal"); };
  assert.equal((await post(open, {})).status, 400, "any other refusal is unchanged");
});

test("the refund route explains an open deposit instead of failing", async () => {
  const payments = { OpenDepositRefundError, refundPayment: async (): Promise<boolean> => { throw new OpenDepositRefundError(); } };
  const route = loadWithStubs("apps/web/app/api/bms/payment/[id]/refund/route.ts", { ...shared, "@/lib/bms/payments": payments,
    "@/lib/bms/recordBranch": { canAccessRecordBranch: async () => true } });
  const refused = await post(route, {});
  assert.deepEqual([refused.status, refused.body.status], [409, "DEPOSIT_OPEN"]);
  assert.match(refused.body.error, /มัดจำ/);
  payments.refundPayment = async () => { throw new Error("FAKE fault"); };
  await assert.rejects(post(route, {}), /FAKE fault/, "a real fault still reaches the error log");
});

test("GraphQL gives the same explanation", async () => {
  class GraphQLError extends Error { constructor(message: string, readonly options: any) { super(message); } }
  const noop = async () => {};
  const { bmsPaymentsResolvers } = loadWithStubs("apps/web/graphql/bmsPayments.ts", {
    "@/lib/bms/payments": { OpenDepositRefundError, refundPayment: async () => { throw new OpenDepositRefundError(); } },
    "@/lib/bms/permissions": { requirePermission: noop }, "@/lib/bms/tenant": { getTenantId: () => "FAKE-tenant" },
    "./branchGuard": { assertBranchAccess: noop }, "@/lib/bms/audit": { audit: noop }, "@/lib/auth": { requireAuth: () => "FAKE-admin" },
    "graphql/error": { GraphQLError },
  });
  await assert.rejects(bmsPaymentsResolvers.Mutation.bmsRefundPayment(null, { id: "FAKE" }, {}),
    (error: any) => /มัดจำ/.test(error.message) && error.options.extensions.status === "DEPOSIT_OPEN");
});
