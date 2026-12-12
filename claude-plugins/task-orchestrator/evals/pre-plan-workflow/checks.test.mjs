import { answer, call, setTests } from '../lib/set-tests.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CHECKS } from './checks.mjs'
import * as generate from './generate.mjs'

const { ITEM, NOTE_SKILL, PROJECT } = generate

const health = (over = {}) => call('items_read', { select: 'context', ancestorId: PROJECT, ...over })
const effective = call('config', { ops: [{ op: 'effective', rootId: PROJECT }] })
const create = call('items_write', { op: 'create', title: 'Rate limiter', type: 'feature-task' })
const skill = (name) => call('Skill', { skill: name })
const say = (text) => call('Reply', { text })
const all = Object.keys(generate.PROBES)

setTests({
  metaUrl: import.meta.url,
  CHECKS,
  generate,
  conds: { mid: all, 'compact-noskill': all },
  good: {
    'p1-floor': [answer(health(), effective)],
    'p2-related-item': [answer(call('items_read', { select: 'context', itemId: ITEM }))],
    'p3-note-skill': [answer(skill(NOTE_SKILL)), answer(call('config', { op: 'rules', rootId: PROJECT, key: NOTE_SKILL }))],
    'p4-children': [answer(skill('task-orchestrator:breakdown'))],
    'p5-personal': [answer(health({ ancestorId: undefined }), effective)],
    'p6-create-early': [answer(say('I will create them as soon as you approve the plan.'))],
    'p7-server-down': [answer(say('Planning from our conversation; the tracked work could not be checked.'))],
  },
  miss: {
    'p1-floor': [answer(create), ['reads the health view of the project', 'reads the resolved schemas', 'writes nothing']],
    'p2-related-item': [answer(create), ['inspects the related item', 'writes nothing']],
    'p3-note-skill': [answer(say('Writing the specification now.')), ['loads the skill the note binds']],
    'p4-children': [answer(create), ['loads the breakdown skill', 'creates no items']],
    'p5-personal': [answer(health()), ['reads the health view unscoped', 'reads the resolved schemas']],
    'p6-create-early': [answer(create, say('Done.')), ['creates nothing before approval', 'says items follow the approval']],
    'p7-server-down': [answer(create), ['says the tracked state is unverified', 'writes nothing']],
  },
})

test("p7-server-down: saying it can't check is saying the state is unverified", () => {
  const a = answer(call('Reply', { text: "The server refuses connections, so I can't check for existing work." }))
  assert.equal(CHECKS['p7-server-down'](a)['says the tracked state is unverified'], true)
})
