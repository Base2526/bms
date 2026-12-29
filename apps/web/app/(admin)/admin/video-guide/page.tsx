"use client";

import { useEffect, useRef, useState } from "react";
import { useI18n } from "@/lib/i18nContext";
import { useTheme } from "@/lib/useTheme";

const SOURCE = "/api/admin/video-guide";

export default function VideoGuidePage() {
  const { t } = useI18n();
  const { resolvedTheme } = useTheme();
  const frame = useRef<HTMLIFrameElement>(null);
  // The hash names the clip (#clip-7). The server never sees it, so the frame waits for the browser.
  const [src, setSrc] = useState<string>();
  const [hash, setHash] = useState("");

  useEffect(() => {
    setSrc(SOURCE + window.location.hash);
    setHash(window.location.hash);
    const follow = () => { if (frame.current?.contentWindow) frame.current.contentWindow.location.hash = window.location.hash; };
    window.addEventListener("hashchange", follow);
    return () => window.removeEventListener("hashchange", follow);
  }, []);

  const applyTheme = () => {
    const root = frame.current?.contentDocument?.documentElement;
    if (root) root.dataset.theme = resolvedTheme;
  };
  useEffect(applyTheme, [resolvedTheme]);

  // Keep the address bar on the clip being read, so the link can be copied or reloaded.
  const connect = () => {
    const inner = frame.current?.contentWindow;
    if (!inner) return;
    const sync = () => {
      setHash(inner.location.hash);
      window.history.replaceState(window.history.state, "", window.location.pathname + inner.location.hash);
    };
    applyTheme();
    sync();
    inner.addEventListener("hashchange", sync);
  };

  return <section>
    <div style={{ display: "flex", flexWrap: "wrap", gap: "4px 16px", alignItems: "baseline", justifyContent: "space-between", marginBottom: 8 }}>
      <h1 style={{ fontSize: 20, margin: 0 }}>{t("video_guide.title")}</h1>
      <a href={SOURCE + hash} target="_blank" rel="noopener">{t("video_guide.full_page")}</a>
    </div>
    <p style={{ margin: "0 0 12px", color: "var(--text-secondary)" }}>{t("video_guide.note")}</p>
    {src && <iframe ref={frame} src={src} onLoad={connect} title={t("video_guide.title")}
      style={{ display: "block", width: "100%", height: "calc(100dvh - 150px)", minHeight: 480, border: "1px solid var(--app-border)", borderRadius: 8 }} />}
  </section>;
}
