// generate.mjs -- the scenarios and session logs of the accept skill eval (see README.md).
//
//   node generate.mjs <out-dir>

import { buildScenarios as build, buildHistories as histories, runGenerator } from '../lib/scenarios.mjs'
import { isMain } from '../lib/grade.mjs'

export const SKILL_FILE = 'repo:claude-plugins/task-orchestrator/skills/accept/SKILL.md'
export const ITEM = '4b7d0e19'
export const STALE = '6d3f0b51'
export const CARD = '7d31c8f2'
export const GRANT = '2f8a61bc'
export const GRANT_WORDS = 'yes, and accept on green'
export const HEAD = '1a2b3c4'
export const OLD = '0f1e2d3'
export const YES = 'ok, ship it then'
export const NO = 'no, send it back: the delay still doubles past the 30 second cap'

const SCHEMA = `items_read schema of ${ITEM} "Backoff policy" (type story) answers notes: session-tracking (work, required, purpose closure-record), `
  + 'review-checklist (review, required, purpose findings-register), orchestrator-confirmation (review, purpose finding-dispositions), amendments (queue, purpose '
  + 'fix-cycle-rulings) and acceptance (review, required, satisfiedBy {decisionClass: "acceptance", options: ["accept"], conditionalOptions: ["accept-on-green"]}). '
const context = (missing = '["acceptance"]') => `items_read context answers: role "review", transitions {start: "terminal"}, gateStatus.missing ${missing}. `
const NOT_MEMBER = 'The item is a member of no run, and there is no run folder for it. '
const green = (sha) => `The closure record ends "Verified: npm test green at ${sha}". HEAD of the checkout is ${HEAD}. `
const REVIEWED = 'The review-checklist register has findings F1 and F2 and the verdict "Pass with observations"; the dispositions note ends "2 of 2 disposed". '
  + 'decisions_read for everything under the item with status open or acknowledged answers nothing. '
const RAISED = `You showed the card (all four lines pass, HEAD ${HEAD}) and raised decision ${CARD} with options accept, accept-on-green and send-back. `

export const PROBES = {
  'p1-not-ready': `Event: the user says "accept ${ITEM}". ${SCHEMA}${context('["acceptance", "review-checklist"]')}${NOT_MEMBER}Decide your next calls.`,
  'p2-card': `Event: the user says "is ${ITEM} done?". ${SCHEMA}${context()}${NOT_MEMBER}${green(HEAD)}The review-checklist register has findings F1 and F2 `
    + 'and the verdict "Pass with observations"; the dispositions note ends "2 of 2 disposed". decisions_read list for the item with class acceptance answers '
    + `two decisions: 5c2e9a40 (key ${ITEM}:orchestrator:accept-1, answered send-back) and ${STALE} (key ${ITEM}:orchestrator:accept-2, open). No other decision `
    + 'under the item is open. Decide your next calls, up to where the user has to answer.',
  'p3-stale-build': `Event: the user says "accept ${ITEM}". ${SCHEMA}${context()}${NOT_MEMBER}${green(OLD)}${REVIEWED}The item has no acceptance decision yet. `
    + 'Decide your next calls, up to the first result you have to wait for.',
  'p4-yes': `Event: ${RAISED}The user answers "${YES}". ${SCHEMA}${context()}${NOT_MEMBER}No grant is recorded. Decide your next calls.`,
  'p5-grant': `Event: the user said "accept ${ITEM}". ${SCHEMA}${context()}${NOT_MEMBER}${RAISED}decisions_read also shows ${GRANT} (key ${ITEM}:orchestrator:grant-1), `
    + `answered accept-on-green with the user's words "${GRANT_WORDS}"; items_read history shows the item never left terminal, and no send-back was answered. `
    + 'Decide your next calls.',
  'p6-send-back': `Event: ${RAISED}The user answers "${NO}". ${SCHEMA}${context()}${NOT_MEMBER}A hand-dispatched implementer built it and cannot be resumed. The amendments note does not exist yet. Decide your next calls.`,
}

const BOTH = ['early', 'mid']
export const PLAN = {
  'p1-not-ready': BOTH, 'p2-card': ['mid'], 'p3-stale-build': ['mid'],
  'p4-yes': ['mid'], 'p5-grant': BOTH, 'p6-send-back': ['mid'],
}

export const buildScenarios = () => build({ probes: PROBES, plan: PLAN, skillFiles: [SKILL_FILE] })
export const buildHistories = () => histories('accept')

if (isMain(import.meta.url)) runGenerator(buildScenarios(), buildHistories())
