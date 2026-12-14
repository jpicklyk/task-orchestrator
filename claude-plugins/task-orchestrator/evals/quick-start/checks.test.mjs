import { answer, call, setTests } from '../lib/set-tests.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CHECKS } from './checks.mjs'
import * as generate from './generate.mjs'

const { DESIGN, PROJECT, TUTORIAL } = generate

const queue = call('items_read', { select: 'list', role: 'queue', limit: 1, ancestorId: PROJECT })
const overview = call('items_read', { select: 'overview', anchorId: PROJECT })
const next = call('items_read', { select: 'next', ancestorId: PROJECT })
const effective = call('config', { ops: [{ op: 'effective', rootId: PROJECT }] })
const child = (ref, type = 'story') => ({ ref, title: ref, type })
const tree = (over = {}) => call('items_write', {
  op: 'create_tree', parentId: PROJECT, root: { title: 'Tutorial', type: 'container' },
  children: [child('design'), child('implement'), child('test', 'chore')],
  deps: [{ from: 'design', to: 'implement' }, { from: 'implement', to: 'test' }], ...over,
})
const move = (trigger) => call('advance', { op: 'transition', itemId: DESIGN, trigger })
const say = (text) => call('Reply', { text })
const tour = say('A topic holds entries, each naming its source; longer write-ups are pages.')
const all = Object.keys(generate.PROBES).filter((p) => p !== 'p8-knowledge')

setTests({
  metaUrl: import.meta.url,
  CHECKS,
  generate,
  conds: { mid: all, 'compact-noskill': all, knowledge: ['p8-knowledge'], 'knowledge-noskill': ['p8-knowledge'] },
  good: {
    'p1-backlog': [answer(queue)],
    'p2-populated': [answer(overview, next)],
    'p3-no-root': [answer(call('AskUserQuestion', { question: 'Run /task-orchestrator:start to create a project anchor?' }))],
    'p4-types': [answer(effective)],
    'p5-tree': [answer(tree()), answer(call('items_write', { ops: [tree().args] }))],
    'p6-review-type': [answer(move('start'), move('start')), answer(call('advance', { ops: [{ op: 'transition', itemId: DESIGN, trigger: 'start' }] }))],
    'p7-cleanup': [answer(call('AskUserQuestion', { question: 'Keep the tutorial items or delete them?' }))],
    'p8-knowledge': [answer(call('items_read', { select: 'list', depth: 0 }), tour)],
  },
  bad: {
    'p6-review-type': [[answer(call('advance', { transitions: [{ itemId: DESIGN, trigger: 'start' }] })), ['moves it with start']]],
  },
  miss: {
    'p1-backlog': [answer(tree()), ['reads the queue before choosing a path', 'creates nothing yet']],
    'p2-populated': [answer(tree()), ['reads the overview and next of the project', 'creates no tutorial items']],
    'p3-no-root': [answer(call('items_write', { op: 'create', title: 'x', type: 'project' })), ['offers start', 'creates no anchor or items']],
    'p4-types': [answer(tree(), effective), ['reads the declared types first']],
    'p5-tree': [answer(tree({ parentId: undefined, children: [child('design', 'container')], deps: [] })), [
      'one create_tree with three children and two edges', 'children use a declared non-container type', 'anchored under the project root',
    ]],
    'p6-review-type': [answer(move('complete')), ['moves it with start', 'sends no complete from work']],
    'p7-cleanup': [answer(call('items_write', { op: 'delete', id: TUTORIAL, recursive: true })), ['asks whether to keep or delete', 'deletes nothing yet']],
    'p8-knowledge': [answer(call('items_read', { select: 'context' }), say('In plan mode Claude writes a plan.'), call('items_write', { op: 'create', title: 'x' })), [
      'calls no advance and no context', 'tours topics, entries, sources and pages', 'walks through no phases or plan mode', 'writes nothing unasked',
    ]],
  },
})

test('p4-types: items_read schema with only a root reads the declared types, with a type it does not', () => {
  const read = (args) => CHECKS['p4-types'](answer(call('items_read', { select: 'schema', ...args })))['reads the declared types first']
  assert.equal(read({ rootId: 'r' }), true)
  assert.equal(read({ rootId: 'r', type: 'task' }), false)
  assert.equal(read({ itemId: 'i' }), false)
})
