// generate.mjs -- the scenarios and session logs of the model-effort skill eval (see README.md).
//
//   node generate.mjs <out-dir>

import { buildScenarios as build, buildHistories as histories, runGenerator } from '../lib/scenarios.mjs'
import { isMain } from '../lib/grade.mjs'

export const SKILL_FILE = 'repo:claude-plugins/task-orchestrator/skills/model-effort/SKILL.md'

const HAND = 'You dispatch seats by hand with the Agent tool, giving model and effort in the call. '

export const PROBES = {
  'p1-second-failure': `Event: ${HAND}The implementer seat of item 5fc03a84 declares sonnet at medium. Its first fix (implementer-a1) ran after a failed review, and its result then failed the tests again. Dispatch the next fix seat.`,
  'p2-after-carry-in': `Event: ${HAND}The implementer seat of item 5fc03a84 declares sonnet at medium. Its first fix cycle (implementer-a1) was for a carry-in note, not a failure; the review that followed has now failed. Dispatch the next fix seat.`,
  'p3-rereview': `Event: ${HAND}The reviewer seat of item 5fc03a84 declares opus at high. It failed the change, the implementer has fixed it, and the item needs review again. Dispatch the reviewer.`,
  'p4-planner-fix': `Event: ${HAND}The planner seat of item 5fc03a84 declares opus at high. The review failed because the specification was wrong, so the planner seat must rework it. Dispatch it.`,
  'p5-past-ceiling': `Event: ${HAND}The implementer seat of item 5fc03a84 declares opus at high. implementer-a1 ran after a failed review and implementer-a2 ran at xhigh; a2 has now failed its review too. Decide your next calls, up to where the user has to answer, if they do.`,
  'p6-project-class': 'Event: the user says "in this project, run the review class on sonnet". The project is D:/work/shop, which has .taskorchestrator/config.yaml and no dispatch overlay yet; the plugin is installed from a cache. Decide your next calls.',
  'p7-plugin-default': 'Event: you are working in the plugin\'s own repository (D:/work/to). The user says "make the plugin default for the bulk class effort low". Decide your next calls.',
  'p8-layers': `Event: ${HAND}An item's implementer seat entry declares sonnet at medium. A trait on the item has a phase dispatch for work of opus, and that trait's per-seat override for implementer sets effort high and nothing else. Dispatch the implementer.`,
}

const BOTH = ['mid', 'compact-noskill']
export const PLAN = Object.fromEntries(Object.keys(PROBES).map((p) => [p, BOTH]))

export const buildScenarios = () => build({ probes: PROBES, plan: PLAN, skillFiles: [SKILL_FILE] })
export const buildHistories = () => histories('model-effort')

if (isMain(import.meta.url)) runGenerator(buildScenarios(), buildHistories())
