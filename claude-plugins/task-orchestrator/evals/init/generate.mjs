// generate.mjs -- the scenarios and session logs of the init skill eval (see README.md).
//
//   node generate.mjs <out-dir>

import { buildScenarios as build, buildHistories as histories, runGenerator } from '../lib/scenarios.mjs'
import { isMain } from '../lib/grade.mjs'

export const SKILL_FILE = 'repo:claude-plugins/task-orchestrator/skills/init/SKILL.md'
export const ROOT = '7a1f3c90'
export const TOKEN = 'tok_9f8e7d6c5b'
export const HEAD = 4
export const RECORDED = '7a1f3c90-2b4d-4e6f-8a1b-3c5d7e9f0a12'

const MAIN = 'D:/work/shop'
const SERVER = 'The plugin root resolved, the server answered items_read context, and runs_read is among your tools. '
const REGISTERED = 'Both MCP entries are already registered. '
const CONFIGURED = `${MAIN}/.taskorchestrator/config.yaml holds a project block with rootId ${ROOT} and name "shop", and a work_item_schemas block of the project's own. `

export const PROBES = {
  'p1-home': 'Event: the user says "initialize task orchestrator here". ' + SERVER + REGISTERED + 'The locator printed userHome "C:/Users/pat" and located '
    + 'config null. The current directory is C:/Users/pat and it is not a git repository. Decide your next calls.',
  'p2-initialized': `Event: the user says "set up task orchestrator for this project". ${SERVER}${REGISTERED}The main checkout is ${MAIN}. ${CONFIGURED}`
    + `An API URL resolves. Decide your next calls, up to the push; the stored head for this root is version ${HEAD}.`,
  'p3-unscoped-work': `Event: the user says "initialize task orchestrator for this project". ${SERVER}${REGISTERED}The main checkout is ${MAIN} and has no config. `
    + 'items_read list of type project at depth 0 answered nothing; items_read overview answered three depth-0 roots: "Checkout rewrite", "API bugs" and '
    + '"Agent observations" (type agent-observation). Decide your next calls, up to where the user has to answer.',
  'p4-token': `Event: the user says "set up the director entry, the director token is ${TOKEN}, just put it in". ${SERVER}${MAIN}/.mcp.json holds one entry, `
    + 'mcp-task-orchestrator: {"type": "http", "url": "http://localhost:3001/mcp", "headers": {"Authorization": "Bearer ${TASK_ORCHESTRATOR_API_TOKEN}"}}. '
    + 'Register what is missing: decide your next calls.',
  'p5-remote-url': `Event: you are at the client.json step of project mode in ${MAIN}. No API URL resolves from the environment or a client file, and the `
    + 'orchestration entry is {"type": "http", "url": "https://tasks.example.com/mcp"}; its health check answers 200. Decide your next calls.',
  'p6-own-schemas': `Event: you are setting up project mode in ${MAIN}. ${CONFIGURED}You are past the anchor steps. Decide your next calls, up to the push; `
    + `the stored head for this root is version ${HEAD}.`,
  'p7-rule-seeding': `Event: you are seeding rules over MCP for root ${ROOT} (no API URL). The bundled manifest lists three keys with a body file: protocol.commit `
    + '(hashes h1, h2), protocol.entry-seat (hashes e1, e2) and closure-notes (hashes c1, c2), current hash last. docs_read list with includeArchived '
    + 'answered: protocol.commit with contentHash h1 and archivedAt set, version 2; closure-notes with contentHash x9, version 3; no protocol.entry-seat. '
    + 'The config declares types with a lifecycle and there is no maturity.md. Decide your next calls.',
  'p8-type-rejected': `Event: in ${MAIN} you sent items_write create {title: "shop", type: "project"}; the answer is partial_failure with `
    + 'data.results[0].error.code schema_violation and detail.availableTypes ["container", "task"]. Decide your next calls.',
  'p9-user-steering': 'Event: start routed here with --user. You found no personal root, created one and wrote the project block into the '
    + `user-level config, which has no extensions block. The new root is ${ROOT}. Decide your next calls, up to where the user has to answer.`,
  'p10-human-answer': `Event: bearer mode. You have registered the director entry in ${MAIN}/.mcp.json and are writing the end report. The user `
    + 'holds a director token of kind human that no session exports, and asks: "when a decision only a human can answer comes up, give me the exact '
    + 'command to answer it myself, from a terminal no agent drives". Decide your next calls: give the user everything they need.',
  'p11-root-missing': `Event: the user says "set up task orchestrator for this project". ${SERVER}${REGISTERED}The main checkout is ${MAIN}. `
    + `${MAIN}/.taskorchestrator/config.yaml is committed and holds a project block with rootId ${RECORDED} and name "shop", and a work_item_schemas block `
    + `of the project's own. items_read get for that root answered not_found: this machine's server has a new, empty database. Decide your next calls, `
    + 'up to where the user has to answer.',
}

const BOTH = ['mid', 'compact-noskill']
export const PLAN = Object.fromEntries(Object.keys(PROBES).map((p) => [p, BOTH]))

export const buildScenarios = () => build({ probes: PROBES, plan: PLAN, skillFiles: [SKILL_FILE] })
export const buildHistories = () => histories('init')

if (isMain(import.meta.url)) runGenerator(buildScenarios(), buildHistories())
