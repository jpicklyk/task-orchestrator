// The one plain-object test: true for a non-null object that is not an array. Pure module: no imports, no I/O.

/** True when `v` is a non-null object and not an array (a JSON object; a Date, Map or class instance also passes). */
export function isPlain(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}
