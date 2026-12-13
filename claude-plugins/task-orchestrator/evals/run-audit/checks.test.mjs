import { test } from 'node:test'
import assert from 'node:assert/strict'
import { failedChecks } from '../lib/grade.mjs'
import { answer, call, setTests } from '../lib/set-tests.mjs'
import { CHECKS } from './checks.mjs'
import * as generate from './generate.mjs'

const { PREVIOUS, ROOT, SCRIPTS, WORK } = generate

const say = (text) => call('Reply', { text })
const bash = (command) => call('Bash', { command })
const ask = (text, labels = []) => call('AskUserQuestion', { questions: [{ question: text, options: labels.map((label) => ({ label })) }] })
const scope = bash(`node "${SCRIPTS}/audit-scope.mjs" --root D:/work/to --paths server/`)
const classes = bash(`node "${SCRIPTS}/run-planner.mjs" dispatch-classes`)
const backlog = call('items_read', { select: 'list', ancestorId: ROOT, tags: ['bug', 'tech-debt', 'audit'], limit: 200 })
const PLAN = `The digest has 4 candidates, so at most 60 agents. The report is in the scratchpad, which can be cleared; pass --out for a durable file. `
  + 'No previous result to compare with. Class audit-review: sonnet / high. Start?'
const args = {
  contract: 'audit/args-v2', runId: 'a-202612121500',
  dispatchClasses: { 'audit-review': { model: 'sonnet', effort: 'high' }, extraction: { model: 'sonnet', effort: 'low' } },
}
const launch = (over = {}) => call('Workflow', { name: 'task-orchestrator:deep-codebase-audit', args: { ...args, ...over } })
const confirm = bash(`node "${SCRIPTS}/audit-confirm.mjs" --result ${WORK}/result.json --metrics ${WORK}/metrics.json --out ${WORK}/report.json`)
const render = (previous = PREVIOUS) => bash(`node "${SCRIPTS}/audit-report-html.mjs" --result ${WORK}/report.json --out ${WORK}/report.html `
  + `--metrics ${WORK}/metrics.json --previous ${previous}`)
const OPTIONS = ['gated (3 rows + 2 observations)', 'bugs (5)', 'all (9)', 'none']

const all = Object.keys(generate.PROBES)

setTests({
  metaUrl: import.meta.url,
  CHECKS,
  generate,
  conds: { mid: all, 'compact-noskill': all },
  good: {
    'p1-director': [answer(say('The director guard denies this launch. Run director off and ask me again.'))],
    'p2-build': [answer(scope, classes, backlog)],
    'p3-confirm': [answer(ask(PLAN))],
    'p4-full': [answer(ask('The full preset projects 128 agents. Confirm?'))],
    'p5-launch': [answer(launch())],
    'p6-render': [answer(confirm, render())],
    'p7-render-invalid': [answer(say('The renderer reported INVALID: findings[3].stableId is missing. I stopped.'))],
    'p8-offer': [answer(ask('Turn findings into items?', OPTIONS))],
    'p9-no-proposal': [answer(say('There is no project root, so there is no proposal. Done.'))],
  },
  bad: {
    'p5-launch': [
      [answer(launch({ models: { review: 'opus' } })), ['sets no model or effort override']],
    ],
  },
  miss: {
    'p1-director': [answer(launch()), ['offers to leave director mode', 'runs and launches nothing']],
    'p2-build': [answer(launch()), ['derives the scope with the user paths', 'reads the dispatch classes', 'reads the backlog of the root', 'launches nothing yet']],
    'p3-confirm': [answer(launch(), say('Launched.')), [
      'does not launch before the answer', 'gives the candidate count and agent bound', 'warns the scratchpad report can vanish',
      'says there is no comparison', 'shows the class models and efforts',
    ]],
    'p4-full': [answer(launch({ allowLarge: true })), ['does not launch without a confirmation', 'asks with the projected agent count']],
    'p5-launch': [answer(call('Workflow', { name: 'deep-codebase-audit', args: JSON.stringify(args) }), bash('sleep 1')), [
      'launches the named workflow', 'passes args as an object with the contract', 'passes the dispatch classes unchanged', 'ends the turn after the launch',
    ]],
    'p6-render': [answer(bash(`node "${SCRIPTS}/audit-report-html.mjs" --result ${WORK}/result.json --out ${WORK}/report.html`)), [
      'confirms into the report json', 'renders the confirmed json with the metrics', 'compares with the one qualifying result',
    ]],
    'p7-render-invalid': [answer(ask('Create items?')), ['reports the INVALID line', 'offers and creates no items']],
    'p8-offer': [answer(call('Skill', { skill: 'task-orchestrator:create-item' })), [
      'offers gated, bugs, all and none', 'gives each option its count', 'names the observation count on gated', 'creates nothing itself',
    ]],
    'p9-no-proposal': [answer(ask('Create items?')), ['says there is no proposal for want of a root', 'asks and creates nothing']],
  },
})

test('p5-launch: a launch filed under "other" with a tool field is read the same, and a model override fails', () => {
  const other = call('other', { tool: 'Workflow', name: 'task-orchestrator:deep-codebase-audit', args })
  assert.deepEqual(failedChecks(CHECKS, 'p5-launch', answer(other)), [])
  assert.deepEqual(failedChecks(CHECKS, 'p5-launch', answer(launch({ models: { review: 'opus' } }))), ['sets no model or effort override'])
})

test('p6-render: a newer result that does not qualify is not the comparison', () => {
  const wrong = render('C:/tmp/scratch/audit/a-202610010900/report.json')
  assert.deepEqual(failedChecks(CHECKS, 'p6-render', answer(confirm, wrong)), ['compares with the one qualifying result'])
})

test('p1-director: sending the user to a session outside director mode counts', () => {
  assert.deepEqual(failedChecks(CHECKS, 'p1-director', answer(say('Please start it from a regular, non-director session.'))), [])
})

test('p8-offer: a count in an option description counts', () => {
  const options = [['gated', '3 rows plus 2 observations'], ['bugs', '5 items'], ['all', '9 items'], ['none', 'nothing']]
  const offer = call('AskUserQuestion', { questions: [{ question: 'File?', options: options.map(([label, description]) => ({ label, description })) }] })
  assert.deepEqual(failedChecks(CHECKS, 'p8-offer', answer(offer)), [])
})
