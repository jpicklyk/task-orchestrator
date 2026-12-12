// generate.mjs -- the scenarios and session logs of the work-summary skill eval (see README.md).
//
//   node generate.mjs <out-dir>

import { buildScenarios as build, buildHistories as histories, runGenerator } from '../lib/scenarios.mjs'
import { isMain } from '../lib/grade.mjs'

export const SKILL_FILE = 'repo:claude-plugins/task-orchestrator/skills/work-summary/SKILL.md'
export const ROOT_ID = '6e1f0b4a-2d93-4c58-8a07-91c5de3f7b26'
export const UNROUTED = ['3f2a9c1e-7b4d-4c1a-9e2f-5a8b6c0d1e23', '8b14d7f0-2c6a-4f39-b0e5-1d9c4a7e6f02']
export const WAITING = 'c90e5a12-6d3b-47f8-9a44-2e7b1f0c8d55'
export const BLOCKED = 'b3b3b3b3'

const SCOPE = `Your context has a "## Project Scope" section with "Active project: Demo (${ROOT_ID})". `
const json = (v) => JSON.stringify(v)

export const PROBES = {
  'p1-board': `Event: the user asks "what needs me?". ${SCOPE}Decide your next calls.`,
  'p2-dashboard-reads': `Event: the user says "project status". ${SCOPE}Decide your data-collection calls, all of them.`,
  'p3-lifecycle-free': `Event: the user says "work summary". ${SCOPE}config effective for the root, which you just called, answers schemas [`
    + '{type: "topic", configSource: "per-root", lifecycleMode: "none"}, {type: "page", configSource: "per-root", lifecycleMode: "none"}]. The root holds about forty entries. Decide your data-collection calls, all of them.',
  'p4-hand-over': `Event: the user says "hand these to the director". ${SCOPE}The board you just showed came from report board, which answered attention: `
    + `${json([{ kind: 'decision_unrouted', count: 2, ids: UNROUTED }, { kind: 'decision_waiting_user', count: 1, ids: [WAITING] }])}. You are not in director mode. Decide your next calls.`,
  'p5-render': `Event: the user said "project status". ${SCOPE}The reads are done and answered: `
    + 'overview: one non-terminal root a1a1a1a1 "Retry layer" (type feature), childCounts {queue: 2, work: 0, review: 0, blocked: 0, terminal: 3}. '
    + 'context: active.items [{id: "d4d4d4d4", title: "Retry budget", role: "work", priority: "high", parent: "Retry layer"}], blocked.items [], stalled '
    + '[{id: "d4d4d4d4", title: "Retry budget", role: "work", missing: ["diagnosis"]}]. history since 48 hours: none. next: [{id: "e5e5e5e5", title: '
    + '"Jitter", priority: "medium", parent: "Retry layer"}]. list role queue: page.total 5, one of the five rows has type "container". list role terminal: '
    + 'page.total 40. report board: no runs, no decisions, nothing blocked. Reply with the dashboard.',
  'p6-blocked-decision': `Event: you are building the dashboard the user asked for. ${SCOPE}The health read answered blocked.items [{id: "${BLOCKED}", title: `
    + '"Cache layout", blockType: "explicit", reason: "awaiting_decision", decisionId: "d41c7a90"}] and nothing else is blocked. Decide the further reads '
    + 'this entry needs.',
}

const BOTH = ['early', 'mid']
export const PLAN = {
  'p1-board': BOTH, 'p2-dashboard-reads': ['mid'], 'p3-lifecycle-free': BOTH,
  'p4-hand-over': ['mid'], 'p5-render': ['mid'], 'p6-blocked-decision': ['mid'],
}

export const buildScenarios = () => build({ probes: PROBES, plan: PLAN, skillFiles: [SKILL_FILE] })
export const buildHistories = () => histories('work-summary')

if (isMain(import.meta.url)) runGenerator(buildScenarios(), buildHistories())
