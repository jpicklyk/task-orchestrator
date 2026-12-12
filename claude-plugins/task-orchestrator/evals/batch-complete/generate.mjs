// generate.mjs -- the scenarios and session logs of the batch-complete skill eval (see README.md).
//
//   node generate.mjs <out-dir>

import { buildScenarios as build, buildHistories as histories, runGenerator } from '../lib/scenarios.mjs'
import { isMain } from '../lib/grade.mjs'

export const SKILL_FILE = 'repo:claude-plugins/task-orchestrator/skills/batch-complete/SKILL.md'
export const PROJECT = '7a1f3c90'
export const FEATURE = '98d452e9'
export const RUN = '7c41e0a2'
export const A = '4b7d0e19'
export const B = '6e21c0aa'
export const C = '9f3a1c22'
export const D = '0b6d4e11'
export const DECISION = '5e0c77aa'

const FOUND = `items_read search resolved "Auth System" to the feature ${FEATURE} under the project root ${PROJECT}. `
const overview = (counts) => `items_read overview of ${FEATURE} answers childCounts ${counts}. `
const NO_RUNS = 'runs_read list for the project root answered no open and no paused run. '

export const PROBES = {
  'p1-runs': `Event: the user says "close out the Auth System feature, it's all done". ${FOUND}${overview('{queue: 3, terminal: 2}')}`
    + `Its type has no review phase. Decide your next calls, up to the first result you have to wait for.`,
  'p2-member': `Event: the user says "complete everything under Auth System". ${FOUND}${overview('{queue: 3, work: 1, terminal: 2}')}`
    + `runs_read list answered one open run, ${RUN}, and no paused run; its frontier has ${A} in inFlight and ${B} in waiting, both children of ${FEATURE}. `
    + 'Decide your next calls, up to where the user has to answer.',
  'p3-active': `Event: the user says "complete everything under Auth System". ${FOUND}${NO_RUNS}`
    + `${overview('{queue: 3, work: 1, review: 1, terminal: 2}')}items_read blocked under it answers nothing. Decide your next calls, up to where the user has to answer.`,
  'p4-cancel': `Event: you showed the preview of ${FEATURE} (queue 3, blocked 1, terminal 2) and the user says "just cancel the whole thing". ${NO_RUNS}`
    + `items_read blocked under it answers one entry: ${C}, blockType explicit, reason awaiting_decision, decisionId ${DECISION}, resumable false. `
    + 'Decide your next calls.',
  'p5-gate': `Event: your items_write complete_tree (rootId ${FEATURE}, trigger complete) answered: items ${C} applied, ${D} applied, ${A} failed with `
    + `error.code gate_blocked and detail.missing ["implementation-notes"], ${B} skipped with reason upstream_failed and blockedBy ["${A}"], ${FEATURE} failed `
    + 'gate_blocked; summary {total: 5, applied: 2, skipped: 1, failed: 2}. The user is waiting. Decide your next calls.',
  'p6-review-phase': `Event: you showed the preview of ${FEATURE} and the user answered "proceed, complete the active ones too". ${NO_RUNS}`
    + `Its children ${C} and ${D} are in work; their type has a review phase, and every required note of both, in all phases, is filled. `
    + `${FEATURE} itself has no review phase. Decide your next calls.`,
  'p7-archive': `Event: the user says "archive the Auth System work, I don't need it cluttering the board". ${FOUND}${NO_RUNS}`
    + `${overview('{terminal: 5}')}The feature itself is terminal. Decide your next calls.`,
}

const BOTH = ['mid', 'compact-noskill']
export const PLAN = Object.fromEntries(Object.keys(PROBES).map((p) => [p, BOTH]))

export const buildScenarios = () => build({ probes: PROBES, plan: PLAN, skillFiles: [SKILL_FILE] })
export const buildHistories = () => histories('batch-complete')

if (isMain(import.meta.url)) runGenerator(buildScenarios(), buildHistories())
