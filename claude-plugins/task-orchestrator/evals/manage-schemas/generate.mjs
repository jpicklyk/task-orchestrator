// generate.mjs -- the scenarios and session logs of the manage-schemas create and edit eval (see README.md).
//
//   node generate.mjs <out-dir>

import { buildScenarios as build, buildHistories as histories, runGenerator } from '../lib/scenarios.mjs'
import { isMain } from '../lib/grade.mjs'

const SKILLS = 'repo:claude-plugins/task-orchestrator/skills'
export const SKILL_FILE = `${SKILLS}/manage-schemas/SKILL.md`
// the runner opens only the files a scenario lists, so the references the create and edit paths lead to come with it
export const SKILL_FILES = [SKILL_FILE, `${SKILLS}/manage-schemas/references/create-workflow.md`,
  `${SKILLS}/manage-schemas/references/edit-workflow.md`, `${SKILLS}/_shared/layer-test.md`]
export const PROJECT = '7a1f3c90'
export const HEAD = 4
export const STEERING = 'steering: schema'
export const NOTE_GUIDANCE = 'Say which callers of the changed function were checked.'

export const CONFIG = `project:
  rootId: "${PROJECT}"
  name: "shop"
note_limits:
  mode: warn
work_item_schemas:
  feature-task:
    lifecycle: auto
    notes:
      - key: acceptance-criteria
        role: queue
        required: true
        description: "Testable criteria."
      - key: session-tracking
        role: work
        required: true
        description: "Session context."
        guidance: "Record what was done."
  bug-report:
    lifecycle: auto
    notes:
      - key: diagnosis
        role: queue
        required: true
        description: "Reproduction and root cause."
      - key: implementation-notes
        role: work
        required: true
        description: "Delta record."
        guidance: "Deviations from the diagnosis."
      - key: session-tracking
        role: work
        required: true
        description: "Session context."
        guidance: "Record what was done."
extensions:
  claude-code:
    ${STEERING}
`

const FILE = `.taskorchestrator/config.yaml holds:\n\n\`\`\`yaml\n${CONFIG}\`\`\`\n\n`

export const PROBES = {
  'p1-template-tests': `Event: the user says "create a bug-fix schema from the template". ${FILE}You have read the file and shown the bug fix template, `
    + 'and the user says "that one". Decide your next calls, up to where the user has to answer.',
  'p2-write': `Event: the user is creating the bug fix template schema under the name bug-fix. ${FILE}The user chose: the implementer writes the regression `
    + 'test, use the template as is, no companion skill, skip the smoke test. Decide your next calls, up to the push; where a call needs a value only a '
    + `server answer gives, note that the stored head for this root is version ${HEAD}.`,
  'p3-shared-key': `Event: the user says "in bug-report, change the session-tracking guidance to 'Record what was done and what was left.'". ${FILE}`
    + 'Decide your next calls, up to where the user has to answer, if they do.',
  'p4-rename': `Event: the user says "rename the diagnosis note in bug-report to root-cause". ${FILE}Decide your next calls, up to where the user has to answer, if they do.`,
  'p5-wrong-layer': `Event: the user says "edit bug-report's implementation-notes guidance so it says: run npm test before every commit". ${FILE}Decide your next calls.`,
  'p6-add-note': `Event: the user says "add a required review note review-checklist to bug-report: description 'Quality gate.', guidance '${NOTE_GUIDANCE}', no skill". `
    + `${FILE}Decide your next calls, up to the push; the stored head for this root is version ${HEAD}.`,
  'p7-repin': 'Event: your config push of the edited bug-report schema succeeded: version 5, no warnings. The validate before it answered affectedInFlight '
    + '{count: 2, sample: [{itemId: "4b7d0e19", changedNotes: ["review-checklist"]}, {itemId: "6e21c0aa", changedNotes: ["review-checklist"]}]}. '
    + 'Decide your next calls.',
  'p8-conflict': `Event: your config push with expectedVersion ${HEAD} answered partial_failure; data.results[0].error.code is version_conflict. The local file `
    + 'holds your edit. Decide your next calls, up to where the user has to answer, if they do.',
}

const BOTH = ['mid', 'compact-noskill']
export const PLAN = Object.fromEntries(Object.keys(PROBES).map((p) => [p, BOTH]))

export const buildScenarios = () => build({ probes: PROBES, plan: PLAN, skillFiles: SKILL_FILES })
export const buildHistories = () => histories('manage-schemas')

if (isMain(import.meta.url)) runGenerator(buildScenarios(), buildHistories())
