// =============================================================
// GraphQL resolvers — BMS Payment (admin panel)
// -------------------------------------------------------------
// บันทึกการชำระ / ยืนยัน / ปฏิเสธ / คืนเงิน / ตรวจสลิป (OCR-AI)
// ใช้ service เดียวกับ REST (lib/bms/payments) — ตรรกะไม่ซ้ำ
// permission enforce ทุก field + audit ทุก mutation ที่สำเร็จ
//   • confirmPayment → order PENDING → PAID (atomic ใน service)
//   • verifyPaymentSlip = AI "แนะนำ" เท่านั้น ไม่เปลี่ยนสถานะ
// =============================================================

import {
  DEPOSIT_OPEN_MESSAGE,
  OpenDepositRefundError,
  submitPayment,
  confirmPayment,
  rejectPayment,
  refundPayment,
  verifyPaymentSlip,
  listPayments,
  getPayment,
  type PaymentMethod,
} from "@/lib/bms/payments";
import { requirePermission } from "@/lib/bms/permissions";
import { getTenantId } from "@/lib/bms/tenant";
import { allowedBranches, assertBranchAccess, canAccessBranch } from "./branchGuard";
import { audit } from "@/lib/bms/audit";
import { requireAuth } from "@/lib/auth";
import { GraphQLError } from "graphql/error";

const toISO = (d: any) => (d instanceof Date ? d.toISOString() : d == null ? null : String(d));
// The payment service passes this actor into the loyalty ledger's UUID user column.
// An email/display label here rolls back confirmation for member orders.
const actorOf = (ctx: any) => String(requireAuth(ctx).author_id);

export const bmsPaymentsResolvers = {
  Query: {
    async bmsPayments(
      _p: unknown,
      args: { search?: string; orderId?: string; status?: string; limit?: number; offset?: number },
      ctx: any
    ) {
      await requirePermission(ctx, "payment.view");
      return listPayments(getTenantId(ctx), {
        search: args.search ?? null,
        orderId: args.orderId ?? null,
        status: args.status ?? null,
        limit: args.limit ?? 50,
        offset: args.offset ?? 0,
        allowedLocationIds: await allowedBranches(ctx),
      });
    },

    async bmsPayment(_p: unknown, args: { id: string }, ctx: any) {
      await requirePermission(ctx, "payment.view");
      if (!(await canAccessBranch(ctx, { paymentId: args.id }))) return null;
      return getPayment(getTenantId(ctx), args.id);
    },
  },

  Mutation: {
    async bmsSubmitPayment(
      _p: unknown,
      args: {
        orderId: string; method: PaymentMethod; amount?: number;
        slipUrl?: string; slipRef?: string; note?: string;
      },
      ctx: any
    ) {
      await requirePermission(ctx, "payment.submit");
      await assertBranchAccess(ctx, { orderId: args.orderId });
      const res = await submitPayment({
        tenantId: getTenantId(ctx),
        orderId: args.orderId,
        method: args.method,
        amount: args.amount ?? null,
        slipUrl: args.slipUrl ?? null,
        slipRef: args.slipRef ?? null,
        note: args.note ?? null,
        actor: actorOf(ctx),
        actorUserId: actorOf(ctx),
      });
      if (res.status === "SUBMITTED") {
        return { status: "SUBMITTED", paymentId: res.paymentId, message: "บันทึกการชำระแล้ว (รอยืนยัน)" };
      }
      const msg: Record<string, string> = {
        ORDER_NOT_FOUND: "ไม่พบออร์เดอร์",
        INVALID_ORDER_STATE: "รับชำระได้เฉพาะออร์เดอร์ PENDING",
        DEPOSIT_OPEN: DEPOSIT_OPEN_MESSAGE,
        BAD_METHOD: "วิธีชำระเงินไม่ถูกต้อง",
      };
      return { status: res.status, paymentId: null, message: msg[res.status] ?? "ทำรายการไม่ได้" };
    },

    async bmsConfirmPayment(_p: unknown, args: { id: string; confirmed: boolean }, ctx: any) {
      await requirePermission(ctx, "payment.confirm");
      if (args.confirmed !== true) {
        throw new GraphQLError("ต้องยืนยันการรับชำระ", { extensions: { code: "BAD_USER_INPUT" } });
      }
      await assertBranchAccess(ctx, { paymentId: args.id });
      const res = await confirmPayment(getTenantId(ctx), args.id, actorOf(ctx));
      if (res.status === "CONFIRMED") {
        return { status: "CONFIRMED", paymentId: args.id, message: res.orderPaid ? "ยืนยันแล้ว · ออร์เดอร์เป็น PAID" : "ยืนยันการชำระแล้ว" };
      }
      const msg: Record<string, string> = {
        NOT_FOUND: "ไม่พบรายการชำระ",
        INVALID_STATE: "สถานะไม่อนุญาตให้ยืนยัน",
        INVALID_ORDER_STATE: "สถานะออร์เดอร์ขัดแย้งกับการยืนยันชำระ กรุณาตรวจออร์เดอร์ก่อน",
        DEPOSIT_OPEN: DEPOSIT_OPEN_MESSAGE,
        INVALID_AMOUNT: "ยอดชำระไม่ตรงกับยอดที่ต้องเก็บ",
      };
      return { status: res.status, paymentId: args.id, message: msg[res.status] ?? "ยืนยันไม่ได้" };
    },

    async bmsRejectPayment(_p: unknown, args: { id: string; note?: string }, ctx: any) {
      await requirePermission(ctx, "payment.confirm");
      await assertBranchAccess(ctx, { paymentId: args.id });
      const ok = await rejectPayment(getTenantId(ctx), args.id, args.note ?? null, actorOf(ctx));
      return ok;
    },

    async bmsRefundPayment(_p: unknown, args: { id: string }, ctx: any) {
      await requirePermission(ctx, "payment.refund");
      await assertBranchAccess(ctx, { paymentId: args.id });
      try {
        return await refundPayment(getTenantId(ctx), args.id, actorOf(ctx));
      } catch (error) {
        if (error instanceof OpenDepositRefundError)
          throw new GraphQLError(error.message, { extensions: { code: "CONFLICT", status: "DEPOSIT_OPEN" } });
        throw error;
      }
    },

    async bmsVerifyPaymentSlip(_p: unknown, args: { id: string }, ctx: any) {
      await requirePermission(ctx, "payment.confirm");
      await assertBranchAccess(ctx, { paymentId: args.id });
      const res = await verifyPaymentSlip(getTenantId(ctx), args.id, actorOf(ctx));
      if (!res) return null;
      return res;
    },
  },

  // field resolvers — normalize snake_case + numeric/JSON
  BmsPayment: {
    orderId: (p: any) => p.order_id,
    targetType: (p: any) => p.payable_type ?? "ORDER",
    reservationId: (p: any) => p.board_game_reservation_id ?? null,
    memberPassId: (p: any) => p.board_game_member_pass_id ?? null,
    reservationDepositStatus: (p: any) => p.reservation_deposit_status ?? null,
    sourcePaymentId: (p: any) => p.source_payment_id ?? null,
    slipUrl: (p: any) => p.slip_url ?? null,
    slipRef: (p: any) => p.slip_ref ?? null,
    verifiedBy: (p: any) => p.verified_by ?? null,
    confirmedAt: (p: any) => toISO(p.confirmed_at),
    rejectedAt: (p: any) => toISO(p.rejected_at),
    refundedAt: (p: any) => toISO(p.refunded_at),
    amount: (p: any) => Number(p.amount),
    completedRefundAmount: (p: any) => Number(p.completed_refund_amount ?? 0),
    pendingRefundAmount: (p: any) => Number(p.pending_refund_amount ?? 0),
    netAmount: (p: any) => {
      const amount = Number(p.amount ?? 0);
      const completed = Number(p.completed_refund_amount ?? 0);
      return Math.max(0, Math.round((amount - completed) * 100) / 100);
    },
    verifyResult: (p: any) =>
      p.verify_result == null ? null : typeof p.verify_result === "string" ? p.verify_result : JSON.stringify(p.verify_result),
    createdAt: (p: any) => toISO(p.created_at),
    updatedAt: (p: any) => toISO(p.updated_at),
  },
};
