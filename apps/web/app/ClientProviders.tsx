"use client";

// Must run before any antd static message/Modal/notification call (React 19 render hook).
import "@/lib/antdReact19Render";
import React from "react";
import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { ApolloProvider } from "@apollo/client";
import { client } from "@/lib/apollo";

import { I18nProvider, useI18n } from "@/lib/i18nContext";
import type { Lang } from "@/i18n";
import AntdThemeProvider from "@/app/AntdThemeProvider";
import { PosRealtimeProvider } from "@/components/realtime/RealtimeProvider";
import { SessionProvider } from "@/lib/session-context";
import { isLocalizedPublicPath, stripPublicLocale } from "@/lib/publicSeo";

// ssr:false = server ส่ง loading placeholder ให้เสมอสำหรับทุกอย่างใต้ SessionLayer (รวม
// AdminSidebar) เพราะ session มาจาก cookie ที่รู้ได้แค่ฝั่ง client (SWR ไป /api/auth/me)
// Keep the fallback in plain HTML/CSS so an admin waiting for the client bundle
// sees a loading state even before Ant styles or SessionLayer are available.
// It renders inside I18nProvider, so it follows the language the user chose.
function SessionLoading() {
  const { t } = useI18n();
  return (
    <div
      role="status"
      aria-label={t("common.loading_app_label")}
      style={{ minHeight: "100vh", width: "100%", display: "grid", placeItems: "center", color: "#4b5563", fontFamily: "sans-serif" }}
    >{t("common.loading_app")}</div>
  );
}

const SessionLayer = dynamic(() => import("@/app/SessionLayer"), {
  ssr: false,
  loading: () => <SessionLoading />,
});

function isAuthPath(pathname: string) {
  return (
    pathname === "/login" ||
    pathname === "/register" ||
    pathname === "/forgot" ||
    pathname === "/reset" ||
    pathname === "/verify-email" ||
    pathname === "/shop-signup" ||
    pathname.startsWith("/admin/login")
  );
}

function skipsSessionLayer(pathname: string) {
  pathname = stripPublicLocale(pathname);
  return isAuthPath(pathname) || pathname === "/learn" || pathname.startsWith("/learn/")
    || pathname === "/installer-report" || pathname === "/checkout" || pathname === "/pos"
    || pathname.startsWith("/returns/")
    || pathname === "/retention/opt-out"
    || pathname.startsWith("/pos/restaurant") || pathname.startsWith("/q/")
    || pathname.startsWith("/kiosk/") || pathname.startsWith("/retail-kiosk/")
    || pathname === "/tax-invoice/request";
}

export default function ClientProviders({
  lang,
  children,
}: {
  lang: Lang;
  children: React.ReactNode;
}) {
  const pathname = usePathname() || "";
  const publicPathname = stripPublicLocale(pathname);
  const onPublicStandaloneRoute = skipsSessionLayer(pathname);
  const onPublicSeoRoute = isLocalizedPublicPath(publicPathname);
  const onPosRoute = pathname === "/pos" || pathname.startsWith("/pos/");

  return (
    <ApolloProvider client={client}>
      {/* I18nProvider ต้องอยู่ "นอก" AntdThemeProvider — provider ตัวนั้นอ่าน lang เพื่อเลือก
          locale ของ antd (ปุ่ม Cancel/OK ในตัว) ถ้าอยู่ข้างในจะได้ค่า default ของ context
          แทนภาษาที่ผู้ใช้เลือกไว้จริง */}
      <I18nProvider lang={lang}>
        <AntdThemeProvider>
          {onPosRoute
            ? <PosRealtimeProvider>{children}</PosRealtimeProvider>
            : onPublicStandaloneRoute
              ? children
              : onPublicSeoRoute
                // Public marketing copy must remain in the server HTML. SessionProvider
                // starts in a loading state and hydrates the CTA without blanking children.
                ? <SessionProvider>{children}</SessionProvider>
                : <SessionLayer>{children}</SessionLayer>}
        </AntdThemeProvider>
      </I18nProvider>
    </ApolloProvider>
  );
}
