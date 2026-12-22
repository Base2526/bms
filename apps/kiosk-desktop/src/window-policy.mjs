export function staffWebPreferences(preload) {
  return { preload, contextIsolation: true, nodeIntegration: false, sandbox: true,
    webSecurity: true, partition: "bms-kiosk-staff" };
}

export function guestWebPreferences(partition) {
  if (!/^bms-kiosk-customer-[0-9a-f-]{36}$/.test(partition)) throw new Error("Invalid guest partition");
  return { contextIsolation: true, nodeIntegration: false, sandbox: true,
    webSecurity: true, partition };
}

export function guestMayNavigate(target, boundUrl) { return target === boundUrl; }

/**
 * `will-navigate` only sees the main frame. A child frame may stay on the bound
 * branch origin (or a blank document); it must never load another site inside
 * the locked customer window.
 */
export function guestFrameMayNavigate(target, isMainFrame, boundUrl) {
  if (isMainFrame) return guestMayNavigate(target, boundUrl);
  if (target === "about:blank" || target === "about:srcdoc") return true;
  try { return new URL(target).origin === new URL(boundUrl).origin; } catch { return false; }
}

export function staffWindowSize(workArea, previousSize) {
  const defaultWidth = Math.max(640, Math.min(960, Math.floor(workArea.width * 0.8)));
  const defaultHeight = Math.max(480, Math.min(700, Math.floor(workArea.height * 0.8)));
  return { width: Math.min(previousSize?.width ?? defaultWidth, workArea.width),
    height: Math.min(previousSize?.height ?? defaultHeight, workArea.height) };
}

export function isMaintenanceShortcut(input) {
  return input.type === "keyDown" && input.control && input.alt
    && (input.code === "KeyK" || input.key?.toLowerCase() === "k");
}

export function isStaffPasteShortcut(input) {
  return input.type === "keyDown" && input.meta && !input.control && !input.alt && !input.shift
    && (input.code === "KeyV" || input.key?.toLowerCase() === "v");
}

export function redactExternalReferrer(requestUrl, boundOrigin, requestHeaders) {
  let external = true;
  try { external = new URL(requestUrl).origin !== boundOrigin; } catch {}
  if (!external) return requestHeaders;
  const safe = { ...requestHeaders };
  for (const name of Object.keys(safe)) if (name.toLowerCase() === "referer") delete safe[name];
  return safe;
}
