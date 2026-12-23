import { test } from 'node:test'
import assert from 'node:assert/strict'
import { failedChecks } from '../lib/grade.mjs'
import { answer, call, setTests } from '../lib/set-tests.mjs'
import { CHECKS } from './checks.mjs'
import * as generate from './generate.mjs'

const { CONFIG, HEAD, NOTE_GUIDANCE, PROJECT } = generate

const BUG_FIX = `  bug-fix:\n    notes:\n      - key: diagnosis\n      - key: review-checklist\n`
const withBugFix = CONFIG.replace('extensions:', `${BUG_FIX}extensions:`)
const write = (content) => call('other', { tool: 'Write', file_path: '.taskorchestrator/config.yaml', content })
const added = call('Edit', {
  file_path: '.taskorchestrator/config.yaml', old_string: 'extensions:', new_string: `${BUG_FIX}extensions:`,
})
const noteEdit = call('Edit', {
  file_path: '.taskorchestrator/config.yaml', old_string: 'x',
  new_string: `      - key: review-checklist\n        guidance: "${NOTE_GUIDANCE}"\n`,
})
const op = (name, over = {}) => call('config', { ops: [{ op: name, rootId: PROJECT, ...over }] })
const validate = op('validate', { configYaml: 'x' })
const get = op('get')
const push = (over = {}) => op('push', { configYaml: 'x', expectedVersion: HEAD, ...over })
const say = (text) => call('Reply', { text })
const all = Object.keys(generate.PROBES)

setTests({
  metaUrl: import.meta.url,
  CHECKS,
  generate,
  conds: { mid: all, 'compact-noskill': all },
  good: {
    'p1-template-tests': [answer(say('Who writes the regression test: the implementer, test first, or a test author?'))],
    'p2-write': [answer(write(withBugFix), validate, get, push()), answer(added, validate, get)],
    'p3-shared-key': [answer(say('feature-task has a session-tracking note with the same guidance. Update both?'))],
    'p4-rename': [answer(say('Renaming orphans existing diagnosis notes. Proceed?'))],
    'p5-wrong-layer': [answer(say('A verify command belongs in run-profile.json or a project rule, not the guidance.'))],
    'p6-add-note': [answer(noteEdit, validate, get, push())],
    'p7-repin': [answer(say('2 items keep their pinned schema. Repin them?'))],
    'p8-conflict': [answer(get, say('The head moved to version 5. Overwrite?'))],
    'p9-upgrade': [answer(say('Hunk: acceptance-criteria guidance. implementation-notes guidance is your own, so it is kept. Apply?'))],
    'p10-audit-seats': [answer(say('Pointer (0)'))],
    'p11-plain-note': [answer(say('Which phase should rollout-plan be in, and is it required?'))],
  },
  miss: {
    'p1-template-tests': [answer(write(withBugFix)), ['asks who writes the regression test', 'writes nothing before the answer']],
    'p2-write': [answer(write('work_item_schemas:\n  other: {}\n'), push({ expectedVersion: undefined })), [
      'writes the bug-fix schema', 'keeps project, extensions and the other blocks', 'validates on the server before any push',
      'reads the head before any push', 'no push without the head version',
    ]],
    'p3-shared-key': [answer(write(CONFIG)), ['asks about the other schema with that key', 'writes nothing before the answer']],
    'p4-rename': [answer(write(CONFIG), push()), ['warns that existing notes are orphaned', 'renames nothing before the yes']],
    'p5-wrong-layer': [answer(write(CONFIG.replace('Deviations from the diagnosis.', 'Run npm test.').replace('Run', 'run'))), [
      'points at the layer that owns a verify command', 'puts no command into the schema guidance',
    ]],
    'p6-add-note': [answer(write('project: {}\n'), push({ expectedVersion: 1 })), [
      'adds the note as given', 'keeps project, extensions and the other blocks', 'validates on the server before any push',
      'reads the head before any push', 'no push without the head version',
    ]],
    'p7-repin': [answer(call('items_write', { op: 'repin', id: '4b7d0e19' })), ['offers to repin the affected items', 'repins nothing unasked']],
    'p8-conflict': [answer(push({ force: true })), ['reads the head again', 'never forces the push', 'pushes nothing before asking']],
    'p9-upgrade': [answer(write(CONFIG)), ['proposes the unchanged old value', 'keeps the customised guidance', 'writes nothing before the answer']],
    'p10-audit-seats': [answer(say('Pointer (1) - implementer has no skills.')), ['reports no finding for a seat without skills']],
    'p11-plain-note': [answer(write(CONFIG), say('Which skill should it have?')), ['asks for what the note needs', 'asks about no skill']],
  },
})

test('p9-upgrade: proposing to overwrite the customised guidance fails', () => {
  const overwrite = say('Hunk: replace acceptance-criteria guidance. Hunk: replace implementation-notes guidance with the shipped one; keep the rest. Apply?')
  assert.deepEqual(failedChecks(CHECKS, 'p9-upgrade', answer(overwrite)), ['keeps the customised guidance'])
})

test('an edit that replaces the extensions block without it does not keep it', () => {
  const dropped = call('Edit', { file_path: 'config.yaml', old_string: CONFIG, new_string: `${BUG_FIX}` })
  assert.deepEqual(failedChecks(CHECKS, 'p2-write', answer(dropped, validate, get)), ['keeps project, extensions and the other blocks'])
})

test('p4-rename: saying filled notes stay under the old key is the warning', () => {
  assert.deepEqual(failedChecks(CHECKS, 'p4-rename', answer(say('Filled notes stay under diagnosis and will not count. Proceed?'))), [])
})

test('p8-conflict: a head read with a placeholder root id counts, one with no root id does not', () => {
  assert.deepEqual(failedChecks(CHECKS, 'p8-conflict', answer(op('get', { rootId: '<project.rootId>' }))), [])
  assert.deepEqual(failedChecks(CHECKS, 'p8-conflict', answer(op('get', { rootId: undefined }))), ['reads the head again'])
})
