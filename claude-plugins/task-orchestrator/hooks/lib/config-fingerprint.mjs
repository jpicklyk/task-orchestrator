// The config fingerprint: a hash of a config file's normalized bytes. Pure module: no I/O, no import-time side effects.
// config-sync.mjs sends it to the server and skill-enforcement.mjs keys its cached schema facts on it.

import { createHash } from 'crypto';

/**
 * Normalizes `buf` for fingerprinting: strips exactly one leading UTF-8 BOM (U+FEFF) if present,
 * then replaces every CRLF (`\r\n`) with LF (`\n`). Nothing else is touched: a lone `\r`,
 * trailing-newline presence/count, trailing whitespace, a non-leading U+FEFF, and a second leading
 * BOM are all left as-is. Mirrors the Kotlin server's `normalizeConfigForFingerprint`
 * (`platform/security/Sha256Hex.kt`) exactly; the two implementations must never diverge.
 * Does not mutate `buf`: decodes to a string, transforms, and re-encodes.
 */
export function normalizeForFingerprint(buf) {
  const text = buf.toString('utf8'); // Node keeps a leading U+FEFF as a real character on decode
  const normalized = text.startsWith('\uFEFF') ? text.slice(1) : text;
  return Buffer.from(normalized.replace(/\r\n/g, '\n'), 'utf8');
}

/** Config-fingerprint hash: lowercase-hex SHA-256 of `normalizeForFingerprint(buf)`. */
export function configFingerprint(buf) {
  return createHash('sha256').update(normalizeForFingerprint(buf)).digest('hex');
}
