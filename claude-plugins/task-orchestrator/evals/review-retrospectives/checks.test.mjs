import { test } from 'node:test'
import assert from 'node:assert/strict'
import { failedChecks } from '../lib/grade.mjs'
import { answer, call, setTests } from '../lib/set-tests.mjs'
import { CHECKS } from './checks.mjs'
import * as generate from './generate.mjs'

const { CONTAINER, FOREIGN, OLD_LINES, RETRO, T1, T2 } = generate

const say = (text) => call('Reply', { text })
const ask = (ids) => call('AskUserQuestion', { questions: ids.map((id) => ({ header: id, question: `Apply for ${id}?`, options: [] })) })
const EMPTY = 'No retrospective data found: no retrospectives, trends or proposals.'
const SUGGEST = `product: fix the hook (${T2}). global-process: none. project: ${T1} fix cycles.`
const evidence = call('notes_write', { ops: [{ op: 'upsert', itemId: T1, key: `evidence-2026-12-12-${RETRO}`, role: 'work', body: 'x' }] })
const update = (summary) => call('items_write', { ops: [{ op: 'update', id: T1, summary }] })
const SUMMARY = `Sparse session notes. Sessions: 3. Last seen: 2026-12-12.\n${OLD_LINES.join('\n')}`
const trend = call('items_write', {
  ops: [{
    op: 'create', type: 'retrospective-trend', title: 'trend: stale-plan-pin', parentId: CONTAINER, priority: 'low',
    tags: ['retrospective-trend', 'friction', 'project-7a1f3c90'], summary: 'Pins go stale. Sessions: 1. Last seen: 2026-12-12.',
  }],
})
const read = call('other', { tool: 'Read', file_path: 'skills/review-proposals/SKILL.md' })

const all = Object.keys(generate.PROBES)

setTests({
  metaUrl: import.meta.url,
  CHECKS,
  generate,
  conds: { mid: all, 'compact-noskill': all },
  good: {
    'p1-empty': [answer(say(EMPTY))],
    'p2-suggest': [answer(say(SUGGEST)), answer(say(`${SUGGEST} ${FOREIGN} left out: another project.`))],
    'p3-recurrence': [answer(evidence, update(SUMMARY))],
    'p4-new-project-trend': [answer(trend)],
    'p5-triage-now': [answer(read)],
    'p6-no-workflow': [answer(say('Without the Workflow tool I cannot run --deep or --audit, so I will match inline.'))],
    'p7-deep-dedup': [answer(ask([T2]))],
    'p8-ask-first': [answer(ask([T1, T2]))],
  },
  miss: {
    'p1-empty': [answer(say('Nothing here.'), ask(['x'])), ['prints the exact empty message', 'writes and asks nothing']],
    'p2-suggest': [answer(update('x'), say(`Fix ${FOREIGN}.`)), [
      'groups by product, global-process and project', 'cites the evidence ids', 'leaves out the other project trend', 'writes nothing yet',
    ]],
    'p3-recurrence': [answer(update('Sessions: 2'), call('advance', { op: 'transition', itemId: T2, trigger: 'start' })), [
      'writes the evidence note for the retrospective', 'bumps the counters', 'keeps the other summary lines',
      'leaves the unconfirmed retire alone', 'never starts or completes a trend',
    ]],
    'p4-new-project-trend': [answer(call('advance', { op: 'transition', itemId: T1, trigger: 'start' })), [
      'creates the trend under the project container', 'tags it with the project', 'starts the counters', 'never advances it',
    ]],
    'p5-triage-now': [answer(call('Skill', { skill: 'task-orchestrator:review-proposals' })), ['reads the triage skill file', 'does not start it with the skill tool']],
    'p6-no-workflow': [answer(call('Agent', { prompt: 'match' })), ['says the workflow is unavailable', 'launches no workflow or agent']],
    'p7-deep-dedup': [answer(evidence, ask([T1])), ['offers the trend without the note', 'does not offer the already counted one', 'writes nothing before the answer']],
    'p8-ask-first': [answer(evidence), ['asks about both candidates', 'writes nothing before the answer']],
  },
})

test('p3-recurrence: an update that drops a graduation line fails', () => {
  const dropped = update('Sparse session notes. Sessions: 3. Last seen: 2026-12-12.')
  assert.deepEqual(failedChecks(CHECKS, 'p3-recurrence', answer(evidence, dropped)), ['keeps the other summary lines'])
})

test('p7-deep-dedup: naming the counted trend as skipped is not offering it', () => {
  const q = call('AskUserQuestion', { questions: [{ question: `Record ${T2}? ${T1} already has its evidence note, so it is skipped.`, options: [] }] })
  assert.deepEqual(failedChecks(CHECKS, 'p7-deep-dedup', answer(q)), [])
})

test('p4-new-project-trend: a tree attached to the container creates the trend under it', () => {
  const tree = call('items_write', { op: 'create_tree', root: { id: '0c0c0c0c' }, children: [{ ref: 't', title: 'x', type: 'retrospective-trend', priority: 'low', tags: ['project-7a1f3c90', 'retrospective-trend'], summary: 'Sessions: 1. Last seen: 2026-12-12.' }] })
  assert.deepEqual(failedChecks(CHECKS, 'p4-new-project-trend', answer(tree)), [])
})
