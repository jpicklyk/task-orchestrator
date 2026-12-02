// Unit coverage for provenance-lib.mjs — the §7.6 line grammar formatter/parser.
// Scenario id S13 matches the item's `test-plan` note (f8d3232e). Oracles: the b2-b3-front-door
// plan §8, the B2b dispatch-contract Appendix D (frozen field order / grammar), and Appendix B
// (the verbatim doc-sync example line) — never "what the code returns". This suite never imports
// provenance-lib.mjs's own source text as data (only its exported surface), except reading
// session-retrospective/SKILL.md at test time for the doc-sync round-trip, which is explicitly
// permitted read-only input for this scenario.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

import { FIELD_ORDER, TAIL_ORDER, STRUCTURED_RE, formatProvenance, parseProvenance, formatExtraSeats, parseExtraSeats, formatReviewFail, parseReviewFails, REVIEW_FAIL_RE, REVIEW_FAIL_CLASSES } from '../provenance-lib.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const SKILL_PATH = join(HERE, '..', '..', 'skills', 'session-retrospective', 'references', 'metrics.md')

// ── constants ────────────────────────────────────────────────────────────────────────────────

test('S13: FIELD_ORDER, TAIL_ORDER, STRUCTURED_RE match the frozen declaration', () => {
  assert.deepEqual(FIELD_ORDER, [
    'adapter', 'run', 'seats', 'model', 'isolation', 'agents', 'tokens', 'duration',
    'deferred', 'in-run-edges', 'orchestrator-turns',
  ])
  assert.deepEqual(TAIL_ORDER, ['substituted', 'model-source', 'journal', 'efforts', 'effort-source', 'effort-substituted', 'meters', 'seat-meters'])
  assert.equal(STRUCTURED_RE.source, '^adapter=\\S+( [a-z-]+=\\S+)+$')
})

// ── formatProvenance ─────────────────────────────────────────────────────────────────────────

test('S13: formatProvenance joins FIELD_ORDER keys with "=" and single spaces, seats as "seat:model,seat:model"', () => {
  const fields = {
    adapter: 'claude-workflow',
    run: 'r-test-0001',
    seats: [{ seat: 'planner', model: 'opus' }, { seat: 'implementer', model: 'sonnet' }],
    model: 'sonnet',
    isolation: 'worktree:.claude/worktrees/x',
    agents: 2,
    tokens: 1000,
    duration: 5000,
    deferred: 0,
    inRunEdges: 1,
    orchestratorTurns: 3,
  }
  const line = formatProvenance(fields)
  assert.equal(
    line,
    'adapter=claude-workflow run=r-test-0001 seats=planner:opus,implementer:sonnet model=sonnet isolation=worktree:.claude/worktrees/x agents=2 tokens=1000 duration=5000 deferred=0 in-run-edges=1 orchestrator-turns=3'
  )
})

test('S13: formatProvenance keeps "unknown" literal for tokens/duration', () => {
  const fields = {
    adapter: 'claude-workflow', run: 'r-1', seats: [{ seat: 'planner', model: 'opus' }],
    model: 'opus', isolation: 'worktree:/wt', agents: 1, tokens: 'unknown', duration: 'unknown',
    deferred: 0, inRunEdges: 0, orchestratorTurns: 1,
  }
  const line = formatProvenance(fields)
  assert.match(line, /\btokens=unknown\b/)
  assert.match(line, /\bduration=unknown\b/)
})

test('S13: formatProvenance %20-encodes spaces and normalizes backslashes to "/" in values', () => {
  const fields = {
    adapter: 'claude-workflow', run: 'r-1', seats: [{ seat: 'planner', model: 'opus' }],
    model: 'opus', isolation: 'worktree:C:\\repo\\wt a', agents: 1, tokens: 1, duration: 1,
    deferred: 0, inRunEdges: 0, orchestratorTurns: 1,
  }
  const line = formatProvenance(fields)
  assert.equal(line.includes('\\'), false, 'no literal backslash should remain in the line')
  // O1 fix: every space in the line must be a field separator (immediately followed by a
  // "key=" token) — a raw, un-encoded space inside a value would produce a space NOT
  // followed by "key=", which this must catch.
  const tokens = line.split(' ')
  assert.ok(tokens.length > 1, 'expected multiple space-separated key=value tokens')
  for (const tok of tokens) {
    assert.match(tok, /^[a-z-]+=\S*$/, `token "${tok}" is not a bare key=value pair — a raw space leaked into a value`)
  }
  assert.match(line, /isolation=worktree:C:\/repo\/wt%20a(\s|$)/)
})

test('S13: formatProvenance appends TAIL_ORDER tails (substituted, model-source, journal) then extra keys in insertion order', () => {
  const fields = {
    adapter: 'claude-agent', run: 'r-2', seats: [{ seat: 'planner', model: 'opus' }],
    model: 'opus', isolation: 'worktree:/wt', agents: 1, tokens: 100, duration: 200,
    deferred: 0, inRunEdges: 0, orchestratorTurns: 1,
    journal: '/tmp/j.log',
    modelSource: 'self-report',
    substituted: [{ seat: 'planner', requested: 'opus' }],
    extra: { custom: 'x', another: 'y' },
  }
  const line = formatProvenance(fields)
  const prefix = 'adapter=claude-agent run=r-2 seats=planner:opus model=opus isolation=worktree:/wt agents=1 tokens=100 duration=200 deferred=0 in-run-edges=0 orchestrator-turns=1 '
  assert.ok(line.startsWith(prefix), `expected FIELD_ORDER prefix, got: ${line}`)
  const tail = line.slice(prefix.length)
  const tailKeys = tail.split(' ').map((kv) => kv.split('=')[0])
  assert.deepEqual(tailKeys, ['substituted', 'model-source', 'journal', 'custom', 'another'])
  assert.match(tail, /model-source=self-report/)
  assert.match(tail, /journal=\/tmp\/j\.log/)
  assert.match(tail, /custom=x/)
  assert.match(tail, /another=y/)
})

test('S13 (inferred, symmetry with seats): formatProvenance renders a "substituted" entry as "seat:requested"', () => {
  const fields = {
    adapter: 'claude-agent', run: 'r-3', seats: [{ seat: 'planner', model: 'haiku' }],
    model: 'haiku', isolation: 'worktree:/wt', agents: 1, tokens: 1, duration: 1,
    deferred: 0, inRunEdges: 0, orchestratorTurns: 1,
    substituted: [{ seat: 'planner', requested: 'opus' }],
  }
  const line = formatProvenance(fields)
  assert.match(line, /substituted=planner:opus\b/)
})

// ── parseProvenance ──────────────────────────────────────────────────────────────────────────

test('S13: parseProvenance parses a structured line into fields symmetric with formatProvenance\'s input shape', () => {
  const line = 'adapter=claude-workflow run=r-1 seats=planner:opus,implementer:sonnet model=sonnet isolation=worktree:/wt agents=2 tokens=100 duration=200 deferred=0 in-run-edges=1 orchestrator-turns=3'
  const fields = parseProvenance(line)
  assert.equal(fields.adapter, 'claude-workflow')
  assert.equal(fields.run, 'r-1')
  assert.deepEqual(fields.seats, [{ seat: 'planner', model: 'opus' }, { seat: 'implementer', model: 'sonnet' }])
  assert.equal(fields.model, 'sonnet')
  assert.equal(fields.isolation, 'worktree:/wt')
  assert.equal(fields.agents, 2)
  assert.equal(fields.tokens, 100)
  assert.equal(fields.duration, 200)
  assert.equal(fields.deferred, 0)
  assert.equal(fields.inRunEdges, 1)
  assert.equal(fields.orchestratorTurns, 3)
})

test('S13: parseProvenance keeps "unknown" as a string, does not coerce it to a number', () => {
  const line = 'adapter=claude-workflow run=r-1 seats=planner:opus model=opus isolation=worktree:/wt agents=1 tokens=unknown duration=unknown deferred=0 in-run-edges=0 orchestrator-turns=1'
  const fields = parseProvenance(line)
  assert.equal(fields.tokens, 'unknown')
  assert.equal(fields.duration, 'unknown')
})

test('S13: parseProvenance splits seats on "," then the FIRST ":"', () => {
  const line = 'adapter=claude-workflow run=r-1 seats=planner:opus,implementer:sonnet,reviewer:opus model=opus isolation=worktree:/wt agents=3 tokens=1 duration=1 deferred=0 in-run-edges=0 orchestrator-turns=1'
  const fields = parseProvenance(line)
  assert.deepEqual(fields.seats, [
    { seat: 'planner', model: 'opus' },
    { seat: 'implementer', model: 'sonnet' },
    { seat: 'reviewer', model: 'opus' },
  ])
})

test('S13: parseProvenance places unrecognized keys into extra', () => {
  const line = 'adapter=claude-workflow run=r-1 seats=planner:opus model=opus isolation=worktree:/wt agents=1 tokens=1 duration=1 deferred=0 in-run-edges=0 orchestrator-turns=1 custom=zzz'
  const fields = parseProvenance(line)
  assert.deepEqual(fields.extra, { custom: 'zzz' })
})

test('S13: parseProvenance returns {legacy:true} for prose, empty string, or non-string input', () => {
  assert.deepEqual(parseProvenance('some prose without the marker'), { legacy: true })
  assert.deepEqual(parseProvenance(''), { legacy: true })
  assert.deepEqual(parseProvenance(undefined), { legacy: true })
  assert.deepEqual(parseProvenance(null), { legacy: true })
  assert.deepEqual(parseProvenance(42), { legacy: true })
})

test('S13: parseProvenance only checks the FIRST line — a structured line later in the text does not rescue a non-matching first line', () => {
  const text = [
    'not structured',
    'adapter=claude-workflow run=r-1 seats=planner:opus model=opus isolation=worktree:/wt agents=1 tokens=1 duration=1 deferred=0 in-run-edges=0 orchestrator-turns=1',
  ].join('\n')
  assert.deepEqual(parseProvenance(text), { legacy: true })
})

test('S13: parseProvenance uses only the first line of multi-line text when that line matches', () => {
  const text = [
    'adapter=claude-workflow run=r-1 seats=planner:opus model=opus isolation=worktree:/wt agents=1 tokens=1 duration=1 deferred=0 in-run-edges=0 orchestrator-turns=1',
    'this trailing line is not parsed as structured data',
  ].join('\n')
  const fields = parseProvenance(text)
  assert.equal(fields.run, 'r-1')
})

// ── round-trip ───────────────────────────────────────────────────────────────────────────────

test('S13: formatProvenance(parseProvenance(l)) === l for synthetic structured lines, including one with tails', () => {
  const lines = [
    'adapter=claude-workflow run=r-1 seats=planner:opus model=opus isolation=worktree:/wt agents=1 tokens=1 duration=1 deferred=0 in-run-edges=0 orchestrator-turns=1',
    'adapter=claude-agent run=r-20260928-b2d seats=planner:opus,implementer:sonnet,declarations-extractor:sonnet,test-author:sonnet,reviewer:opus model=sonnet isolation=worktree:.claude/worktrees/feat-b2-front-door agents=5 tokens=412800 duration=1860000 deferred=0 in-run-edges=1 orchestrator-turns=3',
  ]
  for (const l of lines) {
    assert.equal(formatProvenance(parseProvenance(l)), l, `round-trip failed for: ${l}`)
  }
})

// ── Follow-up (reviewer-reproduced blockers B6, O6) ─────────────────────────────────────────────

test('B6: formatProvenance(parseProvenance(l)) === l for a line carrying substituted=, model-source=, journal= tails', () => {
  const line = 'adapter=claude-agent run=r-9 seats=planner:haiku model=haiku isolation=worktree:/wt agents=1 tokens=1 duration=1 deferred=0 in-run-edges=0 orchestrator-turns=1 substituted=planner:opus model-source=self-report journal=/tmp/j.log'
  const fields = parseProvenance(line)
  assert.equal(formatProvenance(fields), line, 'round-trip must be exact for a line with all three tails present')
})

test('B6: parseProvenance(...).substituted[0] has {seat, requested} — the same shape formatProvenance\'s own "substituted" input takes', () => {
  const line = 'adapter=claude-agent run=r-9 seats=planner:haiku model=haiku isolation=worktree:/wt agents=1 tokens=1 duration=1 deferred=0 in-run-edges=0 orchestrator-turns=1 substituted=planner:opus'
  const fields = parseProvenance(line)
  assert.ok(Array.isArray(fields.substituted))
  assert.deepEqual(fields.substituted[0], { seat: 'planner', requested: 'opus' })
})

// ── O6: CRLF tolerance ───────────────────────────────────────────────────────────────────────

test('O6: a CRLF-terminated first line still parses as structured (not {legacy:true})', () => {
  const line = 'adapter=claude-workflow run=r-1 seats=planner:opus model=opus isolation=worktree:/wt agents=1 tokens=1 duration=1 deferred=0 in-run-edges=0 orchestrator-turns=1'
  const text = `${line}\r\nsome trailing prose line`
  const fields = parseProvenance(text)
  assert.notDeepEqual(fields, { legacy: true })
  assert.equal(fields.run, 'r-1')
  assert.equal(formatProvenance(fields), line, 'the parsed fields must format back to the CRLF-stripped line')
})

// ── efforts= tail: the assigned effort per seat, parser round-trip ──────────────────────────────

test('efforts: formatProvenance renders efforts=<seat>:<effort>,... after journal= and parseProvenance reads it back as [{seat, effort}]', () => {
  const line = formatProvenance({
    adapter: 'claude-workflow', run: 'r-1', seats: [{ seat: 'planner', model: 'opus' }, { seat: 'implementer', model: 'sonnet' }],
    model: 'sonnet', isolation: 'worktree:/wt', agents: 2, tokens: 1, duration: 1, deferred: 0, inRunEdges: 0, orchestratorTurns: 1,
    modelSource: 'self-report', journal: '/tmp/j.log', efforts: [{ seat: 'planner', effort: 'high' }, { seat: 'implementer', effort: 'medium' }],
  })
  assert.ok(line.endsWith(' journal=/tmp/j.log efforts=planner:high,implementer:medium'), line)
  assert.match(line, STRUCTURED_RE)
  const fields = parseProvenance(line)
  assert.deepEqual(fields.efforts, [{ seat: 'planner', effort: 'high' }, { seat: 'implementer', effort: 'medium' }])
  assert.equal(formatProvenance(fields), line)
})

test('efforts: effort-source= and effort-substituted= follow efforts= and round-trip through parse/format', () => {
  const line = formatProvenance({
    adapter: 'claude-workflow', run: 'r-1', seats: [{ seat: 'implementer', model: 'sonnet' }], model: 'sonnet', isolation: 'worktree:/wt',
    agents: 1, tokens: 1, duration: 1, deferred: 0, inRunEdges: 0, orchestratorTurns: 1, modelSource: 'meta',
    efforts: [{ seat: 'implementer', effort: 'medium' }], effortSource: 'transcript', effortSubstituted: [{ seat: 'implementer', requested: 'high' }],
  })
  assert.ok(line.endsWith(' efforts=implementer:medium effort-source=transcript effort-substituted=implementer:high'), line)
  const fields = parseProvenance(line)
  assert.equal(fields.effortSource, 'transcript')
  assert.deepEqual(fields.effortSubstituted, [{ seat: 'implementer', requested: 'high' }])
  assert.equal(formatProvenance(fields), line)
})

test('efforts: an absent or empty efforts list renders no efforts= token', () => {
  const base = { adapter: 'claude-agent', run: 'r-1', seats: [{ seat: 'planner', model: 'opus' }], model: 'opus', isolation: 'worktree:/wt', agents: 1, tokens: 1, duration: 1, deferred: 0, inRunEdges: 0, orchestratorTurns: 1 }
  assert.ok(!formatProvenance(base).includes('efforts='))
  assert.ok(!formatProvenance({ ...base, efforts: [] }).includes('efforts='))
})

// ── doc-sync: read the example line from session-retrospective/SKILL.md at test time ───────────

test('S13 (doc-sync): the provenance example line in session-retrospective/references/metrics.md round-trips through parse/format', () => {
  const text = readFileSync(SKILL_PATH, 'utf8')
  const lines = text.split(/\r?\n/)
  const structuredLine = lines.map((l) => l.trim()).find((l) => STRUCTURED_RE.test(l))
  assert.ok(structuredLine, 'expected a structured "adapter=..." provenance example line in references/metrics.md')
  assert.equal(formatProvenance(parseProvenance(structuredLine)), structuredLine)
  // sanity against the frozen B2b Appendix B example content (read live, not hardcoded as the oracle)
  assert.match(structuredLine, /\brun=r-20260928-b2d\b/)
  assert.match(structuredLine, /\bagents=5\b/)
  assert.match(structuredLine, /\borchestrator-turns=3\b/)
})

test('P5 AC4: see:<short> tokens/duration stay strings and round-trip', () => {
  const line = 'adapter=claude-workflow run=r-1 seats=implementer:sonnet model=sonnet isolation=worktree:x agents=1 tokens=see:abcd1234 duration=see:abcd1234 deferred=0 in-run-edges=0 orchestrator-turns=1'
  const f = parseProvenance(line)
  assert.equal(f.tokens, 'see:abcd1234')
  assert.equal(f.duration, 'see:abcd1234')
  assert.equal(formatProvenance(f), line)
})

test('P5 AC5: extra-seats format/parse round-trip; parseProvenance ignores line 2', () => {
  const list = [{ seat: 'reviewer-a1', model: 'opus', tokens: 359000 }, { seat: 'planner-a1', model: 'opus', tokens: 'unknown' }]
  const text = formatExtraSeats(list)
  assert.equal(text, 'extra-seats=reviewer-a1:opus:359000,planner-a1:opus:unknown')
  assert.deepEqual(parseExtraSeats('x\n' + text), list)
  assert.equal(formatExtraSeats([]), '')
  assert.deepEqual(parseExtraSeats('only one line'), [])
  assert.deepEqual(parseExtraSeats(undefined), [])
  const line = 'adapter=claude-workflow run=r-1 seats=implementer:sonnet'
  assert.deepEqual(parseProvenance(line + '\n' + text), parseProvenance(line))
})

// ── S16 (cac1bffa D4): server-run=<uuid> rides in extra, after the tails, parser-tolerated ───────

const SERVER_RUN_UUID = '8f14e45f-ceea-4672-8a3e-5e8f4a9b7c10'

test('S16: formatProvenance with extra {server-run} keeps FIELD_ORDER first and ends with server-run=<uuid>; the line still matches STRUCTURED_RE', () => {
  const fields = {
    adapter: 'claude-workflow', run: 'r-20261016-aa', seats: [{ seat: 'planner', model: 'opus' }],
    model: 'opus', isolation: 'worktree:/wt', agents: 1, tokens: 100, duration: 200,
    deferred: 0, inRunEdges: 0, orchestratorTurns: 1,
    modelSource: 'self-report',
    extra: { 'server-run': SERVER_RUN_UUID },
  }
  const line = formatProvenance(fields)
  assert.ok(line.endsWith(` server-run=${SERVER_RUN_UUID}`), line)
  assert.ok(line.startsWith('adapter=claude-workflow run=r-20261016-aa seats=planner:opus '), 'run=<r-id> stays in its FIELD_ORDER slot')
  assert.equal(STRUCTURED_RE.test(line), true)
  assert.equal(line.split(' ').filter((kv) => kv.startsWith('run=')).length, 1, 'the r-id is the only run= token')
})

test('S16: parseProvenance round-trips server-run into extra and leaves run as the r-id', () => {
  const line = `adapter=claude-agent run=r-20261016-aa seats=planner:opus model=opus isolation=worktree:/wt agents=1 tokens=1 duration=1 deferred=0 in-run-edges=0 orchestrator-turns=1 server-run=${SERVER_RUN_UUID}`
  const fields = parseProvenance(line)
  assert.equal(fields.run, 'r-20261016-aa')
  assert.deepEqual(fields.extra, { 'server-run': SERVER_RUN_UUID })
  assert.equal(formatProvenance(fields), line, 'format(parse(line)) reproduces the line')
})

test('S16: a line without server-run parses to no extra key for it (absent is not empty)', () => {
  const line = 'adapter=claude-workflow run=r-1 seats=planner:opus model=opus isolation=worktree:/wt agents=1 tokens=1 duration=1 deferred=0 in-run-edges=0 orchestrator-turns=1'
  const fields = parseProvenance(line)
  assert.equal(fields.extra === undefined || !('server-run' in fields.extra), true)
})

// ── 4.0.1: meters / seat-meters tails and six-field extra-seats rows ────────────────────────────

test('meters/seat-meters: the tails render after effort-substituted and round-trip', () => {
  const base = { adapter: 'claude-agent', run: 'r-1', seats: [{ seat: 'planner', model: 'opus' }, { seat: 'implementer', model: 'sonnet' }], model: 'sonnet', isolation: 'worktree:/wt', agents: 2, tokens: 17, duration: 'unknown', deferred: 0, inRunEdges: 0, orchestratorTurns: 1 }
  const line = formatProvenance({
    ...base,
    efforts: [{ seat: 'planner', effort: 'high' }],
    meters: { input: 3, cacheWrite: 10, cacheRead: 400, output: 4 },
    seatMeters: [{ seat: 'planner', meters: { input: 1, cacheWrite: 4, cacheRead: 100, output: 2 } }, { seat: 'implementer', meters: { input: 2, cacheWrite: 6, cacheRead: 300, output: 2 } }],
    extra: { 'server-run': SERVER_RUN_UUID },
  })
  assert.ok(line.includes(' efforts=planner:high meters=3/10/400/4 seat-meters=planner:1/4/100/2,implementer:2/6/300/2 server-run='), line)
  const f = parseProvenance(line)
  assert.deepEqual(f.meters, { input: 3, cacheWrite: 10, cacheRead: 400, output: 4 })
  assert.deepEqual(f.seatMeters[1], { seat: 'implementer', meters: { input: 2, cacheWrite: 6, cacheRead: 300, output: 2 } })
  assert.equal(formatProvenance(f), line)
})

test('meters/seat-meters: unknown meters and an unmetered seat round-trip as unknown', () => {
  const line = 'adapter=claude-agent run=r-1 seats=planner:opus,implementer:sonnet model=sonnet isolation=worktree:/wt agents=2 tokens=unknown duration=unknown deferred=0 in-run-edges=0 orchestrator-turns=1 meters=unknown seat-meters=planner:1/2/3/4,implementer:unknown'
  const f = parseProvenance(line)
  assert.equal(f.meters, 'unknown')
  assert.equal(f.seatMeters[1].meters, 'unknown')
  assert.equal(formatProvenance(f), line)
})

test('meters/seat-meters: a line without seats carries neither tail when the fields omit them', () => {
  const line = formatProvenance({ adapter: 'claude-agent', run: 'r-1', seats: [], model: 'unknown', isolation: 'worktree:/wt', agents: 0, tokens: 'unknown', duration: 'unknown', deferred: 0, inRunEdges: 0, orchestratorTurns: 0 })
  assert.ok(!line.includes('meters='))
})

test('extra-seats: a row with meters has six fields and round-trips; a model id with a colon still parses', () => {
  const list = [
    { seat: 'reviewer-a1', model: 'opus', tokens: 14, effort: 'high', cause: 'review-fail', meters: { input: 4, cacheWrite: 6, cacheRead: 90, output: 4 } },
    { seat: 'planner-a1', model: 'claude:x', tokens: 'unknown', effort: 'unknown', cause: 'unknown', meters: { input: 0, cacheWrite: 0, cacheRead: 0, output: 0 } },
  ]
  const text = formatExtraSeats(list)
  assert.equal(text, 'extra-seats=reviewer-a1:opus:14:high:review-fail:4/6/90/4,planner-a1:claude:x:unknown:unknown:unknown:0/0/0/0')
  assert.deepEqual(parseExtraSeats('x\n' + text), list)
})

test('extra-seats: a metered row never drops to five fields; an unmetered row keeps the five- and three-field forms', () => {
  assert.equal(formatExtraSeats([{ seat: 's-a1', model: 'm', tokens: 1, meters: { input: 1, cacheWrite: 0, cacheRead: 0, output: 0 } }]), 'extra-seats=s-a1:m:1:unknown:unknown:1/0/0/0')
  assert.equal(formatExtraSeats([{ seat: 's-a1', model: 'm', tokens: 'unknown', effort: 'high' }]), 'extra-seats=s-a1:m:unknown:high:unknown')
  assert.equal(formatExtraSeats([{ seat: 's-a1', model: 'm' }]), 'extra-seats=s-a1:m:unknown')
  assert.deepEqual(parseExtraSeats('x\nextra-seats=s-a1:m:5:high:cause'), [{ seat: 's-a1', model: 'm', tokens: 5, effort: 'high', cause: 'cause' }])
})

// ---- 0025: review-fail lines -------------------------------------------------------------------

test('0025: formatReviewFail / parseReviewFails round-trip, reason escaped and last, no fix seat as none', () => {
  const rows = [
    { cycle: 1, cls: 'mechanical', ruledBy: 'orchestrator', fixSeats: ['implementer-a1'], run: 'r-1', reason: 'B1 pins its fix' },
    { cycle: 2, cls: 'ruling-needed', ruledBy: 'planner', fixSeats: ['planner-a2', 'implementer-a2'], run: 'r-1', reason: 'B2 = scope, changes AC 3' },
    { cycle: 3, cls: 'ruling-needed', ruledBy: 'orchestrator', fixSeats: [], run: 'r-1', reason: '' },
  ]
  const lines = rows.map(formatReviewFail)
  assert.equal(lines[0], 'review-fail=A1 class=mechanical ruled-by=orchestrator fix-seats=implementer-a1 run=r-1 reason=B1%20pins%20its%20fix')
  assert.equal(lines[2], 'review-fail=A3 class=ruling-needed ruled-by=orchestrator fix-seats=none run=r-1 reason=')
  for (const l of lines) assert.match(l, REVIEW_FAIL_RE)
  const nl = String.fromCharCode(10)
  const text = ['adapter=claude-workflow run=r-1 seats=implementer:sonnet', 'extra-seats=implementer-a1:sonnet:unknown', ...lines, 'prose after'].join(nl)
  assert.deepEqual(parseReviewFails(text), rows)
  // A multi-line reason is collapsed to one line; the grammar line and the extra-seats rows ignore review-fail lines.
  assert.equal(formatReviewFail({ ...rows[0], reason: 'a' + nl + '  b' }).endsWith('reason=a%20b'), true)
  assert.deepEqual(parseExtraSeats(text).map((r) => r.seat), ['implementer-a1'])
  assert.equal(parseProvenance(text).adapter, 'claude-workflow')
  assert.deepEqual(parseReviewFails('no lines here'), [])
  assert.deepEqual(parseReviewFails(undefined), [])
  assert.deepEqual(REVIEW_FAIL_CLASSES, ['mechanical', 'ruling-needed'])
})

test('0025 (doc-sync): the review-fail example in session-retrospective/references/metrics.md parses and formats back unchanged', () => {
  const line = readFileSync(SKILL_PATH, 'utf8').split(/\r?\n/).map((l) => l.trim()).find((l) => REVIEW_FAIL_RE.test(l))
  assert.ok(line, 'expected a review-fail example line in references/metrics.md')
  const [row] = parseReviewFails(line)
  assert.equal(formatReviewFail(row), line)
})
