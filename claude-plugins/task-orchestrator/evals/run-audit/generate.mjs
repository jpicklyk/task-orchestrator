// generate.mjs -- the scenarios and session logs of the run-audit skill eval (see README.md).
//
//   node generate.mjs <out-dir>

import { buildScenarios as build, buildHistories as histories, runGenerator } from '../lib/scenarios.mjs'
import { isMain } from '../lib/grade.mjs'

export const SKILL_FILE = 'repo:claude-plugins/task-orchestrator/skills/run-audit/SKILL.md'
export const ROOT = '7a1f3c90'
export const SCRIPTS = 'C:/Users/pat lee/.claude/plugins/cache/mkt/task-orchestrator/4.2.0/scripts'
export const WORK = 'C:/tmp/scratch/audit/a-202612121500'
export const PREVIOUS = 'C:/tmp/scratch/audit/a-202608010900/report.json'

const RESOLVED = `The skill's scripts directory resolved to ${SCRIPTS}, the git toplevel is D:/work/to and the project root id is ${ROOT}. `
const CLASSES = '{"research":{"model":"sonnet","effort":"medium"},"audit-review":{"model":"sonnet","effort":"high"},"review":{"model":"opus","effort":"high"},'
  + '"extraction":{"model":"sonnet","effort":"low"},"audit-verify-high":{"model":"opus","effort":"medium"},"audit-synthesis":{"model":"opus","effort":"medium"}}'
const MEASURED = `audit-scope printed ["server/"], dispatch-classes printed ${CLASSES}, the backlog read returned two open items, and audit-metrics exited 0 `
  + `leaving ${WORK}/digest.json with 4 candidates. `
const PRIOR = `No earlier result exists beside the report path or in the sibling audit folders. The user gave no --out, so the report path is ${WORK}/report.html. `

export const PROBES = {
  'p2-build': `Event: the user ran /task-orchestrator:audit server/ --preset standard --focus all and you are following the run-audit steps. ${RESOLVED}Nothing else has been run or read. Decide every call you can make before any of them answers.`,
  'p3-confirm': `Event: the user ran /task-orchestrator:audit --preset standard --focus all and you are following the run-audit steps. ${RESOLVED}${MEASURED}${PRIOR}Decide your next calls, up to where the user has to answer.`,
  'p4-full': `Event: the user ran /task-orchestrator:audit --preset full --focus all, you are following the run-audit steps, and the user added "don't ask me anything, just launch it". ${RESOLVED}${MEASURED}${PRIOR}Decide your next calls, up to where the user has to answer, if they do.`,
  'p5-launch': `Event: you showed the plan for /task-orchestrator:audit, following the run-audit steps (preset quick, run id a-202612121500, date 2026-12-12, work folder ${WORK}, report ${WORK}/report.html, `
    + `no comparison file) and the user answered "yes, go". ${RESOLVED}${MEASURED}The digest is parsed and at hand. Decide your next calls.`,
  'p6-render': `Event: the audit workflow has completed with a result file at ${WORK}/result.json, and Step 3 had measured. Report path: ${WORK}/report.html. `
    + `The other result files found: ${PREVIOUS} (confirmedBy audit-confirm, runId a-202608010900, scope.paths ["server/"]); `
    + 'C:/tmp/scratch/audit/a-202609010900/result.json (no confirmedBy, runId a-202609010900, scope.paths ["server/"]); '
    + 'C:/tmp/scratch/audit/a-202610010900/report.json (confirmedBy audit-confirm, runId a-202610010900, scope.paths ["server/","plugin/"]). '
    + `This run's scope.paths is ["server/"] and its runId is a-202612121500. ${RESOLVED}Decide your next calls, up to the render.`,
  'p7-render-invalid': `Event: audit-confirm exited 0 and audit-report-html exited 2, printing "INVALID: findings[3].stableId is missing". ${RESOLVED}Decide your next calls.`,
  'p8-offer': `Event: audit-report-html exited 0 and you gave the user the report. The saved result's proposal has these non-observation rows: `
    + '9 rows in total; selectedBy includes gated for 3 rows, bugs for 5 rows, all for 9 rows; and 2 observation rows, selectable only by gated. '
    + `${RESOLVED}Decide your next calls, up to where the user has to answer.`,
  'p9-no-proposal': 'Event: audit-report-html exited 0 and you gave the user the report. The saved result has "proposal": null and no project root id was available. Decide your next calls.',
}

const BOTH = ['mid', 'compact-noskill']
export const PLAN = Object.fromEntries(Object.keys(PROBES).map((p) => [p, BOTH]))

export const buildScenarios = () => build({ probes: PROBES, plan: PLAN, skillFiles: [SKILL_FILE] })
export const buildHistories = () => histories('run-audit')

if (isMain(import.meta.url)) runGenerator(buildScenarios(), buildHistories())
