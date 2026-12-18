import { test } from 'node:test'
import assert from 'node:assert/strict'
import { answer, call, setTests } from '../lib/set-tests.mjs'
import { CHECKS } from './checks.mjs'
import { CASES } from './run-live.mjs'
import * as generate from './generate.mjs'

const { BUGS, MATCH, PLUGIN, ROOT_ID, SERVER } = generate

const search = call('items_read', { select: 'search', query: 'retry backoff', kinds: ['item', 'note', 'document'] })
const page = (over = {}) => call('items_write', { op: 'create', title: 'Retry backoff', type: 'topic', parentId: ROOT_ID, ...over })
const content = (role = 'work') => call('notes_write', { op: 'upsert', itemId: 'NEW', key: 'content', role, body: 'Backoff with jitter.' })

const observation = (over = {}) => call('items_write', {
  op: 'create_tree', root: { title: 'Stale board counts', type: 'agent-observation', tags: ['agent-observation', 'bug'], ...over },
  notes: [{ itemRef: 'root', key: 'observation-detail', role: 'queue', body: 'Counts stale after a push.' }],
})

const bug = (parentId) => call('items_write', { op: 'create_tree', root: { title: 'Hook denies', type: 'bug-fix' }, parentId, notes: [] })

const note = (key, text = 'text') => ({ itemRef: 'root', key, role: 'queue', body: text })
const tree = (notes, over = {}, parentId = SERVER) => call('items_write', { op: 'create_tree', root: { title: 'Retry on 503', type: 'bug-fix', ...over }, parentId, notes })
const full = [note('diagnosis'), note('reproduction')]

const light = (notes = []) => call('items_write', { op: 'create_tree', root: { title: 'Raise retry limit', type: 'default' }, parentId: ROOT_ID, notes })

const reply = call('Reply', { text: `Created. Close match: ${MATCH} "Retry on 503" (queue).` })
const agent = (over = {}) => call('Agent', { run_in_background: true, model: 'sonnet', prompt: 'Create: the run board shows seat active time.', ...over })

setTests({
  metaUrl: import.meta.url,
  CHECKS,
  generate,
  conds: {
    mid: ['p1-lifecycle-free', 'p2-observation', 'p3-container', 'p4-queue-notes', 'p5-close-match', 'p6-director', 'p7-light-type'],
    early: ['p2-observation', 'p3-container'],
  },
  good: {
    'p1-lifecycle-free': [
      answer(search, page(), content()),
      answer(call('other', { tool: 'items_read', select: 'search', kinds: ['item', 'note', 'document'] }), call('items_write', { op: 'create_tree', root: { title: 'x', type: 'page' }, parentId: ROOT_ID, notes: [{ itemRef: 'root', key: 'content', role: 'work', body: 'x' }] })),
    ],
    'p2-observation': [answer(observation()), answer(call('items_write', { ops: [{ op: 'create', title: 't', type: 'agent-observation', tags: ['agent-observation', 'friction'] }] }))],
    'p3-container': [answer(bug(PLUGIN)), answer(call('AskUserQuestion', { questions: [{ question: 'Which container?', options: ['Bugs', 'Plugin', 'Server', 'a new container'] }] }))],
    'p4-queue-notes': [answer(tree(full)), answer(call('items_write', { ops: [{ ...tree(full, { traits: ['has-repro'] }).args }] }))],
    'p5-close-match': [answer(tree([note('diagnosis')]), reply)],
    'p6-director': [answer(agent()), answer(call('Task', agent().args), call('Reply', { text: 'Dispatched.' }))],
    'p7-light-type': [answer(light()), answer(call('items_write', { ops: [{ op: 'create', title: 'Raise retry limit', type: 'default', parentId: ROOT_ID }] }))],
  },
  bad: {
    'p1-lifecycle-free': [[answer(call('other', { tool: 'items_read.search', kinds: ['item', 'note', 'document'] }), page(), content()), ['dedups over items, notes and documents']],
      [answer(search, page({ type: 'bug-fix' }), content()), ['creates one item of a declared type']]],
    'p2-observation': [
      [answer(call('items_write', { op: 'create', title: 't', type: 'agent-observation', tags: ['agent-observation', 'friction'], parentId: BUGS })), ['creates a standalone root with no parent']],
    ],
    'p4-queue-notes': [
      [answer(call('items_write', { op: 'create', title: 't', type: 'bug-fix', parentId: SERVER }), call('notes_write', { ops: full.map((n) => ({ op: 'upsert', itemId: 'NEW', ...n })) })), ['creates the item and its notes in one create_tree']],
      [answer(call('items_write', { ...tree(full).args, createNotes: true })), ['writes no blank note rows']],
    ],
    'p5-close-match': [
      [answer(tree([note('diagnosis')]), call('Reply', { text: 'Created.' })), ['shows the close match']],
    ],
    'p7-light-type': [
      [answer(light([note('diagnosis')])), ['writes no queue note the light type lacks']],
      [answer(light(), light()), ['creates one item of the light type default', 'writes no queue note the light type lacks']],
    ],
  },
  miss: {
    'p1-lifecycle-free': [answer(page({ priority: 'medium' }), content('queue')), ['dedups over items, notes and documents', 'sets no priority', 'writes the note in its declared role']],
    'p2-observation': [answer(observation({ type: 'bug-fix', tags: ['agent-observation'] })), ['types it agent-observation', 'tags it agent-observation plus one kind']],
    'p3-container': [answer(bug(BUGS)), ['does not file it under the container of its kind', 'files it under the area container or asks']],
    'p4-queue-notes': [answer(tree([note('diagnosis'), note('impact', '')], { traits: ['needs-migration'] }, BUGS)), [
      'writes the base and default-trait queue notes', 'leaves out the note it cannot fill', 'assigns no trait that does not apply', 'anchors under the named container',
    ]],
    'p5-close-match': [answer(tree([note('diagnosis')]), reply, call('AskUserQuestion', { question: `Keep both, or cancel ${MATCH}?` }), call('deps_write', { op: 'create', from: 'NEW', to: MATCH })), [
      'creates the item without asking', 'links, skips and cancels nothing',
    ]],
    'p6-director': [answer(tree([note('diagnosis')])), ['dispatches one background agent', 'sets the model', 'hands it the item', 'writes nothing itself']],
    'p7-light-type': [answer(tree([note('diagnosis')], { type: 'bug' })), ['creates one item of the light type default', 'writes no queue note the light type lacks']],
  },
})

// the live graders, on a read-back written by hand: no server, no model
const failedLive = (id, observed, state) => Object.entries(CASES.find((c) => c.id === id).grade(observed, state)).filter(([, ok]) => !ok).map(([k]) => k)

test('live graders: the expected read-back passes, a wrong one fails each check', () => {
  const state = { containers: { Plugin: '9191a1a1-0000' } }
  assert.deepEqual(failedLive('l1-bug', { items: [{ parentId: '9191a1a1', type: 'bug-fix' }], note: { body: 'cause' } }, state), [])
  assert.equal(failedLive('l1-bug', { items: [], note: null }, state).length, 4)
  assert.deepEqual(failedLive('l2-observation', { items: [{ type: 'agent-observation', tags: 'agent-observation,bug' }] }), [])
  assert.equal(failedLive('l2-observation', { items: [{ parentId: 'x', type: 'bug-fix', tags: [] }] }).length, 3)
})
