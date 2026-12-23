// Thin GraphQL adapter for Payroll & OT (10.174). Business rejections come back in
// `status`; permission failures are GraphQL FORBIDDEN errors.
import { requireAuth } from "@/lib/auth";
import { requirePermission } from "@/lib/bms/permissions";
import { getTenantId } from "@/lib/bms/tenant";
import {
  addPayrollHoliday, addPayrollRate, approvePayrollRuleSet, approvePayrollRun, computePayrollRun, confirmPayrollTimeEntry,
  createPayrollRuleSet, importRosterTimeEntries, payrollWorkspace, recordPayrollTimeEntry, removePayrollHoliday,
  voidPayrollRate, voidPayrollRun, voidPayrollTimeEntry,
} from "@/lib/bms/payroll";

const actor = (ctx: any) => String(requireAuth(ctx).author_id);
/** `{ status, ...data }` → `{ status, data }` so the schema stays one shape. */
const shaped = async (promise: Promise<{ status: string } & Record<string, unknown>>) => {
  const { status, ...data } = await promise;
  return { status, data: status === "OK" ? data : null };
};
const command = (perm: "payroll.manage" | "payroll.approve", run: (tenantId: string, actorId: string, input: any) => Promise<any>) =>
  async (_parent: unknown, args: { input: any }, ctx: any) => {
    await requirePermission(ctx, "payroll.view");
    await requirePermission(ctx, perm);
    return shaped(run(getTenantId(ctx), actor(ctx), args.input ?? {}));
  };

export const bmsPayrollResolvers = {
  Query: {
    async bmsPayrollWorkspace(_parent: unknown, args: { periodMonth: string; locationId?: string | null }, ctx: any) {
      await requirePermission(ctx, "payroll.view");
      return shaped(payrollWorkspace(getTenantId(ctx), actor(ctx), { periodMonth: args.periodMonth, locationId: args.locationId ?? null }));
    },
  },
  Mutation: {
    bmsCreatePayrollRuleSet: command("payroll.manage", createPayrollRuleSet),
    bmsApprovePayrollRuleSet: command("payroll.approve", approvePayrollRuleSet),
    bmsAddPayrollRate: command("payroll.manage", addPayrollRate),
    bmsVoidPayrollRate: command("payroll.manage", voidPayrollRate),
    bmsAddPayrollHoliday: command("payroll.manage", addPayrollHoliday),
    bmsRemovePayrollHoliday: command("payroll.manage", removePayrollHoliday),
    bmsRecordPayrollTimeEntry: command("payroll.manage", recordPayrollTimeEntry),
    bmsImportRosterTimeEntries: command("payroll.manage", importRosterTimeEntries),
    bmsConfirmPayrollTimeEntry: command("payroll.manage", confirmPayrollTimeEntry),
    bmsVoidPayrollTimeEntry: command("payroll.manage", voidPayrollTimeEntry),
    bmsComputePayrollRun: command("payroll.manage", computePayrollRun),
    bmsApprovePayrollRun: command("payroll.approve", approvePayrollRun),
    bmsVoidPayrollRun: command("payroll.approve", voidPayrollRun),
  },
};
