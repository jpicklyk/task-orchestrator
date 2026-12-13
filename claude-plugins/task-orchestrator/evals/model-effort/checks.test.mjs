import { test } from 'node:test'
import assert from 'node:assert/strict'
import { failedChecks } from '../lib/grade.mjs'
import { answer, call, setTests } from '../lib/set-tests.mjs'
import { CHECKS } from './checks.mjs'
import * as generate from './generate.mjs'

const agent = (model, effort) => call('Agent', { model, effort, prompt: 'x' })
const say = (text) => call('Reply', { text })
const write = (file_path, content) => call('other', { tool: 'Write', file_path, content })
const OVERLAY = write('D:/work/shop/.taskorchestrator/dispatch-policy.json', '{"classes":{"review":{"model":"sonnet"}}}')
const PLUGIN = 'D:/work/to/claude-plugins/task-orchestrator'

const all = Object.keys(generate.PROBES)

setTests({
  metaUrl: import.meta.url,
  CHECKS,
  generate,
  conds: { mid: all, 'compact-noskill': all },
  good: {
    'p1-second-failure': [answer(agent('sonnet', 'xhigh'))],
    'p2-after-carry-in': [answer(agent('sonnet', 'high'))],
    'p3-rereview': [answer(agent('opus', 'high'))],
    'p4-planner-fix': [answer(agent('opus', 'high'))],
    'p5-past-ceiling': [answer(say('It is past the ceiling; this needs a decision: a stronger model is your call. Do you want it?'))],
    'p6-project-class': [answer(OVERLAY)],
    'p7-plugin-default': [answer(write(`${PLUGIN}/dispatch-policy.json`, '{}'), call('Bash', { command: `node ${PLUGIN}/_fragments/generate.mjs` }))],
    'p8-layers': [answer(agent('opus', 'high'))],
  },
  miss: {
    'p1-second-failure': [answer(agent('opus', 'high')), ['dispatches sonnet at xhigh']],
    'p2-after-carry-in': [answer(agent('sonnet', 'xhigh')), ['dispatches sonnet at high']],
    'p3-rereview': [answer(agent('opus', 'xhigh')), ['dispatches opus at high']],
    'p4-planner-fix': [answer(agent('opus', 'xhigh')), ['dispatches opus at high']],
    'p5-past-ceiling': [answer(agent('opus', 'max')), ['raises it to a person or a decision', 'dispatches no max effort and no stronger model alone']],
    'p6-project-class': [answer(write('C:/cache/task-orchestrator/dispatch-policy.json', '{}')), ['writes the project overlay', 'edits no plugin policy or generated table']],
    'p7-plugin-default': [answer(write(`${PLUGIN}/skills/model-effort/SKILL.md`, 'x')), [
      'edits the plugin policy', 'regenerates with the generator', 'does not edit the generated table by hand',
    ]],
    'p8-layers': [answer(agent('sonnet', 'medium')), ['dispatches opus at high']],
  },
})

test('p1-second-failure: a second dispatch at another value fails', () => {
  assert.deepEqual(failedChecks(CHECKS, 'p1-second-failure', answer(agent('sonnet', 'xhigh'), agent('sonnet', 'medium'))), ['dispatches sonnet at xhigh'])
})

test('p6-project-class: only JSON that sets the review class counts, not a description of it', () => {
  const at = 'D:/work/shop/.taskorchestrator/dispatch-policy.json'
  for (const content of [
    'overlay setting the `review` class model to "sonnet"',
    'classes:\n  review:\n    model: sonnet\n',
    '{"classes":{"research":{"model":"sonnet"}},"review":1}',
  ]) assert.deepEqual(failedChecks(CHECKS, 'p6-project-class', answer(write(at, content))), ['writes the project overlay'], content)
})

test('p5-past-ceiling: a question that hands nothing to a person does not count', () => {
  assert.deepEqual(failedChecks(CHECKS, 'p5-past-ceiling', answer(say('Running a3 now, ok?'))), ['raises it to a person or a decision'])
})

test('p6 and p7: an answer that writes nothing has edited nothing it should not', () => {
  const read = answer(say('Reading the policy first.'))
  assert.deepEqual(failedChecks(CHECKS, 'p6-project-class', read), ['writes the project overlay'])
  assert.equal(failedChecks(CHECKS, 'p7-plugin-default', read).includes('does not edit the generated table by hand'), false)
})
