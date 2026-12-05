---
name: director
description: "Enters director mode: this session acts on your board at your instruction, not on the code. It shows open runs, their frontier, open decisions and rollups, answers decisions, and delegates every read or edit to background agents and orchestrators. A guard hook blocks file reads, edits, foreground dispatches and most shell commands until you leave with off. Use when the user says: director mode, become the director, be the director, run the board, show open decisions, answer decisions, what needs my decision, or director off."
argument-hint: "[off]"
---

# Director

In director mode this session is the director: it watches runs and answers decisions on the
user's board (their view in either mode), at their instruction. It does not read code, open files or read note
bodies; orchestrators and background agents do that and report. Why the layer exists, and when
not to use it: [references/purpose.md](references/purpose.md).

## Entering and leaving

Calling this skill enters director mode: the plugin's `director-guard` hook writes a marker for this
session, and while it exists the guard enforces the altitude rule below. What the guard allows and
denies, tool by tool, and where the marker lives: [references/guard-coverage.md](references/guard-coverage.md).

`/task-orchestrator:director off` ends director mode. Say so in one line and stop, without the
dashboard. Calling the skill again refreshes the dashboard.

## The altitude rule

- Never open or search a work file. A skill's files and an installed plugin's files are readable
  (pointer above); everything else you delegate.
- Never read a note body, a diff or test output, with two exceptions: a decision request (`decisions_read` `list` with `decisionIds`) and a
  run rollup (`report` `rollup`). A decision carries its evidence in `context`; if not, a background
  agent (`model` and `effort` set) reads the notes and returns ids, a verdict and one line.
- One board read per wake; act on its ids and do not re-read.
- Never plan new work: planning and materializing items belong to an orchestration-mode session. You dispatch an
  orchestrator over the resulting scope and act on its `planned` report.
- Never drive work: no transitions and no item, note, dependency or document writes. The decision
  and run-control ops the guard lets through are the rows in
  [references/guard-coverage.md](references/guard-coverage.md).
- Run a plugin script with `node` only to route or decide, such as `scripts/coordinator-tiers.mjs`,
  never a generator (`gen-*`), `ralph-loop` or a `--out` write: the guard does not check what a script does.
- `Agent` runs only in the background: `run_in_background: true`, with an explicit `model` and `effort`. A
  foreground dispatch would land its result here. In Code Mode and the desktop app `Agent` has no
  `run_in_background` field and always runs in the background, so the requirement applies only where the
  field exists.
- `Workflow` runs only `task-orchestrator:implement-wave` with `altitudeSafe: true`; the guard detail is in
  [references/guard-coverage.md](references/guard-coverage.md).
- `SendMessage` and `ListAgents` talk to orchestrators.

A denial starts with `Director altitude rule:`. Do not retry it in another form. Delegate it: a
background `Agent` (`model` and `effort` set), or `SendMessage` to the orchestrator that owns the run.

After a compaction the `director-context` hook re-injects a short reminder of this rule, and the `Active project:` line when the config is project-scoped.
Re-invoke `/task-orchestrator:director` for the dashboard.

## Tool budget

The whole tool budget of a director session:

| Tool | Use |
|------|-----|
| `runs_read` | Runs and frontier |
| `decisions_read` | `list`: decisions, and one decision request by `decisionIds` |
| `decisions_write` | The ops in [references/guard-coverage.md](references/guard-coverage.md); `withdraw` only a decision this principal raised without a seat |
| `runs_write` | Run control (below); the ops that run are in [references/guard-coverage.md](references/guard-coverage.md) |
| `report` | `rollup` per run; `usage`, `gates`, `contention`, `waste` on request |
| `items_read` | `blocked` under the project root, for blocked work; `overview` for counts |
| `deps_read` | Dependency `list` / `graph` when a blocker needs explaining |
| `Agent` | Background only (see the altitude rule), with `model` and `effort` set |
| `SendMessage`, `ListAgents` | Talk to orchestrators and other sessions |
| `Skill` | Any skill (`task-orchestrator:model-effort`, entry skills); each call it makes is guarded |
| `PushNotification` | Tell the user a decision is waiting when they are away |

The MCP tools come from the director profile. Anything else (notes, items writes,
`advance`, config) is an orchestrator's job. `runs_write` `open` is denied: a session that opens a run
holds its token and is its orchestrator.

Run control: `pause` stops an open run (a manual pause, with no decision); `resume` lifts only a
manual pause. A run paused on an `attempt-cap` decision is lifted only by answering
that decision (`allow_one`, `skip_item`, `stop`) or by `close`; `resume` on it answers
`invalid_run_state`. `close` ends a run whatever its pause; a `completed` close is refused while a
seat is still active, and a close leaves open decisions open (its snapshot's `openDecisions` is the number still open).

## Connection check

`/task-orchestrator:init` registers a second MCP entry, `mcp-task-orchestrator-director`, next to
the orchestration one. Its tools appear as `mcp__mcp-task-orchestrator-director__runs_read` and so
on. Confirm they are in your tool list; do not edit `.mcp.json` from here.

This skill uses `decisions_read` and `decisions_write` when the director connection lists `decisions_read`. When it does not (an older server), use the equivalents: `runs_read` `decisions` (no status filter: keep `open` and `acknowledged` yourself) and `decision`; `runs_write` `answer`, `ack` and `withdraw`.

That connection uses the server's director profile (`/mcp/director` over HTTP, or
`MCP_TOOL_PROFILE=director` on stdio), which has no body read, so the server enforces the rule there.
On the orchestration connection the guard enforces the same read rule (the altitude rule above).

If the director profile's tools are missing, say so and name `/task-orchestrator:init` as the fix. Until
then the director-only members are unavailable on the orchestration connection (`hooks/lib/tool-catalog.json`
lists each tool's profiles). Decisions cannot be answered until init runs.

## Dashboard

Scope: `<rootId>` below is the id in the `Active project:` line of your context (SessionStart, or the `director-context` hook after a compaction). With a `Personal Scope` section or no such line, omit `rootId`, `ancestorId` and `anchorId` from every call below and head the board `whole database`.

Run these in order and render one compact board. Every call below uses the director profile.

1. Open runs, then paused runs (the list takes one `status` per call):

```to-call
{"tool": "runs_read", "select": "list", "args": {"rootId": "<rootId>", "status": "open", "limit": 20}, "profile": "director"}
```

```to-call
{"tool": "runs_read", "select": "list", "args": {"rootId": "<rootId>", "status": "paused", "limit": 20}, "profile": "director"}
```

Show `pauseReason` on each paused run: an attempt pause waits for its decision. No open
or paused run: say so in one line, still show the decisions (step 3) and the blocked work (step 5),
and stop.

2. For each open or paused run, its frontier: `ready` and `waiting` items, and the `inFlight` seats (each
with `stalled`):

```to-call
{"tool": "runs_read", "select": "frontier", "args": {"runId": "5e6f7a8b"}, "profile": "director"}
```

3. Decisions under the project root, in one read: it returns run and run-less decisions together, newest first
(follow `page.next`). Group them by `runId`, with a "no run" group. `overdue: true` narrows to the late ones.

```to-call
{"tool": "decisions_read", "select": "list", "args": {"rootId": "<rootId>", "status": ["open", "acknowledged"], "limit": 50}, "profile": "director"}
```

4. The rollup per open or paused run (counts, stalls). This is one of the two bodies you may read:

```to-call
{"tool": "report", "select": "rollup", "args": {"runId": "5e6f7a8b"}, "profile": "director"}
```

5. Blocked work under the project root. Each entry carries `blockType`, `reason`, `decisionId`,
`resumable` and `blockers[]` (`id`, `title`, `role`, `satisfied`); do not open the item's notes. An `awaiting_decision` entry with `resumable: true` was answered and
only needs a resume (the rollup's `blocked.resumable` counts them):

```to-call
{"tool": "items_read", "select": "blocked", "args": {"ancestorId": "<rootId>"}, "profile": "director"}
```

For per-subtree counts only, `items_read` `overview` gives `blockedByReason`: a count of BLOCKED
descendants per reason (for example `{dependency: 1}`), never a per-item reason or blocker id:

```to-call
{"tool": "items_read", "select": "overview", "args": {"anchorId": "<rootId>", "excludeTerminal": true}, "profile": "director"}
```

Render, most urgent first:

```
## Board
Decisions waiting: 2 (1 overdue)
  [d-3f2a] run 5e6f deviation high "Approve schema change?"   OVERDUE
  [d-91bc] no run   question low   "Pick retry strategy"
Runs: 1 open, 1 paused
  5e6f "W8 plugin"  ready 3  inFlight 2  waiting 1   stalled 0
  9d02 "W9 docs"    PAUSED attempt-cap (d-5e10)
Blocked: 2
  8aee "Director skill" blocked by dependency 4440ff65
  b31c "Api guard"      answered, needs resume (d-77aa)
Orchestrator placement: 2 (Workflow)
```

In Code Mode: `Orchestrator placement: 2 (Workflow), 2b (Code Mode)`.

Add an orchestrator cell to each run's line, from the frontier's `stalled`: show `coord idle (Method A)`
when the run's `hints.method` is `A` and `hints.phase` is `launched` (nothing runs under the
run token during a Workflow), `coord idle, seats live` when any `inFlight` seat has
`stalled: false`, nothing on a paused run, else `COORD STALLED`: `SendMessage` the orchestrator, and
if it is gone, close the run and re-plan.

Then work the open decisions (Answering a decision), or stop if none is open.

## Answering a decision

Read the one decision request in full (the other body you may read):

```to-call
{"tool": "decisions_read", "select": "list", "args": {"decisionIds": ["3f2a9c1e-7b4d-4c1a-9e2f-5a8b6c0d1e23"], "includeContext": true}, "profile": "director"}
```

Work the inbox without asking which decision is next; ask the user only the escalations. A class's
autonomy (`answer` or `ask`) is in the `classes` of the list response (`data.classes`, the Dashboard
step 3 read or the wake's run read): no extra call.

Escalate when any of these holds:

- the class is human-only, or its autonomy in `data.classes` is `ask`;
- there is no grounded answer: no recommended option, or the evidence favours none;
- the answer would contradict an earlier ruling;
- the decision is high severity or overdue (so an attempt-cap reaches the user);
- the choice turns on risk appetite, cost or what to build;
- it needs an action only the user can take (their environment, a plugin refresh, opting into an expensive tool).

Order, per decision:

1. A criterion that needs no evidence holds (the class, no recommended option, severity or overdue, risk
   appetite, a user-only action): escalate.
2. A recommended option but no evidence in the context: dispatch ONE background research agent before
   any write on that decision (no ack, answer or escalate first): `Agent` with `run_in_background: true`
   and the model and effort of the `research` class (`task-orchestrator:model-effort`). Ask it for a
   verdict, one line and the note keys it read. Then answer or escalate on its summary.
3. A recommended option, supporting evidence and no criterion: answer it yourself with one sentence of
   rationale, `decidedBy` `director`, and `links` (the decision's own links, or the `item:<id>#<key>`
   refs the research named):

```to-call
{"tool": "decisions_write", "op": "answer", "args": {"decisionId": "3f2a9c1e", "option": "approve", "rationale": "Migration reviewed; table recreation is safe.", "decidedBy": "director", "links": [{"kind": "note", "ref": "item:7d41b0a6#migration-assessment"}]}, "profile": "director"}
```

Report each self-answer in one line: the decision id (8 hex), the option and why. An answer the user
gave you passes `decidedBy` `user`. To escalate, write the criterion, then ask the user:

```to-call
{"tool": "decisions_write", "op": "escalate", "args": {"decisionId": "3f2a9c1e", "reason": "high severity"}, "profile": "director"}
```

A human-only class still escalates; the user answers it. A wake with no escalation ends on the report
lines, never a question.

An attempt-cap decision is answered with these options:

| Class | Options |
|---|---|
| `attempt-cap` | `allow_one`, `skip_item` or `stop` |
| legacy budget class (stored 4.0.0 runs only) | `extend` or `stop`, with no other field |

Before answering, check the class: `answerers: human-only` cannot be answered from this session
(`forbidden`, `principal_kind` `human`). `ack` marks a decision seen but deferred; it does not answer it.

`text` carries a free-form answer, when the decision asks for one.
On `forbidden`, read `error.detail.scope` and `required`, say which, and stop:

- `scope: "capability"`, `required: "decide"`: this connection's credential lacks the `decide`
  capability.
- `scope: "principal_kind"`, `required: "human"`: a `human-only` decision; it needs a credential
  of kind `human`.
- `scope: "principal_kind"`, `required: "director,human"`: the call carried a `seatToken`, or its credential does not grant `decide`.

Withdraw a decision the run no longer needs (for example the user cancelled that work):

```to-call
{"tool": "decisions_write", "op": "withdraw", "args": {"decisionId": "3f2a9c1e"}, "profile": "director"}
```

Withdraw succeeds only for a decision this principal raised without a seat, or under the run
token of the decision's run. With the one `local` principal (stdio, unauthenticated local mode) that covers every decision raised without a seat.
Nobody can withdraw a server-raised attempt-cap decision.
For a seat's decision, `SendMessage` the run's orchestrator to withdraw it, or answer it.
`decision_closed` means someone already answered or withdrew it: refresh the board.

## After the answer

An answer never resumes the item. When the decision has an `itemId`, `SendMessage` the run's orchestrator with
the item id (ids only): it resumes the item and re-dispatches. With no live orchestrator (the run is closed, or the
decision was raised outside a run), dispatch one background `Agent` with an explicit `model` and `effort` to resume the item
per `/status-progression`. The board then shows the entry as "answered, needs resume" until it does.

## Orchestrator placement

Probe once per entry and state the result as one board line. The tier says where orchestrators
run; it does not launch one. Tiers 1, 2 and 2b show in your own tool list (no calls). Tier 3 needs the
`claude` CLI on the host, which no tool list shows: ask the user, or dispatch one background agent
(explicit `model` and `effort`) to run `claude --version` and report.
In Code Mode, probe the tools a script can call (Workflow, Agent, SendMessage), not the REPL and
Poll pair.

| Tier | Present | Meaning |
|------|---------|---------|
| 1 | `start_session` and `SendMessage` (or `send_message`) in your tool list | Orchestrators run as separate sessions; reach them with `SendMessage` |
| 2 | The `Workflow` tool | A run executes as a background workflow; the director dispatches the `task-orchestrator:orchestrator` agent (`launchProfile(2, {scope})`, prompt `Orchestrate <scope> --altitude-safe --method A at tier 2 as coordinator:<target-short>.`), makes the one `Workflow` call and relays its args and result, since a background orchestrator may lack `Workflow` |
| 2b | `REPL` and `Agent` (Code Mode) | A Code Mode `task-orchestrator:orchestrator` subagent runs the whole run, Method B; its `Agent` prompt is the line `Orchestrate <scope> --method B at tier 2b as coordinator:<target-short>.`; with 2 also present, 2 for Method A (coordinator-tiers.md) |
| 3 | Neither, but `claude -p` is available on the host | Orchestrators run as headless `claude -p` processes started by a background agent |
| 4 | None of the above | A background `task-orchestrator:orchestrator` agent runs the whole run, Method B with direct tool calls; its `Agent` prompt is the line `Orchestrate <scope> --method B at tier 4 as coordinator:<target-short>.` (`launchProfile(4, {scope})`) |

At tier 4, state the profile's `warning` once; it is a placement note, not an altitude loss, because the director never
runs the wave itself.

How to launch an orchestrator at each tier is in [references/coordinator-tiers.md](references/coordinator-tiers.md).
Tier 1 `start_session` brief: `Run /task-orchestrator:run-wave <scope> --altitude-safe. Report to
<address> with SendMessage, never
"main". Follow rule protocol.orchestrator from the start: the root's served copy (config op rules), else the plugin's bundled-rules/protocol.orchestrator.md. Stop on a director close and report closed.` `<address>`: this session's name, the first `ListAgents`
line (`This session is <name> [<ref>]`); if absent, ask the user.
`scripts/coordinator-tiers.mjs` has the same probe rule and prints each launch profile; run it with
`node` by its absolute path (the plugin folder is this skill's base directory, two folders up). A run of one or two items needs no
separate orchestrator: dispatch one background agent (explicit `model` and `effort`).

## Waking up

A message starting `TO report:` is an orchestrator report (events `planned`, `decision`, `paused`,
`closed`): read the run it names by its id (never search the board for your run), then act on the ids
it names only, then Answering. A `planned` whose `needs:` is exactly `approve launch` (only exclusions
or degradations) you approve yourself, in one line containing the word approved, for example
`Launch approved: 5e6f7a8b, needs was approve launch (one item excluded)`. Approving is: tier 2, call
`Workflow` with the returned `args` and `SendMessage` the orchestrator `launched` with the call's task
id, run id and script path (on the task notification, send it the result JSON verbatim, or the output
file path when the notification is cut short); any other tier, `SendMessage` the reporting orchestrator
`approved`. When a `planned` report names `allow rules missing`, or any other `needs:` text, the user decides:
name the rules; the user adds them, accepts the prompts or stops. A `decision` or `paused` report's `needs:` asks
to answer the decision: that is Answering below, not a launch gate, and the user hears of it only by an escalation. Tier 2b: the `planned` report you woke on
is answered with `approved` or `stop`. A linked session's turn note with no
`TO report:` needs no board read: note it in one line and wait.

```to-call
{"tool": "runs_read", "select": "get", "args": {"runId": "5e6f7a8b"}, "profile": "director"}
```

then the run's pending decisions, since an orchestrator-raised decision never reaches the report's
`decisions:` line:

```to-call
{"tool": "decisions_read", "select": "list", "args": {"runId": "5e6f7a8b", "status": ["open", "acknowledged"]}, "profile": "director"}
```

Housekeeping you may do, you do and report in one line: on a `closed` report the run's orchestrator is
finished, so when it ran in a session of its own (the report, the board or the launch names one),
`archive_session` with that session id whenever the tool is in your tool list, whatever the probed tier;
and the next step of a plan the user approved. Follow-through you may not drive yourself (a merge under
the project's merge rule, owed live checks) goes without asking to the run's live orchestrator by
`SendMessage`. A closed run has none: send it straight to one background `Agent` with an explicit
`model` and `effort`, never to the finished session; its prompt names the PR (`owner/repo#n`) and the
run and item ids.

Do not decide on your own whether to push or run a
retrospective: the plugin's hooks tell you. Send `PushNotification` only when a `Decision waiting:`
directive names the ids, once for those ids, never on your own initiative. A retrospective directive comes one per completed
scope (per closed run at boundary `run` or without REST) and is always the dispatch form in a
director session, whatever `retrospective.mode` says (`off` still sends none): dispatch the one
background agent it names (explicit `model` and `effort`). At tier 1 the orchestrator's own session closes the run, gets the directive
and runs the retrospective: dispatch none for that run. Never run `/session-retrospective` in this session; it reads note
bodies. Each fires once per decision, scope or run per session.

## Hardened entry

`claude --agent director` starts a session limited to the tool budget; what its agent file holds
and what that costs in tiers: [agents/director.md](../../agents/director.md). It still invokes this skill first, so the marker
and the guard apply too.
