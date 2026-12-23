import { createHash } from "node:crypto";

/** What the customer must see and accept before a restaurant table request is written. */
export type RestaurantReservationDraft = { locationId: string; partySize: number; desiredAt: string; note: string | null };
export type RestaurantReservationQuote = {
  draft: RestaurantReservationDraft; branch: string; timezone: string; fingerprint: string; expiresAt: number;
};

export const restaurantReservationFingerprint = (draft: RestaurantReservationDraft, customerId: string) =>
  createHash("sha256").update(JSON.stringify([customerId, draft.locationId, draft.partySize, draft.desiredAt, draft.note ?? ""])).digest("hex");

export function restaurantReservationSummary(quote: RestaurantReservationQuote, english: boolean) {
  const { draft, branch, timezone } = quote;
  const when = new Date(draft.desiredAt).toLocaleString(english ? "en-GB" : "th-TH", { timeZone: timezone, dateStyle: "full", timeStyle: "short" });
  return english
    ? `Please check this table request: ${branch}, ${when} (${timezone}), ${draft.partySize} people.${draft.note ? ` Note: ${draft.note}.` : ""} It is a request for staff review, not a confirmed table.\n1. Submit request\n2. Edit request`
    : `กรุณาตรวจคำขอจองโต๊ะ: ${branch} ${when} (${timezone}) จำนวน ${draft.partySize} คน${draft.note ? ` หมายเหตุ: ${draft.note}` : ""} นี่เป็นคำขอ ร้านต้องรับก่อน ยังไม่ได้จองโต๊ะ\n1. ยืนยันส่งคำขอ\n2. แก้ไขคำขอ`;
}

/** A saved summary is not consent after another message came in between. */
export const isLatestRestaurantReservationSummary = (quote: RestaurantReservationQuote, lastAssistant: string) =>
  [false, true].some(english => restaurantReservationSummary(quote, english).trim() === lastAssistant.trim());

export function restaurantReservationReceipt(id: string, status: string | undefined, english: boolean) {
  const ref = id.slice(0, 8);
  if (status === "WAITING" || status === "CALLED") return english
    ? `The restaurant has accepted table request #${ref} into its reservation board. No table has been assigned or seated yet; please follow the restaurant's instructions.`
    : `ร้านรับคำขอโต๊ะ #${ref} เข้ากระดานจองแล้วค่ะ แต่ยังไม่ได้จัดโต๊ะหรือพาเข้านั่ง กรุณาทำตามคำแนะนำของร้านนะคะ`;
  return english
    ? `Table request #${ref} was sent for staff review. No table is reserved or confirmed yet; please wait for the restaurant to accept it.`
    : `ส่งคำขอโต๊ะ #${ref} ให้พนักงานตรวจแล้วค่ะ ตอนนี้ยังไม่ได้จองหรือยืนยันโต๊ะ กรุณารอร้านกดรับคำขอก่อนนะคะ`;
}
