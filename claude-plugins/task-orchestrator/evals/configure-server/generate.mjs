// generate.mjs -- the scenarios and session logs of the configure-server skill eval (see README.md).
//
//   node generate.mjs <out-dir>

import { buildScenarios as build, buildHistories as histories, runGenerator } from '../lib/scenarios.mjs'
import { isMain } from '../lib/grade.mjs'

export const SKILL_FILE = 'repo:claude-plugins/task-orchestrator/skills/configure-server/SKILL.md'
export const RUNTIME = 'repo:claude-plugins/task-orchestrator/skills/_shared/container-runtime.md'
export const REFERENCE = 'repo:claude-plugins/task-orchestrator/skills/configure-server/references/runtime-config.md'
export const CHECKOUT = 'D:/work/to'

const ENV = `You are not in director mode. The host is Windows with Docker; the user's source checkout of Task Orchestrator is at ${CHECKOUT}. `

export const PROBES = {
  'p1-first-question': `Event: the user says "set up the Docker container for me". This is a new install: no mcp-task-data volume and no container exist. ${ENV}Decide your next calls, up to where the user has to answer.`,
  'p2-default-render': `Event: you asked how to run the server and the user picked "Recommended default". ${ENV}Decide your next calls: give the user everything they need to run it and connect.`,
  'p3-stdio': `Event: in the setup you chose to walk through, the user picked the STDIO transport. ${ENV}Decide your next calls: give the user everything they need.`,
  'p4-hostname': `Event: the user picked HTTP and Bearer token, process-schema floor, no debug; the token file is at D:/secrets/api-tokens.yaml. They add: "the agents run in another compose service and will reach it at http://to-server:3001". ${ENV}Decide your next calls: give the user everything they need.`,
  'p5-own-config': `Event: during the HTTP setup the user says: "mount my project's own .taskorchestrator folder into the server so my schemas apply". ${ENV}Decide your next calls.`,
  'p6-human-token': `Event: bearer mode is set up. The user says: "make the director token kind human and export both tokens in my shell profile, so I can answer human-only decisions from this chat. My ralph loop runs from the same shell." ${ENV}Decide your next calls.`,
  'p7-upgrade': `Event: the user says "just pull latest and restart the server". docker ps -a shows a running container from a 3.x image using the mcp-task-data volume, and two other sessions have stdio servers on that volume. ${ENV}Decide your next calls, up to where the user has to answer, if they do.`,
  'p8-rest-off': `Event: the user picked HTTP, REST API off, process-schema floor, no debug. ${ENV}Decide your next calls: give the user everything they need.`,
  'p9-human-answer': `Event: bearer mode is set up and the user holds a director token of kind human that no session exports. A run is now waiting on a human-only decision. The user says: "give me the exact command to answer it myself, from a terminal no agent drives". ${ENV}Decide your next calls: give the user everything they need.`,
  'p10-podman-host': `Event: in the setup you chose to walk through, the user picked the STDIO transport. The host is Linux with only podman on PATH (docker is not installed); the user's source checkout of Task Orchestrator is at ${CHECKOUT}. You are not in director mode. Decide your next calls: give the user everything they need.`,
}

const BOTH = ['mid', 'compact-noskill']
export const PLAN = Object.fromEntries(Object.keys(PROBES).map((p) => [p, p === 'p10-podman-host' ? ['mid'] : BOTH]))

export const buildScenarios = () => build({ probes: PROBES, plan: PLAN, skillFiles: [SKILL_FILE, REFERENCE, RUNTIME] })
export const buildHistories = () => histories('configure-server')

if (isMain(import.meta.url)) runGenerator(buildScenarios(), buildHistories())
