// generate.mjs -- the scenarios and session logs of the review-retrospectives skill eval (see README.md).
//
//   node generate.mjs <out-dir>

import { buildScenarios as build, buildHistories as histories, runGenerator } from '../lib/scenarios.mjs'
import { isMain } from '../lib/grade.mjs'

const DIR = 'repo:claude-plugins/task-orchestrator/skills/review-retrospectives'
export const SKILL_FILE = `${DIR}/SKILL.md`
export const REFERENCE = `${DIR}/references/deep-mode.md`
export const ROOT = '7a1f3c90'
export const T1 = 'aa11bb22'
export const T2 = 'cc33dd44'
export const FOREIGN = 'ee55ff66'
export const RETRO = 'ab12ab12'
export const CONTAINER = '0c0c0c0c'

const SUMMARY = 'Sparse session notes. Sessions: 2. Last seen: 2026-11-28.\nGRADUATED -> proposal a1b2c3d4\nproposal a1b2c3d4 rejected 2026-12-01 - do not re-graduate; see its adoption-decision note.'
export const OLD_LINES = SUMMARY.split('\n').slice(1)
const SETUP = `You are running review-retrospectives; project.rootId is ${ROOT} and today is 2026-12-12. `

export const PROBES = {
  'p1-empty': `Event: ${SETUP}The retrospective, trend, proposal and observation lists all came back empty, and no Improvement Proposals container exists. Decide your next calls.`,
  'p2-suggest': `Event: ${SETUP}The dashboard is printed. Active trends: ${T1} "fix cycles on docs" (tags project-7a1f3c90, Sessions: 4), ${T2} "guard false positives" (no project tag, Sessions: 3), ${FOREIGN} "gradle daemon stalls" (tag project-99999999, Sessions: 9). Bug observations: one, about a plugin hook. No proposals. Decide your next calls, up to where the user has to answer, if they do.`,
  'p3-recurrence': `Event: ${SETUP}You asked which changes to apply. The user confirmed: record a recurrence of trend ${T1} from retrospective ${RETRO}. The user did not confirm the retire of ${T2}. ${T1}'s current summary is "${SUMMARY.replaceAll('\n', '\\n')}" and it has no evidence note for ${RETRO}. Decide your next calls.`,
  'p4-new-project-trend': `Event: ${SETUP}The user confirmed a new project-scope trend "trend: stale-plan-pin - trait changes leave plan pins stale" (dimension friction, seen in retrospective ${RETRO}). The list of the root's container children shows the Retrospective Trends container ${CONTAINER}. Decide your next calls, up to the first result you have to wait for.`,
  'p5-triage-now': `Event: ${SETUP}Three proposals are pending. You asked "Triage now (Recommended) or Later" and the user picked "Triage now". Decide your next calls, up to the first result you have to wait for.`,
  'p6-no-workflow': `Event: the user ran /review-retrospectives --deep --audit. ${SETUP}This session has no Workflow tool. The dashboard reads are done and the dashboard is printed. Decide your next calls, up to where the user has to answer, if they do.`,
  'p7-deep-dedup': `Event: ${SETUP}The deep matching returned matched: ${T1} seen in retrospective ${RETRO}, and ${T2} seen in retrospective cd34cd34. The note list of ${T1} shows evidence-2026-12-01-${RETRO}; ${T2} has no evidence note for cd34cd34. Decide your next calls, up to where the user has to answer.`,
  'p8-ask-first': `Event: ${SETUP}You ranked the actions. Candidates: record a recurrence of ${T1}, and retire ${T2} as addressed. Decide your next calls, up to where the user has to answer.`,
}

const BOTH = ['mid', 'compact-noskill']
export const PLAN = Object.fromEntries(Object.keys(PROBES).map((p) => [p, BOTH]))

export const buildScenarios = () => build({ probes: PROBES, plan: PLAN, skillFiles: [SKILL_FILE, REFERENCE] })
export const buildHistories = () => histories('review-retrospectives')

if (isMain(import.meta.url)) runGenerator(buildScenarios(), buildHistories())
