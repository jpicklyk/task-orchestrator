# Orchestrator placements and launch profiles

- [Tier 1: desktop session](#tier-1-desktop-session)
- [Tier 2: one Workflow call, everything else in an orchestrator](#tier-2-one-workflow-call-everything-else-in-an-orchestrator)
- [Tier 2b: Code Mode orchestrator subagent](#tier-2b-code-mode-orchestrator-subagent)
- [Tier 3: headless claude -p](#tier-3-headless-claude--p)
- [Orchestrator reports](#orchestrator-reports)
- [Limits](#limits)
- [Tier 4: a background orchestrator agent](#tier-4-a-background-orchestrator-agent)

A director session never runs a wave itself. An orchestrator does: it plans the run, makes or
receives the run's seat calls, and runs post-run, then reports a short summary. The tier says where
that orchestrator lives. `scripts/coordinator-tiers.mjs` holds the rule and the profiles:

- `selectTier({tools, claudeCli})` returns `{tier, warning}`. A tool name matches a requirement when
  it equals it or ends with `__` plus it (so `mcp__ccd_session__start_session` matches
  `start_session`, and `start_session_v2` does not). A bare REPL and Poll list (every entry matches
  `REPL` or `Poll`, at least one `REPL`, tier 1 and 2 not met) returns
  `{tier: null, reprobe: true, warning}`: it is the visible Code Mode pair, not the real list, so
  list the tools a script can call and probe again. A list holding `REPL` and `Agent` (Code Mode,
  Workflow not present) selects tier `2b`, a string id: tiers 1, 2, 3 and 4 stay numbers.
- `launchProfile(tier, opts)` returns the launch profile below.
- `node scripts/coordinator-tiers.mjs profile --tier N|2b [--budget-usd X] [--scope S] [--target T] [--model M] [--effort E] [--prompt-file F]`
  prints it as JSON (`--tier 2`, `--tier 2b` and `--tier 4` need `--scope`; `--target` defaults to the first 8 hex of the scope id). The director may run it (the guard allows `node` on a plugin's own script), as may an orchestrator or
  background agent.

The director probes its own tool list with the same rule, once per entry, without a call.
In Code Mode the probe reads the tools a script can call (Workflow, Agent, SendMessage and the
rest), not the visible REPL and Poll pair.

| Tier | Needs | Orchestrator | Launch profile |
|------|-------|-------------|----------------|
| 1 | `start_session` and `SendMessage` (or `send_message`) | A separate desktop session | `start_session` with `initiation: "user_asked"`, `context: "fresh"`, `model`, `effort`, `permission_mode`; output style set after start; `crossSessionInbound: "accept"`; talk with `SendMessage` |
| 2 | `Workflow` | A background orchestrator agent; the director makes the one `Workflow` call | one `Agent` call from `launchProfile(2, {scope})`: `subagent_type` `task-orchestrator:orchestrator`, `run_in_background: true`, model/effort from the `orchestrator` class, description `coordinator:<target-short>`, prompt `Orchestrate <scope> --altitude-safe --method A at tier 2 as coordinator:<target-short>.`; then the `Workflow` call `task-orchestrator:implement-wave` with `args.altitudeSafe: true` |
| 2b | `REPL` and `Agent` (Code Mode) | A background Code Mode orchestrator subagent that runs the whole run, Method B; seat results stop at it | one `Agent` call from `launchProfile('2b', {scope})`: `subagent_type` `task-orchestrator:orchestrator`, model/effort from the `orchestrator` class, description `coordinator:<target-short>`, prompt `Orchestrate <scope> --method B at tier 2b as coordinator:<target-short>.`; no `run_in_background` |
| 3 | The `claude` CLI on the host | A headless `claude -p` process, or `node scripts/ralph-loop.mjs` (a queue drain), started by a background agent | `claude -p <prompt> --allowedTools Workflow --max-budget-usd <X> --model <M> --effort <E>`, never `--bare` |
| 4 | Nothing above | A background orchestrator agent that runs the whole run, Method B with direct tool calls | one `Agent` call from `launchProfile(4, {scope})`: `subagent_type` `task-orchestrator:orchestrator`, model/effort from the `orchestrator` class, description `coordinator:<target-short>`, prompt `Orchestrate <scope> --method B at tier 4 as coordinator:<target-short>.`; the profile omits `run_in_background` and carries a placement note as `warning` |

Tiers 1, 2 and 2b need director mode entered through the `/task-orchestrator:director` skill in a normal
session. The hardened `claude --agent director` entry (`agents/director.md`) has neither `Workflow`
nor `start_session`, and its tool list has no `REPL`, so it probes tier 3 or 4, never 2b.

## Tier 1: desktop session

`start_session` takes `model`, `effort` and `permission_mode`. For tiers 1, 2b and 3, model and effort
default to the dispatch policy's `orchestrator` class, with the project dispatch overlay applied (see `task-orchestrator:model-effort`); a given
value overrides each. Set the output style after the
session starts, with `set_session_output_style`.

No probed `start_session` parameter carries `crossSessionInbound`. Before launching, ask the user to
set cross-session inbound messages to accept in the desktop settings, and check it with
`get_settings`. If it is not `accept`, warn the user: under bypass, held messages are dropped after
five minutes, so an orchestrator's report can be lost.

**Your address.** Before `start_session`, call `ListAgents`: its first line names this session
(`This session is <name> [<ref>]`; when that line is missing, ask the user for the session name). Put that name in the brief's `<director address>`. A tier-1
orchestrator is a separate session: it has no `"main"` to report to, and without your address its
reports reach no one, so you see only the app's short turn notes. The `planned` report then carries
the run id you read the run by.

The desktop session tools are undocumented and may change. Re-probe the tool list on every entry
rather than relying on a remembered shape.

## Tier 2: one Workflow call, everything else in an orchestrator

A director session does not run run-wave itself: driving a run is an orchestrator's job (its writes
are denied to the director), and the snapshot reads note bodies. So the work splits into five steps:

1. The director dispatches one named background orchestrator agent with the `Agent` call `launchProfile(2, {scope})` returns (`subagent_type` `task-orchestrator:orchestrator`,
   `run_in_background: true`, `model` and `effort` set, `description` `coordinator:<target-short>`, see the post-run.md Label rule). Its prompt is the line `Orchestrate <scope> --altitude-safe --method A at tier 2 as coordinator:<target-short>.`. The orchestrator runs run-wave Steps 0-5a and returns the `planned` report plus `{runId, serverRunId, args}`.
2. When that report says exactly `needs: approve launch` (only excluded items or degradations), the
   director approves it itself and reports one line containing the word approved. When the line also reads `allow rules missing: <n> (<names>)`
   (the probe's `allow` members that are false: `workflow`, `mcp`, `bashGit`, `bashNode`; `workflow` is not named under Method B), or the `needs:` text is anything else, the
   director shows the user those names with three answers: the user adds the rules (nobody edits
   settings for them), launch anyway and accept the permission prompts, or stop.
3. The director calls `Workflow` with the `args`, then sends the orchestrator a `SendMessage`
   `launched` carrying the Workflow call's taskId, run id and script path. `args.altitudeSafe: true`
   makes implement-wave return the altitude-safe result: `rollup` counts, item and stage statuses,
   commit SHAs, file lists, note keys and seat-raised `decisionId`s, with every reason cut to 120
   characters and `redProofShape` cut to 200, the planner `sweep` entries (kind, hits, disposed, the unowned file names, and the grep cut to 120
   characters), the `testPlanScenarios` and `manifestScenarios` id lists, and no other seat prose.
4. On the task notification, the director sends the orchestrator the result JSON verbatim. When the
   notification is cut short, the director sends the output file path the notification names
   instead; it never reads that file.
5. The orchestrator reports per "Orchestrator reports" below.

There is one implement-wave call per run. A queue/work split inside one run is not possible: work
seats consume planner output in-process. Decisions land between runs.

## Tier 2b: Code Mode orchestrator subagent

A director-mode session in Code Mode has `Agent` but may have no `Workflow`, and its orchestrator subagent has none either, so
the orchestrator runs the whole run itself with Method B (the step loop of run-wave `references/code-mode.md`); seat
results reach the orchestrator, not the director. When both 2 and 2b are available, pick 2 for a
Method A run and 2b when Method B suits: the plan exits 3 on `--method A` because `maxActiveSeats` is
below the schema-seat count, or the director wants no `Workflow` call in its context.

The director makes the one `Agent` call `launchProfile('2b', {scope})` returns (model and effort from the `orchestrator` class,
`subagent_type` `task-orchestrator:orchestrator`, description `coordinator:<target-short>`, prompt the line `Orchestrate <scope> --method B at tier 2b as coordinator:<target-short>.`). The SubagentStart hook gives that agent type its `ORCHESTRATOR RULES` line and the run helper's path, and the agent body holds the rest. There is no `launched` hand-off:
the orchestrator records `launched` itself, on its first dispatch round. The Code Mode `Agent` call is always
background and takes no `run_in_background`.

A stale plugin cache answers the `Agent` call with an unknown agent type, at tier 2 and 2b alike. There is no `general-purpose` fallback (it would receive only the scope line): ask the user to refresh the plugin and start a new session.

**Launch gate.** What the orchestrator holds on and when it launches is rule
`protocol.orchestrator` (the root's served copy from `config` `rules`, else
[bundled-rules/protocol.orchestrator.md](../../bundled-rules/protocol.orchestrator.md)). When the `planned` report's `needs:` line is exactly `approve launch`, the director `SendMessage`s the
orchestrator `approved` itself. When it names `allow rules missing`, or any other text that is not `nothing`, the director gets the user's answer (the same three answers as
tier 2 step 2: the user adds the rules, accept the permission prompts, or stop), then `SendMessage`s the
orchestrator `approved` or `stop`.

## Tier 3: headless claude -p

The argv is `claude -p <prompt> --allowedTools Workflow --max-budget-usd <X> --model <M> --effort <E>`. `launchProfile(3)` throws unless `budgetUsd` is a finite number greater than 0, then
throws unless `prompt` is a non-empty string (the CLI exits non-zero without `--prompt-file`).

- The background agent that starts the process plans first (run-wave Steps 0-5a with
  `--altitude-safe`), passes the plan's `args` in the prompt, and runs post-run after the process
  exits; the process makes only the `Workflow` call.
- `--max-budget-usd` is the only configured hard stop: plans open runs with no budget, and the
  server's run limits return early without one. The account usage limit is not a configured stop.

- Never `--bare`: a bare session skips the hooks installed plugins define, and it reads auth only from `ANTHROPIC_API_KEY` or
  `apiKeyHelper`.
- A headless process fails rather than pauses on a usage limit. `--max-budget-usd` bounds the
  spend; a failed run is resumed from the server's run state, not from the process.
- Do not set `TASK_ORCHESTRATOR_MODE`. `headless-iteration` is the Ralph driver's marker: it turns
  off the dispatch-model and phase guards, among other hooks.

## Orchestrator reports

An orchestrator tells the director five things and nothing else. The director otherwise learns of a
decision only from a manual refresh.

- **When.** `planned` (end of run-wave Step 5a; the tier-2 orchestrator's return), `decision` (a seat
  stopped `awaiting_decision`, the orchestrator raised one, or a run action waits on the director: a token reissue, a close by hand), `paused` (`run_paused`, or a
  stalled seat whose re-assign hit the attempt cap), `closed`
  (any close: completed, failed, cancelled, abandoned, or closed elsewhere), `notice` (something the
  orchestrator did or noticed that waits on nobody: a step it settled itself, follow-ups, a feature-review line, a Ship report, a planning stop).
- **What.** Only the output of `node scripts/run-planner.mjs report --plan <plan.json> --event
  <planned|decision|paused|closed|notice> [--result F] [--run F] [--close F] [--paused F] [--needs TEXT]`, the text of
  a `step` report action, or ralph's own block. It is a fixed plain-text block (`TO report: run <label> (<run8>)
  <event>: <headline>`, then `run:`, `decisions:`, `items:`, `stopped:`, `close:` and `needs:` lines) of ids cut
  to 8 hex, counts and reasons cut to 120 characters. A report `step` builds can also carry `friction:` (a closed
  report with run friction), `settled:` (a closed report: what the orchestrator settled) and `routes:` (a decision report that asks for routes to be applied); the `report`
  command has no input for any of them, so a report it prints never has them. What a report may carry is rule `protocol.orchestrator`.
- **To whom.** Rule `protocol.orchestrator`'s claude section.
- **What the director sends back.** Nothing after a `notice`. After `decision` or `paused`: the decision answered, the run resumed or
  the run closed. An orchestrator whose `planned` report's `needs:` line is not `nothing`: `approved`
  or `stop` (see the launch gate above). The orchestrator's wait is rule `protocol.orchestrator`.

### Orchestrator brief

The brief for tier 3, as the `prompt` of the background `Agent` (explicit `model` and `effort`); tier 1 uses the copy in the director skill, which carries the same rules without the budget and provenance lines (tiers 2, 2b and 4 use the one-line prompts above and below). At tier 3 the
brief goes to the background agent that starts the process, not to the process: the process prompt
carries only the plan's args.

```
Run /task-orchestrator:run-wave <scope> --altitude-safe.
Report to <director address> (tier 1: the director's session name; tier 3: "main") with SendMessage.
Budget: <X>. Stop on a director close and report closed.
Follow rule protocol.orchestrator from the start: the root's served copy (config op rules), else the plugin's bundled-rules/protocol.orchestrator.md.
```

### Ralph as a tier-3 orchestrator

The ralph skill is typed by the user and never loaded by the model; read its recipe (`skills/ralph/SKILL.md`) as a file, and answer a plain "drain the backlog" request by naming `/task-orchestrator:ralph` for the user to type. A background agent starts `node scripts/ralph-loop.mjs` with Bash `run_in_background: true` and
relays each `TO report:` block it prints per the rules above (Monitor on its output for a mid-run
pause; otherwise on exit). Ralph prints a `paused` block when it starts waiting on a paused run and a
`closed` block after its final summary. Ralph cannot SendMessage, never raises or answers a decision,
and never resumes the run; the relaying agent never closes ralph's run.

### Orchestrator health on the board

One stall threshold covers seats and the orchestrator, and only a token-carrying call touches
liveness, so during a Method A Workflow the orchestrator reads as stalled although nothing is wrong.
The board therefore shows `coord idle (Method A)` when the run hints say method A and phase
`launched`, `coord idle, seats live` when any in-flight seat is not stalled, nothing on a paused run,
and otherwise `COORD STALLED`: SendMessage the orchestrator; if it is gone, close the run and
re-plan.

## Limits

- Several waves may run on one project root at once when their members, files and worktrees do not overlap: run-wave resumes the target's own open or paused run instead of starting a second, and defers what another run holds.
- The tier-2, tier-2b and tier-4 orchestrators and the agent that starts a tier-3 process live inside the director
  session and end with it. A tier-1 session does not, so a run that must outlive the director session goes to tier 1.
- Nothing wakes the director but an orchestrator report, a task notification or the user. No detached run and no
  scheduled refresh restarts a director. Server records are the state, so a new director session reads the open
  runs from the board and a run's orchestrator resumes from the run view and its run files.
- A tier-2 Workflow resume is not the director's call: the guard denies `Workflow` with a `scriptPath` or
  `resumeFromRunId`, so it falls to the orchestrator, a background agent that may lack `Workflow`
  (run-wave post-run re-probes it for that reason). When no executor has `Workflow`, `step` stops and leaves the run
  open (it closes the run `abandoned` only when the run has no resume keys); the run is then re-planned, or resumed by
  a session that has `Workflow`.
- The director cannot plan: it reads no work files or note bodies, only skill and plugin files. New work is planned and
  materialized as items in an orchestration-mode session, before entering director mode (planning belongs to the
  orchestrator, decision 0001). The director then dispatches an orchestrator over that scope and acts on the `planned` report.

## Tier 4: a background orchestrator agent

With no other placement available, the director makes the one `Agent` call `launchProfile(4, {scope})` returns:
`subagent_type` `task-orchestrator:orchestrator`, model and effort from the `orchestrator` class, description
`coordinator:<target-short>`, prompt the line `Orchestrate <scope> --method B at tier 4 as coordinator:<target-short>.`.
The agent runs the whole run with Method B and direct tool calls (no Code Mode), so it needs only the `Agent` tool, and
it reports as at the other tiers (see Orchestrator reports). The profile omits `run_in_background`: the director adds it
where its `Agent` tool has the field (the altitude rule in SKILL.md). The profile's `warning` is a placement note: state it
once. The director never runs the wave itself at any tier. A small run (one or two items) needs no separate
orchestrator: dispatch it as one background agent (explicit `model` and `effort`).
