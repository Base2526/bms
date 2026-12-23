// Document policy only. API routes may return their own, more restrictive CSP
// (notably the tax-print HTML) and must not inherit a second policy.
export function documentContentSecurityPolicy(
  nonce: string,
  development: boolean,
  configuredRealtimeWs: string | undefined,
  configuredGraphqlHttp?: string,
): string {
  const connectSources = [
    "'self'",
    "https://www.google-analytics.com", "https://region1.google-analytics.com",
    "https://www.googletagmanager.com",
    // Google Identity Services and the Facebook JS SDK, used by the sign-in buttons.
    "https://accounts.google.com/gsi/", "https://graph.facebook.com", "https://www.facebook.com",
  ];
  if (configuredGraphqlHttp) {
    try {
      const http = new URL(configuredGraphqlHttp);
      if ((http.protocol === "https:" || (development && http.protocol === "http:")) &&
        !http.username && !http.password) {
        connectSources.push(http.origin);
      }
    } catch { /* Relative URLs are covered by 'self'; invalid URLs do not widen CSP. */ }
  }
  if (configuredRealtimeWs) {
    try {
      const ws = new URL(configuredRealtimeWs);
      if ((ws.protocol === "ws:" || ws.protocol === "wss:") && !ws.username && !ws.password) {
        connectSources.push(ws.origin);
      }
    } catch { /* An invalid optional endpoint does not widen CSP. */ }
  }
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' https://www.googletagmanager.com https://unpkg.com https://accounts.google.com https://connect.facebook.net${development ? " 'unsafe-eval'" : ""}`,
    // Ant Design and existing page components inject styles at runtime.
    "style-src 'self' 'unsafe-inline' https://unpkg.com https://accounts.google.com/gsi/style",
    "img-src 'self' https: data: blob:",
    "font-src 'self' data:",
    `connect-src ${[...new Set(connectSources)].join(" ")}`,
    "media-src 'self' https: data: blob:",
    "worker-src 'self' blob:",
    "frame-src 'self' https://accounts.google.com https://www.facebook.com",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self' https://accounts.google.com https://www.facebook.com",
    "frame-ancestors 'none'",
    ...(development ? [] : ["upgrade-insecure-requests"]),
  ].join("; ");
}

export const DOCUMENT_PERMISSIONS_POLICY =
  "camera=(self), microphone=(self), geolocation=(self), usb=(self), fullscreen=(self), screen-wake-lock=(self)";

const PRIVATE_DOCUMENT_PREFIXES = [
  "/admin", "/checkout", "/pos", "/kiosk", "/retail-kiosk",
  "/q/", "/bg/", "/tax-invoice/", "/board-game/booking/",
];

export function documentReferrerPolicy(pathname: string): string {
  // Google Identity Services checks the page origin and refuses "no-referrer". Only the origin is sent.
  if (pathname === "/admin/login") return "strict-origin-when-cross-origin";
  return PRIVATE_DOCUMENT_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(prefix))
    ? "no-referrer"
    : "strict-origin-when-cross-origin";
}

export function isDocumentPath(pathname: string): boolean {
  return !pathname.startsWith("/api/") && pathname !== "/graphql" &&
    !pathname.startsWith("/_next/") &&
    !["/robots.txt", "/sitemap.xml", "/favicon.ico"].includes(pathname);
}
