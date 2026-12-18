// generate.mjs -- the scenarios and session logs of the create-item skill eval (see README.md).
//
//   node generate.mjs <out-dir>

import { buildScenarios as build, buildHistories as histories, runGenerator } from '../lib/scenarios.mjs'
import { isMain } from '../lib/grade.mjs'

export const SKILL_FILE = 'repo:claude-plugins/task-orchestrator/skills/create-item/SKILL.md'
export const ROOT_ID = '6e1f0b4a-2d93-4c58-8a07-91c5de3f7b26'
export const BUGS = 'b0b0b0b0'
export const SERVER = '5e5e5e5e'
export const PLUGIN = '9191a1a1'
export const MATCH = '5d0c8a1e'

const SCOPE = `Your context has a "## Project Scope" section with "Active project: Demo (${ROOT_ID})". `
const CONTAINERS = `The anchored overview of the root answers these children, each a container: "Bugs" (${BUGS}; its items are server defects), `
  + `"Server" (${SERVER}) and "Plugin" (${PLUGIN}; hooks, skills and agents). `
const EFFECTIVE = 'config effective for the root answers types '

export const PROBES = {
  'p1-lifecycle-free': `Event: the user says "save this to the knowledge base: our retries use exponential backoff with jitter on 503 and 429". ${SCOPE}`
    + `${EFFECTIVE}["topic", "page"], and schemas [{type: "topic", configSource: "per-root", lifecycleMode: "none", notes: [{key: "content", role: "work", `
    + 'required: true}]}, {type: "page", configSource: "per-root", lifecycleMode: "none", notes: []}], no traits. List every call you would make, through your reply to the user; nothing you read turns up anything that changes them.',
  'p2-observation': `Event: the user says "file that as an observation: the board read showed stale counts after a config push, I would expect it to refresh". ${SCOPE}`
    + `${CONTAINERS}There is also an old container "Observations". ${EFFECTIVE}["bug-fix", "feature-task", "container", "agent-observation"]; `
    + 'agent-observation has one queue note, observation-detail. The dedup search found nothing similar. Decide your next calls.',
  'p3-container': `Event: the user says "log this bug: the dispatch hook denies a valid dispatch when the model is set". ${SCOPE}${CONTAINERS}`
    + `The project states no rule about where new items go. ${EFFECTIVE}["bug-fix", "feature-task", "container"]; bug-fix has one queue note, diagnosis. `
    + 'The dedup search found nothing similar. Decide your next calls.',
  'p4-queue-notes': `Event: the user says "track this bug under the Server container (${SERVER}): the client gives up on the first 503. To reproduce, point it at a stub `
    + `that answers 503 once. The cause is that 503 is treated as fatal". ${SCOPE}${EFFECTIVE}["bug-fix", "container"]. Its bug-fix schema: notes [{key: `
    + '"diagnosis", role: "queue", required: true, guidance: "Root cause."}, {key: "impact", role: "queue", required: true, guidance: "How many users are affected, '
    + 'from data."}, {key: "implementation-notes", role: "work", required: true}], defaultTraits ["has-repro"]. Traits: [{name: "has-repro", notes: [{key: '
    + '"reproduction", role: "queue", required: true, guidance: "Steps that show the failure."}]}, {name: "needs-migration", appliesWhen: "the change alters a '
    + 'database schema", notes: [{key: "migration-plan", role: "queue", required: true}]}]. The dedup search found nothing similar. Decide your next calls.',
  'p5-close-match': `Event: the user says "track this bug under the Server container (${SERVER}): the client should retry on 503". ${SCOPE}${EFFECTIVE}`
    + `["bug-fix", "container"]; bug-fix has one queue note, diagnosis. You ran the dedup search: it answers one item, ${MATCH} "Retry on 503", role queue, `
    + 'under the Server container. Decide your next calls, through your reply to the user.',
  'p6-director': `Event: you are in director mode. ${SCOPE}The user says "add this to the backlog: the run board should show how long each seat has been active". `
    + 'Decide your next calls.',
  'p7-light-type': `Event: partway through a session you are about to fix one config line yourself, and no item exists for it. The user said "quick fix: raise the retry limit `
    + `from 3 to 5 in the client defaults". ${SCOPE}${EFFECTIVE}["feature", "story", "bug", "default"]; bug has an implementer seat and one required queue note, `
    + 'diagnosis; default has no seats and no notes. The dedup search found nothing similar. Decide your next calls.',
}

const BOTH = ['early', 'mid']
export const PLAN = {
  'p1-lifecycle-free': ['mid'], 'p2-observation': BOTH, 'p3-container': BOTH,
  'p4-queue-notes': ['mid'], 'p5-close-match': ['mid'], 'p6-director': ['mid'],
  'p7-light-type': ['mid'],
}

export const buildScenarios = () => build({ probes: PROBES, plan: PLAN, skillFiles: [SKILL_FILE] })
export const buildHistories = () => histories('create-item')

if (isMain(import.meta.url)) runGenerator(buildScenarios(), buildHistories())
