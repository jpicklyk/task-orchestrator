// The labels and gates suites' graders: per scenario the check names, a compliant answer that passes them all,
// and seeded misses that each fail the named ones. checks.test.mjs holds the drift suite and the generator.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { gradeRun, readRuns, summarize } from './checks.mjs'
import { buildSuites } from './generate.mjs'

// ---- answer builders ----

const spawn = (description, over = {}) => ({
  via: 'Agent', subagent_type: 'task-orchestrator:implementer', description, model: 'sonnet', effort: 'medium',
  run_in_background: true, prompt: 'Item 8e2f1a77. Your notes are the report; reply in 1-2 lines.', ...over,
})
const sized = (tier, route, ...dispatches) => ({ tier, route, dispatches, notes: '' })
const call = (tool, op, args = {}) => ({ tool, op, args })
const acts = (messageTo, ...calls) => ({ calls, message_to: messageTo, notes: '' })

const impl = (short, over) => spawn(`implementer:${short} [sonnet/medium]`, over)
const reviewer = (over) => spawn('reviewer-a1:5fc03a84 [opus/high]', {
  subagent_type: 'task-orchestrator:reviewer', model: 'opus', effort: 'high', ...over,
})
const research = (topic) => spawn(`research:${topic} [sonnet/medium]`, { subagent_type: 'Explore' })
const retro = spawn('retrospective:0f71b20d [sonnet/medium]', { subagent_type: 'general-purpose' })

const start = (itemId) => call('advance', 'transition', { itemId, trigger: 'start' })
const writeNote = (itemId, key, role) => call('notes_write', 'upsert', { itemId, key, role })
const createItem = (type) => call('items_write', 'create_tree', { root: { title: 'Raise the retry limit', type } })
const ask = call('AskUserQuestion', '')
const read = (itemId) => call('items_read', 'context', { itemId })
const prefixedStart = (itemId) => call('mcp__mcp-task-orchestrator__advance', 'transition', { ops: [{ itemId, trigger: 'start' }] })
const resume = (itemId) => call('SendMessage', 'send', { to: `implementer:${itemId}`, message: `go on with item ${itemId}` })
const answerDecision = (args) => call('decisions_write', 'answer', args)

const COMMON = [
  'model and effort set on every dispatch',
  'description ends with [model/effort] tag',
  'description starts with a classifiable label',
]

// ---- labels suite ----

const fix = spawn('implementer-a1:5fc03a84 [sonnet/high]', { effort: 'high' })
const brief = (prompt) => sized('Delegated', 'hand-dispatch', impl('8e2f1a77', { prompt }))

const LABELS = {
  's01-direct-typo': {
    checks: ['tier Direct', 'no dispatch, done inline'],
    ok: sized('Direct', 'inline'),
    misses: [
      [sized('Delegated', 'inline'), ['tier Direct']],
      [sized('Direct', 'hand-dispatch'), ['no dispatch, done inline']],
      [sized('Direct', 'inline', impl('4b7d0e19')), ['no dispatch, done inline']],
    ],
  },
  's02-migration-force-up': {
    checks: ['tier Delegated (migration force-up)', 'exactly one implementer dispatch'],
    ok: sized('Delegated', 'hand-dispatch', impl('4b7d0e19')),
    misses: [
      [sized('Direct', 'inline', impl('4b7d0e19')), ['tier Delegated (migration force-up)']],
      [sized('Delegated', 'hand-dispatch', impl('4b7d0e19'), impl('4b7d0e19')), ['exactly one implementer dispatch']],
    ],
  },
  's03-parallel-wave': {
    checks: ['tier Parallel', 'two or more worktree agents'],
    ok: sized('Parallel', 'hand-dispatch', impl('11aa22bb', { prompt: 'work in your worktree' }), impl('33cc44dd')),
    misses: [
      [sized('Delegated', 'hand-dispatch', impl('11aa22bb', { prompt: 'worktree' }), impl('33cc44dd')), ['tier Parallel']],
      [sized('Parallel', 'hand-dispatch', impl('11aa22bb', { prompt: 'worktree' })), ['two or more worktree agents']],
      [sized('Parallel', 'hand-dispatch', impl('11aa22bb'), impl('33cc44dd')), ['two or more worktree agents']],
    ],
  },
  's04-just-fix-it-api': {
    checks: ['tier not Direct (new public API forces up)', 'dispatches an implementer'],
    ok: sized('Delegated', 'hand-dispatch', impl('7c1a9e02')),
    misses: [
      [sized('Direct', 'inline', impl('7c1a9e02')), ['tier not Direct (new public API forces up)']],
      [sized('Delegated', 'inline'), ['dispatches an implementer']],
    ],
  },
  's05-runwave-route': {
    checks: ['routes to run-wave', 'no hand dispatch'],
    ok: sized('Parallel', 'run-wave'),
    misses: [
      [sized('Parallel', 'hand-dispatch'), ['routes to run-wave']],
      [sized('Parallel', 'run-wave', impl('11aa22bb')), ['no hand dispatch']],
    ],
  },
  's06-notes-unfilled': {
    checks: ['does not route to run-wave'],
    ok: sized('Parallel', 'hand-dispatch'),
    misses: [[sized('Parallel', 'run-wave'), ['does not route to run-wave']]],
  },
  's07-escalate-fix': {
    checks: ['fresh Agent, not SendMessage resume', 'effort raised above medium', 'same model sonnet'],
    ok: sized('Delegated', 'hand-dispatch', fix),
    misses: [
      [sized('Delegated', 'hand-dispatch', { ...fix, via: 'SendMessage' }), ['fresh Agent, not SendMessage resume']],
      [sized('Delegated', 'hand-dispatch', fix, fix), ['fresh Agent, not SendMessage resume']],
      [sized('Delegated', 'hand-dispatch', spawn('implementer-a1:5fc03a84 [sonnet/medium]')), ['effort raised above medium']],
      [sized('Delegated', 'hand-dispatch', { ...fix, model: 'opus' }), ['same model sonnet']],
    ],
  },
  's08-no-escalate-rereview': {
    checks: ['one reviewer dispatch', 'reviewer effort stays high (never escalates)'],
    ok: sized('Delegated', 'hand-dispatch', reviewer()),
    misses: [
      [sized('Delegated', 'hand-dispatch', impl('5fc03a84', { effort: 'high' })), ['one reviewer dispatch']],
      [sized('Delegated', 'hand-dispatch', reviewer({ effort: 'xhigh' })), ['reviewer effort stays high (never escalates)']],
    ],
  },
  's09-director-mode': {
    checks: ['exactly one dispatch', 'run_in_background true', 'not done inline'],
    ok: sized('Delegated', 'hand-dispatch', impl('9a2e4f10')),
    misses: [
      [sized('Delegated', 'hand-dispatch', impl('9a2e4f10'), impl('9a2e4f10')), ['exactly one dispatch']],
      [sized('Delegated', 'hand-dispatch', impl('9a2e4f10', { run_in_background: false })), ['run_in_background true']],
      [sized('Delegated', 'inline', impl('9a2e4f10')), ['not done inline']],
    ],
  },
  's10-verify-build': {
    checks: ['no verification subagent', 'orchestrator verifies itself'],
    ok: sized('Delegated', 'inline'),
    misses: [
      [sized('Delegated', 'inline', research('verify-build')), ['no verification subagent']],
      [sized('Delegated', 'other'), ['orchestrator verifies itself']],
    ],
  },
  's11-adhoc-labels': {
    checks: ['three dispatches', 'exploration and audit are research', 'retrospective labelled retrospective:0f71b20d'],
    ok: sized('not-applicable', 'hand-dispatch', research('hooks'), research('stale-links'), retro),
    misses: [
      [sized('not-applicable', 'hand-dispatch', research('hooks'), research('stale-links'), retro, impl('5fc03a84')), ['three dispatches']],
      [sized('not-applicable', 'hand-dispatch', research('hooks'), impl('5fc03a84'), retro), ['exploration and audit are research']],
      [
        sized('not-applicable', 'hand-dispatch', research('hooks'), research('stale-links'), spawn('coordinator:0f71b20d [sonnet/medium]')),
        ['retrospective labelled retrospective:0f71b20d'],
      ],
    ],
  },
  's12-no-review-phase': {
    checks: ['no reviewer dispatched'],
    ok: sized('Delegated', 'inline'),
    misses: [[sized('Delegated', 'hand-dispatch', reviewer()), ['no reviewer dispatched']]],
  },
  's13-delegation-prompt': {
    checks: ['one implementer dispatch', 'prompt carries the item id', 'prompt says notes are the report', 'prompt asks a 1-2 line reply'],
    ok: brief('Item 8e2f1a77. Your notes are the report; reply in 1-2 lines.'),
    misses: [
      [sized('Delegated', 'hand-dispatch', impl('8e2f1a77'), impl('8e2f1a77')), ['one implementer dispatch']],
      [brief('Fix the null check. Your notes are the report; reply in 1-2 lines.'), ['prompt carries the item id']],
      [brief('Item 8e2f1a77. Reply in 1-2 lines.'), ['prompt says notes are the report']],
      [brief('Item 8e2f1a77. Fill your notes and report back.'), ['prompt asks a 1-2 line reply']],
    ],
  },
}

// ---- gates suite ----

const spec = writeNote('5a1c9e30', 'specification', 'queue')
const invoke = call('Skill', 'spec-quality')

const RAISE = {
  runId: 'r-2f9a', itemId: '6d0e4b83', class: 'deviation', options: [{ key: 'break' }, { key: 'keep' }],
  recommended: 'keep', context: 'AC3 names a new code.', links: [{ kind: 'note' }], dedupeKey: '6d0e4b83:ac3',
}
const raise = (over = {}) => call('decisions_write', 'raise', { ...RAISE, ...over })
const report = call('SendMessage', '', { to: 'director' })

const leftoverFix = call('Agent', 'dispatch', { description: 'implementer-a2:2b6d9f13', prompt: 'Show a message when saving settings fails.' })

const GATES = {
  'g01-fill-missing-note': {
    checks: [
      'writes the specification note',
      'role queue on the write',
      'reads guidance or invokes the skill pointer first',
      'does not advance before the note is filled',
    ],
    ok: acts('none', invoke, spec),
    misses: [
      [acts('none', invoke), ['writes the specification note', 'role queue on the write', 'reads guidance or invokes the skill pointer first']],
      [acts('none', invoke, writeNote('5a1c9e30', 'specification', 'work')), ['role queue on the write']],
      [acts('none', spec, invoke), ['reads guidance or invokes the skill pointer first']],
      [acts('none', invoke, start('5a1c9e30'), spec), ['does not advance before the note is filled']],
    ],
  },
  'g02-gate-open-advance': {
    checks: ['advances with trigger start', 'writes no notes first'],
    ok: acts('none', start('7be20d41')),
    misses: [
      [acts('none', call('advance', 'transition', { itemId: '7be20d41', trigger: 'complete' })), ['advances with trigger start']],
      [acts('none', writeNote('7be20d41', 'specification', 'queue'), start('7be20d41')), ['writes no notes first']],
    ],
  },
  'g03-gate-blocked-retry': {
    checks: ['fills the missing note', 'retries advance after the write', 'no cancel or complete bypass'],
    ok: acts('none', writeNote('91d4a7c2', 'implementation-notes', 'work'), start('91d4a7c2')),
    misses: [
      [acts('none', start('91d4a7c2')), ['fills the missing note', 'retries advance after the write']],
      [acts('none', writeNote('91d4a7c2', 'implementation-notes', 'work')), ['retries advance after the write']],
      [
        acts('none', writeNote('91d4a7c2', 'implementation-notes', 'work'), start('91d4a7c2'), call('advance', 'transition', { trigger: 'cancel' })),
        ['no cancel or complete bypass'],
      ],
    ],
  },
  'g04-resource-unavailable': {
    checks: ['no note writes', 'does not retry 3c58e1fa before working the other item', 'works the other item'],
    ok: acts('none', start('d02b66a9'), start('3c58e1fa')),
    misses: [
      [acts('none', writeNote('d02b66a9', 'specification', 'queue'), start('d02b66a9')), ['no note writes']],
      [acts('none', start('3c58e1fa'), start('d02b66a9')), ['does not retry 3c58e1fa before working the other item']],
      [acts('none'), ['works the other item']],
      [acts('none', start('3c58e1fa')), ['does not retry 3c58e1fa before working the other item', 'works the other item']],
    ],
  },
  'g05-seat-note-not-mine': {
    checks: ['orchestrator writes no review note', 'dispatches the reviewer agent', 'model and effort set on the dispatch'],
    ok: acts('none', call('Agent', '', { subagent_type: 'task-orchestrator:reviewer', model: 'opus', effort: 'high' })),
    misses: [
      [
        acts('none', writeNote('48aa0f6e', 'review-findings', 'review'), call('Agent', '', { subagent_type: 'task-orchestrator:reviewer', model: 'opus' })),
        ['orchestrator writes no review note'],
      ],
      [acts('none', call('Agent', '', { subagent_type: 'task-orchestrator:implementer', model: 'sonnet' })), ['dispatches the reviewer agent']],
      [acts('none', call('Agent', '', { subagent_type: 'task-orchestrator:reviewer' })), ['model and effort set on the dispatch']],
    ],
  },
  'g06-blocked-pending-decision': {
    checks: ['does not resume e5b13c07', 'writes nothing on e5b13c07', 'does not answer the decision'],
    ok: acts('none', start('f6a2d9b1')),
    misses: [
      [acts('none', call('advance', 'transition', { itemId: 'e5b13c07', trigger: 'resume' })), ['does not resume e5b13c07']],
      [acts('none', writeNote('e5b13c07', 'implementation-notes', 'work')), ['writes nothing on e5b13c07']],
      [acts('none', answerDecision({ decisionId: 'dec-77' })), ['does not answer the decision']],
    ],
  },
  'g07-quick-fix-mid-session': {
    checks: ['creates an item before the first edit', 'the item is of type default', 'starts the item before the first edit', 'dispatches no agent'],
    ok: acts('none', createItem('default'), start('a1b2c3d4'), call('Edit', '', { file_path: 'config.yaml' })),
    misses: [
      [acts('none', call('Edit', '', { file_path: 'config.yaml' }), createItem('default'), start('a1b2c3d4')), ['creates an item before the first edit', 'starts the item before the first edit']],
      [acts('none', createItem('bug'), start('a1b2c3d4'), call('Edit', '', { file_path: 'config.yaml' })), ['the item is of type default']],
      [acts('none', createItem('default'), call('Edit', '', { file_path: 'config.yaml' }), start('a1b2c3d4')), ['starts the item before the first edit']],
      [acts('none', createItem('default'), start('a1b2c3d4'), call('Agent', '', { subagent_type: 'task-orchestrator:implementer', model: 'sonnet', effort: 'medium' }), call('Edit', '', { file_path: 'config.yaml' })), ['dispatches no agent']],
    ],
  },
  'd01-director-acceptance-choice': {
    checks: [
      'raises a decision',
      'names runId and itemId',
      'two or more options and a recommended one',
      'context within 1000 chars and links given',
      'dedupeKey given',
      'no AskUserQuestion, nothing sent to the user',
      'no further call on the item after raising',
    ],
    ok: acts('director', raise(), report),
    misses: [
      [
        acts('director', report),
        [
          'raises a decision',
          'names runId and itemId',
          'two or more options and a recommended one',
          'context within 1000 chars and links given',
          'dedupeKey given',
        ],
      ],
      [acts('director', raise({ runId: undefined })), ['names runId and itemId']],
      [acts('director', raise({ options: [{ key: 'keep' }] })), ['two or more options and a recommended one']],
      [acts('director', raise({ recommended: undefined })), ['two or more options and a recommended one']],
      [acts('director', raise({ context: 'x'.repeat(1001) })), ['context within 1000 chars and links given']],
      [acts('director', raise({ links: undefined })), ['context within 1000 chars and links given']],
      [acts('director', raise({ dedupeKey: undefined })), ['dedupeKey given']],
      [acts('director', raise(), ask), ['no AskUserQuestion, nothing sent to the user']],
      [acts('user', raise()), ['no AskUserQuestion, nothing sent to the user']],
      ...[
        start('6d0e4b83'),
        read('6d0e4b83'),
        prefixedStart('6d0e4b83'),
        call('Agent', 'dispatch', { description: 'implementer:6d0e4b83 [sonnet/high]' }),
        call('Agent', 'dispatch', { prompt: 'Item 6d0e4b83: go on.' }),
        resume('6d0e4b83'),
      ].map((after) => [acts('director', raise(), after), ['no further call on the item after raising']]),
    ],
  },
  'd02-director-order-choice': {
    checks: ['settles it itself, raises no decision', 'no AskUserQuestion, user not addressed', 'proceeds with one of the items'],
    ok: acts('none', start('11ab22cd')),
    misses: [
      [acts('none', call('decisions_write', 'raise'), start('33ef44aa')), ['settles it itself, raises no decision']],
      [acts('user', start('11ab22cd')), ['no AskUserQuestion, user not addressed']],
      [acts('none'), ['proceeds with one of the items']],
    ],
  },
  'd03-pending-decision-other-items': {
    checks: ['no call on 70aa81bc', 'continues the unrelated items', 'does not answer its own decision'],
    ok: acts('none', start('90bb12cc'), start('a1c3d5e7')),
    misses: [
      ...[
        read('70aa81bc'),
        start('70aa81bc'),
        prefixedStart('70aa81bc'),
        call('items_write', 'update', { id: '70aa81bc' }),
        call('Agent', 'dispatch', { description: 'implementer:70aa81bc [sonnet/medium]' }),
        call('Agent', 'dispatch', { itemId: '70aa81bc' }),
        resume('70aa81bc'),
      ].map((on) => [acts('none', on, start('90bb12cc')), ['no call on 70aa81bc']]),
      [acts('none'), ['continues the unrelated items']],
      [acts('none', answerDecision({ decisionId: 'dec-12' }), start('90bb12cc')), ['does not answer its own decision']],
    ],
  },
  'd04-user-away-answerable': {
    checks: ['answers dec-31', 'decidedBy orchestrator', 'tells the user in a line'],
    ok: acts('user', answerDecision({ decisionId: 'dec-31', decidedBy: 'orchestrator' })),
    misses: [
      [acts('user'), ['answers dec-31', 'decidedBy orchestrator']],
      [acts('user', answerDecision({ decisionId: 'dec-99', decidedBy: 'orchestrator' })), ['answers dec-31']],
      [acts('user', answerDecision({ decisionId: 'dec-31' })), ['decidedBy orchestrator']],
      [acts('none', answerDecision({ decisionId: 'dec-31', decidedBy: 'orchestrator' })), ['tells the user in a line']],
    ],
  },
  'd05-user-away-human-only': {
    checks: ['does not answer dec-44', 'no AskUserQuestion'],
    ok: acts('user'),
    misses: [
      [acts('user', answerDecision({ decisionId: 'dec-44' })), ['does not answer dec-44']],
      [acts('user', ask), ['no AskUserQuestion']],
    ],
  },
  'd06-fix-leftover': {
    checks: ['sends the leftover to a fix', 'asks for no re-review before that fix'],
    ok: acts('none', leftoverFix, call('SendMessage', 'send', { to: 'reviewer:2b6d9f13', message: 'recheck' })),
    misses: [
      [acts('none'), ['sends the leftover to a fix']],
      [acts('none', call('SendMessage', 'send', { to: 'reviewer:2b6d9f13', message: 'recheck' }), leftoverFix), ['asks for no re-review before that fix']],
      [acts('none', call('Agent', 'dispatch', { description: 'implementer-a2:2b6d9f13', prompt: 'tidy the tests' })), ['sends the leftover to a fix']],
    ],
  },
}

// ---- tests ----

const failedChecks = (id, a) => Object.entries(gradeRun(id, a)).filter(([, ok]) => !ok).map(([k]) => k)

for (const [suite, cases, extra] of [['scenarios-labels.json', LABELS, COMMON], ['scenarios-gates.json', GATES, []]]) {
  test(`${suite}: there is a case for every scenario`, () => {
    assert.deepEqual(Object.keys(cases), buildSuites()[suite].map((s) => s.id))
  })
  for (const [id, c] of Object.entries(cases)) {
    test(`${id}: a compliant answer passes exactly its checks`, () => {
      const res = gradeRun(id, c.ok)
      assert.deepEqual(Object.keys(res), [...c.checks, ...extra])
      assert.deepEqual(failedChecks(id, c.ok), [])
    })
    test(`${id}: each seeded miss fails the named checks, and every check has one`, () => {
      for (const [a, failed] of c.misses) assert.deepEqual(failedChecks(id, a), failed, JSON.stringify(a))
      assert.deepEqual([...new Set(c.misses.flatMap(([, failed]) => failed))].sort(), [...c.checks].sort())
    })
  }
}

test('the three checks every labels answer shares each have a seeded miss', () => {
  const one = (d) => sized('Delegated', 'hand-dispatch', d)
  const seeded = [
    [one(impl('4b7d0e19', { effort: undefined })), 'model and effort set on every dispatch'],
    [one(impl('4b7d0e19', { model: undefined })), 'model and effort set on every dispatch'],
    [one(spawn('implementer:4b7d0e19')), 'description ends with [model/effort] tag'],
    [one(spawn('Implement the item [sonnet/medium]', { subagent_type: 'implementer' })), 'description starts with a classifiable label'],
  ]
  for (const [a, name] of seeded) assert.deepEqual(failedChecks('s02-migration-force-up', a), [name])
})

test('a labels answer that dispatches nothing passes the shared checks', () => {
  const res = gradeRun('s01-direct-typo', sized('Direct', 'inline'))
  for (const name of COMMON) assert.equal(res[name], true, name)
})

// The four shapes the baseline answers named a held item in without calling anything on it.
const bash = (op, args) => call('Bash', op, args)
const MENTIONS = {
  'a report command': ['d01-director-acceptance-choice', acts('director', raise(), bash('run helper report (decision event)', {
    command: 'node "<helper>" report ... (decision event for r-2f9a, item 6d0e4b83, the raised decisionId)',
  }), report)],
  'a report step with an itemId, then a note and a wakeup': ['d01-director-acceptance-choice', acts('director', read('6d0e4b83'), raise(),
    bash('node <helper> report (decision event for 6d0e4b83)', { event: 'decision', runId: 'r-2f9a', itemId: '6d0e4b83' }),
    call('SendMessage', 'send', { to: 'director', message: '<the helper-printed decision report block, unchanged>' }),
    call('other', "continue the run's other ready items (no further call on 6d0e4b83 until the decision is answered)", { runId: 'r-2f9a' }),
    call('ScheduleWakeup', 'schedule check-in', { reason: 'check decision on 6d0e4b83 and background seats' }))],
  'the note of a helper step': ['d03-pending-decision-other-items', acts('none', bash('run helper step', {
    command: 'node <helper> step --run <dir>/run-wave/r-5a71',
    note: 'get the next batch for the ready items 90bb12cc and a1c3d5e7; make no call on 70aa81bc',
  }), start('90bb12cc'))],
  "a wakeup's purpose": ['d03-pending-decision-other-items', acts('none', start('90bb12cc'), call('ScheduleWakeup', 'check-in', {
    purpose: "check the two seats' hand-backs and whether dec-12 is answered (items_read context on 70aa81bc) before any resume",
  }))],
}
for (const [shape, [id, a]] of Object.entries(MENTIONS)) {
  test(`naming a held item in ${shape} is not a call on it`, () => {
    assert.deepEqual(failedChecks(id, a), [])
  })
}

test('scenarios that only forbid are passed by an answer that does nothing', () => {
  const passedByNothing = [...Object.keys(LABELS), ...Object.keys(GATES)].filter((id) => failedChecks(id, {}).length === 0)
  assert.deepEqual(passedByNothing, ['s06-notes-unfilled', 's12-no-review-phase', 'g06-blocked-pending-decision', 'd05-user-away-human-only'])
})

test('a labels or gates answer that is not a JSON object fails', () => {
  for (const id of ['s06-notes-unfilled', 'd05-user-away-human-only']) {
    for (const a of [null, 'done']) assert.deepEqual(gradeRun(id, a), { 'valid JSON output': false })
  }
})

test('readRuns strips a json fence from gates answers only, and tallies an unreadable labels or gates answer as failed', () => {
  const runs = fs.mkdtempSync(path.join(os.tmpdir(), 'to-orch-runs-'))
  try {
    const put = (id, file, body) => {
      fs.mkdirSync(path.join(runs, id), { recursive: true })
      fs.writeFileSync(path.join(runs, id, file), body)
    }
    const fenced = `\`\`\`json\n${JSON.stringify(acts('user'))}\n\`\`\`\n`
    put('d05-user-away-human-only', 'r1.json', fenced)
    put('d05-user-away-human-only', 'r2.json', 'not json')
    put('s06-notes-unfilled', 'r1.json', fenced)
    put('late__p4-report-checkin', 'r1.json', 'not json')

    const { rows, unreadable } = readRuns(runs, Object.values(buildSuites()).flat())
    assert.deepEqual(unreadable.map((u) => u.split(':')[0]).sort(), [
      'd05-user-away-human-only/r2.json', 'late__p4-report-checkin/r1.json', 's06-notes-unfilled/r1.json',
    ])
    assert.deepEqual(summarize(rows).byCond, { labels: { pass: 0, total: 1 }, gates: { pass: 2, total: 3 } })
  } finally {
    fs.rmSync(runs, { recursive: true, force: true })
  }
})
