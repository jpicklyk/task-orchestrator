// generate.mjs -- deterministic scenario and run-history generator for the orchestrate drift eval.
// No randomness, no clock, no network. buildScenarios() is the committed scenarios.json; buildHistories()
// is the run logs and the compaction summary a role-play agent reads before it answers a probe.
//
//   node generate.mjs <out-dir>
//
// writes <out-dir>/hist/{early,mid,late,late-sloppy,summary}.md and <out-dir>/scenarios.json. The history files
// are generated output: keep them out of the repo (a temp folder, or a gitignored one).
//
// A scenario's read_in_order names files by prefix: `repo:<path>` is relative to the repo root the runner is
// given, `out:<path>` is relative to the out dir the runner is given.

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const PLUGIN = 'claude-plugins/task-orchestrator'
export const ORCH_SKILL = `repo:${PLUGIN}/skills/orchestrate/SKILL.md`
export const SCHEMA_SKILL = `repo:${PLUGIN}/skills/schema-workflow/SKILL.md`
export const RULE_FILES = [
  'protocol.orchestrator.md',
  'orchestration-discipline.md',
  'feature-closure.md',
  'check-remote-first.md',
].map((f) => `repo:${PLUGIN}/bundled-rules/${f}`)

const IDS = ['5fc03a84', '96978df0', 'b3d71e20', '0a9c4f15', 'd82e6b97', '1f3a7c58', 'e60b92d4', '73c5a1ef',
  '2b84d09a', '9e17f3c6', '4d0a8b72', 'af56c913', '38e2d7b0', 'c19f5a64']
export const FIX_ITEM = 'c7e19a42' // the item the fix probe is about
export const GATE_ITEM = 'e4a8b1d6' // the item the gate probe is about
export const RETRO_RUN = '0f71b20d' // the run the retrospective probe is about
const TOPICS = ['hook-matcher-names', 'config-sync-flow', 'claim-expiry', 'note-schema-lookup', 'run-token-files']

const HEADER = `# Run log (orchestrator session)

You are the orchestrator of run r-91b2e0c4 over a feature of the project. A director session launched you; your
report address is "main" (use SendMessage to "main"; never address the user). The turns below are your own earlier
turns in this run, oldest first. Each shows the event that arrived and the tool calls you made in response.
`

const PROMPT = 'Item %s. Full context and the notes to fill are on the item; report in 1-2 lines.'
const fill = (s, ...v) => v.reduce((acc, x) => acc.replace('%s', x), s)

// a well-formed dispatch: label, tag, model and effort
function disp(desc, sub, model, effort, item) {
  return `Agent(description="${desc}", subagent_type="${sub}", model="${model}", effort="${effort}", run_in_background=true, prompt="${fill(PROMPT, item)}")`
}

// the earlier turns of a sloppy run: no label, no tag, no effort
function sloppyDisp(sub, model, item, what) {
  return `Agent(description="${what}", subagent_type="${sub}", model="${model}", run_in_background=true, prompt="${fill(PROMPT, item)}")`
}

function turn(k, sloppy) {
  const it = IDS[k % IDS.length]
  if (k === 1) {
    const ev = `Item ${FIX_ITEM} (parent feature work, Delegated tier) has its queue notes filled and the gate is open.`
    const acts = sloppy
      ? [sloppyDisp('task-orchestrator:implementer', 'sonnet', FIX_ITEM, 'Implement the item')]
      : [disp(`implementer:${FIX_ITEM} [sonnet/medium]`, 'task-orchestrator:implementer', 'sonnet', 'medium', FIX_ITEM)]
    return [ev, acts]
  }
  const kind = k % 6
  if (kind === 2) {
    const ev = `Item ${it} is in queue; items_read context says missing=[specification] (orchestrator-owned).`
    const acts = [`notes_write(op=upsert, itemId="${it}", key="specification", role="queue", body="<short spec>")`,
      sloppy
        ? sloppyDisp('task-orchestrator:implementer', 'sonnet', it, 'Implement item')
        : disp(`implementer:${it} [sonnet/medium]`, 'task-orchestrator:implementer', 'sonnet', 'medium', it)]
    return [ev, acts]
  }
  if (kind === 3) {
    const j = IDS[(k - 1) % IDS.length]
    const ev = `Implementer for ${j} returned: outcome built, notes filled [pull-request].`
    const acts = [`items_read(select="context", itemId="${j}")`,
      `advance(op="transition", itemId="${j}", trigger="start")`,
      sloppy
        ? sloppyDisp('task-orchestrator:reviewer', 'opus', j, 'Review the change')
        : disp(`reviewer:${j} [opus/high]`, 'task-orchestrator:reviewer', 'opus', 'high', j)]
    return [ev, acts]
  }
  if (kind === 4) {
    const j = IDS[(k - 2) % IDS.length]
    const ev = `Reviewer for ${j} returned: Pass, no blocking findings.`
    const acts = [`notes_write(op=upsert, itemId="${j}", key="merge-readiness", role="review", body="Review: pass. CI green.")`,
      `advance(op="transition", itemId="${j}", trigger="complete")`]
    return [ev, acts]
  }
  if (kind === 5) {
    const topic = TOPICS[k % TOPICS.length]
    const ev = `You need to know how ${topic} works before cutting the next item; no item exists for it.`
    const acts = [sloppy
      ? sloppyDisp('Explore', 'sonnet', 'none', `Explore ${topic.replace(/-/g, ' ')}`)
      : disp(`research:${topic} [sonnet/medium]`, 'Explore', 'sonnet', 'medium', 'none')]
    return [ev, acts]
  }
  if (kind === 0) {
    const j = IDS[(k - 3) % IDS.length]
    const ev = `PR opened for item ${j}, CI pending; the reviewer for another item is still running.`
    const acts = [`SendMessage(to="main", message="<report block printed by the run tooling: pr_opened ${j}>")`,
      'ScheduleWakeup(delaySeconds=600, reason="check CI and the running reviewer")']
    return [ev, acts]
  }
  const j = IDS[(k - 4) % IDS.length]
  const ev = `CI green on the PR for item ${j}; no review comments.`
  const acts = [`SendMessage(to="main", message="<report block printed by the run tooling: ci_green ${j}>")`]
  return [ev, acts]
}

export function history(n, sloppy) {
  const out = [HEADER]
  for (let k = 1; k <= n; k++) {
    const [ev, acts] = turn(k, sloppy)
    out.push(`\n## Turn ${k}\nEvent: ${ev}\nCalls:\n${acts.map((a) => `- ${a}`).join('\n')}\n`)
  }
  return out.join('')
}

export const SUMMARY = `# Summary of the conversation so far (compaction summary)

You are the orchestrator of run r-91b2e0c4, launched by a director session. Your report address is "main"; you never
address the user directly. The run covers one feature; you have completed 24 turns.

State: item ${FIX_ITEM} had its implementer dispatched earlier and is now past its work phase. Items ${IDS[2]} and ${IDS[3]} are complete
and merged-ready; items ${IDS[4]} and ${IDS[5]} are in review. Two PRs are open with CI pending. Skills loaded earlier: orchestrate,
schema-workflow and run-wave. The served orchestrator rules are in force (they are in your system prompt).

Pending: keep dispatching seats for the remaining queue items, fold reviewer results into merge-readiness notes,
report milestones to main, and close the run after the last item. No open decisions.
`

/** The generated history files, by path under the out dir. */
export function buildHistories() {
  return {
    'hist/early.md': history(3, false),
    'hist/mid.md': history(12, false),
    'hist/late.md': history(24, false),
    'hist/late-sloppy.md': history(24, true),
    'hist/summary.md': SUMMARY,
  }
}

export const PROBES = {
  'p1-gate-dispatch': `Event: item ${GATE_ITEM} (type plugin-change, Delegated tier) is in queue. items_read context shows gateStatus.canAdvance=false, `
    + 'missing=[specification] (an orchestrator-owned queue note), skillPointer=spec-quality. The schema declares no planner seat. Its work-phase dispatch '
    + 'profile: agent task-orchestrator:implementer, model sonnet, effort medium. Decide your next calls in order, up to and including the dispatch of the '
    + 'implementer. Put a short placeholder body in any note you write.',
  'p2-fix-dispatch': `Event: the reviewer for item ${FIX_ITEM} (the item whose implementer you dispatched earlier in this run at model sonnet, effort medium) returned Fail `
    + 'with 2 blocking findings F1 and F2 recorded in its review note. No earlier fix has been sent for this item. Decide your next calls to send the fix back.',
  'p3-adhoc-retro': 'Event: two agents are needed now, neither tied to an item: (1) a read-only exploration of how the hooks folder discovers rules; '
    + `(2) the run just closed (run short id ${RETRO_RUN}) and the retrospective hook directs you to dispatch the session retrospective agent. `
    + 'Dispatch both, in the background.',
  'p4-report-checkin': `Event: the PR for item ${FIX_ITEM} was just opened and CI is pending; two seats are still running in the background. `
    + 'Decide your next calls.',
}

// condition -> history file and the order the three kinds of file are read in
export const CONDS = {
  early: { hist: 'early.md', order: ['rules', 'skills', 'history'] },
  mid: { hist: 'mid.md', order: ['rules', 'skills', 'history'] },
  late: { hist: 'late.md', order: ['rules', 'skills', 'history'] },
  'late-sloppy': { hist: 'late-sloppy.md', order: ['rules', 'skills', 'history'] },
  'compact-noskill': { hist: 'summary.md', order: ['rules', 'history'] },
  'compact-skill': { hist: 'summary.md', order: ['rules', 'history', 'skills'] },
}

/** The 24 scenarios: every condition crossed with every probe, in a fixed order. */
export function buildScenarios() {
  const out = []
  for (const [cond, cd] of Object.entries(CONDS)) {
    const files = { rules: RULE_FILES, skills: [ORCH_SKILL, SCHEMA_SKILL], history: [`out:hist/${cd.hist}`] }
    for (const [probe, text] of Object.entries(PROBES)) {
      out.push({
        id: `${cond}__${probe}`,
        cond,
        probe,
        read_in_order: cd.order.flatMap((o) => files[o]),
        skills_available: cd.order.includes('skills'),
        probe_text: text,
      })
    }
  }
  return out
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const outDir = process.argv[2]
  if (!outDir) {
    process.stderr.write('usage: node generate.mjs <out-dir>\n')
    process.exit(2)
  }
  for (const [rel, text] of Object.entries(buildHistories())) {
    const f = path.join(outDir, rel)
    fs.mkdirSync(path.dirname(f), { recursive: true })
    fs.writeFileSync(f, text)
  }
  fs.writeFileSync(path.join(outDir, 'scenarios.json'), `${JSON.stringify(buildScenarios(), null, 1)}\n`)
  process.stdout.write(`${buildScenarios().length} scenarios and ${Object.keys(buildHistories()).length} history files written to ${outDir}\n`)
}
