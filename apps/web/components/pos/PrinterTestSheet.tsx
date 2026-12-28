"use client";

import { createPortal } from "react-dom";
import type { PrinterTestPage } from "@/lib/pos/escpos";

/** globals.css shows this sheet only while `data-pos-print-target="test"` is set on the body. */
export const PRINTER_TEST_SHEET_ID = "pos-printer-test";

/** Mounted on the body so the browser prints one short page, not the whole register layout around it. */
export default function PrinterTestSheet({ page }: { page: PrinterTestPage }) {
  if (typeof document === "undefined") return null;
  return createPortal(
    <div id={PRINTER_TEST_SHEET_ID} aria-hidden="true">
      <strong>{page.title}</strong>
      {page.lines.map((line, index) => <div key={index}>{line}</div>)}
    </div>,
    document.body,
  );
}
