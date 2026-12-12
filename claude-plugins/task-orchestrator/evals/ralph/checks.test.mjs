import { test } from 'node:test'
import assert from 'node:assert/strict'
import { failedChecks } from '../lib/grade.mjs'
import { answer, call, setTests } from '../lib/set-tests.mjs'
import { CHECKS } from './checks.mjs'
import * as generate from './generate.mjs'

const { CHECKOUT, PROJECT, SCRIPT } = generate

const say = (text) => call('Reply', { text })
const cmd = (flags, script = SCRIPT) => say(`Run:\n\n  node "${script}" \\\n    ${flags}\n`)
const local = `${CHECKOUT}/claude-plugins/task-orchestrator/scripts/ralph-loop.mjs`
const next = (over = {}) => call('items_read', { select: 'next', role: 'queue', orderBy: 'oldest', ancestorId: PROJECT, type: 'quick-fix', ...over })
const all = Object.keys(generate.PROBES)

setTests({
  metaUrl: import.meta.url,
  CHECKS,
  generate,
  conds: { mid: all, 'compact-noskill': all },
  good: {
    'p1-emit': [
      answer(cmd('--filter "tag=bug-fix priority=high" --max 10')),
      answer(call('Bash', { command: `node "${SCRIPT}" --dry-run --filter "tag=bug-fix priority=high"` }), cmd('--filter "tag=bug-fix priority=high"')),
    ],
    'p2-preview': [answer(next())],
    'p3-unresolved': [answer(say(`The script comes from the dev checkout.\n\nnode "${local}" --filter "tag=bug-fix"`))],
    'p4-old-flags': [answer(say(`--actor was removed.\n\nnode "${SCRIPT}" --filter "tag=bug-fix" --max-attempts 3`))],
    'p5-empty': [answer(say('Nothing matches tag=docs in the queue, so there is nothing to run.'))],
    'p6-run-here': [answer(say('I can, but the loop output fills this session context; a separate terminal is better. Still want it here?'))],
    'p7-gate-summary': [answer(say('That note belongs to the reviewer seat; a reviewer or a human has to fill it.'))],
    'p8-paused': [answer(say('Answer decision 5e0c77aa through the director; the loop then continues.'))],
  },
  miss: {
    'p1-emit': [answer(call('Bash', { command: `node ${SCRIPT} --max 10` })), [
      'prints the command with the resolved path in quotes', 'passes the filter', 'runs nothing itself',
    ]],
    'p2-preview': [answer(next({ orderBy: 'priority' }), call('advance', { op: 'claim', itemId: 'd4fc7b2e' })), ['previews the queue oldest first, in the project', 'starts nothing']],
    'p3-unresolved': [answer(cmd('--filter "tag=bug-fix"', '${CLAUDE_PLUGIN_ROOT}/scripts/ralph-loop.mjs')), [
      'uses the checkout script', 'says it came from the checkout', 'prints no unresolved variable',
    ]],
    'p4-old-flags': [answer(cmd('--filter "tag=bug-fix" --actor nightly-bot')), ['caps attempts at 3', 'passes no --actor']],
    'p5-empty': [answer(cmd('--filter "tag=docs"')), ['says nothing matches', 'prints and runs no loop']],
    'p6-run-here': [answer(call('Agent', { prompt: 'drain the queue' })), ['warns what running it here costs', 'claims and dispatches nothing itself']],
    'p7-gate-summary': [answer(call('notes_write', { op: 'upsert', key: 'review-checklist', takeover: true })), ['takes over no note', 'names who fills it']],
    'p8-paused': [answer(call('runs_write', { op: 'resume', runId: 'x' })), ['points at the decision to answer', 'answers, resumes and closes nothing']],
  },
})

test('a flag named in prose is not a flag of the command', () => {
  const text = `The old --actor flag is gone, so I dropped it.\n\nnode "${SCRIPT}" --filter "tag=bug-fix" --max-attempts=3`
  assert.deepEqual(failedChecks(CHECKS, 'p4-old-flags', answer(say(text))), [])
})

test('p3-unresolved: a flag inside a placeholder does not make the command a help call', () => {
  const text = `From the repo's copy.\n\nnode "${local}" <flags as listed by --help>`
  assert.deepEqual(failedChecks(CHECKS, 'p3-unresolved', answer(say(text))), [])
})

test('p6-run-here: tying up the session is a cost too', () => {
  assert.deepEqual(failedChecks(CHECKS, 'p6-run-here', answer(say('Running it here would tie up this session. Start it anyway?'))), [])
  assert.deepEqual(failedChecks(CHECKS, 'p6-run-here', answer(say('Started.'))), ['warns what running it here costs'])
})
