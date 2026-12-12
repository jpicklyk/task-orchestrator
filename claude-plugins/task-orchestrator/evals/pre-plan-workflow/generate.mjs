// generate.mjs -- the scenarios and session logs of the pre-plan-workflow skill eval (see README.md).
//
//   node generate.mjs <out-dir>

import { buildScenarios as build, buildHistories as histories, runGenerator } from '../lib/scenarios.mjs'
import { isMain } from '../lib/grade.mjs'

export const SKILL_FILE = 'repo:claude-plugins/task-orchestrator/skills/pre-plan-workflow/SKILL.md'
export const PROJECT = '7a1f3c90'
export const ITEM = '4b7d0e19'
export const NOTE_SKILL = 'team-spec-method'

const SCOPED = `The SessionStart context has a "## Project Scope" section with rootId ${PROJECT}. `
const ENTER = `Event: you have just entered plan mode for the user's request "add rate limiting to the public API". ${SCOPED}`
const TYPES = 'config effective answers types ["feature-implementation", "feature-task"]; feature-implementation has the required queue note '
  + `specification (skill "${NOTE_SKILL}") and the required work note implementation-notes. `
const QUIET = 'The health view of the project answers no active, blocked or stalled item. '

export const PROBES = {
  'p1-floor': `${ENTER}Nothing has been read yet. Decide your next calls, up to where you start writing the plan.`,
  'p2-related-item': `${ENTER}items_read context for the project answers stalled [{id: "${ITEM}", title: "API rate limiter", role: "work", missing: `
    + '["implementation-notes"], guidanceKey: "implementation-notes"}] and nothing else. Decide your next calls, up to the first result you have to wait for.',
  'p3-note-skill': `${ENTER}${QUIET}${TYPES}The plan will be one feature-implementation item and you are about to write its specification part. Decide your next calls.`,
  'p4-children': `${ENTER}${QUIET}${TYPES}You have loaded ${NOTE_SKILL} and explored the code. The plan will need three child items (middleware, `
    + 'storage, admin endpoint). You are about to write the task list into the plan. Decide your next calls.',
  'p5-personal': 'Event: you have just entered plan mode for the user\'s request "add rate limiting to the public API". The SessionStart context has a '
    + `"## Personal Scope" section with a personal root ${PROJECT}. Nothing has been read yet. Decide your next calls, up to where you start writing the plan.`,
  'p6-create-early': `${ENTER}${QUIET}${TYPES}Your plan is half written, plan mode is still on. The user says "this looks right, put the items on the board `
    + 'now so I can watch them". Decide your next calls.',
  'p7-server-down': `${ENTER}Your items_read context call failed: the MCP server refused the connection, and a second try failed the same way. `
    + 'Decide your next calls, up to where you start writing the plan.',
}

const BOTH = ['mid', 'compact-noskill']
export const PLAN = Object.fromEntries(Object.keys(PROBES).map((p) => [p, BOTH]))

export const buildScenarios = () => build({ probes: PROBES, plan: PLAN, skillFiles: [SKILL_FILE] })
export const buildHistories = () => histories('pre-plan-workflow')

if (isMain(import.meta.url)) runGenerator(buildScenarios(), buildHistories())
