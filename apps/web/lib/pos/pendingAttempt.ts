/**
 * Rules for a sale or deposit whose answer never arrived.
 *
 * The register keeps the exact request and its key. The server compares the whole request, so a
 * retry must repeat what was sent, including who sold and who approved; only PINs are typed again.
 */
export type PosAttemptBody = Record<string, any> & { idempotencyKey: string; cashierUserId: string };

/** What may be written to localStorage. A register stays open all day, so no PIN is ever kept. */
export function storableAttemptBody(body: PosAttemptBody): PosAttemptBody {
  return Object.fromEntries(Object.entries(body).filter(([name]) => !/pin$/i.test(name))) as PosAttemptBody;
}

export type AttemptPins = {
  cashierId: string;
  pin: string;
  discount?: { approverId: string; approverPin: string } | null;
  pharmacist?: { userId: string; pin: string } | null;
  credit?: { userId: string; pin: string } | null;
};

/** Which person must still enter a PIN before the original request can be repeated; null = none. */
export function missingAttemptPerson(body: PosAttemptBody, pins: AttemptPins):
  { role: "cashier" | "discount" | "pharmacist" | "credit"; userId: string } | null {
  if (body.cashierUserId !== pins.cashierId) return { role: "cashier", userId: body.cashierUserId };
  if (Number(body.manualDiscount) > 0 && body.discountApproverUserId
      && (pins.discount?.approverId !== body.discountApproverUserId || !pins.discount?.approverPin))
    return { role: "discount", userId: body.discountApproverUserId };
  if (body.pharmacistAuthorizerUserId
      && (pins.pharmacist?.userId !== body.pharmacistAuthorizerUserId || !pins.pharmacist?.pin))
    return { role: "pharmacist", userId: body.pharmacistAuthorizerUserId };
  if (body.creditApproverUserId
      && (pins.credit?.userId !== body.creditApproverUserId || !pins.credit?.pin))
    return { role: "credit", userId: body.creditApproverUserId };
  return null;
}

/** The original request with today's PINs. Call only when missingAttemptPerson() is null. */
export function repeatAttemptBody(body: PosAttemptBody, pins: AttemptPins): PosAttemptBody {
  return {
    ...body,
    pin: pins.pin,
    discountApproverPin: body.discountApproverUserId ? pins.discount?.approverPin ?? null : null,
    pharmacistAuthorizerPin: body.pharmacistAuthorizerUserId ? pins.pharmacist?.pin ?? null : null,
    creditApproverPin: body.creditApproverUserId ? pins.credit?.pin ?? null : null,
  };
}

/**
 * What a refusal says about the attempt.
 * RELEASE: nothing was saved, a corrected bill may use a new key.
 * KEEP: the earlier attempt may still be saved.
 * ASK: the server refused, but an order with this key may exist; look it up before deciding.
 */
export function refusedAttempt(input: { status?: unknown; httpStatus: number; repeated: boolean }): "RELEASE" | "KEEP" | "ASK" {
  if (typeof input.status === "string" && input.status) {
    if (input.status === "SERVER_ERROR") return "KEEP";
    return input.status === "PAYMENT_FAILED" ? "ASK" : "RELEASE";
  }
  // No business status: the request stopped at a check before the sale (PIN, permission, rate limit).
  // That says nothing about an earlier attempt with the same key.
  return !input.repeated && input.httpStatus >= 400 && input.httpStatus < 500 ? "RELEASE" : "KEEP";
}
