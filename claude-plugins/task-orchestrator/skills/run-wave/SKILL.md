---
name: run-wave
description: "Front door for running a multi-item wave of MCP work items through a generated run plan — resolves a frontier of ready/resumed items, derives per-item seat stages from their resolved schemas, opens a server run for them, and executes the plan via the Workflow tool (Method A) or direct Agent dispatch (Method B) when Workflow is unavailable. Use when a user says: run the wave, launch the wave, run a wave over <feature>, run these ready items as a wave, run-wave, resume run r-…, or when a task notification arrives from task-orchestrator:implement-wave. NOT for a single Direct-tier fix (use /status-progression or a direct dispatch) and NOT for headless unattended queue draining (use /ralph). Does not itself decide whether to plan or implement — it executes a run plan over items whose specification/task-scope notes already exist."
argument-hint: "[ancestorId | itemIds] [--method A|B] [--mode shared|per-item] [--worktree <path> --branch <name>] [--resume <runId>] [--altitude-safe]"
---

# run-wave — Multi-Item Run Plan Front Door

This skill resolves a frontier of ready (and resumable) MCP work items into a **run plan** —
a deterministic set of per-item seat stages derived from each item's resolved schema — opens a
**server run** over those items, and executes the plan either through the `Workflow` tool
(**Method A**) or through direct `Agent` dispatch (**Method B**, the fallback when `Workflow` is
unavailable or the server doesn't yet serve enough capability data for Method A). Both methods
execute the **same** run plan and the same seat prompts — Method B reuses the Method A core
byte-for-byte (see `references/method-b.md`).

The run helper's `step` subcommand owns the whole sequence: the planning half (Steps 0-5a), the
launch, Method B's dispatch loop, post-run, the phases and turns, and resume. It performs no side
effect and calls no host tool: it answers batches of actions, and this session carries them out
(see **The loop**). Every MCP call, token file, `git worktree add`, `Workflow` or `Agent` dispatch
and judgement is an action this session does; the Workflow runtime has no MCP access.

**Do not attempt to replicate the helper's algorithm in your head.** If a helper call fails or
its output looks wrong, report the raw stderr/stdout rather than improvising a plan by reading
MCP responses directly — the whole point of the helper split is that frontier/edge/stage logic
is fixture-tested, not reasoned about fresh each run.

**Code Mode.** In a Code Mode session (only `REPL` and `Poll` are visible), run each step that `references/code-mode.md` covers through its recipe; the steps, rules, checkpoints and reports here are unchanged.

---

## The loop

1. Resolve `<helper>` (Helper resolution below).
2. Write the request, `<scratchpad>/run-wave/request.json`: `{"contract": "run-wave/request-v1", "scratchpad": "<absolute scratchpad>", "target": {"ancestorId": "<id>"} | {"itemIds": ["<id>", ...]} | {}, "resume": "<runId>"?, "rootId": "<id>"?, "configPath": "<path>"?, "flags": {"method"?, "mode"?, "worktree"?, "branch"?, "altitudeSafe"?, "entry"?}, "checkpoint": "collaborative" | "autonomous" | "post-plan"}`. The flags come from the arguments (Invocation arguments below); `rootId` from the session context's `Active project:` or `Personal root:` line, `configPath` from its `Config:` line; `checkpoint` is `post-plan` when post-plan-workflow's hand-off started this skill.
3. Write the executor file, `<scratchpad>/run-wave/executor.json`: `{"contract": "run-wave/executor-v1", "kind": "user-session", "workflow": <F1>, "reissue": true, "reportTo": "user", "skills": [<every skill name this session lists>]}`.
4. `node "<helper>" step --start <request.json> --executor <executor.json>`, then carry out each batch it prints by `references/post-run.md` **Carrying out a batch**, and call `node "<helper>" step --run <the output's run> --executor <executor.json> --result <file>` until a `done`. The output's `run` changes once, from the pre folder to the run folder, when the plan exists.
5. On a task notification from `task-orchestrator:implement-wave`, save it at the pending `wait`'s `saveAs` and go on with `--result`. After compaction or a restart, `node "<helper>" step --run <scratchpad>/run-wave/<runId> --executor <executor.json>` with no `--result` re-emits what is pending. Before the plan exists the folder is `<scratchpad>/run-wave/pre-<key>`, `<key>` being the first 8 hex of the target's ancestor id, else of its first item id, else `root`: `--run` on it during planning re-emits the pending actions that have no saved answer and goes on when all have one, and once the plan exists it answers the run folder in `run` with no actions, so go on with `--run` on that `run`; a new `--start` on the same target clears the pre folder's `step/` and reads no earlier answer, so it is not the re-entry. `--resume <runId>` with no memory of the run is a `--start` whose request names `resume`.

---

## The server run

A run-wave run is a server run (`current/docs/api-reference.md` → "Category: Runs"). Two ids name it:

- the **plan id** `runId` (`r-…`), from the plan: the scratchpad directory, the plan document's
  `args.runId`, the provenance `run=` field and the run's `label`;
- the **server run id** (a UUID), from `runs_write` `open`: bound into the plan as
  `args.serverRunId` (the `bind-run` subcommand's binding) and passed as `runId` to every `runs_write`/`runs_read` call.

The run view (`runs_read` `get`, `frontier`, `seats`) is the run's state: there is no plan or state
document on the server. The local scratch files (`<scratchpad>/run-wave/<runId>/plan.json`,
`state.json`, `result.json`) hold what the helper reads.

**Tokens.** `open` answers an `orchestratorToken` once (`coordinatorToken` before 4.1; a keyed replay omits both); `assign` answers each
seat's `seatToken` once. Write each seat token, and nothing else, as one line to the token file
`run-ops assign` names (`<scratchpad>/run-wave/<runId>/tokens/<short>.<seat>.token`); the seat prompt
names that path and the seat reads it. Write the run token the same way, as one line to the
`tokenFile` that `run-ops --phase open` names (`tokens/coordinator.token`), so a restart, `--resume`
or compaction can read it back; pass it as `seatToken` from that file, and delete `tokens/` at close. Where a token may appear is rule `protocol.orchestrator`'s (the root's served copy from `config` `rules`, else [bundled-rules/protocol.orchestrator.md](../../bundled-rules/protocol.orchestrator.md)). A lost run token (no file, or the file's token is
refused) of an open or paused run is reissued on the director profile's connection (no `seatToken`) or
with a human credential; the old token is refused from then on. A closed run cannot be reissued (`run_closed`). Write the answer's `orchestratorToken` to `tokens/coordinator.token`:

```to-call
{"tool": "runs_write", "op": "reissue", "args": {"runId": "<run uuid>"}, "profile": "director"}
```

A background orchestrator is denied `reissue`: it reports the lost token to the session that started it.

A seat envelope is stripped before it is persisted: any `seatToken`, `orchestratorToken` or `coordinatorToken` key is removed at any depth in both methods, and under Method B every value read from the run's token files is redacted (`redactTokenFiles` on the dispatch). Method A strips by key only (the Workflow sandbox cannot read token files), so a token echoed under another key is not caught there. The run token file sits in the same `tokens/` directory, so Method B redacts its value too.

**Which token goes on a call.** Every orchestrator call (`update`, `assign`, `close`, the orchestrator
`advance` calls, `withdraw` of a decision this run raised, and every `notes_write` `upsert` to an
`orchestrator`-seat key of a run member while the run is open: post-run Step 3 and the Step 5 pointer)
carries the run token as the top-level `seatToken`; `end_seat` carries the seat's own token; `open` carries none.

**RESULTS.** A write tool answers `data.results[i]`, one entry per `ops[]` element: read each
element's own `ok` and `data.results[i].error` (`code`, `detail`, `fix`). A call-level
`partial_failure` only means "an element failed, look per element" and carries no detail. The
exception is an atomic batch (`atomic: true`): it answers only the failing element's own error with
`error.index`, and nothing was written. How each error code is met (retried once, held back, reissued, or permanent) is `step`'s: it reads every saved answer.

**Decisions.** A writing seat that needs a ruling raises `runs_write` `raise {class: "deviation",
block: true, dedupeKey, question, options, recommended, context, links, itemId}` under its own token (the
`context` and `links` carry the evidence, per the seat's protocol rule) and stops with
`reason: "awaiting_decision"` and the `decisionId`. A raise with `block: true` blocks the item; an
answer never resumes it, and a blocked item allows only `resume` and `cancel`. The orchestrator
withdraws (`runs_write` `withdraw {decisionId}`, run token as `seatToken`) only decisions it or its seats
raised that went stale — never a server-raised `attempt-cap` decision. A stall is
never a reason to raise: see Stalled seats below. Answered decisions are resumed at Step 2 (before the snapshot) and at post-run Step 6, by the rule in [status-progression/references/decisions.md](../status-progression/references/decisions.md): never while the decision is open.

**Reporting.** An orchestrator reports to the director (or shows the user, when none runs this skill) on
four events: `planned` (end of Step 5a; for a tier-2 orchestrator, its return), `decision` (a
stage stopped `awaiting_decision`, or this skill raised one), `paused` (`run_paused`, or a stalled seat whose re-assign hit the attempt cap) and `closed`
(any close). A report is the block a `report` action carries, or what `node "<helper>" report --plan <plan.json> --event <e> [--result F]
[--run F] [--close F] [--paused F] [--needs TEXT]` prints. Contract, addressing and the launch (the `task-orchestrator:orchestrator` agent, `launchProfile` for tiers 2 and 2b): `skills/director/references/coordinator-tiers.md`. How an orchestrator reports, waits and asks is rule `protocol.orchestrator`. Only the user's own session, running this skill as the orchestrator, shows the user the report, the `checkpoint` report (for Checkpoint 1's explain table and the recheck before the run opens), Checkpoint 1 and Step 5's gate keys; `checkpoint` is not a `--event` value and never goes to a director.

---

## Helper resolution

Every helper call in this skill (and in the references) is of the form:

```
node "<helper>" <cmd> --in <scratchpad>/run-wave/<runId>/<file>
```

Resolve `<helper>` once, at the start of Step 0, and reuse the same resolved path for every
later call in this run:

1. Try `${CLAUDE_PLUGIN_ROOT}/scripts/run-planner.mjs`. `${CLAUDE_PLUGIN_ROOT}` substitutes
   inside plugin skill bodies (the same mechanism the `code-modernization` plugin's commands
   rely on) — confirm the literal string `${CLAUDE_PLUGIN_ROOT}` did **not** survive into the
   command you are about to run, and that `probe` (see F0 below) exits 0.
2. If the literal survived, or `probe` exits non-zero, fall back to the dev-checkout path
   `<git toplevel>/claude-plugins/task-orchestrator/scripts/run-planner.mjs`, when that path
   exists, and report the `helper-fallback` degradation — under this fallback, `probe`'s
   `phase0Hooks` reflects the checkout, not the installed plugin cache, so F4 reads
   `entryMode: pre-entered` even when the installed cache has Phase 0 hooks.
3. If neither resolves, **stop** and tell the user to refresh the plugin cache (see
   `claude-plugins/CLAUDE.md` → "Plugin Discovery and Cache Refresh") — do not attempt a manual
   plan. While the plugin version is unchanged, every plugin file (workflows, skills,
   references, hooks, agents) reaches the installed cache only through the forced refresh in
   `claude-plugins/CLAUDE.md` "Plugin Discovery and Cache Refresh".

---

## Step 0 — Capability checks

Each check is re-run on every invocation (capabilities change between sessions); `step` runs every one but F0 and F1, whose answers this session gives it.

| # | Owner | Check |
|---|---|---|
| F0 | this session | the helper resolves and `node "<helper>" probe` exits 0 (Helper resolution above) |
| F1 | this session | `Workflow` is callable: the executor file's `workflow`; without it `step` plans Method B |
| F2 | `step` | the snapshot's `probe.serverCompat` is null and its `features` cover `seats`, `dispatchBySeat`, `rules` and `seatDispatch`; else it stops in both methods |
| F3 | `step` | the snapshot's `rulesServed` holds the three protocol rules; else it stops, and a new session's config-sync or the init rule seeding serves them |
| F4 | `step` (the plan) | `probe.phase0Hooks`; without it the plan's entry mode is `pre-entered` and `step` moves each queue item to work before launch |
| F5 | `step` (the plan) | the size guideline against `meta.estAgents`: an advisory line only |
| F6 | `step` (the plan) | `probe.allow`: the `planned` report's `needs:` line names missing allow rules; never edit `.claude/settings.json` yourself |
| F7 | `step` | the target's own open or paused run (by `hints.plan`, scope, frontier or pointer line) resumes instead of a new plan; several with no target stop and ask for `--resume <runId>`; other runs are left alone and reported |
| F8 | `step` | each `Seat skills:` name of the explain table is in the executor's `skills`, matched exactly; a missing name stops the run at Checkpoint 1, before Step 4, in every mode: no worktree, no open, no assign. Plugin skills reach a running session only at a skill reload (`/reload-skills`) or in a new session; then answer `recheck` (the user session) or re-enter (an orchestrator agent). A name absent from disk too is a config gap (a seat's `skills:` or the defaults table) |

Every fallback taken is run-level friction (the `closed` report and the feature parent's `session-tracking`), not an item's.

---

## Invocation arguments

Each `argument-hint` flag maps to a request field one-for-one:

| Argument | Request field | Notes |
|---|---|---|
| `ancestorId \| itemIds` | `target` | Scopes the snapshot; never a plan flag |
| `--method A\|B` | `flags.method` | Forces the method instead of the server-capability default |
| `--mode shared\|per-item` | `flags.mode` | |
| `--worktree <path> --branch <name>` | `flags.worktree`, `flags.branch` | `shared` mode only; both or neither, else the plan is refused. Reuses an already-created feature worktree/branch instead of deriving a fresh one |
| `--resume <runId>` | `resume` | Resumes that run instead of planning |
| `--altitude-safe` | `flags.altitudeSafe` | implement-wave returns the altitude-safe result (`rollup` counts, statuses, SHAs, file lists, note keys, reasons cut to 120 characters, the planner `sweep` entries with kind, hits, disposed, unowned file names and the grep cut to 120 characters, both scenario lists, no seat prose). Post-run Step 0 saves and verifies it like a full result |

**Director tier 2.** (Needs director mode entered through the `/task-orchestrator:director` skill in a normal session: the hardened `claude --agent director` entry has neither `Workflow` nor `start_session`, so it probes tier 3 or 4.) When a director session drives the run, it does not run these steps itself (driving a run is an orchestrator's job, and the snapshot reads note bodies). It dispatches one named background `task-orchestrator:orchestrator` agent with the `Agent` call `launchProfile(2, {scope})` returns (`run_in_background: true`, `model` set), whose prompt carries `--altitude-safe --method A`; its executor file says `background-agent` with `workflow` false, and `step` hands the `Workflow` call to the director at launch. The plan refuses `--method A` (exit 3) when `runBudget.maxActiveSeats` is below the schema-seat count; the orchestrator returns that refusal instead of a `planned` report, and the director raises `maxActiveSeats` or drives tier 2b (Code Mode) or 3. Decisions land between runs. See `skills/director/references/coordinator-tiers.md`.

**Director tier 2b.** A tier-2b orchestrator is a Code Mode subagent: it runs Steps 0-9 and post-run itself with `--method B` per `references/code-mode.md` and sends each report to `"main"`. The director's `Agent` call is `launchProfile('2b', {scope})` (agent `task-orchestrator:orchestrator`), whose prompt is the line `Orchestrate <scope> --method B at tier 2b as coordinator:<target-short>.`. Its launch gate is rule `protocol.orchestrator`'s; the director answers it with `approved` or `stop`, and the first dispatch round records `launched`.

---

## Steps 1–9

Each row is a step id `step` reports and the owner of what it does; the text in `references/` holds the judgement a `decide` action names.

| Step | Action |
|---|---|
| 1 Scope | `step`: the target from the request; `rootId` from the request, else the `configPath` file's `project.rootId`, else `.taskorchestrator/config.yaml`; none stops with a pointer to `/task-orchestrator:init` (or `--user`). A personal root is anchor-only, never the snapshot's `ancestorId` |
| 2 Snapshot | `step`: resumes each answered decision token-less and carries its ruling into a `fix-decisions-<n>` note (listed at Checkpoint 1), then the snapshot in `<scratchpad>/run-wave/pre-<key>/` by the `snapshot` helper, with the `scopes` judgement (`references/methods/scopes.md`) when its summary needs scopes, or by hand (`references/methods/snapshot-by-hand.md`) when the helper cannot run |
| 3 Plan | `step`: the plan in-process; its `meta.method` decides Steps 5a and 6, also when F1 did not pick Method B, since the plan picks B when `runBudget.maxActiveSeats` is below the schema-seat count. The run folder (snapshot, plan, state) is written before any open. Late carry-ins are disposed by `references/methods/late-carry-ins.md`. **Checkpoint 1:** the `explain` table and F8; collaborative mode, or a non-empty `meta.excluded` or `meta.degradations`, waits for `approve` or `stop`; autonomous and the post-plan hand-off go on. An empty plan stops with every deferral and exclusion |
| 4 Worktrees | `step`: a `git worktree add` for each `meta.worktreesToCreate` path git does not list |
| 5 Open | `step`: `open` (the run token lands in `tokens/coordinator.token`), the plan bound, the parent check, and the pointer line `run-wave: <runId> run=<uuid8> parent=<...>` on the parent (else the single item): to its `run-pointers` note when its schema declares that key, else to its `session-tracking` note. A `duplicate` element (another run took an item after the snapshot) stops the run |
| 5a Assign | `step`: under `pre-entered`, every queue item moves to work first; an item that did not enter is left out of the launch and reported. Method A assigns every schema seat in one call and adopts the pre-filled planner notes; a failed element means do not launch. Method B assigns per dispatch round (`references/method-b.md`). Then the `planned` report |
| 6a Launch A | `step`: the `workflow` action for `task-orchestrator:implement-wave`, its task id and Workflow run keys recorded, then the notification `wait`: end the turn and say so. Tier 2 hands the call to the director and waits for `launched` |
| 6b Launch B | `step`: the Method B loop (`references/method-b.md`), one dispatch batch per round |
| 7 Post-run | `step`: post-run Steps 0 to 7 (`references/post-run.md`: the `end-seats` sweep, verify, the notes audit, the orchestrator notes, the batched advance, review and close), entered on the notification or when Method B's `next` is complete |
| 8 Review | `step`: Method B generic review unless `meta.review` (the project's `run-profile.json` `review`) has `mode` `handoff`, in which case the run stays open, a reviewer seat is assigned per item, and control passes to the review step it names; `onFail` `stop` makes a review Fail a human checkpoint |
| 8a Declared post-merge steps | Once the PR that holds the wave's work has merged: `step --run <run> --result <file>` holding `[{"event": "merged", "sha": "<merged sha>"}]` runs the `post-merge` steps `run-profile.json` declares; see `references/post-run.md` Step 7a |
| 8b Feature closure | A parent with 2+ children and a review phase: once every child is terminal, `step` runs one feature reviewer after Step 7a, or on `[{"event": "closure"}]` in shared mode; see `references/post-run.md` Step 7b |
| 9 Loop | Re-run from Step 2 without waiting for 8a. Items surfaced in the last orchestrator `advance` answer's `unblocked[]` join the next frontier automatically |

---

## Stalled seats

`runs_read(select:"frontier", runId)` lists `inFlight[]` with `stalled` per seat (quiet strictly
longer than the run's `stallAfterSeconds`); the run view's `stalledSeats` counts them. A stalled
seat is handled like an interrupted one, never by raising a decision: snapshot its worktree's
uncommitted changes to `refs/wip/<short>` (temporary `GIT_INDEX_FILE`: `read-tree HEAD`, `add -A`, `write-tree`, `commit-tree -p HEAD`, `update-ref refs/wip/<short>`), re-`assign` the seat under the
run token (this supersedes the old token and counts attempt n+1), write the new token to the
same token file, and re-dispatch the seat; its INTERRUPTED-ATTEMPT CHECK continues from the
snapshot. Past the run's attempt cap the `assign` answers `run_paused` (an `attempt-cap` decision):
stop and surface it.

---

## Turns and resume

- **`step` records the phase and `turns` and is the only writer of `state.json`**, from the first `--start` to `done`.
- **Re-entry always goes through `step`, never from conversation context.** After compaction, a session restart, or picking the thread back up later, the executor calls `step` again (The loop, item 5) and does what it answers. A notification resumes the run whose `hints.plan` equals the result's `runId`, whatever other runs are open on the root.
- **A result whose `runId`/`serverRunId` matches no open run is reported, never acted on.**

Several waves may run at once on one project root when their members, files and worktrees do not overlap: F7 resumes the target's own open or paused run rather than opening a second, and leaves every other run alone. Step 3 defers a candidate that another run holds (`member of run <label>`) or whose files a member of one claims (`overlap <short> on <files> (run <label>)`), and refuses a worktree or branch another run records in its hints.

Resuming an own run, `step` reads its run view; a paused run is surfaced first (its pause decision is a director's or a human's to answer), a missing `tokens/coordinator.token` is reissued before anything else (an executor without `reissue` reports it), and a member whose decision is answered is resumed under the run token with its ruling carried. Then it goes on from the run's phase: `planned` re-validates the plan, rewrites the pointer's `parent=` field and continues at Step 5a under the F1 tier of the executor that resumes it, moving only the items still in queue and assigning only the seats with no token file; `launched` protects interrupted work first (a dirty worktree with no `[<short>]` commit carrying a `Seat:` trailer gets a `refs/wip/<short>` snapshot) and then re-dispatches (Method B) or asks whether the Workflow run is still there (`references/methods/workflow-status.md`) and relaunches it from `state.wfRunId`/`state.wfScriptPath` (`resumeFromRunId`; a director session never makes this call, its guard denies a `scriptPath` or `resumeFromRunId` Workflow call: a tier-2 director sends the resume to the orchestrator, which makes it) or, with no keys recorded, closes it `abandoned` for a re-plan; an executor without `Workflow` stops before a relaunch, leaving the run open for one that has it; past launch, post-run re-emits what is pending. A `resumeFromRunId` relaunch re-runs every stage whose prompt changed since the first launch, even a finished one: that seat is refused its already-ended token and returns `stopped` (`seat-token-rejected`) while its first work stands, so when merging the two results take an item finished in the earlier result from that result. A resume replays a stopped seat's cached result unless its prompt changed: see Retrying a stopped seat.

**Retrying a stopped seat** (both methods). A `resumeFromRunId` relaunch replays the cached result of every stage whose prompt did not change, a stopped one included (a stopped seat is a completed agent call); Method B's resumed `next` re-dispatches only a stage with no recorded `stage-result`, and a stopped stage has one; a fresh launch with the same args re-runs every stage from the start, a finished planner included (it has no rerun check). Procedure: fix the cause (for an F8 gap: reload, then re-check F8); finish post-run so the run closes; for each stopped item whose planner stage returned done and whose role is still queue, send `advance` `transition` `start` token-less (the run is closed), so the next snapshot reads it as a work-role resume candidate with no planner stage; an element error (`gate_blocked` or any other) leaves it in queue and the re-plan runs its planner; then re-plan from Step 2. The retry's post-run passes `--prior-result <scratchpad>/run-wave/<retried runId>/result.json` (the retried run's own file, either method) on its first `step` call (`references/post-run.md` opening): the re-plan has no planner stage for that item, and `step` passes it to verify, the review prompts and the review-wave args, which take the earlier planner's declared files from it. Never relaunch the same args fresh to retry.

**Warning on re-plans:** an `unblockAt: work` in-run edge holds for the first launch only. Once the blocker has entered work, a re-plan reads the edge as satisfied and admits the dependents with no wait. Finish the blocker in its own run before re-planning its dependents.

A `closed` run is finished — `runs_read` `list` with `status: "open"` never returns it, and a stale
pointer line in `run-pointers` (or `session-tracking`) pointing at a closed run is stale prose, not a live run.

---

## See also

- `references/post-run.md` — the post-run steps `step` reports, and **Carrying out a batch**: how each action is carried out and answered.
- `references/methods/` — one file per `decide` kind: the judgement a `decide` action names.
- `references/snapshot.md` — the `run-wave/snapshot-v1` field reference.
- `references/method-b.md` — the direct-Agent-dispatch loop `step` runs when `Workflow` is unavailable or the plan picks Method B, and the degradations Method B declares relative to Method A.
- `references/code-mode.md` — the script recipes for a Code Mode session, with a Coverage table naming the recipe or `prose` for every step.
- `/status-progression` — for a single item's own advance/gate state outside a run plan.
- `/ralph` — for headless, unattended queue draining instead of an interactive run plan.
- `/session-retrospective --run <runId>` — the retrospective scoped to this run's members (pass the
  server run id).
- The project's own workflow skill that hands a wave to this one, for Parallel-tier and
  multi-item Delegated-tier waves.
