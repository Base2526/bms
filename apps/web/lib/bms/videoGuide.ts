import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";

/**
 * The video storyboard is one self-contained HTML file (`apps/web/content/video-guide.html`).
 * This adds what the page needs to run under a strict policy: a nonce for its script, no
 * third-party font request, and the reader's saved light/dark choice.
 */
export async function renderVideoGuide(theme?: string) {
  const source = await readFile(path.join(process.cwd(), "content/video-guide.html"), "utf8");
  const nonce = randomBytes(16).toString("base64");
  const html = source
    .replace(/<link\b[^>]*fonts\.googleapis\.com[^>]*>\s*/g, "")
    .replace("<script>", `<script nonce="${nonce}">`)
    .replace('<html lang="th">', theme === "light" || theme === "dark" ? `<html lang="th" data-theme="${theme}">` : '<html lang="th">');
  return {
    html,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'self'`,
      "Cache-Control": "private, no-store",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
    },
  };
}
