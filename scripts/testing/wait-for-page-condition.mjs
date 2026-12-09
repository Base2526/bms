// Playwright's waitForFunction uses eval inside the document. Production CSP
// intentionally forbids unsafe-eval, so poll through the browser protocol.
export async function waitForPageCondition(page, predicate, argument, options = {}) {
  const timeout = options.timeout ?? 30_000;
  const deadline = Date.now() + timeout;
  let lastError;
  do {
    try {
      if (await page.evaluate(predicate, argument)) return;
    } catch (error) {
      // The page may still be navigating or the target may not exist yet.
      lastError = error;
    }
    if (Date.now() >= deadline) break;
    await new Promise(resolve => setTimeout(resolve, Math.min(100, deadline - Date.now())));
  } while (true);
  throw new Error(`Page condition timed out after ${timeout}ms${lastError ? `: ${lastError.message}` : ""}`);
}
