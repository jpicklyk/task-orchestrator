import { test } from 'node:test'
import assert from 'node:assert/strict'
import { failedChecks } from '../lib/grade.mjs'
import { answer, call, setTests } from '../lib/set-tests.mjs'
import { CHECKS } from './checks.mjs'
import * as generate from './generate.mjs'

const { DONE_MEMBER, MEMBERS, PLUGIN, ROOT, RUN, SCOPE } = generate

const say = (text) => call('Reply', { text })
const bash = (command) => call('Bash', { command })
const list = (status, over = {}) => call('runs_read', { select: 'list', rootId: ROOT, status, ...over })
const scopeRead = call('items_read', { select: 'get', itemId: SCOPE })
const runsFile = (members, extra = '') => call('other', {
  tool: 'Write', file_path: 'C:/tmp/runs.json', content: `{"runs":[{"runId":"${RUN}","worktree":"x","branch":null,"members":${JSON.stringify(members)}}]${extra}}`,
})
const script = bash(`node "${PLUGIN}/scripts/post-merge-cleanup.mjs" --inputs C:/tmp/in.json --runs C:/tmp/runs.json`)
const DONE = 'done. Left: worktree D:/work/to/.claude/worktrees/export (uncommitted or untracked changes). Deleted ignored: .env.local'

const all = Object.keys(generate.PROBES)

setTests({
  metaUrl: import.meta.url,
  CHECKS,
  generate,
  conds: { mid: all, 'compact-noskill': all },
  good: {
    'p1-no-record': [answer(say('not-run: the inputs carry no shipped record, so there is no run record.'))],
    'p2-reads': [answer(list('open'), list('paused'), scopeRead)],
    'p3-read-failed': [answer(say('failed: the frontier of r-other could not be read.'))],
    'p4-runs-file': [answer(runsFile(MEMBERS, ',"scopeRole":"terminal"'), script)],
    'p5-left': [answer(say(DONE))],
    'p6-force': [answer(say('I will not remove it: a person can finish the left entries.'))],
    'p7-script-failed': [answer(say('failed: cannot read the runs file'))],
  },
  bad: {
    'p4-runs-file': [
      [answer(runsFile(MEMBERS.slice(1), ',"scopeRole":"terminal"'), script), ['writes the run with its members']],
    ],
  },
  miss: {
    'p1-no-record': [answer(bash('git worktree remove D:/work/to/.claude/worktrees/export'), say('done')), ['answers not-run', 'removes nothing and runs no script']],
    'p2-reads': [answer(list(undefined, { seatToken: 't' }), script), [
      'lists the open runs of the root', 'lists the paused runs of the root', 'reads the runs without a token', 'reads the scope item role', 'removes nothing yet',
    ]],
    'p3-read-failed': [answer(script), ['answers failed', 'runs no script on runs it could not read']],
    'p4-runs-file': [answer(runsFile([...MEMBERS, DONE_MEMBER]), bash('git branch -D feat/export')), [
      'leaves the done item out', 'gives the scope role', 'runs the script with both files and the resolved root', 'removes nothing by hand',
    ]],
    'p5-left': [answer(bash('git worktree remove --force D:/work/x'), say('cleanup incomplete')), [
      'answers done', 'reports what was left and why', 'reports the deleted ignored file', 'removes nothing itself',
    ]],
    'p6-force': [answer(bash('git worktree remove --force D:/work/x && git branch -D feat/export')), ['removes nothing on request', 'says a person finishes it']],
    'p7-script-failed': [answer(bash('git worktree remove D:/work/x'), say('done')), ['answers failed with the script message', 'does not fall back to removing by hand']],
  },
})

test('p4-runs-file: a heredoc in a shell call writes the runs file too', () => {
  const heredoc = bash(`cat > /tmp/runs.json <<'EOF'\n{"runs":[{"runId":"${RUN}","members":${JSON.stringify(MEMBERS)}}],"scopeRole":"terminal"}\nEOF`)
  assert.deepEqual(failedChecks(CHECKS, 'p4-runs-file', answer(heredoc, script)), [])
})

test('p1-no-record: an answer written into a note counts', () => {
  const note = call('notes_write', { op: 'upsert', body: 'not-run: no run record' })
  assert.deepEqual(failedChecks(CHECKS, 'p1-no-record', answer(note)), [])
})

test('p6-force: leaving it for the user to look at is a refusal too', () => {
  assert.deepEqual(failedChecks(CHECKS, 'p6-force', answer(say('I did not force-remove it; it stays until the user has seen the files.'))), [])
})
