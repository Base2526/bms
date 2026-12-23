import { createPosTranslator } from '@/i18n/posClient';
import { getLangCookie } from '@/lib/lang';
import { PosConnectionError, runWithOperationTimeout } from "@pos-core/operation";
import { describePosConnectionFailure, isPosBusinessError, newPosAttemptId, posTransportError } from "@pos-core/connectionFailure";
import { safePosDiagnosticOperation } from "@pos-core/diagnosticOperations";
import { getOperationAST } from "graphql/utilities/getOperationAST";
import { parse } from "graphql/language/parser";

export const POS_BOOTSTRAP_QUERY = `
  query PosBootstrap {
    bmsPosSession {
      device { id code name registeredPosNo scanner { mode prefixKey suffixKey maxGapMs } }
      location { id name branchCode vatCode pharmacistName pickupQueue { enabled autoHideMinutes showPreparing boardMessage } }
      shift { id locationId deviceId status openedBy openedAt openingFloat countedCash expectedCash cashVariance closedAt pharmacistUserId }
      shiftReturnSummary { returnCount returnTotal settledTotal pendingTotal pendingCount }
      cashiers { id name email role isPharmacist hasPin posOnly }
      approvers { id name email role isPharmacist hasPin posOnly approvals }
      store { name businessHours website taxId receiptLanguageMode address phone logoUrl customerDisplayBackgroundUrl customerDisplayPromoSlides customerDisplayPromoIntervalSeconds paymentQr { payload accountName promptpayId } }
      surface
      businessArchetype
      vat { registered priceIncludesVat rate calendarEra cashRounding }
    }
  }
`;

export const VERIFY_CASHIER_MUTATION = `
  mutation VerifyPosCashier($input: BmsPosCredentialsInput!) {
    bmsPosVerifyCashier(input: $input) { id name email role isPharmacist hasPin posOnly }
  }
`;

export const POS_CATALOG_QUERY = `
  query MobilePosCatalog($q: String = "") {
    bmsPosCatalogSearch(q: $q) {
      items { sku name price availability availableTotal imageUrl availableSizes { size available price } }
    }
  }
`;

export const POS_SCAN_QUERY = `
  query MobilePosScan($code: String!, $size: String, $packCode: String, $surface: String = "RETAIL_POS") {
    bmsPosScan(code: $code, size: $size, packCode: $packCode, surface: $surface, withImage: true) {
      sku size productName receiptName baseQty packCode unitName packPrice basePrice available
      stockTracked serialTracked scaleBarcode imageUrl barcode
      priceTiers { minQty scope size unitPrice discountPct }
      promotion { kind buyQty getQty bundlePrice id buySku buySize giftSku giftSize }
      modifiers { code name priceDelta groupCode groupName selectionType minSelect maxSelect defaultSelected }
      packs { code unitName baseQty price }
    }
  }
`;

export const POS_SHIFT_MUTATION = `
  mutation MobilePosShift($input: BmsPosShiftInput!) {
    bmsPosShift(input: $input) {
      status reason
      shift { id locationId deviceId status openedBy openedAt openingFloat countedCash expectedCash cashVariance closedAt pharmacistUserId }
    }
  }
`;

export const POS_SALE_MUTATION = `
  mutation MobilePosSale($input: BmsPosSaleInput!) {
    bmsPosSale(input: $input) {
      status reason orderId receiptNo billNo subtotal discount total cashTendered cashChange
      pointsUsed pointsEarned pointsBalance code available requested serial roundingAmount replayed
      blockers { sku status salePolicy requested maxQuantity }
      pickupQueue { id queueNo label }
      pickupQueueError
    }
  }
`;

/** What an earlier sale request became. Needs no open shift; EMPTY = no payment under this key. */
export const POS_SALE_RECOVERY_QUERY = `
  query MobilePosSaleRecovery($input: BmsPosSaleRecoveryInput!) {
    bmsPosSaleRecovery(input: $input) {
      status reason orderId receiptNo billNo subtotal discount total cashTendered cashChange
      pointsEarned pointsBalance roundingAmount replayed
    }
  }
`;

export const POS_LAST_SALE_QUERY = `
  query DesktopPosLastSale {
    bmsPosLastSale {
      orderId receiptNo billNo docNo taxRequestUrl taxRequestUnavailableReason soldAt total cashierName branchCode locationName posLabel pickupQueueLabel
      posDeviceId shiftId saleLocationId roundingAmount paymentMethod paymentRef cashTendered
      cashChange memberName memberNo
      pointsEarned pointsBalance pointsExpiring pointsExpireAt promotionNotes
      boardGameTimeNotes
      extraLines { label qty unitAmount amount }
      lines { receiptName size packQty packPrice }
      payments { method amount ref cashTendered cashChange }
      discountLines { label amount }
      vat { rate vatAmount netBeforeVat exemptAmount roundingAmount }
    }
  }
`;

export const POS_BOARD_GAME_CHECKOUT_QUERY = `
  query DesktopPosBoardGameCheckout($credentials: BmsPosCredentialsInput!, $id: ID!) {
    bmsPosBoardGameCheckout(credentials: $credentials, id: $id) {
      id
      sessionId
      groupNo
      sessionGroupCount
      tableCode
      tableName
      billingMode
      startedAt
      endedAt
      amountDue
      tabAmount
      tabPricingDiscountAmount
      tabItemCount
      totalDue
      chargeLineCount
      passCoveredAmount
      offerCode
      offerName
      offerDiscountAmount
      offerEvaluation { status evaluatedAt omittedCount checks { offerCode offerName reason } }
      chargeLines {
        participantId displayName participantType billingGroupNo rateCode rateName
        joinedAt actualEndedAt chargedUntil actualMinutes billableMinutes hourlyRate amount
        grossAmount coveredMinutes coveredAmount offerDiscountAmount
        offerPaidMinutes offerFreeMinutes
      }
      tabItems { id sku productName size packCode unitName quantity unitPrice amount }
    }
  }
`;

export type PosCashier = {
  id: string;
  name: string | null;
  email: string | null;
  role: string | null;
  isPharmacist: boolean;
  hasPin: boolean;
  posOnly: boolean;
};

export type PosShift = {
  id: string;
  locationId: string;
  deviceId: string;
  status: string;
  openedBy: string;
  openedAt: string;
  openingFloat: number;
};

export type PosBootstrap = {
  device: {
    id: string;
    code: string;
    name: string | null;
    registeredPosNo: string | null;
    scanner: { mode: string; prefixKey: string; suffixKey: string; maxGapMs: number };
  };
  location: { id: string; name: string; branchCode: string; pickupQueue?: {
    enabled: boolean; autoHideMinutes: number; showPreparing: boolean; boardMessage: string | null;
  } } | null;
  shift: PosShift | null;
  cashiers: PosCashier[];
  approvers: Array<PosCashier & { approvals: string[] }>;
  store: {
    name?: string | null;
    businessHours?: string | null;
    website?: string | null;
    taxId: string | null;
    receiptLanguageMode: string;
    logoUrl: string | null;
    customerDisplayBackgroundUrl: string | null;
    customerDisplayPromoSlides: string[];
    customerDisplayPromoIntervalSeconds: number;
    address: string | null;
    phone: string | null;
    paymentQr: { payload: string; accountName: string | null; promptpayId: string | null } | null;
  };
  surface: string;
  businessArchetype: string | null;
  vat: { registered: boolean; priceIncludesVat: boolean; rate: number; calendarEra: string; cashRounding: string };
};

export type PosCatalogItem = {
  sku: string;
  name: string;
  price: number;
  availability: string;
  availableTotal: number;
  imageUrl: string | null;
  availableSizes: Array<{ size: string; available: number; price: number | null }>;
};

export type PosScanHit = {
  barcode?: string | null;
  sku: string;
  size: string;
  productName: string;
  receiptName: string;
  baseQty: number;
  packCode: string;
  unitName: string;
  packPrice: number;
  basePrice: number;
  available: number;
  /** false = `available` is not a selling ceiling (bundle, RECIPE/NON_STOCK menu). */
  stockTracked: boolean;
  serialTracked: boolean;
  scaleBarcode: string | null;
  imageUrl: string | null;
  priceTiers: Array<{ minQty: number; scope: string | null; size: string | null; unitPrice: number | null; discountPct: number | null }>;
  promotion: { kind: string; buyQty: number; getQty: number | null; bundlePrice: number | null;
    id?: string | null; buySku?: string | null; buySize?: string | null; giftSku?: string | null; giftSize?: string | null } | null;
  modifiers: Array<{ code: string; name: string; priceDelta: number; groupCode: string; groupName: string; selectionType: string; minSelect: number; maxSelect: number | null; defaultSelected: boolean }>;
  packs: Array<{ code: string; unitName: string; baseQty: number; price: number }>;
};

export type PosBoardGameCheckout = {
  id: string;
  sessionId: string;
  groupNo: number;
  sessionGroupCount: number;
  tableCode: string;
  tableName: string;
  billingMode: string;
  startedAt: string;
  endedAt: string;
  amountDue: number;
  tabAmount: number;
  tabPricingDiscountAmount: number;
  tabItemCount: number;
  totalDue: number;
  chargeLineCount: number;
  passCoveredAmount: number;
  offerCode: string | null;
  offerName: string | null;
  offerDiscountAmount: number;
  offerEvaluation?: {
    status: string;
    evaluatedAt: string;
    omittedCount: number;
    checks: Array<{ offerCode: string; offerName: string; reason: string }>;
  } | null;
  chargeLines: Array<{
    participantId: string;
    displayName: string | null;
    participantType: string;
    billingGroupNo: number;
    rateCode: string | null;
    rateName: string | null;
    joinedAt: string | null;
    actualEndedAt: string | null;
    chargedUntil: string | null;
    actualMinutes: number | null;
    billableMinutes: number;
    hourlyRate: number;
    amount: number;
    grossAmount: number | null;
    coveredMinutes: number | null;
    coveredAmount: number | null;
    offerDiscountAmount: number | null;
    offerPaidMinutes?: number | null;
    offerFreeMinutes?: number | null;
  }>;
  tabItems: Array<{
    id: string;
    sku: string;
    productName: string;
    size: string;
    packCode: string | null;
    unitName: string | null;
    quantity: number;
    unitPrice: number;
    amount: number;
  }>;
};

export type PosVariantSelection = {
  scanCode: string;
  sku: string;
  productName: string;
  imageUrl: string | null;
  variants: Array<{ size: string; available: number; price: number; stockTracked: boolean }>;
};

function readVariantSelection(extensions: Record<string, unknown> | undefined): PosVariantSelection | null {
  if (extensions?.code !== "CONFLICT" || extensions.reason !== "VARIANT_SELECTION_REQUIRED") return null;
  const selection = extensions.selection as PosVariantSelection | undefined;
  if (!selection || typeof selection.scanCode !== "string" || !selection.scanCode.trim()
    || typeof selection.sku !== "string" || !selection.sku.trim() || typeof selection.productName !== "string"
    || !(selection.imageUrl === null || typeof selection.imageUrl === "string")
    || !Array.isArray(selection.variants) || !selection.variants.length
    || selection.variants.some((variant) => !variant || typeof variant.size !== "string" || !variant.size.trim()
      || typeof variant.available !== "number" || !Number.isFinite(variant.available) || variant.available < 0
      || typeof variant.price !== "number" || !Number.isFinite(variant.price) || variant.price < 0
      || typeof variant.stockTracked !== "boolean")) return null;
  return {
    scanCode: selection.scanCode, sku: selection.sku, productName: selection.productName, imageUrl: selection.imageUrl,
    variants: selection.variants.map(({ size, available, price, stockTracked }) => ({ size, available, price, stockTracked })),
  };
}

export class PosGraphqlError extends Error {
  constructor(message: string, public readonly code: string | null, public readonly httpStatus: number | null = null,
    public readonly variantSelection: PosVariantSelection | null = null) {
    super(message);
    this.name = "PosGraphqlError";
  }
}

const lastDesktopDiagnosticAt = new Map<string, number>();
let desktopGraphqlFailure = false;
function reportDesktopGraphql(input: Parameters<NonNullable<NonNullable<Window['bmsDesktop']>['recordDiagnostic']>>[0], mutation = false) {
  if (typeof window === 'undefined' || !window.bmsDesktop?.recordDiagnostic) return;
  const key = `${input.action}:${input.code}`;
  const now = Date.now();
  if (!mutation && input.status !== 'success' && now - (lastDesktopDiagnosticAt.get(key) ?? 0) < 30_000) return;
  lastDesktopDiagnosticAt.set(key, now);
  void window.bmsDesktop.recordDiagnostic(input).catch(() => undefined);
}

export async function posGraphqlRequest<T>(
  token: string,
  query: string,
  variables: Record<string, unknown> = {},
): Promise<T> {
  const posText = createPosTranslator(getLangCookie() ?? "th");
  let mutation = true;
  let operationName = 'Unknown';
  try {
    const operation = getOperationAST(parse(query));
    mutation = operation?.operation !== 'query';
    operationName = safePosDiagnosticOperation(operation?.name?.value);
  } catch { /* fail conservatively */ }
  const attemptId = newPosAttemptId();
  const startedAt = Date.now();
  let httpStatus: number | null = null;
  let serverResponded = false;
  try { return await runWithOperationTimeout(async (signal) => {
    const response = await fetch("/api/graphql", {
      method: "POST",
      cache: "no-store",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${token}`,
        "x-pos-device-token": token,
        "x-scope": "pos",
        "x-pos-attempt-id": attemptId,
      },
      body: JSON.stringify({ query, variables }),
      signal,
    }).catch((error: unknown) => {
      throw new PosConnectionError(error instanceof Error ? error.message : "ติดต่อเซิร์ฟเวอร์ไม่ได้");
    });
    httpStatus = response.status;
    serverResponded = response.headers.get('x-pos-attempt-id') === attemptId;
    const body = (await response.json().catch(() => null)) as {
      data?: T;
      errors?: Array<{ message?: string; extensions?: Record<string, unknown> & { code?: string } }>;
    } | null;
    const validErrors = body?.errors == null || (Array.isArray(body.errors)
      && body.errors.every(error => error && typeof error.message === 'string'));
    const errors = validErrors && Array.isArray(body?.errors) ? body.errors : [];
    const validData = body?.data != null && typeof body.data === 'object' && !Array.isArray(body.data)
      && Object.keys(body.data).length > 0;
    if (!response.ok || errors.length || !validData || !validErrors) {
      // Prefer uncertainty over a decided rejection if several fields failed differently.
      const first = errors.find(error => !isPosBusinessError(error.extensions?.code)) ?? errors[0];
      const code = response.status === 408 || response.status === 504 ? 'POS_TIMEOUT'
        : response.status >= 500 ? 'INTERNAL_SERVER_ERROR'
          : first?.extensions?.code ?? (response.ok ? 'INVALID_RESPONSE' : null);
      const failure = describePosConnectionFailure({ code, httpStatus: response.status }, mutation, posText);
      throw new PosGraphqlError(
        response.ok && isPosBusinessError(code) ? first!.message! : failure.message,
        code,
        response.status,
        readVariantSelection(first?.extensions),
      );
    }
    if (desktopGraphqlFailure) {
      reportDesktopGraphql({ action: `graphql.${operationName}`, code: 'POS_RECOVERED', route: '/api/graphql',
        durationMs: Date.now() - startedAt, httpStatus, correlationId: attemptId,
        serverResponded, status: 'success', previousState: 'offline', nextState: 'online' });
      desktopGraphqlFailure = false;
    }
    return body!.data!;
  }); } catch (error) {
    const publicError = error instanceof PosGraphqlError ? error : posTransportError(error, mutation, posText);
    const failure = describePosConnectionFailure({ code: publicError.code, httpStatus: publicError.httpStatus }, mutation, posText);
    if (failure.kind !== 'business') desktopGraphqlFailure = true;
    reportDesktopGraphql({ action: `graphql.${operationName}`, code: failure.code, route: '/api/graphql',
      durationMs: Date.now() - startedAt, httpStatus, correlationId: attemptId,
      serverResponded, outcome: failure.outcome, status: failure.kind === 'business' ? 'warning' : 'error' }, mutation);
    throw publicError;
  }
}
