import { gql } from "@apollo/client";

/** Existing permission-gated mutations used after an informed assistant proposal. */
export const WORK_ASSISTANT_CONFIRM_MUTATIONS: Record<
  string,
  { doc: any; vars: (args: any) => Record<string, unknown> }
> = {
  bmsConfirmPayment: {
    doc: gql`mutation($id: ID!) { bmsConfirmPayment(id: $id, confirmed: true) { status message } }`,
    vars: (args) => ({ id: args.id }),
  },
  bmsRejectPayment: {
    doc: gql`mutation($id: ID!, $note: String) { bmsRejectPayment(id: $id, note: $note) }`,
    vars: (args) => ({ id: args.id, note: args.note ?? null }),
  },
  bmsRefundPayment: {
    doc: gql`mutation($id: ID!) { bmsRefundPayment(id: $id) }`,
    vars: (args) => ({ id: args.id }),
  },
  bmsCancelOrder: {
    doc: gql`mutation($id: ID!) { bmsCancelOrder(id: $id, confirmed: true) }`,
    vars: (args) => ({ id: args.id }),
  },
  bmsReturnOrder: {
    doc: gql`mutation($id: ID!) { bmsReturnOrder(id: $id, confirmed: true) }`,
    vars: (args) => ({ id: args.id }),
  },
  bmsAdjustStock: {
    doc: gql`mutation($sku: String!, $size: String!, $locationId: ID!, $delta: Int!, $note: String) {
      bmsAdjustStock(sku: $sku, size: $size, locationId: $locationId, delta: $delta, note: $note) { __typename }
    }`,
    vars: (args) => ({
      sku: args.sku, size: args.size, locationId: args.locationId,
      delta: args.delta, note: args.note ?? null,
    }),
  },
  bmsMergeCustomers: {
    doc: gql`mutation($keepId: ID!, $mergeId: ID!, $review: BmsCustomerMergeReviewInput!) { bmsMergeCustomers(keepId: $keepId, mergeId: $mergeId, review: $review) }`,
    // Both assistant surfaces route this proposal through CustomerMergeReviewModal.
    vars: (args) => ({ keepId: args.keepId, mergeId: args.mergeId, review: args.review }),
  },
  bmsCancelPurchaseOrder: {
    doc: gql`mutation($id: ID!) { bmsCancelPurchaseOrder(id: $id) }`,
    vars: (args) => ({ id: args.id }),
  },
  bmsCreatePurchaseOrder: {
    doc: gql`mutation($requestId: String, $supplierId: ID, $supplierName: String, $note: String, $items: [BmsPurchaseItemInput!]!) {
      bmsCreatePurchaseOrder(requestId: $requestId, supplierId: $supplierId, supplierName: $supplierName, note: $note, items: $items) { status poId message }
    }`,
    vars: (args) => ({ requestId:args.requestId ?? null,supplierId:args.supplierId ?? null,supplierName:args.supplierName ?? null,
      note:args.note ?? null,items:Array.isArray(args.items) ? args.items : [] }),
  },
  bmsCreateStockTransfer: {
    doc: gql`mutation($input: BmsCreateStockTransferInput!) {
      bmsCreateStockTransfer(input: $input) { status transferId reason }
    }`,
    vars: (args) => ({ input:args.input }),
  },
  bmsCancelShipment: {
    doc: gql`mutation($id: ID!) { bmsCancelShipment(id: $id) }`,
    vars: (args) => ({ id: args.id }),
  },
  bmsSendMessage: {
    doc: gql`mutation($id: ID!, $body: String) { bmsSendMessage(id: $id, body: $body) { status delivered needsReview message } }`,
    vars: (args) => ({ id: args.id, body: args.body }),
  },
  bmsEmailReport: {
    doc: gql`mutation($fileId: Int!, $to: String!, $subject: String, $historyRequestId: ID) {
      bmsEmailReport(fileId: $fileId, to: $to, subject: $subject, historyRequestId: $historyRequestId) { fileId to reportType format }
    }`,
    vars: (args) => ({ fileId: args.fileId, to: args.to, subject: args.subject ?? null,
      historyRequestId: args.historyRequestId ?? null }),
  },
};

/** HTTP and GraphQL success can still carry a business rejection. */
export function confirmationSucceeded(mutation: string, result: unknown): boolean {
  if (mutation === "bmsCancelOrder" || mutation === "bmsReturnOrder" ||
      mutation === "bmsCancelPurchaseOrder" || mutation === "bmsCancelShipment" ||
      mutation === "bmsRejectPayment" || mutation === "bmsRefundPayment" ||
      mutation === "bmsMergeCustomers") return result === true;
  if (!result || typeof result !== "object") return false;
  const value = result as Record<string, unknown>;
  switch (mutation) {
    case "bmsConfirmPayment": return value.status === "CONFIRMED";
    case "bmsAdjustStock": return value.__typename === "BmsVariant";
    case "bmsCreateStockTransfer": return value.status === "CREATED" && Boolean(value.transferId);
    case "bmsCreatePurchaseOrder": return value.status === "CREATED" && Boolean(value.poId);
    case "bmsSendMessage": return value.status === "SENT" && value.delivered === true && value.needsReview === false;
    case "bmsEmailReport": return Number.isInteger(value.fileId);
    default: return false;
  }
}

export function formatProposalValue(value: unknown): string {
  if (value == null) return "—";
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}
