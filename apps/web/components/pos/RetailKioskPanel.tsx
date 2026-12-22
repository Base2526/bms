"use client";

import { useCallback, useEffect, useState } from "react";
import { useI18n } from "@/lib/i18nContext";

type Request = { id: string; requestCode: string; status: string;
  items: Array<{ sku: string; size: string; qty: number }>;
  estimateAmount: number; acceptedAmount: number | null; submittedAt: string;
  rejectionReason: string | null; orderId: string | null };

function failure(body: Record<string, unknown>, httpStatus: number, isEnglish: boolean) {
  if (!isEnglish) return String(body.reason || body.error || body.status ||
    (isEnglish ? "Action failed" : "ทำรายการไม่สำเร็จ"));
  if (httpStatus === 401) return "This POS device is not authorized. Pair it again.";
  if (httpStatus === 403) return "Cashier PIN or permission was denied. Ask an authorized cashier.";
  if (body.status === "LOT_EXPIRED_OR_SHORT" || body.status === "INSUFFICIENT")
    return "The branch no longer has enough sellable stock. Check the item with the guest.";
  if (body.status === "SHIFT_NOT_OPEN") return "Open a shift on this POS device first.";
  if (body.code === "CONFLICT") return "The request, price or product state changed. Review the branch request and pending bill before retrying.";
  if (body.code === "INVALID") return "The request data is invalid. Check its code and items.";
  return "POS could not complete this action. Check the request and recent bills before retrying.";
}

export default function RetailKioskPanel({ token, cashierUserId, cashierPin }: {
  token: string; cashierUserId: string; cashierPin: string;
}) {
  const { lang } = useI18n();
  const isEnglish = lang === "en";
  const [rows, setRows] = useState<Request[]>([]);
  const [code, setCode] = useState("");
  const [cash, setCash] = useState<Record<string, string>>({});
  const [tendered, setTendered] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);
  const [confirmedQuotes, setConfirmedQuotes] = useState<Record<string, string>>({});
  const load = useCallback(async () => {
    if (!token || !open) return;
    try {
      const response = await fetch(`/api/pos/retail-kiosk${code ? `?requestCode=${encodeURIComponent(code)}` : ""}`,
        { headers: { "x-pos-device-token": token }, cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error(failure(body, response.status, isEnglish));
      setRows(body.submissions ?? []); setError("");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "POS inbox unavailable"); }
  }, [token, open, code, isEnglish]);
  useEffect(() => { void load(); if (!open) return;
    const timer = setInterval(() => void load(), 15_000);
    return () => clearInterval(timer);
  }, [load, open]);

  async function mutate(row: Request, action: "accept" | "reject" | "sell" | "cancel", confirmedFingerprint?: string) {
    if (!cashierUserId || !cashierPin) {
      setError(isEnglish ? "Select a cashier and enter the POS PIN first" : "เลือกพนักงานและใส่ PIN ของ POS ก่อน"); return;
    }
    const reason = action === "reject" ? window.prompt(isEnglish ? "Reason for rejection" : "เหตุผลที่ปฏิเสธ")
      : action === "cancel" ? window.prompt(isEnglish
        ? "Reason for cancelling this accepted request (no sale is recorded). Cancel any pending bill for it in POS first."
        : "เหตุผลที่ยกเลิกคำขอที่รับแล้ว (ไม่บันทึกเป็นยอดขาย) ถ้ามีบิลค้างของคำขอนี้ให้ยกเลิกใน POS ก่อน") : null;
    if ((action === "reject" || action === "cancel") && !reason?.trim()) return;
    if (action === "sell" && !window.confirm(isEnglish
      ? "Confirm cash was received at this POS and sell this request?"
      : "ยืนยันว่ารับเงินสดที่ POS นี้แล้วและต้องการบันทึกขายคำขอนี้?")) return;
    setBusy(row.id); setError("");
    try {
      const response = await fetch("/api/pos/retail-kiosk", { method: "POST",
        headers: { "x-pos-device-token": token, "content-type": "application/json" },
        body: JSON.stringify({ action, submissionId: row.id, cashierUserId, cashierPin,
          reason, confirmedFingerprint, amount: Number(cash[row.id] ?? row.acceptedAmount),
          cashTendered: Number(tendered[row.id] ?? cash[row.id] ?? row.acceptedAmount) }) });
      const body = await response.json();
      if (body.status === "PRICE_CONFIRMATION_REQUIRED") {
        const currentLines = Array.isArray(body.lines)
          ? body.lines.map((line: { name?: string; sku?: string; size?: string;
            qty?: number; lineAmount?: number }) =>
            `${line.name || line.sku || "?"} ${line.size || ""} × ${line.qty ?? "?"} · ฿${line.lineAmount ?? "?"}`).join("\n")
          : "";
        const approve = window.confirm(isEnglish
          ? `The items or estimate may have changed (฿${body.previousAmount} → ฿${body.currentAmount}).\n${currentLines}\nConfirm these items and the final POS price with the guest?`
          : `รายการหรือยอดประมาณการอาจเปลี่ยน (฿${body.previousAmount} → ฿${body.currentAmount})\n${currentLines}\nตรวจรายการและราคาจริงกับลูกค้าแล้วหรือไม่?`);
        if (approve && typeof body.quoteFingerprint === "string") {
          if (action === "sell") {
            setConfirmedQuotes((value) => ({ ...value, [row.id]: body.quoteFingerprint }));
            setCash((value) => ({ ...value, [row.id]: String(body.currentAmount) }));
          } else await mutate(row, action, body.quoteFingerprint);
        }
        return;
      }
      if (!response.ok && body.status === "PAYMENT_MISMATCH") {
        setCash((value) => ({ ...value, [row.id]: String(body.expected) }));
        throw new Error(isEnglish ? `Final POS amount is ฿${body.expected}; received amount was ฿${body.received}. Confirm with the guest, adjust cash and retry.`
          : `ยอดจริงใน POS ฿${body.expected} แต่ระบุรับ ฿${body.received} แจ้งลูกค้า ปรับยอดเงินสด แล้วลองอีกครั้ง`);
      }
      if (!response.ok) throw new Error(failure(body, response.status, isEnglish));
      if (action === "sell" && body.status === "SOLD")
        setConfirmedQuotes((value) => { const next = { ...value }; delete next[row.id]; return next; });
      await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "POS action failed"); }
    finally { setBusy(""); }
  }

  return <section style={{ background: "#fff", border: "1px solid #d7dedb", borderRadius: 8,
    padding: 12, marginBottom: 12, minWidth: 0 }}>
    <button type="button" onClick={() => setOpen((value) => !value)}>
      {isEnglish ? "Counter pickup requests · assisted pilot" : "คำขอจอสั่งรับที่เคาน์เตอร์ · pilot"}
    </button>
    {open && <div style={{ display: "grid", gap: 10, marginTop: 12 }}>
      <p>{isEnglish ? "A request is not a sale. Confirm price and stock with the guest, then take payment in POS."
        : "คำขอยังไม่ใช่ยอดขาย ตรวจราคาและสต็อกกับลูกค้า แล้วรับเงินที่ POS"}</p>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        <input aria-label={isEnglish ? "Request code" : "รหัสคำขอ"} value={code}
          onChange={(event) => setCode(event.target.value.replace(/[^0-9a-f]/gi, "").slice(0, 8))}
          placeholder={isEnglish ? "Search request code" : "ค้นรหัสคำขอ"} />
        <button type="button" onClick={() => void load()}>{isEnglish ? "Refresh" : "โหลดใหม่"}</button>
      </div>
      {error && <p role="alert" style={{ color: "#af2323" }}>{error}</p>}
      {rows.map((row) => <article key={row.id} style={{ border: "1px solid #d7dedb", borderRadius: 6, padding: 10 }}>
        <strong>{row.requestCode} · {row.status}</strong>
        <div>{new Date(row.submittedAt).toLocaleString(isEnglish ? "en-US" : "th-TH")}</div>
        <ul>{row.items.map((line) => <li key={`${line.sku}:${line.size}`}>
          {line.sku} · {line.size} × {line.qty}</li>)}</ul>
        <p>{isEnglish ? "Submitted estimate" : "ยอดประมาณการตอนส่ง"}: ฿{row.estimateAmount}
          {row.acceptedAmount != null && <> · {isEnglish ? "Accepted estimate" : "ยอดตรวจรับ"}: ฿{row.acceptedAmount}</>}</p>
        {row.rejectionReason && <p>{row.rejectionReason}</p>}
        {row.status === "PENDING" && <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button type="button" disabled={busy === row.id} onClick={() => void mutate(row, "accept")}>
            {isEnglish ? "Review and accept" : "ตรวจแล้วรับคำขอ"}</button>
          <button type="button" disabled={busy === row.id} onClick={() => void mutate(row, "reject")}>
            {isEnglish ? "Reject" : "ปฏิเสธ"}</button>
        </div>}
        {row.status === "ACCEPTED" && <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <label>{isEnglish ? "Cash amount" : "ยอดเงินสด"}<input type="number" min="0" step="0.01"
            value={cash[row.id] ?? String(row.acceptedAmount ?? "")}
            onChange={(event) => setCash((value) => ({ ...value, [row.id]: event.target.value }))} /></label>
          <label>{isEnglish ? "Cash tendered" : "เงินที่รับ"}<input type="number" min="0" step="0.01"
            value={tendered[row.id] ?? cash[row.id] ?? String(row.acceptedAmount ?? "")}
            onChange={(event) => setTendered((value) => ({ ...value, [row.id]: event.target.value }))} /></label>
          <button type="button" disabled={busy === row.id} onClick={() => void mutate(row, "sell", confirmedQuotes[row.id])}>
            {isEnglish ? "Record cash sale in POS" : "บันทึกขายเงินสดผ่าน POS"}</button>
          <button type="button" disabled={busy === row.id} onClick={() => void mutate(row, "cancel")}>
            {isEnglish ? "Cancel request (no sale)" : "ยกเลิกคำขอ (ไม่ขาย)"}</button>
        </div>}
        {row.status === "SOLD" && <p>{isEnglish ? "Sold in POS. Open this exact bill in POS recent sales to print its receipt: "
          : "ขายผ่าน POS แล้ว เปิดบิลนี้จากรายการขายล่าสุดเพื่อพิมพ์ใบเสร็จ: "}{row.orderId?.slice(0, 8).toUpperCase()}</p>}
      </article>)}
    </div>}
  </section>;
}
