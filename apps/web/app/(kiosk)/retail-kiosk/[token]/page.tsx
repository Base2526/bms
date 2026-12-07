"use client";

import { useParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { useI18n } from "@/lib/i18nContext";
import { retailKioskShouldPoll } from "@/lib/bms/retailKioskPolicy";

type Product = { sku: string; name: string; size: string; price: number };
type Menu = { storeName: string; locationName: string; mode: "TAKEAWAY";
  readiness: "READY" | "PAUSED"; items: Product[] };
type RequestStatus = { submissionId: string; requestCode: string;
  status: "PENDING" | "ACCEPTED" | "REJECTED" | "EXPIRED" | "SOLD";
  rejectionReason?: string | null };
type Attempt = { key: string; body: string; submissionId?: string };
const RETAIL_KIOSK_IDLE_MS = 120_000;

export default function RetailKioskPage() {
  const token = String(useParams<{ token: string }>()?.token ?? "");
  const { t, lang, setLang } = useI18n();
  const [menu, setMenu] = useState<Menu | null>(null);
  const [cart, setCart] = useState<Array<{ sku: string; size: string; qty: number }>>([]);
  const [status, setStatus] = useState<RequestStatus | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const attempt = useRef<Attempt | null>(null);
  const amount = cart.reduce((sum, line) => sum + (menu?.items.find((item) =>
    item.sku === line.sku && item.size === line.size)?.price ?? 0) * line.qty, 0);
  const money = (value: number) => new Intl.NumberFormat(lang === "en" ? "en-US" : "th-TH",
    { style: "currency", currency: "THB" }).format(value);
  const api = `/api/bms/retail-kiosk/${encodeURIComponent(token)}`;

  const load = useCallback(async () => {
    try {
      const response = await fetch(api, { cache: "no-store" });
      const body = await response.json();
      if (response.status === 410) { setUnavailable(true); setCart([]); setMenu(null); return; }
      if (!response.ok) throw new Error(body.error || "UNAVAILABLE");
      setMenu(body as Menu); setError("");
    } catch { setMenu(null); setError(t("retail_kiosk.unavailable")); }
  }, [api, t]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (!status || !attempt.current?.submissionId || !retailKioskShouldPoll(status.status)) return;
    let active = true;
    const timer = setInterval(() => {
      const saved = attempt.current;
      if (!saved?.submissionId) return;
      void fetch(api, { method: "POST", cache: "no-store",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "status", submissionId: saved.submissionId,
          idempotencyKey: saved.key }) })
        .then(async (response) => {
          if (response.status === 410) { setUnavailable(true); setMenu(null); return null; }
          if (!response.ok) return null;
          return response.json();
        })
        .then((next) => { if (active && next) setStatus(next as RequestStatus); })
        .catch(() => { /* Unknown remains unknown; never infer a rejection or payment. */ });
    }, 5000);
    return () => { active = false; clearInterval(timer); };
  }, [api, status]);

  function add(product: Product) {
    if (status || busy || attempt.current) return;
    setCart((current) => {
      const found = current.find((line) => line.sku === product.sku && line.size === product.size);
      if (found) return current.map((line) => line === found ? { ...line, qty: Math.min(99, line.qty + 1) } : line);
      return current.length < 20 ? [...current, { sku: product.sku, size: product.size, qty: 1 }] : current;
    });
  }
  async function submit() {
    if (!cart.length || busy || status || unavailable || menu?.readiness !== "READY") return;
    const saved = attempt.current ?? { key: crypto.randomUUID(), body: "" };
    if (!attempt.current) {
      saved.body = JSON.stringify({ action: "submit", idempotencyKey: saved.key, items: cart });
      attempt.current = saved;
    }
    setBusy(true); setError("");
    try {
      const response = await fetch(api, { method: "POST", cache: "no-store",
        headers: { "content-type": "application/json" }, body: saved.body });
      const body = await response.json();
      if (response.status === 410) { setUnavailable(true); setMenu(null); return; }
      if (!response.ok) {
        if (response.status === 429 || response.status === 503 || response.status >= 500)
          throw new Error("UNCERTAIN");
        attempt.current = null;
        // Server messages are Thai; English mode uses the translated state instead.
        setError(lang === "en" ? t(body.code === "PAUSED" ? "retail_kiosk.paused" : "retail_kiosk.unavailable")
          : body.error || t("retail_kiosk.unavailable"));
        return;
      }
      saved.submissionId = body.submissionId;
      setStatus({ submissionId: body.submissionId, requestCode: body.requestCode, status: body.status });
    } catch { setError(t("retail_kiosk.uncertain")); }
    finally { setBusy(false); }
  }
  // Idle reset only: the next guest starts in Thai, not the previous guest's language.
  function reset() { attempt.current = null; setStatus(null); setCart([]); setError(""); setLang?.("th"); void load(); }
  const resetRef = useRef(reset);
  resetRef.current = reset;
  // Shared-screen privacy: after 120 s without a touch the next guest must not see or extend the
  // previous cart or request code. An uncertain send (attempt saved, no submission id yet) is
  // never cleared here; its exact retry body stays until staff resolve it.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const bump = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        if (attempt.current && !attempt.current.submissionId) return;
        resetRef.current();
      }, RETAIL_KIOSK_IDLE_MS);
    };
    for (const event of ["pointerdown", "keydown"] as const) window.addEventListener(event, bump);
    bump();
    return () => {
      if (timer) clearTimeout(timer);
      for (const event of ["pointerdown", "keydown"] as const) window.removeEventListener(event, bump);
    };
  }, []);
  const stateText = status ? t(`retail_kiosk.${status.status.toLowerCase()}`) : "";
  return <div style={{ minHeight: "100vh", background: "#f7f8f7", color: "#162b25", padding: "clamp(14px,3vw,40px)" }}>
    <div style={{ maxWidth: 1100, margin: "0 auto" }}>
      <header style={{ display: "flex", justifyContent: "space-between", alignItems: "start", gap: 12 }}>
        <div><h1 style={{ marginBottom: 4 }}>{menu?.storeName || t("retail_kiosk.title")}</h1>
          <p>{menu?.locationName} · {t("retail_kiosk.title")}</p></div>
        <button type="button" onClick={() => setLang?.(lang === "th" ? "en" : "th")}
          style={{ minHeight: 44, minWidth: 55 }}>{lang === "th" ? "EN" : "ไทย"}</button>
      </header>
      <p role="note" style={{ background: "#fff0d6", padding: 14, borderRadius: 10 }}>{t("retail_kiosk.pilot")}</p>
      {unavailable ? <h2>{t("retail_kiosk.unavailable")}</h2> : <>
        {error && <p role="alert" style={{ color: "#ae2323" }}>{error}</p>}
        {!menu && <button type="button" onClick={() => void load()}>{t("retail_kiosk.retry")}</button>}
        {menu?.readiness === "PAUSED" && <p role="status">{t("retail_kiosk.paused")}</p>}
        {status ? <section role="status" style={{ background: "white", padding: 24, borderRadius: 12 }}>
          <h2>{t("retail_kiosk.request_code")}: {status.requestCode}</h2>
          <p>{stateText}</p>{status.rejectionReason && <p>{status.rejectionReason}</p>}
          {status.status !== "PENDING" && <button type="button" onClick={reset}>{t("retail_kiosk.new_request")}</button>}
        </section> : menu && <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,340px),1fr))", gap: 16 }}>
          <section><h2>{t("retail_kiosk.title")}</h2>
            {menu.items.length === 0 && <p>{t("retail_kiosk.empty")}</p>}
            <div style={{ display: "grid", gap: 10 }}>{menu.items.map((item) => <div key={`${item.sku}:${item.size}`}
              style={{ background: "white", padding: 16, borderRadius: 12, display: "flex", justifyContent: "space-between", gap: 8 }}>
              <div><strong>{item.name}</strong><div>{item.size} · {money(item.price)}</div></div>
              <button type="button" disabled={menu.readiness !== "READY"} onClick={() => add(item)}
                style={{ minHeight: 44 }}>{t("retail_kiosk.add")}</button>
            </div>)}</div>
          </section>
          <section style={{ background: "white", padding: 20, borderRadius: 12, alignSelf: "start" }}>
            <h2>{t("retail_kiosk.estimate")}</h2>
            {cart.map((line) => <div key={`${line.sku}:${line.size}`}
              style={{ display: "flex", justifyContent: "space-between", gap: 8, padding: "8px 0" }}>
              <span>{menu.items.find((item) => item.sku === line.sku && item.size === line.size)?.name} {line.size} × {line.qty}</span>
              <button type="button" disabled={Boolean(attempt.current)} onClick={() => setCart((rows) => rows.flatMap((row) => row === line
                ? row.qty > 1 ? [{ ...row, qty: row.qty - 1 }] : [] : [row]))}>{t("retail_kiosk.remove")}</button>
            </div>)}
            <strong>{money(amount)}</strong><p>{t("retail_kiosk.estimate_hint")}</p>
            <button type="button" disabled={!cart.length || busy || menu.readiness !== "READY"}
              onClick={() => void submit()} style={{ minHeight: 48, width: "100%" }}>
              {busy ? t("retail_kiosk.submitting") : error && attempt.current ? t("retail_kiosk.retry") : t("retail_kiosk.submit")}
            </button>
          </section>
        </div>}
      </>}
    </div>
  </div>;
}
