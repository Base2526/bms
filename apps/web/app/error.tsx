"use client";

// =============================================================
// Error boundary ระดับหน้า — เดิมไม่มีเลย
// -------------------------------------------------------------
// component ที่ throw ตอน render ทำให้ Next แสดงหน้า error กลางของตัวเอง แล้ว
// ไม่มีใครรู้ว่าเกิดอะไรกับใคร (error ฝั่ง browser ไม่ผ่าน route handler จึงไม่มี
// อะไรเขียนลง system_logs) · ตรงนี้ยิงเข้า /api/logs ให้ก่อนแสดงผล
// =============================================================

import { useEffect } from "react";
import { addLog } from "@/lib/log/log";
import { useUiText } from "@/lib/useUiText";
import { reportPosScreenError } from "@/lib/pos/posDiagnosticReport";

export default function GlobalPageError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const uiText = useUiText();
  useEffect(() => {
    // addLog() skips the POS on purpose; a till reports with its device token instead.
    if (/^\/pos(?:\/|$)/.test(window.location.pathname)) reportPosScreenError("POS_SCREEN_CRASHED", error);
    void addLog("error", "ui", `render error: ${error.message}`, {
      action: "ui.render_error",
      // digest คือรหัสที่ Next ใช้ผูกกับ error จริงฝั่ง server (production ซ่อน
      // ข้อความจริงไว้) — ต้องเก็บไว้ ไม่งั้นจับคู่กับ log ฝั่ง server ไม่ได้
      digest: error.digest ?? null,
      errorMessage: error.message,
      stack: error.stack ?? null,
      routeName: typeof window !== "undefined" ? window.location.pathname : null,
    });
  }, [error]);

  return (
    <div style={{ padding: 32, fontFamily: "inherit" }}>
      <h2 style={{ marginBottom: 8 }}>{uiText("admin_ui.page_error_title")}</h2>
      <p style={{ marginBottom: 16, color: "#666" }}>
        {uiText("admin_ui.page_error_description")}
        {error.digest ? ` (${uiText("admin_ui.page_error_reference", { reference: error.digest })})` : ""}
      </p>
      <button
        onClick={reset}
        style={{
          padding: "8px 16px",
          borderRadius: 6,
          border: "1px solid #1677ff",
          background: "#1677ff",
          color: "#fff",
          cursor: "pointer",
        }}
      >
        {uiText("admin_ui.page_error_retry")}
      </button>
    </div>
  );
}
