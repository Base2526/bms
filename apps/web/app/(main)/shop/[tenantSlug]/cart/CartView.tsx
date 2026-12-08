"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { readCart, writeCart, type StoredCartLine } from "./cartStorage";
import styles from "./cart.module.css";

type Review = {
  lines: Array<{ sku: string; name: string; size: string; qty: number; unitPrice: number; lineAmount: number;
    packCode: string | null; packQty: number | null; packUnitName: string | null }>;
  subtotal: number; discount: number; shippingFee: number; amountDue: number;
  fulfillmentType: "DELIVERY" | "PICKUP"; locationId: string | null; locationName: string | null;
};

function money(value: number, currency: string, lang: "th" | "en") {
  return new Intl.NumberFormat(lang === "th" ? "th-TH" : "en-US", { style: "currency", currency }).format(value);
}

export default function CartView({ slug, shopName, currency, lang, pickupBranches }: {
  slug: string; shopName: string; currency: string; lang: "th" | "en";
  pickupBranches: Array<{ id: string; name: string }>;
}) {
  const [lines, setLines] = useState<StoredCartLine[]>([]);
  const [review, setReview] = useState<Review | null>(null);
  const [quoteToken, setQuoteToken] = useState<string | null>(null);
  const [expiresAt, setExpiresAt] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [fulfillmentType, setFulfillmentType] = useState<"DELIVERY" | "PICKUP">("DELIVERY");
  const [locationId, setLocationId] = useState("");
  const copy = lang === "en" ? {
    title: "Your cart", back: "Continue shopping", empty: "Your cart is empty.", remove: "Remove",
    review: "Review current price and stock", confirm: "Confirm order and continue to checkout",
    subtotal: "Subtotal", discount: "Discount", shipping: "Shipping estimate", due: "Current total",
    shippingNote: "Shipping can change after you enter your delivery address in checkout.",
    expires: "Review expires", changed: "Price or stock changed. Review your cart again.",
    failed: "We could not process this cart. Check the items and try again.",
    limits: "Up to 10 different items per order.",
    delivery: "Delivery", pickup: "Collect at a branch", pickupBranch: "Collection branch",
    chooseBranch: "Choose a branch", pickupNote: "Bring your order reference. Staff will confirm when it is ready for collection.",
  } : {
    title: "ตะกร้าสินค้า", back: "เลือกสินค้าต่อ", empty: "ตะกร้ายังว่าง", remove: "นำออก",
    review: "ตรวจราคาและสต็อกล่าสุด", confirm: "ยืนยันออร์เดอร์และไปหน้าชำระเงิน",
    subtotal: "ค่าสินค้า", discount: "ส่วนลด", shipping: "ค่าส่งเบื้องต้น", due: "ยอดรวมขณะนี้",
    shippingNote: "ค่าส่งอาจเปลี่ยนหลังกรอกที่อยู่จัดส่งในหน้าชำระเงิน",
    expires: "ยืนยันได้ถึง", changed: "ราคาหรือสต็อกเปลี่ยน กรุณาตรวจตะกร้าอีกครั้ง",
    failed: "ดำเนินการไม่สำเร็จ กรุณาตรวจสินค้าแล้วลองใหม่",
    limits: "สั่งได้สูงสุด 10 รายการต่างชนิดต่อออร์เดอร์",
    delivery: "จัดส่ง", pickup: "รับเองที่สาขา", pickupBranch: "สาขาที่รับ",
    chooseBranch: "เลือกสาขา", pickupNote: "โปรดเก็บเลขออร์เดอร์ไว้ เจ้าหน้าที่จะแจ้งเมื่อพร้อมรับ",
  };
  useEffect(() => { setLines(readCart(slug)); }, [slug]);
  const update = (next: StoredCartLine[]) => {
    setLines(next); writeCart(slug, next); setReview(null); setQuoteToken(null); setError("");
  };
  const resetReview = () => { setReview(null); setQuoteToken(null); setError(""); };
  const submit = async (action: "preview" | "confirm") => {
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/bms/retail-cart", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(action === "preview"
          ? { action, tenantSlug: slug, fulfillmentType,
              locationId: fulfillmentType === "PICKUP" ? locationId : null,
              items: lines.map(({ sku, size, qty, packCode }) => ({ sku, size, qty, packCode })) }
          : { action, quoteToken }),
      });
      const data = await response.json();
      if (data.status === "READY") {
        setReview(data.review); setQuoteToken(data.quoteToken); setExpiresAt(data.expiresAt);
      } else if (data.status === "CREATED" && typeof data.checkoutUrl === "string") {
        writeCart(slug, []);
        window.location.assign(data.checkoutUrl);
      } else {
        setReview(null); setQuoteToken(null);
        setError(data.status === "REVIEW_REQUIRED" ? copy.changed : copy.failed);
      }
    } catch { setError(copy.failed); }
    finally { setBusy(false); }
  };

  return <main className={styles.page}>
    <Link href={`/shop/${encodeURIComponent(slug)}/products`} className={styles.back}>{copy.back}</Link>
    <h1>{copy.title} · {shopName}</h1>
    <p className={styles.muted}>{copy.limits}</p>
    {!lines.length ? <p>{copy.empty}</p> : <>
      <div className={styles.controls}>
        <label><input type="radio" name="cart-fulfillment" checked={fulfillmentType === "DELIVERY"}
          onChange={() => { setFulfillmentType("DELIVERY"); setLocationId(""); resetReview(); }} />{copy.delivery}</label>
        {pickupBranches.length > 0 && <label><input type="radio" name="cart-fulfillment" checked={fulfillmentType === "PICKUP"}
          onChange={() => { setFulfillmentType("PICKUP"); resetReview(); }} />{copy.pickup}</label>}
      </div>
      {fulfillmentType === "PICKUP" && <label className={styles.controls}>{copy.pickupBranch}
        <select value={locationId} onChange={(event) => { setLocationId(event.target.value); resetReview(); }}>
          <option value="">{copy.chooseBranch}</option>
          {pickupBranches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
        </select>
      </label>}
      <ul className={styles.list}>{lines.map((line) => <li key={`${line.sku}\0${line.size}\0${line.packCode ?? "BASE"}`} className={styles.line}>
        <div><strong>{line.name}</strong><span>{line.size} · {line.sku}{line.packCode ? ` · ${line.packUnitName ?? line.packCode}` : ""}</span></div>
        <div className={styles.controls}>
          <input type="number" min="1" max="100" aria-label={`${line.name} ${line.size}`}
            value={line.qty} onChange={(event) => {
              const qty = Number(event.target.value);
              if (Number.isSafeInteger(qty) && qty >= 1 && qty <= 100)
                update(lines.map((item) => item === line ? { ...item, qty } : item));
            }} />
          <button type="button" onClick={() => update(lines.filter((item) => item !== line))}>{copy.remove}</button>
        </div>
      </li>)}</ul>
      {!review && <button type="button" disabled={busy || (fulfillmentType === "PICKUP" && !locationId)} className={styles.primary} onClick={() => submit("preview")}>{copy.review}</button>}
      {review && <section className={styles.review} aria-live="polite">
        <h2>{copy.review}</h2>
        {review.fulfillmentType === "PICKUP" && <p>{copy.pickupBranch}: {review.locationName}</p>}
        {review.lines.map((line) => <div className={styles.amount} key={`${line.sku}\0${line.size}\0${line.packCode ?? "BASE"}`}>
          <span>{line.name} · {line.size} × {line.packQty ?? line.qty}{line.packUnitName ? ` ${line.packUnitName}` : ""}</span><strong>{money(line.lineAmount, currency, lang)}</strong>
        </div>)}
        <div className={styles.amount}><span>{copy.subtotal}</span><strong>{money(review.subtotal, currency, lang)}</strong></div>
        {review.discount > 0 && <div className={styles.amount}><span>{copy.discount}</span><strong>-{money(review.discount, currency, lang)}</strong></div>}
        <div className={styles.amount}><span>{copy.shipping}</span><strong>{money(review.shippingFee, currency, lang)}</strong></div>
        <div className={`${styles.amount} ${styles.total}`}><span>{copy.due}</span><strong>{money(review.amountDue, currency, lang)}</strong></div>
        <p className={styles.muted}>{review.fulfillmentType === "PICKUP" ? copy.pickupNote : copy.shippingNote}</p>
        <p className={styles.muted}>{copy.expires}: {new Date(expiresAt).toLocaleTimeString(lang === "th" ? "th-TH" : "en-US")}</p>
        <button type="button" disabled={busy || !quoteToken} className={styles.primary} onClick={() => submit("confirm")}>{copy.confirm}</button>
      </section>}
      {error && <p className={styles.error} role="alert">{error}</p>}
    </>}
  </main>;
}
