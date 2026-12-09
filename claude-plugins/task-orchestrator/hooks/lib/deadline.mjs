// One deadline shared by every network call of a hook, measured from the hook's start, so the calls' separate
// timeouts never add up past the hook's own timeout in hooks-config.json. Pure at import.
import { callOp } from './api-client.mjs';

export const PER_REQUEST_TIMEOUT_MS = 2000;

/** Result handed back for a call that was never sent because the shared deadline had already passed. */
function notSentResult() {
  return {
    ok: false,
    legacy: false,
    data: null,
    error: {
      code: 'client_error',
      kind: 'transient',
      message: 'client_error: deadline',
      retryAfterMs: null,
      detail: { reason: 'deadline' },
      fix: null,
      index: null,
    },
    results: [],
    summary: null,
    reqId: null,
    httpStatus: null,
  };
}

/**
 * The shared deadline. `call(tool, body)` runs `callImpl(tool, body, {timeoutMs})` (callOp) with
 * timeout = min(perRequestMs, remaining); when remaining <= 0 nothing is sent and a
 * not-sent result comes back. A call is deadline-capped when remaining <= `perRequestMs` at
 * SEND time, decided once there, never from the clock afterwards. `isDeadlineResult(res)` is true
 * for the not-sent result and for a capped call that timed out (callOp's `client_error` with reason
 * `timeout`); a timeout of an uncapped call is an ordinary failure. `callImpl` may resolve null (no
 * REST API configured), which `call` passes through.
 */
export function makeDeadline(budgetMs, startedAt, { now = Date.now, callImpl = callOp, perRequestMs = PER_REQUEST_TIMEOUT_MS } = {}) {
  const remaining = () => budgetMs - (now() - startedAt);
  const deadlineResults = new WeakSet();
  return {
    remaining,
    async call(tool, body) {
      const rem = remaining();
      if (rem <= 0) {
        const res = notSentResult();
        deadlineResults.add(res);
        return res;
      }
      const capped = rem <= perRequestMs;
      const res = await callImpl(tool, body, { timeoutMs: Math.min(perRequestMs, rem) });
      if (capped && res && typeof res === 'object' && res.error?.code === 'client_error' && res.error?.detail?.reason === 'timeout') {
        deadlineResults.add(res);
      }
      return res;
    },
    isDeadlineResult(res) {
      return !!res && typeof res === 'object' && deadlineResults.has(res);
    },
  };
}
