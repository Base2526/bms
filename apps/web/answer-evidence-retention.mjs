/** Same authenticated endpoint for Cloud and Retail Local. No database or business-rule fork. */
async function runRetention(baseUrl, secret, path, fetcher = fetch) {
  if (!secret) throw new Error("Evidence retention requires BMS_CRON_SECRET");
  let cursor = null, failed = 0;
  for (let page = 0; page < 100; page++) {
    const url = new URL(path, baseUrl);
    if (cursor) url.searchParams.set("afterTenant", cursor);
    const response = await fetcher(url, { method: "POST", headers: { "x-cron-secret": secret }, signal: AbortSignal.timeout(60000) });
    if (!response.ok) throw new Error(`Evidence retention HTTP ${response.status}`);
    const result = await response.json();
    failed += result.failed ?? 0;
    cursor = result.nextTenant;
    if (!cursor) {
      // Every page ran; the run is still reported as failed so that somebody looks at those shops.
      if (failed) throw new Error(`Evidence retention failed for ${failed} shop(s)`);
      return;
    }
  }
  throw new Error("Evidence retention exceeded bounded fleet pages");
}

export const runEvidenceRetention = (baseUrl, secret, fetcher = fetch) =>
  runRetention(baseUrl, secret, "/api/bms/ai/evidence/purge-expired", fetcher);
export const runAiRequestHistoryRetention = (baseUrl, secret, fetcher = fetch) =>
  runRetention(baseUrl, secret, "/api/bms/ai/history/purge-expired", fetcher);

export function startLocalEvidenceRetention(port) {
  if (process.env.BMS_DEPLOYMENT_MODE !== "retail-local") return;
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    for (const retention of [runEvidenceRetention, runAiRequestHistoryRetention]) {
      try { await retention(`http://127.0.0.1:${port}`, process.env.BMS_CRON_SECRET); }
      catch (error) { console.error("[evidence-retention]", error.message); }
    }
    running = false;
  };
  // Run after startup and every six hours, including shops with no customer traffic.
  setTimeout(run, 60000).unref();
  setInterval(run, 6 * 60 * 60 * 1000).unref();
}
