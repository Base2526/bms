"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams } from "next/navigation";
import { unmetModifierGroups } from "@/lib/pos/modifierSelection";
import { canShowKioskAttract } from "@/lib/kioskAttract";
import { parseRestaurantKioskMenu, parseRestaurantKioskDetail, parseRestaurantKioskSubmission,
  restaurantKioskSubmitFailure,
  restaurantKioskMayApplyStatus, readKioskGuestJson, type RestaurantKioskMenuItem as MenuItem,
  type RestaurantKioskModifier as Modifier, type RestaurantKioskDetail as Detail,
  type RestaurantKioskSubmission as Submission,
} from "@/lib/bms/restaurantKioskClient";
import styles from "./kiosk.module.css";

type Mode = "DINE_IN" | "TAKEAWAY";
type CartLine = Detail & { id: string; qty: number; modifierCodes: string[]; kitchenNote: string };
const MAX_QTY = 99;
function lineEstimate(line: CartLine) {
  return (line.packPrice + line.modifiers.filter((item) => line.modifierCodes.includes(item.code))
    .reduce((sum, item) => sum + item.priceDelta, 0)) * line.qty;
}
type AttractImage = { id: string; url: string };
const THAI_KEYS = [
  ["ๅ", "/", "-", "ภ", "ถ", "ุ", "ึ", "ค", "ต", "จ", "ข", "ช"],
  ["ๆ", "ไ", "ำ", "พ", "ะ", "ั", "ี", "ร", "น", "ย", "บ", "ล"],
  ["ฟ", "ห", "ก", "ด", "เ", "้", "่", "า", "ส", "ว", "ง", "ฃ"],
  ["ผ", "ป", "แ", "อ", "ิ", "ื", "ท", "ม", "ใ", "ฝ"],
];
const THAI_SHIFT_KEYS = [
  ["%", "+", "๑", "๒", "๓", "๔", "ู", "฿", "๕", "๖", "๗", "๘", "๙"],
  ["๐", "\"", "ฎ", "ฑ", "ธ", "ํ", "๊", "ณ", "ฯ", "ญ", "ฐ", ",", "ฅ"],
  ["ฤ", "ฆ", "ฏ", "โ", "ฌ", "็", "๋", "ษ", "ศ", "ซ", "."],
  ["(", ")", "ฉ", "ฮ", "ฺ", "์", "?", "ฒ", "ฬ", "ฦ"],
];
const ENGLISH_KEYS = [
  ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"],
  ["q", "w", "e", "r", "t", "y", "u", "i", "o", "p"],
  ["a", "s", "d", "f", "g", "h", "j", "k", "l"],
  ["z", "x", "c", "v", "b", "n", "m"],
];
class KioskUnavailableError extends Error {}
class KioskPausedError extends Error {}
class KioskRejectedError extends Error {}

function MenuImage({ src, className }: { src: string | null; className: string }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  return <div className={className}>
    {src && !failed ? <img src={src} alt="" onError={() => setFailed(true)} />
      : <span className={styles.imageFallback} aria-hidden="true"><span>🍽️</span><span>🥤</span></span>}
  </div>;
}

async function api<T>(token: string, init?: RequestInit, submissionId?: string): Promise<T> {
  const suffix = submissionId ? `?submissionId=${encodeURIComponent(submissionId)}` : "";
  const response = await fetch(`/api/bms/restaurant-kiosk/${encodeURIComponent(token)}${suffix}`, {
    ...init, cache: "no-store", signal: init?.signal ?? AbortSignal.timeout(8000),
    headers: { ...(init?.body ? { "content-type": "application/json" } : {}), ...init?.headers },
  });
  const parsed = await readKioskGuestJson(response).catch(() => null);
  const body = parsed && typeof parsed === "object" && !Array.isArray(parsed)
    ? parsed as Record<string, unknown> : {};
  if (!response.ok) {
    const failure = restaurantKioskSubmitFailure(response.status, parsed);
    if (failure === "UNAVAILABLE") throw new KioskUnavailableError("จอสั่งอาหารนี้ปิดใช้งานแล้ว");
    if (failure === "PAUSED") throw new KioskPausedError("KIOSK_PAUSED");
    if (failure === "REJECTED")
      throw new KioskRejectedError("รายการไม่พร้อมรับ กรุณาให้พนักงานตรวจใน POS");
    // A mismatched/replayed key, 429, or malformed 4xx cannot prove that nothing was created.
    throw new Error(response.status === 429 ? "กรุณารอสักครู่แล้วลองใหม่" : "จอสั่งอาหารไม่พร้อมใช้งาน");
  }
  return body as T;
}

export default function RestaurantKioskPage() {
  const token = String(useParams<{ token: string }>()?.token ?? "");
  const [lang, setLang] = useState<"th" | "en">("th");
  const th = lang === "th";
  const [store, setStore] = useState("");
  const [branch, setBranch] = useState("");
  const [menu, setMenu] = useState<MenuItem[]>([]);
  const [readiness, setReadiness] = useState<"READY" | "PAUSED" | null>(null);
  const [mode, setMode] = useState<Mode | null>(null);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [selected, setSelected] = useState<Detail | null>(null);
  const [selectedSummary, setSelectedSummary] = useState<MenuItem | null>(null);
  const [editingLineId, setEditingLineId] = useState<string | null>(null);
  const [selectedModifiers, setSelectedModifiers] = useState<string[]>([]);
  const [qty, setQty] = useState(1);
  const [note, setNote] = useState("");
  const [search, setSearch] = useState("");
  const [searchKeyboardOpen, setSearchKeyboardOpen] = useState(false);
  const [keyboardLanguage, setKeyboardLanguage] = useState<"th" | "en">("th");
  const [keyboardShift, setKeyboardShift] = useState(false);
  const [category, setCategory] = useState<string | null>(null);
  const [screen, setScreen] = useState<"HOME" | "MENU" | "CART" | "STATUS" | "UNAVAILABLE">("HOME");
  const [submission, setSubmission] = useState<Submission | null>(null);
  const [selectedPaymentMethod, setSelectedPaymentMethod] = useState<"CASH" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [statusError, setStatusError] = useState("");
  const [menuError, setMenuError] = useState("");
  const [helpOpen, setHelpOpen] = useState(false);
  const [attractImages, setAttractImages] = useState<AttractImage[]>([]);
  const [attractActive, setAttractActive] = useState(false);
  const [attractIndex, setAttractIndex] = useState(0);
  const [attractBroken, setAttractBroken] = useState(false);
  const attractRef = useRef<HTMLButtonElement | null>(null);
  const helpTriggerRef = useRef<HTMLButtonElement | null>(null);
  const helpCloseRef = useRef<HTMLButtonElement | null>(null);
  const submitAttempt = useRef<{ body: string } | null>(null);
  const submissionKey = useRef<string | null>(null);
  const statusPollVersion = useRef(0);
  const [submissionUncertain, setSubmissionUncertain] = useState(false);
  const [privacyHold, setPrivacyHold] = useState(false);
  const idleExpiredWhileSubmitting = useRef(false);
  const sessionVersion = useRef(0);
  const unavailable = useRef(false);
  const idleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const modalRef = useRef<HTMLDivElement | null>(null);
  const detailRequestId = useRef(0);
  const menuRequestId = useRef(0);
  const modalCloseRef = useRef<HTMLButtonElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const price = (value: number) => new Intl.NumberFormat(th ? "th-TH" : "en-US", {
    style: "currency", currency: "THB", maximumFractionDigits: 2,
  }).format(value);

  const reset = useCallback(() => {
    sessionVersion.current += 1;
    statusPollVersion.current += 1; submissionKey.current = null;
    setMode(null); setCart([]); setSelected(null); setSubmission(null); setEditingLineId(null);
    setSelectedSummary(null); setSelectedModifiers([]); setNote(""); setSearch(""); setCategory(null);
    setSelectedPaymentMethod(null);
    setSearchKeyboardOpen(false);
    setError(""); setStatusError(""); setBusy(false); setHelpOpen(false); setAttractActive(false);
    setScreen(unavailable.current ? "UNAVAILABLE" : "HOME"); submitAttempt.current = null;
    setSubmissionUncertain(false); idleExpiredWhileSubmitting.current = false;
    setPrivacyHold(false);
    // The next guest on a shared screen starts in the shop's default language.
    setLang("th"); setKeyboardLanguage("th");
  }, []);
  const closeKiosk = useCallback(() => {
    unavailable.current = true;
    reset(); setStore(""); setBranch(""); setMenu([]); setAttractImages([]); setMenuError("");
  }, [reset]);
  useEffect(() => {
    if (attractActive) return;
    const bump = () => {
      if (idleTimer.current) clearTimeout(idleTimer.current);
      idleTimer.current = setTimeout(() => {
        if (submitAttempt.current) {
          idleExpiredWhileSubmitting.current = true;
          setPrivacyHold(true);
          return;
        }
        reset();
      }, 120_000);
    };
    for (const event of ["pointerdown", "keydown"] as const) window.addEventListener(event, bump);
    bump();
    return () => {
      if (idleTimer.current) clearTimeout(idleTimer.current);
      for (const event of ["pointerdown", "keydown"] as const) window.removeEventListener(event, bump);
    };
  }, [reset, attractActive]);
  useEffect(() => {
    const clearPrevious = (event: PageTransitionEvent) => { if (event.persisted) reset(); };
    window.addEventListener("pageshow", clearPrevious);
    window.addEventListener("popstate", reset);
    return () => { window.removeEventListener("pageshow", clearPrevious); window.removeEventListener("popstate", reset); };
  }, [reset]);
  useEffect(() => {
    if (!helpOpen) return;
    helpCloseRef.current?.focus();
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setHelpOpen(false);
      helpTriggerRef.current?.focus();
    };
    document.addEventListener("keydown", closeOnEscape);
    return () => document.removeEventListener("keydown", closeOnEscape);
  }, [helpOpen]);
  const refreshMenu = useCallback(() => {
    const session = sessionVersion.current;
    const requestId = ++menuRequestId.current;
    void api<{ storeName: string; locationName: string; items: MenuItem[]; readiness: "READY" | "PAUSED";
      attractImages?: AttractImage[] }>(token)
      .then((data) => {
        if (session !== sessionVersion.current || requestId !== menuRequestId.current || unavailable.current) return;
        const parsed = parseRestaurantKioskMenu(data);
        if (!parsed) throw new Error("INVALID_RESPONSE");
        setStore(parsed.storeName); setBranch(parsed.locationName); setMenu(parsed.items);
        setReadiness(parsed.readiness); setMenuError("");
        setAttractImages(parsed.attractImages ?? []);
      })
      .catch((cause) => {
        if (session !== sessionVersion.current || requestId !== menuRequestId.current) return;
        if (cause instanceof KioskUnavailableError) { closeKiosk(); return; }
        if (unavailable.current) return;
        setReadiness(null);
        setSelected(null); setSelectedSummary(null); setSearchKeyboardOpen(false);
        setMenuError("จอสั่งอาหารไม่พร้อมใช้งาน กรุณาเรียกพนักงาน");
      });
  }, [token, closeKiosk]);
  useEffect(() => {
    refreshMenu();
    const timer = window.setInterval(refreshMenu, 10_000);
    return () => clearInterval(timer);
  }, [refreshMenu]);
  const attractEligible = canShowKioskAttract({ readiness, screen, imageCount: attractImages.length,
    cartCount: cart.length, menuError: !!menuError, selected: !!selected, helpOpen,
    keyboardOpen: searchKeyboardOpen, busy, hasSubmission: !!submission,
    hasSubmitAttempt: !!submitAttempt.current, submissionUncertain,
    unavailable: unavailable.current, broken: attractBroken });
  useEffect(() => {
    if (!attractActive || attractEligible) return;
    setAttractActive(false);
  }, [attractActive, attractEligible]);
  useEffect(() => {
    if (!attractEligible || attractActive) return;
    let timer: ReturnType<typeof setTimeout>;
    const bump = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        // Clear only an empty browsing session. Eligibility prevents touching a
        // pending/uncertain submission or its frozen retry key and payload.
        reset(); setAttractIndex(0); setAttractActive(true);
      }, 60_000);
    };
    window.addEventListener("pointerdown", bump);
    window.addEventListener("keydown", bump);
    bump();
    return () => { clearTimeout(timer); window.removeEventListener("pointerdown", bump);
      window.removeEventListener("keydown", bump); };
  }, [attractEligible, attractActive, reset]);
  useEffect(() => {
    if (attractActive) attractRef.current?.focus({ preventScroll: true });
  }, [attractActive]);
  useEffect(() => {
    if (!attractActive || attractImages.length < 2) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const timer = window.setInterval(() => setAttractIndex((index) => (index + 1) % attractImages.length), 8_000);
    return () => window.clearInterval(timer);
  }, [attractActive, attractImages.length]);
  useEffect(() => { setAttractBroken(false); setAttractIndex(0); }, [attractImages.map((image) => image.id).join(",")]);
  useEffect(() => {
    if (!submission?.submissionId || !["PENDING", "ACCEPTED"].includes(submission.status)) return;
    const session = sessionVersion.current;
    let inFlight = false;
    const poll = () => {
      if (inFlight) return;
      inFlight = true;
      const version = ++statusPollVersion.current;
      const key = submissionKey.current;
      const request = key
        ? api<Omit<Submission, "submissionId">>(token, { method: "POST", body: JSON.stringify({
          action: "status", submissionId: submission.submissionId, idempotencyKey: key,
        }) })
        : api<Omit<Submission, "submissionId">>(token, undefined, submission.submissionId);
      void request
        .then((state) => { if (!unavailable.current && sessionVersion.current === session
          && version === statusPollVersion.current) {
          const parsed = parseRestaurantKioskSubmission(state, submission.submissionId);
          if (!parsed) throw new Error("INVALID_RESPONSE");
          setSubmission((current) => current?.submissionId === submission.submissionId
            && restaurantKioskMayApplyStatus(current.status, parsed.status) ? parsed : current);
          setStatusError("");
        } })
        .catch((cause) => {
          if (sessionVersion.current !== session || version !== statusPollVersion.current) return;
          if (cause instanceof KioskUnavailableError) { closeKiosk(); return; }
          if (unavailable.current) return;
          setSubmission((current) => current?.submissionId === submission.submissionId
            ? { ...current, payment: { state: "UNAVAILABLE" } } : current);
          setStatusError(th ? "ติดตามสถานะล่าสุดไม่ได้ กรุณาให้พนักงานตรวจใน POS" : "Cannot confirm the latest status. Ask staff to check POS.");
        })
        .finally(() => { inFlight = false; });
    };
    poll();
    const timer = window.setInterval(poll, 5000);
    return () => { clearInterval(timer); statusPollVersion.current += 1; };
  }, [submission?.submissionId, submission?.status, token, closeKiosk, th]);

  const categories = useMemo(() => Array.from(new Set(menu.map((item) => item.category?.trim()).filter(
    (value): value is string => Boolean(value)))).sort((a, b) => a.localeCompare(b, th ? "th" : "en")), [menu, th]);
  const visible = useMemo(() => menu.filter((item) =>
    (!category || item.category === category) &&
    item.name.toLocaleLowerCase().includes(search.toLocaleLowerCase().trim())
  ), [menu, search, category]);
  const keyboardRows = keyboardLanguage === "en" ? ENGLISH_KEYS : keyboardShift ? THAI_SHIFT_KEYS : THAI_KEYS;
  const openSearchKeyboard = () => {
    if (window.innerWidth <= 760 || searchKeyboardOpen) return; // Mobile browsers provide their own touch keyboard.
    setKeyboardLanguage(lang);
    setKeyboardShift(false);
    setSearchKeyboardOpen(true);
  };
  const typeSearchKey = (key: string) => {
    const input = searchRef.current;
    const start = input?.selectionStart ?? search.length;
    const end = input?.selectionEnd ?? start;
    const before = search.slice(0, start);
    const after = search.slice(end);
    const nextBefore = key === "Backspace" && start === end ? Array.from(before).slice(0, -1).join("") : before + (key === "Backspace" ? "" : key);
    const next = nextBefore + after;
    setSearch(next);
    requestAnimationFrame(() => { input?.focus({ preventScroll: true }); input?.setSelectionRange(nextBefore.length, nextBefore.length); });
  };
  const clearSearch = () => {
    setSearch("");
    requestAnimationFrame(() => searchRef.current?.focus({ preventScroll: true }));
  };
  const heroImage = menu.find((item) => item.sellable && item.imageUrl)?.imageUrl ?? null;
  const total = cart.reduce((sum, line) => sum + lineEstimate(line), 0);
  const unmet = selected ? unmetModifierGroups(selected.modifiers, selectedModifiers) : [];
  const selectedTotal = selected ? (selected.packPrice + selected.modifiers
    .filter((item) => selectedModifiers.includes(item.code))
    .reduce((sum, item) => sum + item.priceDelta, 0)) * qty : 0;
  const originalLine = editingLineId ? cart.find((line) => line.id === editingLineId) : null;
  const originalUnitEstimate = originalLine ? lineEstimate(originalLine) / originalLine.qty : null;
  const selectedUnitEstimate = selected ? selectedTotal / qty : null;
  const editedPriceChanged = originalUnitEstimate != null && selectedUnitEstimate != null
    && Math.abs(originalUnitEstimate - selectedUnitEstimate) > 0.001;
  const lineCount = cart.length;
  const unitCount = cart.reduce((sum, line) => sum + line.qty, 0);
  const closeItem = useCallback(() => {
    detailRequestId.current += 1;
    setSelected(null); setSelectedSummary(null); setEditingLineId(null);
  }, []);
  const isItemOpen = selected !== null;
  useEffect(() => {
    if (!isItemOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    modalCloseRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); closeItem(); return; }
      if (event.key !== "Tab" || !modalRef.current) return;
      const focusable = Array.from(modalRef.current.querySelectorAll<HTMLElement>(
        "button:not(:disabled), input:not(:disabled), textarea:not(:disabled)"));
      const first = focusable[0]; const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => { document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", onKeyDown); triggerRef.current?.focus(); };
  }, [isItemOpen, closeItem]);

  async function openItem(item: MenuItem, size?: string | null, edit?: CartLine) {
    if (submitAttempt.current) return;
    setSearchKeyboardOpen(false);
    const session = sessionVersion.current;
    const requestId = ++detailRequestId.current;
    setBusy(true); setError("");
    try {
      const chosenSize = size ?? item.availableSizes.find((value) => value.available)?.size ?? null;
      if (item.availableSizes.length && !item.availableSizes.some((value) => value.size === chosenSize && value.available)) {
        throw new Error(th ? "ขนาดนี้ไม่พร้อมขาย" : "This size is unavailable");
      }
      const rawDetail = await api<Detail>(token, { method: "POST", body: JSON.stringify({
        action: "detail", sku: item.sku,
        size: chosenSize,
      }) });
      if (unavailable.current || sessionVersion.current !== session || detailRequestId.current !== requestId) return;
      const detail = parseRestaurantKioskDetail(rawDetail);
      if (!detail || detail.sku !== item.sku || (chosenSize && detail.size !== chosenSize))
        throw new Error("INVALID_RESPONSE");
      setSelected(detail); setSelectedSummary(item);
      setEditingLineId(edit?.id ?? null);
      setSelectedModifiers(edit
        ? detail.modifiers.filter((value) => edit.modifierCodes.includes(value.code)).map((value) => value.code)
        : detail.modifiers.filter((value) => value.defaultSelected).map((value) => value.code));
      if (edit) { setQty(edit.qty); setNote(edit.kitchenNote); }
      else if (size == null) { setQty(1); setNote(""); }
    } catch (cause) {
      if (sessionVersion.current !== session || detailRequestId.current !== requestId) return;
      if (cause instanceof KioskUnavailableError) { closeKiosk(); return; }
      if (unavailable.current) return;
      setError(th && cause instanceof Error ? cause.message : th ? "เมนูไม่พร้อมขาย" : "This item is unavailable. Please ask staff.");
    }
    finally { if (sessionVersion.current === session && detailRequestId.current === requestId) setBusy(false); }
  }
  function toggle(modifier: Modifier) {
    setSelectedModifiers((current) => {
      if (current.includes(modifier.code)) return current.filter((code) => code !== modifier.code);
      const group = selected?.modifiers.filter((item) => item.groupCode === modifier.groupCode) ?? [];
      if (modifier.selectionType === "SINGLE") {
        return [...current.filter((code) => !group.some((item) => item.code === code)), modifier.code];
      }
      if (modifier.maxSelect != null && group.filter((item) => current.includes(item.code)).length >= modifier.maxSelect) return current;
      return [...current, modifier.code];
    });
  }
  function addItem() {
    if (!selected || unmet.length || submitAttempt.current || !Number.isSafeInteger(qty) || qty < 1 || qty > MAX_QTY) return;
    if (!editingLineId && cart.length >= 20) {
      setError(th ? "หนึ่งครั้งสั่งได้ไม่เกิน 20 รายการ" : "You can add up to 20 lines per request.");
      return;
    }
    setCart((current) => {
      const updated = { ...selected, id: editingLineId ?? crypto.randomUUID(), qty,
        modifierCodes: selectedModifiers, kitchenNote: note.trim() };
      return editingLineId ? current.map((line) => line.id === editingLineId ? updated : line)
        : [...current, updated];
    });
    closeItem(); setError("");
  }
  function changeLineQuantity(id: string, delta: -1 | 1) {
    if (busy || submitAttempt.current) return;
    setCart((current) => current.map((line) => line.id === id
      ? { ...line, qty: Math.max(1, Math.min(MAX_QTY, line.qty + delta)) } : line));
  }
  async function submit() {
    if (!mode || !cart.length || busy || readiness !== "READY") return;
    const session = sessionVersion.current;
    setBusy(true); setError("");
    submitAttempt.current ||= { body: JSON.stringify({
      action: "submit", serviceMode: mode, idempotencyKey: crypto.randomUUID(),
      items: cart.map((line) => ({ sku: line.sku, size: line.size,
        packCode: line.packCode, packQty: line.qty, modifierCodes: line.modifierCodes,
        kitchenNote: line.kitchenNote })),
    }) };
    try {
      const rawResult = await api<Submission>(token, { method: "POST", body: submitAttempt.current.body });
      if (unavailable.current || sessionVersion.current !== session) return;
      const result = parseRestaurantKioskSubmission(rawResult);
      if (!result) throw new Error("INVALID_RESPONSE");
      if (idleExpiredWhileSubmitting.current) return;
      submissionKey.current = JSON.parse(submitAttempt.current.body).idempotencyKey;
      setSubmission(result); setScreen("STATUS"); setCart([]); submitAttempt.current = null; setSubmissionUncertain(false);
    } catch (cause) { if (sessionVersion.current !== session) return;
      if (cause instanceof KioskUnavailableError) { closeKiosk(); return; }
      if (cause instanceof KioskPausedError) {
        if (idleExpiredWhileSubmitting.current) return;
        submitAttempt.current = null; idleExpiredWhileSubmitting.current = false;
        setSubmissionUncertain(false); setReadiness("PAUSED"); setError(""); return;
      }
      if (unavailable.current) return;
      if (cause instanceof KioskRejectedError) {
        if (idleExpiredWhileSubmitting.current) return;
        submitAttempt.current = null; idleExpiredWhileSubmitting.current = false;
        setSubmissionUncertain(false);
        setError(th ? `${cause.message} กรุณาตรวจรายการแล้วลองใหม่` : "Please review the items and try again.");
        return;
      }
      setSubmissionUncertain(true);
      setError(`${th && cause instanceof Error ? cause.message : th ? "ส่งคำขอไม่สำเร็จ" : "The request could not be confirmed."} ${th
      ? "หากเน็ตหลุด ผลอาจไม่แน่นอน ให้พนักงานตรวจรายการรอรับใน POS ก่อนคีย์ใหม่ หรือกดส่งซ้ำด้วยคำขอเดิม"
      : "If the network failed, ask staff to check the pending POS list before entering a new order. Retrying here uses the same request key."}`); }
    finally { if (sessionVersion.current === session) setBusy(false); }
  }

  if (privacyHold) return <main className={styles.statusPage} role="alert" style={{ minHeight: "100vh" }}>
    <span className={styles.statusSymbol} aria-hidden="true">!</span>
    <h1>{th ? "หมดเวลาใช้งานหน้าจอ" : "Screen session expired"}</h1>
    <p className={styles.statusMessage}>{th
      ? "กรุณาแจ้งพนักงานให้ตรวจคำขอใน POS ก่อนเริ่มใหม่ คำขอเดิมอาจส่งถึงร้านแล้ว"
      : "Ask staff to check the request in POS before starting again. The previous request may have reached the shop."}</p>
  </main>;

  return <div className={styles.page}>
    {attractActive && attractEligible && attractImages[attractIndex] && <div className={styles.attractScreen}
      role="dialog" aria-modal="true" aria-label={th ? "หน้าประชาสัมพันธ์" : "Promotion screen"}>
      <button ref={attractRef} type="button" className={styles.attractButton}
      aria-label={th ? "แตะเพื่อเริ่มสั่งอาหาร" : "Touch to order"}
      onPointerDownCapture={(event) => { event.stopPropagation(); }}
      onClick={(event) => { event.preventDefault(); event.stopPropagation(); setAttractActive(false); }}
      onKeyDown={(event) => { if (event.key === "Tab") { event.preventDefault(); attractRef.current?.focus(); }
        if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setAttractActive(false); } }}>
      <img src={attractImages[attractIndex].url} alt="" onError={() => {
        setAttractBroken(true); setAttractActive(false);
      }} referrerPolicy="no-referrer" />
      <span className={styles.attractCall}>{th ? "แตะเพื่อเริ่มสั่ง" : "Touch to order"}</span>
      </button></div>}
    <header className={styles.header}>
      <div className={styles.brand}><span className={styles.brandMark} aria-hidden="true">B</span>
        <div><b>BMS ORDER</b><small>{store ? `${store}${branch ? ` · ${branch}` : ""}` : "SELF SERVICE"}</small></div>
      </div>
      {screen !== "UNAVAILABLE" && (readiness || menuError) && <div className={`${styles.statusBadge} ${menuError ? styles.statusUnknown : readiness === "READY" ? styles.statusReady : styles.statusPaused}`} role="status"
        aria-label={menuError ? (th ? "เชื่อมต่อไม่ได้" : "Connection unavailable")
          : readiness === "READY" ? (th ? "พร้อมสั่ง" : "Ready to order") : (th ? "กำลังเปลี่ยนกะ · พักรับคำขอ" : "Shift change · orders paused")}>
        <span className={styles.statusFull}>{menuError ? (th ? "เชื่อมต่อไม่ได้" : "Connection unavailable")
          : readiness === "READY" ? (th ? "พร้อมสั่ง" : "Ready to order")
          : (th ? "กำลังเปลี่ยนกะ · พักรับคำขอ" : "Shift change · orders paused")}</span>
        <span className={styles.statusShort} aria-hidden="true">{menuError ? (th ? "ตรวจไม่ได้" : "Unavailable")
          : readiness === "READY" ? (th ? "พร้อมสั่ง" : "Ready") : (th ? "พักรับคำขอ" : "Paused")}</span>
      </div>}
      <button ref={helpTriggerRef} type="button" className={styles.staffHelp} aria-expanded={helpOpen} aria-controls="kiosk-help"
        aria-haspopup="dialog" aria-label={th ? "วิธีสั่ง / ช่วยเหลือ" : "How to order / Help"} onClick={() => setHelpOpen((value) => !value)}>
        <span className={styles.helpMark} aria-hidden="true">?</span>
        <span className={styles.helpLong}>{th ? "วิธีสั่ง / ช่วยเหลือ" : "How to order / Help"}</span>
        <span className={styles.helpShort} aria-hidden="true">{th ? "วิธีสั่ง" : "Help"}</span>
      </button>
      <div className={styles.languageOptions} role="group" aria-label={th ? "เลือกภาษา" : "Select language"}>
        <button type="button" aria-label="ภาษาไทย" aria-pressed={th} onClick={() => setLang("th")}>ไทย</button>
        <button type="button" aria-label="English" aria-pressed={!th} onClick={() => setLang("en")}>EN</button>
      </div>
    </header>
    {helpOpen && <aside id="kiosk-help" className={styles.helpPanel} role="dialog" aria-modal="false" aria-labelledby="kiosk-help-title">
      <div className={styles.helpPanelTop}><div><h2 id="kiosk-help-title">{th ? "วิธีสั่งอาหาร" : "How to order"}</h2>
        <p>{th ? "คู่มือสั้น ๆ สำหรับลูกค้า" : "A short guide for customers"}</p></div>
        <button ref={helpCloseRef} type="button" className={styles.helpClose} aria-label={th ? "ปิดวิธีสั่ง" : "Close help"}
          onClick={() => { setHelpOpen(false); helpTriggerRef.current?.focus(); }}>×</button></div>
      <ol>
        <li>{th ? "เลือกกินในร้านหรือรับกลับ" : "Choose dine in or takeaway"}</li>
        <li>{th ? "เลือกเมนู ขนาด และตัวเลือกที่ต้องการ" : "Choose items, sizes and options"}</li>
        <li>{th ? "ตรวจตะกร้า แล้วส่งคำขอให้พนักงานตรวจ" : "Review your cart, then send your request to staff"}</li>
        <li>{th ? "รอพนักงานยืนยันราคาและโต๊ะ แล้วชำระเงินที่ POS" : "Wait for staff to confirm the price and table, then pay at POS"}</li>
      </ol>
      <p className={styles.helpEstimate}>{th ? "ยอดบนจอเป็นประมาณการ ราคาชำระจริงและภาษียืนยันโดย POS" : "The displayed total is an estimate. POS confirms the final price and tax."}</p>
      <p className={styles.helpStaff}>{th ? "หากต้องการความช่วยเหลือ กรุณาเรียกพนักงาน ปุ่มนี้ไม่ส่งคำเรียกผ่านระบบ" : "Need help? Please ask staff. This button does not send a service request."}</p>
    </aside>}
    {error && <div className={styles.alert} role="alert">{error}</div>}
    {screen !== "UNAVAILABLE" && store && readiness === "PAUSED" && <p className={styles.pausedExplanation} role="status">
      {th ? "กรุณารอสักครู่หรือแจ้งพนักงาน รายการที่เลือกไว้จะยังอยู่ในตะกร้า" : "Please wait or ask staff. Items you selected will stay in your cart."}
    </p>}
    {menuError && (screen === "HOME" || screen === "MENU" || screen === "CART") && <div className={styles.menuUnavailableStage}>
      <section className={styles.menuUnavailable} aria-label={th ? "สถานะการเชื่อมต่อเมนู" : "Menu connection status"}>
      <div role="alert"><h1>{screen === "HOME" ? (th ? "เชื่อมต่อเมนูไม่ได้" : "Cannot load the menu")
        : (th ? "อัปเดตเมนูไม่ได้" : "Cannot refresh the menu")}</h1>
        <p>{screen === "HOME"
          ? (th ? "ขณะนี้ตรวจเมนู ราคา และความพร้อมจากร้านไม่ได้ กรุณาเรียกพนักงานหรือลองอีกครั้ง" : "The menu, prices and availability cannot be checked right now. Ask staff or try again.")
          : (th ? "ตรวจเมนู ราคา และความพร้อมล่าสุดไม่ได้ ตะกร้าของคุณยังอยู่ กรุณาลองอีกครั้งหรือเรียกพนักงาน" : "The latest menu, prices and availability cannot be checked. Your cart is saved. Try again or ask staff.")}</p></div>
      <button type="button" onClick={refreshMenu}>{th ? "ลองอีกครั้ง" : "Retry"}</button>
      </section>
    </div>}
    {!menuError && (screen === "HOME" || screen === "MENU") && <div className={styles.menuPage}>
      {!store && <p className={styles.loading} role="status">{th ? "กำลังโหลดเมนู…" : "Loading menu…"}</p>}
      <div className={styles.splitLayout}>
        <section className={`${styles.splitIntro} ${screen === "MENU" ? styles.compactIntro : ""}`}>
          {screen === "MENU" && <button type="button" className={styles.backOnRed} onClick={reset}>‹ {th ? "เริ่มใหม่" : "Start over"}</button>}
          <div className={styles.splitCopy}><span className={styles.eyebrow}>{th ? "สั่งง่าย ๆ ในไม่กี่ขั้นตอน" : "Easy ordering in a few steps"}</span>
            <h1>{screen === "HOME" ? (th ? "มื้ออร่อยเริ่มที่นี่" : "Your meal starts here")
              : (th ? "เลือกเมนูที่ชอบ" : "Choose your favorites")}</h1>
            <p>{th ? "เลือกเมนูที่ชอบ แล้วให้พนักงานตรวจรายการก่อนส่งครัว" : "Choose your meal. Staff review it before the kitchen starts."}</p>
          </div><MenuImage src={heroImage} className={styles.splitImage} />
        </section>
        <div className={styles.modeWrap}><div className={styles.modePanel}>
          <h2>{th ? "วันนี้ทานแบบไหน?" : "How will you dine today?"}</h2>
          <div className={styles.modeButtons}>
            <button type="button" disabled={!store || !!submitAttempt.current || (screen === "HOME" && readiness !== "READY")} className={mode === "DINE_IN" ? styles.modeSelected : ""}
              aria-pressed={mode === "DINE_IN"} onClick={() => { setMode("DINE_IN"); setScreen("MENU"); }}><span aria-hidden="true">🍽️</span>{th ? "กินในร้าน" : "Dine in"}</button>
            <button type="button" disabled={!store || !!submitAttempt.current || (screen === "HOME" && readiness !== "READY")} className={mode === "TAKEAWAY" ? styles.modeSelected : ""}
              aria-pressed={mode === "TAKEAWAY"} onClick={() => { setMode("TAKEAWAY"); setScreen("MENU"); }}><span aria-hidden="true">🥡</span>{th ? "รับกลับ" : "Takeaway"}</button>
          </div></div><p className={styles.modeNote}>{mode === "DINE_IN"
            ? (th ? "พนักงานจะยืนยันโต๊ะกับคุณก่อนรับคำขอ" : "Staff will confirm your table before accepting the request.")
            : mode === "TAKEAWAY"
            ? (th ? "เลขรับอาหารอาจออกหลังชำระเงินที่ POS" : "A pickup number may be issued after POS payment.")
            : (th ? "เลือกวิธีรับอาหารก่อนเพิ่มเมนู · พนักงานตรวจรายการก่อนส่งครัว · ชำระเงินผ่าน POS ที่เคาน์เตอร์" : "Choose a dining option before adding items · Staff review before kitchen dispatch · Pay at the POS counter")}</p></div>
      <main className={styles.content}>
        <div className={styles.sectionTop}><div><h2>{th ? "เลือกเมนูที่ชอบ" : "Browse the menu"}</h2><p>{th ? "แตะเมนูเพื่อเลือกขนาดและตัวเลือก" : "Tap an item to choose its size and options"}</p></div>
          <div className={styles.searchWrap}>
            <input ref={searchRef} className={styles.search} type="search" aria-label={th ? "ค้นหาเมนู" : "Search menu"}
              value={search} onFocus={openSearchKeyboard} onChange={(event) => setSearch(event.target.value)}
              onKeyDown={(event) => { if (event.key === "Escape") setSearchKeyboardOpen(false); }}
              placeholder={th ? "แตะเพื่อค้นหาเมนู" : "Tap to search menu"} />
            {search && <button type="button" className={styles.searchClear}
              aria-label={th ? "ล้างคำค้น" : "Clear search"} onClick={clearSearch}>
              <span aria-hidden="true">×</span>
            </button>}
          </div></div>
        {categories.length > 0 && <div className={styles.categories} role="group" aria-label={th ? "กรองหมวดเมนู" : "Filter menu categories"}>
          <button type="button" aria-pressed={category === null} className={category === null ? styles.categorySelected : ""}
            onClick={() => setCategory(null)}>{th ? "ทั้งหมด" : "All"}</button>
          {categories.map((value) => <button key={value} type="button" aria-pressed={category === value}
            className={category === value ? styles.categorySelected : ""} onClick={() => setCategory(value)}>{value}</button>)}
        </div>}
        {visible.length ? <div className={styles.menuGrid}>{visible.map((item) => <button key={item.sku} type="button"
          className={`${styles.menuCard} ${!mode && item.sellable ? styles.awaitingMode : ""}`} disabled={!mode || !item.sellable || busy}
          onClick={(event) => { triggerRef.current = event.currentTarget; void openItem(item); }}>
          <MenuImage src={item.imageUrl} className={styles.cardImage} />
          <span className={styles.cardBody}><b>{item.name}</b>{item.category && <small>{item.category}</small>}
            <span className={styles.cardBottom}><strong>{item.sellable
              ? <>{item.availableSizes.length > 1 && <small>{th ? "ราคาเริ่มต้น" : "From"}</small>}{price(item.price)}</>
              : item.availability === "SOLD_OUT_TODAY" ? (th ? "หมดวันนี้" : "Sold out today")
              : (th ? "สินค้าหมด" : "Out of stock")}</strong>
              <span className={styles.selectLabel}>{!item.sellable ? "×" : !mode ? (th ? "เลือกวิธีรับ" : "Choose dining") : (th ? "เลือก" : "Select")}</span></span></span>
        </button>)}</div> : <p className={styles.empty}>{th ? "ไม่พบเมนูที่ค้นหา" : "No matching menu items"}</p>}
        <p className={styles.estimateNote}>{th ? "ยอดประมาณการใช้ราคาเมนูที่รวม VAT แล้วเมื่อร้านจด VAT · POS ยืนยันยอดชำระจริงหลังโปรโมชันและส่วนลด พร้อมแจกแจงภาษี" : "This estimate uses menu prices that include VAT when applicable · The POS confirms the final total after promotions and discounts and shows the VAT breakdown"}</p>
      </main>
      </div>
      <p className={styles.privacyNote}>{th ? "ถ้าจอถูกรีเฟรชหลังส่งคำขอ กรุณาให้พนักงานค้นรหัสคำขอก่อนสั่งใหม่" : "If the screen refreshed after submitting, ask staff to check your request before ordering again."}</p>
      <div className={styles.cartDock}><span className={styles.cartIcon} aria-hidden="true">🛒</span>
        <span className={styles.cartInfo}><b>{lineCount ? (th ? `ตะกร้า ${lineCount} รายการ` : `${lineCount} items in cart`) : (th ? "ตะกร้ายังว่าง" : "Your cart is empty")}</b>
          <small>{th ? "ตรวจรายการก่อนส่งให้พนักงาน" : "Review before sending to staff"}</small></span>
        <span className={styles.dockTotal}><small>{th ? "ยอดประมาณการ" : "Estimated total"}</small><b>{price(total)}</b></span>
        <button type="button" disabled={!mode || !lineCount} onClick={() => { setSearchKeyboardOpen(false); setScreen("CART"); }}>{th ? "ตรวจรายการ" : "Review order"} →</button></div>
      {searchKeyboardOpen && <section className={styles.touchKeyboard} role="region" aria-label={th ? "แป้นพิมพ์ค้นหา" : "Search keyboard"}>
        <div className={styles.touchKeyboardTop}><strong>{th ? "พิมพ์ชื่อเมนู" : "Type a menu name"}</strong>
          <button type="button" aria-label={th ? "ปิดแป้นพิมพ์" : "Close keyboard"}
            onClick={() => setSearchKeyboardOpen(false)}>{th ? "ปิด" : "Close"}</button></div>
        <div className={styles.touchKeyboardRows}>{keyboardRows.map((row, rowIndex) => <div className={styles.touchKeyboardRow} key={`${keyboardLanguage}-${keyboardShift}-${rowIndex}`}>
          {row.map((key, index) => <button type="button" key={`${rowIndex}-${index}`} onClick={() => typeSearchKey(key)}>{key}</button>)}
        </div>)}</div>
        <div className={styles.touchKeyboardActions}>
          <button type="button" aria-pressed={keyboardLanguage === "th"} onClick={() => { setKeyboardLanguage("th"); setKeyboardShift(false); }}>ไทย</button>
          <button type="button" aria-pressed={keyboardLanguage === "en"} onClick={() => { setKeyboardLanguage("en"); setKeyboardShift(false); }}>EN</button>
          {keyboardLanguage === "th" && <button type="button" aria-pressed={keyboardShift} onClick={() => setKeyboardShift((value) => !value)}>Shift</button>}
          <button type="button" className={styles.spaceKey} onClick={() => typeSearchKey(" ")}>{th ? "เว้นวรรค" : "Space"}</button>
          <button type="button" onClick={() => typeSearchKey("Backspace")}>{th ? "⌫ ลบ" : "⌫ Delete"}</button>
          <button type="button" onClick={clearSearch}>{th ? "ล้าง" : "Clear"}</button>
        </div>
      </section>}
    </div>}
    {!menuError && screen === "CART" && <main className={styles.reviewPage}>
      <div className={styles.reviewTop}>
        <div className={styles.reviewHeading}><span className={styles.eyebrow}>{th ? "ขั้นตอนสุดท้าย" : "Last step"}</span>
          <h1>{th ? "ตรวจรายการของคุณ" : "Review your order"}</h1></div>
        <button type="button" className={styles.backButton} disabled={busy || !!submitAttempt.current} onClick={() => setScreen("MENU")}>‹ {th ? "เพิ่มเมนู" : "Add items"}</button>
      </div>
      <div className={styles.reviewColumns}>
      {cart.length ? <div className={styles.reviewList}>{cart.map((line) => <div className={styles.cartLine} key={line.id}>
        <div className={styles.lineDetails}><b>{line.productName}</b>
          <small>{[line.size, ...line.modifiers.filter((item) => line.modifierCodes.includes(item.code)).map((item) => item.name)].filter(Boolean).join(" · ")}</small>
          {line.kitchenNote && <small>{th ? "หมายเหตุ: " : "Note: "}{line.kitchenNote}</small>}</div>
        <strong className={styles.linePrice}>{price(lineEstimate(line))}</strong>
        <div className={styles.lineActions}>
          <div className={styles.lineStepper} role="group" aria-label={th ? `จำนวน ${line.productName}` : `Quantity for ${line.productName}`}>
            <button type="button" disabled={busy || !!submitAttempt.current || line.qty <= 1}
              aria-label={th ? `ลดจำนวน ${line.productName}` : `Decrease ${line.productName}`}
              onClick={() => changeLineQuantity(line.id, -1)}>−</button>
            <output aria-live="polite">{line.qty}</output>
            <button type="button" disabled={busy || !!submitAttempt.current || line.qty >= MAX_QTY}
              aria-label={th ? `เพิ่มจำนวน ${line.productName}` : `Increase ${line.productName}`}
              onClick={() => changeLineQuantity(line.id, 1)}>+</button>
          </div>
          <button type="button" className={styles.editButton} disabled={busy || !!submitAttempt.current}
            aria-label={th ? `แก้ตัวเลือก ${line.productName}` : `Edit options for ${line.productName}`}
            onClick={() => {
              const item = menu.find((value) => value.sku === line.sku);
              if (!item || !item.sellable) { setError(th ? "เมนูนี้ไม่พร้อมขาย กรุณาแจ้งพนักงาน" : "This item is unavailable. Please ask staff."); return; }
              void openItem(item, line.size, line);
            }}>{th ? "แก้ตัวเลือก" : "Edit options"}</button>
          <button type="button" className={styles.removeButton} disabled={busy || !!submitAttempt.current}
            aria-label={th ? `ลบ ${line.productName}` : `Remove ${line.productName}`}
            onClick={() => setCart((current) => current.filter((item) => item.id !== line.id))}>{th ? "ลบ" : "Remove"}</button>
        </div>
      </div>)}</div> : <p className={styles.empty}>{th ? "ยังไม่มีเมนูในตะกร้า" : "Your cart is empty"}</p>}
      <aside className={styles.reviewSummary} aria-label={th ? "สรุปคำขอ" : "Order summary"}>
      <h2>{th ? "สรุปคำขอ" : "Order summary"}</h2>
      <p className={styles.reviewMode}>{mode === "DINE_IN" ? (th ? "กินในร้าน · พนักงานจะยืนยันโต๊ะ" : "Dine in · Staff will confirm your table")
        : (th ? "รับกลับ · ชำระเงินที่เคาน์เตอร์" : "Takeaway · Pay at the counter")}</p>
      <p className={styles.reviewCount}><span>{th ? "จำนวนเมนู" : "Menu lines"}</span><b>{lineCount}</b></p>
      <p className={styles.reviewCount}><span>{th ? "จำนวนชิ้น" : "Total units"}</span><b>{unitCount}</b></p>
      <div className={styles.reviewTotal}><span>{th ? "ยอดประมาณการ" : "Estimated total"}</span><b>{price(total)}</b></div>
      <p className={styles.reviewNotice}>{th ? "ยอดนี้เป็นประมาณการจากราคาเมนูที่รวม VAT แล้วเมื่อร้านจด VAT POS ยืนยันยอดชำระจริงหลังโปรโมชันและส่วนลด พร้อมแจกแจงภาษี พนักงานจะตรวจราคาและความพร้อมก่อนส่งครัว" : "This estimate uses menu prices that include VAT when applicable. The POS confirms the final total after promotions and discounts and shows the VAT breakdown. Staff recheck prices and availability before sending to the kitchen."}</p>
      {submissionUncertain && <p className={styles.retryNotice} role="status">{th
        ? "ยังยืนยันผลการส่งไม่ได้ ตะกร้านี้ถูกล็อกไว้ กดส่งคำขอเดิมอีกครั้งหรือให้พนักงานตรวจใน POS"
        : "The result is unconfirmed. This cart is locked. Retry the same request or ask staff to check the POS."}</p>}
      <button type="button" className={styles.primary} disabled={!cart.length || busy || readiness !== "READY"} onClick={() => void submit()}>
        {busy ? (th ? "กำลังส่ง…" : "Submitting…") : submitAttempt.current
          ? (th ? "ส่งคำขอเดิมอีกครั้ง" : "Retry the same request") : (th ? "ส่งให้พนักงานตรวจ" : "Submit for staff review")}</button>
      </aside>
      </div>
    </main>}
    {screen === "STATUS" && submission && <main className={`${styles.statusPage} ${submission.payment?.state === "READY" || submission.payment?.state === "PAID" ? styles.paymentStatusPage : ""}`}>
      <span className={styles.statusSymbol} aria-hidden="true">{submission.status === "ACCEPTED" ? "✓" : submission.status === "PENDING" ? "⌛" : "!"}</span>
      <h1>{submission.status === "PENDING" ? (th ? "ส่งคำขอแล้ว" : "Request sent")
        : submission.status === "ACCEPTED" && submission.payment?.state === "PAID" ? (th ? "ชำระเงินสำเร็จ" : "Payment confirmed")
        : submission.status === "ACCEPTED" ? (th ? "ร้านรับรายการแล้ว" : "Order accepted")
        : submission.status === "REJECTED" ? (th ? "ร้านไม่สามารถรับรายการ" : "Request declined")
        : (th ? "คำขอหมดอายุ" : "Request expired")}</h1>
      <p>{th ? "รหัสคำขอ" : "Request code"}</p><strong className={styles.requestCode}>{submission.submissionId.slice(0, 8).toUpperCase()}</strong>
      <small className={styles.fullCode}>{th ? "รหัสเต็ม" : "Full request ID"}: {submission.submissionId}</small>
      <p className={styles.statusMessage}>{submission.status === "PENDING" ? (th ? "รอพนักงานตรวจ กรุณาแจ้งรหัสนี้ที่เคาน์เตอร์" : "Waiting for staff. Show this code at the counter.")
        : submission.status === "ACCEPTED" && submission.payment?.state === "PAID" ? (th
          ? "POS ยืนยันการชำระเงินแล้ว" : "The POS has confirmed payment.")
        : submission.status === "ACCEPTED" ? (th ? "พนักงานรับรายการแล้ว รอ POS ยืนยันยอดหรือชำระที่เคาน์เตอร์" : "Staff accepted the request. Wait for the POS-confirmed amount or pay at the counter.")
        : submission.status === "REJECTED" ? (submission.rejectionReason || (th ? "กรุณาติดต่อพนักงาน" : "Please ask staff for help."))
        : (th ? "กรุณาติดต่อพนักงานก่อนสั่งใหม่" : "Please ask staff before ordering again.")}</p>
      {submission.status === "ACCEPTED" && submission.payment?.state === "READY"
        && readiness === "READY" && !menuError && <section className={styles.paymentPanel}
          aria-label={th ? "ชำระหลัง POS ยืนยันยอด" : "Payment after POS confirms the total"}>
        <div className={styles.paymentSummary}>
          <b>{th ? "รอชำระ · POS ยืนยันยอดแล้ว" : "Awaiting payment · POS confirmed this total"}</b>
          <h2>{th ? "สรุปรายการจากบิล" : "Items on the current bill"}</h2>
          {submission.payment.lines?.map((line, index) => <div className={styles.paymentLine} key={index}>
            <span>{line.name} · {line.quantity} {th ? "ชิ้น" : "units"}</span><span>{price(line.amount)}</span>
          </div>)}
          <div className={styles.paymentTotal}><span>{th ? "ยอดชำระ" : "Amount due"}</span>
            <strong>{price(submission.payment.amountDue ?? 0)}</strong></div>
        </div>
        <div className={styles.paymentMethods}>
          <h2>{th ? "วิธีชำระเงิน" : "How to pay"}</h2>
          <button type="button" className={styles.paymentMethod} aria-pressed={selectedPaymentMethod === "CASH"}
            onClick={() => setSelectedPaymentMethod("CASH")}>
            <b>{th ? "เงินสดที่เคาน์เตอร์" : "Cash at the counter"}</b>
            <span>{th ? "เลือกเพื่อดูขั้นตอน · ยังไม่ใช่การชำระ" : "Select to see the steps · no payment is recorded"}</span>
          </button>
          {selectedPaymentMethod === "CASH" && <p role="status">{th
            ? "แจ้งรหัสคำขอนี้ให้พนักงาน ชำระเงินสดที่เคาน์เตอร์ แล้วรอ POS ยืนยันรับเงิน"
            : "Show this request code to staff, pay cash at the counter, then wait for POS confirmation."}</p>}
          <div className={styles.paymentUnavailable}><b>{th ? "สแกน QR · ยังไม่เปิดให้ชำระบนจอนี้" : "Scan QR · unavailable on this screen"}</b>
            <span>{th ? "ยังไม่มีระบบยืนยันเงินเข้าที่ผูกกับบิล กรุณาชำระที่เคาน์เตอร์" : "There is no bill-linked payment confirmation. Please pay at the counter."}</span></div>
          <p>{th ? "การดูวิธีชำระยังไม่ใช่การชำระสำเร็จ ใบเสร็จออกจาก POS หลังรับเงินจริง" : "Viewing a payment method does not mean payment succeeded. POS issues a receipt only after payment is confirmed."}</p>
        </div>
      </section>}
      {submission.status === "ACCEPTED" && submission.payment?.state === "PAID" && <div className={styles.paymentSuccess} role="status">
        <b>{th ? "ชำระสำเร็จตามบิล POS" : "Payment confirmed by POS"}</b>
        {submission.payment.pickupNumber && <p>{th ? "เลขรับอาหาร" : "Pickup number"}: <strong>{submission.payment.pickupNumber}</strong></p>}
        {submission.payment.pickupStatus === "PREPARING" && <p>{th ? "กำลังเตรียมอาหาร" : "Preparing your order"}</p>}
        {submission.payment.pickupStatus === "READY" && <p>{th ? "พร้อมรับอาหารที่เคาน์เตอร์" : "Ready to collect at the counter"}</p>}
        {submission.payment.pickupStatus === "COLLECTED" && <p>{th ? "รับอาหารแล้ว" : "Collected"}</p>}
        {submission.payment.pickupStatus === "CANCELLED" && <p>{th ? "เลขคิวนี้ถูกยกเลิก กรุณาติดต่อพนักงาน" : "This pickup number was cancelled. Please ask staff."}</p>}
        {mode === "TAKEAWAY" && !submission.payment.pickupNumber && <p>{th
          ? "ยังไม่มีเลขรับอาหาร กรุณาแจ้งรหัสคำขอให้พนักงานตรวจ"
          : "No pickup number is available yet. Ask staff to check the request code."}</p>}
      </div>}
      {statusError && <div className={styles.networkNotice} role="alert"><b>{th ? "ติดตามสถานะไม่ได้" : "Cannot check status"}</b>
        <p>{th ? "กรุณาแจ้งรหัสคำขอให้พนักงานตรวจใน POS" : "Ask staff to check this request code in the POS."}</p></div>}
      <p className={styles.statusHint}>{mode === "TAKEAWAY" && submission.payment?.state === "PAID" && submission.payment.pickupNumber
        ? (th ? "กรุณารอเรียกเลขรับอาหารที่เคาน์เตอร์" : "Please wait for your pickup number to be called at the counter.")
        : mode === "TAKEAWAY"
        ? (th ? "รหัสคำขอนี้ไม่ใช่เลขรับอาหาร เลขรับอาหารอาจออกหลังชำระเงินที่ POS" : "This request code is not a pickup number. A pickup number may be issued after POS payment.")
        : (th ? "พนักงานจะยืนยันโต๊ะและผูกคำขอกับบิลของคุณ" : "Staff will confirm your table and link this request to your bill.")}</p>
      <button type="button" className={styles.primary} onClick={reset}>{th ? "เสร็จสิ้น / เริ่มลูกค้าคนถัดไป" : "Done / next customer"}</button>
    </main>}
    {screen === "UNAVAILABLE" && <main className={styles.statusPage} role="alert">
      <span className={styles.statusSymbol} aria-hidden="true">!</span><h1>{th ? "URL สั่งอาหารใช้ไม่ได้" : "This ordering URL is unavailable"}</h1>
      <p className={styles.statusMessage}>{th ? "กรุณาติดต่อพนักงาน คำขอที่ยังรอตรวจจะไม่ถูกส่งครัว" : "Please ask staff for help. Pending requests will not be sent to the kitchen."}</p>
    </main>}
    {selected && <div className={styles.overlay} role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) closeItem(); }}>
      <div className={styles.sheet} ref={modalRef} role="dialog" aria-modal="true" aria-labelledby="kiosk-item-title">
        <div className={styles.sheetTop}><MenuImage src={selectedSummary?.imageUrl ?? null} className={styles.sheetImage} />
          <div className={styles.sheetTitle}><button ref={modalCloseRef} type="button" className={styles.closeButton}
            aria-label={th ? "ปิดรายละเอียดเมนู" : "Close item details"} onClick={closeItem}>×</button>
            {selectedSummary?.category && <small>{selectedSummary.category}</small>}
            <h2 id="kiosk-item-title">{selected.productName}</h2>
            <p>{editingLineId ? (th ? "แก้ตัวเลือกของรายการนี้" : "Edit options for this item")
              : (th ? "เลือกตัวเลือกก่อนเพิ่มลงตะกร้า" : "Choose options before adding to cart")}</p>
          </div></div>
        <div className={styles.sheetBody}>
          {selectedSummary && selectedSummary.availableSizes.length > 1 && <fieldset className={styles.optionGroup}>
            <legend>{th ? "เลือกขนาด" : "Choose a size"}</legend><div className={styles.sizeChoices}>
              {selectedSummary.availableSizes.map((value) => <button type="button" key={value.size}
                disabled={busy || !value.available} aria-pressed={selected.size === value.size}
                onClick={() => void openItem(selectedSummary, value.size, editingLineId
                  ? { ...selected, id: editingLineId, qty, modifierCodes: selectedModifiers, kitchenNote: note } : undefined)}>{value.size}{value.available ? "" : (th ? " · หมด" : " · unavailable")}</button>)}
            </div></fieldset>}
          {Array.from(new Set(selected.modifiers.map((value) => value.groupCode))).map((code) => {
            const group = selected.modifiers.filter((item) => item.groupCode === code);
            return <fieldset key={code} className={styles.optionGroup}><legend>{group[0].groupName}
              {group[0].minSelect > 0 && <small> · {th ? "ต้องเลือก" : "Required"}</small>}</legend>
              <div className={styles.modifierChoices}>{group.map((modifier) => <label key={modifier.code}
                className={selectedModifiers.includes(modifier.code) ? styles.modifierSelected : ""}>
                <input type={modifier.selectionType === "SINGLE" ? "radio" : "checkbox"} name={code}
                  checked={selectedModifiers.includes(modifier.code)} onChange={() => toggle(modifier)} />
                <span>{modifier.name}</span>{modifier.priceDelta > 0 && <small>+{price(modifier.priceDelta)}</small>}
              </label>)}</div></fieldset>;
          })}
          <label className={styles.noteLabel}>{th ? "หมายเหตุถึงครัว" : "Kitchen note"}
            <textarea maxLength={300} value={note} onChange={(event) => setNote(event.target.value)}
              placeholder={th ? "เช่น ไม่ใส่พริก" : "For example, no chili"} /></label>
          {editedPriceChanged && <p className={styles.priceChangeNotice} role="status">{th
            ? `ราคาใหม่ ${price(selectedUnitEstimate)} ต่อชิ้น (เดิม ${price(originalUnitEstimate)}) กดปุ่มยืนยันราคาใหม่เพื่อบันทึก`
            : `New price ${price(selectedUnitEstimate)} per unit (was ${price(originalUnitEstimate)}). Confirm the new price to save.`}</p>}
          {unmet.length > 0 && <p className={styles.requiredNotice} role="status">{th ? "ยังต้องเลือก" : "Still to choose"}: {unmet.join(" · ")}</p>}
          <div className={styles.sheetFooter}><div className={styles.qty}><button type="button" disabled={qty <= 1} aria-label={th ? "ลดจำนวน" : "Decrease quantity"}
            onClick={() => setQty((value) => Math.max(1, value - 1))}>−</button><b>{qty}</b>
            <button type="button" disabled={qty >= MAX_QTY} aria-label={th ? "เพิ่มจำนวน" : "Increase quantity"}
              onClick={() => setQty((value) => Math.min(MAX_QTY, value + 1))}>+</button></div>
            <span className={styles.sheetPrice}><small>{th ? "ยอดประมาณการ" : "Estimated"}</small><b>{price(selectedTotal)}</b></span>
            <button type="button" className={styles.primary} disabled={busy || unmet.length > 0}
              onClick={addItem}>{editedPriceChanged ? (th ? "ยืนยันราคาใหม่และบันทึก" : "Confirm new price and save")
                : editingLineId ? (th ? "บันทึกการแก้ไข" : "Save changes")
                : (th ? "เพิ่มลงตะกร้า" : "Add to cart")}</button></div>
        </div>
      </div>
    </div>}
  </div>;
}
