/** Cloud authentication cookies require HTTPS even if COOKIE_SECURE is omitted. */
export function secureSessionCookie(): boolean {
  if (process.env.NODE_ENV !== "production") return false;
  // Retail Local's installed, LAN-only HTTP profile explicitly opts out.
  return !(process.env.BMS_DEPLOYMENT_MODE === "retail-local"
    && process.env.COOKIE_SECURE === "0");
}
