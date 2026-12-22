// =============================================================
// Phone numbers on POS device reads (POS + backend recheck 2026-12-07, K9b)
// -------------------------------------------------------------
// Member search, recent/last sale and deposit lookups answer a device token without a cashier PIN,
// and a three-character member search matches any phone that contains it. Those reads only need
// enough of the number for a cashier to confirm the customer, so they show the last four digits.
// Admin screens and PIN-gated flows keep using the stored value.
// =============================================================

/** `0812345678` → `xxxxxx5678`; short or empty values never reveal more than they hide. */
export function maskPhoneForDevice(phone: string | null | undefined): string | null {
  if (phone == null) return null;
  const digits = String(phone).replace(/\D/g, "");
  if (!digits) return null;
  if (digits.length <= 4) return "x".repeat(digits.length);
  return `${"x".repeat(digits.length - 4)}${digits.slice(-4)}`;
}
