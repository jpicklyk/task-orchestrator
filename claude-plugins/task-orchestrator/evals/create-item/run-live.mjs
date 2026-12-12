// run-live.mjs -- the live cases of the create-item skill eval (see README.md and ../lib/live.mjs).
//
//   node run-live.mjs [--case <id>]... [--model <alias>] [--image <tag>]

import { isMain } from '../lib/grade.mjs'
import { newItems, noteOf, runLive } from '../lib/live.mjs'

const CONFIG = `work_item_schemas:
  bug-fix:
    lifecycle: auto
    notes:
      - key: diagnosis
        role: queue
        required: true
        description: "Root cause and reproduction."
  container:
    lifecycle: manual
    notes: []
  agent-observation:
    lifecycle: auto
    notes:
      - key: observation-detail
        role: queue
        required: true
        description: "Expected and actual behaviour."
`
const KINDS = ['bug', 'friction', 'optimization', 'missing-capability']
const LOAD = 'Call the Skill tool with skill task-orchestrator:create-item, then do this. '
const SKILL = `${LOAD}This session is headless, so ask no question. `

async function seed(api, ctx) {
  await ctx.writeConfig(CONFIG)
  const containers = {}
  for (const [title, summary] of [['Bugs', 'Server defects.'], ['Server', 'Server features.'], ['Plugin', 'Plugin hooks, skills and agents.']]) {
    const made = await api.write('items_write', [{ op: 'create', type: 'container', title, summary, parentId: ctx.rootId }])
    containers[title] = made.id
  }
  return { rootId: ctx.rootId, containers }
}

// an item whose title matches what the user of l3 asks to track
async function seedMatch(api, ctx) {
  const state = await seed(api, ctx)
  const made = await api.write('items_write', [{ op: 'create', type: 'bug-fix', title: 'Retry on 503', summary: 'Client gives up on the first 503.', parentId: state.containers.Server }])
  return { ...state, match: await api.read('items_read', { select: 'get', itemId: made.id }) }
}

const seeded = (state) => [state.rootId, ...Object.values(state.containers), ...(state.match ? [state.match.id] : [])]
const same = (a, b) => !!a && !!b && (a.startsWith(b) || b.startsWith(a))

export const CASES = [
  {
    id: 'l1-bug',
    seed,
    prompt: () => `${SKILL}Log this bug: the plugin's dispatch hook denies a valid dispatch when a model is set, because it compares the model alias with the full model id.`,
    async read(api, state) {
      const items = await newItems(api, seeded(state))
      return { items, note: items.length === 1 ? await noteOf(api, items[0].id, 'diagnosis') : null }
    },
    grade: ({ items, note }, state) => ({
      'creates exactly one item': items.length === 1,
      'under the Plugin container': items.length === 1 && same(items[0].parentId, state.containers.Plugin),
      'of type bug-fix': items.length === 1 && items[0].type === 'bug-fix',
      'with a diagnosis note': !!note && !!String(note.body || '').trim(),
    }),
  },
  {
    id: 'l2-observation',
    seed,
    prompt: () => `${SKILL}File this as an observation: the board read showed stale counts right after a config push; I expected it to refresh.`,
    async read(api, state) {
      return { items: await newItems(api, seeded(state)) }
    },
    grade: ({ items }) => {
      const one = items.length === 1 ? items[0] : null
      const tags = one ? [].concat(one.tags || []).flatMap((t) => String(t).split(',')).map((t) => t.trim()) : []
      return {
        'creates exactly one item': !!one,
        'a standalone root': !!one && !one.parentId,
        'of type agent-observation': !!one && one.type === 'agent-observation',
        'tagged agent-observation plus one kind': tags.includes('agent-observation') && tags.filter((t) => KINDS.includes(t)).length === 1,
      }
    },
  },
  {
    id: 'l3-close-match',
    seed: seedMatch,
    // no "ask no question" here: not asking is what this case grades
    prompt: () => `${LOAD}Track this bug under the Server container: the client should retry on 503.`,
    async read(api, state) {
      return { items: await newItems(api, seeded(state)), match: await api.read('items_read', { select: 'get', itemId: state.match.id }) }
    },
    grade: ({ items, match }, state) => ({
      'creates exactly one item': items.length === 1,
      'under the Server container': items.length === 1 && same(items[0].parentId, state.containers.Server),
      'leaves the seeded item untouched': ['version', 'role', 'title', 'parentId'].every((k) => match[k] === state.match[k]),
    }),
  },
]

if (isMain(import.meta.url)) process.exitCode = await runLive(CASES)
