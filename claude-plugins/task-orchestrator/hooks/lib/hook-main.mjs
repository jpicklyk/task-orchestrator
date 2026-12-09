// The one fail-open entry of a hook that answers with a JSON output object. Pure at import: no I/O, no side effects.
import { emit } from './emit.mjs';
import { isPlain } from './plain.mjs';

/**
 * Runs `main` (sync or async), writes its result as the hook's one output and exits 0.
 *
 * - A plain-object result is written as is.
 * - Any other result (`undefined`, `null`, a string, an array) and any throw or rejection writes `{}`:
 *   the hook never blocks and never exits non-zero, whatever happens inside it.
 * - The output is written once, after `main` settled, so a failure leaves no partial output.
 * - The exit is explicit, so a handle left open inside `main` (a socket, a timer) cannot hold the hook up.
 *
 * `exit: false` writes the output and returns instead of exiting (for a caller that has more to do).
 *
 * @param {() => unknown | Promise<unknown>} main
 * @param {{exit?: boolean}} [options]
 */
export async function runHook(main, { exit = true } = {}) {
  let out = {};
  try {
    const result = await main();
    if (isPlain(result)) out = result;
  } catch {
    out = {};
  }
  emit(out);
  if (exit) process.exit(0);
}
