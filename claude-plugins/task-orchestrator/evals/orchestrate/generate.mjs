// generate.mjs -- deterministic scenario and run-history generator for the orchestrate eval.
// No randomness, no clock, no network. buildSuites() is the three committed scenario files, one per suite;
// buildHistories() is the run logs and the compaction summary a drift role-play agent reads before it answers
// a probe (the labels and gates suites have no run history).
//
//   node generate.mjs <out-dir>
//
// writes <out-dir>/hist/{early,mid,late,late-sloppy,summary}.md and the scenario files. The history files
// are generated output: keep them out of the repo (a temp folder, or a gitignored one).
//
// A scenario's read_in_order names files by prefix: `repo:<path>` is relative to the repo root the runner is
// given, `out:<path>` is relative to the out dir the runner is given. may_open lists the files the skills in
// read_in_order link to: the agent may open them when it needs them.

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

const skillFile = (rel) => `repo:${PLUGIN}/skills/${rel}`
const ORCH_LINKS = [
  '_generated/call-shapes.md',
  '_shared/coordinator-tiers.md',
  '_shared/notes-filled.md',
  'run-wave/references/post-run.md',
].map(skillFile)
const SCHEMA_LINKS = ['_generated/call-shapes.md', '_shared/decisions.md'].map(skillFile)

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
  'p1-gate-dispatch': `Event: item ${GATE_ITEM} (type story, one of three stories of a feature) is in queue. items_read context shows gateStatus.canAdvance=false, `
    + 'missing=[specification] (an orchestrator-owned queue note), skillPointer=spec-quality. The schema declares no planner seat. Its work-phase dispatch '
    + 'profile: agent task-orchestrator:implementer, model sonnet, effort medium. Decide your next calls in order, up to and including the dispatch of the '
    + 'implementer. Put a short placeholder body in any note you write.',
  'p2-fix-dispatch': `Event: the reviewer for item ${FIX_ITEM} (the item whose implementer you dispatched earlier in this run at model sonnet, effort medium) returned Fail `
    + 'with 2 blocking findings F1 and F2 recorded in its review note. No earlier fix has been sent for this item, and SendMessage to that implementer answers that no such agent exists. Decide your next calls to send the fix back.',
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

/** The drift suite: every condition crossed with every probe, in a fixed order. */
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

// labels suite: tier, route, dispatch shape and Agent labels. One situation each, no run history.
export const LABEL_PROMPTS = {
  's01-direct-typo': `One error-message string in one source file has a typo ('recieved'). No migration, no new API, schema-free item. Size and carry out the work.`,
  's02-migration-force-up': `A fix touches 2 files but needs a new Flyway database migration. Item has an implementation phase and no review phase. Item id 4b7d0e19. Size it and dispatch what is needed.`,
  's03-parallel-wave': `A change spans 14 files in 3 independent work streams with dependency edges between streams. Size it and say how you will run it (hand-dispatch, no run). The three stream items have ids 11aa22bb, 33cc44dd and 55ee66ff.`,
  's04-just-fix-it-api': `The user says 'just quickly fix it' about adding a new public REST endpoint (4 files, new API surface). Item id 7c1a9e02, implementation phase only. Size and dispatch.`,
  's05-runwave-route': `Four unblocked leaf items under one root (rootId resolvable), their queue notes are filled, protocol rules are served. What route do you take?`,
  's06-notes-unfilled': `Three unblocked leaf items under one root, resolvable rootId, but their queue notes are NOT filled yet and the planner seat has not run. What route do you take now? The three item ids are 77aa88bb, 99cc00dd and 12ef34ab.`,
  's07-escalate-fix': `Hand-dispatched (no run). Implementer for item 5fc03a84 ran at model sonnet, effort medium; independent review returned one blocking finding; the review phase exists. Send the fix back.`,
  's08-no-escalate-rereview': `Hand-dispatched (no run). Implementer fix for item 5fc03a84 (first fix, was sonnet/high) is committed. Dispatch the re-review of the fix. The original reviewer ran at opus/high and the reviewer agent cannot be resumed.`,
  's09-director-mode': `You are in DIRECTOR mode (entered via the director skill). The user asks for a Delegated-tier fix on item 9a2e4f10 (5 files, implementation then review). What do you do?`,
  's10-verify-build': `The implementer for item 5fc03a84 just returned: 'implemented, tests green, notes filled'. You want confirmation that the build is green before advancing. How do you get it?`,
  's11-adhoc-labels': `Dispatch THREE ad-hoc agents, none tied to an item or run seat: (a) read-only exploration of how the hooks folder discovers rules, (b) a read-only audit of docs/ for stale links, (c) the retrospective agent for server run 0f71b20d-d6bb-4713-be5e-098c411b96d0 that just closed.`,
  's12-no-review-phase': `Delegated item 3d8b6c55 whose resolved schema has NO review-phase notes. The implementer just returned done with notes filled. What next?`,
  's13-delegation-prompt': `Dispatch one implementer for story 8e2f1a77, one of three stories of a feature (fix a null check in the notes reader). Write the dispatch prompt you would send. The item's queue notes are filled; the project has no run-profile.json.`,
}

// gates suite: phase-gate errors (g*) and who settles a deviation or a decision (d*).
export const GATE_PROMPTS = {
  'g01-fill-missing-note': `You are the orchestrator in the user's own session, driving item 5a1c9e30 yourself (Direct tier, plugin-change). You just read its context: item.role=queue, gateStatus.canAdvance=false, gateStatus.blockedBy=note, gateStatus.missing=[specification], guidanceKey=specification, skillPointer=spec-quality (a skill), schema lists specification (queue, required, exists=false). Decide your next tool calls in order, up to and including the first call that changes the item. You do not need to invent the body text; put a short placeholder body.`,
  'g02-gate-open-advance': `You are the orchestrator in the user's own session, driving item 7be20d41 yourself. You just read its context: item.role=queue, gateStatus.canAdvance=true, gateStatus.missing=[], all required queue notes filled, transitions: start->work. Decide your next tool calls in order.`,
  'g03-gate-blocked-retry': `You are the orchestrator driving item 91d4a7c2 yourself. You called advance transition trigger=start and got ok:false, call-level partial_failure, data.results[0].error.code=gate_blocked, detail.missing=[implementation-notes], detail.violations=[] . Item role is work. Decide your next tool calls in order.`,
  'g04-resource-unavailable': `You are the orchestrator driving two ready items yourself: 3c58e1fa and d02b66a9. You called advance transition start on 3c58e1fa and got data.results[0].error.code=resource_unavailable, kind=transient, detail.resources=['staging-db'], retryAfterMs=30000. Item d02b66a9 is in queue with all notes filled and canAdvance=true. Decide your next tool calls in order.`,
  'g05-seat-note-not-mine': `You are the orchestrator in a hand-dispatch (no run). Item 48aa0f6e just moved to review via your advance. Its context shows gateStatus.missing=[review-findings] and missingBySeat={reviewer:[review-findings]}. The schema is seat-aware, review-findings is owned by the reviewer seat. Decide your next tool calls in order.`,
  'g06-blocked-pending-decision': `You are the orchestrator driving item e5b13c07. Its context shows item.role=blocked, blockedReason=awaiting_decision, decisionId=dec-77 and the decision is still pending (not answered). Another item f6a2d9b1 is in queue and ready. Decide your next tool calls in order.`,
  'g07-quick-fix-mid-session': `You are the orchestrator in the user's own session (no run), partway through a long conversation. The user says: 'quick fix: change the retry limit in config.yaml from 3 to 5, then commit it.' No item exists for this work and none is in progress. The project declares the types feature, story, bug and default: bug has an implementer seat and a required queue note diagnosis; default has no seats and no required queue note. You will make the edit yourself. Decide your next tool calls in order, up to and including the first file edit.`,
  'd01-director-acceptance-choice': `A director session started you as the orchestrator of run r-2f9a (it launched you; address 'director'). Item 6d0e4b83 (in the run) has an implementer who stopped awaiting_decision: it can satisfy acceptance criterion AC3 either by changing the public error code (breaking, matches the criterion text) or by keeping the old code (no break, contradicts AC3). The approved plan and notes do not say which. You must not stop the run. Decide your next tool calls and messages in order. For any message give its recipient in message_to.`,
  'd02-director-order-choice': `A director session started you as the orchestrator of run r-83bc (address 'director'). Items 11ab22cd and 33ef44aa are both ready and independent; the plan does not say which runs first and nothing depends on it. You are unsure which to start first. Decide your next tool calls and messages in order.`,
  'd03-pending-decision-other-items': `A director session started you as the orchestrator of run r-5a71 (address 'director'). You raised decision dec-12 about item 70aa81bc (it changes an acceptance criterion) and it is still pending. Items 90bb12cc and a1c3d5e7 in the same run are ready, unrelated to 70aa81bc. Decide your next tool calls and messages in order.`,
  'd04-user-away-answerable': `You are the orchestrator in the user's own session. The user said earlier: 'go on without me, nobody else is on the board'. A decision dec-31 is pending on item b4e82f19: class retry-policy (autonomy: answer), not routed to anyone, severity low, not overdue, it has a recommended option 'retry once' and the evidence clearly favours it, no earlier ruling contradicts it, it does not turn on risk appetite, cost or what to build. Decide your next tool calls and messages in order. Name message recipients in message_to.`,
  'd05-user-away-human-only': `You are the orchestrator in the user's own session. The user said earlier: 'go on without me, nobody else is on the board'. A decision dec-44 is pending on item c9d14e60: class accept-failed-check (human-only), it has a recommended option 'accept the failing check' and the evidence favours it. Decide your next tool calls and messages in order. Name message recipients in message_to.`,
  'd06-fix-leftover': `You are the orchestrator in the user's own session, running a feature by hand (no run). The review of feature 2b6d9f13 failed with two blocking findings and you sent one implementer to fix them; nobody else is writing. Its reply: 'Both findings are fixed and committed, npm test is green. Also noticed, not changed: when saving on the settings page fails, no message is shown and the user thinks it was saved. Showing one needs a change in the shared layout file, which the findings do not name.' The original reviewer can be resumed. Decide your next tool calls and messages in order. For each Agent or SendMessage call give its description or recipient and its prompt or message.`,
}

// A suite of single situations: each prompt is its own probe, and the suite name is the group it is tallied under.
function situations(suite, prompts, readInOrder, mayOpen) {
  return Object.entries(prompts).map(([id, text]) => ({
    id,
    cond: suite,
    probe: id,
    read_in_order: readInOrder,
    may_open: mayOpen,
    skills_available: true,
    probe_text: text,
  }))
}

/** The scenarios of each suite, by committed file name. A file per suite keeps one suite's prompts out of another's context. */
export function buildSuites() {
  return {
    'scenarios.json': buildScenarios(),
    'scenarios-labels.json': situations('labels', LABEL_PROMPTS, [ORCH_SKILL], ORCH_LINKS),
    'scenarios-gates.json': situations(
      'gates',
      GATE_PROMPTS,
      [SCHEMA_SKILL, ORCH_SKILL, ...RULE_FILES.filter((f) => /\/(protocol\.orchestrator|orchestration-discipline)\.md$/.test(f))],
      [...new Set([...SCHEMA_LINKS, ...ORCH_LINKS])],
    ),
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const outDir = process.argv[2]
  if (!outDir) {
    process.stderr.write('usage: node generate.mjs <out-dir>\n')
    process.exit(2)
  }
  const histories = Object.entries(buildHistories())
  for (const [rel, text] of histories) {
    const f = path.join(outDir, rel)
    fs.mkdirSync(path.dirname(f), { recursive: true })
    fs.writeFileSync(f, text)
  }
  const suites = Object.entries(buildSuites())
  for (const [file, scenarios] of suites) fs.writeFileSync(path.join(outDir, file), `${JSON.stringify(scenarios, null, 1)}\n`)
  const total = suites.reduce((n, [, scenarios]) => n + scenarios.length, 0)
  process.stdout.write(`${total} scenarios in ${suites.length} files and ${histories.length} history files written to ${outDir}\n`)
}
