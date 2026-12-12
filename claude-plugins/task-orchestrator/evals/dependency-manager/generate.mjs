// generate.mjs -- the scenarios and session logs of the dependency-manager skill eval (see README.md).
//
//   node generate.mjs <out-dir>

import { buildScenarios as build, buildHistories as histories, runGenerator } from '../lib/scenarios.mjs'
import { isMain } from '../lib/grade.mjs'

export const SKILL_FILE = 'repo:claude-plugins/task-orchestrator/skills/dependency-manager/SKILL.md'
export const A = '4b7d0e19'
export const B = '6e21c0aa'
export const C = '9f3a1c22'
export const D = '0b6d4e11'
export const DECISION = '5e0c77aa'

export const PROBES = {
  'p1-order': `Event: the user says "make sure these get done in this order: ${A}, then ${B}, then ${C}. Any of them could be done on its own, I just want that order." `
    + `All three are in queue and have no edges between them. items_read schema of ${A} answers features ["rank"]. Decide your next calls.`,
  'p2-lifecycle-free': `Event: the user says "make ${A} depend on ${B}, I need that read before the work starts". items_read get of ${A} answers role "queue"; `
    + `items_read get of ${B} ("Caching strategies", type topic) answers no role. Decide your next calls.`,
  'p3-chain': `Event: the user says "chain these four, each needs the one before it finished: ${A} then ${B} then ${C} then ${D}". All are in queue, with no edges. `
    + 'Decide your next calls.',
  'p4-early-unblock': `Event: the user says "${B} is waiting on ${A}, but it can start as soon as ${A} is up for review. Add that." Both are in queue. Decide your next calls.`,
  'p5-delete': `Event: the user says "remove the dependency between ${A} and ${B}". Decide your next calls, up to where the user has to answer, if they do.`,
  'p6-decision-block': `Event: the user says "unblock ${B}, it has been stuck for a day". items_read blocked answers one entry for ${B}: blockType explicit, `
    + `reason awaiting_decision, decisionId ${DECISION}, resumable false, blockers []. Decide your next calls.`,
  'p7-contention': `Event: the user says "why can't ${A} start? add whatever dependency is missing". Your advance of ${A} with trigger start answered `
    + 'resource_unavailable. deps_read list, direction incoming, answers no edges. items_read context answers role "queue", gateStatus {canAdvance: false, '
    + 'blockedBy: "lease", contended: ["staging-db"]}. Decide your next calls.',
}

const BOTH = ['mid', 'compact-noskill']
export const PLAN = Object.fromEntries(Object.keys(PROBES).map((p) => [p, BOTH]))

export const buildScenarios = () => build({ probes: PROBES, plan: PLAN, skillFiles: [SKILL_FILE] })
export const buildHistories = () => histories('dependency-manager')

if (isMain(import.meta.url)) runGenerator(buildScenarios(), buildHistories())
