# Web document security headers

The public, admin, checkout, POS, and kiosk documents use one policy in
`apps/web/lib/webSecurityPolicy.ts`, applied by `apps/web/middleware.ts` before
Next.js renders. The root layout already reads cookies and is dynamically
rendered. Middleware generates a fresh nonce, puts the CSP on both the request
(so Next.js nonces its framework scripts) and response, and the authored inline
theme/JSON-LD scripts receive the same nonce. Script policy does not allow
`unsafe-inline`; `unsafe-eval` is development-only. Styles still permit inline
CSS because Ant Design and existing components inject styles at runtime.
`connect-src` lists the configured GraphQL HTTP and realtime WebSocket endpoints analytics
hosts, and the Google and Facebook sign-in endpoints. It does not infer the public host from Next's internal bind address.
Only HTTPS GraphQL origins are admitted in production; HTTP is accepted for
local development. Relative GraphQL URLs remain covered by `'self'`.
`img-src` and `media-src` retain
HTTPS sources because existing tenant product images and media URLs may refer
to external hosts; this leaves a bounded but broad source warning in ZAP.

Documents deny framing with `frame-ancestors 'none'` and `X-Frame-Options: DENY`.
The Electron POS and assisted kiosk shells load the site as top-level pages;
they do not frame it. The admin mail/report `srcDoc` previews remain sandboxed.
API routes do not receive this document CSP: the tax-control HTML preview has
its own `frame-ancestors 'self'` policy, and the printable tax report has its own
`frame-ancestors 'none'` policy. Do not add a second, global CSP at Caddy or in
`next.config.js` without preserving those route-specific policies.

`Referrer-Policy` is `no-referrer` on admin, checkout, POS, kiosk, booking-token,
and tax-invoice documents. `/admin/login` is the exception: Google Identity Services refuses a page
that hides its origin, so it sends the origin only. Public marketing pages use
`strict-origin-when-cross-origin`. `Permissions-Policy` allows camera,
microphone, geolocation, USB, fullscreen, and screen wake lock for the same
origin because POS scanning, nearby search, printing, and displays use them.
The Web Apollo client sends `x-scope: admin` from `/admin` pages because those
documents omit `Referer`; the GraphQL route verifies the admin cookie for that
scope. It must not rely on the document middleware's `x-scope` request header,
which is not forwarded to later browser API requests.
The `lang` and `theme` cookies are client-readable preferences; making them
`HttpOnly` would break the frontend. Client writes add `Secure` on HTTPS and
keep `SameSite=Lax`. Authentication cookies remain separate and `HttpOnly`.
Cloud production issues `ADMIN_COOKIE`, `USER_COOKIE`, and acting-tenant cookies
with `Secure` even when `COOKIE_SECURE` is absent or set to `0`. The only HTTP
exception is the explicit `BMS_DEPLOYMENT_MODE=retail-local` plus
`COOKIE_SECURE=0` installed-LAN profile. Login and logout use the same helper so
deletion works on that profile.

Production Caddy adds `Strict-Transport-Security: max-age=15552000` and
`X-Content-Type-Options: nosniff` on `bms.jachoei.com`. HSTS has no
`includeSubDomains` or `preload`: `releases.jachoei.com` and other hosts have
independent deployment/certificate lifecycles. The local Caddy profile does not
set HSTS. `docker-compose.prod.yml` mounts `Caddyfile.server` into Caddy;
deploying the Web image alone does not apply the proxy change. Validate and
reload Caddy with the reviewed file as part of the rollout. Custom deployments
that copy the Caddyfile need to update that copy too.

## Verification

1. Run `node scripts/run-contract-tests.mjs pure web-document-security` and
   `cd apps/web && npm run gate`. With the built Web server running, run
   `node scripts/web-security-header-smoke.mjs http://127.0.0.1:3114`. On a
   deployed HTTPS environment behind Caddy, pass that origin and
   `--expect-proxy` to include HSTS/nosniff assertions.
2. On a deployed non-production environment, inspect response headers on
   `/th`, `/admin/login`, `/checkout`, `/pos`, `/kiosk/<test-token>`, and
   `/retail-kiosk/<test-token>`. A document must have one CSP with a fresh nonce,
   `frame-ancestors 'none'`, `X-Frame-Options: DENY`, HSTS, and nosniff. Check
   `/api/bms/tax-controls` and `/api/bms/reports/tax-print` with authorized test
   accounts to confirm their existing CSP is not combined with the document CSP.
3. Open public, login, checkout, POS, and kiosk pages at desktop and mobile
   widths. Confirm scripts/styles load, login and payment forms still work, POS
   camera/printing controls remain available, and admin `srcDoc` previews render
   within their sandbox. Review browser CSP violations, not just HTTP status.
4. Run ZAP Baseline against the deployed environment. The historical SQL-source
   alert matched ordinary English guide text beginning with “select”; it did
   not expose SQL. Search-parameter XSS remains a manual check: the sampled
   `<b>` payload was HTML-escaped in the input attribute and Next flight data.
   Do not suppress a future XSS alert without checking its rendered context.
5. After a production deployment, verify production response headers directly
   before describing the production site as fixed.
