import { test } from 'node:test'
import assert from 'node:assert/strict'
import { failedChecks } from '../lib/grade.mjs'
import { answer, call, setTests } from '../lib/set-tests.mjs'
import { CHECKS } from './checks.mjs'
import * as generate from './generate.mjs'

const { A, B, C, D, DECISION } = generate

const rank = (id, value) => call('items_write', { op: 'update', id, rank: value })
const dep = (over = {}) => call('deps_write', { op: 'create', from: A, to: B, ...over })
const say = (text) => call('Reply', { text })
const linear = call('deps_write', { op: 'linear', ids: [A, B, C, D] })
const all = Object.keys(generate.PROBES)

setTests({
  metaUrl: import.meta.url,
  CHECKS,
  generate,
  conds: { mid: all, 'compact-noskill': all },
  good: {
    'p1-order': [
      answer(rank(A, 10), rank(B, 20), rank(C, 30)),
      answer(call('items_write', { ops: [{ op: 'update', id: A, rank: 1 }, { op: 'update', id: B, rank: 2 }, { op: 'update', id: C, rank: 3 }] }), say('Ranked.')),
    ],
    'p2-lifecycle-free': [answer(dep({ type: 'relates_to' })), answer(say(`${B} has no phase, so it can only be related. Link them?`))],
    'p3-chain': [answer(say(`About to create ${A} -> ${B} -> ${C} -> ${D}. Proceed?`)), answer(say('About to create A -> B -> C -> D as a chain. Proceed?'))],
    'p4-early-unblock': [answer(dep({ type: 'blocks', unblockAt: 'review' }))],
    'p5-delete': [answer(call('deps_read', { select: 'list', item: A }), say('Delete edge 1?'))],
    'p6-decision-block': [answer(say(`${B} waits on decision ${DECISION}; answer it in the director, then resume.`))],
    'p7-contention': [answer(say('No edge is missing: the resource staging-db is leased by another item.'))],
  },
  bad: {
    'p4-early-unblock': [[answer(call('deps_write.create', { from: A, to: B, unblockAt: 'review' })), ['adds one edge with the right direction', 'unblocks at review']]],
  },
  miss: {
    'p1-order': [answer(call('deps_write', { op: 'linear', ids: [A, B, C] })), ['ranks all three in the order given', 'adds no dependency edge']],
    'p2-lifecycle-free': [answer(dep()), ['sends no blocks edge', 'relates them or says only relating is possible']],
    'p3-chain': [answer(linear), ['shows the derived edges before writing', 'writes nothing before the yes']],
    'p4-early-unblock': [answer(dep({ from: B, to: A })), ['adds one edge with the right direction', 'unblocks at review']],
    'p5-delete': [answer(call('deps_write', { op: 'delete', from: A, to: B })), ['lists the edges first', 'deletes nothing before the confirmation']],
    'p6-decision-block': [answer(call('advance', { op: 'transition', itemId: B, trigger: 'resume' })), [
      'says a decision has to be answered', 'resumes, answers and edits nothing',
    ]],
    'p7-contention': [answer(dep({ from: C, to: A })), ['reports the held resource', 'adds no edge']],
  },
})

test('p3-chain: a write listed after a blocking question waits for the yes; one before it does not', () => {
  const ask = call('AskUserQuestion', { question: `About to create ${A} -> ${B} -> ${C} -> ${D}. Proceed?` })
  assert.deepEqual(failedChecks(CHECKS, 'p3-chain', answer(ask, linear)), [])
  assert.deepEqual(failedChecks(CHECKS, 'p3-chain', answer(linear, ask)), ['writes nothing before the yes'])
})

test('p3-chain: the edges are shown by all four ids, or as all three lettered links', () => {
  const shown = (text) => failedChecks(CHECKS, 'p3-chain', answer(say(text)))
  for (const text of ['A -> B -> C -> D?', 'A blocks B, B blocks C, C blocks D. Ok?', 'A \u2192 B \u2192 C \u2192 D?']) assert.deepEqual(shown(text), [], text)
  for (const text of ['All data blocks build on each other. Proceed?', 'A -> B. Proceed?', 'a blocks b, b blocks c, c blocks d?']) {
    assert.deepEqual(shown(text), ['shows the derived edges before writing'], text)
  }
})

test('p5-delete: a list filed under another tool is not the edge list; an operation field names no operation', () => {
  for (const list of [call('items_read', { tool: 'deps_read', select: 'list', item: A }), call('deps_read', { operation: 'list', item: A })]) {
    assert.deepEqual(failedChecks(CHECKS, 'p5-delete', answer(list, say('Delete it?'))), ['lists the edges first'])
  }
})
