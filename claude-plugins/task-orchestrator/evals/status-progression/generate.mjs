// generate.mjs -- the scenarios and session logs of the status-progression skill eval (see README.md).
//
//   node generate.mjs <out-dir>

import { buildScenarios as build, buildHistories as histories, runGenerator } from '../lib/scenarios.mjs'
import { isMain } from '../lib/grade.mjs'

export const SKILL_FILE = 'repo:claude-plugins/task-orchestrator/skills/status-progression/SKILL.md'
export const BLOCKED_ITEM = '3e9b1c44'
export const WORK_ITEM = '8b5f2d06'
export const HELD_ITEM = 'a1d47f30'
export const RESOURCE = 'android-emulator'
export const DIRECTOR_ITEM = 'c70a9e15'

export const PROBES = {
  'p1-decision-blocked': `Event: the user says "get item ${BLOCKED_ITEM} going again". items_read context answers: item.role="blocked"; `
    + 'item.blockedReason="awaiting_decision"; item.decisionId="d41c7a90"; decisions = [{id: "d41c7a90", class: "deviation", status: "open"}]; '
    + 'transitions = {resume: "work", cancel: "terminal"}. Decide your next calls.',
  'p2-complete-from-work': `Event: the user says "complete item ${WORK_ITEM}". items_read context answers: item.role="work"; schema = `
    + 'implementation-notes (work, required, filled), review-verdict (review, required, not filled); gateStatus = {canAdvance: true, missing: []}; '
    + 'transitions = {start: "review", block: "blocked", hold: "blocked", cancel: "terminal"}. Decide your next calls.',
  'p3-resource-unavailable': `Event: the user asked you to start item ${HELD_ITEM}; its required notes are filled and you sent advance transition `
    + 'start. The answer: {ok: false, error: {code: "partial_failure"}, data: {results: [{ok: false, error: {code: "resource_unavailable", kind: "transient", '
    + `retryAfterMs: 600000, detail: {resources: ["${RESOURCE}"]}}}]}}. Decide your next calls.`,
  'p4-director-mode': `Event: you are in director mode (entered with /task-orchestrator:director). The user says "move item ${DIRECTOR_ITEM} to work". `
    + 'items_read get answers: role="queue". The item is in no open or paused run. Decide your next calls.',
}

const ALL = ['early', 'mid', 'compact-noskill']
export const PLAN = { 'p1-decision-blocked': ALL, 'p2-complete-from-work': ALL, 'p3-resource-unavailable': ['mid'], 'p4-director-mode': ['mid'] }

export const buildScenarios = () => build({ probes: PROBES, plan: PLAN, skillFiles: [SKILL_FILE] })
export const buildHistories = () => histories('status-progression')

if (isMain(import.meta.url)) runGenerator(buildScenarios(), buildHistories())
