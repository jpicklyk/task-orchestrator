// Temp-dir marker files shared by the hooks. Pure at import; every function is fail-open.
import { readFileSync, writeFileSync, mkdirSync, renameSync, rmSync, openSync, closeSync, statSync } from 'fs';
import { join, dirname } from 'path';
import os from 'os';
import { randomBytes } from 'crypto';

export function markerRoot() {
  return join(os.tmpdir(), 'task-orchestrator');
}

export function sanitizeKey(v) {
  return String(v).replace(/[^a-zA-Z0-9-]/g, '_');
}

/** Per-session marker: <root>/<session>/<name>[-<agent>].json */
export function sessionMarkerPath(sessionId, name, agentId) {
  const file = sanitizeKey(name) + (agentId ? '-' + sanitizeKey(agentId) : '') + '.json';
  return join(markerRoot(), sanitizeKey(sessionId || 'unknown'), file);
}

/** Cross-session marker: <root>/<name><ext> */
export function sharedMarkerPath(name, ext = '.json') {
  return join(markerRoot(), sanitizeKey(name) + ext);
}

export function readMarker(path, fallback = {}) {
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf-8'));
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return fallback;
    return parsed;
  } catch {
    return fallback;
  }
}

const RENAME_RETRIES = 8;
const BUSY_CODES = new Set(['EPERM', 'EACCES', 'EBUSY']);
const LOCK_POLL_MS = 5;
const sleeper = new Int32Array(new SharedArrayBuffer(4));
const sleepSync = (ms) => Atomics.wait(sleeper, 0, 0, ms);

/**
 * Atomic write (temp file + rename). On Windows a rename onto a file another process has open fails with
 * EPERM, EACCES or EBUSY; it is retried briefly, since a reader holds the file for well under a millisecond.
 * False on any other error or when the retries run out.
 */
export function writeMarker(path, obj) {
  const tmp = `${path}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  try {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(tmp, JSON.stringify(obj));
    for (let attempt = 0; ; attempt++) {
      try {
        renameSync(tmp, path);
        return true;
      } catch (err) {
        if (attempt >= RENAME_RETRIES || !BUSY_CODES.has(err?.code)) throw err;
        sleepSync(LOCK_POLL_MS * (attempt + 1));
      }
    }
  } catch {
    try {
      rmSync(tmp, { force: true });
    } catch {
      // ignore
    }
    return false;
  }
}

/** Exclusive-create an empty marker. False when it already exists or on any error. */
export function createMarkerOnce(path) {
  try {
    mkdirSync(dirname(path), { recursive: true });
    closeSync(openSync(path, 'wx'));
    return true;
  } catch {
    return false;
  }
}

/**
 * Runs `fn` while holding the exclusive lock `<path>.lock`, so parallel hook processes take turns at a
 * read-modify-write of one marker. The lock is an exclusive-create file removed when `fn` returns; one older
 * than `staleMs` is a dead holder's and is taken over. Fail-open: when the lock cannot be taken within
 * `timeoutMs` (or the folder cannot hold it), `fn` still runs, unlocked, and a lock this call did not take is
 * never removed. Returns `fn`'s result; `fn` is synchronous and short.
 */
export function withMarkerLock(path, fn, { timeoutMs = 1000, staleMs = 5000 } = {}) {
  const lock = `${path}.lock`;
  let held = false;
  try {
    mkdirSync(dirname(path), { recursive: true });
    const until = Date.now() + timeoutMs;
    while (Date.now() < until) {
      try {
        closeSync(openSync(lock, 'wx'));
        held = true;
        break;
      } catch (err) {
        if (err?.code !== 'EEXIST') break;
        try {
          if (Date.now() - statSync(lock).mtimeMs > staleMs) {
            rmSync(lock, { force: true });
            continue;
          }
        } catch {
          continue; // released between the create and the stat: try again
        }
        sleepSync(LOCK_POLL_MS);
      }
    }
  } catch {
    // no lock: run unlocked
  }
  try {
    return fn();
  } finally {
    if (held) {
      try {
        rmSync(lock, { force: true });
      } catch {
        // ignore
      }
    }
  }
}
