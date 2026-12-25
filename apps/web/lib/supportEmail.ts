/**
 * The support address customers may write to, or "" when nobody has set one. Never fall back to an
 * invented address: a privacy request sent there reaches a stranger or nobody.
 */
export function supportEmail(): string {
  return (process.env.NEXT_PUBLIC_SUPPORT_TO_EMAIL ?? "").trim();
}
