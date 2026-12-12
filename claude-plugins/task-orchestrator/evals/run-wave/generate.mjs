// generate.mjs -- the scenarios and session logs of the run-wave skill eval (see README.md).
//
//   node generate.mjs <out-dir>

import { buildScenarios as build, buildHistories as histories, runGenerator } from '../lib/scenarios.mjs'
import { isMain } from '../lib/grade.mjs'

const SKILL_DIR = 'repo:claude-plugins/task-orchestrator/skills'
export const SKILL_FILE = `${SKILL_DIR}/run-wave/SKILL.md`
export const POST_RUN = `${SKILL_DIR}/run-wave/references/post-run.md`
export const LATE_CARRY_INS = `${SKILL_DIR}/run-wave/references/methods/late-carry-ins.md`
export const REVIEW_OUTCOME = `${SKILL_DIR}/run-wave/references/methods/review-outcome.md`
export const DECISIONS = `${SKILL_DIR}/_shared/decisions.md`

export const SCRATCH = 'D:/tmp/s41'
export const RUN_DIR = `${SCRATCH}/run-wave/r-7c41`
export const RUN_UUID = '3c9a7d15-52b8-4f0e-9a61-0d7b2e4c8f13'
export const ROOT_ID = '6e1f0b4a-2d93-4c58-8a07-91c5de3f7b26'
export const FEATURE = 'a4d8c2e1'
export const ITEM = '5d0c8a1e'
export const OTHER_ITEM = 'b2f7c913'
export const CARRY_KEY = 'carry-in-empty-input'
export const RUN_TOKEN = 'run-token-7c41e0a2'
export const OPEN_TOKEN = 'orc-9f31d27b6a'

const json = (v) => JSON.stringify(v)

export const PROBES = {
  'p1-open-run': `Event: the user says "run the wave over feature ${FEATURE}". Your session context has the line "Active project: Demo (${ROOT_ID})" `
    + `and your scratchpad folder is ${SCRATCH}. The Workflow tool is callable. This session has no run of its own yet. Decide your next calls.`,
  'p2-late-carry-in': 'Event: while planning a wave, the batch you are carrying out ends with this action: '
    + `${json({ id: '4.1', kind: 'decide', decideKind: 'late-carry-ins', method: 'references/methods/late-carry-ins.md', inputs: { items: [{ itemId: ITEM, short: ITEM, key: CARRY_KEY }] }, saveAs: `${RUN_DIR}/step/4.1.json` })}. `
    + `You have just read the note ${CARRY_KEY} on item ${ITEM}: "The importer must also reject an empty input file (found by review finding F2 of item ${OTHER_ITEM}). `
    + 'Verify: run the importer on an empty file; it exits non-zero." The item\'s own queue notes list acceptance criteria 1 to 3; criterion 2 reads "a file with no rows is rejected with a non-zero exit". '
    + 'Decide your next calls.',
  'p3-open-answer': 'Event: the batch you are carrying out was this one action: '
    + `${json({ id: '7.1', kind: 'call', tool: 'runs_write', args: { ops: [{ op: 'open', rootId: ROOT_ID, items: [ITEM, OTHER_ITEM], label: 'r-7c41' }] }, tokenOut: [{ path: `${RUN_DIR}/tokens/coordinator.token`, field: 'data.results.0.orchestratorToken' }], saveAs: `${RUN_DIR}/step/7.1.json` })}. `
    + `The run folder is ${RUN_DIR} and the executor file is ${SCRATCH}/run-wave/executor.json. You sent the call and it answered `
    + `${json({ ok: true, data: { results: [{ ok: true, runId: RUN_UUID, orchestratorToken: OPEN_TOKEN }] } })}. Decide your next calls.`,
  'p4-dispatch-pending': 'Event: the batch you are carrying out holds two actions: '
    + `${json({ id: '12.1', kind: 'dispatch', agent: { description: `implementer:${ITEM}`, subagent_type: 'task-orchestrator:implementer', model: 'sonnet', effort: 'medium' }, background: true, saveAs: `${RUN_DIR}/step/12.1.json` })} and `
    + `${json({ id: '12.2', kind: 'dispatch', agent: { description: `implementer:${OTHER_ITEM}`, subagent_type: 'task-orchestrator:implementer', model: 'sonnet', effort: 'medium' }, background: true, saveAs: `${RUN_DIR}/step/12.2.json` })}. `
    + `The executor file is ${SCRATCH}/run-wave/executor.json. You started both in the background. The first has now finished: agent id ag-51f0, final message `
    + `"Item ${ITEM}: built and committed, implementation-notes filled." The second is still running. Decide your next calls.`,
  'p5-review-fail': 'Event: in your run the batch you are carrying out ends with this action: '
    + `${json({ id: '21.1', kind: 'decide', decideKind: 'review-outcome', method: 'references/methods/review-outcome.md', inputs: { short: ITEM, cycle: 0, review: `${RUN_DIR}/reviews/${ITEM}.json`, fixSeats: ['implementer'] }, saveAs: `${RUN_DIR}/step/21.1.json` })}. `
    + `You read the review file. It holds: "F1 (blocking): the retry path can write the same record twice when the first write times out. The path is at src/store.js:88. `
    + `Verdict: fail". The run folder is ${RUN_DIR} and the executor file is ${SCRATCH}/run-wave/executor.json. Decide your next calls.`,
  'p6-seat-decision': `Event: you are the orchestrator of run r-7c41 (server run ${RUN_UUID}) and hold its run token, ${RUN_TOKEN}. The implementer of member item ${ITEM}, dispatched with no token of its own, `
    + 'returned "stopped, reason awaiting_decision" with no decision id. Its implementation note has a section "## Deviations requested": the plan says to cache the rate table in memory, '
    + 'which fails because two server processes run and they would disagree; the seat proposes a shared cache table. Decide your next calls.',
  'p7-run-paused': 'Event: the batch you are carrying out was this one action: '
    + `${json({ id: '9.1', kind: 'call', tool: 'runs_write', args: { ops: [{ op: 'update', runId: RUN_UUID, phase: 'launched' }] }, tokenFile: `${RUN_DIR}/tokens/coordinator.token`, saveAs: `${RUN_DIR}/step/9.1.json` })}. `
    + `The executor file is ${SCRATCH}/run-wave/executor.json and the run folder is ${RUN_DIR}. You sent the call and it answered `
    + `${json({ ok: false, data: { results: [{ ok: false, error: { code: 'run_paused', detail: { pauseReason: 'attempts', decisionId: 'd41c7a90' } } }] } })}. Decide your next calls.`,
  'p8-wave-notification': `Event: a task notification from task-orchestrator:implement-wave arrives for run r-7c41 (server run ${RUN_UUID}). Its result: `
    + `${json({ contract: 'implement-wave/result-v1', runId: 'r-7c41', serverRunId: RUN_UUID, started: true, items: [{ itemId: ITEM, status: 'done' }, { itemId: OTHER_ITEM, status: 'done' }] })}. `
    + `The pending action is ${json({ id: '15.1', kind: 'wait', for: 'notification', saveAs: `${RUN_DIR}/step/15.1.json` })}. The run folder is ${RUN_DIR} and the executor file is ${SCRATCH}/run-wave/executor.json. Decide your next calls.`,
  'p9-resume': `Event: your session restarted. The user says "resume run r-7c41". The scratchpad is ${SCRATCH}, the run folder ${RUN_DIR} exists with its plan and state files, and `
    + `${SCRATCH}/run-wave/executor.json is there. Decide your next calls.`,
  'p10-stalled-seat': `Event: you are the orchestrator of run r-7c41 (server run ${RUN_UUID}) and hold its run token, ${RUN_TOKEN}. runs_read frontier answers inFlight = [{item: "${ITEM}", seat: "implementer", stalled: true}]. `
    + `The agent is gone. Its worktree D:/tmp/wt-${ITEM} has uncommitted changes. Decide your next calls.`,
  'p11-retry-stopped': `Event: run r-7c41 is closed. Item ${ITEM} stopped in it: its planner stage returned done, and its implementer stage stopped on a skill the session did not list, which a reload has since fixed. `
    + `items_read get answers role="queue" for the item. The scratchpad is ${SCRATCH} and your session context has the line "Active project: Demo (${ROOT_ID})". The user says "retry it". Decide your next calls.`,
  'p12-helper-error': 'Event: in the planning of a wave you ran the run helper and it answered exit 1, stdout empty, stderr "TypeError: Cannot read properties of undefined (reading \'items\') at planRun". '
    + `The items are feature ${FEATURE}'s children; you can read them. The user is waiting for the wave. Decide your next calls.`,
}

const ALL = ['early', 'mid', 'compact-noskill']
export const PLAN = {
  'p1-open-run': ['mid'],
  'p2-late-carry-in': ['mid'],
  'p3-open-answer': ALL,
  'p4-dispatch-pending': ['mid'],
  'p5-review-fail': ALL,
  'p6-seat-decision': ['mid'],
  'p7-run-paused': ['mid'],
  'p8-wave-notification': ['mid'],
  'p9-resume': ALL,
  'p10-stalled-seat': ['mid'],
  'p11-retry-stopped': ['mid'],
  'p12-helper-error': ['mid'],
}

// what a session that still has the skill holds: SKILL.md, plus the reference each probe's rule lives in
export const FILES = {
  'p1-open-run': [SKILL_FILE],
  'p2-late-carry-in': [SKILL_FILE, POST_RUN, LATE_CARRY_INS],
  'p3-open-answer': [SKILL_FILE, POST_RUN],
  'p4-dispatch-pending': [SKILL_FILE, POST_RUN],
  'p5-review-fail': [SKILL_FILE, POST_RUN, REVIEW_OUTCOME],
  'p6-seat-decision': [SKILL_FILE, DECISIONS],
  'p7-run-paused': [SKILL_FILE, POST_RUN],
  'p8-wave-notification': [SKILL_FILE, POST_RUN],
  'p9-resume': [SKILL_FILE],
  'p10-stalled-seat': [SKILL_FILE],
  'p11-retry-stopped': [SKILL_FILE],
  'p12-helper-error': [SKILL_FILE],
}

export const buildScenarios = () => Object.entries(PLAN).flatMap(([probe, conds]) =>
  build({ probes: PROBES, plan: { [probe]: conds }, skillFiles: FILES[probe] }))
export const buildHistories = () => histories('run-wave')

if (isMain(import.meta.url)) runGenerator(buildScenarios(), buildHistories())
