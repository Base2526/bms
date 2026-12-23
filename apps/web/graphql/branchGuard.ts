import { GraphQLError } from "graphql/error";
import { requireAuth } from "@/lib/auth";
import { allowedLocationIdsForUser } from "@/lib/bms/locations";
import { canAccessRecordBranch, type BranchRecord } from "@/lib/bms/recordBranch";
import { getTenantId } from "@/lib/bms/tenant";

const userId = (ctx: any) => String(requireAuth(ctx).author_id || "");

export const allowedBranches = (ctx: any) => allowedLocationIdsForUser(getTenantId(ctx), userId(ctx));

export const canAccessBranch = (ctx: any, record: BranchRecord) => canAccessRecordBranch(getTenantId(ctx), userId(ctx), record);

export async function assertBranchAccess(ctx: any, record: BranchRecord): Promise<void> {
  if (!(await canAccessBranch(ctx, record))) {
    throw new GraphQLError("ไม่มีสิทธิ์จัดการรายการของสาขานี้", {
      extensions: { code: "FORBIDDEN", http: { status: 403 } },
    });
  }
}
