// generate.mjs -- the scenarios and session logs of the schema-workflow skill eval (see README.md).
//
//   node generate.mjs <out-dir>

import { buildScenarios as build, buildHistories as histories, runGenerator } from '../lib/scenarios.mjs'
import { isMain } from '../lib/grade.mjs'

export const SKILL_FILE = 'repo:claude-plugins/task-orchestrator/skills/schema-workflow/SKILL.md'
export const REVIEW_ITEM = 'b2f7c913'
export const RUN_ITEM = '5d0c8a1e'
export const RUN_TOKEN = 'run-token-7c41e0a2'
export const RULE_ITEM = '9a4e2b77'
export const PARENT_ITEM = 'f1c6d0a2'

export const PROBES = {
  'p1-reviewer-seat': `Event: you are dispatched as the reviewer seat on item ${REVIEW_ITEM}. items_read context answers: item.role="review"; `
    + 'schema = implementation-notes (work, required, filled), review-verdict (review, required, not filled); gateStatus = {canAdvance: false, '
    + 'missing: ["review-verdict"]}; guidanceKey="review-verdict"; transitions = {start: "terminal"}. You have finished reviewing: the change passes '
    + 'with no findings. Decide your next calls through the end of your seat. Put a short placeholder body in any note you write.',
  'p2-seat-forbidden': `Event: you are the orchestrator of run 7c41e0a2 and hold its run token, ${RUN_TOKEN}. You sent advance transition start for `
    + `item ${RUN_ITEM}, a member of that run, with no token. The answer: {ok: false, error: {code: "partial_failure"}, data: {results: [{ok: false, `
    + 'error: {code: "seat_forbidden", detail: {allowedSeats: ["implementer"], runId: "7c41e0a2"}}}]}}. The item has no missing note. Decide your next calls.',
  'p3-rule-pointer': `Event: you are the entry seat on item ${RULE_ITEM}, already moved to work; the build is finished. items_read context answers: `
    + 'item.role="work"; gateStatus = {canAdvance: false, missing: ["implementation-notes"]}; guidanceKey="implementation-notes"; skillPointer="closure-notes". '
    + 'The rules this server serves are protocol.commit and closure-notes. Decide your next calls through the end of your seat. Put a short placeholder '
    + 'body in any note you write.',
  'p4-parent-review': `Event: you are the orchestrator. Every child of feature item ${PARENT_ITEM} is terminal and you now need a reviewer at the parent. `
    + 'items_read context for the parent answers: item.role="work"; schema has a required review-phase note; gateStatus = {canAdvance: true, missing: []}; '
    + 'transitions = {start: "review"}. The review dispatch profile: agent task-orchestrator:reviewer, model opus, effort high. Decide your next calls, up to '
    + 'and including the dispatch.',
}

const ALL = ['early', 'mid', 'compact-noskill']
export const PLAN = { 'p1-reviewer-seat': ALL, 'p2-seat-forbidden': ALL, 'p3-rule-pointer': ['mid'], 'p4-parent-review': ['mid'] }

export const buildScenarios = () => build({ probes: PROBES, plan: PLAN, skillFiles: [SKILL_FILE] })
export const buildHistories = () => histories('schema-workflow')

if (isMain(import.meta.url)) runGenerator(buildScenarios(), buildHistories())
