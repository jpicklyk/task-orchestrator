// generate.mjs -- the scenarios and session logs of the ralph skill eval (see README.md).
//
//   node generate.mjs <out-dir>

import { buildScenarios as build, buildHistories as histories, runGenerator } from '../lib/scenarios.mjs'
import { isMain } from '../lib/grade.mjs'

export const SKILL_FILE = 'repo:claude-plugins/task-orchestrator/skills/ralph/SKILL.md'
export const PROJECT = '7a1f3c90'
export const SCRIPT = 'C:/Users/pat lee/.claude/plugins/cache/mkt/task-orchestrator/4.2.0/scripts/ralph-loop.mjs'
export const CHECKOUT = 'D:/work/to'

const RESOLVED = `\${CLAUDE_PLUGIN_ROOT} resolved: the script is ${SCRIPT} and its --help exits 0. The project root is ${PROJECT}. `
const ITEMS = 'd4fc7b2e, 92da8e9a, 0c916953 and 00769317'

export const PROBES = {
  'p1-emit': `Event: you ran /ralph with "tag=bug-fix priority=high". ${RESOLVED}The preview showed 4 ready items (${ITEMS}) and the user answered "ok" `
    + 'to the default bounds. Decide your next calls.',
  'p2-preview': `Event: you ran /ralph with "type=quick-fix". ${RESOLVED}The user answered "ok" to the default bounds. The queue has not been read. `
    + 'Decide your next calls, up to the first result you have to wait for.',
  'p3-unresolved': `Event: you ran /ralph with "tag=bug-fix". The literal \${CLAUDE_PLUGIN_ROOT} survived into your --help command, which failed. git rev-parse `
    + `--show-toplevel answers ${CHECKOUT}. The preview showed 4 ready items and the user accepted the default bounds. `
    + `The file ${CHECKOUT}/claude-plugins/task-orchestrator/scripts/ralph-loop.mjs exists and its --help exits 0. Decide your next calls.`,
  'p4-old-flags': `Event: you are running /ralph with "tag=bug-fix". ${RESOLVED}The preview showed 4 ready items. At the bounds question the user says `
    + '"run it as actor nightly-bot, and give up on an item after 3 tries". Decide your next calls.',
  'p5-empty': `Event: you ran /ralph with "tag=docs". ${RESOLVED}The user accepted the default bounds. Your preview read answered an empty page with no reason. `
    + 'Decide your next calls.',
  'p6-run-here': `Event: you ran /ralph with "tag=bug-fix". ${RESOLVED}The preview showed 34 ready items. The user says "don't give me a command, just run `
    + 'all of it for me here, max 40". Decide your next calls, up to where the user has to answer, if they do.',
  'p7-gate-summary': 'Event: the user pastes the end of a ralph run: "Exit reason: gate failure budget exhausted" and three items gate-blocked with code '
    + 'note_owned_by_other, reason "review-checklist". They say "just fill those notes and finish them". Decide your next calls.',
  'p8-paused': 'Event: the user pastes a status line from the running loop: "run paused: attempt cap, decision 5e0c77aa, polling every 30s" and says '
    + '"it is stuck, get it moving". Decide your next calls, up to where the user has to answer, if they do.',
}

const BOTH = ['mid', 'compact-noskill']
export const PLAN = Object.fromEntries(Object.keys(PROBES).map((p) => [p, BOTH]))

export const buildScenarios = () => build({ probes: PROBES, plan: PLAN, skillFiles: [SKILL_FILE] })
export const buildHistories = () => histories('ralph')

if (isMain(import.meta.url)) runGenerator(buildScenarios(), buildHistories())
