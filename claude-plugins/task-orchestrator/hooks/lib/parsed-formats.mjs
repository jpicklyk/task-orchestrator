// parsed-formats.mjs - the one home of the plugin's parsers of parsed formats (design record 0021).
// Each section names the grammar or rule key whose text it reads. Pure: no imports, no I/O at import.
// Regexes are exported without a g flag: a shared object would carry lastIndex across calls.

// ---------------------------------------------------------------------------------------------
// Key: protocol.commit (the `Seat:` trailer line)

/**
 * hasSeatLine(body, seat) -> boolean. True when one line of body (split on \n) is exactly
 * `Seat: <seat>`, optionally followed by `-a<n>` (n >= 1, no leading zero), then only spaces,
 * tabs or a carriage return. The seat name is escaped before it enters the pattern, so a dot in
 * a review-lane seat is literal. Leading whitespace, another casing, a missing or doubled space
 * after the colon, a longer seat name (`implementer-extra`, `-a01`, `-a0`) and a Seat line
 * quoted mid-line do not match. A null or undefined body is false.
 */
export function hasSeatLine(body, seat) {
  if (typeof body !== 'string' || typeof seat !== 'string' || seat === '') return false
  const escaped = seat.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const re = new RegExp(`^Seat: ${escaped}(-a[1-9][0-9]*)?[ \\t\\r]*$`)
  return body.split('\n').some((line) => re.test(line))
}

// ---------------------------------------------------------------------------------------------
// Key: grammar.closure-record (the session-tracking lines)

/**
 * The clean-closure test of a session-tracking note: `Outcome:` starts with success or implemented, and
 * `Friction:` and `Deviations:` are `none` (trimmed, any case, one trailing period, CRLF allowed). A
 * missing line is not clean.
 */
export function sessionTrackingClean(body) {
  if (typeof body !== 'string') return false;
  const text = body.replace(/\r/g, '');
  const line = (label) => {
    const m = new RegExp('^[ \\t]*(?:[-*][ \\t]+)?' + label + ':[ \\t]*(.*)$', 'im').exec(text);
    return m ? m[1].trim() : null;
  };
  const outcome = line('Outcome');
  if (outcome === null || !/^(success|implemented)/i.test(outcome)) return false;
  const isNone = (v) => v !== null && v.toLowerCase().replace(/\.$/, '').trim() === 'none';
  return isNone(line('Friction')) && isNone(line('Deviations'));
}

// Key: grammar.closure-record (the Friction `defect:` form)
const lf = (text) => String(text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');

/**
 * parseDefects(body) -> [{tool, op, code, message}] for every 'defect: <tool>, <op>, <code>, <message>'
 * entry of a session-tracking body. The message ends at the next 'defect: ', at '; ' or at the end of
 * the line; an entry with fewer than four comma-separated parts is skipped.
 */
export function parseDefects(body) {
  const out = [];
  for (const line of lf(body).split('\n')) {
    const starts = [];
    const re = /\bdefect:\s*/g;
    let m;
    while ((m = re.exec(line)) !== null) starts.push({ at: m.index, from: m.index + m[0].length });
    for (let i = 0; i < starts.length; i += 1) {
      let end = i + 1 < starts.length ? starts[i + 1].at : line.length;
      const semi = line.indexOf('; ', starts[i].from);
      if (semi !== -1 && semi < end) end = semi;
      const parts = line.slice(starts[i].from, end).trim().split(/,\s*/);
      if (parts.length < 4) continue;
      const [tool, op, code] = parts;
      const message = parts.slice(3).join(', ').trim();
      if (!tool || !op || !code) continue;
      out.push({ tool, op, code, message });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Key: grammar.findings-register (the review verdict)

/** The verdict values of the review-outcome schema. */
export const REVIEW_VERDICTS = Object.freeze(['pass', 'pass-with-observations', 'fail'])

// ---------------------------------------------------------------------------------------------
// Key: grammar.finding-dispositions

/** One disposition line: `<id>: fixed <sha>`, `<id>: follow-up <id>` or `<id>: accepted: <reason>`. */
export const DISPOSITION_RE = /^(\S+): (fixed \S+|follow-up \S+|accepted: \S.*)$/

/** The count line that closes a register of dispositions. */
export const DISPOSED_COUNT_RE = /^\d+ of \d+ disposed$/

// ---------------------------------------------------------------------------------------------
// No purpose grammar under 0021: the planner's carry-in disposition line, taught by agents/planner.md
// and the run-wave method late-carry-ins.md.

/** One late carry-in line: `<key>: in scope (AC <n>)`, `<key>: deferred to <id>` or `<key>: rejected because <why>`. */
export const LATE_LINE_RE = /^(\S+): (in scope \(AC \d+\)|deferred to \S+|rejected because \S.*)$/
