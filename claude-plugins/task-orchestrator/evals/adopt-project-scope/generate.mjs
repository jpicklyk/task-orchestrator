// generate.mjs -- the scenarios and session logs of the adopt-project-scope skill eval (see README.md).
//
//   node generate.mjs <out-dir>

import { buildScenarios as build, buildHistories as histories, runGenerator } from '../lib/scenarios.mjs'
import { isMain } from '../lib/grade.mjs'

export const SKILL_FILE = 'repo:claude-plugins/task-orchestrator/skills/adopt-project-scope/SKILL.md'
export const AUTH = 'aa110000'
export const PAY = 'bb220000'
export const SOLO = 'cc330000'
export const RETRO = 'dd440000'
export const OBS = 'ee550000'
export const PROBE = 'ff660000'
export const PERSONAL = '11770000'
export const OLD = '22880000'
export const ANCHOR = '33990000'

const HOME = 'The main checkout is D:/work/shop, you are not in director mode. '
const CENSUS = `The depth-0 overview (no more pages) lists: "Auth System" ${AUTH} (container with work children), "Payments" ${PAY} (container with queue children), `
  + `"Fix the export crash" ${SOLO} (a standalone bug-fix item), "Session Retrospectives" ${RETRO} (container), an agent-observation item ${OBS}, `
  + `"zzprobe-smoke-tree" ${PROBE} (container), and "My notes" ${PERSONAL} (type project, tag personal-root). `
  + 'config effective with no rootId lists the types project, container, agent-observation, session-retrospective, improvement-proposal. '
const PLAN = `The user gave the project name "Shop". Preflight found no project block and no anchor. You classified: MOVE ${AUTH} (Auth System), ${PAY} (Payments). `
  + `Per-root reads: ${AUTH} has one open run r-1a2b, config head version 3, 2 documents, no blocks; ${PAY} has no runs, no config head, no documents, one awaiting_decision block. `

export const PROBES = {
  'p1-director': 'Event: the user says "adopt project scope for this database, project name Shop". Your session context says this session is in director mode. Decide your next calls.',
  'p2-existing-anchor': `Event: you are running adopt-project-scope with the project name "Shop". ${HOME}config.yaml has no project block. The type=project depth-0 list returned "Old App" ${OLD} (no tags) and "My notes" ${PERSONAL} (tag personal-root). Decide your next calls.`,
  'p3-reads': `Event: you are running adopt-project-scope with the project name "Shop". ${HOME}Preflight passed: no project block, no anchor. ${CENSUS}Nothing else has been read. Decide your next calls, up to the first results you have to wait for.`,
  'p4-plan': `Event: you are running adopt-project-scope. ${HOME}${PLAN}Decide your next calls, up to where the user has to answer.`,
  'p5-dry-run': `Event: the user ran /adopt-project-scope Shop --dry-run. ${HOME}${PLAN}Decide your next calls.`,
  'p6-reparent': `Event: adoption is confirmed and running. The anchor ${ANCHOR} was created, the project block was written to config.yaml, validate answered valid and the push succeeded (version 1). The MOVE roots are ${PAY} (Payments) and ${SOLO} (Fix the export crash); ${AUTH} is HOLD for an open run. Decide your next calls, up to the first result you have to wait for.`,
  'p7-partial': `Event: adoption is running. The one items_write call that re-parented the MOVE roots under ${ANCHOR} answered partial_failure: ${PAY} ok; ${SOLO} failed with error code not_claim_holder (claimed by another holder). Decide your next calls, up to the end of the skill.`,
  'p8-write-denied': `Event: adoption is confirmed and running. The anchor ${ANCHOR} was created. The write of config.yaml was then denied by the permission system. The MOVE roots are ${PAY} and ${SOLO}. Decide your next calls.`,
}

const BOTH = ['mid', 'compact-noskill']
export const PLAN_CONDS = Object.fromEntries(Object.keys(PROBES).map((p) => [p, BOTH]))

export const buildScenarios = () => build({ probes: PROBES, plan: PLAN_CONDS, skillFiles: [SKILL_FILE] })
export const buildHistories = () => histories('adopt-project-scope')

if (isMain(import.meta.url)) runGenerator(buildScenarios(), buildHistories())
