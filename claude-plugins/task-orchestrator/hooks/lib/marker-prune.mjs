// Removes the session folders of the marker root (lib/markers.mjs) that nothing has touched for a long time.
// Pure at import; fail-open: any error leaves the folder in place and is never thrown.
import { readdirSync, statSync, rmSync } from 'fs';
import { join } from 'path';
import { markerRoot } from './markers.mjs';

export const MARKER_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;
const MAX_REMOVED_PER_RUN = 200;

/**
 * Deletes each session folder directly under the marker root whose newest entry (the folder itself or any file
 * in it) is older than `maxAgeMs`; a folder written to since stays. Loose files in the root are never removed.
 * At most 200 per call. Returns how many were removed.
 */
export function pruneMarkerRoot({ maxAgeMs = MARKER_MAX_AGE_MS, now = Date.now() } = {}) {
  let removed = 0;
  try {
    const root = markerRoot();
    for (const name of readdirSync(root)) {
      if (removed >= MAX_REMOVED_PER_RUN) break;
      try {
        const dir = join(root, name);
        const st = statSync(dir);
        if (!st.isDirectory()) continue;
        let newest = st.mtimeMs;
        for (const f of readdirSync(dir)) newest = Math.max(newest, statSync(join(dir, f)).mtimeMs);
        if (now - newest <= maxAgeMs) continue;
        rmSync(dir, { recursive: true, force: true });
        removed++;
      } catch {
        // one unreadable folder never stops the sweep
      }
    }
  } catch {
    // no marker root
  }
  return removed;
}
