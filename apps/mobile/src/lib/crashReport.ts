import { posErrorEvidence } from '../../../../packages/pos-client-core/src/diagnosticOperations';
import type { PairingTarget } from './pairing';
import { recordPosDiagnosticEvent, rememberPosCrash, restorePosCrash } from './supportDiagnostics';

type Handler = (error: unknown, isFatal?: boolean) => void;
type ErrorUtilsLike = { getGlobalHandler: () => Handler | undefined; setGlobalHandler: (handler: Handler) => void };

const WRITE_WAIT_MS = 500;
const REPEAT_MS = 5 * 60_000;
let target: PairingTarget | null = null;
const seen = new Map<string, number>();

/** The pairing a later crash belongs to. */
export function setCrashTarget(next: PairingTarget | null): void { target = next; }

/** The screen failed but the app is still running, so the normal queue is enough. */
export function reportScreenError(code: 'POS_SCREEN_CRASHED' | 'POS_SCRIPT_ERROR', error: unknown): void {
  try {
    const { errorName, errorFrame } = posErrorEvidence(error);
    const key = `${code}:${errorName}:${errorFrame}`;
    if (Date.now() - (seen.get(key) ?? -Infinity) < REPEAT_MS) return;
    if (seen.size >= 50) seen.clear();
    seen.set(key, Date.now());
    recordPosDiagnosticEvent(target, { category: 'pos',
      action: code === 'POS_SCREEN_CRASHED' ? 'pos.screen.crash' : 'pos.script.error', status: 'error',
      context: { errorCode: code, errorName, errorFrame: errorFrame ?? undefined } });
  } catch { /* Reporting a fault must not cause another one. */ }
}

/**
 * Observes JavaScript errors nobody caught. React Native's own handler always runs, exactly once:
 * after a fatal error it waits at most half a second for the crash record to be written.
 */
export function installCrashHandler(utils: ErrorUtilsLike | undefined =
  (globalThis as { ErrorUtils?: ErrorUtilsLike }).ErrorUtils): void {
  if (!utils) return;
  const previous = utils.getGlobalHandler();
  utils.setGlobalHandler((error, isFatal) => {
    let forwarded = false;
    const forward = () => {
      if (forwarded) return;
      forwarded = true;
      previous?.(error, isFatal);
    };
    if (!isFatal) { reportScreenError('POS_SCRIPT_ERROR', error); forward(); return; }
    try {
      setTimeout(forward, WRITE_WAIT_MS);
      rememberPosCrash(target, error).then(forward, forward);
    } catch { forward(); }
  });
  restorePosCrash();
}
