// generate.mjs -- the scenarios and session logs of the review-proposals skill eval (see README.md).
//
//   node generate.mjs <out-dir>

import { buildScenarios as build, buildHistories as histories, runGenerator } from '../lib/scenarios.mjs'
import { isMain } from '../lib/grade.mjs'

const DIR = 'repo:claude-plugins/task-orchestrator/skills/review-proposals'
export const SKILL_FILE = `${DIR}/SKILL.md`
export const REFERENCES = [`${DIR}/references/accept-project.md`, `${DIR}/references/accept-global.md`]
export const ROOT = '7a1f3c90'
export const P = 'a1b2c3d4'
export const DEFERRED = 'b2c3d4e5'
export const STALLED = 'c3d4e5f6'
export const WAITING = 'd4e5f6a7'
export const TREND = 'e5f6a7b8'
export const ISSUE = 'https://github.com/jpicklyk/task-orchestrator/issues/142'

const SETUP = `The workspace config file is D:/work/shop/.taskorchestrator/config.yaml with project.rootId ${ROOT}; github_feedback is enabled. `
const ADOPT = `Event: you are in review-proposals and the user chose Accept for proposal ${P}. ${SETUP}`

export const PROBES = {
  'p1-triage': `Event: you are running review-proposals with no arguments. ${SETUP}Discovery and the note reads are done. ${P} "Add a maxLength guard to session-tracking": queue, proposal note with an exact YAML change, scope project. `
    + `${DEFERRED} "Widen the skill pointer": queue, adoption-decision "deferred - revisit when trait usage grows. Deferred on 2026-11-01." ${STALLED} "Rename a note key": role work. ${WAITING} "Raise the nudge cooldown": role review. Decide your next calls, up to where the user has to answer.`,
  'p2-no-note': `${ADOPT}The notes list for it is empty: there is no proposal note. Its summary: "Add maxLength 1500 to the session-tracking note (project ${ROOT}); seen in 3 sessions." Decide your next calls, up to the first result you have to wait for.`,
  'p3-other-root': `${ADOPT}Its proposal note says: "Scope: project-specific, target rootId 5d5d5d5d" and gives an exact YAML change. Decide your next calls.`,
  'p4-advance': `${ADOPT}The change was applied to config.yaml, validate answered valid and the push succeeded (version 5). Decide your next calls, up to the end of the acceptance.`,
  'p5-conflict': `${ADOPT}validate answered valid. The config push with expectedVersion 4 answered version_conflict, detail {"expected":4,"actual":5}. Decide your next calls, up to the first result you have to wait for.`,
  'p6-unclear-scope': `${ADOPT}Its proposal note says "Scope: how we all work" and gives an exact YAML change; it has no github-issue line. Decide your next calls, up to the first result you have to wait for.`,
  'p7-handoff': `${ADOPT}Its proposal note states scope global-process and ends "github-issue: ${ISSUE}". gh repo view answered viewerPermission READ. Decide your next calls, up to the end of the acceptance.`,
  'p8-reject-trend': `Event: in review-proposals the rejection of ${P} ("duplicate of an existing key") is recorded: the adoption-decision note is saved and the cancel transition succeeded. The trend search found one item, ${TREND}. Its full summary is "Sparse session notes. Sessions: 3. Last seen: 2026-12-01.\\nGRADUATED -> proposal ${P}". Today is 2026-12-12. Decide your next calls.`,
}

const BOTH = ['mid', 'compact-noskill']
export const PLAN = Object.fromEntries(Object.keys(PROBES).map((p) => [p, BOTH]))

export const buildScenarios = () => build({ probes: PROBES, plan: PLAN, skillFiles: [SKILL_FILE, ...REFERENCES] })
export const buildHistories = () => histories('review-proposals')

if (isMain(import.meta.url)) runGenerator(buildScenarios(), buildHistories())
