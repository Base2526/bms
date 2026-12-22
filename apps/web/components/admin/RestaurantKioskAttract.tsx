"use client";

import { useEffect, useState } from "react";
import { Alert, Button, Card, Popconfirm, Space, Tag } from "antd";
import dayjs from "dayjs";
import utc from "dayjs/plugin/utc";
import timezone from "dayjs/plugin/timezone";
import { isKioskAttractLocationId } from "@/lib/kioskAttract";

dayjs.extend(utc); dayjs.extend(timezone);
type Image = { id: string; fileId: number; status: "DRAFT" | "PUBLISHED"; sortOrder: number;
  startsAt: string | null; endsAt: string | null; url: string };
const zone = "Asia/Bangkok";
const local = (value: string | null) => value ? dayjs(value).tz(zone).format("YYYY-MM-DDTHH:mm") : "";
const iso = (value: string) => value ? dayjs.tz(value, zone).toISOString() : null;

export default function RestaurantKioskAttract({ locationId, lang }: { locationId: string | null; lang: "th" | "en" }) {
  const en = lang === "en";
  const validLocationId = isKioskAttractLocationId(locationId) ? locationId : null;
  const invalidLocation = locationId !== null && !validLocationId;
  const [images, setImages] = useState<Image[]>([]);
  const [drafts, setDrafts] = useState<Record<string, { startsAt: string; endsAt: string; sortOrder: number }>>({});
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [working, setWorking] = useState(false);
  const responseError = (status: number, body: { error?: string } | null, fallback: string) => {
    if (status === 403) return en ? "You cannot manage promotions for this branch." : "ไม่มีสิทธิ์จัดการภาพของสาขานี้";
    if (status === 404) return en ? "This branch is unavailable. Refresh the branch list." : "ไม่พบสาขานี้หรือสาขาไม่พร้อมใช้งาน กรุณาโหลดรายการสาขาใหม่";
    if (status === 400 && body?.error === "invalid location") return en ? "Branch ID is invalid. Refresh the branch list." : "รหัสสาขาไม่ถูกต้อง กรุณาโหลดรายการสาขาใหม่";
    return body?.error || fallback;
  };
  const load = async (id: string) => {
    const response = await fetch(`/api/bms/restaurant-kiosk-attract?locationId=${encodeURIComponent(id)}`, { cache: "no-store" });
    const body = await response.json().catch(() => null);
    if (!response.ok) throw new Error(responseError(response.status, body, en ? "Cannot load images" : "โหลดภาพไม่ได้"));
    setImages(body.images);
    setDrafts(Object.fromEntries((body.images as Image[]).map((image) => [image.id,
      { startsAt: local(image.startsAt), endsAt: local(image.endsAt), sortOrder: image.sortOrder }])));
  };
  useEffect(() => {
    if (!validLocationId) { setImages([]); setDrafts({}); setError(""); setLoading(false); return; }
    let active = true;
    const controller = new AbortController();
    setLoading(true); setError("");
    void fetch(`/api/bms/restaurant-kiosk-attract?locationId=${encodeURIComponent(validLocationId)}`,
      { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const body = await response.json().catch(() => null);
        if (!response.ok) throw new Error(responseError(response.status, body, en ? "Cannot load images" : "โหลดภาพไม่ได้"));
        if (active) {
          setImages(body.images);
          setDrafts(Object.fromEntries((body.images as Image[]).map((image) => [image.id,
            { startsAt: local(image.startsAt), endsAt: local(image.endsAt), sortOrder: image.sortOrder }])));
        }
      }).catch((cause) => { if (active && !controller.signal.aborted) setError(cause instanceof Error ? cause.message : String(cause)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; controller.abort(); };
  }, [validLocationId, lang]);
  async function upload(file: File) {
    if (!validLocationId) return;
    setWorking(true); setError("");
    try {
      const form = new FormData(); form.append("file", file);
      const response = await fetch(`/api/bms/restaurant-kiosk-attract/upload?locationId=${encodeURIComponent(validLocationId)}`,
        { method: "POST", body: form });
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(responseError(response.status, body, en ? "Upload failed" : "อัปโหลดไม่สำเร็จ"));
      await load(validLocationId);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setWorking(false); }
  }
  async function change(image: Image, action: "publish" | "unpublish" | "delete") {
    if (!validLocationId) return;
    setWorking(true); setError("");
    try {
      const draft = drafts[image.id];
      const response = await fetch("/api/bms/restaurant-kiosk-attract", { method: "POST",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ locationId: validLocationId, id: image.id,
          change: { action, confirmed: true, startsAt: iso(draft?.startsAt ?? ""), endsAt: iso(draft?.endsAt ?? ""),
            sortOrder: draft?.sortOrder ?? image.sortOrder } }) });
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(responseError(response.status, body, en ? "Save failed" : "บันทึกไม่สำเร็จ"));
      await load(validLocationId);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setWorking(false); }
  }
  const edit = (id: string, patch: Partial<{ startsAt: string; endsAt: string; sortOrder: number }>) =>
    setDrafts((current) => ({ ...current, [id]: { ...current[id], ...patch } }));
  return <Card title={en ? "Idle screen promotions" : "ประชาสัมพันธ์เมื่อจอว่าง"}>
    <p>{en ? "Up to 3 still images. The customer screen shows published images after 60 seconds of inactivity only when ready and the cart is empty. Touch to return to ordering." :
      "ภาพนิ่งสูงสุด 3 ภาพ จอลูกค้าจะแสดงภาพที่เผยแพร่หลังไม่ใช้งาน 60 วินาที เฉพาะเมื่อพร้อมสั่งและตะกร้าว่าง แตะเพื่อกลับมาสั่งอาหาร"}</p>
    <p>{en ? "Do not put prices or discounts in an image unless staff keep them current. The catalog and POS determine prices. Videos are not available yet." :
      "หลีกเลี่ยงราคาและส่วนลดในภาพหากตรวจให้เป็นปัจจุบันไม่ได้ ราคาอ้างอิง catalog และ POS วิดีโอยังไม่เปิดใช้งาน"}</p>
    {!locationId && <Alert type="info" showIcon closable message={en ? "Select a branch to manage its promotions." : "เลือกสาขาก่อนจัดการภาพประชาสัมพันธ์"} style={{ marginBottom: 12 }} />}
    {invalidLocation && <Alert type="error" showIcon closable message={en ? "Branch ID is invalid. Refresh the branch list." : "รหัสสาขาไม่ถูกต้อง กรุณาโหลดรายการสาขาใหม่"} style={{ marginBottom: 12 }} />}
    {error && <Alert type="error" showIcon closable onClose={() => setError("")} message={error} style={{ marginBottom: 12 }} />}
    {loading && <p>{en ? "Loading…" : "กำลังโหลด…"}</p>}
    {validLocationId && images.map((image) => <div key={image.id} style={{ border: "1px solid #e8ddd9", borderRadius: 10,
      padding: 12, marginBottom: 12, display: "flex", flexWrap: "wrap", gap: 14, alignItems: "start" }}>
      <img src={`${image.url}?locationId=${encodeURIComponent(validLocationId)}`} alt={en ? "Promotion preview" : "ตัวอย่างภาพประชาสัมพันธ์"}
        style={{ width: 200, maxWidth: "100%", aspectRatio: "16/9", objectFit: "contain", background: "#f4f1ee" }} />
      <div style={{ flex: "1 1 240px" }}><Tag color={image.status === "PUBLISHED" ? "green" : "default"}>
        {image.status === "PUBLISHED" ? (en ? "Published" : "เผยแพร่แล้ว") : (en ? "Draft" : "ฉบับร่าง")}</Tag>
        <Space wrap style={{ display: "flex", marginTop: 10 }}>
          <label>{en ? "Start · Bangkok time" : "เริ่ม · เวลากรุงเทพ"}<br /><input type="datetime-local"
            value={drafts[image.id]?.startsAt ?? ""} onChange={(event) => edit(image.id, { startsAt: event.target.value })} /></label>
          <label>{en ? "End · Bangkok time" : "สิ้นสุด · เวลากรุงเทพ"}<br /><input type="datetime-local"
            value={drafts[image.id]?.endsAt ?? ""} onChange={(event) => edit(image.id, { endsAt: event.target.value })} /></label>
          <label>{en ? "Order" : "ลำดับ"}<br /><select value={drafts[image.id]?.sortOrder ?? image.sortOrder}
            onChange={(event) => edit(image.id, { sortOrder: Number(event.target.value) })}>
            <option value={0}>1</option><option value={1}>2</option><option value={2}>3</option></select></label>
        </Space>
        <Space wrap style={{ marginTop: 12 }}>
          <Popconfirm title={en ? "Publish this image to the selected branch?" : "เผยแพร่ภาพนี้ให้สาขาที่เลือก?"}
            onConfirm={() => void change(image, "publish")}><Button type="primary" disabled={working}>{en ? "Publish / save schedule" : "เผยแพร่ / บันทึกช่วงเวลา"}</Button></Popconfirm>
          <Popconfirm title={en ? "Unpublish this image?" : "ยกเลิกเผยแพร่ภาพนี้?"}
            onConfirm={() => void change(image, "unpublish")}><Button disabled={working || image.status !== "PUBLISHED"}>{en ? "Unpublish" : "ยกเลิกเผยแพร่"}</Button></Popconfirm>
          <Popconfirm title={en ? "Remove this image?" : "ลบภาพนี้?"}
            onConfirm={() => void change(image, "delete")}><Button danger disabled={working}>{en ? "Remove" : "ลบ"}</Button></Popconfirm>
        </Space>
      </div>
    </div>)}
    {validLocationId && <label style={{ display: "inline-block", minHeight: 44, padding: "9px 14px", border: "1px solid #ccc", borderRadius: 8,
      opacity: images.length >= 3 || working ? .55 : 1 }}>
      {en ? "Add JPEG, PNG or WebP · max 5 MB" : "เพิ่มภาพ JPEG, PNG หรือ WebP · ไม่เกิน 5 MB"}
      <input type="file" accept="image/jpeg,image/png,image/webp" disabled={images.length >= 3 || working}
        onChange={(event) => { const file = event.target.files?.[0]; if (file) void upload(file); event.target.value = ""; }}
        style={{ display: "block", maxWidth: "100%" }} />
    </label>}
  </Card>;
}
