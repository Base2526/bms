// What the About dialog can say without asking a server. No React here, so tests can load it.

/** "Chrome 143" and "Windows". Null when the browser does not say; never a guess. */
export function describeBrowser(userAgent: string, touchPoints = 0): { browser: string | null; os: string | null } {
  // Order matters: Edge, Opera and Electron also call themselves Chrome, and Chrome calls itself Safari.
  const browsers: [string, RegExp][] = [
    ["Edge", /\bEdg(?:e|A|iOS)?\/(\d+)/],
    ["Opera", /\bOPR\/(\d+)/],
    ["Samsung Internet", /\bSamsungBrowser\/(\d+)/],
    ["Electron", /\bElectron\/(\d+)/],
    ["Firefox", /\b(?:Firefox|FxiOS)\/(\d+)/],
    ["Chrome", /\b(?:HeadlessChrome|Chrome|CriOS)\/(\d+)/],
    ["Safari", /\bVersion\/(\d+)[\d.]* .*Safari\//],
  ];
  let browser: string | null = null;
  for (const [name, pattern] of browsers) {
    const version = pattern.exec(userAgent)?.[1];
    if (version) { browser = `${name} ${version}`; break; }
  }
  const os = /iPhone|iPod/.test(userAgent) ? "iOS"
    // An iPad asks for desktop pages and then calls itself a Mac; no Mac has a touch screen.
    : /iPad/.test(userAgent) || (/Macintosh/.test(userAgent) && touchPoints > 1) ? "iPadOS"
    : /Android/.test(userAgent) ? "Android"
    : /Windows/.test(userAgent) ? "Windows"
    : /Macintosh/.test(userAgent) ? "macOS"
    : /CrOS/.test(userAgent) ? "ChromeOS"
    : /Linux/.test(userAgent) ? "Linux" : null;
  return { browser, os };
}

export type PageVersion = "CURRENT" | "OLD" | "UNKNOWN";

/**
 * A tab left open across a deploy keeps running its old code. Both sides carry the time of their own
 * build, so a difference means this tab is not what the server serves now. The commit is not used:
 * it would have to be in the public bundle, and only platform admins may read it.
 */
export function pageVersion(pageBuiltAt: string | null | undefined, serverBuiltAt: string | null | undefined): PageVersion {
  const page = Date.parse(pageBuiltAt ?? ""), server = Date.parse(serverBuiltAt ?? "");
  if (!Number.isFinite(page) || !Number.isFinite(server)) return "UNKNOWN";
  return page === server ? "CURRENT" : "OLD";
}

/** "GMT+7", "GMT-3:30". */
export function timeZoneName(offsetMinutes: number): string {
  const ahead = -offsetMinutes, size = Math.abs(ahead), minutes = size % 60;
  return `GMT${ahead < 0 ? "-" : "+"}${Math.floor(size / 60)}${minutes ? `:${String(minutes).padStart(2, "0")}` : ""}`;
}
