import { mobileGraphqlError } from "./mobileErrorContract";

import {
  AR_RECEIPT_METHODS,
  getArAccountByCustomer,
  getArShiftSummary,
  listArInvoices,
  recordArReceipt,
  type ArReceiptMethod,
} from "@/lib/bms/ar";
import { previewCouponForCustomer } from "@/lib/bms/coupons";
import {
  addToDeposit,
  closeDeposit,
  listDepositCandidateOrders,
  listDeposits,
  searchDeposits,
  takeDeposit,
} from "@/lib/bms/deposits";
import {
  listKitchenTickets,
  updateKitchenTicketStatus,
  updateKitchenTicketsStatus,
} from "@/lib/bms/kitchen";
import { getKitchenStationSlaMap } from "@/lib/bms/kitchenSla";
import { listKitchenStations } from "@/lib/bms/kitchenStations";
import { getLocation, listLocations } from "@/lib/bms/locations";
import {
  BOARD_GAME_POS_ACTIONS,
  loadBoardGamePosCheckout,
  loadBoardGamePosServiceCalls,
  loadBoardGamePosSession,
  loadBoardGamePosWorkspace,
  runBoardGamePosMutation,
  type BoardGamePosAction,
  type BoardGamePosScope,
} from "@/lib/bms/boardGamePosOperations";
import {
  evaluatePointsEarn,
  enrollMember,
  getLoyaltySettings,
  previewMemberDiscount,
  searchMembers,
  toPosMemberSummary,
} from "@/lib/bms/membership";
import {
  getLatestPosSale,
  getOpenPosShift,
  getPosShiftReport,
  getPosShiftReturnSummary,
  getPosVariantAvailable,
  isPosVariantSelectionRequiredError,
  isPosVariantStockTracked,
  listPosVariantChoices,
  blindReturnPosSale,
  cancelRestaurantOrderLines,
  cashierHasPermission,
  closePosShift,
  completePosRefundAllocation,
  deleteParkedSale,
  isPosOrderOwnedByDevice,
  listCashMovements,
  listNoSales,
  listParkedSales,
  listPosApprovers,
  listPosCashiers,
  listPosKitchenOperators,
  listPosPurchaseReceivers,
  listPosShiftHistory,
  listRecentPosSales,
  openPosShift,
  parkSale,
  partiallyReturnPosSale,
  previewBoardGamePosPricing,
  previewRestaurantPosPricing,
  recordCashMovement,
  recordNoSale,
  recordPosSale,
  recoverPosSaleByIdempotencyKey,
  requestPosPharmacyReview,
  resumeParkedSale,
  returnPosSale,
  resolvePosScan,
  settleDepositSale,
  verifyCashierPin,
  voidPosSale,
} from "@/lib/bms/pos";
import {
  decoratePosSale,
  parsePosExtraLines,
  drawerAmountInput,
  parsePosPayments,
  parsePosSaleLines,
  parsePosReturnLines,
  normalizePosSearchQuery,
  isPosUuid,
} from "@/lib/bms/posRouteHelpers";
import { parsePosOpenItems } from "@/lib/bms/posOpenItems";
import { parsePosReturnOrderItemId } from "@/lib/bms/posReturnReplay";
import {
  createPosExpense,
  fundPosPettyCash,
  getPosPettyCashWallet,
  listPosExpenses,
  POS_EXPENSE_CATEGORIES,
  settlePosExpense,
  type PosExpenseCategory,
  type PosExpenseFundingSource,
  type PosExpenseKind,
  type PosPettyCashFundingSource,
} from "@/lib/bms/posExpenses";
import { PAYMENT_METHODS, type PaymentMethod } from "@/lib/bms/payments";
import {
  listPrimaryProductImages,
  listSellableProducts,
} from "@/lib/bms/products";
import {
  getPurchaseOrder,
  listReceivablePurchaseOrders,
  receivePurchaseOrder,
  type ReceiveInput,
} from "@/lib/bms/purchase";
import { sendReceipt } from "@/lib/bms/receiptDelivery";
import {
  acceptIncomingRestaurantOrder,
  getRestaurantOrderingConfig,
  listIncomingRestaurantOrders,
  listPendingRestaurantRefunds,
  setRestaurantOrderingPaused,
} from "@/lib/bms/restaurantOrdering";
import {
  acceptRestaurantQrSubmission,
  addRestaurantCheckItem,
  cancelRestaurantCheck,
  createDefaultRestaurantFloor,
  dropKitchenCancelledLineInTx,
  getRestaurantCheck,
  listRestaurantFloor,
  listRestaurantMenu,
  mergeRestaurantChecks,
  moveRestaurantCheck,
  openRestaurantCheck,
  removeRestaurantCheckItem,
  sendRestaurantKitchenRound,
  settleRestaurantCheck,
  setRestaurantCheckGuestCount,
  splitRestaurantCheck,
} from "@/lib/bms/restaurantPos";
import {
  listRestaurantQrSubmissions,
  rejectRestaurantQrSubmission,
} from "@/lib/bms/restaurantQrOrdering";
import {
  listRestaurantKioskSubmissions,
  previewRestaurantKioskSubmission,
  rejectRestaurantKioskSubmission,
  restaurantKioskState,
} from "@/lib/bms/restaurantKiosk";
import { acceptRestaurantKioskSubmission } from "@/lib/bms/restaurantPos";
import {
  listRestaurantRequests,
  reviewRestaurantRequest,
} from "@/lib/bms/restaurantRequests";
import {
  listRestaurantServiceCalls,
  updateRestaurantServiceCall,
} from "@/lib/bms/restaurantServiceCalls";
import {
  addRestaurantWaitlistEntry,
  callRestaurantWaitlistEntry,
  closeRestaurantWaitlistEntry,
  listRestaurantWaitlist,
  seatRestaurantWaitlistEntry,
} from "@/lib/bms/restaurantWaitlist";
import {
  issuePickupQueueAfterSale,
  issuePickupQueueNumber,
  listPickupQueue,
  PICKUP_QUEUE_ACTIONS,
  PickupQueueError,
  updatePickupQueueEntry,
  type PickupQueueAction,
} from "@/lib/bms/pickupQueue";
import { setMenuTemporarilyUnavailable } from "@/lib/bms/menuAvailability";
import { findStoreCredit } from "@/lib/bms/storeCredit";
import { getStoreProfile } from "@/lib/bms/storeProfile";
import { getTenantName } from "@/lib/bms/platform";
import { configuredPosPaymentQr } from "@/lib/bms/paymentConfiguration";
import { getBranchStockOverview, searchBranchStock } from "@/lib/bms/stock";
import {
  applyStockCount,
  cancelStockCount,
  createStockCount,
  getStockCount,
  listStockCounts,
  recordCountItem,
} from "@/lib/bms/stockCounts";
import {
  cancelStockTransfer,
  createStockTransfer,
  getStockTransfer,
  listStockTransfers,
  receiveStockTransfer,
  sendStockTransfer,
} from "@/lib/bms/stockTransfers";
import { getVatSettings } from "@/lib/bms/taxDocuments";

import {
  badPosInput,
  requireOpenPosShift,
  requirePosCashier,
  requirePosCashierAtBranch,
  requirePosDevice,
  requirePosPermissionForActor,
  requirePosSecondPerson,
  verifyOptionalPosPerson,
  type PosCashierCredentials,
} from "./posDeviceAuth";

export const bmsPosDeviceTypeDefs = /* GraphQL */ `
  input BmsPosCredentialsInput {
    cashierUserId: ID!
    pin: String!
  }

  input BmsPosSaleLineInput {
    sku: String!
    size: String!
    packQty: Int!
    packCode: String
    unitName: String
    baseQty: Float
    packPrice: Float
    serials: [String!]
    modifierCodes: [String!]
    scaleBarcode: String
  }

  input BmsPosPaymentInput {
    method: String!
    amount: Float!
    cashTendered: Float
    ref: String
  }

  input BmsPosExtraLineInput {
    label: String!
    qty: Float
    unitAmount: Float!
  }

  input BmsPosOpenItemInput {
    label: String!
    qty: Int!
    unitAmount: Float!
    vatCategory: String!
  }

  input BmsPosReturnLineInput {
    orderItemId: ID!
    packQty: Int!
  }

  input BmsPosBlindReturnLineInput {
    sku: String!
    size: String!
    qty: Int!
    unitRefund: Float!
  }

  input BmsPosReceivePurchaseLineInput {
    sku: String!
    size: String!
    qty: Int!
    supplierQty: Int
    lotNo: String
    expiryDate: String
  }

  input BmsPosDepositSerialLineInput {
    sku: String!
    size: String!
    serials: [String!]!
  }

  input BmsPosRestaurantCancelLineInput {
    orderItemId: ID!
    packQty: Int!
    cause: String!
  }

  input BmsPosMemberPreviewInput {
    subtotal: Float!
    customerId: ID
    pointsToRedeem: Float
    couponCode: String
    manualDiscount: Float
    boardGameBillingGroupId: ID
    restaurantCheckId: ID
    lines: [BmsPosSaleLineInput!]
    extraLines: [BmsPosExtraLineInput!]
  }

  input BmsPosSaleInput {
    cashierUserId: ID!
    pin: String!
    idempotencyKey: String!
    offlineTenderedAt: String
    mode: String
    lines: [BmsPosSaleLineInput!]!
    openItems: [BmsPosOpenItemInput!]
    boardGameBillingGroupId: ID
    payments: [BmsPosPaymentInput!]!
    couponCode: String
    depositCustomerNote: String
    depositDueAt: String
    customerId: ID
    pointsToRedeem: Float
    extraLines: [BmsPosExtraLineInput!]
    manualDiscount: Float
    discountReason: String
    discountApproverUserId: ID
    discountApproverPin: String
    creditApproverUserId: ID
    creditApproverPin: String
    pharmacistAuthorizerUserId: ID
    pharmacistAuthorizerPin: String
    pharmacistAuthorizationNote: String
    pharmacyApprovedAssessmentId: ID
    pharmacyReviewAssessmentId: ID
    "Ask for a pickup queue number (10.111) after the sale commits. Branch policy may also enable it."
    pickupQueue: Boolean
  }

  input BmsPosSaleRecoveryInput {
    cashierUserId: ID!
    pin: String!
    idempotencyKey: String!
  }

  input BmsPosShiftInput {
    cashierUserId: ID!
    pin: String!
    userId: ID
    action: String!
    openingFloat: Float
    countedCash: Float
    note: String
  }

  input BmsPosParkInput {
    cashierUserId: ID!
    action: String
    label: String
    cart: JSON
    itemCount: Int
    subtotalHint: Float
    parkedId: ID
  }

  input BmsPosReturnInput {
    cashierUserId: ID!
    pin: String!
    orderId: ID!
    mode: String!
    note: String!
    idempotencyKey: String!
    preferredRefundMethod: String
    approvalUserId: ID
    approvalPin: String
    lines: [BmsPosReturnLineInput!]
  }

  input BmsPosBlindReturnInput {
    cashierUserId: ID!
    pin: String!
    approverUserId: ID!
    approverPin: String!
    reason: String!
    customerId: ID
    customerNote: String
    lines: [BmsPosBlindReturnLineInput!]!
    idempotencyKey: String!
  }

  input BmsPosVoidInput {
    cashierUserId: ID!
    pin: String!
    approverUserId: ID!
    approverPin: String!
    orderId: ID!
    reason: String!
    idempotencyKey: String!
  }

  input BmsPosCompleteRefundInput {
    cashierUserId: ID!
    pin: String!
    userId: ID
    allocationId: ID!
    externalRef: String
  }

  input BmsPosCashMovementInput {
    cashierUserId: ID!
    pin: String!
    direction: String!
    amount: Float!
    reason: String!
    approverUserId: ID
    approverPin: String
    idempotencyKey: String!
  }

  input BmsPosNoSaleInput {
    cashierUserId: ID!
    pin: String!
    reason: String!
  }

  input BmsPosEnrollMemberInput {
    cashierUserId: ID!
    pin: String!
    phone: String!
    name: String
  }

  input BmsPosCollectArInput {
    cashierUserId: ID!
    pin: String!
    accountId: ID!
    amount: Float!
    method: String!
    reference: String
    note: String
    idempotencyKey: String!
  }

  input BmsPosReceivePurchaseInput {
    cashierUserId: ID!
    pin: String!
    poId: ID!
    items: [BmsPosReceivePurchaseLineInput!]!
    idempotencyKey: String!
  }

  input BmsPosSendReceiptInput {
    cashierUserId: ID!
    pin: String!
    orderId: ID!
    channel: String!
    to: String
  }

  input BmsPosDepositInput {
    cashierUserId: ID!
    pin: String!
    action: String!
    orderId: ID!
    amount: Float
    method: String
    idempotencyKey: String
    customerNote: String
    dueAt: String
    payments: [BmsPosPaymentInput!]
    lines: [BmsPosDepositSerialLineInput!]
    outcome: String
    reason: String
    "For action close with outcome CANCELLED: DRAWER (default) records the cash part as cash out of this shift, OTHER does not."
    cashRefundFrom: String
  }

  input BmsPosExpenseInput {
    cashierUserId: ID!
    pin: String!
    action: String!
    idempotencyKey: String!
    source: String
    amount: Float
    reason: String
    evidenceRef: String
    fundingSource: String
    approverUserId: ID
    approverPin: String
    kind: String
    category: String
    description: String
    payee: String
    receiptRef: String
    expenseId: ID
    actualAmount: Float
  }

  input BmsPosRequestPharmacyReviewInput {
    cashierUserId: ID!
    pin: String!
    idempotencyKey: String!
    customerId: ID
    label: String
    lines: [BmsPosSaleLineInput!]!
    parkedCart: JSON
    itemCount: Int
    subtotalHint: Float
  }

  input BmsPosKitchenTicketStatusInput {
    cashierUserId: ID!
    pin: String!
    userId: ID
    ticketId: ID!
    status: String!
  }

  input BmsPosKitchenTicketsStatusInput {
    cashierUserId: ID!
    pin: String!
    userId: ID
    ticketIds: [ID!]!
    status: String!
  }

  input BmsPosRestaurantFloorSetupInput {
    cashierUserId: ID!
    pin: String!
    tableCount: Int
  }

  input BmsPosRestaurantMenuAvailabilityInput {
    cashierUserId: ID!
    pin: String!
    productSku: String!
    unavailable: Boolean!
    reason: String
  }

  input BmsPosRestaurantOpenCheckInput {
    cashierUserId: ID!
    pin: String!
    tableId: ID
    serviceMode: String
    guestCount: Int
    note: String
  }

  input BmsPosRestaurantCheckActionInput {
    cashierUserId: ID!
    pin: String!
    action: String!
    sku: String
    size: String
    packCode: String
    packQty: Int
    modifierCodes: [String!]
    kitchenNote: String
    itemId: ID
    guestCount: Int
    targetTableId: ID
    itemIds: [ID!]
    targetCheckId: ID
    reason: String
    approverUserId: ID
    approverPin: String
    customerId: ID
    couponCode: String
    pointsToRedeem: Float
    manualDiscount: Float
    discountReason: String
    discountApproverUserId: ID
    discountApproverPin: String
    payments: [BmsPosPaymentInput!]
    "Settle only: ask for a pickup number for a take-away check (10.111); branch policy may also enable it."
    pickupQueue: Boolean
  }

  input BmsPosRestaurantIncomingActionInput {
    cashierUserId: ID!
    pin: String!
    action: String!
    orderId: ID
    paused: Boolean
    idempotencyKey: String
    lines: [BmsPosRestaurantCancelLineInput!]
    managerUserId: ID
    managerPin: String
    note: String
  }

  input BmsPosRestaurantQrOrderActionInput {
    cashierUserId: ID!
    pin: String!
    action: String!
    submissionId: ID!
    reason: String
  }

  input BmsPosRestaurantKioskPreviewInput {
    cashierUserId: ID!
    pin: String!
    submissionId: ID!
    checkId: ID
  }

  input BmsPosRestaurantKioskAcceptInput {
    cashierUserId: ID!
    pin: String!
    submissionId: ID!
    checkId: ID
    quoteFingerprint: String
    confirmedPriceChange: Boolean
    confirmedTable: Boolean
    expectedCheckVersion: Int
    expectedTableId: ID
    expectedCheckOpenedAt: String
  }

  input BmsPosRestaurantKioskRejectInput {
    cashierUserId: ID!
    pin: String!
    submissionId: ID!
    reason: String!
  }

  input BmsPosRestaurantRequestActionInput {
    cashierUserId: ID!
    pin: String!
    action: String!
    id: ID
    version: Int
    quantities: [Int!]
    note: String
    kitchenNote: String
    confirmed: Boolean
  }

  input BmsPosRestaurantServiceCallActionInput {
    cashierUserId: ID!
    pin: String!
    action: String!
    callId: ID!
  }

  input BmsPosRestaurantWaitlistActionInput {
    cashierUserId: ID!
    pin: String!
    action: String!
    kind: String
    partySize: Int
    guestName: String
    guestPhone: String
    note: String
    preferredTableId: ID
    reservedFor: String
    entryId: ID
    reason: String
    tableId: ID
  }

  input BmsPosRestaurantAddCheckItemInput {
    cashierUserId: ID!
    pin: String!
    sku: String!
    size: String
    packCode: String
    packQty: Int!
    modifierCodes: [String!]
    kitchenNote: String
  }

  input BmsPosRestaurantCheckCredentialsInput {
    cashierUserId: ID!
    pin: String!
  }

  input BmsPosRestaurantSetGuestCountInput {
    cashierUserId: ID!
    pin: String!
    guestCount: Int!
  }

  input BmsPosRestaurantMoveCheckInput {
    cashierUserId: ID!
    pin: String!
    targetTableId: ID!
  }

  input BmsPosRestaurantSplitCheckInput {
    cashierUserId: ID!
    pin: String!
    itemIds: [ID!]!
    guestCount: Int
  }

  input BmsPosRestaurantMergeChecksInput {
    cashierUserId: ID!
    pin: String!
    targetCheckId: ID!
  }

  input BmsPosRestaurantCancelCheckInput {
    cashierUserId: ID!
    pin: String!
    reason: String!
    approverUserId: ID
    approverPin: String
  }

  input BmsPosRestaurantSettleCheckInput {
    cashierUserId: ID!
    pin: String!
    customerId: ID
    couponCode: String
    pointsToRedeem: Float
    manualDiscount: Float
    discountReason: String
    discountApproverUserId: ID
    discountApproverPin: String
    payments: [BmsPosPaymentInput!]!
    "Ask for a pickup number for a take-away check (10.111); branch policy may also enable it and dine-in checks never get one."
    pickupQueue: Boolean
  }

  input BmsPosRestaurantAcceptIncomingOrderInput {
    cashierUserId: ID!
    pin: String!
    orderId: ID!
  }

  input BmsPosRestaurantSetOrderingPausedInput {
    cashierUserId: ID!
    pin: String!
    paused: Boolean!
  }

  input BmsPosRestaurantCancelOrderLinesInput {
    cashierUserId: ID!
    pin: String!
    orderId: ID!
    idempotencyKey: String!
    lines: [BmsPosRestaurantCancelLineInput!]!
    managerUserId: ID
    managerPin: String
    note: String
  }

  input BmsPosRestaurantQrSubmissionInput {
    cashierUserId: ID!
    pin: String!
    submissionId: ID!
  }

  input BmsPosRestaurantRejectQrSubmissionInput {
    cashierUserId: ID!
    pin: String!
    submissionId: ID!
    reason: String
  }

  input BmsPosRestaurantRequestDecisionInput {
    cashierUserId: ID!
    pin: String!
    id: ID!
    version: Int!
    quantities: [Int!]
    note: String!
    kitchenNote: String
    confirmed: Boolean!
  }

  input BmsPosRestaurantServiceCallInput {
    cashierUserId: ID!
    pin: String!
    callId: ID!
  }

  input BmsPosRestaurantAddWaitlistInput {
    cashierUserId: ID!
    pin: String!
    kind: String!
    partySize: Int!
    guestName: String
    guestPhone: String
    note: String
    preferredTableId: ID
    reservedFor: String
  }

  input BmsPosRestaurantWaitlistEntryInput {
    cashierUserId: ID!
    pin: String!
    entryId: ID!
  }

  input BmsPosRestaurantCloseWaitlistInput {
    cashierUserId: ID!
    pin: String!
    entryId: ID!
    reason: String
  }

  input BmsPosRestaurantSeatWaitlistInput {
    cashierUserId: ID!
    pin: String!
    entryId: ID!
    tableId: ID!
  }

  type BmsPosDeviceScanner {
    mode: String!
    prefixKey: String!
    suffixKey: String!
    maxGapMs: Int!
  }

  type BmsPosDeviceSummary {
    id: ID!
    code: String!
    name: String
    registeredPosNo: String
    scanner: BmsPosDeviceScanner!
  }

  type BmsPosLocationSummary {
    id: ID!
    name: String!
    branchCode: String!
    vatCode: String
    pharmacistName: String
    pickupQueue: BmsLocationPickupQueueSettings!
  }

  type BmsPosShiftReturnSummary {
    returnCount: Int!
    returnTotal: Float!
    settledTotal: Float!
    pendingTotal: Float!
    pendingCount: Int!
  }

  type BmsPosApprover {
    id: ID!
    name: String
    email: String
    role: String
    isPharmacist: Boolean!
    hasPin: Boolean!
    posOnly: Boolean!
    approvals: [String!]!
  }

  type BmsPosStoreReceiptSettings {
    name: String
    businessHours: String
    website: String
    taxId: String
    receiptLanguageMode: String!
    address: String
    phone: String
    logoUrl: String
    customerDisplayBackgroundUrl: String
    customerDisplayPromoSlides: [String!]!
    customerDisplayPromoIntervalSeconds: Int!
    paymentQr: BmsPosPaymentQr
  }

  type BmsPosPaymentQr {
    payload: String!
    accountName: String
    promptpayId: String
  }

  type BmsPosVatSettings {
    registered: Boolean!
    priceIncludesVat: Boolean!
    rate: Float!
    calendarEra: String!
    cashRounding: String!
  }

  type BmsPosSessionResult {
    device: BmsPosDeviceSummary!
    location: BmsPosLocationSummary
    shift: BmsPosShift
    shiftReturnSummary: BmsPosShiftReturnSummary!
    cashiers: [BmsPosCashier!]!
    purchaseReceivers: [BmsPosCashier!]!
    approvers: [BmsPosApprover!]!
    kitchenOperators: [BmsPosCashier!]!
    store: BmsPosStoreReceiptSettings!
    surface: String!
    businessArchetype: String
    vat: BmsPosVatSettings!
  }

  type BmsPosAvailableSize {
    size: String!
    available: Float!
    price: Float
  }

  type BmsPosCatalogItem {
    sku: String!
    name: String!
    price: Float!
    availableTotal: Float!
    availability: String!
    availableSizes: [BmsPosAvailableSize!]!
    imageUrl: String
  }

  type BmsPosCatalogSearchResult {
    items: [BmsPosCatalogItem!]!
  }

  type BmsPosPriceTier {
    minQty: Int!
    scope: String
    size: String
    unitPrice: Float
    discountPct: Float
  }

  type BmsPosPromotion {
    id: ID
    buySku: String
    buySize: String
    giftSku: String
    giftSize: String
    kind: String!
    buyQty: Int!
    getQty: Int
    bundlePrice: Float
  }

  type BmsPosModifier {
    code: String!
    name: String!
    priceDelta: Float!
    groupCode: String!
    groupName: String!
    selectionType: String!
    minSelect: Int!
    maxSelect: Int
    defaultSelected: Boolean!
  }

  type BmsPosPackOption {
    code: String!
    unitName: String!
    baseQty: Float!
    price: Float!
  }

  type BmsPosScanResult {
    barcode: String
    sku: String!
    productName: String!
    receiptName: String!
    size: String!
    packCode: String!
    unitName: String!
    baseQty: Float!
    packPrice: Float!
    basePrice: Float!
    priceTiers: [BmsPosPriceTier!]!
    serialTracked: Boolean!
    """Server-derived: this product may be queued as a plain cash sale on native POS."""
    offlineRetailEligible: Boolean!
    promotion: BmsPosPromotion
    modifiers: [BmsPosModifier!]!
    packs: [BmsPosPackOption!]!
    scaleBarcode: String
    available: Float!
    """
    False when available is not a selling ceiling: bundles and RECIPE/NON_STOCK menus keep
    their own inventory row at 0 by design, and stock is enforced on components/ingredients when
    the sale is committed. Clients must not refuse such an item because available is 0.
    """
    stockTracked: Boolean!
    imageUrl: String
  }

  type BmsPosRestaurantMenuItem {
    sku: String!
    name: String!
    price: Float!
    kitchenStation: String
    kitchenStationId: ID
    hasModifiers: Boolean!
    availableSizes: [BmsPosRestaurantMenuSize!]!
    availableTotal: Float!
    sellable: Boolean!
    availability: String!
    unavailableResetsAt: String
    unavailableReason: String
    imageUrl: String
  }

  type BmsPosRestaurantMenuSize {
    size: String!
    available: Float!
  }

  type BmsPosRestaurantMenuResult {
    items: [BmsPosRestaurantMenuItem!]!
  }

  type BmsPosRestaurantFloorCheck {
    id: ID!
    status: String!
    serviceMode: String
    guestCount: Int!
    amountDue: Float!
    openedAt: String
    itemCount: Int!
    unsentCount: Int!
    version: Int!
    reservedVersion: Int
    splitGroupNo: Int!
  }

  type BmsPosRestaurantFloorTable {
    id: ID!
    areaId: ID!
    code: String!
    name: String!
    seats: Int!
    shape: String!
    positionX: Int!
    positionY: Int!
    blocked: Boolean!
    active: Boolean!
    status: String!
    check: BmsPosRestaurantFloorCheck
    checks: [BmsPosRestaurantFloorCheck!]!
  }

  type BmsPosRestaurantFloorResult {
    areas: [BmsRestaurantArea!]!
    tables: [BmsPosRestaurantFloorTable!]!
    takeawayChecks: [BmsPosRestaurantFloorCheck!]!
  }

  type BmsPosRestaurantCheckItem {
    id: ID!
    sourceKind: String!
    kioskRequestCode: String
    sku: String!
    productName: String!
    size: String!
    packQty: Int!
    packCode: String
    unitName: String
    baseQty: Float
    packPrice: Float
    lineAmount: Float
    modifierCodes: [String!]!
    modifierNames: [String!]!
    kitchenNote: String
    status: String!
    roundNo: Int
    createdAt: String
    sentAt: String
    kitchenStatus: String
  }

  type BmsPosRestaurantCheck {
    id: ID!
    serviceMode: String!
    tableId: ID
    tableCode: String!
    tableName: String!
    areaName: String!
    status: String!
    guestCount: Int!
    note: String
    amountDue: Float!
    splitGroupNo: Int!
    splitFromCheckId: ID
    mergedIntoCheckId: ID
    version: Int!
    reservedVersion: Int
    hasCurrentOrder: Boolean!
    reservationStatus: String
    reservationLost: Boolean!
    openedAt: String
    items: [BmsPosRestaurantCheckItem!]!
  }

  type BmsPosKitchenStationSummary {
    id: ID!
    name: String!
    sortOrder: Int!
  }

  type BmsPosKitchenSlaEntry {
    stationRef: String!
    warnMinutes: Int!
    lateMinutes: Int!
  }

  type BmsPosKitchenTicketsResult {
    tickets: [BmsKitchenTicket!]!
    stationSlas: [BmsPosKitchenSlaEntry!]!
    stations: [BmsPosKitchenStationSummary!]!
    generatedAt: String!
  }

  type BmsPosDepositItem {
    name: String!
    size: String
    qty: Float!
  }

  type BmsPosDeposit {
    id: ID!
    orderId: ID!
    locationId: ID!
    customerId: ID
    customerNote: String
    totalAmount: Float!
    depositPaid: Float!
    balanceDue: Float!
    status: String!
    dueAt: String
    createdAt: String!
    overdue: Boolean!
    customerName: String
    customerPhone: String
    memberNo: String
    locationName: String
    isOtherLocation: Boolean!
    itemQty: Float!
    items: [BmsPosDepositItem!]!
  }

  type BmsPosReceiptVat {
    rate: Float!
    taxableAmount: Float!
    exemptAmount: Float!
    vatAmount: Float!
    netBeforeVat: Float!
    roundingAmount: Float!
  }

  type BmsPosDiscountLine {
    source: String!
    label: String!
    amount: Float!
    pointsUsed: Float!
  }

  type BmsPosCreatedLinePricing {
    source: String!
    priceTiers: [BmsPosPriceTier!]!
    promotion: BmsPosPromotion
    modifierUnitPrice: Float!
  }

  type BmsPosCreatedLine {
    sku: String!
    name: String!
    size: String!
    qty: Float!
    unitPrice: Float!
    receiptUnitPrice: Float!
    pricingSnapshot: BmsPosCreatedLinePricing!
    availableAfter: Float
    packCode: String
    packUnitName: String
    packQty: Float
    packUnitPrice: Float
    modifierCodes: [String!]
    vatCategory: String
  }

  type BmsPosAvailableLocation {
    id: ID!
    name: String!
    branchCode: String
  }

  type BmsPosPharmacyBlocker {
    status: String!
    sku: String!
    salePolicy: String!
    maxQuantity: Int
    requested: Int
  }

  "Pickup queue number issued after a committed sale (10.111)."
  type BmsPosPickupQueueNumber {
    id: ID!
    queueNo: Int!
    label: String!
  }

  "One open pickup number at this till's branch. Carries no customer identity."
  type BmsPosPickupQueueEntry {
    id: ID!
    label: String!
    status: String!
    readySource: String
    createdAt: String!
    readyAt: String
    calledAt: String
  }

  input BmsPosPickupQueueActionInput {
    cashierUserId: ID!
    pin: String!
    "call | unready | collect | cancel — or issue (with orderId) to retry a number a committed sale did not get"
    action: String!
    "Required for call/unready/collect/cancel."
    entryId: ID
    "Required for issue: the committed sale of this till that should get a pickup number."
    orderId: ID
  }

  type BmsPosSaleResult {
    "Present only when the sale asked for a pickup number and it was issued."
    pickupQueue: BmsPosPickupQueueNumber
    "The sale succeeded but the number could not be issued; staff can retry with bmsPosPickupQueueAction issue."
    pickupQueueError: String
    status: String!
    orderId: ID
    saleLocationId: ID
    posDeviceId: ID
    shiftId: ID
    total: Float
    cashTendered: Float
    cashChange: Float
    docNo: String
    vat: BmsPosReceiptVat
    roundingAmount: Float
    discountLines: [BmsPosDiscountLine!]
    kitchenTickets: Int
    pointsEarned: Float
    pointsBalance: Float
    receiptNo: String
    billNo: String
    replayed: Boolean
    deposit: BmsPosDeposit
    reason: String
    sku: String
    size: String
    sellable: Float
    requested: Float
    packCode: String
    expected: Float
    received: Float
    subtotal: Float
    discount: Float
    pointsUsed: Float
    serial: String
    code: String
    balance: Float
    shippingFee: Float
    amountDue: Float
    couponCode: String
    preferredCarrier: String
    items: [BmsPosCreatedLine!]
    locationId: ID
    fulfillmentType: String
    promisedAt: String
    available: Float
    locations: [BmsPosAvailableLocation!]
    index: Int
    salePolicy: String
    maxQuantity: Int
    blockers: [BmsPosPharmacyBlocker!]
  }

  type BmsPosRestaurantOpenCheckResult {
    check: BmsPosRestaurantCheck
  }

  type BmsPosShiftActionResult {
    status: String!
    shift: BmsPosShift
    reason: String
    partialReturnCashOut: Float
    cashIn: Float
    cashOut: Float
    count: Int
    amount: Float
  }

  type BmsPosReceiptPayment {
    id: ID!
    method: String!
    amount: Float!
    ref: String
    cashTendered: Float
    cashChange: Float
  }

  type BmsPosRefundAllocation {
    id: ID!
    paymentId: ID!
    method: String!
    amount: Float!
    status: String!
    externalRef: String
    posReturnId: ID
    returnMode: String
    returnNote: String
    returnedAt: String
    completedAt: String
    completedByName: String
  }

  type BmsPosReceiptReturnItem {
    orderItemId: ID!
    sku: String!
    receiptName: String!
    size: String!
    packQty: Float!
    refundAmount: Float!
  }

  type BmsPosReceiptReturnEvent {
    id: ID!
    returnMode: String!
    isVoid: Boolean!
    refundAmount: Float!
    pricingAdjustmentAmount: Float!
    remainingAmount: Float
    settlementStatus: String!
    note: String
    returnedAt: String!
    returnedByName: String
    approvedByName: String
    creditNoteNo: String
    items: [BmsPosReceiptReturnItem!]!
    refunds: [BmsPosRefundAllocation!]!
  }

  type BmsPosReceiptLine {
    orderItemId: ID!
    sku: String!
    receiptName: String!
    size: String!
    packCode: String!
    baseQty: Float!
    packPrice: Float!
    basePrice: Float!
    packQty: Float!
    returnedPackQty: Float!
    refundablePackQty: Float!
    unitName: String!
    lineTotal: Float!
  }

  type BmsPosReceipt {
    "Pickup queue number printed on the original receipt (10.111)."
    pickupQueueLabel: String
    pointsEarned: Float
    pointsBalance: Float
    pointsExpiring: Float
    pointsExpireAt: String
    promotionNotes: [String!]
    boardGameTimeNotes: [String!]
    extraLines: [BmsPosReceiptExtraLine!]
    taxRequestUrl: String
    taxRequestUnavailableReason: String
    orderId: ID!
    docNo: String
    receiptNo: String
    billNo: String
    sourceChannel: String!
    restaurantServiceMode: String
    returnEligible: Boolean!
    returnBlockedReason: String
    saleLocationId: ID!
    posDeviceId: ID
    locationName: String
    branchCode: String
    posLabel: String
    memberNo: String
    memberName: String
    memberPhone: String
    vat: BmsPosReceiptVat
    roundingAmount: Float!
    orderStatus: String!
    voidedAt: String
    shiftId: ID
    total: Float!
    cashTendered: Float
    cashChange: Float
    paymentMethod: String
    paymentRef: String
    soldAt: String!
    offlineTenderedAt: String
    offlineSyncedAt: String
    cashierName: String
    discountLines: [BmsPosDiscountLine!]!
    payments: [BmsPosReceiptPayment!]!
    refunds: [BmsPosRefundAllocation!]!
    returnEvents: [BmsPosReceiptReturnEvent!]!
    lines: [BmsPosReceiptLine!]!
  }

  type BmsPosRecentSalesResult {
    sales: [BmsPosReceipt!]!
    depositMatches: [BmsPosDeposit!]!
  }

  type BmsPosReceiptExtraLine {
    label: String!
    qty: Float!
    unitAmount: Float!
    amount: Float!
  }

  type BmsPosParkedPharmacyReview {
    assessmentId: ID!
    caseCode: String!
    status: String
    canResume: Boolean!
    requiresSafetyCheck: Boolean!
  }

  type BmsPosParkedCartPharmacyReview {
    assessmentId: ID!
    caseCode: String!
    requiresSafetyCheck: Boolean!
  }

  type BmsPosParkedCartMember {
    customerId: ID
    name: String
    phone: String
    memberNo: String
    pointsBalance: Float
    pointsUsable: Float
  }

  type BmsPosParkedExtraLine {
    label: String!
    unitAmount: String!
  }

  type BmsPosParkedCartLine {
    sku: String
    productName: String
    receiptName: String
    size: String
    packCode: String
    unitName: String
    baseQty: Float
    packPrice: Float
    basePrice: Float
    priceTiers: [BmsPosPriceTier!]
    serialTracked: Boolean
    promotion: BmsPosPromotion
    available: Float
    imageUrl: String
    scaleBarcode: String
    packQty: Int
    key: String
    modifierCodes: [String!]
    serials: [String!]
    orderItemId: ID
    returnedPackQty: Float
    refundablePackQty: Float
  }

  type BmsPosParkedOpenItem {
    label: String!
    qty: Int!
    unitAmount: Float!
    vatCategory: String!
  }

  type BmsPosParkedCart {
    version: Int!
    lines: [BmsPosParkedCartLine!]!
    member: BmsPosParkedCartMember
    pointsToRedeem: String
    couponCode: String
    extraLines: [BmsPosParkedExtraLine!]
    openItems: [BmsPosParkedOpenItem!]
    pharmacyReview: BmsPosParkedCartPharmacyReview
  }

  type BmsPosParkedSale {
    id: ID!
    label: String!
    itemCount: Int!
    subtotalHint: Float!
    cart: BmsPosParkedCart
    parkedByName: String
    createdAt: String!
    pharmacyReview: BmsPosParkedPharmacyReview
  }

  type BmsPosParkedSalesResult {
    parked: [BmsPosParkedSale!]!
  }

  type BmsPosCashMovement {
    id: ID!
    direction: String!
    amount: Float!
    reason: String!
    actorName: String
    approvedByName: String
    createdAt: String!
  }

  type BmsPosCashMovementsResult {
    movements: [BmsPosCashMovement!]!
  }

  type BmsPosNoSale {
    id: ID!
    reason: String!
    actorName: String
    createdAt: String!
  }

  type BmsPosNoSalesResult {
    noSales: [BmsPosNoSale!]!
  }

  type BmsPosDepositCandidateOrder {
    orderId: ID!
    channel: String!
    totalAmount: Float!
    itemCount: Int!
    createdAt: String!
  }

  type BmsPosDepositsResult {
    deposits: [BmsPosDeposit!]!
    candidateOrders: [BmsPosDepositCandidateOrder!]!
    searchResults: [BmsPosDeposit!]!
    searchQuery: String
  }

  type BmsPosExpense {
    id: ID!
    kind: String!
    fundingSource: String!
    category: String!
    description: String!
    payee: String
    status: String!
    advancedAmount: Float!
    actualAmount: Float
    returnedAmount: Float!
    extraCashOut: Float!
    receiptRef: String
    actorName: String
    approvedByName: String
    settledByName: String
    settlementApprovedByName: String
    pettyCashBalanceAfter: Float
    createdAt: String!
    settledAt: String
  }

  type BmsPosPettyCashLedgerEntry {
    id: ID!
    direction: String!
    source: String!
    amount: Float!
    balanceAfter: Float!
    reason: String!
    evidenceRef: String!
    actorName: String
    createdAt: String!
  }

  type BmsPosPettyCashWallet {
    balance: Float!
    entries: [BmsPosPettyCashLedgerEntry!]!
  }

  type BmsPosExpensesResult {
    expenses: [BmsPosExpense!]!
    categories: [String!]!
    canUsePersonalFunds: Boolean!
    canManagePettyCash: Boolean!
    pettyCashWallet: BmsPosPettyCashWallet!
  }

  type BmsPosIncomingOrderItem {
    orderItemId: ID!
    sku: String!
    name: String
    size: String!
    qty: Float!
    unitName: String
    modifierCodes: [String!]
  }

  type BmsPosIncomingOrder {
    id: ID!
    channel: String!
    customerRef: String
    status: String!
    fulfillmentType: String!
    promisedAt: String
    amountDue: Float!
    createdAt: String!
    items: [BmsPosIncomingOrderItem!]!
  }

  type BmsPosPendingRestaurantRefund {
    id: ID!
    orderId: ID!
    amount: Float!
    method: String!
    channel: String!
    customerRef: String
    cancelledBy: String
    createdAt: String!
  }

  type BmsPosRestaurantOrderInterval {
    day: Int!
    open: String!
    close: String!
  }

  type BmsPosRestaurantOrderingConfig {
    paused: Boolean!
    hours: [BmsPosRestaurantOrderInterval!]!
    accepting: Boolean!
    reason: String
  }

  type BmsPosRestaurantIncomingResult {
    orders: [BmsPosIncomingOrder!]!
    refunds: [BmsPosPendingRestaurantRefund!]!
    config: BmsPosRestaurantOrderingConfig!
  }

  type BmsPosRestaurantQrSubmissionItem {
    id: ID!
    sku: String!
    productName: String!
    size: String!
    packCode: String
    packQty: Int!
    modifierCodes: [String!]!
    modifierNames: [String!]!
    kitchenNote: String
    acceptedCheckItemId: ID
    estimatedUnitPrice: Float!
  }

  type BmsPosRestaurantQrSubmission {
    id: ID!
    status: String!
    checkId: ID!
    tableId: ID!
    tableCode: String!
    tableName: String!
    submittedAt: String!
    reviewedAt: String
    rejectionReason: String
    items: [BmsPosRestaurantQrSubmissionItem!]!
    estimatedTotal: Float!
  }

  type BmsPosRestaurantQrOrdersResult {
    submissions: [BmsPosRestaurantQrSubmission!]!
  }

  type BmsPosRestaurantKioskSubmissionItem {
    sku: String!
    productName: String!
    size: String
    packQty: Int!
    modifierCodes: [String!]!
    kitchenNote: String
  }

  type BmsPosRestaurantKioskSubmission {
    id: ID!
    serviceMode: String!
    status: String!
    checkId: ID
    checkStatus: String
    orderId: ID
    tableCode: String
    tableName: String
    areaName: String
    splitGroupNo: Int
    submittedAt: String!
    reviewedAt: String
    rejectionReason: String
    items: [BmsPosRestaurantKioskSubmissionItem!]!
  }

  type BmsPosRestaurantKioskOrdersResult {
    active: Boolean!
    pendingCount: Int!
    openShiftCount: Int!
    submissions: [BmsPosRestaurantKioskSubmission!]!
  }

  type BmsPosRestaurantKioskQuoteModifier {
    code: String!
    name: String!
    priceDelta: Float!
  }

  type BmsPosRestaurantKioskQuoteLine {
    sku: String!
    productName: String!
    size: String!
    packQty: Int!
    unitPrice: Float!
    lineAmount: Float!
    modifiers: [BmsPosRestaurantKioskQuoteModifier!]!
  }

  type BmsPosRestaurantKioskQuote {
    fingerprint: String!
    total: Float!
    lines: [BmsPosRestaurantKioskQuoteLine!]!
  }

  type BmsPosRestaurantKioskSubmittedLine {
    unitPrice: Float
    lineAmount: Float
  }

  type BmsPosRestaurantKioskSelectedCheck {
    id: ID!
    version: Int!
    tableId: ID!
    tableCode: String!
    tableName: String!
    areaName: String!
    splitGroupNo: Int!
    openedAt: String!
  }

  type BmsPosRestaurantKioskPreview {
    submissionId: ID!
    serviceMode: String!
    submittedLines: [BmsPosRestaurantKioskSubmittedLine]
    quote: BmsPosRestaurantKioskQuote!
    priceChanged: Boolean!
    check: BmsPosRestaurantKioskSelectedCheck
  }

  type BmsPosRestaurantKioskDecisionResult {
    status: String!
    reason: String
    replayed: Boolean
    kitchenTickets: Int
    check: BmsPosRestaurantCheck
  }

  type BmsPosRestaurantServiceCall {
    id: ID!
    requestCode: String!
    requestNote: String
    status: String!
    tableId: ID!
    tableCode: String!
    tableName: String!
    createdAt: String!
    acknowledgedAt: String
    completedAt: String
  }

  type BmsPosRestaurantServiceCallsResult {
    calls: [BmsPosRestaurantServiceCall!]!
  }

  type BmsPosRestaurantWaitlistEntry {
    id: ID!
    kind: String!
    status: String!
    serviceDate: String!
    queueNo: Int
    reservedFor: String
    partySize: Int!
    guestName: String
    guestPhone: String
    note: String
    preferredTableId: ID
    preferredTableCode: String
    seatedTableId: ID
    seatedTableCode: String
    checkId: ID
    calledAt: String
    seatedAt: String
    closedAt: String
    createdAt: String!
  }

  type BmsPosRestaurantWaitlistResult {
    entries: [BmsPosRestaurantWaitlistEntry!]!
    waitingCount: Int!
    calledCount: Int!
    waitingGuests: Int!
  }

  type BmsPosMemberTier {
    id: ID!
    code: String!
    name: String!
    discountType: String!
    discountValue: Float!
  }

  type BmsPosMember {
    customerId: ID!
    name: String!
    phone: String
    memberNo: String
    memberSince: String
    tier: BmsPosMemberTier
    pointsBalance: Float!
    pointsUsable: Float!
  }

  type BmsPosMemberLoyaltyPreview {
    enabled: Boolean!
    pointsForAmount: Float
    block: String
  }

  type BmsPosMemberSearchResult {
    members: [BmsPosMember!]!
    loyalty: BmsPosMemberLoyaltyPreview!
  }

  type BmsPosShiftHistoryItem {
    id: ID!
    status: String!
    openedAt: String!
    closedAt: String
    openedByName: String
    closedByName: String
    expectedCash: Float
    countedCash: Float
    cashVariance: Float
  }

  type BmsPosShiftHistoryResult {
    shifts: [BmsPosShiftHistoryItem!]!
  }

  type BmsPosShiftPaymentSummary {
    method: String!
    count: Int!
    amount: Float!
  }

  type BmsPosShiftCashierSummary {
    cashier: String!
    billCount: Int!
    amount: Float!
  }

  type BmsPosShiftReport {
    shiftId: ID!
    deviceCode: String!
    locationName: String
    status: String!
    openedAt: String!
    openedByName: String
    closedAt: String
    closedByName: String
    openingFloat: Float!
    salesTotal: Float!
    billCount: Int!
    voidCount: Int!
    voidTotal: Float!
    returnCount: Int!
    returnTotal: Float!
    discountTotal: Float!
    roundingTotal: Float!
    byMethod: [BmsPosShiftPaymentSummary!]!
    byCashier: [BmsPosShiftCashierSummary!]!
    cashIn: Float!
    cashOut: Float!
    cashRefunds: Float!
    expenseCount: Int!
    expenseTotal: Float!
    personalExpenseCount: Int!
    personalExpenseTotal: Float!
    pettyCashExpenseCount: Int!
    pettyCashExpenseTotal: Float!
    openExpenseCount: Int!
    openExpenseAmount: Float!
    noSaleCount: Int!
    expectedCash: Float
    expectedCashHidden: Boolean!
    countedCash: Float
    cashVariance: Float
  }

  type BmsPosArShiftSummary {
    creditSalesAmount: Float!
    creditSalesCount: Int!
    collectedAmount: Float!
    collectedCount: Int!
    collectedCashAmount: Float!
  }

  type BmsPosShiftReportResult {
    report: BmsPosShiftReport!
    receivables: BmsPosArShiftSummary!
  }

  type BmsPosArAccountResult {
    account: BmsArAccount
    invoices: [BmsArInvoice!]!
  }

  type BmsPosStoreCreditSummary {
    code: String!
    balance: Float!
    status: String!
    expiresAt: String
    customerName: String
  }

  type BmsPosStoreCreditResult {
    status: String
    reason: String
    credit: BmsPosStoreCreditSummary
  }

  type BmsPosPurchaseOrdersResult {
    orders: [BmsPurchaseOrder!]!
  }

  type BmsPosRestaurantRequestItem {
    sku: String!
    name: String
    size: String!
    qty: Int!
    packCode: String
    unitName: String
    modifierCodes: [String!]
    modifierNames: [String!]
  }

  type BmsPosRestaurantRequest {
    id: ID!
    locationId: ID!
    locationName: String!
    status: String!
    items: [BmsPosRestaurantRequestItem!]!
    fulfillmentType: String!
    requestedAt: String
    note: String
    reviewNote: String
    agreedItems: [BmsPosRestaurantRequestItem!]
    orderId: ID
    checkoutUrl: String
    version: Int!
    createdAt: String!
    customerName: String
    phone: String
  }

  type BmsPosRestaurantRequestsResult {
    requests: [BmsPosRestaurantRequest!]!
  }

  type BmsPosMemberPreviewResult {
    status: String
    reason: String
    subtotal: Float
    amountDue: Float
    grossAmountDue: Float
    reservationDepositApplied: Float
    tierDiscount: Float
    tierLabel: String
    couponDiscount: Float
    couponError: String
    pointsDiscount: Float
    pointsUsed: Float
    manualDiscount: Float
    totalDiscount: Float
    netTotal: Float
    capped: Boolean
    cappedAt: Float
    member: BmsPosMember
    loyaltyEnabled: Boolean
    pointsWillEarn: Float
    pointsEarnBlock: String
    redeemPointsPerUnit: Float
    redeemBahtPerUnit: Float
    redeemMinPoints: Float
  }

  type BmsPosParkActionResult {
    status: String!
    reason: String
    parked: BmsPosParkedSale
    cart: BmsPosParkedCart
    label: String
    limit: Int
    reviewStatus: String
    caseCode: String
  }

  type BmsPosReturnedItem {
    orderItemId: ID!
    packQty: Float!
    refundAmount: Float!
  }

  type BmsPosReturnActionResult {
    status: String!
    reason: String
    orderId: ID
    posReturnId: ID
    blindReturnId: ID
    creditNoteNo: String
    refundAmount: Float
    returnedAt: String
    returnedItems: [BmsPosReturnedItem!]
    settlementStatus: String
    refunds: [BmsPosRefundAllocation!]
    pricingAdjustmentAmount: Float
    remainingAmount: Float
    pointsReversed: Float
    pointsReturned: Float
    saleLocationId: ID
    returnLocationId: ID
    crossBranch: Boolean
    replayed: Boolean
    current: String
    channel: String
    method: String
    orderItemId: ID
    remaining: Float
    requested: Float
    additionalAmount: Float
    available: Float
    sku: String
    maxUnitRefund: Float
  }

  type BmsPosCompleteRefundResult {
    status: String!
    reason: String
    allocation: BmsPosRefundAllocation
    returnSettlementStatus: String
    replayed: Boolean
  }

  type BmsPosCashMovementActionResult {
    status: String!
    reason: String
    movement: BmsPosCashMovement
    drawerAfter: Float
    available: Float
    replayed: Boolean
  }

  type BmsPosSimpleActionResult {
    status: String!
    reason: String
  }

  type BmsPosEnrollMemberResult {
    status: String!
    reason: String
    error: String
    member: BmsPosMember
  }

  type BmsPosArReceiptAllocation {
    invoiceId: ID!
    amount: Float!
    orderId: ID!
  }

  type BmsPosArReceiptResult {
    status: String!
    reason: String
    receiptId: ID
    allocations: [BmsPosArReceiptAllocation!]
    balanceAfter: Float
    replayed: Boolean
    outstanding: Float
    requested: Float
  }

  type BmsPosReceiptDeliveryResult {
    status: String!
    channel: String
    to: String
    reason: String
  }

  type BmsPosDepositActionResult {
    status: String!
    reason: String
    deposit: BmsPosDeposit
    replayed: Boolean
    refundable: Float
    "The cash part of refundable that no drawer has paid out."
    refundableCash: Float
    "Cash this register paid out for the returned deposit. Already recorded; do not record it again."
    cashOutRecorded: Float
    forfeited: Float
    expected: Float
    received: Float
    orderId: ID
    saleLocationId: ID
    total: Float
    docNo: String
  }

  type BmsPosExpenseActionResult {
    status: String!
    reason: String
    expense: BmsPosExpense
    entry: BmsPosPettyCashLedgerEntry
    drawerAfter: Float
    pettyCashAfter: Float
    balanceAfter: Float
    available: Float
    replayed: Boolean
  }

  type BmsPosPharmacyReviewResult {
    status: String!
    reason: String
    assessmentId: ID
    caseCode: String
    reviewStatus: String
    requiresSafetyCheck: Boolean
    parked: BmsPosParkedSale
  }

  type BmsPosKitchenTicketActionResult {
    status: String
    reason: String
    ticket: BmsKitchenTicket
  }

  type BmsPosKitchenTicketsActionResult {
    status: String
    reason: String
    tickets: [BmsKitchenTicket!]
  }

  type BmsPosMenuAvailabilityResult {
    status: String
    reason: String
    productSku: String
    unavailable: Boolean
    availability: String
    resetsAt: String
  }

  type BmsPosRestaurantCheckActionResult {
    pickupQueue: BmsPosPickupQueueNumber
    pickupQueueError: String
    status: String
    reason: String
    check: BmsPosRestaurantCheck
    source: BmsPosRestaurantCheck
    target: BmsPosRestaurantCheck
    movedItems: Int
    kitchenTickets: Int
    orderId: ID
    total: Float
    cashTendered: Float
    cashChange: Float
    docNo: String
    vat: BmsPosReceiptVat
    roundingAmount: Float
    discountLines: [BmsPosDiscountLine!]
    pointsEarned: Float
    pointsBalance: Float
    receiptNo: String
    billNo: String
    replayed: Boolean
    expected: Float
    received: Float
    sku: String
    size: String
    available: Float
    requested: Float
  }

  type BmsPosRestaurantIncomingActionResult {
    status: String
    reason: String
    current: String
    replayed: Boolean
    ticketsCreated: Int
    paused: Boolean
    posReturnId: ID
    refundAmount: Float
    settlementStatus: String
  }

  type BmsPosRestaurantQrActionResult {
    status: String!
    reason: String
    id: ID
    submissionId: ID
    replayed: Boolean
    kitchenTickets: Int
    check: BmsPosRestaurantCheck
  }

  type BmsPosRestaurantRequestActionResult {
    status: String
    reason: String
    failure: BmsPosSaleResult
    orderId: ID
    checkoutUrl: String
    requests: [BmsPosRestaurantRequest!]
  }

  type BmsPosRestaurantServiceCallActionResult {
    status: String
    reason: String
    id: ID
  }

  type BmsPosRestaurantWaitlistActionResult {
    status: String
    reason: String
    entry: BmsPosRestaurantWaitlistEntry
    check: BmsPosRestaurantCheck
  }

  input BmsPosStockTransferCreateInput {
    cashierUserId: ID!
    pin: String!
    idempotencyKey: String!
    destinationId: ID!
    items: [BmsStockTransferLineInput!]!
    note: String
  }

  input BmsPosStockTransferActionInput {
    cashierUserId: ID!
    pin: String!
    idempotencyKey: String!
    transferId: ID!
  }

  input BmsPosStockTransferReceiveInput {
    cashierUserId: ID!
    pin: String!
    idempotencyKey: String!
    transferId: ID!
    received: [BmsStockTransferReceiptLineInput!]
    receivingNote: String
  }

  input BmsPosStockCountCreateInput {
    cashierUserId: ID!
    pin: String!
    idempotencyKey: String!
    note: String
  }

  input BmsPosStockCountItemInput {
    cashierUserId: ID!
    pin: String!
    idempotencyKey: String!
    countId: ID!
    sku: String!
    size: String!
    countedQty: Int!
    note: String
  }

  input BmsPosStockCountActionInput {
    cashierUserId: ID!
    pin: String!
    idempotencyKey: String!
    countId: ID!
  }

  type BmsPosStockTransfersResult {
    transfers: [BmsMobileStockTransfer!]!
    destinations: [BmsLocation!]!
    deviceLocationId: ID!
    summary: BmsPosBranchStockSummary!
    lowStock: [BmsPosBranchLowStockItem!]!
  }

  type BmsPosBranchStockSummary {
    sellableSkuCount: Int!
    lowStockCount: Int!
  }

  type BmsPosBranchLowStockItem {
    sku: String!
    name: String!
    size: String!
    available: Int!
    reorderPoint: Int!
  }

  type BmsPosBranchStockSearchItem {
    sku: String!
    name: String!
    size: String!
    locationId: ID!
    locationName: String!
    currentStock: Int!
    reservedStock: Int!
    quarantineStock: Int!
    available: Int!
    incomingStock: Int!
    reorderPoint: Int!
    stockPolicy: String!
    baseUnit: String!
    displayUnit: String
    displayPrecision: Int!
    lotTracked: Boolean!
    expiryTracked: Boolean!
    serialTracked: Boolean!
    bundle: Boolean!
    transferSupported: Boolean!
    countSupported: Boolean!
    operationBlockReason: String
  }

  type BmsPosBranchStockSearchResult {
    items: [BmsPosBranchStockSearchItem!]!
    nextOffset: Int
  }

  type BmsPosStockCountsResult {
    counts: [BmsMobileStockCount!]!
    deviceLocationId: ID!
  }

  input BmsPosBoardGameParticipantInput {
    rateId: ID
    customerId: ID
    displayName: String
    participantType: String
    billingGroupNo: Int = 1
    "ACTUAL = ตามเวลาจริง, SESSION_END = ตามเวลาชุดหลัก, DURATION = ซื้อเวลาแยกคน"
    timeMode: String
    purchasedDurationMinutes: Int
  }

  input BmsPosBoardGameOpenInput {
    cashierUserId: ID!
    pin: String!
    idempotencyKey: String!
    tableId: ID!
    billingMode: String!
    expectedDurationMinutes: Int
    alertBeforeMinutes: Int = 15
    participants: [BmsPosBoardGameParticipantInput!]!
    note: String
    "ยืนยันโดยพนักงานเมื่อจำนวนคนเกินที่นั่งของโต๊ะ"
    allowOverCapacity: Boolean = false
    "ยืนยันโดยพนักงานเมื่อโต๊ะมีการจอง (ปฏิเสธครั้งแรกด้วย reason BOARD_GAME_RESERVATION_CONFLICT)"
    allowReservationConflict: Boolean = false
  }

  input BmsPosBoardGameWaitlistAddInput {
    cashierUserId: ID!
    pin: String!
    idempotencyKey: String!
    partySize: Int!
    guestName: String
    guestPhone: String
    note: String
    preferredAreaId: ID
  }

  input BmsPosBoardGameWaitlistCloseInput {
    cashierUserId: ID!
    pin: String!
    idempotencyKey: String!
    entryId: ID!
    status: String!
    reason: String
  }

  input BmsPosBoardGameWaitlistCallInput {
    cashierUserId: ID!
    pin: String!
    idempotencyKey: String!
    entryId: ID!
  }

  input BmsPosBoardGameWaitlistSeatInput {
    cashierUserId: ID!
    pin: String!
    idempotencyKey: String!
    entryId: ID!
    tableId: ID!
    billingMode: String!
    expectedDurationMinutes: Int
    alertBeforeMinutes: Int = 15
    participants: [BmsPosBoardGameParticipantInput!]!
    note: String
    allowOverCapacity: Boolean = false
    "ยืนยันโดยพนักงานเมื่อโต๊ะมีการจอง (ปฏิเสธครั้งแรกด้วย reason BOARD_GAME_RESERVATION_CONFLICT)"
    allowReservationConflict: Boolean = false
  }

  input BmsPosBoardGameReservationAddInput {
    cashierUserId: ID!
    pin: String!
    idempotencyKey: String!
    tableId: ID!
    reservedFor: String!
    durationMinutes: Int!
    partySize: Int!
    guestName: String
    guestPhone: String
    note: String
  }

  input BmsPosBoardGameReservationUpdateInput {
    cashierUserId: ID!
    pin: String!
    idempotencyKey: String!
    entryId: ID!
    tableId: ID!
    reservedFor: String!
    durationMinutes: Int!
    partySize: Int!
    guestName: String
    guestPhone: String
    note: String
  }

  input BmsPosBoardGameReservationReviewInput {
    cashierUserId: ID!
    pin: String!
    idempotencyKey: String!
    entryId: ID!
    decision: String!
    tableId: ID
    reason: String
  }

  input BmsPosBoardGameAddParticipantInput {
    cashierUserId: ID!
    pin: String!
    idempotencyKey: String!
    sessionId: ID!
    rateId: ID
    customerId: ID
    displayName: String
    participantType: String
    billingGroupNo: Int = 1
    timeMode: String
    purchasedDurationMinutes: Int
    allowOverCapacity: Boolean = false
  }

  input BmsPosBoardGameLeaveParticipantInput {
    cashierUserId: ID!
    pin: String!
    idempotencyKey: String!
    sessionId: ID!
    participantId: ID!
  }

  input BmsPosBoardGameTimingInput {
    cashierUserId: ID!
    pin: String!
    idempotencyKey: String!
    sessionId: ID!
    billingMode: String!
    expectedDurationMinutes: Int
    alertBeforeMinutes: Int!
  }

  input BmsPosBoardGameSessionActionInput {
    cashierUserId: ID!
    pin: String!
    idempotencyKey: String!
    sessionId: ID!
    reason: String
  }

  """
  ปิดเฉพาะบิลหนึ่งกลุ่ม ขณะที่กลุ่มอื่นบนโต๊ะยังเล่นต่อได้ (Board Game Phase 3)
  """
  input BmsPosBoardGameBillingGroupActionInput {
    cashierUserId: ID!
    pin: String!
    idempotencyKey: String!
    billingGroupId: ID!
  }

  """รวมสองกลุ่มที่ยัง OPEN ใน session เดียวกันให้เก็บเงินเป็นบิลเดียว"""
  input BmsPosBoardGameMergeBillingGroupsInput {
    cashierUserId: ID!
    pin: String!
    idempotencyKey: String!
    sourceBillingGroupId: ID!
    targetBillingGroupId: ID!
  }

  """แยกกลุ่มบิลหนึ่งกลุ่มไปเปิดเป็น session ใหม่บนโต๊ะว่าง"""
  input BmsPosBoardGameDetachBillingGroupInput {
    cashierUserId: ID!
    pin: String!
    idempotencyKey: String!
    billingGroupId: ID!
    targetTableId: ID!
    loanIds: [ID!]
    identityHoldIds: [ID!]
    allowOverCapacity: Boolean = false
    "ยืนยันโดยพนักงานเมื่อโต๊ะมีการจอง (ปฏิเสธครั้งแรกด้วย reason BOARD_GAME_RESERVATION_CONFLICT)"
    allowReservationConflict: Boolean = false
  }

  """
  ย้ายหรือรวมที่นั่งโดยคง session กลุ่มบิล tab และออร์เดอร์เดิมทั้งหมด (9.91)
  """
  input BmsPosBoardGameSeatingActionInput {
    cashierUserId: ID!
    pin: String!
    idempotencyKey: String!
    sessionId: ID!
    targetTableId: ID!
    allowOverCapacity: Boolean = false
    "ยืนยันโดยพนักงานเมื่อโต๊ะมีการจอง (ปฏิเสธครั้งแรกด้วย reason BOARD_GAME_RESERVATION_CONFLICT)"
    allowReservationConflict: Boolean = false
  }

  """
  เพิ่มสินค้าที่ส่งมอบแล้วเข้ากลุ่มบิล และจองสต็อกในสาขาของเครื่องทันที (9.90)
  """
  input BmsPosBoardGameTabAddInput {
    cashierUserId: ID!
    pin: String!
    idempotencyKey: String!
    billingGroupId: ID!
    """
    บาร์โค้ดหรือ SKU — server เป็นผู้ resolve สินค้า ราคา และหน่วยขาย
    """
    sku: String!
    size: String
    packCode: String
    packQty: Int = 1
    modifierCodes: [String!]
    note: String
  }

  """
  เอาสินค้าออกจากกลุ่มบิล แต่เก็บแถว CANCELLED ไว้เป็นหลักฐาน (9.90)
  """
  input BmsPosBoardGameTabRemoveInput {
    cashierUserId: ID!
    pin: String!
    idempotencyKey: String!
    billingGroupId: ID!
    itemId: ID!
    reason: String
  }

  input BmsPosBoardGameCheckoutCopyInput {
    cashierUserId: ID!
    pin: String!
    idempotencyKey: String!
    sessionId: ID!
    copyId: ID!
  }

  """
  รับบัตรไว้ค้ำกล่องเกม (9.93) — เลขไม่บังคับ และไม่เคยถูกส่งกลับออกมาทางใดเลย
  """
  input BmsPosBoardGameTakeIdentityHoldInput {
    cashierUserId: ID!
    pin: String!
    idempotencyKey: String!
    sessionId: ID!
    documentKind: String!
    holderName: String!
    """
    เข้ารหัสก่อนเก็บเสมอ · ปล่อยว่างได้เมื่อร้านเก็บแต่ตัวบัตรจริง
    """
    documentNumber: String
    loanId: ID
    customerId: ID
    note: String
  }

  """
  คืนบัตรให้ลูกค้า — ล้างชื่อ เลข และสี่ตัวท้ายทิ้งในทรานแซกชันเดียวกัน (9.93)
  """
  input BmsPosBoardGameReleaseIdentityHoldInput {
    cashierUserId: ID!
    pin: String!
    idempotencyKey: String!
    holdId: ID!
    note: String
  }

  input BmsPosBoardGameReturnCopyInput {
    cashierUserId: ID!
    pin: String!
    idempotencyKey: String!
    loanId: ID!
    status: String
    copyStatus: String
    returnNote: String
  }

  input BmsPosBoardGameServiceCallInput {
    cashierUserId: ID!
    pin: String!
    idempotencyKey: String!
    callId: ID!
  }

  input BmsPosBoardGameGuestAccessInput {
    cashierUserId: ID!
    pin: String!
    idempotencyKey: String!
    sessionId: ID!
  }

  type BmsPosBoardGameServiceCall {
    id: ID!
    sessionId: ID!
    tableId: ID!
    tableCode: String!
    tableName: String!
    requestCode: String!
    requestNote: String
    status: String!
    createdAt: String!
    acknowledgedAt: String
    completedAt: String
  }

  type BmsPosBoardGameServiceCallsResult {
    calls: [BmsPosBoardGameServiceCall!]!
  }

  type BmsPosBoardGameServiceCallActionResult {
    id: ID!
    status: String!
  }

  type BmsPosBoardGameGuestAccess {
    token: String!
    tableCode: String!
    tableName: String!
  }

  type BmsPosBoardGameRate {
    id: ID!
    code: String!
    name: String!
    customerType: String!
    pricePerHour: Float!
    minimumMinutes: Int!
    roundingMinutes: Int!
    graceMinutes: Int!
    active: Boolean!
    sortOrder: Int!
  }

  type BmsPosBoardGameSessionSummary {
    id: ID
    sessionId: ID
    "ที่นั่งจริงบนผัง (9.91) — หลาย session แชร์ค่านี้หลังรวมโต๊ะ"
    seatingId: ID
    sessionIds: [ID!]
    sessionCount: Int
    status: String
    billingMode: String
    guestCount: Int
    startedAt: String
    expectedEndAt: String
    "เวลาถัดไปที่ต้องเตือน อาจมาจากเวลาของผู้เล่นรายคน"
    nextAlertAt: String
    endedAt: String
    alertBeforeMinutes: Int
    alertStatus: String
    amountDue: Float
    "จำนวนกลุ่มบิลของโต๊ะนี้ (9.89) — มากกว่า 1 แปลว่าโต๊ะนี้แยกบิล"
    billingGroupCount: Int
    "จำนวนบิลของโต๊ะนี้ที่ปิดเวลาแล้วแต่ยังไม่ได้เก็บเงิน"
    awaitingPaymentCount: Int
    replayed: Boolean
  }

  type BmsPosBoardGameArea {
    id: ID!
    name: String!
    sortOrder: Int!
  }

  type BmsPosBoardGameTable {
    id: ID!
    areaId: ID!
    code: String!
    name: String!
    seats: Int!
    sortOrder: Int!
    blocked: Boolean!
    openSession: BmsPosBoardGameSessionSummary
  }

  type BmsPosBoardGameFloor {
    areas: [BmsPosBoardGameArea!]!
    tables: [BmsPosBoardGameTable!]!
  }

  type BmsPosBoardGameCopy {
    id: ID!
    locationId: ID!
    copyCode: String!
    status: String!
    conditionNote: String
  }

  type BmsPosBoardGameTitle {
    id: ID!
    title: String!
    imageUrl: String
    minPlayers: Int
    maxPlayers: Int
    typicalMinutes: Int
    difficulty: String
    language: String
    publicVisible: Boolean!
    copies: [BmsPosBoardGameCopy!]!
  }

  type BmsPosBoardGameWaitlistEntry {
    id: ID!
    kind: String!
    serviceDate: String!
    queueNo: Int
    status: String!
    partySize: Int!
    guestName: String
    guestPhone: String
    guestEmail: String
    note: String
    preferredAreaId: ID
    preferredAreaName: String
    reservedFor: String
    reservedDurationMinutes: Int
    reservedTableId: ID
    reservedTableCode: String
    confirmedAt: String
    checkedInAt: String
    source: String!
    reviewedAt: String
    rejectionReason: String
    reminderStatus: String!
    reminderSentAt: String
    decisionNotificationStatus: String!
    depositPolicy: String!
    depositAmount: Float!
    depositStatus: String!
    depositDueAt: String
    depositRefundEligibleUntil: String
    seatedTableId: ID
    seatedTableCode: String
    seatedSessionId: ID
    calledAt: String
    seatedAt: String
    closedAt: String
    createdAt: String!
  }

  type BmsPosBoardGameWaitlistTable {
    id: ID!
    areaId: ID!
    code: String!
    name: String!
    seats: Int!
    availability: String!
    expectedAvailableAt: String
    nextReservedAt: String
    nextReservedUntil: String
  }

  type BmsPosBoardGameWaitlist {
    entries: [BmsPosBoardGameWaitlistEntry!]!
    waitingCount: Int!
    calledCount: Int!
    confirmedReservationCount: Int!
    requestedReservationCount: Int!
    waitingGuests: Int!
    longestWaitMinutes: Int!
    tables: [BmsPosBoardGameWaitlistTable!]!
  }

  type BmsPosBoardGameWorkspace {
    floor: BmsPosBoardGameFloor!
    rates: [BmsPosBoardGameRate!]!
    library: [BmsPosBoardGameTitle!]!
    waitlist: BmsPosBoardGameWaitlist!
  }

  type BmsPosBoardGameWaitlistSeatResult {
    entry: BmsPosBoardGameWaitlistEntry!
    session: BmsPosBoardGameSessionSummary!
  }

  type BmsPosBoardGameParticipant {
    id: ID!
    displayName: String
    participantType: String
    billable: Boolean
    rateCode: String
    rateName: String
    hourlyRate: Float
    minimumMinutes: Int
    roundingMinutes: Int
    graceMinutes: Int
    billingGroupNo: Int
    "กลุ่มบิลที่ผู้เล่นคนนี้อยู่ (9.89) — เป็นตัวตัดสินว่าบิลใบไหนเก็บเงินคนนี้"
    billingGroupId: ID
    billingGroupStatus: String
    joinedAt: String
    leftAt: String
    timeMode: String
    plannedEndAt: String
    replayed: Boolean
  }

  type BmsPosBoardGameLoan {
    id: ID!
    copyId: ID
    copyCode: String
    title: String
    status: String
    checkedOutAt: String
    returnedAt: String
    copyStatus: String
    replayed: Boolean
  }

  """
  บัตรที่ร้านถือไว้ค้ำกล่องเกม (9.93)

  **ไม่มีเลขเต็มในชนิดนี้โดยตั้งใจ** — มีแต่สี่ตัวท้ายไว้จับคู่กับบัตรในลิ้นชัก ·
  การอ่านเลขกลับออกมาอยู่หลังบ้านอย่างเดียว (board_game.identity.reveal) และลง audit ทุกครั้ง
  """
  type BmsPosBoardGameIdentityHold {
    id: ID!
    loanId: ID
    customerId: ID
    documentKind: String!
    """
    null หลังคืนบัตร — ชื่อถูกล้างไปพร้อมเลข
    """
    holderName: String
    documentNumberTail: String
    hasDocumentNumber: Boolean!
    status: String!
    note: String
    takenAt: String!
    takenByName: String
    returnedAt: String
    returnedByName: String
    purgedAt: String
    replayed: Boolean
  }

  type BmsPosBoardGameChargeLine {
    participantId: ID!
    displayName: String
    participantType: String!
    billingGroupNo: Int!
    rateCode: String
    rateName: String
    joinedAt: String
    actualEndedAt: String
    chargedUntil: String
    actualMinutes: Int
    billableMinutes: Int!
    hourlyRate: Float!
    amount: Float!
    grossAmount: Float
    coveredMinutes: Int
    coveredAmount: Float
    offerDiscountAmount: Float
    offerPaidMinutes: Int
    offerFreeMinutes: Int
  }

  type BmsPosBoardGameOfferCheck {
    offerCode: String!
    offerName: String!
    reason: String!
  }

  type BmsPosBoardGameOfferEvaluation {
    status: String!
    evaluatedAt: String!
    checks: [BmsPosBoardGameOfferCheck!]!
    omittedCount: Int!
  }

  """รายการสินค้าบนบิลพร้อมราคาที่แช่ไว้ใน order ไม่ใช่ราคาปัจจุบันใน catalogue"""
  type BmsPosBoardGameCheckoutItem {
    id: ID!
    sku: String!
    productName: String!
    size: String!
    packCode: String
    unitName: String
    quantity: Int!
    unitPrice: Float!
    amount: Float!
  }

  """
  รายการที่สั่งเข้าบิลระหว่างเล่น (9.90) — server จองสต็อกให้แล้วตั้งแต่ตอนเพิ่ม
  """
  type BmsPosBoardGameTabItem {
    id: ID!
    sku: String!
    productName: String!
    size: String!
    packCode: String
    unitName: String
    packQty: Int!
    modifierNames: [String!]!
    note: String
    addedAt: String
  }

  """
  กลุ่มบิลของโต๊ะบอร์ดเกม (9.89) — หน่วยที่บิลหนึ่งใบเก็บเงิน
  โต๊ะที่แยกกลุ่มจะคืนหลายรายการ และแต่ละรายการเก็บเงินแยกใบกัน
  """
  type BmsPosBoardGameBillingGroup {
    id: ID!
    groupNo: Int!
    status: String!
    "ค่าเล่นที่แช่ไว้ตอนปิด — ยังเล่นอยู่จะเป็น 0"
    amountDue: Float!
    "ยอดของที่สั่งเข้าบิลระหว่างเล่น (9.90)"
    tabAmount: Float!
    tabItems: [BmsPosBoardGameTabItem!]!
    endedAt: String
    currentOrderId: ID
    chargeSnapshot: [BmsPosBoardGameChargeLine!]!
  }

  type BmsPosBoardGameBilling {
    sessionId: ID!
    "บิลที่เพิ่งถูกปิด — หนึ่งรายการต่อหนึ่งกลุ่ม ต้องเก็บเงินทีละใบ"
    groups: [BmsPosBoardGameBillingGroup!]!
    amountDue: Float!
    lines: [BmsPosBoardGameChargeLine!]!
    endedAt: String
    replayed: Boolean!
  }

  type BmsPosBoardGameSeatingActionResult {
    action: String!
    seatingId: ID!
    sourceSeatingId: ID!
    fromTableId: ID!
    toTableId: ID!
    sessionIds: [ID!]!
    replayed: Boolean!
  }

  type BmsPosBoardGameBillingGroupMergeResult {
    sourceBillingGroupId: ID!
    targetBillingGroupId: ID!
    sessionId: ID!
    tabAmount: Float!
    replayed: Boolean!
  }

  type BmsPosBoardGameBillingGroupDetachResult {
    billingGroupId: ID!
    sourceSessionId: ID!
    sessionId: ID!
    tableId: ID!
    seatingId: ID!
    activeCount: Int!
    loanIds: [ID!]!
    identityHoldIds: [ID!]!
    replayed: Boolean!
  }

  type BmsPosBoardGameTabActionResult {
    itemId: ID!
    billingGroupId: ID!
    sku: String
    productName: String
    packQty: Int
    tabAmount: Float!
    replayed: Boolean!
  }

  type BmsPosBoardGameSession {
    id: ID!
    status: String!
    billingMode: String!
    guestCount: Int!
    startedAt: String!
    expectedEndAt: String
    "เวลาถัดไปที่ต้องเตือน อาจมาจากเวลาของผู้เล่นรายคน"
    nextAlertAt: String
    endedAt: String
    alertBeforeMinutes: Int!
    alertStatus: String!
    amountDue: Float!
    locationId: ID!
    tableId: ID!
    seatingId: ID!
    currentOrderId: ID
      @deprecated(
        reason: "9.89 ย้ายบิลไปที่กลุ่ม — ใช้ billingGroups[].currentOrderId แทน โต๊ะหนึ่งมีได้หลายบิล"
      )
    "กลุ่มบิลทั้งหมดของโต๊ะนี้ (9.89)"
    billingGroups: [BmsPosBoardGameBillingGroup!]!
    participants: [BmsPosBoardGameParticipant!]!
    games: [BmsPosBoardGameLoan!]!
    """
    บัตรที่รับไว้ของโต๊ะนี้ (9.93) — ใบที่ยัง HELD บล็อกการปิดบิลใบสุดท้าย
    """
    identityHolds: [BmsPosBoardGameIdentityHold!]!
  }

  type BmsPosBoardGameCheckout {
    "id ของกลุ่มบิล (9.89) ไม่ใช่ session"
    id: ID!
    sessionId: ID!
    groupNo: Int!
    "จำนวนกลุ่มบิลของโต๊ะนี้ — ใช้บอกพนักงานว่ายังมีบิลอื่นของโต๊ะเดียวกันรออยู่ไหม"
    sessionGroupCount: Int!
    "ยอดของที่สั่งไว้ระหว่างเล่น (9.90)"
    tabAmount: Float!
    "ส่วนลดราคาส่ง/โปรโมชันของสินค้า เทียบจากราคาบนบรรทัดกับยอดสินค้าในบิล"
    tabPricingDiscountAmount: Float!
    tabItemCount: Int!
    "ค่าเล่น + ของที่สั่งไว้ = ยอดที่ต้องเก็บจริง"
    totalDue: Float!
    tableCode: String!
    tableName: String!
    billingMode: String!
    startedAt: String!
    endedAt: String!
    amountDue: Float!
    chargeLineCount: Int!
    chargeLines: [BmsPosBoardGameChargeLine!]!
    tabItems: [BmsPosBoardGameCheckoutItem!]!
    """
    ยอดที่แพ็กเกจสมาชิกจ่ายแทนไปแล้ว (9.92) · 0 = ไม่มีแพ็กเกจช่วยจ่าย

    ค่าเล่นที่ถูกกว่าที่ลูกค้าคาดต้องมีบรรทัดอธิบายที่จอ ไม่งั้นแคชเชียร์ตอบไม่ได้ว่าหายไปไหน ·
    service คืนค่านี้มาตั้งแต่ 9.92 และเบราว์เซอร์ (REST) แสดงอยู่แล้ว — แอปไม่มี field ให้อ่าน
    จึงต้องเดาเอง ซึ่งเป็นที่มาของข้อความที่บอกว่า "แพ็กเกจจ่ายให้" กับบิลที่ไม่มีแพ็กเกจเลย
    """
    passCoveredAmount: Float!
    "โปรโมชันค่าเวลาที่ชนะ ณ ตอนปิดบิล (10.3) · null = ไม่มีโปรโมชัน"
    offerCode: String
    offerName: String
    "ยอดค่าเล่นที่โปรโมชันช่วยลดแล้ว · 0 = ไม่มีโปรโมชัน"
    offerDiscountAmount: Float!
    "Close-time eligibility evidence; null on older frozen bills."
    offerEvaluation: BmsPosBoardGameOfferEvaluation
  }

  extend type Query {
    bmsPosSaleRecovery(input: BmsPosSaleRecoveryInput!): BmsPosSaleResult!
    bmsPosSession: BmsPosSessionResult!
    bmsPosCatalogSearch(q: String = ""): BmsPosCatalogSearchResult!
    bmsPosScan(
      code: String!
      size: String
      packCode: String
      surface: String
      withImage: Boolean = false
    ): BmsPosScanResult!
    bmsPosLastSale: BmsPosReceipt
    bmsPosRecentSales(
      q: String
      limit: Int = 5
      deviceOnly: Boolean = false
    ): BmsPosRecentSalesResult!
    bmsPosParkedSales: BmsPosParkedSalesResult!
    bmsPosCashMovements: BmsPosCashMovementsResult!
    bmsPosNoSales: BmsPosNoSalesResult!
    bmsPosDeposits(q: String): BmsPosDepositsResult!
    bmsPosExpenses(credentials: BmsPosCredentialsInput!): BmsPosExpensesResult!
    bmsPosKitchenTickets(
      status: String
      limit: Int = 100
    ): BmsPosKitchenTicketsResult!
    bmsPosRestaurantFloor: BmsPosRestaurantFloorResult!
    bmsPosRestaurantMenu: BmsPosRestaurantMenuResult!
    bmsPosRestaurantCheck(id: ID!): BmsPosRestaurantCheck
    bmsPosRestaurantIncoming: BmsPosRestaurantIncomingResult!
    bmsPosRestaurantQrOrders: BmsPosRestaurantQrOrdersResult!
    bmsPosRestaurantKioskOrders(requestCode: String): BmsPosRestaurantKioskOrdersResult!
    bmsPosRestaurantServiceCalls: BmsPosRestaurantServiceCallsResult!
    bmsPosRestaurantWaitlist: BmsPosRestaurantWaitlistResult!
    "Open pickup numbers of today's service day at this till's branch (10.111)."
    bmsPosPickupQueue: [BmsPosPickupQueueEntry!]!
    bmsPosMemberSearch(q: String, amount: Float): BmsPosMemberSearchResult!

    bmsPosShiftHistory(
      credentials: BmsPosCredentialsInput!
    ): BmsPosShiftHistoryResult!
    bmsPosShiftReport(
      credentials: BmsPosCredentialsInput!
      shiftId: ID
    ): BmsPosShiftReportResult!
    bmsPosArAccount(
      credentials: BmsPosCredentialsInput!
      customerId: ID!
    ): BmsPosArAccountResult!
    bmsPosStoreCredit(
      credentials: BmsPosCredentialsInput!
      code: String!
    ): BmsPosStoreCreditResult!
    bmsPosPurchaseOrders(
      credentials: BmsPosCredentialsInput!
    ): BmsPosPurchaseOrdersResult!
    bmsPosPurchaseOrder(
      credentials: BmsPosCredentialsInput!
      poId: ID!
    ): BmsPurchaseOrder
    bmsPosRestaurantRequests(
      credentials: BmsPosCredentialsInput!
    ): BmsPosRestaurantRequestsResult!
    bmsPosMemberPreview(
      input: BmsPosMemberPreviewInput!
    ): BmsPosMemberPreviewResult!
    bmsPosStockTransfers(
      credentials: BmsPosCredentialsInput!
    ): BmsPosStockTransfersResult!
    bmsPosStockCounts(
      credentials: BmsPosCredentialsInput!
    ): BmsPosStockCountsResult!
    bmsPosStockSearch(
      credentials: BmsPosCredentialsInput!
      q: String = ""
      limit: Int = 30
      offset: Int = 0
    ): BmsPosBranchStockSearchResult!
    bmsPosBoardGameWorkspace(
      credentials: BmsPosCredentialsInput!
    ): BmsPosBoardGameWorkspace!
    bmsPosBoardGameSession(
      credentials: BmsPosCredentialsInput!
      id: ID!
    ): BmsPosBoardGameSession
    bmsPosBoardGameCheckout(
      credentials: BmsPosCredentialsInput!
      id: ID!
    ): BmsPosBoardGameCheckout
    bmsPosBoardGameServiceCalls(
      credentials: BmsPosCredentialsInput!
    ): BmsPosBoardGameServiceCallsResult!
  }

  extend type Mutation {
    bmsPosVerifyCashier(input: BmsPosCredentialsInput!): BmsPosCashier!
    bmsPosSale(input: BmsPosSaleInput!): BmsPosSaleResult!
    bmsPosShift(input: BmsPosShiftInput!): BmsPosShiftActionResult!
    bmsPosPark(input: BmsPosParkInput!): BmsPosParkActionResult!
    bmsPosReturn(input: BmsPosReturnInput!): BmsPosReturnActionResult!
    bmsPosBlindReturn(input: BmsPosBlindReturnInput!): BmsPosReturnActionResult!
    bmsPosVoid(input: BmsPosVoidInput!): BmsPosReturnActionResult!
    bmsPosCompleteRefund(
      input: BmsPosCompleteRefundInput!
    ): BmsPosCompleteRefundResult!
    bmsPosCashMovement(
      input: BmsPosCashMovementInput!
    ): BmsPosCashMovementActionResult!
    bmsPosNoSale(input: BmsPosNoSaleInput!): BmsPosSimpleActionResult!
    bmsPosEnrollMember(
      input: BmsPosEnrollMemberInput!
    ): BmsPosEnrollMemberResult!
    bmsPosCollectAr(input: BmsPosCollectArInput!): BmsPosArReceiptResult!
    bmsPosReceivePurchase(
      input: BmsPosReceivePurchaseInput!
    ): BmsPurchaseResult!
    bmsPosSendReceipt(
      input: BmsPosSendReceiptInput!
    ): BmsPosReceiptDeliveryResult!
    bmsPosCreateStockTransfer(
      input: BmsPosStockTransferCreateInput!
    ): BmsMobileStockTransferActionResult!
    bmsPosSendStockTransfer(
      input: BmsPosStockTransferActionInput!
    ): BmsMobileStockTransferActionResult!
    bmsPosReceiveStockTransfer(
      input: BmsPosStockTransferReceiveInput!
    ): BmsMobileStockTransferActionResult!
    bmsPosCancelStockTransfer(
      input: BmsPosStockTransferActionInput!
    ): BmsMobileStockTransferActionResult!
    bmsPosCreateStockCount(
      input: BmsPosStockCountCreateInput!
    ): BmsMobileStockCountActionResult!
    bmsPosRecordStockCountItem(
      input: BmsPosStockCountItemInput!
    ): BmsMobileStockCountActionResult!
    bmsPosApplyStockCount(
      input: BmsPosStockCountActionInput!
    ): BmsMobileStockCountActionResult!
    bmsPosCancelStockCount(
      input: BmsPosStockCountActionInput!
    ): BmsMobileStockCountActionResult!
    bmsPosOpenBoardGameSession(
      input: BmsPosBoardGameOpenInput!
    ): BmsPosBoardGameSessionSummary!
    bmsPosAddBoardGameWaitlistEntry(
      input: BmsPosBoardGameWaitlistAddInput!
    ): BmsPosBoardGameWaitlistEntry!
    bmsPosCallBoardGameWaitlistEntry(
      input: BmsPosBoardGameWaitlistCallInput!
    ): BmsPosBoardGameWaitlistEntry!
    bmsPosCloseBoardGameWaitlistEntry(
      input: BmsPosBoardGameWaitlistCloseInput!
    ): BmsPosBoardGameWaitlistEntry!
    bmsPosSeatBoardGameWaitlistEntry(
      input: BmsPosBoardGameWaitlistSeatInput!
    ): BmsPosBoardGameWaitlistSeatResult!
    bmsPosAddBoardGameReservation(
      input: BmsPosBoardGameReservationAddInput!
    ): BmsPosBoardGameWaitlistEntry!
    bmsPosCheckInBoardGameReservation(
      input: BmsPosBoardGameWaitlistCallInput!
    ): BmsPosBoardGameWaitlistEntry!
    bmsPosUpdateBoardGameReservation(
      input: BmsPosBoardGameReservationUpdateInput!
    ): BmsPosBoardGameWaitlistEntry!
    bmsPosReviewBoardGameReservation(
      input: BmsPosBoardGameReservationReviewInput!
    ): BmsPosBoardGameWaitlistEntry!
    bmsPosAddBoardGameParticipant(
      input: BmsPosBoardGameAddParticipantInput!
    ): BmsPosBoardGameParticipant!
    bmsPosLeaveBoardGameParticipant(
      input: BmsPosBoardGameLeaveParticipantInput!
    ): BmsPosBoardGameParticipant!
    bmsPosAdjustBoardGameTiming(
      input: BmsPosBoardGameTimingInput!
    ): BmsPosBoardGameSessionSummary!
    bmsPosCloseBoardGameSession(
      input: BmsPosBoardGameSessionActionInput!
    ): BmsPosBoardGameBilling!
    bmsPosCloseBoardGameBillingGroup(
      input: BmsPosBoardGameBillingGroupActionInput!
    ): BmsPosBoardGameBilling!
    bmsPosMergeBoardGameBillingGroups(
      input: BmsPosBoardGameMergeBillingGroupsInput!
    ): BmsPosBoardGameBillingGroupMergeResult!
    bmsPosDetachBoardGameBillingGroup(
      input: BmsPosBoardGameDetachBillingGroupInput!
    ): BmsPosBoardGameBillingGroupDetachResult!
    bmsPosMoveBoardGameSeating(
      input: BmsPosBoardGameSeatingActionInput!
    ): BmsPosBoardGameSeatingActionResult!
    bmsPosMergeBoardGameSeating(
      input: BmsPosBoardGameSeatingActionInput!
    ): BmsPosBoardGameSeatingActionResult!
    bmsPosAddBoardGameTabItem(
      input: BmsPosBoardGameTabAddInput!
    ): BmsPosBoardGameTabActionResult!
    bmsPosRemoveBoardGameTabItem(
      input: BmsPosBoardGameTabRemoveInput!
    ): BmsPosBoardGameTabActionResult!
    bmsPosCancelBoardGameSession(
      input: BmsPosBoardGameSessionActionInput!
    ): BmsPosBoardGameSessionSummary!
    bmsPosCheckoutBoardGameCopy(
      input: BmsPosBoardGameCheckoutCopyInput!
    ): BmsPosBoardGameLoan!
    bmsPosReturnBoardGameCopy(
      input: BmsPosBoardGameReturnCopyInput!
    ): BmsPosBoardGameLoan!
    bmsPosTakeBoardGameIdentityHold(
      input: BmsPosBoardGameTakeIdentityHoldInput!
    ): BmsPosBoardGameIdentityHold!
    bmsPosReleaseBoardGameIdentityHold(
      input: BmsPosBoardGameReleaseIdentityHoldInput!
    ): BmsPosBoardGameIdentityHold!
    bmsPosIssueBoardGameGuestAccess(
      input: BmsPosBoardGameGuestAccessInput!
    ): BmsPosBoardGameGuestAccess!
    bmsPosAcknowledgeBoardGameServiceCall(
      input: BmsPosBoardGameServiceCallInput!
    ): BmsPosBoardGameServiceCallActionResult!
    bmsPosCompleteBoardGameServiceCall(
      input: BmsPosBoardGameServiceCallInput!
    ): BmsPosBoardGameServiceCallActionResult!
    bmsPosDeposit(input: BmsPosDepositInput!): BmsPosDepositActionResult!
    bmsPosExpense(input: BmsPosExpenseInput!): BmsPosExpenseActionResult!
    bmsPosRequestPharmacyReview(
      input: BmsPosRequestPharmacyReviewInput!
    ): BmsPosPharmacyReviewResult!
    bmsPosKitchenTicketStatus(
      input: BmsPosKitchenTicketStatusInput!
    ): BmsPosKitchenTicketActionResult!
    bmsPosKitchenTicketsStatus(
      input: BmsPosKitchenTicketsStatusInput!
    ): BmsPosKitchenTicketsActionResult!
    bmsPosRestaurantFloorSetup(
      input: BmsPosRestaurantFloorSetupInput!
    ): BmsPosRestaurantFloorResult!
    bmsPosRestaurantMenuAvailability(
      input: BmsPosRestaurantMenuAvailabilityInput!
    ): BmsPosMenuAvailabilityResult!
    bmsPosRestaurantOpenCheck(
      input: BmsPosRestaurantOpenCheckInput!
    ): BmsPosRestaurantOpenCheckResult!
    bmsPosRestaurantAddCheckItem(
      checkId: ID!
      input: BmsPosRestaurantAddCheckItemInput!
    ): BmsPosRestaurantCheckActionResult!
    bmsPosRestaurantRemoveCheckItem(
      checkId: ID!
      itemId: ID!
      credentials: BmsPosRestaurantCheckCredentialsInput!
    ): BmsPosRestaurantCheckActionResult!
    bmsPosRestaurantSetCheckGuestCount(
      checkId: ID!
      input: BmsPosRestaurantSetGuestCountInput!
    ): BmsPosRestaurantCheckActionResult!
    bmsPosRestaurantSendCheckToKitchen(
      checkId: ID!
      credentials: BmsPosRestaurantCheckCredentialsInput!
    ): BmsPosRestaurantCheckActionResult!
    bmsPosRestaurantMoveCheck(
      checkId: ID!
      input: BmsPosRestaurantMoveCheckInput!
    ): BmsPosRestaurantCheckActionResult!
    bmsPosRestaurantSplitCheck(
      checkId: ID!
      input: BmsPosRestaurantSplitCheckInput!
    ): BmsPosRestaurantCheckActionResult!
    bmsPosRestaurantMergeChecks(
      checkId: ID!
      input: BmsPosRestaurantMergeChecksInput!
    ): BmsPosRestaurantCheckActionResult!
    bmsPosRestaurantCancelCheck(
      checkId: ID!
      input: BmsPosRestaurantCancelCheckInput!
    ): BmsPosRestaurantCheckActionResult!
    bmsPosRestaurantSettleCheck(
      checkId: ID!
      input: BmsPosRestaurantSettleCheckInput!
    ): BmsPosRestaurantCheckActionResult!
    bmsPosRestaurantAcceptIncomingOrder(
      input: BmsPosRestaurantAcceptIncomingOrderInput!
    ): BmsPosRestaurantIncomingActionResult!
    bmsPosRestaurantSetOrderingPaused(
      input: BmsPosRestaurantSetOrderingPausedInput!
    ): BmsPosRestaurantIncomingActionResult!
    bmsPosRestaurantCancelOrderLines(
      input: BmsPosRestaurantCancelOrderLinesInput!
    ): BmsPosRestaurantIncomingActionResult!
    bmsPosRestaurantAcceptQrSubmission(
      input: BmsPosRestaurantQrSubmissionInput!
    ): BmsPosRestaurantQrActionResult!
    bmsPosRestaurantRejectQrSubmission(
      input: BmsPosRestaurantRejectQrSubmissionInput!
    ): BmsPosRestaurantQrActionResult!
    bmsPosRestaurantContactRequest(
      input: BmsPosRestaurantRequestDecisionInput!
    ): BmsPosRestaurantRequestActionResult!
    bmsPosRestaurantConfirmRequest(
      input: BmsPosRestaurantRequestDecisionInput!
    ): BmsPosRestaurantRequestActionResult!
    bmsPosRestaurantCancelRequest(
      input: BmsPosRestaurantRequestDecisionInput!
    ): BmsPosRestaurantRequestActionResult!
    bmsPosRestaurantAcknowledgeServiceCall(
      input: BmsPosRestaurantServiceCallInput!
    ): BmsPosRestaurantServiceCallActionResult!
    bmsPosRestaurantCompleteServiceCall(
      input: BmsPosRestaurantServiceCallInput!
    ): BmsPosRestaurantServiceCallActionResult!
    bmsPosRestaurantAddWaitlistEntry(
      input: BmsPosRestaurantAddWaitlistInput!
    ): BmsPosRestaurantWaitlistActionResult!
    bmsPosRestaurantCallWaitlistEntry(
      input: BmsPosRestaurantWaitlistEntryInput!
    ): BmsPosRestaurantWaitlistActionResult!
    bmsPosRestaurantCancelWaitlistEntry(
      input: BmsPosRestaurantCloseWaitlistInput!
    ): BmsPosRestaurantWaitlistActionResult!
    bmsPosRestaurantNoShowWaitlistEntry(
      input: BmsPosRestaurantCloseWaitlistInput!
    ): BmsPosRestaurantWaitlistActionResult!
    bmsPosRestaurantSeatWaitlistEntry(
      input: BmsPosRestaurantSeatWaitlistInput!
    ): BmsPosRestaurantWaitlistActionResult!
    bmsPosRestaurantCheckAction(
      checkId: ID!
      input: BmsPosRestaurantCheckActionInput!
    ): BmsPosRestaurantCheckActionResult!
      @deprecated(reason: "Use the named restaurant check mutations")
    bmsPosRestaurantIncomingAction(
      input: BmsPosRestaurantIncomingActionInput!
    ): BmsPosRestaurantIncomingActionResult!
      @deprecated(reason: "Use the named incoming-order mutations")
    bmsPosRestaurantQrOrderAction(
      input: BmsPosRestaurantQrOrderActionInput!
    ): BmsPosRestaurantQrActionResult!
      @deprecated(reason: "Use the named QR-submission mutations")
    bmsPosRestaurantKioskPreview(
      input: BmsPosRestaurantKioskPreviewInput!
    ): BmsPosRestaurantKioskPreview!
    bmsPosRestaurantKioskAccept(
      input: BmsPosRestaurantKioskAcceptInput!
    ): BmsPosRestaurantKioskDecisionResult!
    bmsPosRestaurantKioskReject(
      input: BmsPosRestaurantKioskRejectInput!
    ): BmsPosRestaurantKioskDecisionResult!
    bmsPosRestaurantRequestAction(
      input: BmsPosRestaurantRequestActionInput!
    ): BmsPosRestaurantRequestActionResult!
      @deprecated(
        reason: "Use bmsPosRestaurantRequests or a named request decision mutation"
      )
    bmsPosRestaurantServiceCallAction(
      input: BmsPosRestaurantServiceCallActionInput!
    ): BmsPosRestaurantServiceCallActionResult!
      @deprecated(reason: "Use the named service-call mutations")
    bmsPosPickupQueueAction(input: BmsPosPickupQueueActionInput!): BmsPosPickupQueueEntry!
    bmsPosRestaurantWaitlistAction(
      input: BmsPosRestaurantWaitlistActionInput!
    ): BmsPosRestaurantWaitlistActionResult!
      @deprecated(reason: "Use the named waitlist mutations")
  }
`;

function recordInput(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return badPosInput("input ไม่ถูกต้อง");
  return value as Record<string, unknown>;
}

function normalizeParkedCartOutput(value: unknown) {
  if (Array.isArray(value)) return { version: 2, lines: value };
  const cart =
    value && typeof value === "object"
      ? (value as Record<string, unknown>)
      : {};
  const rawReview =
    cart.pharmacyReview && typeof cart.pharmacyReview === "object"
      ? (cart.pharmacyReview as Record<string, unknown>)
      : null;
  const assessmentId =
    typeof rawReview?.assessmentId === "string"
      ? rawReview.assessmentId.trim()
      : "";
  const pharmacyReview = assessmentId
    ? {
        ...rawReview,
        assessmentId,
        caseCode:
          typeof rawReview?.caseCode === "string" && rawReview.caseCode.trim()
            ? rawReview.caseCode.trim()
            : assessmentId.slice(0, 8),
        requiresSafetyCheck: rawReview?.requiresSafetyCheck === true,
      }
    : null;
  return {
    ...cart,
    version: Number.isInteger(cart.version) ? Number(cart.version) : 2,
    lines: Array.isArray(cart.lines) ? cart.lines : [],
    pharmacyReview,
  };
}

function normalizeRestaurantRequestAction(result: any) {
  if (result?.reason && typeof result.reason === "object") {
    return { ...result, reason: null, failure: result.reason };
  }
  return result;
}

function textInput(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function uuidInput(value: unknown, message: string): string {
  const parsed = textInput(value);
  if (!isPosUuid(parsed)) return badPosInput(message);
  return parsed;
}

function optionalUuidInput(value: unknown, message: string): string | null {
  const parsed = textInput(value);
  if (!parsed) return null;
  if (!isPosUuid(parsed)) return badPosInput(message);
  return parsed;
}

type PosDeviceScope = {
  tenantId: string;
  locationId: string;
};

/**
 * ด่านของคำสั่งบอร์ดเกม — เครื่อง + คน + สิทธิ์ + กะ
 *
 * สิทธิ์ที่ต้องถือไม่ได้เขียนไว้ที่นี่ แต่อ่านจาก `BOARD_GAME_POS_ACTIONS` ซึ่งเป็นตารางเดียว
 * ที่ REST ฝั่งเบราว์เซอร์อ่านด้วย — ตัวตัดสินสิทธิ์สองชุดคือจุดที่สองฝั่งเริ่มอนุญาตไม่เท่ากัน
 */
async function boardGamePosAccess(
  ctx: unknown,
  rawInput: unknown,
  action: BoardGamePosAction,
): Promise<{
  scope: BoardGamePosScope;
  actorUserId: string;
  input: Record<string, unknown>;
}> {
  const device = requirePosDevice(ctx as any);
  const spec = BOARD_GAME_POS_ACTIONS[action];
  const input = recordInput(rawInput);
  const actor = await requirePosCashier(device, input, spec.permission);
  for (const permission of spec.extraPermissions(input)) {
    await requirePosPermissionForActor(device, actor.userId, permission);
  }
  const shift = spec.requiresOpenShift
    ? await requireOpenPosShift(device)
    : null;
  return {
    scope: {
      tenantId: device.tenantId,
      locationId: device.locationId,
      deviceId: device.id,
      shiftId: shift?.id ?? null,
    },
    actorUserId: actor.userId,
    input,
  };
}

async function requireStockTransferAtDevice(
  device: PosDeviceScope,
  transferIdInput: unknown,
  side: "SOURCE" | "DESTINATION",
) {
  const transferId = uuidInput(transferIdInput, "ใบโอนไม่ถูกต้อง");
  const transfer = await getStockTransfer(device.tenantId, transferId);
  const locationId =
    side === "SOURCE" ? transfer?.fromLocationId : transfer?.toLocationId;
  if (!transfer || locationId !== device.locationId) {
    throw mobileGraphqlError("ไม่พบใบโอนสำหรับสาขาของเครื่องนี้", "NOT_FOUND");
  }
  return { transferId, transfer };
}

async function requireStockCountAtDevice(
  device: PosDeviceScope,
  countIdInput: unknown,
) {
  const countId = uuidInput(countIdInput, "ใบนับสต็อกไม่ถูกต้อง");
  const count = await getStockCount(device.tenantId, countId);
  const { locationId: countLocationId = null } = count ?? {};
  if (!count || countLocationId !== device.locationId) {
    throw mobileGraphqlError(
      "ไม่พบใบนับสต็อกสำหรับสาขาของเครื่องนี้",
      "NOT_FOUND",
    );
  }
  return { countId, count };
}

function posIdempotencyKey(value: unknown): string {
  const key = textInput(value);
  if (key.length < 8 || key.length > 200) {
    return badPosInput("idempotencyKey ต้องยาว 8-200 ตัวอักษร");
  }
  return key;
}

function isIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000-"))
    return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return (
    !Number.isNaN(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}

function boundedLimit(
  value: number | null | undefined,
  fallback: number,
  maximum: number,
): number {
  if (value == null || !Number.isFinite(value)) return fallback;
  return Math.min(Math.max(Math.trunc(value), 1), maximum);
}

export const bmsPosDeviceResolvers = {
  BmsPosParkedSale: {
    cart(parent: { cart?: unknown }) {
      return normalizeParkedCartOutput(parent.cart);
    },
  },
  BmsPosParkActionResult: {
    cart(parent: { cart?: unknown }) {
      return normalizeParkedCartOutput(parent.cart);
    },
  },
  Query: {
    async bmsPosSaleRecovery(_parent: unknown, args: { input: unknown }, ctx: any) {
      const device = requirePosDevice(ctx);
      const input = recordInput(args.input);
      await requirePosCashier(device, input, "pos.sell");
      return recoverPosSaleByIdempotencyKey(
        device.tenantId,
        device.id,
        textInput(input.idempotencyKey),
      );
    },
    async bmsPosSession(_parent: unknown, _args: unknown, ctx: any) {
      const device = requirePosDevice(ctx);
      const [
        shift,
        location,
        cashiers,
        purchaseReceivers,
        approvers,
        kitchenOperators,
        vat,
        store,
        storeName,
      ] = await Promise.all([
        getOpenPosShift(device.tenantId, device.id),
        getLocation(device.tenantId, device.locationId),
        listPosCashiers(device.tenantId),
        listPosPurchaseReceivers(device.tenantId),
        listPosApprovers(device.tenantId),
        listPosKitchenOperators(device.tenantId),
        getVatSettings(device.tenantId),
        getStoreProfile(device.tenantId),
        getTenantName(device.tenantId),
      ]);
      const shiftReturnSummary = shift
        ? await getPosShiftReturnSummary(device.tenantId, device.id, shift.id)
        : {
            returnCount: 0,
            returnTotal: 0,
            settledTotal: 0,
            pendingTotal: 0,
            pendingCount: 0,
          };
      return {
        device: {
          id: device.id,
          code: device.code,
          name: device.name,
          registeredPosNo: device.registeredPosNo,
          scanner: {
            mode: device.scannerMode,
            prefixKey: device.scannerPrefixKey,
            suffixKey: device.scannerSuffixKey,
            maxGapMs: device.scannerMaxGapMs,
          },
        },
        location: location
          ? {
              id: location.id,
              name: location.name,
              branchCode: location.branchCode,
              vatCode: location.vatCode,
              pharmacistName: location.pharmacistName,
              pickupQueue: location.pickupQueue,
            }
          : null,
        shift,
        shiftReturnSummary,
        cashiers,
        purchaseReceivers,
        approvers,
        kitchenOperators,
        store: {
          name: storeName,
          businessHours: store.businessHours,
          website: store.website,
          taxId: store.taxId,
          receiptLanguageMode: store.receiptLanguageMode,
          address: store.address,
          phone: store.phone,
          logoUrl: store.logoUrl,
          customerDisplayBackgroundUrl: store.customerDisplayBackgroundUrl,
          customerDisplayPromoSlides: store.customerDisplayPromoSlides,
          customerDisplayPromoIntervalSeconds: store.customerDisplayPromoIntervalSeconds,
          paymentQr: configuredPosPaymentQr(store.paymentAccounts),
        },
        surface:
          store.businessArchetype === "restaurant" ? "restaurant" : "retail",
        businessArchetype: store.businessArchetype ?? null,
        vat: {
          registered: vat.vatRegistered,
          priceIncludesVat: vat.priceIncludesVat,
          rate: vat.vatRate,
          calendarEra: vat.calendarEra,
          cashRounding: vat.cashRounding,
        },
      };
    },

    async bmsPosCatalogSearch(
      _parent: unknown,
      args: { q?: string | null },
      ctx: any,
    ) {
      const device = requirePosDevice(ctx);
      const q = normalizePosSearchQuery(args.q);
      const { items } = await listSellableProducts(device.tenantId, {
        search: q || undefined,
        inStockOnly: true,
        sort: q ? "relevance" : "availability",
        limit: 20,
        locationId: device.locationId,
        salesSurface: "RETAIL_POS",
      });
      const imagesBySku = await listPrimaryProductImages(
        device.tenantId,
        items.map((item) => item.sku),
      );
      return {
        items: items.map((item) => ({
          sku: item.sku,
          name: item.name,
          price: item.price,
          availableTotal: item.availableTotal,
          availability: item.availability,
          availableSizes: item.availableSizes,
          imageUrl: imagesBySku.get(item.sku) ?? null,
        })),
      };
    },

    async bmsPosScan(
      _parent: unknown,
      args: {
        code: string;
        size?: string | null;
        packCode?: string | null;
        surface?: string | null;
        withImage?: boolean | null;
      },
      ctx: any,
    ) {
      const device = requirePosDevice(ctx);
      const code = String(args.code ?? "").trim();
      if (!code) return badPosInput("ต้องระบุ code");
      let hit: Awaited<ReturnType<typeof resolvePosScan>>;
      try {
        hit = await resolvePosScan(device.tenantId, code, {
          size: args.size?.trim() || null,
          locationId: device.locationId,
          packCode: args.packCode?.trim() || null,
          surface:
            args.surface?.trim().toUpperCase() === "RESTAURANT_POS"
              ? "RESTAURANT_POS"
              : "RETAIL_POS",
        });
      } catch (error) {
        if (!isPosVariantSelectionRequiredError(error)) throw error;
        const [variants, images] = await Promise.all([
          listPosVariantChoices(device.tenantId, error.sku, device.locationId),
          listPrimaryProductImages(device.tenantId, [error.sku]),
        ]);
        throw mobileGraphqlError(error.message, "CONFLICT", {
          reason: "VARIANT_SELECTION_REQUIRED",
          scanCode: code,
          sku: error.sku,
          selection: {
            scanCode: code,
            sku: error.sku,
            productName: error.productName,
            imageUrl: images.get(error.sku) ?? null,
            variants,
          },
        });
      }
      if (!hit) {
        throw mobileGraphqlError("ไม่พบสินค้าจากรหัสนี้", "NOT_FOUND", {
          scanCode: code,
        });
      }
      const [available, stockTracked, imageUrl] = await Promise.all([
        getPosVariantAvailable(
          device.tenantId,
          device.locationId,
          hit.sku,
          hit.size,
        ),
        isPosVariantStockTracked(device.tenantId, hit.sku),
        args.withImage
          ? listPrimaryProductImages(device.tenantId, [hit.sku]).then(
              (images) => images.get(hit.sku) ?? null,
            )
          : Promise.resolve(undefined),
      ]);
      return {
        ...hit,
        available,
        stockTracked,
        ...(args.withImage ? { imageUrl: imageUrl ?? null } : {}),
      };
    },

    async bmsPosLastSale(_parent: unknown, _args: unknown, ctx: any) {
      const device = requirePosDevice(ctx);
      const [sale, location, vat] = await Promise.all([
        getLatestPosSale(device.tenantId, device.id),
        getLocation(device.tenantId, device.locationId),
        getVatSettings(device.tenantId),
      ]);
      return sale
        ? decoratePosSale(sale as Record<string, unknown>, {
            storeName: location?.name ?? null,
            branchCode: location?.branchCode ?? null,
            posLabel: device.registeredPosNo ?? device.code,
            vatRegistered: vat.vatRegistered,
          })
        : null;
    },

    async bmsPosRecentSales(
      _parent: unknown,
      args: {
        q?: string | null;
        limit?: number | null;
        deviceOnly?: boolean | null;
      },
      ctx: any,
    ) {
      const device = requirePosDevice(ctx);
      const q = normalizePosSearchQuery(args.q);
      const sales = await listRecentPosSales(
        device.tenantId,
        device.id,
        boundedLimit(args.limit, 5, 50),
        {
          query: q || null,
          locationId: device.locationId,
          deviceOnly: args.deviceOnly === true,
        },
      );
      const depositMatches =
        sales.length === 0 && q
          ? await searchDeposits(device.tenantId, q, {
              locationId: device.locationId,
              limit: 5,
            })
          : [];
      return { sales, depositMatches };
    },

    async bmsPosParkedSales(_parent: unknown, _args: unknown, ctx: any) {
      const device = requirePosDevice(ctx);
      const shift = await requireOpenPosShift(device);
      return { parked: await listParkedSales(device.tenantId, shift.id) };
    },

    async bmsPosCashMovements(_parent: unknown, _args: unknown, ctx: any) {
      const device = requirePosDevice(ctx);
      const shift = await requireOpenPosShift(device);
      return { movements: await listCashMovements(device.tenantId, shift.id) };
    },

    async bmsPosNoSales(_parent: unknown, _args: unknown, ctx: any) {
      const device = requirePosDevice(ctx);
      const shift = await requireOpenPosShift(device);
      return { noSales: await listNoSales(device.tenantId, shift.id) };
    },

    async bmsPosDeposits(
      _parent: unknown,
      args: { q?: string | null },
      ctx: any,
    ) {
      const device = requirePosDevice(ctx);
      const q = args.q?.trim() ?? "";
      const [deposits, candidateOrders, searchResults] = await Promise.all([
        listDeposits(device.tenantId, "OPEN", {
          locationId: device.locationId,
        }),
        listDepositCandidateOrders(device.tenantId, device.locationId),
        q
          ? searchDeposits(device.tenantId, q, {
              locationId: device.locationId,
            })
          : Promise.resolve([]),
      ]);
      return {
        deposits,
        candidateOrders,
        searchResults,
        searchQuery: q || null,
      };
    },

    async bmsPosExpenses(
      _parent: unknown,
      args: { credentials: PosCashierCredentials },
      ctx: any,
    ) {
      const device = requirePosDevice(ctx);
      const actor = await requirePosCashier(
        device,
        args.credentials,
        "pos.expense.create",
      );
      const shift = await requireOpenPosShift(device);
      const [expenses, wallet, canUsePersonalFunds, canManagePettyCash] =
        await Promise.all([
          listPosExpenses(device.tenantId, shift.id, device.id),
          getPosPettyCashWallet(device.tenantId, device.locationId),
          cashierHasPermission(
            device.tenantId,
            actor.userId,
            "pos.expense.personal",
          ),
          cashierHasPermission(
            device.tenantId,
            actor.userId,
            "pos.petty_cash.manage",
          ),
        ]);
      return {
        expenses,
        categories: POS_EXPENSE_CATEGORIES,
        canUsePersonalFunds,
        canManagePettyCash,
        pettyCashWallet: wallet,
      };
    },

    async bmsPosKitchenTickets(
      _parent: unknown,
      args: { status?: string | null; limit?: number | null },
      ctx: any,
    ) {
      const device = requirePosDevice(ctx);
      const status = args.status?.trim().toUpperCase() || null;
      const [tickets, stationSlas, stations] = await Promise.all([
        listKitchenTickets(
          device.tenantId,
          status,
          boundedLimit(args.limit, 100, 200),
          device.locationId,
        ),
        getKitchenStationSlaMap(device.tenantId),
        listKitchenStations(device.tenantId, {
          locationId: device.locationId,
        }).catch(() => []),
      ]);
      return {
        tickets,
        stationSlas: Object.entries(stationSlas).map(([stationRef, sla]) => ({
          stationRef,
          warnMinutes: sla.warnMinutes,
          lateMinutes: sla.lateMinutes,
        })),
        stations: stations.map((station) => ({
          id: station.id,
          name: station.name,
          sortOrder: station.sortOrder,
        })),
        generatedAt: new Date().toISOString(),
      };
    },

    async bmsPosRestaurantFloor(_parent: unknown, _args: unknown, ctx: any) {
      const device = requirePosDevice(ctx);
      return listRestaurantFloor(device.tenantId, device.locationId);
    },

    async bmsPosRestaurantMenu(_parent: unknown, _args: unknown, ctx: any) {
      const device = requirePosDevice(ctx);
      return {
        items: await listRestaurantMenu(device.tenantId, device.locationId),
      };
    },

    async bmsPosRestaurantCheck(
      _parent: unknown,
      args: { id: string },
      ctx: any,
    ) {
      const device = requirePosDevice(ctx);
      return getRestaurantCheck(
        device.tenantId,
        uuidInput(args.id, "บิลโต๊ะไม่ถูกต้อง"),
        device.locationId,
      );
    },

    async bmsPosRestaurantIncoming(_parent: unknown, _args: unknown, ctx: any) {
      const device = requirePosDevice(ctx);
      const [orders, refunds, config] = await Promise.all([
        listIncomingRestaurantOrders(device.tenantId, device.locationId),
        listPendingRestaurantRefunds(device.tenantId, device.locationId),
        getRestaurantOrderingConfig(device.tenantId),
      ]);
      return { orders, refunds, config };
    },

    async bmsPosRestaurantQrOrders(_parent: unknown, _args: unknown, ctx: any) {
      const device = requirePosDevice(ctx);
      return {
        submissions: await listRestaurantQrSubmissions(
          device.tenantId,
          device.locationId,
        ),
      };
    },

    async bmsPosRestaurantKioskOrders(
      _parent: unknown,
      args: { requestCode?: string | null },
      ctx: any,
    ) {
      const device = requirePosDevice(ctx);
      const [state, submissions] = await Promise.all([
        restaurantKioskState(device.tenantId, device.locationId),
        listRestaurantKioskSubmissions(
          device.tenantId,
          device.locationId,
          args.requestCode ?? undefined,
        ),
      ]);
      return {
        active: state.active,
        pendingCount: state.pendingCount,
        openShiftCount: state.openShiftCount,
        submissions,
      };
    },

    async bmsPosRestaurantServiceCalls(
      _parent: unknown,
      _args: unknown,
      ctx: any,
    ) {
      const device = requirePosDevice(ctx);
      return {
        calls: await listRestaurantServiceCalls(
          device.tenantId,
          device.locationId,
        ),
      };
    },

    async bmsPosRestaurantWaitlist(_parent: unknown, _args: unknown, ctx: any) {
      const device = requirePosDevice(ctx);
      return listRestaurantWaitlist(device.tenantId, device.locationId);
    },

    async bmsPosPickupQueue(_parent: unknown, _args: unknown, ctx: any) {
      const device = requirePosDevice(ctx);
      return listPickupQueue(device.tenantId, device.locationId);
    },

    async bmsPosMemberSearch(
      _parent: unknown,
      args: { q?: string | null; amount?: number | null },
      ctx: any,
    ) {
      const device = requirePosDevice(ctx);
      const amount =
        Number.isFinite(args.amount) && Number(args.amount) > 0
          ? Math.round(Number(args.amount) * 100) / 100
          : null;
      const settings = await getLoyaltySettings(device.tenantId);
      const earn =
        amount == null
          ? null
          : evaluatePointsEarn(settings, {
              netTotal: amount,
              discountAmount: 0,
            });
      const loyalty = {
        enabled: settings.enabled,
        pointsForAmount: earn?.points ?? null,
        block: earn?.block ?? null,
      };
      const q = args.q?.trim() ?? "";
      if (q.length < 3) return { members: [], loyalty };
      const members = await searchMembers(device.tenantId, q, 10);
      return { members: members.map(toPosMemberSummary), loyalty };
    },

    async bmsPosShiftHistory(
      _parent: unknown,
      args: { credentials: PosCashierCredentials },
      ctx: any,
    ) {
      const device = requirePosDevice(ctx);
      await requirePosCashier(device, args.credentials, "pos.shift.report");
      return {
        shifts: await listPosShiftHistory(device.tenantId, device.id, 12),
      };
    },

    async bmsPosShiftReport(
      _parent: unknown,
      args: {
        credentials: PosCashierCredentials;
        shiftId?: string | null;
      },
      ctx: any,
    ) {
      const device = requirePosDevice(ctx);
      await requirePosCashier(device, args.credentials, "pos.shift.report");
      const shiftId =
        optionalUuidInput(args.shiftId, "กะไม่ถูกต้อง") ??
        (await getOpenPosShift(device.tenantId, device.id))?.id ??
        null;
      if (!shiftId) throw mobileGraphqlError("ไม่พบกะ", "NOT_FOUND");
      const report = await getPosShiftReport(
        device.tenantId,
        shiftId,
        device.id,
      );
      if (!report) throw mobileGraphqlError("ไม่พบกะ", "NOT_FOUND");
      return {
        report,
        receivables: await getArShiftSummary(device.tenantId, shiftId),
      };
    },

    async bmsPosArAccount(
      _parent: unknown,
      args: {
        credentials: PosCashierCredentials;
        customerId: string;
      },
      ctx: any,
    ) {
      const device = requirePosDevice(ctx);
      await requirePosCashier(device, args.credentials, "ar.view");
      const customerId = uuidInput(args.customerId, "ลูกค้าไม่ถูกต้อง");
      const account = await getArAccountByCustomer(device.tenantId, customerId);
      if (!account) return { account: null, invoices: [] };
      return {
        account,
        invoices: await listArInvoices(device.tenantId, {
          accountId: account.id,
          openOnly: true,
          limit: 50,
        }),
      };
    },

    async bmsPosStoreCredit(
      _parent: unknown,
      args: {
        credentials: PosCashierCredentials;
        code: string;
      },
      ctx: any,
    ) {
      const device = requirePosDevice(ctx);
      await requirePosCashier(device, args.credentials, "storecredit.redeem");
      if (!args.code.trim()) return badPosInput("ต้องระบุโค้ดบัตร");
      const credit = await findStoreCredit(device.tenantId, args.code);
      if (!credit) throw mobileGraphqlError("ไม่พบบัตรนี้", "NOT_FOUND");
      return {
        credit: {
          code: credit.code,
          balance: credit.balance,
          status: credit.status,
          expiresAt: credit.expiresAt,
          customerName: credit.customerName,
        },
      };
    },

    async bmsPosPurchaseOrders(
      _parent: unknown,
      args: { credentials: PosCashierCredentials },
      ctx: any,
    ) {
      const device = requirePosDevice(ctx);
      await requirePosCashier(device, args.credentials, "purchase.receive");
      return {
        orders: await listReceivablePurchaseOrders(device.tenantId, 50),
      };
    },

    async bmsPosPurchaseOrder(
      _parent: unknown,
      args: {
        credentials: PosCashierCredentials;
        poId: string;
      },
      ctx: any,
    ) {
      const device = requirePosDevice(ctx);
      await requirePosCashier(device, args.credentials, "purchase.receive");
      const order = await getPurchaseOrder(
        device.tenantId,
        uuidInput(args.poId, "ใบสั่งซื้อไม่ถูกต้อง"),
      );
      if (!order) throw mobileGraphqlError("ไม่พบใบสั่งซื้อ", "NOT_FOUND");
      if (order.status !== "OPEN" && order.status !== "PARTIAL") {
        throw mobileGraphqlError(
          "ใบสั่งซื้อนี้รับครบหรือถูกยกเลิกแล้ว กรุณาโหลดใบสั่งซื้อค้างรับใหม่",
          "CONFLICT",
          { reason: "INVALID_STATE" },
        );
      }
      return order;
    },

    async bmsPosRestaurantRequests(
      _parent: unknown,
      args: { credentials: PosCashierCredentials },
      ctx: any,
    ) {
      const device = requirePosDevice(ctx);
      const actor = await requirePosCashier(
        device,
        args.credentials,
        "pos.sell",
      );
      await requireOpenPosShift(device);
      return {
        requests: await listRestaurantRequests({
          tenantId: device.tenantId,
          locationId: device.locationId,
          actorUserId: actor.userId,
        }),
      };
    },

    async bmsPosMemberPreview(
      _parent: unknown,
      args: { input: unknown },
      ctx: any,
    ) {
      const device = requirePosDevice(ctx);
      const input = recordInput(args.input);
      const subtotal = Number(input.subtotal);
      if (!Number.isFinite(subtotal) || subtotal < 0)
        return badPosInput("subtotal ไม่ถูกต้อง");
      const customerId = optionalUuidInput(
        input.customerId,
        "ลูกค้าไม่ถูกต้อง",
      );
      const pointsRequested = Number.isFinite(Number(input.pointsToRedeem))
        ? Number(input.pointsToRedeem)
        : 0;
      const couponCode = textInput(input.couponCode);
      const manualRaw = Number(input.manualDiscount);
      const manualDiscount =
        Number.isFinite(manualRaw) && manualRaw > 0
          ? Math.round(manualRaw * 100) / 100
          : 0;
      const restaurantCheckId = optionalUuidInput(
        input.restaurantCheckId,
        "บิลโต๊ะไม่ถูกต้อง",
      );
      if (restaurantCheckId) {
        const preview = await previewRestaurantPosPricing({
          tenantId: device.tenantId,
          locationId: device.locationId,
          checkId: restaurantCheckId,
          customerId,
          couponCode,
          pointsToRedeem: pointsRequested,
          manualDiscount,
        });
        return {
          ...preview,
          member: preview.member ? toPosMemberSummary(preview.member) : null,
        };
      }
      const boardGameBillingGroupId = optionalUuidInput(
        input.boardGameBillingGroupId,
        "กลุ่มบิลบอร์ดเกมไม่ถูกต้อง",
      );
      if (boardGameBillingGroupId) {
        const shift = await requireOpenPosShift(device);
        const preview = await previewBoardGamePosPricing({
          tenantId: device.tenantId,
          locationId: device.locationId,
          deviceId: device.id,
          shiftId: shift.id,
          actorUserId: shift.openedBy,
          billingGroupId: boardGameBillingGroupId,
          lines: parsePosSaleLines(input.lines),
          customerId,
          couponCode,
          pointsToRedeem: pointsRequested,
          manualDiscount,
          extraLines: parsePosExtraLines(input.extraLines),
        });
        return {
          ...preview,
          member: preview.member ? toPosMemberSummary(preview.member) : null,
        };
      }
      let couponDiscount = 0;
      let couponError: string | null = null;
      if (couponCode) {
        const check = await previewCouponForCustomer(
          device.tenantId,
          couponCode,
          customerId,
          subtotal,
          device.locationId,
        );
        if (check.ok) couponDiscount = check.discount;
        else couponError = check.reason;
      }
      const preview = await previewMemberDiscount({
        tenantId: device.tenantId,
        customerId,
        subtotal,
        pointsRequested,
        couponDiscount,
        manualDiscount,
      });
      return {
        status: couponError ? "COUPON_INVALID" : "READY",
        reason: couponError,
        ...preview,
        member: preview.member ? toPosMemberSummary(preview.member) : null,
        couponError,
      };
    },

    async bmsPosStockTransfers(
      _parent: unknown,
      args: { credentials: PosCashierCredentials },
      ctx: any,
    ) {
      const device = requirePosDevice(ctx);
      await requirePosCashier(device, args.credentials, "inventory.transfer");
      const [transfers, locations, overview] = await Promise.all([
        listStockTransfers(device.tenantId, null, 200, null, device.locationId),
        listLocations(device.tenantId),
        getBranchStockOverview(device.tenantId, device.locationId),
      ]);
      return {
        transfers: transfers.filter(
          (transfer) =>
            transfer.fromLocationId === device.locationId ||
            transfer.toLocationId === device.locationId,
        ),
        destinations: locations.filter(
          (location) => location.active && location.id !== device.locationId,
        ),
        deviceLocationId: device.locationId,
        summary: {
          sellableSkuCount: overview.sellableSkuCount,
          lowStockCount: overview.lowStockCount,
        },
        lowStock: overview.lowStock,
      };
    },

    async bmsPosStockCounts(
      _parent: unknown,
      args: { credentials: PosCashierCredentials },
      ctx: any,
    ) {
      const device = requirePosDevice(ctx);
      await requirePosCashier(device, args.credentials, "inventory.count");
      const counts = await listStockCounts(
        device.tenantId,
        null,
        200,
        null,
        device.locationId,
      );
      return {
        counts: counts.filter(
          ({ locationId }) => locationId === device.locationId,
        ),
        deviceLocationId: device.locationId,
      };
    },

    async bmsPosStockSearch(
      _parent: unknown,
      args: {
        credentials: PosCashierCredentials;
        q?: unknown;
        limit?: number | null;
        offset?: number | null;
      },
      ctx: any,
    ) {
      const device = requirePosDevice(ctx);
      await requirePosCashier(device, args.credentials, "product.view");
      const search = typeof args.q === "string" ? args.q.trim() : "";
      if (search.length > 200)
        return badPosInput("คำค้นหาต้องไม่เกิน 200 ตัวอักษร");
      const offset = Math.trunc(Number(args.offset ?? 0));
      if (!Number.isFinite(offset) || offset < 0 || offset > 100_000) {
        return badPosInput("offset ไม่ถูกต้อง");
      }
      return searchBranchStock({
        tenantId: device.tenantId,
        locationId: device.locationId,
        search,
        limit: boundedLimit(args.limit, 30, 50),
        offset,
      });
    },

    async bmsPosBoardGameWorkspace(
      _parent: unknown,
      args: { credentials: PosCashierCredentials },
      ctx: any,
    ) {
      const { scope } = await boardGamePosAccess(
        ctx,
        args.credentials,
        "workspace",
      );
      return loadBoardGamePosWorkspace(scope);
    },

    async bmsPosBoardGameSession(
      _parent: unknown,
      args: { credentials: PosCashierCredentials; id: string },
      ctx: any,
    ) {
      const { scope } = await boardGamePosAccess(
        ctx,
        args.credentials,
        "session",
      );
      return loadBoardGamePosSession(scope, args.id);
    },

    async bmsPosBoardGameCheckout(
      _parent: unknown,
      args: { credentials: PosCashierCredentials; id: string },
      ctx: any,
    ) {
      const { scope } = await boardGamePosAccess(
        ctx,
        args.credentials,
        "checkout",
      );
      return loadBoardGamePosCheckout(scope, args.id);
    },

    async bmsPosBoardGameServiceCalls(
      _parent: unknown,
      args: { credentials: PosCashierCredentials },
      ctx: any,
    ) {
      const { scope } = await boardGamePosAccess(
        ctx,
        args.credentials,
        "workspace",
      );
      return { calls: await loadBoardGamePosServiceCalls(scope) };
    },
  },

  Mutation: {
    async bmsPosVerifyCashier(
      _parent: unknown,
      args: { input: unknown },
      ctx: any,
    ) {
      const device = requirePosDevice(ctx);
      const input = recordInput(args.input);
      const actor = await requirePosCashier(device, input, "pos.sell");
      const cashiers = await listPosCashiers(device.tenantId);
      const cashier = cashiers.find(
        (candidate) => candidate.id === actor.userId,
      );
      if (!cashier) {
        throw mobileGraphqlError(
          "ไม่พบพนักงานที่ยืนยันแล้วในร้าน",
          "FORBIDDEN",
        );
      }
      return cashier;
    },

    async bmsPosSale(_parent: unknown, args: { input: unknown }, ctx: any) {
      const device = requirePosDevice(ctx);
      const input = recordInput(args.input);
      const actor = await requirePosCashier(device, input, "pos.sell");
      const idempotencyKey = textInput(input.idempotencyKey);
      if (!idempotencyKey || idempotencyKey.length > 240) {
        return badPosInput(
          "idempotencyKey จำเป็นและต้องยาวไม่เกิน 240 ตัวอักษร",
        );
      }

      const mode = input.mode === "DEPOSIT" ? "DEPOSIT" : "SALE";
      if (
        mode === "DEPOSIT" &&
        !(await cashierHasPermission(
          device.tenantId,
          actor.userId,
          "pos.deposit.take",
        ))
      ) {
        throw mobileGraphqlError("ไม่มีสิทธิ์รับมัดจำ", "FORBIDDEN", {
          permission: "pos.deposit.take",
        });
      }
      const lines = parsePosSaleLines(input.lines);
      const parsedOpenItems = parsePosOpenItems(input.openItems);
      if (!parsedOpenItems.ok) return badPosInput(parsedOpenItems.reason);
      const openItems = parsedOpenItems.items;
      if (openItems.length && !(await cashierHasPermission(device.tenantId, actor.userId, "pos.open_item.sell"))) {
        throw mobileGraphqlError("ไม่มีสิทธิ์ขายสินค้าชั่วคราว", "FORBIDDEN", {
          permission: "pos.open_item.sell",
        });
      }
      const boardGameBillingGroupId = optionalUuidInput(
        input.boardGameBillingGroupId,
        "session บอร์ดเกมไม่ถูกต้อง",
      );
      if (!lines.length && !boardGameBillingGroupId && !openItems.length)
        return badPosInput(
          "ต้องมีรายการสินค้าหรือ session บอร์ดเกมอย่างน้อย 1 รายการ",
        );
      if (mode === "DEPOSIT" && boardGameBillingGroupId)
        return badPosInput("ค่าเล่นบอร์ดเกมต้องชำระเต็มจำนวน");
      // `9.92`: บิลที่ member pass ครอบคลุมเต็มจำนวนมีค่า ฿0 และต้องส่ง payment ว่างได้
      // เฉพาะเมื่อมี billing-group id เท่านั้น · recordPosSale ยังล็อกกลุ่มและตรวจยอดจริงซ้ำ
      // ดังนั้นการส่ง [] มากับบิลที่ยังค้างเงินจะจบที่ PAYMENT_MISMATCH ไม่ใช่ขายฟรี
      const parsedPayments = parsePosPayments(input.payments, {
        allowEmpty: Boolean(boardGameBillingGroupId),
      });
      if (!parsedPayments.ok) return badPosInput(parsedPayments.error);

      let manualApproval: {
        amount: number;
        userId: string;
        reason: string;
      } | null = null;
      const requestedDiscount =
        Math.round(Number(input.manualDiscount ?? 0) * 100) / 100;
      if (Number.isFinite(requestedDiscount) && requestedDiscount > 0) {
        const reason = textInput(input.discountReason);
        if (!reason) return badPosInput("ส่วนลดหน้าร้านต้องระบุเหตุผล");
        if (reason.length > 200) return badPosInput("เหตุผลส่วนลดยาวเกินไป");
        const approver = await requirePosSecondPerson(
          device,
          actor.userId,
          {
            userId: input.discountApproverUserId,
            pin: input.discountApproverPin,
          },
          "pos.discount.approve",
          {
            required: "ส่วนลดหน้าร้านต้องให้ผู้มีสิทธิ์อนุมัติกด PIN",
            samePerson: "ผู้อนุมัติส่วนลดต้องเป็นคนละคนกับพนักงานขาย",
          },
        );
        manualApproval = {
          amount: requestedDiscount,
          userId: approver.userId,
          reason,
        };
      }

      let creditApprovedBy: string | null = null;
      const wantsCredit = parsedPayments.payments.some(
        (payment) => payment.method === "CREDIT",
      );
      if (wantsCredit) {
        if (mode === "DEPOSIT")
          return badPosInput("มัดจำเป็นการรับเงิน ไม่ใช่การขายเชื่อ");
        if (
          await cashierHasPermission(device.tenantId, actor.userId, "ar.sell")
        ) {
          creditApprovedBy = actor.userId;
        } else {
          const creditApprover = await requirePosCashier(
            device,
            {
              cashierUserId: input.creditApproverUserId,
              pin: input.creditApproverPin,
            },
            "ar.sell",
          );
          creditApprovedBy = creditApprover.userId;
        }
      }

      let pharmacistCounterAuthorization: {
        pharmacistUserId: string;
        note?: string | null;
      } | null = null;
      const pharmacistId = optionalUuidInput(
        input.pharmacistAuthorizerUserId,
        "เภสัชกรไม่ถูกต้อง",
      );
      if (pharmacistId) {
        const note = textInput(input.pharmacistAuthorizationNote);
        if (note.length > 500) return badPosInput("บันทึกของเภสัชกรยาวเกินไป");
        const pharmacist =
          pharmacistId === actor.userId
            ? actor
            : await verifyCashierPin(
                device.tenantId,
                pharmacistId,
                typeof input.pharmacistAuthorizerPin === "string"
                  ? input.pharmacistAuthorizerPin
                  : "",
              );
        if (!pharmacist.ok) {
          throw mobileGraphqlError("PIN ของเภสัชกรไม่ถูกต้อง", "FORBIDDEN", {
            reason: pharmacist.reason,
          });
        }
        if (!pharmacist.isPharmacist) {
          throw mobileGraphqlError(
            "คนนี้ไม่ได้บันทึกว่าเป็นเภสัชกรผู้มีใบอนุญาต",
            "FORBIDDEN",
            {
              reason: "NOT_LICENSED_PHARMACIST",
            },
          );
        }
        pharmacistCounterAuthorization = {
          pharmacistUserId: pharmacist.userId,
          note: note || null,
        };
      }

      // The current shift is authoritative. A supplied shiftId is accepted only as a retry hint
      // after a lost response; recordPosSale rechecks that it belongs to this device and key.
      const currentShift = await getOpenPosShift(device.tenantId, device.id);
      const shiftId =
        currentShift?.id ?? optionalUuidInput(input.shiftId, "กะไม่ถูกต้อง");
      if (!shiftId) {
        return { status: "SHIFT_NOT_OPEN" };
      }
      const profile = await getStoreProfile(device.tenantId);

      const saleResult = await recordPosSale({
        tenantId: device.tenantId,
        deviceId: device.id,
        shiftId,
        cashierUserId: actor.userId,
        idempotencyKey,
        offlineTenderedAt: textInput(input.offlineTenderedAt) || null,
        mode,
        lines,
        openItems,
        boardGameBillingGroupId,
        salesSurface:
          profile.businessArchetype === "restaurant"
            ? "RESTAURANT_POS"
            : "RETAIL_POS",
        payments: parsedPayments.payments,
        couponCode:
          typeof input.couponCode === "string" ? input.couponCode : null,
        depositCustomerNote:
          textInput(input.depositCustomerNote).slice(0, 200) || null,
        depositDueAt: textInput(input.depositDueAt) || null,
        customerId: optionalUuidInput(input.customerId, "ลูกค้าไม่ถูกต้อง"),
        pointsToRedeem: Number.isFinite(Number(input.pointsToRedeem))
          ? Number(input.pointsToRedeem)
          : null,
        extraLines: parsePosExtraLines(input.extraLines),
        manualDiscount: manualApproval?.amount ?? null,
        discountApprovedBy: manualApproval?.userId ?? null,
        discountReason: manualApproval?.reason ?? null,
        creditApprovedBy,
        pharmacyApprovedAssessmentId: optionalUuidInput(
          input.pharmacyApprovedAssessmentId,
          "เคสร้านยาไม่ถูกต้อง",
        ),
        pharmacistCounterAuthorization,
        pharmacyReviewAssessmentId: optionalUuidInput(
          input.pharmacyReviewAssessmentId,
          "เคสร้านยาไม่ถูกต้อง",
        ),
      });
      // เลขคิวรับของ (10.111) — ออกหลังบิล commit แล้ว ไม่ทำให้การขายล้มแม้ออกเลขไม่ได้
      if (saleResult.status === "SOLD") {
        return {
          ...saleResult,
          ...(await issuePickupQueueAfterSale({
            tenantId: device.tenantId,
            locationId: device.locationId,
            deviceId: device.id,
            orderId: String(saleResult.orderId),
            actorUserId: actor.userId,
            requested: input.pickupQueue === true,
            allowBranchDefault: !textInput(input.offlineTenderedAt),
          })),
        };
      }
      return saleResult;
    },

    async bmsPosShift(_parent: unknown, args: { input: unknown }, ctx: any) {
      const device = requirePosDevice(ctx);
      const input = recordInput(args.input);
      const action = textInput(input.action).toLowerCase();
      const credentials = {
        cashierUserId:
          textInput(input.cashierUserId) || textInput(input.userId),
        pin: input.pin,
      };
      if (action === "open") {
        const actor = await requirePosCashier(
          device,
          credentials,
          "pos.shift.open",
        );
        return openPosShift({
          tenantId: device.tenantId,
          deviceId: device.id,
          openedBy: actor.userId,
          openingFloat: drawerAmountInput(input.openingFloat, 0),
          pharmacistUserId: actor.isPharmacist ? actor.userId : null,
        });
      }
      if (action === "close") {
        const actor = await requirePosCashier(
          device,
          credentials,
          "pos.shift.close",
        );
        const shift = await requireOpenPosShift(device);
        const countedCash = drawerAmountInput(input.countedCash);
        if (!Number.isFinite(countedCash) || countedCash < 0)
          return badPosInput("ต้องระบุยอดเงินที่นับได้");
        return closePosShift({
          tenantId: device.tenantId,
          shiftId: shift.id,
          closedBy: actor.userId,
          countedCash,
          note: typeof input.note === "string" ? input.note : null,
        });
      }
      return badPosInput("action ต้องเป็น open หรือ close");
    },

    async bmsPosPark(_parent: unknown, args: { input: unknown }, ctx: any) {
      const device = requirePosDevice(ctx);
      const shift = await requireOpenPosShift(device);
      const input = recordInput(args.input);
      const action = textInput(input.action) || "park";
      if (action === "park") {
        const parkedBy = uuidInput(input.cashierUserId, "พนักงานไม่ถูกต้อง");
        return parkSale({
          tenantId: device.tenantId,
          deviceId: device.id,
          shiftId: shift.id,
          parkedBy,
          label: typeof input.label === "string" ? input.label : "",
          cart: input.cart,
          itemCount: Number(input.itemCount ?? 0),
          subtotalHint: Number(input.subtotalHint ?? 0),
        });
      }
      const parkedId = uuidInput(input.parkedId, "บิลที่พักไว้ไม่ถูกต้อง");
      if (action === "resume")
        return resumeParkedSale(device.tenantId, shift.id, parkedId);
      if (action === "drop") {
        const ok = await deleteParkedSale(device.tenantId, shift.id, parkedId);
        return { status: ok ? "DROPPED" : "NOT_FOUND" };
      }
      return badPosInput("action ไม่ถูกต้อง");
    },

    async bmsPosReturn(_parent: unknown, args: { input: unknown }, ctx: any) {
      const device = requirePosDevice(ctx);
      const input = recordInput(args.input);
      const actor = await requirePosCashier(device, input, "order.return");
      const orderId = uuidInput(input.orderId, "orderId ไม่ถูกต้อง");
      const mode = textInput(input.mode).toUpperCase();
      const note = textInput(input.note);
      const idempotencyKey = textInput(input.idempotencyKey);
      if (mode !== "FULL" && mode !== "PARTIAL")
        return badPosInput("mode ต้องเป็น FULL หรือ PARTIAL");
      if (
        !/^\[(DAMAGED|WRONG_ITEM|CUSTOMER_CHANGE|PRICE_ERROR|QUALITY_ISSUE|OTHER)\]\s+\S/.test(
          note,
        )
      ) {
        return badPosInput(
          "ต้องเลือกประเภทเหตุผลและระบุรายละเอียดการคืนสินค้า",
        );
      }
      if (!idempotencyKey || idempotencyKey.length > 240) {
        return badPosInput(
          "idempotencyKey จำเป็นและต้องยาวไม่เกิน 240 ตัวอักษร",
        );
      }
      const preferredRaw = textInput(input.preferredRefundMethod).toUpperCase();
      if (
        preferredRaw &&
        !PAYMENT_METHODS.includes(preferredRaw as PaymentMethod)
      ) {
        return badPosInput("preferredRefundMethod ไม่ใช่วิธีชำระเงินที่รองรับ");
      }
      const approvedByUserId = await verifyOptionalPosPerson(
        device,
        input.approvalUserId,
        input.approvalPin,
      );
      const rawLines = Array.isArray(input.lines) ? input.lines : [];
      const lines = parsePosReturnLines(rawLines);
      if (
        mode === "PARTIAL" &&
        (!lines || lines.length === 0)
      ) {
        return badPosInput("การคืนบางรายการต้องมี lines ที่ถูกต้องทุกบรรทัด");
      }
      if (mode === "FULL" && rawLines.length > 0)
        return badPosInput("การคืนทั้งบิลต้องไม่ส่ง lines");
      const shiftId =
        (await getOpenPosShift(device.tenantId, device.id))?.id ?? null;
      const common = {
        tenantId: device.tenantId,
        deviceId: device.id,
        shiftId,
        orderId,
        actorUserId: actor.userId,
        note,
        approvedByUserId,
        preferredRefundMethod: preferredRaw
          ? (preferredRaw as PaymentMethod)
          : null,
        idempotencyKey,
      };
      return mode === "PARTIAL"
        ? partiallyReturnPosSale({ ...common, lines: lines ?? [] })
        : returnPosSale(common);
    },

    async bmsPosBlindReturn(
      _parent: unknown,
      args: { input: unknown },
      ctx: any,
    ) {
      const device = requirePosDevice(ctx);
      const shift = await getOpenPosShift(device.tenantId, device.id);
      const input = recordInput(args.input);
      const actor = await requirePosCashier(device, input, "order.return");
      const approver = await requirePosSecondPerson(
        device,
        actor.userId,
        { userId: input.approverUserId, pin: input.approverPin },
        "pos.return.noreceipt",
        {
          required: "การคืนที่ไม่มีใบเสร็จต้องมีผู้อนุมัติกด PIN",
          samePerson: "ผู้อนุมัติต้องเป็นคนละคนกับพนักงานที่รับคืน",
        },
      );
      const idempotencyKey = textInput(input.idempotencyKey);
      if (!idempotencyKey || idempotencyKey.length > 240)
        return badPosInput("ต้องมี idempotencyKey");
      const result = await blindReturnPosSale({
        tenantId: device.tenantId,
        deviceId: device.id,
        // null still lets a retry find the return it already saved before the shift closed.
        shiftId: shift?.id ?? null,
        actorUserId: actor.userId,
        approvedByUserId: approver.userId,
        reason: typeof input.reason === "string" ? input.reason : "",
        customerId: optionalUuidInput(input.customerId, "ลูกค้าไม่ถูกต้อง"),
        customerNote:
          typeof input.customerNote === "string" ? input.customerNote : null,
        lines: Array.isArray(input.lines) ? (input.lines as any[]) : [],
        idempotencyKey,
      });
      if (result.status === "SHIFT_NOT_OPEN") await requireOpenPosShift(device);
      return result;
    },

    async bmsPosVoid(_parent: unknown, args: { input: unknown }, ctx: any) {
      const device = requirePosDevice(ctx);
      const shift = await requireOpenPosShift(device);
      const input = recordInput(args.input);
      const actor = await requirePosCashier(device, input, "order.return");
      const approver = await requirePosSecondPerson(
        device,
        actor.userId,
        { userId: input.approverUserId, pin: input.approverPin },
        "pos.void",
        {
          required: "ยกเลิกบิลต้องมีผู้อนุมัติกด PIN",
          samePerson: "ผู้อนุมัติยกเลิกบิลต้องเป็นคนละคนกับพนักงานขาย",
        },
      );
      const orderId = uuidInput(input.orderId, "บิลไม่ถูกต้อง");
      const reason = textInput(input.reason);
      const idempotencyKey = textInput(input.idempotencyKey);
      if (!idempotencyKey) return badPosInput("ต้องระบุบิลและ idempotencyKey");
      if (!reason) return badPosInput("ต้องระบุเหตุผลที่ยกเลิก");
      return voidPosSale({
        tenantId: device.tenantId,
        deviceId: device.id,
        shiftId: shift.id,
        orderId,
        actorUserId: actor.userId,
        approvedByUserId: approver.userId,
        reason,
        idempotencyKey,
      });
    },

    async bmsPosCompleteRefund(
      _parent: unknown,
      args: { input: unknown },
      ctx: any,
    ) {
      const device = requirePosDevice(ctx);
      const input = recordInput(args.input);
      const actor = await requirePosCashier(
        device,
        {
          cashierUserId:
            textInput(input.cashierUserId) || textInput(input.userId),
          pin: input.pin,
        },
        "payment.refund",
      );
      const allocationId = uuidInput(
        input.allocationId,
        "allocationId ไม่ถูกต้อง",
      );
      const shiftId =
        (await getOpenPosShift(device.tenantId, device.id))?.id ?? null;
      return completePosRefundAllocation({
        tenantId: device.tenantId,
        deviceId: device.id,
        locationId: device.locationId,
        shiftId,
        allocationId,
        actorUserId: actor.userId,
        externalRef:
          typeof input.externalRef === "string" ? input.externalRef : null,
      });
    },

    async bmsPosCashMovement(
      _parent: unknown,
      args: { input: unknown },
      ctx: any,
    ) {
      const device = requirePosDevice(ctx);
      const shift = await requireOpenPosShift(device);
      const input = recordInput(args.input);
      const actor = await requirePosCashier(device, input, "pos.sell");
      const direction =
        input.direction === "OUT"
          ? "OUT"
          : input.direction === "IN"
            ? "IN"
            : null;
      if (!direction) return badPosInput("direction ต้องเป็น IN หรือ OUT");
      const idempotencyKey = textInput(input.idempotencyKey);
      if (!idempotencyKey || idempotencyKey.length > 240) {
        return badPosInput("ต้องมี idempotencyKey ที่ยาวไม่เกิน 240 ตัวอักษร");
      }
      let approvedByUserId: string | null = null;
      if (direction === "OUT") {
        const approver = await requirePosSecondPerson(
          device,
          actor.userId,
          { userId: input.approverUserId, pin: input.approverPin },
          "pos.cash.movement",
          {
            required: "เงินออกจากลิ้นชักต้องมีผู้อนุมัติกด PIN",
            samePerson: "ผู้อนุมัติเงินออกต้องเป็นคนละคนกับผู้ทำรายการ",
          },
        );
        approvedByUserId = approver.userId;
      }
      return recordCashMovement({
        tenantId: device.tenantId,
        deviceId: device.id,
        shiftId: shift.id,
        direction,
        amount: Number(input.amount ?? 0),
        reason: typeof input.reason === "string" ? input.reason : "",
        actorUserId: actor.userId,
        approvedByUserId,
        idempotencyKey,
      });
    },

    async bmsPosNoSale(_parent: unknown, args: { input: unknown }, ctx: any) {
      const device = requirePosDevice(ctx);
      const shift = await requireOpenPosShift(device);
      const input = recordInput(args.input);
      const actor = await requirePosCashier(device, input, "pos.nosale");
      return recordNoSale({
        tenantId: device.tenantId,
        deviceId: device.id,
        shiftId: shift.id,
        actorUserId: actor.userId,
        reason: typeof input.reason === "string" ? input.reason : "",
      });
    },

    async bmsPosEnrollMember(
      _parent: unknown,
      args: { input: unknown },
      ctx: any,
    ) {
      const device = requirePosDevice(ctx);
      const input = recordInput(args.input);
      const actor = await requirePosCashier(device, input, "member.manage");
      const phone = textInput(input.phone);
      if (!phone) return badPosInput("phone จำเป็น");
      const shift = await getOpenPosShift(device.tenantId, device.id);
      const result = await enrollMember(device.tenantId, {
        phone,
        name: typeof input.name === "string" ? input.name : null,
        actorUserId: actor.userId,
        enrollmentChannel: "POS",
        enrolledLocationId: device.locationId,
        enrolledPosDeviceId: device.id,
        enrolledShiftId: shift?.id ?? null,
      });
      return result.status === "INVALID"
        ? { ...result, error: result.reason }
        : { ...result, member: toPosMemberSummary(result.member) };
    },

    async bmsPosCollectAr(
      _parent: unknown,
      args: { input: unknown },
      ctx: any,
    ) {
      const device = requirePosDevice(ctx);
      const input = recordInput(args.input);
      const actor = await requirePosCashier(device, input, "ar.collect");
      const accountId = uuidInput(input.accountId, "บัญชีลูกหนี้ไม่ถูกต้อง");
      const idempotencyKey = textInput(input.idempotencyKey);
      const method = textInput(input.method).toUpperCase() as ArReceiptMethod;
      if (!idempotencyKey || idempotencyKey.length > 240) {
        return badPosInput("ต้องมี idempotencyKey ที่ยาวไม่เกิน 240 ตัวอักษร");
      }
      if (!AR_RECEIPT_METHODS.includes(method))
        return badPosInput(`วิธีรับชำระไม่ถูกต้อง: ${method || "(ว่าง)"}`);
      const shift = await getOpenPosShift(device.tenantId, device.id);
      if (method === "CASH" && !shift) {
        throw mobileGraphqlError("รับเงินสดต้องเปิดกะก่อน", "CONFLICT");
      }
      return recordArReceipt({
        tenantId: device.tenantId,
        accountId,
        amount: Number(input.amount),
        method,
        reference: typeof input.reference === "string" ? input.reference : null,
        note: typeof input.note === "string" ? input.note : null,
        receivedBy: actor.userId,
        idempotencyKey,
        locationId: device.locationId,
        deviceId: device.id,
        shiftId: shift?.id ?? null,
      });
    },

    async bmsPosReceivePurchase(
      _parent: unknown,
      args: { input: unknown },
      ctx: any,
    ) {
      const device = requirePosDevice(ctx);
      const input = recordInput(args.input);
      const actor = await requirePosCashier(device, input, "purchase.receive");
      const poId = uuidInput(input.poId, "ใบสั่งซื้อไม่ถูกต้อง");
      const idempotencyKey = textInput(input.idempotencyKey);
      if (!idempotencyKey || idempotencyKey.length > 200) {
        return badPosInput("idempotencyKey จำเป็นและต้องไม่เกิน 200 ตัวอักษร");
      }
      const rawItems = Array.isArray(input.items) ? input.items : [];
      if (!rawItems.length || rawItems.length > 200)
        return badPosInput("รับสินค้าได้ 1–200 รายการต่อครั้ง");
      if (
        rawItems.some(
          (raw: any) =>
            (typeof raw?.sku === "string" && raw.sku.trim().length > 200) ||
            (typeof raw?.size === "string" && raw.size.trim().length > 100) ||
            (typeof raw?.lotNo === "string" && raw.lotNo.trim().length > 100) ||
            (typeof raw?.expiryDate === "string" &&
              raw.expiryDate !== "" &&
              !isIsoDate(raw.expiryDate)),
        )
      ) {
        return badPosInput("lot หรือวันหมดอายุไม่ถูกต้อง");
      }
      const items: ReceiveInput[] = rawItems.map((raw: any) => ({
        sku: typeof raw?.sku === "string" ? raw.sku.trim() : "",
        size: typeof raw?.size === "string" ? raw.size.trim() : "",
        qty: Number(raw?.qty),
        ...(raw?.supplierQty == null ? {} : { supplierQty: raw.supplierQty }),
        lotNo: typeof raw?.lotNo === "string" ? raw.lotNo.trim() || null : null,
        expiryDate:
          typeof raw?.expiryDate === "string" && isIsoDate(raw.expiryDate)
            ? raw.expiryDate
            : null,
      }));
      if (
        items.some(
          (item) =>
            !item.sku ||
            item.sku.length > 200 ||
            !item.size ||
            item.size.length > 100 ||
            !Number.isInteger(item.qty) ||
            item.qty <= 0 ||
            (item.supplierQty != null && (!Number.isInteger(item.supplierQty) || item.supplierQty <= 0)) ||
            (item.expiryDate != null && !item.lotNo),
        )
      ) {
        return badPosInput("รายการรับสินค้าไม่ถูกต้อง");
      }
      const result = await receivePurchaseOrder(
        device.tenantId,
        poId,
        items,
        actor.userId,
        actor.userId,
        {
          locationId: device.locationId,
          idempotency: {
            deviceId: device.id,
            actorUserId: actor.userId,
            key: idempotencyKey,
          },
          audit: {
            actor: actor.userId,
            action: "purchase.receive",
            meta: { surface: "graphql-pos", deviceId: device.id },
          },
        },
      );
      const messages: Record<string, string> = {
        PO_NOT_FOUND: "ไม่พบใบสั่งซื้อ กรุณาโหลดรายการใหม่",
        LOCATION_NOT_FOUND: "ไม่พบสาขาที่รับสินค้า",
        BRANCH_FORBIDDEN: "ไม่มีสิทธิ์รับสินค้าเข้าสาขานี้",
        INVALID_INPUT: "ตรวจจำนวนรับ เลขล็อต และวันหมดอายุอีกครั้ง",
        INVALID_STATE: "ใบสั่งซื้อนี้รับสินค้าเพิ่มไม่ได้แล้ว กรุณาโหลดรายการใหม่",
        LINE_NOT_FOUND: "ไม่พบสินค้ารายการนี้ในใบสั่งซื้อ",
        OVER_RECEIVE: "จำนวนรับมากกว่าที่ค้างในใบสั่งซื้อ กรุณาโหลดรายการใหม่",
        IDEMPOTENCY_CONFLICT: "ข้อมูลคำขอเปลี่ยน กรุณาตรวจรายการรับล่าสุดก่อนทำใหม่",
        EMPTY: "ยังไม่มีรายการสินค้าที่จะรับ",
      };
      return { ...result, message: "reason" in result && result.reason ? result.reason : messages[result.status] ?? null };
    },

    async bmsPosSendReceipt(
      _parent: unknown,
      args: { input: unknown },
      ctx: any,
    ) {
      const device = requirePosDevice(ctx);
      const input = recordInput(args.input);
      await requirePosCashier(device, input, "pos.sell");
      const orderId = uuidInput(input.orderId, "บิลไม่ถูกต้อง");
      if (
        !(await isPosOrderOwnedByDevice(device.tenantId, orderId, device.id))
      ) {
        throw mobileGraphqlError("ไม่พบบิลนี้ของเครื่องนี้", "NOT_FOUND");
      }
      return sendReceipt({
        tenantId: device.tenantId,
        orderId,
        channel: input.channel === "line" ? "line" : "email",
        to: typeof input.to === "string" ? input.to : null,
      });
    },

    async bmsPosCreateStockTransfer(
      _parent: unknown,
      args: { input: unknown },
      ctx: any,
    ) {
      const device = requirePosDevice(ctx);
      const input = recordInput(args.input);
      const actor = await requirePosCashier(
        device,
        input,
        "inventory.transfer",
      );
      const rows = Array.isArray(input.items) ? input.items : [];
      return createStockTransfer({
        tenantId: device.tenantId,
        fromLocationId: device.locationId,
        toLocationId: uuidInput(input.destinationId, "สาขาปลายทางไม่ถูกต้อง"),
        items: rows.map((value) => {
          const row = recordInput(value);
          return {
            sku: textInput(row.sku),
            size: textInput(row.size),
            qty: Number(row.qty),
          };
        }),
        note: textInput(input.note) || null,
        createdBy: actor.userId,
        idempotencyKey: posIdempotencyKey(input.idempotencyKey),
      });
    },

    async bmsPosSendStockTransfer(
      _parent: unknown,
      args: { input: unknown },
      ctx: any,
    ) {
      const device = requirePosDevice(ctx);
      const input = recordInput(args.input);
      const actor = await requirePosCashier(
        device,
        input,
        "inventory.transfer",
      );
      const { transferId } = await requireStockTransferAtDevice(
        device,
        input.transferId,
        "SOURCE",
      );
      return sendStockTransfer({
        tenantId: device.tenantId,
        transferId,
        actorUserId: actor.userId,
        idempotencyKey: posIdempotencyKey(input.idempotencyKey),
      });
    },

    async bmsPosReceiveStockTransfer(
      _parent: unknown,
      args: { input: unknown },
      ctx: any,
    ) {
      const device = requirePosDevice(ctx);
      const input = recordInput(args.input);
      const actor = await requirePosCashier(
        device,
        input,
        "inventory.transfer",
      );
      const { transferId } = await requireStockTransferAtDevice(
        device,
        input.transferId,
        "DESTINATION",
      );
      const received = Array.isArray(input.received)
        ? input.received.map((value) => {
            const row = recordInput(value);
            return {
              itemId: Number(row.itemId),
              qty: Number(row.qty),
              damagedQty: Number(row.damagedQty ?? 0),
              reason: textInput(row.reason) || null,
              note: textInput(row.note) || null,
            };
          })
        : undefined;
      return receiveStockTransfer({
        tenantId: device.tenantId,
        transferId,
        actorUserId: actor.userId,
        received,
        receivingNote: textInput(input.receivingNote) || null,
        idempotencyKey: posIdempotencyKey(input.idempotencyKey),
      });
    },

    async bmsPosCancelStockTransfer(
      _parent: unknown,
      args: { input: unknown },
      ctx: any,
    ) {
      const device = requirePosDevice(ctx);
      const input = recordInput(args.input);
      const actor = await requirePosCashier(
        device,
        input,
        "inventory.transfer",
      );
      const { transferId } = await requireStockTransferAtDevice(
        device,
        input.transferId,
        "SOURCE",
      );
      return cancelStockTransfer({
        tenantId: device.tenantId,
        transferId,
        actorUserId: actor.userId,
        idempotencyKey: posIdempotencyKey(input.idempotencyKey),
      });
    },

    async bmsPosCreateStockCount(
      _parent: unknown,
      args: { input: unknown },
      ctx: any,
    ) {
      const device = requirePosDevice(ctx);
      const input = recordInput(args.input);
      const actor = await requirePosCashier(device, input, "inventory.count");
      return createStockCount({
        tenantId: device.tenantId,
        locationId: device.locationId,
        note: textInput(input.note) || null,
        createdBy: actor.userId,
        idempotencyKey: posIdempotencyKey(input.idempotencyKey),
      });
    },

    async bmsPosRecordStockCountItem(
      _parent: unknown,
      args: { input: unknown },
      ctx: any,
    ) {
      const device = requirePosDevice(ctx);
      const input = recordInput(args.input);
      const actor = await requirePosCashier(device, input, "inventory.count");
      const { countId } = await requireStockCountAtDevice(
        device,
        input.countId,
      );
      return recordCountItem({
        tenantId: device.tenantId,
        countId,
        sku: textInput(input.sku),
        size: textInput(input.size),
        countedQty: Number(input.countedQty),
        note: textInput(input.note) || null,
        actorUserId: actor.userId,
        idempotencyKey: posIdempotencyKey(input.idempotencyKey),
      });
    },

    async bmsPosApplyStockCount(
      _parent: unknown,
      args: { input: unknown },
      ctx: any,
    ) {
      const device = requirePosDevice(ctx);
      const input = recordInput(args.input);
      const actor = await requirePosCashier(
        device,
        input,
        "inventory.count.apply",
      );
      const { countId } = await requireStockCountAtDevice(
        device,
        input.countId,
      );
      return applyStockCount({
        tenantId: device.tenantId,
        countId,
        actorUserId: actor.userId,
        idempotencyKey: posIdempotencyKey(input.idempotencyKey),
      });
    },

    async bmsPosCancelStockCount(
      _parent: unknown,
      args: { input: unknown },
      ctx: any,
    ) {
      const device = requirePosDevice(ctx);
      const input = recordInput(args.input);
      const actor = await requirePosCashier(device, input, "inventory.count");
      const { countId } = await requireStockCountAtDevice(
        device,
        input.countId,
      );
      return cancelStockCount({
        tenantId: device.tenantId,
        countId,
        actorUserId: actor.userId,
        idempotencyKey: posIdempotencyKey(input.idempotencyKey),
      });
    },

    async bmsPosOpenBoardGameSession(
      _parent: unknown,
      args: { input: unknown },
      ctx: any,
    ) {
      const access = await boardGamePosAccess(ctx, args.input, "open");
      return runBoardGamePosMutation(
        access.scope,
        access.actorUserId,
        "open",
        access.input,
      );
    },

    async bmsPosAddBoardGameWaitlistEntry(
      _parent: unknown,
      args: { input: unknown },
      ctx: any,
    ) {
      const access = await boardGamePosAccess(ctx, args.input, "waitlist.add");
      return runBoardGamePosMutation(access.scope, access.actorUserId, "waitlist.add", access.input);
    },

    async bmsPosCallBoardGameWaitlistEntry(
      _parent: unknown,
      args: { input: unknown },
      ctx: any,
    ) {
      const access = await boardGamePosAccess(ctx, args.input, "waitlist.call");
      return runBoardGamePosMutation(access.scope, access.actorUserId, "waitlist.call", access.input);
    },

    async bmsPosCloseBoardGameWaitlistEntry(
      _parent: unknown,
      args: { input: unknown },
      ctx: any,
    ) {
      const access = await boardGamePosAccess(ctx, args.input, "waitlist.close");
      return runBoardGamePosMutation(access.scope, access.actorUserId, "waitlist.close", access.input);
    },

    async bmsPosSeatBoardGameWaitlistEntry(
      _parent: unknown,
      args: { input: unknown },
      ctx: any,
    ) {
      const access = await boardGamePosAccess(ctx, args.input, "waitlist.seat");
      return runBoardGamePosMutation(access.scope, access.actorUserId, "waitlist.seat", access.input);
    },

    async bmsPosAddBoardGameReservation(
      _parent: unknown,
      args: { input: unknown },
      ctx: any,
    ) {
      const access = await boardGamePosAccess(ctx, args.input, "reservation.add");
      return runBoardGamePosMutation(access.scope, access.actorUserId, "reservation.add", access.input);
    },

    async bmsPosCheckInBoardGameReservation(
      _parent: unknown,
      args: { input: unknown },
      ctx: any,
    ) {
      const access = await boardGamePosAccess(ctx, args.input, "reservation.check_in");
      return runBoardGamePosMutation(access.scope, access.actorUserId, "reservation.check_in", access.input);
    },

    async bmsPosUpdateBoardGameReservation(
      _parent: unknown,
      args: { input: unknown },
      ctx: any,
    ) {
      const access = await boardGamePosAccess(ctx, args.input, "reservation.update");
      return runBoardGamePosMutation(access.scope, access.actorUserId, "reservation.update", access.input);
    },

    async bmsPosReviewBoardGameReservation(
      _parent: unknown,
      args: { input: unknown },
      ctx: any,
    ) {
      const access = await boardGamePosAccess(ctx, args.input, "reservation.review");
      return runBoardGamePosMutation(access.scope, access.actorUserId, "reservation.review", access.input);
    },

    async bmsPosAddBoardGameParticipant(
      _parent: unknown,
      args: { input: unknown },
      ctx: any,
    ) {
      const access = await boardGamePosAccess(
        ctx,
        args.input,
        "participant.add",
      );
      return runBoardGamePosMutation(
        access.scope,
        access.actorUserId,
        "participant.add",
        access.input,
      );
    },

    async bmsPosLeaveBoardGameParticipant(
      _parent: unknown,
      args: { input: unknown },
      ctx: any,
    ) {
      const access = await boardGamePosAccess(
        ctx,
        args.input,
        "participant.leave",
      );
      return runBoardGamePosMutation(
        access.scope,
        access.actorUserId,
        "participant.leave",
        access.input,
      );
    },

    async bmsPosAdjustBoardGameTiming(
      _parent: unknown,
      args: { input: unknown },
      ctx: any,
    ) {
      const access = await boardGamePosAccess(ctx, args.input, "timing");
      return runBoardGamePosMutation(
        access.scope,
        access.actorUserId,
        "timing",
        access.input,
      );
    },

    async bmsPosCloseBoardGameSession(
      _parent: unknown,
      args: { input: unknown },
      ctx: any,
    ) {
      const access = await boardGamePosAccess(ctx, args.input, "close");
      return runBoardGamePosMutation(
        access.scope,
        access.actorUserId,
        "close",
        access.input,
      );
    },

    async bmsPosCloseBoardGameBillingGroup(
      _parent: unknown,
      args: { input: unknown },
      ctx: any,
    ) {
      const access = await boardGamePosAccess(ctx, args.input, "group.close");
      return runBoardGamePosMutation(
        access.scope,
        access.actorUserId,
        "group.close",
        access.input,
      );
    },

    async bmsPosMergeBoardGameBillingGroups(
      _parent: unknown,
      args: { input: unknown },
      ctx: any,
    ) {
      const access = await boardGamePosAccess(ctx, args.input, "group.merge");
      return runBoardGamePosMutation(
        access.scope,
        access.actorUserId,
        "group.merge",
        access.input,
      );
    },

    async bmsPosDetachBoardGameBillingGroup(
      _parent: unknown,
      args: { input: unknown },
      ctx: any,
    ) {
      const access = await boardGamePosAccess(ctx, args.input, "group.detach");
      return runBoardGamePosMutation(
        access.scope,
        access.actorUserId,
        "group.detach",
        access.input,
      );
    },

    async bmsPosMoveBoardGameSeating(
      _parent: unknown,
      args: { input: unknown },
      ctx: any,
    ) {
      const access = await boardGamePosAccess(ctx, args.input, "seating.move");
      return runBoardGamePosMutation(
        access.scope,
        access.actorUserId,
        "seating.move",
        access.input,
      );
    },

    async bmsPosMergeBoardGameSeating(
      _parent: unknown,
      args: { input: unknown },
      ctx: any,
    ) {
      const access = await boardGamePosAccess(ctx, args.input, "seating.merge");
      return runBoardGamePosMutation(
        access.scope,
        access.actorUserId,
        "seating.merge",
        access.input,
      );
    },

    async bmsPosAddBoardGameTabItem(
      _parent: unknown,
      args: { input: unknown },
      ctx: any,
    ) {
      const access = await boardGamePosAccess(ctx, args.input, "tab.add");
      return runBoardGamePosMutation(
        access.scope,
        access.actorUserId,
        "tab.add",
        access.input,
      );
    },

    async bmsPosRemoveBoardGameTabItem(
      _parent: unknown,
      args: { input: unknown },
      ctx: any,
    ) {
      const access = await boardGamePosAccess(ctx, args.input, "tab.remove");
      return runBoardGamePosMutation(
        access.scope,
        access.actorUserId,
        "tab.remove",
        access.input,
      );
    },

    async bmsPosCancelBoardGameSession(
      _parent: unknown,
      args: { input: unknown },
      ctx: any,
    ) {
      const access = await boardGamePosAccess(ctx, args.input, "cancel");
      return runBoardGamePosMutation(
        access.scope,
        access.actorUserId,
        "cancel",
        access.input,
      );
    },

    async bmsPosCheckoutBoardGameCopy(
      _parent: unknown,
      args: { input: unknown },
      ctx: any,
    ) {
      const access = await boardGamePosAccess(ctx, args.input, "copy.checkout");
      return runBoardGamePosMutation(
        access.scope,
        access.actorUserId,
        "copy.checkout",
        access.input,
      );
    },

    async bmsPosReturnBoardGameCopy(
      _parent: unknown,
      args: { input: unknown },
      ctx: any,
    ) {
      const access = await boardGamePosAccess(ctx, args.input, "copy.return");
      return runBoardGamePosMutation(
        access.scope,
        access.actorUserId,
        "copy.return",
        access.input,
      );
    },

    async bmsPosTakeBoardGameIdentityHold(
      _parent: unknown,
      args: { input: unknown },
      ctx: any,
    ) {
      const access = await boardGamePosAccess(ctx, args.input, "identity.hold");
      return runBoardGamePosMutation(
        access.scope,
        access.actorUserId,
        "identity.hold",
        access.input,
      );
    },

    async bmsPosReleaseBoardGameIdentityHold(
      _parent: unknown,
      args: { input: unknown },
      ctx: any,
    ) {
      const access = await boardGamePosAccess(
        ctx,
        args.input,
        "identity.release",
      );
      return runBoardGamePosMutation(
        access.scope,
        access.actorUserId,
        "identity.release",
        access.input,
      );
    },

    async bmsPosIssueBoardGameGuestAccess(
      _parent: unknown,
      args: { input: unknown },
      ctx: any,
    ) {
      const access = await boardGamePosAccess(ctx, args.input, "service.access");
      return runBoardGamePosMutation(
        access.scope,
        access.actorUserId,
        "service.access",
        access.input,
      );
    },

    async bmsPosAcknowledgeBoardGameServiceCall(
      _parent: unknown,
      args: { input: unknown },
      ctx: any,
    ) {
      const access = await boardGamePosAccess(
        ctx,
        args.input,
        "service.acknowledge",
      );
      return runBoardGamePosMutation(
        access.scope,
        access.actorUserId,
        "service.acknowledge",
        access.input,
      );
    },

    async bmsPosCompleteBoardGameServiceCall(
      _parent: unknown,
      args: { input: unknown },
      ctx: any,
    ) {
      const access = await boardGamePosAccess(
        ctx,
        args.input,
        "service.complete",
      );
      return runBoardGamePosMutation(
        access.scope,
        access.actorUserId,
        "service.complete",
        access.input,
      );
    },

    async bmsPosDeposit(_parent: unknown, args: { input: unknown }, ctx: any) {
      const device = requirePosDevice(ctx);
      const input = recordInput(args.input);
      const action = textInput(input.action).toLowerCase();
      const permission =
        action === "close" ? "pos.deposit.cancel" : "pos.deposit.take";
      const actor = await requirePosCashier(device, input, permission);
      const shiftId = (await getOpenPosShift(device.tenantId, device.id))?.id;
      if (!shiftId) return { status: "SHIFT_NOT_OPEN" };
      const orderId = textInput(input.orderId);
      if (!isPosUuid(orderId)) {
        return badPosInput(
          "เลขนี้ไม่ใช่บิลในระบบ กรุณาเลือกบิลจากรายการ ไม่ใช่เลขบาร์โค้ดสินค้า",
        );
      }
      const idempotencyKey = textInput(input.idempotencyKey);
      if (action === "take" || action === "add") {
        if (!idempotencyKey) return badPosInput("ต้องมี idempotencyKey");
        const amount = Number(input.amount ?? 0);
        const method = textInput(input.method).toUpperCase() || "CASH";
        const parsed = parsePosPayments([{ method, amount }]);
        if (!parsed.ok) return badPosInput(parsed.error);
        if (method === "STORE_CREDIT")
          return badPosInput("ยังไม่รองรับเครดิตร้านสำหรับเงินมัดจำ");
        return action === "take"
          ? takeDeposit({
              tenantId: device.tenantId,
              orderId,
              amount,
              method,
              deviceId: device.id,
              shiftId,
              expectedLocationId: device.locationId,
              customerNote:
                typeof input.customerNote === "string"
                  ? input.customerNote
                  : null,
              dueAt: typeof input.dueAt === "string" ? input.dueAt : null,
              createdBy: actor.userId,
              idempotencyKey,
            })
          : addToDeposit({
              tenantId: device.tenantId,
              orderId,
              amount,
              method,
              actorUserId: actor.userId,
              locationId: device.locationId,
              shiftId,
              idempotencyKey,
            });
      }
      if (action === "settle") {
        const parsed = parsePosPayments(input.payments);
        if (!parsed.ok) return badPosInput(parsed.error);
        return settleDepositSale({
          tenantId: device.tenantId,
          deviceId: device.id,
          shiftId,
          cashierUserId: actor.userId,
          orderId,
          payments: parsed.payments,
          serialLines: Array.isArray(input.lines)
            ? (input.lines as any[]).map((line) => ({
                sku: String(line?.sku ?? "").trim(),
                size: String(line?.size ?? "").trim(),
                serials: Array.isArray(line?.serials)
                  ? line.serials
                      .map((value: unknown) => String(value ?? "").trim())
                      .filter(Boolean)
                  : [],
              }))
            : [],
        });
      }
      if (action === "close") {
        return closeDeposit({
          tenantId: device.tenantId,
          orderId,
          outcome: input.outcome === "FORFEITED" ? "FORFEITED" : "CANCELLED",
          reason: typeof input.reason === "string" ? input.reason : "",
          actorUserId: actor.userId,
          locationId: device.locationId,
          register: { deviceId: device.id, shiftId },
          cashRefundFrom: input.cashRefundFrom === "OTHER" ? "OTHER" : "DRAWER",
        });
      }
      return badPosInput("action ไม่ถูกต้อง");
    },

    async bmsPosExpense(_parent: unknown, args: { input: unknown }, ctx: any) {
      const device = requirePosDevice(ctx);
      const input = recordInput(args.input);
      const action = textInput(input.action).toLowerCase();
      const permission =
        action === "fund" ? "pos.petty_cash.manage" : "pos.expense.create";
      const actor = await requirePosCashier(device, input, permission);
      if (action === "fund") {
        const source =
          input.source === "OWNER_PERSONAL" ||
          input.source === "BUSINESS_ACCOUNT"
            ? (input.source as PosPettyCashFundingSource)
            : null;
        if (!source) return badPosInput("แหล่งเงินสดย่อยไม่ถูกต้อง");
        return fundPosPettyCash({
          tenantId: device.tenantId,
          locationId: device.locationId,
          source,
          amount: Number(input.amount),
          reason: typeof input.reason === "string" ? input.reason : "",
          evidenceRef:
            typeof input.evidenceRef === "string" ? input.evidenceRef : "",
          actorUserId: actor.userId,
          idempotencyKey:
            typeof input.idempotencyKey === "string"
              ? input.idempotencyKey
              : "",
        });
      }
      if (action !== "create" && action !== "settle")
        return badPosInput("action ต้องเป็น create, settle หรือ fund");
      const openShift = await getOpenPosShift(device.tenantId, device.id);
      const shiftId =
        openShift?.id ?? optionalUuidInput(input.shiftId, "กะไม่ถูกต้อง");
      if (!shiftId) return { status: "SHIFT_NOT_OPEN" };
      const idempotencyKey = textInput(input.idempotencyKey);
      if (!idempotencyKey || idempotencyKey.length > 180) {
        return badPosInput("idempotencyKey จำเป็นและต้องไม่เกิน 180 ตัวอักษร");
      }
      if (
        input.fundingSource != null &&
        input.fundingSource !== "DRAWER" &&
        input.fundingSource !== "PERSONAL" &&
        input.fundingSource !== "PETTY_CASH"
      ) {
        return badPosInput("แหล่งเงินค่าใช้จ่ายไม่ถูกต้อง");
      }
      const fundingSource: PosExpenseFundingSource =
        input.fundingSource === "PERSONAL"
          ? "PERSONAL"
          : input.fundingSource === "PETTY_CASH"
            ? "PETTY_CASH"
            : "DRAWER";
      let approvedByUserId: string | null = null;
      if (action === "settle" || fundingSource === "DRAWER") {
        const approver = await requirePosSecondPerson(
          device,
          actor.userId,
          { userId: input.approverUserId, pin: input.approverPin },
          "pos.cash.movement",
          {
            required: "เงินออกจากลิ้นชักต้องมีผู้อนุมัติกด PIN",
            samePerson: "ผู้อนุมัติต้องเป็นคนละคนกับผู้ทำรายการ",
          },
        );
        approvedByUserId = approver.userId;
      } else if (fundingSource === "PERSONAL") {
        await requirePosPermissionForActor(
          device,
          actor.userId,
          "pos.expense.personal",
        );
      }
      const receiptRef =
        typeof input.receiptRef === "string" ? input.receiptRef : null;
      if (action === "create") {
        const kind =
          input.kind === "DIRECT" || input.kind === "ADVANCE"
            ? (input.kind as PosExpenseKind)
            : null;
        const category =
          typeof input.category === "string" &&
          (POS_EXPENSE_CATEGORIES as readonly string[]).includes(input.category)
            ? (input.category as PosExpenseCategory)
            : null;
        if (!kind || !category)
          return badPosInput("รูปแบบหรือหมวดค่าใช้จ่ายไม่ถูกต้อง");
        return createPosExpense({
          tenantId: device.tenantId,
          shiftId,
          deviceId: device.id,
          locationId: device.locationId,
          kind,
          category,
          description:
            typeof input.description === "string" ? input.description : "",
          payee: typeof input.payee === "string" ? input.payee : null,
          amount: Number(input.amount),
          receiptRef,
          actorUserId: actor.userId,
          fundingSource,
          approvedByUserId,
          idempotencyKey,
        });
      }
      const expenseId = uuidInput(
        input.expenseId,
        "รายการค่าใช้จ่ายไม่ถูกต้อง",
      );
      return settlePosExpense({
        tenantId: device.tenantId,
        shiftId,
        deviceId: device.id,
        expenseId,
        actualAmount: Number(input.actualAmount),
        receiptRef,
        actorUserId: actor.userId,
        approvedByUserId: approvedByUserId!,
        idempotencyKey,
      });
    },

    async bmsPosRequestPharmacyReview(
      _parent: unknown,
      args: { input: unknown },
      ctx: any,
    ) {
      const device = requirePosDevice(ctx);
      const input = recordInput(args.input);
      const actor = await requirePosCashier(device, input, "pos.sell");
      const currentShift = await getOpenPosShift(device.tenantId, device.id);
      const shiftId =
        currentShift?.id ?? optionalUuidInput(input.shiftId, "กะไม่ถูกต้อง");
      const idempotencyKey = textInput(input.idempotencyKey);
      if (!shiftId || !idempotencyKey)
        return badPosInput("ต้องเปิดกะและมี idempotencyKey");
      if (idempotencyKey.length > 240)
        return badPosInput("idempotencyKey ต้องยาวไม่เกิน 240 ตัวอักษร");
      const lines = parsePosSaleLines(input.lines);
      if (!lines.length)
        return badPosInput("ต้องมีรายการสินค้าอย่างน้อย 1 รายการ");
      return requestPosPharmacyReview({
        tenantId: device.tenantId,
        deviceId: device.id,
        shiftId,
        cashierUserId: actor.userId,
        idempotencyKey,
        customerId: optionalUuidInput(input.customerId, "ลูกค้าไม่ถูกต้อง"),
        label: typeof input.label === "string" ? input.label : "",
        lines,
        parkedCart: input.parkedCart,
        itemCount: Number(input.itemCount ?? 0),
        subtotalHint: Number(input.subtotalHint ?? 0),
      });
    },

    async bmsPosKitchenTicketStatus(
      _parent: unknown,
      args: { input: unknown },
      ctx: any,
    ) {
      const device = requirePosDevice(ctx);
      const input = recordInput(args.input);
      const actor = await requirePosCashier(
        device,
        {
          cashierUserId:
            textInput(input.cashierUserId) || textInput(input.userId),
          pin: input.pin,
        },
        "restaurant.kitchen.update",
      );
      const ticketId = uuidInput(input.ticketId, "ticketId ไม่ถูกต้อง");
      const status = textInput(input.status).toUpperCase();
      if (!status) return badPosInput("ต้องระบุ ticketId และ status");
      return {
        ticket: await updateKitchenTicketStatus({
          tenantId: device.tenantId,
          ticketId,
          status,
          actorUserId: actor.userId,
          expectedLocationId: device.locationId,
          onRestaurantCheckLineCancelled: dropKitchenCancelledLineInTx,
        }),
      };
    },

    async bmsPosKitchenTicketsStatus(
      _parent: unknown,
      args: { input: unknown },
      ctx: any,
    ) {
      const device = requirePosDevice(ctx);
      const input = recordInput(args.input);
      const actor = await requirePosCashier(
        device,
        {
          cashierUserId:
            textInput(input.cashierUserId) || textInput(input.userId),
          pin: input.pin,
        },
        "restaurant.kitchen.update",
      );
      const status = textInput(input.status).toUpperCase();
      const ticketIds = Array.isArray(input.ticketIds)
        ? input.ticketIds.map((id) => uuidInput(id, "ticketIds ไม่ถูกต้อง"))
        : [];
      if (!status || !ticketIds.length)
        return badPosInput("ต้องระบุ status และ ticketIds");
      return {
        tickets: await updateKitchenTicketsStatus({
          tenantId: device.tenantId,
          ticketIds,
          status,
          actorUserId: actor.userId,
          expectedLocationId: device.locationId,
          onRestaurantCheckLineCancelled: dropKitchenCancelledLineInTx,
        }),
      };
    },

    async bmsPosRestaurantFloorSetup(
      _parent: unknown,
      args: { input: unknown },
      ctx: any,
    ) {
      const device = requirePosDevice(ctx);
      const input = recordInput(args.input);
      const actor = await requirePosCashier(
        device,
        input,
        "restaurant.floor.manage",
      );
      await requireOpenPosShift(device);
      return createDefaultRestaurantFloor({
        tenantId: device.tenantId,
        locationId: device.locationId,
        actorUserId: actor.userId,
        tableCount: Number(input.tableCount ?? 12),
      });
    },

    async bmsPosRestaurantMenuAvailability(
      _parent: unknown,
      args: { input: unknown },
      ctx: any,
    ) {
      const device = requirePosDevice(ctx);
      const input = recordInput(args.input);
      const actor = await requirePosCashier(device, input, "pos.sell");
      await requireOpenPosShift(device);
      const productSku = textInput(input.productSku);
      if (!productSku || typeof input.unavailable !== "boolean") {
        return badPosInput("ต้องระบุเมนูและสถานะหมดวันนี้");
      }
      return setMenuTemporarilyUnavailable({
        tenantId: device.tenantId,
        locationId: device.locationId,
        productSku,
        unavailable: input.unavailable,
        actorUserId: actor.userId,
        reason: typeof input.reason === "string" ? input.reason : null,
      });
    },

    async bmsPosRestaurantOpenCheck(
      _parent: unknown,
      args: { input: unknown },
      ctx: any,
    ) {
      const device = requirePosDevice(ctx);
      const input = recordInput(args.input);
      const actor = await requirePosCashier(device, input, "pos.sell");
      const shift = await requireOpenPosShift(device);
      const serviceMode =
        input.serviceMode === "TAKEAWAY" ? "TAKEAWAY" : "DINE_IN";
      const tableId =
        serviceMode === "DINE_IN"
          ? uuidInput(input.tableId, "โต๊ะไม่ถูกต้อง")
          : null;
      return {
        check: await openRestaurantCheck({
          tenantId: device.tenantId,
          locationId: device.locationId,
          deviceId: device.id,
          shiftId: shift.id,
          tableId,
          serviceMode,
          guestCount: Number(input.guestCount ?? 1),
          note: typeof input.note === "string" ? input.note : null,
          actorUserId: actor.userId,
        }),
      };
    },

    async bmsPosRestaurantCheckAction(
      _parent: unknown,
      args: { checkId: string; input: unknown },
      ctx: any,
    ) {
      const device = requirePosDevice(ctx);
      const input = recordInput(args.input);
      const action = textInput(input.action).toLowerCase();
      const actor = await requirePosCashier(device, input, "pos.sell");
      if (action === "cancel") {
        await requirePosPermissionForActor(
          device,
          actor.userId,
          "restaurant.check.cancel",
        );
      }
      const shift = await requireOpenPosShift(device);
      const checkId = uuidInput(args.checkId, "บิลโต๊ะไม่ถูกต้อง");
      const common = {
        tenantId: device.tenantId,
        locationId: device.locationId,
        checkId,
        actorUserId: actor.userId,
      };
      if (action === "add_item") {
        return {
          check: await addRestaurantCheckItem({
            ...common,
            sku: textInput(input.sku),
            size: typeof input.size === "string" ? input.size : null,
            packCode:
              typeof input.packCode === "string" ? input.packCode : null,
            packQty: Number(input.packQty ?? 1),
            modifierCodes: Array.isArray(input.modifierCodes)
              ? input.modifierCodes.map(String)
              : [],
            kitchenNote:
              typeof input.kitchenNote === "string" ? input.kitchenNote : null,
          }),
        };
      }
      if (action === "remove_item") {
        return {
          check: await removeRestaurantCheckItem({
            ...common,
            itemId: uuidInput(input.itemId, "รายการในบิลไม่ถูกต้อง"),
          }),
        };
      }
      if (action === "set_guest_count") {
        return {
          check: await setRestaurantCheckGuestCount({
            ...common,
            guestCount: Number(input.guestCount ?? 0),
          }),
        };
      }
      if (action === "send_kitchen") {
        return sendRestaurantKitchenRound({
          ...common,
          deviceId: device.id,
          shiftId: shift.id,
        });
      }
      if (action === "move") {
        return {
          check: await moveRestaurantCheck({
            ...common,
            targetTableId: uuidInput(
              input.targetTableId,
              "โต๊ะปลายทางไม่ถูกต้อง",
            ),
          }),
        };
      }
      if (action === "split") {
        const itemIds = Array.isArray(input.itemIds)
          ? input.itemIds.map((id) => uuidInput(id, "รายการที่จะแยกไม่ถูกต้อง"))
          : [];
        if (!itemIds.length)
          return badPosInput("เลือกรายการที่จะแยกไปบิลใหม่ก่อน");
        return splitRestaurantCheck({
          ...common,
          deviceId: device.id,
          shiftId: shift.id,
          itemIds,
          guestCount:
            input.guestCount == null ? null : Number(input.guestCount),
        });
      }
      if (action === "merge") {
        const targetCheckId = uuidInput(
          input.targetCheckId,
          "บิลปลายทางไม่ถูกต้อง",
        );
        return mergeRestaurantChecks({
          tenantId: device.tenantId,
          locationId: device.locationId,
          deviceId: device.id,
          shiftId: shift.id,
          actorUserId: actor.userId,
          sourceCheckId: checkId,
          targetCheckId,
        });
      }
      if (action === "cancel") {
        const reason = textInput(input.reason);
        if (!reason) return badPosInput("ต้องระบุ Note ว่ายกเลิกบิลเพราะอะไร");
        const check = await getRestaurantCheck(
          device.tenantId,
          checkId,
          device.locationId,
        );
        if (!check) throw mobileGraphqlError("ไม่พบบิลโต๊ะ", "NOT_FOUND");
        const requiresVoidApproval =
          ["OPEN", "CLOSING"].includes(check.status) &&
          (check.hasCurrentOrder ||
            check.items.some((item) => item.status === "SENT"));
        let approvedByUserId: string | null = null;
        if (requiresVoidApproval) {
          const approver = await requirePosSecondPerson(
            device,
            actor.userId,
            { userId: input.approverUserId, pin: input.approverPin },
            "pos.void",
            {
              required: "บิลที่ส่งครัวแล้วต้องมีผู้อนุมัติกด PIN",
              samePerson: "ผู้อนุมัติยกเลิกบิลต้องเป็นคนละคนกับผู้ปฏิบัติงาน",
            },
          );
          approvedByUserId = approver.userId;
        }
        return cancelRestaurantCheck({ ...common, reason, approvedByUserId });
      }
      if (action === "settle") {
        const parsed = parsePosPayments(input.payments);
        if (!parsed.ok) return badPosInput(parsed.error);
        let manualApproval: { amount: number; userId: string; reason: string } | null = null;
        const requestedDiscount = Math.round(Number(input.manualDiscount ?? 0) * 100) / 100;
        if (Number.isFinite(requestedDiscount) && requestedDiscount > 0) {
          const reason = textInput(input.discountReason);
          if (!reason) return badPosInput("ส่วนลดหน้าร้านต้องระบุเหตุผล");
          if (reason.length > 200) return badPosInput("เหตุผลส่วนลดยาวเกินไป");
          const approver = await requirePosSecondPerson(
            device,
            actor.userId,
            { userId: input.discountApproverUserId, pin: input.discountApproverPin },
            "pos.discount.approve",
            {
              required: "ส่วนลดหน้าร้านต้องให้ผู้มีสิทธิ์อนุมัติกด PIN",
              samePerson: "ผู้อนุมัติส่วนลดต้องเป็นคนละคนกับพนักงานขาย",
            },
          );
          manualApproval = { amount: requestedDiscount, userId: approver.userId, reason };
        }
        const settled = await settleRestaurantCheck({
          ...common,
          deviceId: device.id,
          shiftId: shift.id,
          customerId: optionalUuidInput(input.customerId, "ลูกค้าไม่ถูกต้อง"),
          couponCode: textInput(input.couponCode) || null,
          pointsToRedeem: Number.isFinite(Number(input.pointsToRedeem))
            ? Number(input.pointsToRedeem)
            : null,
          manualDiscount: manualApproval?.amount ?? null,
          discountApprovedBy: manualApproval?.userId ?? null,
          discountReason: manualApproval?.reason ?? null,
          payments: parsed.payments,
        });
        // เลขคิวรับของ (10.111) — service ปฏิเสธบิลทานที่ร้านเอง จึงได้เฉพาะบิลกลับบ้าน
        if (settled.status === "SOLD") {
          return {
            ...settled,
            ...(await issuePickupQueueAfterSale({
              tenantId: device.tenantId,
              locationId: device.locationId,
              deviceId: device.id,
              orderId: String(settled.orderId),
              actorUserId: actor.userId,
              requested: input.pickupQueue === true,
              allowBranchDefault: true,
            })),
          };
        }
        return settled;
      }
      return badPosInput("action ไม่ถูกต้อง");
    },

    async bmsPosRestaurantIncomingAction(
      _parent: unknown,
      args: { input: unknown },
      ctx: any,
    ) {
      const device = requirePosDevice(ctx);
      const input = recordInput(args.input);
      const action = textInput(input.action);
      const permission =
        action === "pause"
          ? "restaurant.floor.manage"
          : action === "cancel_lines"
            ? "order.line.cancel"
            : "restaurant.kitchen.update";
      const actor = await requirePosCashier(device, input, permission);
      await requireOpenPosShift(device);
      if (action === "accept") {
        const orderId = uuidInput(input.orderId, "ออร์เดอร์ไม่ถูกต้อง");
        return acceptIncomingRestaurantOrder({
          tenantId: device.tenantId,
          locationId: device.locationId,
          orderId,
          actorUserId: actor.userId,
        });
      }
      if (action === "pause" && typeof input.paused === "boolean") {
        return setRestaurantOrderingPaused({
          tenantId: device.tenantId,
          paused: input.paused,
          actorUserId: actor.userId,
        });
      }
      if (action === "cancel_lines") {
        const orderId = uuidInput(input.orderId, "ออร์เดอร์ไม่ถูกต้อง");
        const idempotencyKey = textInput(input.idempotencyKey);
        const rawLines = Array.isArray(input.lines) ? input.lines : [];
        const lines = rawLines
          .map((line: any) => ({
            orderItemId: parsePosReturnOrderItemId(line?.orderItemId),
            packQty: Number(line?.packQty),
            cause: String(line?.cause ?? ""),
          }))
          .filter(
            (line) =>
              line.orderItemId !== null &&
              Number.isInteger(line.packQty) &&
              line.packQty > 0 &&
              ["MERCHANT_OUT_OF_STOCK", "CUSTOMER_CHANGED"].includes(
                line.cause,
              ),
          );
        if (
          !idempotencyKey ||
          !lines.length ||
          lines.length !== rawLines.length
        ) {
          return badPosInput(
            "ต้องระบุออร์เดอร์ รายการ ต้นเหตุ และ idempotencyKey ให้ถูกต้องทุกบรรทัด",
          );
        }
        let managerApprovedByUserId: string | null = null;
        if (textInput(input.managerUserId) || textInput(input.managerPin)) {
          const manager = await requirePosSecondPerson(
            device,
            actor.userId,
            { userId: input.managerUserId, pin: input.managerPin },
            "restaurant.floor.manage",
            {
              required: "ต้องระบุผู้จัดการและ PIN",
              samePerson: "ผู้ยืนยันต้องเป็นผู้จัดการคนอื่น",
            },
          );
          managerApprovedByUserId = manager.userId;
        }
        return cancelRestaurantOrderLines({
          tenantId: device.tenantId,
          locationId: device.locationId,
          orderId,
          actorUserId: actor.userId,
          lines: lines as any,
          idempotencyKey,
          managerApprovedByUserId,
          note: textInput(input.note) || null,
        });
      }
      return badPosInput("คำสั่งไม่ถูกต้อง");
    },

    async bmsPosRestaurantQrOrderAction(
      _parent: unknown,
      args: { input: unknown },
      ctx: any,
    ) {
      const device = requirePosDevice(ctx);
      const input = recordInput(args.input);
      const actor = await requirePosCashier(device, input, "pos.sell");
      const shift = await requireOpenPosShift(device);
      const submissionId = uuidInput(
        input.submissionId,
        "ออร์เดอร์ QR ไม่ถูกต้อง",
      );
      const action = textInput(input.action);
      if (action === "accept") {
        return acceptRestaurantQrSubmission({
          tenantId: device.tenantId,
          locationId: device.locationId,
          deviceId: device.id,
          shiftId: shift.id,
          submissionId,
          actorUserId: actor.userId,
        });
      }
      if (action === "reject") {
        return rejectRestaurantQrSubmission({
          tenantId: device.tenantId,
          locationId: device.locationId,
          submissionId,
          actorUserId: actor.userId,
          reason: typeof input.reason === "string" ? input.reason : "",
        });
      }
      return badPosInput("คำสั่งไม่ถูกต้อง");
    },

    async bmsPosRestaurantKioskPreview(
      _parent: unknown,
      args: { input: unknown },
      ctx: any,
    ) {
      const device = requirePosDevice(ctx);
      const input = recordInput(args.input);
      await requirePosCashierAtBranch(device, input, "pos.sell");
      await requireOpenPosShift(device);
      return previewRestaurantKioskSubmission({
        tenantId: device.tenantId,
        locationId: device.locationId,
        submissionId: uuidInput(input.submissionId, "คำขอไม่ถูกต้อง"),
        checkId: input.checkId ? uuidInput(input.checkId, "บิลไม่ถูกต้อง") : null,
      });
    },

    async bmsPosRestaurantKioskAccept(
      _parent: unknown,
      args: { input: unknown },
      ctx: any,
    ) {
      const device = requirePosDevice(ctx);
      const input = recordInput(args.input);
      const actor = await requirePosCashierAtBranch(device, input, "pos.sell");
      const shift = await requireOpenPosShift(device);
      return acceptRestaurantKioskSubmission({
        tenantId: device.tenantId,
        locationId: device.locationId,
        deviceId: device.id,
        shiftId: shift.id,
        actorUserId: actor.userId,
        submissionId: uuidInput(input.submissionId, "คำขอไม่ถูกต้อง"),
        checkId: input.checkId ? uuidInput(input.checkId, "บิลไม่ถูกต้อง") : null,
        quoteFingerprint: textInput(input.quoteFingerprint),
        confirmedPriceChange: input.confirmedPriceChange === true,
        confirmedTable: input.confirmedTable === true,
        expectedCheckVersion: typeof input.expectedCheckVersion === "number" ? input.expectedCheckVersion : undefined,
        expectedTableId: typeof input.expectedTableId === "string" ? input.expectedTableId : null,
        expectedCheckOpenedAt: typeof input.expectedCheckOpenedAt === "string" ? input.expectedCheckOpenedAt : null,
      });
    },

    async bmsPosRestaurantKioskReject(
      _parent: unknown,
      args: { input: unknown },
      ctx: any,
    ) {
      const device = requirePosDevice(ctx);
      const input = recordInput(args.input);
      const actor = await requirePosCashierAtBranch(device, input, "pos.sell");
      await requireOpenPosShift(device);
      return rejectRestaurantKioskSubmission({
        tenantId: device.tenantId,
        locationId: device.locationId,
        actorUserId: actor.userId,
        submissionId: uuidInput(input.submissionId, "คำขอไม่ถูกต้อง"),
        reason: textInput(input.reason),
      });
    },

    async bmsPosRestaurantRequestAction(
      _parent: unknown,
      args: { input: unknown },
      ctx: any,
    ) {
      const device = requirePosDevice(ctx);
      const input = recordInput(args.input);
      const actor = await requirePosCashier(device, input, "pos.sell");
      await requireOpenPosShift(device);
      if (input.action === "list") {
        return {
          requests: await listRestaurantRequests({
            tenantId: device.tenantId,
            locationId: device.locationId,
            actorUserId: actor.userId,
          }),
        };
      }
      return normalizeRestaurantRequestAction(
        await reviewRestaurantRequest({
          tenantId: device.tenantId,
          locationId: device.locationId,
          actorUserId: actor.userId,
          id: uuidInput(input.id, "คำขอไม่ถูกต้อง"),
          version: input.version as any,
          action: input.action as any,
          quantities: input.quantities as any,
          note: typeof input.note === "string" ? input.note : "",
          kitchenNote:
            typeof input.kitchenNote === "string"
              ? input.kitchenNote
              : undefined,
          confirmed: input.confirmed === true,
        }),
      );
    },

    async bmsPosRestaurantServiceCallAction(
      _parent: unknown,
      args: { input: unknown },
      ctx: any,
    ) {
      const device = requirePosDevice(ctx);
      const input = recordInput(args.input);
      const actor = await requirePosCashier(device, input, "pos.sell");
      await requireOpenPosShift(device);
      const action =
        input.action === "acknowledge" || input.action === "complete"
          ? input.action
          : null;
      const callId = uuidInput(input.callId, "คำขอไม่ถูกต้อง");
      if (!action) return badPosInput("คำขอหรือการทำงานไม่ถูกต้อง");
      return updateRestaurantServiceCall({
        tenantId: device.tenantId,
        locationId: device.locationId,
        actorUserId: actor.userId,
        callId,
        action,
      });
    },

    async bmsPosPickupQueueAction(
      _parent: unknown,
      args: { input: unknown },
      ctx: any,
    ) {
      const device = requirePosDevice(ctx);
      const input = recordInput(args.input);
      const actor = await requirePosCashier(device, input, "pos.sell");
      await requireOpenPosShift(device);
      const requested = textInput(input.action).toLowerCase();
      try {
        // ออกเลขให้บิลที่ commit แล้วแต่ยังไม่ได้เลข — service ตรวจว่าเป็นบิลของเครื่อง/สาขานี้
        // และคืนเลขเดิมถ้าเคยออกไปแล้ว (หนึ่งบิลหนึ่งเลข)
        if (requested === "issue") {
          return await issuePickupQueueNumber({
            tenantId: device.tenantId,
            locationId: device.locationId,
            deviceId: device.id,
            orderId: uuidInput(input.orderId, "บิลไม่ถูกต้อง"),
            actorUserId: actor.userId,
          });
        }
        const action = requested as PickupQueueAction;
        if (!PICKUP_QUEUE_ACTIONS.includes(action)) return badPosInput("คำสั่งคิวไม่ถูกต้อง");
        return await updatePickupQueueEntry({
          tenantId: device.tenantId,
          locationId: device.locationId,
          entryId: uuidInput(input.entryId, "คิวไม่ถูกต้อง"),
          action,
          actorUserId: actor.userId,
        });
      } catch (error) {
        if (error instanceof PickupQueueError) {
          throw mobileGraphqlError(error.message, error.status === 404 ? "NOT_FOUND" : "CONFLICT");
        }
        throw error;
      }
    },

    async bmsPosRestaurantWaitlistAction(
      _parent: unknown,
      args: { input: unknown },
      ctx: any,
    ) {
      const device = requirePosDevice(ctx);
      const input = recordInput(args.input);
      const actor = await requirePosCashier(device, input, "pos.sell");
      const shift = await requireOpenPosShift(device);
      const action = textInput(input.action).toLowerCase();
      const common = {
        tenantId: device.tenantId,
        locationId: device.locationId,
        actorUserId: actor.userId,
      };
      if (action === "add") {
        return {
          entry: await addRestaurantWaitlistEntry({
            ...common,
            kind: input.kind === "RESERVATION" ? "RESERVATION" : "WALK_IN",
            partySize: Number(input.partySize ?? 0),
            guestName:
              typeof input.guestName === "string" ? input.guestName : null,
            guestPhone:
              typeof input.guestPhone === "string" ? input.guestPhone : null,
            note: typeof input.note === "string" ? input.note : null,
            preferredTableId: optionalUuidInput(
              input.preferredTableId,
              "โต๊ะที่ต้องการไม่ถูกต้อง",
            ),
            reservedFor:
              typeof input.reservedFor === "string" ? input.reservedFor : null,
          }),
        };
      }
      const entryId = uuidInput(input.entryId, "คิวไม่ถูกต้อง");
      if (action === "call")
        return {
          entry: await callRestaurantWaitlistEntry({ ...common, entryId }),
        };
      if (action === "cancel" || action === "no_show") {
        return {
          entry: await closeRestaurantWaitlistEntry({
            ...common,
            entryId,
            status: action === "cancel" ? "CANCELLED" : "NO_SHOW",
            reason: typeof input.reason === "string" ? input.reason : null,
          }),
        };
      }
      if (action === "seat") {
        const tableId = uuidInput(input.tableId, "โต๊ะไม่ถูกต้อง");
        return seatRestaurantWaitlistEntry({
          ...common,
          deviceId: device.id,
          shiftId: shift.id,
          entryId,
          tableId,
        });
      }
      return badPosInput("action ไม่ถูกต้อง");
    },
  },
};

type CompatibilityResolver = (
  parent: unknown,
  args: Record<string, any>,
  ctx: any,
) => Promise<unknown>;

function namedInputAction(
  resolver: CompatibilityResolver,
  action: string,
  parent: unknown,
  args: Record<string, any>,
  ctx: any,
) {
  return resolver(
    parent,
    { ...args, input: { ...(args.input ?? {}), action } },
    ctx,
  );
}

const compatibilityMutations =
  bmsPosDeviceResolvers.Mutation as unknown as Record<
    string,
    CompatibilityResolver
  >;

Object.assign(bmsPosDeviceResolvers.Mutation, {
  async bmsPosRestaurantAddCheckItem(
    parent: unknown,
    args: Record<string, any>,
    ctx: any,
  ) {
    return namedInputAction(
      compatibilityMutations.bmsPosRestaurantCheckAction,
      "add_item",
      parent,
      args,
      ctx,
    );
  },
  async bmsPosRestaurantRemoveCheckItem(
    parent: unknown,
    args: Record<string, any>,
    ctx: any,
  ) {
    return namedInputAction(
      compatibilityMutations.bmsPosRestaurantCheckAction,
      "remove_item",
      parent,
      {
        checkId: args.checkId,
        input: { ...args.credentials, itemId: args.itemId },
      },
      ctx,
    );
  },
  async bmsPosRestaurantSetCheckGuestCount(
    parent: unknown,
    args: Record<string, any>,
    ctx: any,
  ) {
    return namedInputAction(
      compatibilityMutations.bmsPosRestaurantCheckAction,
      "set_guest_count",
      parent,
      args,
      ctx,
    );
  },
  async bmsPosRestaurantSendCheckToKitchen(
    parent: unknown,
    args: Record<string, any>,
    ctx: any,
  ) {
    return namedInputAction(
      compatibilityMutations.bmsPosRestaurantCheckAction,
      "send_kitchen",
      parent,
      {
        checkId: args.checkId,
        input: args.credentials,
      },
      ctx,
    );
  },
  async bmsPosRestaurantMoveCheck(
    parent: unknown,
    args: Record<string, any>,
    ctx: any,
  ) {
    return namedInputAction(
      compatibilityMutations.bmsPosRestaurantCheckAction,
      "move",
      parent,
      args,
      ctx,
    );
  },
  async bmsPosRestaurantSplitCheck(
    parent: unknown,
    args: Record<string, any>,
    ctx: any,
  ) {
    return namedInputAction(
      compatibilityMutations.bmsPosRestaurantCheckAction,
      "split",
      parent,
      args,
      ctx,
    );
  },
  async bmsPosRestaurantMergeChecks(
    parent: unknown,
    args: Record<string, any>,
    ctx: any,
  ) {
    return namedInputAction(
      compatibilityMutations.bmsPosRestaurantCheckAction,
      "merge",
      parent,
      args,
      ctx,
    );
  },
  async bmsPosRestaurantCancelCheck(
    parent: unknown,
    args: Record<string, any>,
    ctx: any,
  ) {
    return namedInputAction(
      compatibilityMutations.bmsPosRestaurantCheckAction,
      "cancel",
      parent,
      args,
      ctx,
    );
  },
  async bmsPosRestaurantSettleCheck(
    parent: unknown,
    args: Record<string, any>,
    ctx: any,
  ) {
    return namedInputAction(
      compatibilityMutations.bmsPosRestaurantCheckAction,
      "settle",
      parent,
      args,
      ctx,
    );
  },
  async bmsPosRestaurantAcceptIncomingOrder(
    parent: unknown,
    args: Record<string, any>,
    ctx: any,
  ) {
    return namedInputAction(
      compatibilityMutations.bmsPosRestaurantIncomingAction,
      "accept",
      parent,
      args,
      ctx,
    );
  },
  async bmsPosRestaurantSetOrderingPaused(
    parent: unknown,
    args: Record<string, any>,
    ctx: any,
  ) {
    return namedInputAction(
      compatibilityMutations.bmsPosRestaurantIncomingAction,
      "pause",
      parent,
      args,
      ctx,
    );
  },
  async bmsPosRestaurantCancelOrderLines(
    parent: unknown,
    args: Record<string, any>,
    ctx: any,
  ) {
    return namedInputAction(
      compatibilityMutations.bmsPosRestaurantIncomingAction,
      "cancel_lines",
      parent,
      args,
      ctx,
    );
  },
  async bmsPosRestaurantAcceptQrSubmission(
    parent: unknown,
    args: Record<string, any>,
    ctx: any,
  ) {
    return namedInputAction(
      compatibilityMutations.bmsPosRestaurantQrOrderAction,
      "accept",
      parent,
      args,
      ctx,
    );
  },
  async bmsPosRestaurantRejectQrSubmission(
    parent: unknown,
    args: Record<string, any>,
    ctx: any,
  ) {
    return namedInputAction(
      compatibilityMutations.bmsPosRestaurantQrOrderAction,
      "reject",
      parent,
      args,
      ctx,
    );
  },
  async bmsPosRestaurantContactRequest(
    parent: unknown,
    args: Record<string, any>,
    ctx: any,
  ) {
    return namedInputAction(
      compatibilityMutations.bmsPosRestaurantRequestAction,
      "contact",
      parent,
      args,
      ctx,
    );
  },
  async bmsPosRestaurantConfirmRequest(
    parent: unknown,
    args: Record<string, any>,
    ctx: any,
  ) {
    return namedInputAction(
      compatibilityMutations.bmsPosRestaurantRequestAction,
      "confirm",
      parent,
      args,
      ctx,
    );
  },
  async bmsPosRestaurantCancelRequest(
    parent: unknown,
    args: Record<string, any>,
    ctx: any,
  ) {
    return namedInputAction(
      compatibilityMutations.bmsPosRestaurantRequestAction,
      "cancel",
      parent,
      args,
      ctx,
    );
  },
  async bmsPosRestaurantAcknowledgeServiceCall(
    parent: unknown,
    args: Record<string, any>,
    ctx: any,
  ) {
    return namedInputAction(
      compatibilityMutations.bmsPosRestaurantServiceCallAction,
      "acknowledge",
      parent,
      args,
      ctx,
    );
  },
  async bmsPosRestaurantCompleteServiceCall(
    parent: unknown,
    args: Record<string, any>,
    ctx: any,
  ) {
    return namedInputAction(
      compatibilityMutations.bmsPosRestaurantServiceCallAction,
      "complete",
      parent,
      args,
      ctx,
    );
  },
  async bmsPosRestaurantAddWaitlistEntry(
    parent: unknown,
    args: Record<string, any>,
    ctx: any,
  ) {
    return namedInputAction(
      compatibilityMutations.bmsPosRestaurantWaitlistAction,
      "add",
      parent,
      args,
      ctx,
    );
  },
  async bmsPosRestaurantCallWaitlistEntry(
    parent: unknown,
    args: Record<string, any>,
    ctx: any,
  ) {
    return namedInputAction(
      compatibilityMutations.bmsPosRestaurantWaitlistAction,
      "call",
      parent,
      args,
      ctx,
    );
  },
  async bmsPosRestaurantCancelWaitlistEntry(
    parent: unknown,
    args: Record<string, any>,
    ctx: any,
  ) {
    return namedInputAction(
      compatibilityMutations.bmsPosRestaurantWaitlistAction,
      "cancel",
      parent,
      args,
      ctx,
    );
  },
  async bmsPosRestaurantNoShowWaitlistEntry(
    parent: unknown,
    args: Record<string, any>,
    ctx: any,
  ) {
    return namedInputAction(
      compatibilityMutations.bmsPosRestaurantWaitlistAction,
      "no_show",
      parent,
      args,
      ctx,
    );
  },
  async bmsPosRestaurantSeatWaitlistEntry(
    parent: unknown,
    args: Record<string, any>,
    ctx: any,
  ) {
    return namedInputAction(
      compatibilityMutations.bmsPosRestaurantWaitlistAction,
      "seat",
      parent,
      args,
      ctx,
    );
  },
});
