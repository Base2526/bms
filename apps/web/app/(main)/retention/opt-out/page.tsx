"use client";

import { useState } from "react";
import { Button, Card, Typography } from "antd";
import { useI18n } from "@/lib/i18nContext";

export default function RetentionOptOutPage() {
  const { lang } = useI18n();
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const en = lang === "en";
  async function revoke() {
    setBusy(true);
    try {
      const token = new URLSearchParams(window.location.search).get("t");
      const response = await fetch("/api/bms/retention/opt-out", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }), cache: "no-store", referrerPolicy: "no-referrer",
      });
      const body = await response.json();
      setStatus(body.status === "REVOKED" ? (en ? "Marketing messages have been stopped." : "หยุดรับข้อความการตลาดแล้ว")
        : (en ? "This link is invalid or unavailable." : "ลิงก์ไม่ถูกต้องหรือใช้งานไม่ได้"));
    } catch { setStatus(en ? "Please try again later." : "กรุณาลองใหม่ภายหลัง"); }
    finally { setBusy(false); }
  }
  return <main style={{ maxWidth: 560, margin: "48px auto", padding: 16 }}>
    <Card title={en ? "Stop marketing messages" : "หยุดรับข้อความการตลาด"}>
      <Typography.Paragraph>{en ? "Confirm to stop retention campaign messages from this shop." : "ยืนยันเพื่อหยุดรับข้อความแคมเปญจากร้านนี้"}</Typography.Paragraph>
      <Button type="primary" loading={busy} disabled={status.includes("แล้ว") || status.includes("stopped")}
        onClick={revoke}>{en ? "Confirm opt-out" : "ยืนยันหยุดรับข้อความ"}</Button>
      {status && <Typography.Paragraph role="status" style={{ marginTop: 16 }}>{status}</Typography.Paragraph>}
    </Card>
  </main>;
}
