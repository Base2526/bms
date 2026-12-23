// apps/web/middleware.ts
import { NextRequest, NextResponse } from "next/server";
import { ADMIN_COOKIE, USER_COOKIE } from "./lib/auth/token";
import {
  isLocalizedPublicPath,
  localeFromPublicPath,
  localizedPublicPath,
  stripPublicLocale,
  type PublicSeoLocale,
} from "./lib/publicSeo";
import {
  DOCUMENT_PERMISSIONS_POLICY,
  documentContentSecurityPolicy,
  documentReferrerPolicy,
  isDocumentPath,
} from "./lib/webSecurityPolicy";

// import { useSessionCtx } from './lib/session-context';
// import { useSession } from './lib/useSession';

const PUBLIC = ["/admin/login"];
const PROTECTED_PREFIXES = ['/chat', '/my/posts', '/notification']; // ต้องล็อกอินก่อนเข้าดู
const NOINDEX_PREFIXES = [
  "/admin",
  "/api",
  "/checkout",
  "/pos",
  "/q/",
  "/bg/",
  "/tax-invoice/request",
  "/installer-report",
  "/login",
  "/register",
  "/forgot",
  "/reset",
  "/verify-email",
  "/shop-signup",
  "/chat",
  "/blocked",
  "/coupon/wallet",
  "/live-dashboard",
  "/my/",
  "/notification",
  "/settings",
  "/search",
  "/post",
  "/profile/",
  "/donate",
];

export const config = {
  // Every /api route is excluded: Next.js buffers a matched request body and hands the route
  // only its first 10 MB, before the route's own authorization and size bounds run. Middleware
  // added nothing there but the noindex header, which next.config.js now sends.
  matcher: [
    "/admin/:path*",
    "/((?!api/|_next/static|_next/image|favicon.ico|.*\\.(?:png|jpg|jpeg|svg|gif|webp)$).*)",

    '/chat/:path*', 
    '/profile/:path*',
    '/post/:path*'
  ],
};

export function middleware(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  const requestHeaders = new Headers(req.headers);
  const nonce = isDocumentPath(pathname) ? btoa(crypto.randomUUID()) : null;
  const contentSecurityPolicy = nonce
    ? documentContentSecurityPolicy(nonce, process.env.NODE_ENV === "development", process.env.NEXT_PUBLIC_GRAPHQL_WS, process.env.NEXT_PUBLIC_GRAPHQL_HTTP)
    : null;
  if (contentSecurityPolicy) {
    // Next.js reads the request CSP during dynamic rendering and nonces its own scripts.
    requestHeaders.set("Content-Security-Policy", contentSecurityPolicy);
    requestHeaders.set("x-nonce", nonce!);
  }
  const withDocumentPolicy = (response: NextResponse): NextResponse => {
    if (contentSecurityPolicy) {
      response.headers.set("Content-Security-Policy", contentSecurityPolicy);
      response.headers.set("X-Frame-Options", "DENY");
      response.headers.set("Referrer-Policy", documentReferrerPolicy(pathname));
      response.headers.set("Permissions-Policy", DOCUMENT_PERMISSIONS_POLICY);
    }
    return response;
  };

  const pathLocale = localeFromPublicPath(pathname);
  if (pathLocale) {
    const publicPath = stripPublicLocale(pathname);
    if (isLocalizedPublicPath(publicPath)) {
      const rewriteUrl = req.nextUrl.clone();
      rewriteUrl.pathname = publicPath;
      const requestCookies = req.cookies.getAll()
        .filter((cookie) => cookie.name !== "lang")
        .map((cookie) => `${cookie.name}=${cookie.value}`);
      requestCookies.push(`lang=${pathLocale}`);
      requestHeaders.set("cookie", requestCookies.join("; "));
      requestHeaders.set("x-bms-public-locale", pathLocale);
      requestHeaders.set("x-bms-public-path", publicPath);
      const response = NextResponse.rewrite(rewriteUrl, { request: { headers: requestHeaders } });
      response.cookies.set("lang", pathLocale, {
        path: "/",
        sameSite: "lax",
        secure: req.nextUrl.protocol === "https:",
      });
      return withDocumentPolicy(response);
    }
  }

  // A localized URL is internally rewritten to this path. The marker carried
  // with that rewrite must not trigger another redirect to the same URL.
  if (isLocalizedPublicPath(pathname) && !requestHeaders.get("x-bms-public-locale")) {
    const cookieLocale: PublicSeoLocale = req.cookies.get("lang")?.value === "en" ? "en" : "th";
    const localizedUrl = req.nextUrl.clone();
    localizedUrl.pathname = localizedPublicPath(pathname, cookieLocale);
    // This destination depends on a preference, so it must not be cached as permanent.
    const response = NextResponse.redirect(localizedUrl, 307);
    response.headers.set("Cache-Control", "private, no-store");
    response.headers.set("Vary", "Cookie");
    return withDocumentPolicy(response);
  }

  if (!pathname.startsWith("/admin")){
    const userToken = req.cookies.get(USER_COOKIE)?.value;
    const adminToken = req.cookies.get(ADMIN_COOKIE)?.value;
    const { pathname } = req.nextUrl;

    // ถ้าไม่มีทั้ง user/admin token และ path นี้อยู่ในกลุ่มที่ต้องล็อกอิน → redirect ไป /login
    if (!userToken && !adminToken && PROTECTED_PREFIXES.some(p => pathname === p || pathname.startsWith(p + "/"))) {
      const loginUrl = new URL('/login', req.url);
      // เก็บปลายทางเดิมรวม query string ไว้
      const next = pathname + (search || '');
      loginUrl.searchParams.set('next', next);
      return withDocumentPolicy(NextResponse.redirect(loginUrl));
    }

    return withDocumentPolicy(withNoIndexHeader(NextResponse.next({ request: { headers: requestHeaders } }), pathname));
  } 
  if (PUBLIC.includes(pathname)) return withDocumentPolicy(withNoIndexHeader(NextResponse.next({ request: { headers: requestHeaders } }), pathname));

  const token = req.cookies.get(ADMIN_COOKIE)?.value;

  if (!token) return withDocumentPolicy(redirectToLogin(req));


  // const pathname = url.pathname; // "/admin/posts"
  // const hostname = url.hostname; // "admin.example.com"

  const is_admin = pathname.startsWith("/admin"); // || pathname.startsWith("admin.");
  requestHeaders.set("x-scope", is_admin ? "admin" : "web"); // <— ใส่ scope ให้ทุก request

  // return NextResponse.next({ request: { headers: requestHeaders } });

  // return NextResponse.next(); // verification ทำใน layout/route handler

  // 2) (ทางเลือก) ใส่ response header เผื่อ debug ใน Network
  const res = NextResponse.next({
    request: { headers: requestHeaders },
  });
  res.headers.set("x-mw-scope", is_admin ? "admin" : "web");
  res.headers.set("x-robots-tag", "noindex, nofollow");

  // 3) (กันพลาด) ถ้าอยากใช้ cookie เป็น fallback ฝั่ง server ด้วย
  //    หมายเหตุ: cookie นี้จะใช้กับ request ถัดไป ไม่ใช่ตัวเดียวกัน
  // res.cookies.set("scope", isAdmin ? "admin" : "web", { path: "/", sameSite: "lax" });

  return withDocumentPolicy(res);
}

function redirectToLogin(req: NextRequest) {
  const url = req.nextUrl.clone();
  url.pathname = "/admin/login";
  url.searchParams.set("next", req.nextUrl.pathname + (req.nextUrl.search || ""));
  return NextResponse.redirect(url);
}

function withNoIndexHeader(response: NextResponse, pathname: string): NextResponse {
  if (NOINDEX_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(prefix))) {
    response.headers.set("x-robots-tag", "noindex, nofollow");
  }
  return response;
}
// export const config = { matcher: ["/admin/:path*"] };
