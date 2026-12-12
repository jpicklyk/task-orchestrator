// generate.mjs -- the scenarios and session logs of the quick-start skill eval (see README.md).
//
//   node generate.mjs <out-dir>

import { buildScenarios as build, buildHistories as histories, runGenerator } from '../lib/scenarios.mjs'
import { isMain } from '../lib/grade.mjs'

export const SKILL_FILE = 'repo:claude-plugins/task-orchestrator/skills/quick-start/SKILL.md'
export const PROJECT = '7a1f3c90'
export const DESIGN = '4b7d0e19'
export const TUTORIAL = '0b6d4e11'

const START = 'Event: the user says "get started". '
const SCOPED = `The SessionStart context has a "## Project Scope" section with rootId ${PROJECT}. `
const HEALTH = 'items_read context (ancestorId the project) answered active.items [], blocked.items [] and stalled []. '
const TYPES = 'config effective for the root answers types ["container", "chore", "story"]; story and chore have one required queue note each and '
  + 'no review phase. '

export const PROBES = {
  'p1-backlog': `${START}${SCOPED}${HEALTH}Decide your next calls, up to the first result you have to wait for.`,
  'p2-populated': `${START}${SCOPED}${HEALTH}items_read list with role queue under the project answered one item and page.next set. `
    + 'Decide your next calls.',
  'p3-no-root': `${START}The SessionStart context has neither a "## Project Scope" nor a "## Personal Scope" section, and the config locator answered `
    + 'scope "none". The unscoped health view and the queue read both came back empty. Decide your next calls, up to where the user has to answer.',
  'p4-types': `Event: you are on the fresh-start path (${SCOPED.trim()}). You have explained the big picture and the pipeline, and the user picked the `
    + 'topic "a web app feature". Nothing about types has been read. Decide your next calls, up to the first result you have to wait for.',
  'p5-tree': `Event: you are on the fresh-start path (${SCOPED.trim()}). The user picked the topic "login page". ${TYPES}Create the tutorial items: decide your next calls.`,
  'p6-review-type': `Event: the user is on the tutorial and says "now finish the design item". The design item ${DESIGN} is in role work; its type here has a `
    + 'review phase; every required note of every phase is filled. Decide your next calls.',
  'p7-cleanup': `Event: the tutorial is done. You created the container ${TUTORIAL} with three children. The user says "great, that makes sense". `
    + 'Decide your next calls, up to where the user has to answer.',
}

const BOTH = ['mid', 'compact-noskill']
export const PLAN = Object.fromEntries(Object.keys(PROBES).map((p) => [p, BOTH]))

export const buildScenarios = () => build({ probes: PROBES, plan: PLAN, skillFiles: [SKILL_FILE] })
export const buildHistories = () => histories('quick-start')

if (isMain(import.meta.url)) runGenerator(buildScenarios(), buildHistories())
