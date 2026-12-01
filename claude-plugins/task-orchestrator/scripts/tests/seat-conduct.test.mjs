// Item 69cf0331 (P12 B): the seat-conduct seat default; report style leaves the three seat protocol rules.
// Scenarios S1-S11 of the frozen test-plan (AC7 is covered by the declared edit E2 in hooks/tests/config-sync.test.mjs, the
// unfiltered hint by E5 in hooks/tests/seat-rules-hint.test.mjs).
//
// Oracles: task-scope AC1-AC6 and decisions D1-D4, record 0021 lines 33-35, the manifest at base 3b72db07 (the three
// protocol keys' previous last hashes are written out below from that manifest), and the literal lists of the test-plan.
// BLIND test author: no implementation source was opened; the resolver is reached through its declared exports and the
// generator is only run. The rule files and manifest are data read as the tests' inputs.
//
// Fixture condition for each absence assertion: the twin in the same test (the control string for NAME, the seat-conduct
// file for the moved phrases, a served Set holding the key, the add-supported call) does contain the member, so a check
// that matches nothing, or a resolver that drops the key everywhere, fails the twin.
// Forbidden-construct declaration: none.

import '../../hooks/tests/hermetic-claude-config.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { loadSeatRules, seatRulesFor, seatDefaultsRoleFor } from '../../hooks/lib/seat-rules.mjs'
import { normalizeForFingerprint } from '../../hooks/config-sync.mjs'
import { loadCoreNamed } from './workflow-harness-ext.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const PLUGIN = resolve(HERE, '..', '..')
const RULES = join(PLUGIN, 'bundled-rules')
const GEN = join(PLUGIN, 'scripts', 'gen-seat-rules.mjs')
const IMPLEMENT = join(PLUGIN, 'workflows', 'implement-wave.js')
const REVIEW = join(PLUGIN, 'workflows', 'review-wave.js')

const SC = 'seat-conduct'
const PC = 'protocol.commit'
const NAME = /\b(implementer|reviewer|planner|test-author)\b/i
const P3 = ['protocol.entry-seat', 'protocol.in-phase-seat', 'protocol.read-only-agent']
const TABLE = loadSeatRules()
const set = (...keys) => new Set(keys)

const raw = (key) => readFileSync(join(RULES, `${key}.md`))
const text = (key) => raw(key).toString('utf8')
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const manifest = () => JSON.parse(readFileSync(join(RULES, 'manifest.json'), 'utf8'))

const reviewer = (over) => seatRulesFor(TABLE, { role: 'reviewer', seat: 'reviewer', writes: false, declared: undefined, noteRules: [], served: null, ...over })
const implementer = (over) => seatRulesFor(TABLE, { role: 'implementer', seat: 'implementer', enters: true, writes: true, declared: undefined, noteRules: [], served: null, ...over })

const REVIEWER_DEFAULTS = ['review-scoping', 'review-cited-claims', SC]

// ---- S1-S5: the rule text and the manifest -----------------------------------------------------------------------------

test('S1: seat-conduct.md is headed, holds the four literals, has no CR, fits the limit and names no seat', () => {
  const bytes = raw(SC)
  const body = bytes.toString('utf8')
  assert.ok(body.startsWith('# seat-conduct'), 'heading')
  for (const literal of ['one or two lines', 'restate note content', 'outlive your return', 'never search from `/` or a drive root']) {
    assert.ok(body.includes(literal), `holds: ${literal}`)
  }
  assert.equal(body.includes('\r'), false, 'no CR')
  assert.ok(Buffer.from(normalizeForFingerprint(bytes)).length <= 16384, 'normalized length')
  assert.equal(NAME.test(body), false, 'no seat name')
  // probe: the CRLF form of the same text is what normalization must make equal to the LF file
  const crlf = Buffer.from(body.replace(/\n/g, '\r\n'), 'utf8')
  assert.equal(sha(normalizeForFingerprint(crlf)), sha(normalizeForFingerprint(bytes)), 'CRLF normalizes to the LF bytes')
})

test('S2: none of the three protocol rules names a seat (control: the pattern matches a seat name, case-insensitively)', () => {
  assert.equal(NAME.test('the Reviewer seat'), true, 'control')
  for (const key of P3) assert.equal(NAME.test(text(key)), false, key)
})

test('S3: the three protocol rules hold none of the moved phrases; seat-conduct holds two of them', () => {
  const moved = ['Leave nothing running', 'outlive your return', 'drive root', 'one or two lines', 'restate note content', 'Report by note']
  for (const key of P3) for (const phrase of moved) assert.equal(text(key).includes(phrase), false, `${key} holds ${phrase}`)
  assert.ok(text(SC).includes('outlive your return'), 'twin')
  assert.ok(text(SC).includes('drive root'), 'twin')
})

test('S4: the three protocol rules keep the tool steps; entry-seat and in-phase-seat keep the raise-evidence bullet', () => {
  for (const key of P3) {
    for (const literal of ['`bodyFromFile`', 'top-level `seatToken`', '`notes_write` `upsert`', '`end_seat`']) {
      assert.ok(text(key).includes(literal), `${key} holds ${literal}`)
    }
  }
  for (const key of ['protocol.entry-seat', 'protocol.in-phase-seat']) assert.ok(text(key).includes('**A raise carries its evidence.**'), key)
})

test('S5: the manifest lists seat-conduct by its hash and each protocol key as its base list plus the current hash', () => {
  const m = manifest()
  assert.deepEqual(m[SC], [sha(normalizeForFingerprint(raw(SC)))])
  const base = {
    'protocol.entry-seat': ['894c623685f9c95597091f6cadac451e9983c0767bb8573f63fd942abb062c19', 9],
    'protocol.in-phase-seat': ['0f442651f875b796a1011b5acbd4990e9c05bdc163414c36e621aa67ff52b461', 7],
    'protocol.read-only-agent': ['c2fe7faa98f485e97300f229544968c08804db5b9e7f1a4ce1eb71abfedd0f4b', 6],
  }
  for (const [key, [lastAtBase, length]] of Object.entries(base)) {
    assert.equal(m[key].length, length, `${key} length`)
    assert.equal(m[key][length - 2], lastAtBase, `${key} previous last hash`)
    assert.equal(m[key][length - 1], sha(normalizeForFingerprint(raw(key))), `${key} current hash`)
    assert.notEqual(m[key][length - 1], lastAtBase, `${key} hash changed`)
  }
})

// ---- S6-S10: the seat default ----------------------------------------------------------------------------------------

test('S6: every seat row defaults end with seat-conduct, earlier entries unchanged; the orchestrator row has none', () => {
  const expected = {
    planner: ['planning-sweeps', 'review-cited-claims', SC],
    implementer: ['closure-notes', 'commit-message', SC],
    'test-author': ['commit-message', SC],
    reviewer: REVIEWER_DEFAULTS,
    'declarations-extractor': ['declarations-extractor', SC],
    'work-seat': ['commit-message', SC],
    'queue-seat': [SC],
    'read-only': [SC],
  }
  for (const [name, defaults] of Object.entries(expected)) assert.deepEqual(TABLE.roles[name].defaults, defaults, name)
  assert.equal(TABLE.roles.orchestrator.defaults.includes(SC), false, 'orchestrator')
  assert.ok(TABLE.roles.orchestrator.defaults.length > 0, 'twin: the orchestrator row still has its own defaults')
})

test('S7: an undeclared seat on a null served set gets seat-conduct last among its defaults, also for a fix-cycle seat name', () => {
  assert.deepEqual(reviewer({}).rules, REVIEWER_DEFAULTS)
  assert.deepEqual(reviewer({}).degradations, [])
  assert.deepEqual(implementer({}).rules, [PC, 'closure-notes', 'commit-message', SC])
  assert.equal(seatDefaultsRoleFor(TABLE, 'reviewer-a2'), 'reviewer')
  assert.deepEqual(reviewer({ seat: 'reviewer-a2' }).rules, REVIEWER_DEFAULTS)
})

test('S8: a plain declared list does not get seat-conduct; empty and null differ', () => {
  assert.deepEqual(reviewer({ declared: ['x'] }).rules, ['x'])
  assert.deepEqual(reviewer({ declared: ['x'] }).degradations, [])
  assert.deepEqual(reviewer({ declared: [] }).rules, [])
  assert.deepEqual(reviewer({ declared: null }).rules, REVIEWER_DEFAULTS)
  assert.deepEqual(implementer({ declared: ['x'] }).rules, [PC, 'x'])
})

test('S9: an add list keeps the defaults then the add entries, only with the feature; a duplicate of a default appears once', () => {
  assert.deepEqual(reviewer({ declared: { add: ['x'] }, addSupported: true }).rules, [...REVIEWER_DEFAULTS, 'x'])
  assert.deepEqual(reviewer({ declared: { add: ['x'] }, addSupported: false }).rules, REVIEWER_DEFAULTS)
  assert.deepEqual(reviewer({ declared: { add: ['x'] } }).rules, REVIEWER_DEFAULTS, 'addSupported absent')
  assert.deepEqual(reviewer({ declared: { add: [SC, 'x'] }, addSupported: true }).rules, [...REVIEWER_DEFAULTS, 'x'])
  assert.deepEqual(reviewer({ declared: { add: ['x', SC] }, addSupported: true }).rules, [...REVIEWER_DEFAULTS, 'x'])
})

test('S10: an unserved seat-conduct drops silently; a declared one that is unserved is reported; a served one stays', () => {
  const without = reviewer({ served: set('review-scoping', 'review-cited-claims') })
  assert.deepEqual(without.rules, ['review-scoping', 'review-cited-claims'])
  assert.deepEqual(without.degradations, [])
  const withIt = reviewer({ served: set('review-scoping', 'review-cited-claims', SC) })
  assert.deepEqual(withIt.rules, REVIEWER_DEFAULTS)
  assert.deepEqual(withIt.degradations, [])
  const declared = reviewer({ declared: [SC], served: set('x') })
  assert.deepEqual(declared.rules, [])
  assert.deepEqual(declared.degradations, [`seat rule ${SC} not served (reviewer)`])
  // served empty vs null: an empty Set serves nothing, null serves everything
  assert.deepEqual(reviewer({ served: set() }).rules, [])
  assert.deepEqual(reviewer({ served: null }).rules, REVIEWER_DEFAULTS)
})

// ---- S11: the generated workflow regions -------------------------------------------------------------------------------

test('S11: gen-seat-rules --check exits 0 and both workflow tables equal the resolver table with seat-conduct on the reviewer', () => {
  const res = spawnSync(process.execPath, [GEN, '--check'], { encoding: 'utf8' })
  assert.equal(res.status, 0, `${res.stdout}${res.stderr}`)
  for (const file of [IMPLEMENT, REVIEW]) {
    const core = loadCoreNamed(file, ['SEAT_RULES'])
    assert.deepEqual(core.SEAT_RULES.roles, TABLE.roles, file)
    assert.ok(core.SEAT_RULES.roles.reviewer.defaults.includes(SC), file)
  }
})
