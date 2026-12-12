// parsed-formats.mjs - the one home of the plugin's parsers of parsed formats (design record 0021).
// Each section names the grammar or rule key whose text it reads. Pure: no imports, no I/O at import.
// Regexes are exported without a g flag: a shared object would carry lastIndex across calls.

// ---------------------------------------------------------------------------------------------
// Key: protocol.commit (the `[<short-id>]` subject tag and the `Seat:` trailer line)

/**
 * subjectTag(subject) -> the short id of the first `[<8 lowercase hex>]` tag of a commit subject, or
 * null when there is none or subject is not a string.
 */
export function subjectTag(subject) {
  const m = typeof subject === 'string' ? /\[([0-9a-f]{8})\]/.exec(subject) : null
  return m ? m[1] : null
}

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

// Key: grammar.closure-record (the pending review line)

/**
 * reviewPendingKey(body) -> the note key of the first line that is `Review: pending - verdict in <key>`, with an
 * optional `; <anything>` suffix (the run helper appends one); the key ends at the first `;` or whitespace.
 * Trailing spaces, tabs and a carriage return are trimmed; no bullet, no indent. Null when there is no such line
 * or body is not a string.
 */
export function reviewPendingKey(body) {
  if (typeof body !== 'string') return null
  for (const line of body.replace(/\r\n/g, '\n').split('\n')) {
    const m = /^Review: pending - verdict in ([^\s;]+)[ \t\r]*(?:;[^\n]*)?$/.exec(line)
    if (m) return m[1]
  }
  return null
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

const VERDICT_TEXT = Object.freeze({
  Pass: REVIEW_VERDICTS[0],
  'Pass with observations': REVIEW_VERDICTS[1],
  Fail: REVIEW_VERDICTS[2],
})

/**
 * parseFindingsRegister(body) -> {findings: [{id, lane, severity}], verdicts: string[]}. A finding is a
 * line `<id>: <finding>` whose id is `[<lane>.]B<n>` or `[<lane>.]O<n>` (n >= 1, no leading zero); lane is
 * the prefix or null, severity is 'blocking' (B) or 'observation' (O). Findings keep body order and
 * duplicates. A line that is exactly `Verdict: Pass`, `Verdict: Pass with observations` or `Verdict: Fail`
 * (trailing spaces trimmed) adds its REVIEW_VERDICTS value to verdicts. Bulleted, indented, mis-cased and
 * zero-padded lines are not read. A non-string body reads as empty.
 */
export function parseFindingsRegister(body) {
  const out = { findings: [], verdicts: [] }
  if (typeof body !== 'string') return out
  for (const line of lf(body).split('\n')) {
    const v = /^Verdict: (.*?)[ \t]*$/.exec(line)
    if (v && Object.hasOwn(VERDICT_TEXT, v[1])) {
      out.verdicts.push(VERDICT_TEXT[v[1]])
      continue
    }
    const f = /^(\S+): \S/.exec(line)
    const id = f && /^(?:(\S+)\.)?([BO])([1-9][0-9]*)$/.exec(f[1])
    if (id) out.findings.push({ id: f[1], lane: id[1] ?? null, severity: id[2] === 'B' ? 'blocking' : 'observation' })
  }
  return out
}

// ---------------------------------------------------------------------------------------------
// Key: grammar.finding-dispositions

/** One disposition line: `<id>: fixed <sha>`, `<id>: follow-up <id>` or `<id>: accepted: <reason>`. */
export const DISPOSITION_RE = /^(\S+): (fixed \S+|follow-up \S+|accepted: \S.*)$/

/** The count line that closes a register of dispositions. */
export const DISPOSED_COUNT_RE = /^\d+ of \d+ disposed$/

/** The start of one ruling line: `A<n>:`. */
export const RULING_LINE_RE = /^A\d+:/

// ---------------------------------------------------------------------------------------------
// Key: grammar.test-plan

/**
 * parseTestPlan(body) -> {scenarios, dropped, coverage, breach}. Strict line starts (no bullet, no indent).
 * `S<n>: <text>` (n >= 1, no leading zero) pushes `S<n>` to scenarios, and also to dropped when the text
 * starts `dropped - `. `S<n> -> not covered: <reason>` pushes {id, test: null, reason} and
 * `S<n> -> <file>::<name>` pushes {id, test, reason: null} to coverage; any other right-hand side is not
 * read. breach is the text of the first `Breach: <text>` line, else null. A non-string body reads as empty.
 */
export function parseTestPlan(body) {
  const out = { scenarios: [], dropped: [], coverage: [], breach: null }
  if (typeof body !== 'string') return out
  for (const line of lf(body).split('\n')) {
    const sc = /^S([1-9][0-9]*): (\S.*)$/.exec(line)
    if (sc) {
      out.scenarios.push(`S${sc[1]}`)
      if (/^dropped - \S/.test(sc[2])) out.dropped.push(`S${sc[1]}`)
      continue
    }
    const cv = /^S([1-9][0-9]*) -> (\S.*)$/.exec(line)
    if (cv) {
      const nc = /^not covered: (\S.*)$/.exec(cv[2])
      if (nc) out.coverage.push({ id: `S${cv[1]}`, test: null, reason: nc[1] })
      else if (cv[2].includes('::')) out.coverage.push({ id: `S${cv[1]}`, test: cv[2], reason: null })
      continue
    }
    const br = /^Breach: (\S.*)$/.exec(line)
    if (br && out.breach === null) out.breach = br[1]
  }
  return out
}

// ---------------------------------------------------------------------------------------------
// No purpose grammar under 0021: the planner's carry-in disposition line, taught by agents/planner.md
// and the run-wave method late-carry-ins.md.

/** One late carry-in line: `<key>: in scope (AC <n>)`, `<key>: deferred to <id>` or `<key>: rejected because <why>`. */
export const LATE_LINE_RE = /^(\S+): (in scope \(AC \d+\)|deferred to \S+|rejected because \S.*)$/
