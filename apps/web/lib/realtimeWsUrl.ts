/** A missing build-time WS endpoint must never turn into a relative browser URL. */
export function configuredRealtimeWsUrl(value: string | undefined): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const candidate = value.trim();
  try {
    const url = new URL(candidate);
    if ((url.protocol !== "ws:" && url.protocol !== "wss:") || !url.hostname
      || url.username || url.password || url.hash) return null;
    return candidate;
  } catch {
    return null;
  }
}

/**
 * An explicit same-origin WebSocket path for pages served over HTTPS, e.g. `/graphql`.
 * Only a plain absolute path is accepted: no scheme, host, `//`, query, fragment, `..`
 * or whitespace, so a build value can never redirect the socket to another host.
 */
export function secureSameOriginWsPath(value: string | undefined): string | null {
  if (typeof value !== "string") return null;
  const path = value.trim();
  if (!/^\/[A-Za-z0-9._~\-/]{0,127}$/.test(path)) return null;
  if (path.startsWith("//") || path.split("/").includes("..")) return null;
  return path;
}

/**
 * Picks the browser's realtime endpoint.
 *
 * A Retail Local image is built once and must serve two origins: the server machine's own
 * `http://127.0.0.1:3100` (WS published separately on 3101) and the shop-LAN gateway
 * `https://<LAN address>` (one origin; the gateway routes the WS path to the WS service).
 * When the page itself is HTTPS and a same-origin path was configured at build time, the
 * socket follows the page's own host. Otherwise the absolute build-time URL is used, as before.
 * Cloud builds leave the path unset and keep their absolute `wss://` URL.
 */
export function resolveRealtimeWsUrl(input: {
  configuredUrl: string | undefined;
  secureSameOriginPath: string | undefined;
  page: { protocol: string; host: string } | null;
}): string | null {
  const path = secureSameOriginWsPath(input.secureSameOriginPath);
  if (path && input.page?.protocol === "https:" && input.page.host) {
    return configuredRealtimeWsUrl(`wss://${input.page.host}${path}`);
  }
  return configuredRealtimeWsUrl(input.configuredUrl);
}
