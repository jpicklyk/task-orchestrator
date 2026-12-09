// balanced-json.mjs - finds a balanced JSON object inside free text: the last one in a final message
// (ralph-lib's claude envelope, run-exec-lib's Method B stage envelope) or the one after a marker.
//
// Pure, stdlib-free, no imports.

/**
 * Find the last top-level balanced JSON object in `text`.
 * Walks forward from each `{`, tracking depth + string state, and returns the
 * substring of the latest fully-closed object. Returns null if none.
 */
export function extractLastBalancedJson(text) {
    let lastStart = -1;
    let lastEnd = -1;
    let i = 0;
    while (i < text.length) {
        if (text[i] !== "{") {
            i++;
            continue;
        }
        const closeIdx = scanBalancedObject(text, i);
        if (closeIdx >= 0) {
            lastStart = i;
            lastEnd = closeIdx;
            i = closeIdx + 1;
        } else {
            i++;
        }
    }
    return lastStart >= 0 ? text.slice(lastStart, lastEnd + 1) : null;
}

/**
 * Scan forward from `start` (must point at `{`), tracking string state and
 * brace depth, and return the index of the matching closing `}` - or -1 if
 * the object isn't balanced before end-of-string.
 */
export function scanBalancedObject(text, start) {
    if (text[start] !== "{") return -1;
    let depth = 0;
    let inString = false;
    let escape = false;
    for (let j = start; j < text.length; j++) {
        const c = text[j];
        if (escape) {
            escape = false;
            continue;
        }
        if (c === "\\") {
            escape = true;
            continue;
        }
        if (c === '"') {
            inString = !inString;
            continue;
        }
        if (inString) continue;
        if (c === "{") depth++;
        else if (c === "}") {
            depth--;
            if (depth === 0) return j;
        }
    }
    return -1;
}
