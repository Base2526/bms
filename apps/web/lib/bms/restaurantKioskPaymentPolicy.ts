/** UI evidence only. None of these predicates authorize a POS payment. */
export function isSingleSourceKioskCheck(lines: Array<{ lineNo: number | null; orderItemId: string | null }>,
  expectedCount: number): boolean {
  return lines.length === expectedCount && expectedCount > 0
    && lines.every((line, index) => Number(line.lineNo) === index + 1 && !!line.orderItemId);
}

export function isCurrentKioskPaymentConfirmation(input: {
  checkStatus: string; orderStatus: string | null; currentCheckId: string;
  currentOrderId: string | null; checkVersion: number; amountDue: number;
  orderTotal: number | null; confirmedCheckId: string | null; confirmedOrderId: string | null;
  confirmedVersion: number | null; confirmedTotal: number | null; confirmedAt: Date | null;
  now: number;
}): boolean {
  return input.checkStatus === "OPEN" && input.orderStatus === "PENDING"
    && !!input.currentOrderId && !!input.confirmedAt
    && input.confirmedAt.getTime() <= input.now
    && input.confirmedAt.getTime() > input.now - 5 * 60_000
    && input.confirmedCheckId === input.currentCheckId
    && input.confirmedOrderId === input.currentOrderId
    && input.confirmedVersion === input.checkVersion
    && input.confirmedTotal !== null && input.confirmedTotal > 0
    && input.confirmedTotal === input.amountDue && input.confirmedTotal === input.orderTotal;
}

export function hasKioskPaidEvidence(input: {
  checkStatus: string; orderStatus: string | null; paidAt: Date | null;
  voidedAt: Date | null; confirmedPaymentCount: number;
}): boolean {
  return input.checkStatus === "PAID" && input.orderStatus === "COMPLETED"
    && !!input.paidAt && !input.voidedAt && input.confirmedPaymentCount > 0;
}
