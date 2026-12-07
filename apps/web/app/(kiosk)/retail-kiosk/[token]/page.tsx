"use client";

import { useParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { useI18n } from "@/lib/i18nContext";
import { retailKioskShouldPoll } from "@/lib/bms/retailKioskPolicy";
import { parseRetailKioskMenu, parseRetailKioskRequestStatus, retailKioskMayApplyStatus,
  retailKioskSubmitFailure,
  type RetailKioskMenu as Menu, type RetailKioskRequestStatus as RequestStatus,
} from "@/lib/bms/retailKioskClient";
import { readKioskGuestJson } from "@/lib/bms/restaurantKioskClient";

type Product = Menu["items"][number];
type Attempt = { key: string; body: string; submissionId?: string };
const RETAIL_KIOSK_IDLE_MS = 120_000;

export default function RetailKioskPage() {
  const token = String(useParams<{ token: string }>()?.token ?? "");
  const { t, lang, setLang } = useI18n();
  const [menu, setMenu] = useState<Menu | null>(null);
  const [cart, setCart] = useState<Array<{ sku: string; size: string; qty: number }>>([]);
  const [status, setStatus] = useState<RequestStatus | null>(null);
  const [error, setError] = useState("");
  const [statusError, setStatusError] = useState("");
  const [busy, setBusy] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [privacyHold, setPrivacyHold] = useState(false);
  const attempt = useRef<Attempt | null>(null);
  const idleExpiredDuringAttempt = useRef(false);
  const sessionVersion = useRef(0);
  const loadVersion = useRef(0);
  const amount = cart.reduce((sum, line) => sum + (menu?.items.find((item) =>
    item.sku === line.sku && item.size === line.size)?.price ?? 0) * line.qty, 0);
  const money = (value: number) => new Intl.NumberFormat(lang === "en" ? "en-US" : "th-TH",
    { style: "currency", currency: "THB" }).format(value);
  const api = `/api/bms/retail-kiosk/${encodeURIComponent(token)}`;

  const load = useCallback(async () => {
    const session = sessionVersion.current;
    const version = ++loadVersion.current;
    try {
      const response = await fetch(api, { cache: "no-store", signal: AbortSignal.timeout(8000) });
      if (session !== sessionVersion.current || version !== loadVersion.current) return;
      if (response.status === 410) {
        const failure = retailKioskSubmitFailure(response.status,
          await readKioskGuestJson(response).catch(() => null));
        if (failure !== "UNAVAILABLE") throw new Error("INVALID_RESPONSE");
        setUnavailable(true); setCart([]); setStatus(null); setMenu(null); return;
      }
      if (!response.ok) throw new Error("UNAVAILABLE");
      const parsed = parseRetailKioskMenu(await readKioskGuestJson(response));
      if (!parsed) throw new Error("INVALID_RESPONSE");
      if (session !== sessionVersion.current || version !== loadVersion.current) return;
      setMenu(parsed); setError("");
    } catch {
      if (session !== sessionVersion.current || version !== loadVersion.current) return;
      setMenu(null); setError(t("retail_kiosk.unavailable"));
    }
  }, [api, t]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (!status || !attempt.current?.submissionId || !retailKioskShouldPoll(status.status)) return;
    let active = true;
    let inFlight = false;
    const session = sessionVersion.current;
    const submissionId = attempt.current.submissionId;
    const timer = setInterval(() => {
      if (inFlight) return;
      const saved = attempt.current;
      if (saved?.submissionId !== submissionId || session !== sessionVersion.current) return;
      inFlight = true;
      void fetch(api, { method: "POST", cache: "no-store", signal: AbortSignal.timeout(8000),
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "status", submissionId,
          idempotencyKey: saved.key }) })
        .then(async (response) => {
          if (!active || session !== sessionVersion.current) return null;
          if (response.status === 410) {
            const failure = retailKioskSubmitFailure(response.status,
              await readKioskGuestJson(response).catch(() => null));
            if (failure !== "UNAVAILABLE") throw new Error("INVALID_RESPONSE");
            setUnavailable(true); setMenu(null); setCart([]); setStatus(null); return null;
          }
          if (!response.ok) throw new Error("STATUS_UNAVAILABLE");
          const next = parseRetailKioskRequestStatus(await readKioskGuestJson(response), submissionId);
          if (!next) throw new Error("INVALID_RESPONSE");
          return next;
        })
        .then((next) => {
          if (!active || session !== sessionVersion.current || !next) return;
          setStatus((current) => current?.submissionId === submissionId
            && retailKioskMayApplyStatus(current.status, next.status) ? next : current);
          setStatusError("");
        })
        .catch(() => {
          if (active && session === sessionVersion.current) setStatusError(t("retail_kiosk.status_unknown"));
        })
        .finally(() => { inFlight = false; });
    }, 5000);
    return () => { active = false; clearInterval(timer); };
  }, [api, status, t]);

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
    const session = sessionVersion.current;
    if (!attempt.current) {
      saved.body = JSON.stringify({ action: "submit", idempotencyKey: saved.key, items: cart });
      attempt.current = saved;
    }
    setBusy(true); setError("");
    try {
      const response = await fetch(api, { method: "POST", cache: "no-store", signal: AbortSignal.timeout(8000),
        headers: { "content-type": "application/json" }, body: saved.body });
      if (session !== sessionVersion.current) return;
      const body = await readKioskGuestJson(response).catch(() => null) as Record<string, unknown> | null;
      if (!response.ok) {
        const failure = retailKioskSubmitFailure(response.status, body);
        if (failure === "UNAVAILABLE") { setUnavailable(true); setMenu(null); setCart([]); return; }
        if (failure === "UNCERTAIN") throw new Error("UNCERTAIN");
        attempt.current = null;
        if (idleExpiredDuringAttempt.current) return;
        // Server messages are Thai; English mode uses the translated state instead.
        setError(lang === "en" ? t(failure === "PAUSED" ? "retail_kiosk.paused" : "retail_kiosk.unavailable")
          : body && typeof body.error === "string" ? body.error : t("retail_kiosk.unavailable"));
        return;
      }
      const next = parseRetailKioskRequestStatus(body);
      if (!next) throw new Error("INVALID_RESPONSE");
      if (idleExpiredDuringAttempt.current) return;
      saved.submissionId = next.submissionId;
      setStatus(next);
    } catch { if (session === sessionVersion.current) setError(t("retail_kiosk.uncertain")); }
    finally { if (session === sessionVersion.current) setBusy(false); }
  }
  // Idle reset only: the next guest starts in Thai, not the previous guest's language.
  function reset() {
    sessionVersion.current += 1; loadVersion.current += 1;
    attempt.current = null; setStatus(null); setCart([]); setError(""); setStatusError("");
    idleExpiredDuringAttempt.current = false; setPrivacyHold(false);
    setLang?.("th"); void load();
  }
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
        if (attempt.current && !attempt.current.submissionId) {
          idleExpiredDuringAttempt.current = true;
          setPrivacyHold(true);
          return;
        }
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
  if (privacyHold) return <main role="alert" style={{ minHeight: "100vh", display: "grid", placeContent: "center",
    padding: 24, background: "#f7f8f7", color: "#162b25", textAlign: "center" }}>
    <h1>{t("retail_kiosk.privacy_hold_title")}</h1>
    <p>{t("retail_kiosk.privacy_hold_message")}</p>
  </main>;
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
          {statusError && <p role="alert">{statusError}</p>}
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
