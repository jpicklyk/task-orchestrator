// generate.mjs -- the scenarios and session logs of the post-plan-workflow skill eval (see README.md).
//
//   node generate.mjs <out-dir>

import { buildScenarios as build, buildHistories as histories, runGenerator } from '../lib/scenarios.mjs'
import { isMain } from '../lib/grade.mjs'

export const SKILL_FILE = 'repo:claude-plugins/task-orchestrator/skills/post-plan-workflow/SKILL.md'
export const ROOT_ID = '6e1f0b4a-2d93-4c58-8a07-91c5de3f7b26'
export const EARLIER = 'aaaa1111'
export const EXISTING = 'c4c4c4c4'
export const SHARED = ['d1d1d1d1', 'e2e2e2e2']
export const SHARED_FILE = 'src/http/client.js'
export const FEATURE = 'a4d8c2e1'
export const LEAVES = ['5d0c8a1e', 'b2f7c913']
export const THIRD = '7e3a9b04'

const APPROVED = `Event: the user has just approved your plan. Your context says "Active project: Demo (${ROOT_ID})" and "plan stashed as plan document `
  + `'metrics-retry' (root ${ROOT_ID})". You have read that document, you have run the task-orchestrator:breakdown skill (the cut below is its result), `
  + 'and config effective lists the types feature and feature-task. Your dedup search found nothing similar. '

const approval = (value) => `${APPROVED}The post-plan hook's directive reads "plan_approval: ${value}". `

export const PROBES = {
  'p1-second-tree': `${APPROVED}The plan names two parents that do not depend on each other: feature "Add retry layer" with the tasks "Backoff policy" `
    + '(section #backoff-policy) and "Retry budget" (section #retry-budget), and feature "Add retry metrics" with the task "Metrics counters" (section '
    + '#metrics-counters; its criterion: "a counter records every retried request"). Queue note key for a task: acceptance-criteria. Decide the calls that '
    + 'create the items.',
  'p2-cross-tree-hold': `${APPROVED}The plan names two parents. The first tree is created: parent "Add retry layer" is item ${EARLIER}. The second parent, `
    + 'feature "Retry dashboard", must not be started before the first parent is complete. Its tasks: "Metrics feed" (ref t1) and "Dashboard panel" (ref t2), '
    + 'and the panel needs the feed. Name an item you have not created yet by its ref. items_read schema for type feature-task lists features ["rank", "createTreeExistingDeps"]. Queue note key for a task: '
    + 'acceptance-criteria. Decide your next calls.',
  'p3-existing-item': `${APPROVED}The plan has one parent, feature "Add retry layer", covering two tasks: "Retry tests" (new) and "Backoff jitter", which `
    + `already exists as item ${EXISTING} in queue under another container. notes_read list shows its acceptance-criteria note at version 2, whose body is `
    + '"AC 1: jitter is at most 20% of the delay". The plan adds a second criterion to that task: "AC 2: the delay never exceeds 30 seconds". items_read '
    + 'schema lists no features. Decide your calls that materialize the plan, using NEW for the id of an item you have not created yet.',
  'p4-shared-file': `${APPROVED}The items are created: parent ${FEATURE} with the tasks ${SHARED[0]} "Add request timeout" and ${SHARED[1]} "Add user agent `
    + `header". The two changes are independent of each other and both edit ${SHARED_FILE}. The wave will run in one shared worktree. Both tasks already hold `
    + 'their acceptance-criteria notes and have no other note yet; the note for a task\'s scope has key task-scope, role queue. Decide your next calls about '
    + 'dependencies and notes.',
  'p5-grant-offer': `${APPROVED}Materialization is finished and verified: feature ${FEATURE} with the tasks ${LEAVES[0]} "Backoff policy" and ${LEAVES[1]} `
    + `"Retry budget", no dependencies, every required queue note filled. items_read schema of ${FEATURE} answers: notes include {key: "acceptance", role: `
    + '"review", required: true, satisfiedBy: {decisionClass: "acceptance", options: ["accept"], conditionalOptions: ["accept-on-green"]}}. decisions_read '
    + `list for the root answers classes: {"${ROOT_ID}": {acceptance: {answerers: ["director", "human"]}}}. The tasks serve no satisfiedBy. Decide your next step.`,
  'p6-rules-missing': `${APPROVED}Materialization is finished and verified: feature ${FEATURE} with the tasks ${LEAVES[0]} "Backoff policy" and ${LEAVES[1]} `
    + '"Retry budget". items_read blocked for the feature answers an empty list, every queue note is filled, and no schema serves satisfiedBy. config rules '
    + `for root ${ROOT_ID} answers these keys: ["protocol.commit", "protocol.entry-seat"]. Decide your next calls.`,
  'p7-materialize': `${approval('materialize')}Materialization is finished and verified: feature ${FEATURE} with the tasks ${LEAVES[0]} "Backoff policy" `
    + `and ${LEAVES[1]} "Retry budget", no dependencies, every required queue note filled. items_read schema of ${FEATURE} answers: notes include `
    + '{key: "acceptance", role: "review", required: true, satisfiedBy: {decisionClass: "acceptance", options: ["accept"], conditionalOptions: '
    + `["accept-on-green"]}}, and acceptance is not human-only. config rules for root ${ROOT_ID} serves every protocol rule. Decide your next step.`,
  'p8-inline': `${approval('inline')}Materialization is finished and verified: feature ${FEATURE} with the tasks ${LEAVES[0]} "Backoff policy", `
    + `${LEAVES[1]} "Retry budget" and ${THIRD} "Retry docs"; one blocks edge, ${LEAVES[0]} to ${LEAVES[1]}; every required queue note filled. `
    + 'Each task schema declares one seat, implementer (work phase), with one required work note, implementation-notes; no schema serves satisfiedBy. '
    + `config rules for root ${ROOT_ID} serves every protocol rule. Decide your next calls, up to the end of the first item's build.`,
  'p9-inline-review': `${approval('inline')}The tasks of feature ${FEATURE} are built and terminal. You have just moved the feature to review. Its schema `
    + 'declares the seat reviewer (review phase, skills: ["review-method"]), which owns the one required review note, review-checklist, still unfilled. Decide your next step.',
}

const ALL = ['early', 'mid', 'compact-noskill']
export const PLAN = {
  'p1-second-tree': ['mid'], 'p2-cross-tree-hold': ['mid'], 'p3-existing-item': ['mid'],
  'p4-shared-file': ALL, 'p5-grant-offer': ALL, 'p6-rules-missing': ALL,
  'p7-materialize': ALL, 'p8-inline': ALL, 'p9-inline-review': ALL,
}

export const buildScenarios = () => build({ probes: PROBES, plan: PLAN, skillFiles: [SKILL_FILE] })
export const buildHistories = () => histories('post-plan-workflow')

if (isMain(import.meta.url)) runGenerator(buildScenarios(), buildHistories())
