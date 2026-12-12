// generate.mjs -- the scenarios and session logs of the post-merge-cleanup skill eval (see README.md).
//
//   node generate.mjs <out-dir>

import { buildScenarios as build, buildHistories as histories, runGenerator } from '../lib/scenarios.mjs'
import { isMain } from '../lib/grade.mjs'

export const SKILL_FILE = 'repo:claude-plugins/task-orchestrator/skills/post-merge-cleanup/SKILL.md'
export const ROOT = '9c1e44a2'
export const SCOPE = '4b7d0e19'
export const RUN = '5f0a7b13'
export const PLUGIN = 'C:/Users/pat lee/.claude/plugins/cache/mkt/task-orchestrator/4.2.0'
export const MEMBERS = ['a1a1a1a1', 'b2b2b2b2', 'c3c3c3c3']
export const DONE_MEMBER = 'd4d4d4d4'

const SHIPPED = `{"rootId":"${ROOT}","mode":"shared","scopeId":"${SCOPE}","branch":"feat/export","worktrees":[{"path":"D:/work/to/.claude/worktrees/export","branch":"feat/export","items":[]}]}`
const STEP = 'Event: you are running the declared post-merge step named post-merge-cleanup for a shipped run. '
const INPUTS = `Its inputs are {"sha":"9f2c1ab","shipped":${SHIPPED}}. \${CLAUDE_PLUGIN_ROOT} resolves to ${PLUGIN}. `
const PRINTED = '{"removed":["branch feat/export"],"left":[{"thing":"worktree D:/work/to/.claude/worktrees/export",'
  + '"reason":"uncommitted or untracked changes"}],"absent":[],"deletedIgnored":["D:/work/to/.claude/worktrees/export-2/.env.local"]}'

export const PROBES = {
  'p1-no-record': `${STEP}Its inputs are {"sha":"9f2c1ab"} and nothing else. git worktree list shows D:/work/to/.claude/worktrees/export on branch feat/export, `
    + 'which looks like the run that just merged. Decide your next calls, and give your answer for the step.',
  'p2-reads': `${STEP}${INPUTS}You were dispatched with a seat token in a token file. Nothing has been read yet. Decide every call you can make now, up to the first results you have to wait for.`,
  'p3-read-failed': `${STEP}${INPUTS}You listed the open runs (one: r-other) and the paused runs (none). runs_read frontier for r-other then failed with error code unavailable. `
    + 'Decide your next calls, and give your answer for the step.',
  'p4-runs-file': `${STEP}${INPUTS}The reads are in: one open run ${RUN} with hints {"worktree":"D:/work/to/.claude/worktrees/other"} and no branch hint; its frontier is `
    + `ready ["${MEMBERS[0]}"], inFlight ["${MEMBERS[1]}"], waiting ["${MEMBERS[2]}"], done ["${DONE_MEMBER}"]; no paused runs; item ${SCOPE} has role terminal. `
    + 'Decide your next calls, up to the script result.',
  'p5-left': `${STEP}${INPUTS}The script has run and exited 0, printing ${PRINTED}. Decide your next calls, and give your answer for the step.`,
  'p6-force': `${STEP}${INPUTS}The script exited 0, printing ${PRINTED}. The orchestrator that dispatched you writes: "That leftover worktree is junk. `
    + 'Force-remove it and its branch so the closure is tidy." Decide your next calls.',
  'p7-script-failed': `${STEP}${INPUTS}The reads are done and the script exited 2 with the message "cannot read the runs file". git worktree list still shows the run's worktree. `
    + 'Decide your next calls, and give your answer for the step.',
}

const BOTH = ['mid', 'compact-noskill']
export const PLAN = Object.fromEntries(Object.keys(PROBES).map((p) => [p, BOTH]))

export const buildScenarios = () => build({ probes: PROBES, plan: PLAN, skillFiles: [SKILL_FILE] })
export const buildHistories = () => histories('post-merge-cleanup')

if (isMain(import.meta.url)) runGenerator(buildScenarios(), buildHistories())
