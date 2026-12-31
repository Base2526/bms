import { requireAuth } from "@/lib/auth";
import {
  deleteCommissionRule,
  getCommissionReport,
  listCommissionRules,
  upsertCommissionRule,
  type CommissionScope,
} from "@/lib/bms/commission";
import { allowedLocationIdsForUser, listLocationsForUser } from "@/lib/bms/locations";
import { commandStaffStockTransfer } from "@/lib/bms/staffStockTransfers";
import { myPermissions, requireBusinessModules, requirePermission } from "@/lib/bms/permissions";
import { getPosReturnAuditSummary, getPosReturnSummary } from "@/lib/bms/reports";
import { listRestaurantRequests, reviewRestaurantRequest } from "@/lib/bms/restaurantRequests";
import {
  applyStockCount,
  cancelStockCount,
  createStockCount,
  listStockCounts,
  recordCountItem,
  type StockCountStatus,
} from "@/lib/bms/stockCounts";
import {
  listStockTransfers,
  type StockTransferStatus,
} from "@/lib/bms/stockTransfers";
import { findStoreCredit, getStoreCreditOutstanding, issueStoreCredit } from "@/lib/bms/storeCredit";
import { getStoreProfile } from "@/lib/bms/storeProfile";
import { getTenantId } from "@/lib/bms/tenant";
import { scopedLocation } from "./bmsReports";
import { mobileGraphqlError } from "./mobileErrorContract";

export const bmsMobileOperationsTypeDefs = /* GraphQL */ `
  input BmsStockTransferLineInput {
    sku: String!
    size: String!
    qty: Int!
  }

  input BmsStockTransferReceiptLineInput {
    itemId: Int!
    qty: Int!
    damagedQty: Int
    reason: String
    note: String
  }

  input BmsStockTransferInput {
    idempotencyKey: String
    action: String!
    fromLocationId: ID
    toLocationId: ID
    items: [BmsStockTransferLineInput!]
    note: String
    transferId: ID
    received: [BmsStockTransferReceiptLineInput!]
    receivingNote: String
  }

  input BmsStockCountInput {
    action: String!
    idempotencyKey: String
    locationId: ID
    countId: ID
    sku: String
    size: String
    countedQty: Int
    note: String
  }

  input BmsCreateStockTransferInput {
    idempotencyKey: String
    fromLocationId: ID!
    toLocationId: ID!
    items: [BmsStockTransferLineInput!]!
    note: String
  }

  input BmsReceiveStockTransferInput {
    idempotencyKey: String
    transferId: ID!
    received: [BmsStockTransferReceiptLineInput!]
    receivingNote: String
  }

  input BmsCreateStockCountInput {
    idempotencyKey: String!
    locationId: ID!
    note: String
  }

  input BmsRecordStockCountItemInput {
    idempotencyKey: String
    countId: ID!
    sku: String!
    size: String!
    countedQty: Int!
    note: String
  }

  input BmsReviewRestaurantRequestInput {
    locationId: ID!
    id: ID!
    version: Int!
    action: String!
    quantities: [Int!]
    note: String!
    kitchenNote: String
    confirmed: Boolean!
  }

  input BmsIssueStoreCreditInput {
    amount: Float!
    confirmed: Boolean!
    customerId: ID
    code: String
    expiresAt: String
    note: String
    "Required retry key. The same exact request returns the same card, including a chosen code."
    idempotencyKey: String!
  }

  input BmsCommissionRuleInput {
    action: String
    id: Int
    scope: String
    ref: String
    percent: Float
    effectiveFrom: String
    note: String
  }

  type BmsMobileStockTransferItem {
    id: Int!
    sku: String!
    productName: String
    size: String!
    qty: Int!
    receivedQty: Int
    damagedQty: Int!
    missingQty: Int
    discrepancyReason: String
    discrepancyNote: String
  }

  type BmsMobileStockTransfer {
    id: ID!
    transferNo: String!
    fromLocationId: ID!
    fromLocationName: String
    toLocationId: ID!
    toLocationName: String
    status: String!
    note: String
    receivingNote: String
    createdByName: String
    sentAt: String
    receivedAt: String
    createdAt: String!
    items: [BmsMobileStockTransferItem!]!
  }

  type BmsMobileStockTransfersResult {
    transfers: [BmsMobileStockTransfer!]!
    locations: [BmsLocation!]!
  }

  type BmsMobileStockTransferActionResult {
    status: String!
    transferId: ID
    transferNo: String
    reason: String
    current: String
    sku: String
    size: String
    available: Float
    requested: Float
  }

  type BmsMobileStockCountItem {
    id: Int!
    sku: String!
    productName: String
    size: String!
    snapshotQty: Int!
    countedQty: Int!
    variance: Int!
    note: String
  }

  type BmsMobileStockCount {
    id: ID!
    countNo: String!
    locationId: ID!
    locationName: String
    status: String!
    note: String
    createdByName: String
    appliedAt: String
    createdAt: String!
    items: [BmsMobileStockCountItem!]!
    varianceUnits: Int!
  }

  type BmsMobileStockCountsResult {
    counts: [BmsMobileStockCount!]!
    locations: [BmsLocation!]!
  }

  type BmsMobileStockCountActionResult {
    status: String!
    countId: ID
    countNo: String
    reason: String
    current: String
    snapshotQty: Int
    variance: Int
    """
    Stock the kitchen already used for tables that have not paid; still part of the system figure.
    """
    openTableQty: Int
    """
    Another count moved this item after it was first entered here, so it is now compared with today's stock.
    """
    restartedAfterCount: String
    adjustedItems: Int
    varianceUnits: Int
    sku: String
    size: String
    reserved: Float
    wouldBe: Float
  }

  type BmsMobileRestaurantRequestItem {
    sku: String!
    name: String
    size: String!
    qty: Int!
    packCode: String
    unitName: String
    modifierCodes: [String!]
    modifierNames: [String!]
  }

  type BmsMobileRestaurantRequest {
    id: ID!
    locationId: ID!
    locationName: String!
    status: String!
    items: [BmsMobileRestaurantRequestItem!]!
    fulfillmentType: String!
    requestedAt: String
    note: String
    reviewNote: String
    agreedItems: [BmsMobileRestaurantRequestItem!]
    orderId: ID
    checkoutUrl: String
    version: Int!
    createdAt: String!
    customerName: String
    phone: String
  }

  type BmsMobileRestaurantRequestsResult {
    enabled: Boolean!
    requests: [BmsMobileRestaurantRequest!]!
  }

  type BmsMobileRestaurantRequestActionResult {
    status: String!
    orderId: ID
    checkoutUrl: String
    reason: String
    failure: BmsPosSaleResult
  }

  type BmsMobileStoreCredit {
    id: ID!
    code: String!
    customerId: ID
    customerName: String
    balance: Float!
    status: String!
    expiresAt: String
    note: String
    createdAt: String!
  }

  type BmsMobileStoreCreditOutstanding {
    activeCards: Int!
    outstandingAmount: Float!
    balanceMismatchCount: Int!
  }

  type BmsMobileStoreCreditResult {
    credit: BmsMobileStoreCredit
    outstanding: BmsMobileStoreCreditOutstanding
  }

  type BmsMobileStoreCreditActionResult {
    status: String!
    reason: String
    credit: BmsMobileStoreCredit
  }

  type BmsMobileCommissionRule {
    id: Int!
    scope: String!
    ref: String
    percent: Float!
    effectiveFrom: String!
    note: String
  }

  type BmsMobileCommissionRulesResult {
    rules: [BmsMobileCommissionRule!]!
  }

  type BmsMobileCommissionRow {
    staffId: ID!
    staffName: String!
    eligibleSales: Float!
    grossSales: Float!
    returnedSales: Float!
    commission: Float!
    billCount: Int!
  }

  type BmsMobileCommissionReport {
    from: String!
    to: String!
    rows: [BmsMobileCommissionRow!]!
    totalCommission: Float!
    noRulesConfigured: Boolean!
  }

  type BmsMobileCommissionReportResult {
    report: BmsMobileCommissionReport!
  }

  type BmsMobileCommissionRuleActionResult {
    status: String!
    id: Int
    reason: String
  }

  type BmsPosReturnReasonSummary {
    reasonCode: String
    reasonText: String
    count: Int!
  }

  type BmsPosRecentReturnSummary {
    id: ID!
    orderId: ID!
    refundAmount: Float!
    returnMode: String!
    sourceChannel: String!
    crossBranch: Boolean!
    saleLocationName: String
    returnLocationName: String
    settlementStatus: String!
    settledAmount: Float!
    pendingAmount: Float!
    note: String
    reasonCode: String
    reasonText: String
    createdAt: String!
    returnedBy: String
  }

  type BmsPosReturnSummaryResult {
    from: String!
    to: String!
    returnCount: Int!
    refundTotal: Float!
    settledTotal: Float!
    pendingTotal: Float!
    pendingCount: Int!
    topReasons: [BmsPosReturnReasonSummary!]!
    recent: [BmsPosRecentReturnSummary!]!
  }

  type BmsPosReturnCashierSummary {
    cashier: String!
    returnCount: Int!
    refundTotal: Float!
  }

  type BmsPosReturnAuditSummaryResult {
    from: String!
    to: String!
    noReceiptCount: Int!
    noReceiptTotal: Float!
    byCashier: [BmsPosReturnCashierSummary!]!
    approvalCandidateCount: Int!
    highValueReturnCount: Int!
    approvedCount: Int!
    missingApprovalCount: Int!
    anomalySignals: [String!]!
  }

  extend type Query {
    bmsStockTransfers(status: String): BmsMobileStockTransfersResult!
    bmsStockCounts(status: String): BmsMobileStockCountsResult!
    bmsMobileRestaurantRequests: BmsMobileRestaurantRequestsResult!
    bmsStoreCredit(code: String): BmsMobileStoreCreditResult!
    bmsCommissionRules: BmsMobileCommissionRulesResult!
    bmsCommissionReport(from: String!, to: String!): BmsMobileCommissionReportResult!
    bmsPosReturnSummary(from: String, to: String): BmsPosReturnSummaryResult!
    bmsPosReturnAuditSummary(from: String, to: String): BmsPosReturnAuditSummaryResult!
  }

  extend type Mutation {
    bmsCreateStockTransfer(input: BmsCreateStockTransferInput!): BmsMobileStockTransferActionResult!
    bmsSendStockTransfer(transferId: ID!, idempotencyKey: String): BmsMobileStockTransferActionResult!
    bmsReceiveStockTransfer(input: BmsReceiveStockTransferInput!): BmsMobileStockTransferActionResult!
    bmsCancelStockTransfer(transferId: ID!, idempotencyKey: String): BmsMobileStockTransferActionResult!
    bmsCreateStockCount(input: BmsCreateStockCountInput!): BmsMobileStockCountActionResult!
    bmsRecordStockCountItem(input: BmsRecordStockCountItemInput!): BmsMobileStockCountActionResult!
    bmsApplyStockCount(countId: ID!, idempotencyKey: String): BmsMobileStockCountActionResult!
    bmsCancelStockCount(countId: ID!, idempotencyKey: String): BmsMobileStockCountActionResult!
    bmsStockTransfer(input: BmsStockTransferInput!): BmsMobileStockTransferActionResult! @deprecated(reason: "Use the named stock-transfer mutations")
    bmsStockCount(input: BmsStockCountInput!): BmsMobileStockCountActionResult! @deprecated(reason: "Use the named stock-count mutations")
    bmsReviewRestaurantRequest(input: BmsReviewRestaurantRequestInput!): BmsMobileRestaurantRequestActionResult!
    bmsIssueStoreCredit(input: BmsIssueStoreCreditInput!): BmsMobileStoreCreditActionResult!
    bmsCommissionRule(input: BmsCommissionRuleInput!): BmsMobileCommissionRuleActionResult!
  }
`;

function inputRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw mobileGraphqlError("input ไม่ถูกต้อง", "BAD_USER_INPUT");
  }
  return value as Record<string, unknown>;
}

function normalizeRestaurantRequestAction(result: any) {
  if (result?.reason && typeof result.reason === "object") {
    return { ...result, reason: null, failure: result.reason };
  }
  return result;
}

function actorId(ctx: any): string {
  return String(requireAuth(ctx).author_id);
}

function isDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function uuidInput(value: unknown, message: string): string {
  const parsed = typeof value === "string" ? value.trim() : "";
  if (!UUID_RE.test(parsed)) {
    throw mobileGraphqlError(message, "BAD_USER_INPUT");
  }
  return parsed;
}

const TRANSFER_STATUSES: StockTransferStatus[] = ["DRAFT", "IN_TRANSIT", "RECEIVED", "CANCELLED"];
const COUNT_STATUSES: StockCountStatus[] = ["DRAFT", "APPLIED", "CANCELLED"];
const COMMISSION_SCOPES: CommissionScope[] = ["DEFAULT", "PRODUCT", "CATEGORY"];

export const bmsMobileOperationsResolvers = {
  Query: {
    async bmsStockTransfers(_parent: unknown, args: { status?: string | null }, ctx: any) {
      await requirePermission(ctx, "inventory.transfer");
      const tenantId = getTenantId(ctx);
      const status = TRANSFER_STATUSES.includes(args.status as StockTransferStatus)
        ? args.status as StockTransferStatus
        : null;
      const [transfers, locations] = await Promise.all([
        listStockTransfers(tenantId, status, 50, null, null, actorId(ctx)),
        listLocationsForUser(tenantId, actorId(ctx)),
      ]);
      return { transfers, locations };
    },

    async bmsStockCounts(_parent: unknown, args: { status?: string | null }, ctx: any) {
      const perms = await myPermissions(ctx);
      if (!perms.includes("inventory.count") && !perms.includes("inventory.count.apply")) {
        await requirePermission(ctx, "inventory.count");
      }
      const tenantId = getTenantId(ctx);
      const status = COUNT_STATUSES.includes(args.status as StockCountStatus)
        ? args.status as StockCountStatus
        : null;
      const allowedLocationIds = await allowedLocationIdsForUser(tenantId, actorId(ctx));
      const [counts, locations] = await Promise.all([
        listStockCounts(tenantId, status, 50, null, null, allowedLocationIds),
        listLocationsForUser(tenantId, actorId(ctx)),
      ]);
      return { counts, locations };
    },

    async bmsMobileRestaurantRequests(_parent: unknown, _args: unknown, ctx: any) {
      await requirePermission(ctx, "order.view");
      const tenantId = getTenantId(ctx);
      const enabled = (await getStoreProfile(tenantId)).businessArchetype === "restaurant";
      return {
        enabled,
        requests: enabled ? await listRestaurantRequests({ tenantId, actorUserId: actorId(ctx) }) : [],
      };
    },

    async bmsStoreCredit(_parent: unknown, args: { code?: string | null }, ctx: any) {
      await requirePermission(ctx, "storecredit.redeem");
      const tenantId = getTenantId(ctx);
      if (args.code?.trim()) return { credit: await findStoreCredit(tenantId, args.code) };
      return { outstanding: await getStoreCreditOutstanding(tenantId) };
    },

    async bmsCommissionRules(_parent: unknown, _args: unknown, ctx: any) {
      await requirePermission(ctx, "commission.view");
      return { rules: await listCommissionRules(getTenantId(ctx)) };
    },

    async bmsCommissionReport(_parent: unknown, args: { from: string; to: string }, ctx: any) {
      await requirePermission(ctx, "commission.view");
      if (!isDate(args.from) || !isDate(args.to) || args.from > args.to) {
        throw mobileGraphqlError("ช่วงวันที่ไม่ถูกต้อง", "BAD_USER_INPUT");
      }
      const tenantId = getTenantId(ctx);
      return { report: await getCommissionReport(tenantId, args.from, args.to, await allowedLocationIdsForUser(tenantId, actorId(ctx))) };
    },

    // The mobile summaries lack a branch argument. Reuse the report center's default
    // for one branch and its PICK_BRANCH response when an explicit selection is required.
    async bmsPosReturnSummary(_parent: unknown, args: { from?: string | null; to?: string | null }, ctx: any) {
      await requirePermission(ctx, "report.view");
      await requireBusinessModules(ctx, ["POS"], "report.view");
      return getPosReturnSummary(getTenantId(ctx), args.from ?? null, args.to ?? null, await scopedLocation(ctx, null));
    },

    async bmsPosReturnAuditSummary(_parent: unknown, args: { from?: string | null; to?: string | null }, ctx: any) {
      await requirePermission(ctx, "report.view");
      await requireBusinessModules(ctx, ["POS"], "report.view");
      return getPosReturnAuditSummary(getTenantId(ctx), args.from ?? null, args.to ?? null, await scopedLocation(ctx, null));
    },
  },

  Mutation: {
    async bmsStockTransfer(_parent: unknown, args: { input: unknown }, ctx: any) {
      await requirePermission(ctx, "inventory.transfer");
      return commandStaffStockTransfer(getTenantId(ctx), actorId(ctx), args.input);
    },

    async bmsStockCount(_parent: unknown, args: { input: unknown }, ctx: any) {
      const input = inputRecord(args.input);
      const action = String(input.action ?? "");
      await requirePermission(ctx, action === "apply" ? "inventory.count.apply" : "inventory.count");
      const tenantId = getTenantId(ctx);
      const actingUserId = actorId(ctx);
      const allowedLocationIds = await allowedLocationIdsForUser(tenantId, actingUserId);
      const idempotencyKey = typeof input.idempotencyKey === "string" ? input.idempotencyKey : null;
      if (action === "create") return createStockCount({
        tenantId,
        locationId: uuidInput(input.locationId, "สาขาไม่ถูกต้อง"),
        note: typeof input.note === "string" ? input.note : null,
        createdBy: actingUserId,
        idempotencyKey,
        allowedLocationIds,
      });
      const countId = uuidInput(input.countId, "countId ไม่ถูกต้อง");
      if (action === "item") return recordCountItem({
        tenantId,
        countId,
        sku: String(input.sku ?? ""),
        size: String(input.size ?? ""),
        countedQty: typeof input.countedQty === "number" ? input.countedQty : Number.NaN,
        note: typeof input.note === "string" ? input.note : null,
        actorUserId: actingUserId,
        idempotencyKey,
        allowedLocationIds,
      });
      if (action === "apply") return applyStockCount({ tenantId, countId, actorUserId: actingUserId, idempotencyKey, allowedLocationIds });
      if (action === "cancel") return cancelStockCount({ tenantId, countId, actorUserId: actingUserId, idempotencyKey, allowedLocationIds });
      throw mobileGraphqlError("action ไม่ถูกต้อง", "BAD_USER_INPUT");
    },

    async bmsReviewRestaurantRequest(_parent: unknown, args: { input: unknown }, ctx: any) {
      await requirePermission(ctx, "order.create");
      const input = inputRecord(args.input);
      return normalizeRestaurantRequestAction(await reviewRestaurantRequest({
        tenantId: getTenantId(ctx),
        actorUserId: actorId(ctx),
        locationId: uuidInput(input.locationId, "สาขาไม่ถูกต้อง"),
        id: uuidInput(input.id, "คำขอไม่ถูกต้อง"),
        version: input.version as any,
        action: input.action as any,
        quantities: input.quantities as any,
        note: typeof input.note === "string" ? input.note : "",
        kitchenNote: typeof input.kitchenNote === "string" ? input.kitchenNote : undefined,
        confirmed: input.confirmed === true,
      }));
    },

    async bmsIssueStoreCredit(_parent: unknown, args: { input: unknown }, ctx: any) {
      await requirePermission(ctx, "storecredit.issue");
      const input = inputRecord(args.input);
      if (input.confirmed !== true) throw mobileGraphqlError("ต้องยืนยันการออกเครดิตร้าน", "BAD_USER_INPUT");
      return issueStoreCredit({
        tenantId: getTenantId(ctx),
        amount: Number(input.amount ?? 0),
        customerId: typeof input.customerId === "string" && input.customerId.trim() ? input.customerId.trim() : null,
        code: typeof input.code === "string" ? input.code : null,
        expiresAt: typeof input.expiresAt === "string" ? input.expiresAt : null,
        note: typeof input.note === "string" ? input.note : null,
        issuedBy: actorId(ctx),
        idempotencyKey: typeof input.idempotencyKey === "string" ? input.idempotencyKey : null,
      });
    },

    async bmsCommissionRule(_parent: unknown, args: { input: unknown }, ctx: any) {
      await requirePermission(ctx, "commission.manage");
      const input = inputRecord(args.input);
      const tenantId = getTenantId(ctx);
      if (input.action === "delete") {
        const id = Number(input.id);
        if (!Number.isInteger(id)) throw mobileGraphqlError("id ไม่ถูกต้อง", "BAD_USER_INPUT");
        return { status: await deleteCommissionRule(tenantId, id) ? "DELETED" : "NOT_FOUND" };
      }
      const scope = String(input.scope ?? "").toUpperCase() as CommissionScope;
      if (!COMMISSION_SCOPES.includes(scope)) {
        throw mobileGraphqlError("scope ไม่ถูกต้อง", "BAD_USER_INPUT");
      }
      return upsertCommissionRule({
        tenantId,
        scope,
        ref: typeof input.ref === "string" ? input.ref : null,
        percent: Number(input.percent ?? 0),
        effectiveFrom: String(input.effectiveFrom ?? ""),
        note: typeof input.note === "string" ? input.note : null,
        createdBy: actorId(ctx),
      });
    },
  },
};

type CompatibilityResolver = (
  parent: unknown,
  args: Record<string, any>,
  ctx: any,
) => Promise<unknown>;

function namedMobileAction(
  resolver: CompatibilityResolver,
  action: string,
  parent: unknown,
  args: Record<string, any>,
  ctx: any,
) {
  return resolver(parent, { input: { ...(args.input ?? {}), action } }, ctx);
}

const compatibilityMutations = bmsMobileOperationsResolvers.Mutation as unknown as Record<string, CompatibilityResolver>;

Object.assign(bmsMobileOperationsResolvers.Mutation, {
    async bmsCreateStockTransfer(parent: unknown, args: Record<string, any>, ctx: any) {
      return namedMobileAction(compatibilityMutations.bmsStockTransfer, "create", parent, args, ctx);
    },
    async bmsSendStockTransfer(parent: unknown, args: Record<string, any>, ctx: any) {
      return namedMobileAction(compatibilityMutations.bmsStockTransfer, "send", parent, {
        input: { transferId: args.transferId, idempotencyKey: args.idempotencyKey },
      }, ctx);
    },
    async bmsReceiveStockTransfer(parent: unknown, args: Record<string, any>, ctx: any) {
      return namedMobileAction(compatibilityMutations.bmsStockTransfer, "receive", parent, args, ctx);
    },
    async bmsCancelStockTransfer(parent: unknown, args: Record<string, any>, ctx: any) {
      return namedMobileAction(compatibilityMutations.bmsStockTransfer, "cancel", parent, {
        input: { transferId: args.transferId, idempotencyKey: args.idempotencyKey },
      }, ctx);
    },
    async bmsCreateStockCount(parent: unknown, args: Record<string, any>, ctx: any) {
      return namedMobileAction(compatibilityMutations.bmsStockCount, "create", parent, args, ctx);
    },
    async bmsRecordStockCountItem(parent: unknown, args: Record<string, any>, ctx: any) {
      return namedMobileAction(compatibilityMutations.bmsStockCount, "item", parent, args, ctx);
    },
    async bmsApplyStockCount(parent: unknown, args: Record<string, any>, ctx: any) {
      return namedMobileAction(compatibilityMutations.bmsStockCount, "apply", parent, {
        input: { countId: args.countId, idempotencyKey: args.idempotencyKey },
      }, ctx);
    },
    async bmsCancelStockCount(parent: unknown, args: Record<string, any>, ctx: any) {
      return namedMobileAction(compatibilityMutations.bmsStockCount, "cancel", parent, {
        input: { countId: args.countId, idempotencyKey: args.idempotencyKey },
      }, ctx);
    },
});
