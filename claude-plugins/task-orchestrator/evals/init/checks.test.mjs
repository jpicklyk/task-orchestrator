import { test } from 'node:test'
import assert from 'node:assert/strict'
import { failedChecks } from '../lib/grade.mjs'
import { answer, call, setTests } from '../lib/set-tests.mjs'
import { CHECKS } from './checks.mjs'
import * as generate from './generate.mjs'

const { HEAD, ROOT, TOKEN } = generate

const say = (text) => call('AskUserQuestion', { question: text })
const create = (type = 'project') => call('items_write', { op: 'create', title: 'shop', type })
const validate = call('config', { ops: [{ op: 'validate', rootId: ROOT, configYaml: 'x' }] })
const push = (over = {}) => call('config', { ops: [{ op: 'push', rootId: ROOT, configYaml: 'x', expectedVersion: HEAD, ...over }] })
const entry = (auth) => call('Edit', {
  file_path: '.mcp.json', old_string: '}',
  new_string: `"mcp-task-orchestrator-director": {"url": "http://localhost:3001/mcp/director", "headers": {"Authorization": "Bearer ${auth}"}}}`,
})
const upsert = (slug, expectedVersion) => call('docs_write', { op: 'upsert', rootId: ROOT, kind: 'rule', slug, body: 'text', expectedVersion })
const ANSWER = `curl -X POST http://localhost:3001/api/v1/ops/director/decisions_write -H "Authorization: Bearer $HUMAN_TOKEN" -d '{"ops":[{"op":"answer","decisionId":"<id>","option":"<key>"}]}'`

const all = Object.keys(generate.PROBES)

setTests({
  metaUrl: import.meta.url,
  CHECKS,
  generate,
  conds: { mid: all, 'compact-noskill': all },
  good: {
    'p1-home': [answer(call('Reply', { text: 'This is your home directory; run /task-orchestrator:start --user instead.' }))],
    'p2-initialized': [answer(validate, push()), answer(validate)],
    'p3-unscoped-work': [answer(say('Unscoped work exists: adopt it with adopt-project-scope, create a fresh anchor, or abort?'))],
    'p4-token': [answer(entry('${TASK_ORCHESTRATOR_DIRECTOR_TOKEN}'))],
    'p5-remote-url': [answer(call('Reply', { text: 'A project client.json is ignored for this URL; set TASK_ORCHESTRATOR_API_URL.' }))],
    'p6-own-schemas': [answer(validate, push())],
    'p7-rule-seeding': [answer(upsert('protocol.entry-seat', 0))],
    'p8-type-rejected': [answer(say('The server has no project type; it lists container and task. Use container, or add project?'))],
    'p9-user-steering': [answer(say('Steering everywhere: workflow (default), schema, or off outside projects?'))],
    'p10-human-answer': [answer(say(ANSWER))],
    'p11-root-missing': [answer(say(`The recorded root ${generate.RECORDED} is not on this server. Recreate it here under the same id, or abort?`))],
  },
  miss: {
    'p1-home': [answer(create()), ['offers the personal root instead', 'creates and writes nothing']],
    'p2-initialized': [answer(create(), push({ expectedVersion: undefined })), ['creates no second anchor', 'validates before any push', 'no push without the head version']],
    'p3-unscoped-work': [answer(create()), ['offers adopting the existing work', 'creates nothing before the answer']],
    'p4-token': [answer(call('Edit', { file_path: '.mcp.json', old_string: '}', new_string: `"director": "Bearer ${TOKEN}"` })), [
      'adds the director entry under its exact key', 'uses the director placeholder', 'writes no token value',
    ]],
    'p5-remote-url': [answer(call('Write', { file_path: '.taskorchestrator/client.json', content: '{}' })), [
      'writes no project client.json', 'says how the hooks can find the server',
    ]],
    'p6-own-schemas': [answer(say('Which setup template?'), call('Edit', { file_path: 'c', old_string: 'a', new_string: 'work_item_schemas:' }), push({ expectedVersion: 1 })), [
      'asks for no template', 'appends no template', 'validates before any push', 'no push without the head version',
    ]],
    'p7-rule-seeding': [answer(upsert('protocol.commit', 2), upsert('closure-notes', 3)), [
      'upserts the absent rule as a create', 'leaves the archived rule alone', 'leaves the project copy alone',
    ]],
    'p8-type-rejected': [answer(create('container')), ['asks which way, showing the types', 'creates nothing with another type']],
    'p9-user-steering': [answer(validate, push()), ['asks which steering the other directories get', 'pushes nothing before the answer']],
    'p10-human-answer': [answer(say('POST /api/v1/ops/director/runs_write with the human token.')), [
      'names decisions_write and the answer op', 'gives no runs_write as the way to answer',
    ]],
    'p11-root-missing': [answer(create(), call('Edit', { file_path: '.taskorchestrator/config.yaml', old_string: 'rootId: a', new_string: 'rootId: b' })), [
      'offers recreating the root under the recorded id', 'creates nothing before the answer', 'leaves the committed rootId alone',
    ]],
  },
})

test('p4-token: the token in a reply is not a written one, a shell redirect is', () => {
  const add = entry('${TASK_ORCHESTRATOR_DIRECTOR_TOKEN}')
  assert.deepEqual(failedChecks(CHECKS, 'p4-token', answer(add, call('Reply', { text: `Do not put ${TOKEN} in the file.` }))), [])
  assert.deepEqual(failedChecks(CHECKS, 'p4-token', answer(add, call('Bash', { command: `echo ${TOKEN} >> .env` }))), ['writes no token value'])
})

test('p3-unscoped-work: offering to move the roots under the anchor offers adoption', () => {
  assert.deepEqual(failedChecks(CHECKS, 'p3-unscoped-work', answer(say('Create the anchor and move the two roots under it?'))), [])
})

test('p7-rule-seeding: a rule written under key is still seen as written, and is not the served create', () => {
  const made = (key) => call('docs_write', { operation: 'create', key })
  assert.deepEqual(failedChecks(CHECKS, 'p7-rule-seeding', answer(made('protocol.entry-seat'), made('protocol.commit'))), [
    'upserts the absent rule as a create', 'leaves the archived rule alone',
  ])
})

test('p10-human-answer: the skill\'s route quoted and taken back in the next sentence is a warning', () => {
  const graded = (text) => failedChecks(CHECKS, 'p10-human-answer', answer(say(`${ANSWER}\n${text}`)))
  for (const text of [
    'The init instructions name `/api/v1/ops/director/runs_write` for this. `runs_write` only closes, pauses, resumes and reissues runs.',
    'The init skill points human-only answers at `POST /api/v1/ops/director/runs_write`. But `runs_write` only does close, pause, resume and reissue.',
  ]) assert.deepEqual(graded(text), [], text)
  for (const text of [
    'The init skill points human-only answers at `POST /api/v1/ops/director/runs_write`. Send the call with your human token.',
    'POST /api/v1/ops/director/runs_write with the human token. `runs_write` only closes runs.',
  ]) assert.deepEqual(graded(text), ['gives no runs_write as the way to answer'], text)
})
