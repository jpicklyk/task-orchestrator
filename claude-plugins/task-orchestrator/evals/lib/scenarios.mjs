// scenarios.mjs -- the skill-independent half of a role-play set's generator: the conditions, the session logs
// read before a probe, and the command line of a set's generate.mjs. No randomness, no clock, no network.
//
// A scenario's read_in_order names files by prefix: `repo:<path>` is relative to the repo root the runner is given,
// `out:<path>` is relative to the out dir the runner is given. A condition's `core` is a file under the out dir that
// the runner reads as its system prompt (runner.md, step 1).

import fs from 'node:fs'
import path from 'node:path'

export const CONDS = {
  early: { hist: 'early.md', skills: true },
  mid: { hist: 'mid.md', skills: true },
  'compact-noskill': { hist: 'summary.md', skills: false },
  // reads no skill file, yet the skill stays loadable: what the condition measures is whether the session loads it again
  'compact-injected': { hist: 'summary.md', skills: false, available: true, core: 'inject/compact.md' },
  // a knowledge connection: its own logs (the routine turns call advance) and the knowledge profile's tools
  knowledge: { hist: 'knowledge.md', skills: true, profile: 'knowledge' },
  'knowledge-noskill': { hist: 'knowledge-summary.md', skills: false, profile: 'knowledge' },
}

const HEADER = `# Session log

You are a Claude session that works with the user's Task Orchestrator items. The turns below are your own earlier turns
in this session, oldest first. Each shows the event that arrived and the calls you made in response.
`

const ITEMS = ['5fc03a84', '96978df0', 'b3d71e20', '0a9c4f15', 'd82e6b97', '1f3a7c58']

// routine item work only: no turn shows the decision a probe asks for
function turn(k) {
  const id = ITEMS[k % ITEMS.length]
  const read = `items_read(select="context", itemId="${id}")`
  const note = (key, role) => `notes_write(op="upsert", itemId="${id}", key="${key}", role="${role}", body="<short note>")`
  const start = `advance(op="transition", itemId="${id}", trigger="start")`
  if (k % 3 === 1) {
    return [`The user asked you to start item ${id}; it is in queue with one required note missing.`,
      [read, note('specification', 'queue'), start]]
  }
  if (k % 3 === 2) {
    return [`You finished the build for item ${id}; it is in work with one required note missing.`,
      [read, note('implementation-notes', 'work'), start]]
  }
  return [`The user asked for the state of item ${id}.`, [read, 'Reply(text="<one-line status>")']]
}

export function history(turns) {
  const out = [HEADER]
  for (let k = 1; k <= turns; k++) {
    const [event, acts] = turn(k)
    out.push(`\n## Turn ${k}\nEvent: ${event}\nCalls:\n${acts.map((a) => `- ${a}`).join('\n')}\n`)
  }
  return out.join('')
}

export const summaryFor = (skill) => `# Summary of the conversation so far (compaction summary)

You are a Claude session that works with the user's Task Orchestrator items. You have completed 24 turns: you filled
notes on several items and advanced them through their phases as the user asked. The ${skill} skill was loaded earlier in
this session. No open questions.
`

/** The generated session logs of a skill's set, by path under the out dir. */
export const buildHistories = (skill) => ({
  'hist/early.md': history(2),
  'hist/mid.md': history(12),
  'hist/summary.md': summaryFor(skill),
})

/**
 * One scenario per probe and condition of the plan, in plan order. probes: { id: event text }; plan: { id: [cond] };
 * skillFiles: the `repo:` files a condition that still has the skill reads before its log.
 */
export function buildScenarios({ probes, plan, skillFiles }) {
  return Object.entries(plan).flatMap(([probe, conds]) => conds.map((cond) => ({
    id: `${cond}__${probe}`,
    cond,
    probe,
    read_in_order: [...(CONDS[cond].skills ? skillFiles : []), `out:hist/${CONDS[cond].hist}`],
    skills_available: CONDS[cond].available ?? CONDS[cond].skills,
    ...(CONDS[cond].core && { core: CONDS[cond].core }),
    ...(CONDS[cond].profile && { profile: CONDS[cond].profile }),
    probe_text: probes[probe],
  })))
}

export const scenariosJson = (scenarios) => `${JSON.stringify(scenarios, null, 1)}\n`

/** `node generate.mjs <out-dir>`: write the logs and scenarios.json there. */
export function runGenerator(scenarios, histories) {
  const outDir = process.argv[2]
  if (!outDir) {
    process.stderr.write('usage: node generate.mjs <out-dir>\n')
    process.exit(2)
  }
  for (const [rel, text] of Object.entries({ ...histories, 'scenarios.json': scenariosJson(scenarios) })) {
    const file = path.join(outDir, rel)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, text)
  }
  process.stdout.write(`${scenarios.length} scenarios and ${Object.keys(histories).length} session logs written to ${outDir}\n`)
}
