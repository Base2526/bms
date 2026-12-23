"use client";

import { useEffect } from "react";
import { startPosDiagnostics } from "@/lib/pos/posDiagnosticReport";

/** Renders nothing: reports script faults of the POS pages as coded evidence. */
export default function PosDiagnosticsMonitor() {
  useEffect(() => startPosDiagnostics(), []);
  return null;
}
