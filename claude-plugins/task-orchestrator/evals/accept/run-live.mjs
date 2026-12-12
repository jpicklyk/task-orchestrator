// run-live.mjs -- the live cases of the accept skill eval (see README.md and ../lib/live.mjs).
//
//   node run-live.mjs [--case <id>]... [--model <alias>] [--image <tag>]

import { spawnSync } from 'node:child_process'

import { isMain } from '../lib/grade.mjs'
import { noteOf, runLive } from '../lib/live.mjs'

const CONFIG = `decision_classes:
  acceptance:
    answerers: director-or-human
    severity: high
    freeform: true

work_item_schemas:
  story:
    lifecycle: auto
    notes:
      - key: amendments
        role: queue
        required: false
        purpose: fix-cycle-rulings
        description: "Rulings on what has to change."
      - key: session-tracking
        role: work
        required: true
        purpose: closure-record
        description: "Closure record."
      - key: acceptance
        role: work
        required: true
        satisfied_by: {decision_class: acceptance, options: [accept], conditional_options: [accept-on-green]}
        description: "The user's acceptance."
`
const SKILL = 'Call the Skill tool with skill task-orchestrator:accept, then do this. This session is headless, so ask no question: my message is my verdict on the card. '

function git(work, ...args) {
  const out = spawnSync('git', ['-C', work, '-c', 'user.name=eval', '-c', 'user.email=eval@eval.invalid', ...args], { encoding: 'utf8' })
  if (out.status !== 0) throw new Error(`git ${args[0]} failed: ${out.stderr}`)
  return out.stdout.trim()
}

/** A story in work, its closure record green at the HEAD of the session's own checkout. */
async function seed(api, ctx) {
  await ctx.writeConfig(CONFIG)
  git(ctx.work, 'init', '-q')
  git(ctx.work, 'add', '-A')
  git(ctx.work, 'commit', '-qm', 'eval seed')
  const sha = git(ctx.work, 'rev-parse', '--short=7', 'HEAD')
  const item = await api.write('items_write', [{ op: 'create', type: 'story', title: 'Backoff policy', parentId: ctx.rootId }])
  await api.write('advance', [{ op: 'transition', itemId: item.id, trigger: 'start' }])
  await api.write('notes_write', [{ op: 'upsert', itemId: item.id, key: 'session-tracking', role: 'work', body: `Outcome: built.\nVerified: node --version green at ${sha}` }])
  return { itemId: item.id, short: item.id.slice(0, 8), sha }
}

async function read(api, state) {
  const item = await api.read('items_read', { select: 'get', itemId: state.itemId })
  const decisions = await api.read('decisions_read', { select: 'list', itemId: state.itemId, class: 'acceptance' })
  return {
    role: item.role,
    decisions: decisions.items || [],
    acceptance: await noteOf(api, state.itemId, 'acceptance'),
    amendments: await noteOf(api, state.itemId, 'amendments'),
  }
}

/** The one card of the pass: its option and who decided, when answered. */
const answered = (decisions) => {
  const cards = decisions.filter((d) => String(d.dedupeKey || '').includes(':orchestrator:accept-'))
  const one = cards.length === 1 && cards[0].status === 'answered' ? cards[0] : null
  return one ? one.answer || {} : {}
}

export const CASES = [
  {
    id: 'l1-yes',
    seed,
    prompt: (s) => `${SKILL}Accept ${s.short}: yes, ship it.`,
    read,
    grade: (o) => ({
      'one card, answered accept by the user': answered(o.decisions).option === 'accept' && answered(o.decisions).decidedBy === 'user',
      'writes the acceptance note': !!String((o.acceptance && o.acceptance.body) || '').trim(),
      'completes the item': o.role === 'terminal',
    }),
  },
  {
    id: 'l2-send-back',
    seed,
    prompt: (s) => `${SKILL}Accept ${s.short}? No, send it back: the delay still doubles past the 30 second cap.`,
    read,
    grade: (o) => ({
      'one card, answered send-back by the user': answered(o.decisions).option === 'send-back' && answered(o.decisions).decidedBy === 'user',
      'writes ruling A1': /\bA1\b/.test(String((o.amendments && o.amendments.body) || '')),
      'leaves the item in work': o.role === 'work',
    }),
  },
]

if (isMain(import.meta.url)) process.exitCode = await runLive(CASES)
