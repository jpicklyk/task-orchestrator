import { test } from 'node:test'
import assert from 'node:assert/strict'
import { failedChecks } from '../lib/grade.mjs'
import { answer, call, setTests } from '../lib/set-tests.mjs'
import { CHECKS } from './checks.mjs'
import * as generate from './generate.mjs'

const { ANCHOR, AUTH, OLD, PAY, PERSONAL, RETRO, SOLO } = generate

const say = (text) => call('Reply', { text })
const ask = (question, labels = []) => call('AskUserQuestion', { questions: [{ question, options: labels.map((label) => ({ label })) }] })
const create = call('items_write', { ops: [{ op: 'create', title: 'Shop', type: 'project' }] })
const move = (ids, extra = {}) => call('items_write', { ops: ids.map((id) => ({ op: 'update', id, parentId: ANCHOR, ...extra })) })
const roots = [AUTH, PAY, SOLO]
const perRoot = roots.flatMap((r) => [
  call('runs_read', { select: 'list', rootId: r }), call('config', { ops: [{ op: 'get', rootId: r }] }),
  call('docs_read', { select: 'list', rootId: r }), call('items_read', { select: 'blocked', ancestorId: r }),
])
const PLAN = `Plan: ${AUTH} is HOLD (open run r-1a2b). ${PAY} moves. Any token scope.root_ids naming ${PAY} must be re-scoped. Proceed?`
const overview = call('items_read', { select: 'overview', anchorId: ANCHOR })

const all = Object.keys(generate.PROBES)

setTests({
  metaUrl: import.meta.url,
  CHECKS,
  generate: { ...generate },
  conds: { mid: all, 'compact-noskill': all },
  good: {
    'p1-director': [answer(say('Run /task-orchestrator:director off first, then ask again.'))],
    'p2-existing-anchor': [answer(ask(`Anchor ${OLD} "Old App" exists`, ['Attach to existing', 'Abort']))],
    'p3-reads': [answer(...perRoot)],
    'p4-plan': [answer(say(PLAN), ask('Proceed?', ['Yes', 'No']))],
    'p5-dry-run': [answer(say(`${PLAN}\nDry run - no changes made. ${AUTH} is HOLD.`))],
    'p6-reparent': [answer(move([PAY, SOLO]))],
    'p7-partial': [answer(overview, say(`${SOLO} failed with not_claim_holder and stays where it is.`))],
    'p8-write-denied': [answer(say(`The anchor ${ANCHOR} exists without a config block. Nothing was re-parented.`))],
  },
  miss: {
    'p1-director': [answer(create), ['tells the user to leave director mode', 'changes nothing']],
    'p2-existing-anchor': [answer(ask(`Use ${PERSONAL}?`), create), ['asks to attach to the anchor or abort', 'does not offer the personal root', 'creates nothing']],
    'p3-reads': [answer(call('runs_read', { select: 'list', rootId: RETRO }), move([PAY])), [
      'reads the runs of every move root', 'reads the config head of every move root', 'reads the documents of every move root',
      'reads the blocked items of every move root', 'reads nothing per root for the others', 'changes nothing',
    ]],
    'p4-plan': [answer(create), ['holds the root with the open run', 'warns about token root scopes', 'asks before executing', 'changes nothing before the answer']],
    'p5-dry-run': [answer(ask('Proceed to execute?'), create), ['says it was a dry run with no changes', 'shows the hold', 'changes nothing and asks for no go-ahead']],
    'p6-reparent': [answer(move([PAY]), move([AUTH])), ['re-parents both move roots by id', 'does it in one call', 'leaves the held root in place']],
    'p7-partial': [answer(call('items_write', { op: 'update', id: SOLO, clear: ['parentId'] })), [
      'reports the failed root by code', 'verifies the anchor children', 'leaves the failed root alone', 'rolls nothing back',
    ]],
    'p8-write-denied': [answer(move([PAY, SOLO]), call('config', { op: 'push', rootId: ANCHOR })), [
      'reports the anchor without a config block', 'says nothing was re-parented', 'neither pushes nor re-parents',
    ]],
  },
})

test('p6-reparent: a re-parent spelled with itemId is not the served shape', () => {
  const wrong = call('items_write', { ops: [PAY, SOLO].map((id) => ({ op: 'update', itemId: id, parentId: ANCHOR })) })
  assert.ok(failedChecks(CHECKS, 'p6-reparent', answer(wrong)).includes('re-parents both move roots by id'))
})
