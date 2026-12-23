export type OrderEmailKey = "paid" | "packing" | "ready" | "shipped" | "completed" | "cancelled" | "returned";

/** PICKUP is read from the persisted order, never inferred from a caller or email recipient. */
export function orderEmailTemplateKey(status: OrderEmailKey, fulfillmentType: string | null): string {
  if (fulfillmentType === "PICKUP" &&
      (status === "paid" || status === "packing" || status === "ready" || status === "shipped" || status === "completed")) {
    return `order.pickup.${status}`;
  }
  return `order.${status}`;
}

/** Retries wait 1 min, 5 min, 30 min, 2 h, then the message is FAILED. */
const RETRY_DELAYS_SECONDS = [60, 300, 1800, 7200] as const;
export const ORDER_EMAIL_MAX_ATTEMPTS = RETRY_DELAYS_SECONDS.length + 1;
/** A queue that was switched off for days must not write to customers about old orders. */
export const ORDER_EMAIL_MAX_AGE_HOURS = 24;
export function orderEmailRetryDelaySeconds(attempt: number): number {
  return RETRY_DELAYS_SECONDS[Math.min(Math.max(attempt, 1), RETRY_DELAYS_SECONDS.length) - 1];
}

const NEVER_CONNECTED = new Set(["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "EHOSTUNREACH", "ENETUNREACH", "EDNS"]);

/**
 * What a failed send says about delivery. RETRY only when the message certainly was not accepted.
 * A timeout or a dropped connection may follow an accepted message, and nodemailer reports both
 * with command "CONN" even in the middle of a send, so everything unproven is UNKNOWN.
 */
export function classifyMailFailure(error: unknown): { outcome: "RETRY" | "FAILED" | "UNKNOWN"; code: string } {
  const e = (error ?? {}) as { message?: unknown; code?: unknown; originalCode?: unknown; responseCode?: unknown; syscall?: unknown };
  const message = String(e.message ?? "");
  if (/^(?:Missing (?:SENDGRID|GMAIL|SMTP|MAIL)_|Invalid SMTP_)/.test(message)) return { outcome: "FAILED", code: "MAIL_NOT_CONFIGURED" };
  // An SMTP reply is definite: 4yz = not accepted now, 5yz = refused (RFC 5321 §4.2.1).
  const smtp = Number(e.responseCode);
  if (smtp >= 400 && smtp < 500) return { outcome: "RETRY", code: "PROVIDER_BUSY" };
  if (e.code === "EAUTH") return { outcome: "FAILED", code: "PROVIDER_AUTH" };
  if (smtp >= 500 && smtp < 600) return { outcome: "FAILED", code: "PROVIDER_REJECTED" };
  if (e.code === "EENVELOPE") return { outcome: "FAILED", code: "PROVIDER_REJECTED" };
  // The SendGrid client puts the HTTP status in `code`.
  if (typeof e.code === "number") {
    if (e.code === 429 || e.code === 503) return { outcome: "RETRY", code: "PROVIDER_BUSY" };
    if (e.code === 401 || e.code === 403) return { outcome: "FAILED", code: "PROVIDER_AUTH" };
    if (e.code >= 400 && e.code < 500 && e.code !== 408) return { outcome: "FAILED", code: "PROVIDER_REJECTED" };
    return { outcome: "UNKNOWN", code: "PROVIDER_RESULT_UNKNOWN" };
  }
  if (NEVER_CONNECTED.has(String(e.code)) || NEVER_CONNECTED.has(String(e.originalCode)) || e.syscall === "connect"
    || /^(?:Connection timeout|Greeting never received)/.test(message)) return { outcome: "RETRY", code: "PROVIDER_UNREACHABLE" };
  return { outcome: "UNKNOWN", code: "PROVIDER_RESULT_UNKNOWN" };
}
