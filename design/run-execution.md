# Run execution

How a run goes from plan approval to the retrospective: approval routing, the run plan and its stages, dispatch, verify, the review hand-off, the post-run steps, the rule outputs (`ruleOutputs`, including `hold`), declared post-merge steps with `postRun[].skill`, meter label classes, and the retrospective trigger. It is for contributors changing `run-wave`, its scripts or its workflow, and for agents running a wave who need to know which part of a run is mechanics and which part is the project's process. It describes origin/main at `ce75ca2a8` on 2026-11-26, except the `step` contract, the hosts of the loop and the post-run order, which describe `1db291636` on 2026-11-30, and the seat, dispatch, verify and review rows updated on 2026-12-02 for [0024](decisions/0024-seats-are-explicit.md) and [0025](decisions/0025-feature-review-and-self-reviewed-stories.md); each section marks what is true **today** and what is **target**. Owner decisions cited as "boundary decision N" come from the boundary analysis owner answers of 2026-11-26 (`plans/boundaries/README.md`, not tracked). Config fields named here are placed in [config-layering.md](config-layering.md); seat facts in [seat-model.md](seat-model.md); the checks in [enforcement-map.md](enforcement-map.md).

## The rule this document holds to

A run's mechanics belong to the plugin (zone Z2 Plugin mechanics): opening the run, ordering stages, dispatching, verifying, closing, metering. Everything a project could choose differently belongs to the project's config: which notes exist and which does which job (`purpose`, [0015](decisions/0015-note-purpose.md)), which seats write and in what order (`writes`, `after`), which rules bind the orchestrator ([0017](decisions/0017-orchestrator-binding.md)), how review and post-merge work is done (`run-profile.json`). **Today** the plugin still decides several of those itself; each section below names where. **Target**: the plugin decides only from facts the server serves or the project declares, and a fact the project did not declare turns the mechanism off and is reported, never guessed.

## Front door and approval routing

What plan approval sets in motion is a process choice. **Today** plugin text makes it: `claude-plugins/task-orchestrator/skills/post-plan-workflow/SKILL.md:9` calls approval "the green light for the full pipeline" and runs every phase without stopping, so a light project cannot choose to only record the items.

**Target** (boundary decision 16): an `extensions.claude-code` key (name set when it lands) says what approval sets in motion: materialize the items only, materialize and build inline, or materialize and dispatch. Its default is today's behaviour, and each setup template sets it ([0009](decisions/0009-setup-applies-tested-templates.md)). The post-plan hook and skill read it. Also target (boundary decision 26): the skill that agreed the plan stores it as a plan document before `create_tree` on every host; plan mode stays the fast path on Claude Code.

`run-wave` is the front door for a wave over items whose queue notes exist: scope, snapshot, plan, worktrees, open, assign, launch, post-run, review, post-merge steps, feature closure, loop. The run helper's `step` subcommand owns that order (next section); the skill's Steps table (`claude-plugins/task-orchestrator/skills/run-wave/SKILL.md`, "Steps 1-9") names the owner of each stage of that sequence.

## Plan and stages

The `run-planner` helper turns a snapshot of server state into `plan.json`: the run's items, each item's stages, the dispatch for every stage and the run's `meta` (method, review, post-run steps).

| Concern | Today | Target |
|---|---|---|
| Which seats become stages | Declared seats; an item whose type declares none is excluded with `no declared seats` (#870); ralph still uses a fixed `implementer` seat | Unchanged; ralph takes seat names only from the schema |
| Stage order | `after` within a phase, also for verify (#812) | Unchanged |
| Protocol rule and bound lists | Protocol from the served `enters` and `writes`; a seat's list states the whole binding ([0024](decisions/0024-seats-are-explicit.md), #870) | Unchanged |
| Output contract | From served facts (#870): the first queue seat is the planner, an entering work seat the implementer, an owner of a note declaring `independent_of` the independent author ([seat-model.md](seat-model.md)) | Test-first (a writing seat first) needs a contract for its author, not yet ruled ([seat-model.md](seat-model.md), "Stage order, verify and test-first") |
| Which note does which job | Literal keys (`session-tracking`, `delegation-metadata`, `carry-in-dispositions`, `run-pointers` and others) | Resolved once per root and type by `purpose` ([0015](decisions/0015-note-purpose.md)); one release of key fallback, reported |
| The orchestrator's rules | A RULES and SKILLS line resolved from the orchestrator binding (`claude-plugins/task-orchestrator/hooks/lib/orchestrator-binding.mjs`). SessionStart, and SubagentStart for the orchestrator agent type, carry the root binding only; the plan's line (`args.orchestratorLine`) adds the planned items' trait lists ([0017](decisions/0017-orchestrator-binding.md)) | Unchanged |

### The `step` contract

**Today.** The run helper's `step` subcommand turns the run sequence into a state machine: the planning half (Steps 0-5a), the launch, Method B's dispatch loop, post-run (Steps 0-7b), the phases and turns, and resume after a restart or compaction. The planning half is `claude-plugins/task-orchestrator/scripts/lib/run-step-plan.mjs`; the entry and post-run are `scripts/lib/run-step.mjs`, whose header holds the full contract.

- **Invocation.** `step --start <request> --executor <file>` begins a run; `step --run <folder> --executor <file> [--result <file>]` goes on. Every output names the `run` folder the next call takes.
- **Executor capabilities** (`run-wave/executor-v1`, a file the executor passes on every call; a later entry, such as a resume, may come from another host): `kind` (`user-session`, `background-agent` or `repl`), `workflow`, `reissue`, `reportTo`, `skills`, optional `coordinatorLabel`. Every branch that depends on the host is decided from them inside `step`: who sees Checkpoint 1, whether Method A is possible, whether a lost run token is reissued or reported, the tier-2 `Workflow` hand-off and the seat-skill match.
- **Batches** (`run-wave/step-v1`). Each output is a batch of actions whose inputs are already saved; a batch ends at the first `decide`, `wait` or `done`. The kinds are `call`, `dispatch`, `workflow`, `git`, `helper`, `report`, `wait`, `decide` and `done`. The executor saves each answer at the action's `saveAs` and passes one result per action back with `--result`. How an executor carries out each kind is `skills/run-wave/references/post-run.md`, "Carrying out a batch".
- **Judgements.** A `decide` names in `method` the one file under `skills/run-wave/references/methods/` that holds its judgement, and `step` checks the answer against the action's `outputSchema`.
- **Sole writer.** `step` is the only writer of `state.json` and `result.json`. A re-entry with no `--result` re-derives the pending actions from the saved answers, so resume needs no memory of the run.
- **Tokens never enter it.** A call that returns a token names `tokenOut`: the executor writes the value to its file and strips it before saving the answer; `step` exits 3 on a saved answer that holds a token.
- **Exit codes** 0, 2 (invalid input) and 3 (refused), as the other subcommands.

`step` performs no side effect and calls no host tool, so the boundary "side effects stay in the skill prose, never in the helper" still holds: a new host is a new executor, not an edit to the sequence. Why the sequence moved into a script: [0020](decisions/0020-one-owner-per-orchestration-concern.md).

### Hosts of the loop

Every host runs the same loop: call `step`, carry out the batch, call `step` with the results, until `done`. Only the executor differs.

- **The user's own session.** run-wave's front door is the executor (`kind` `user-session`). The session shows the user each `report` text, Checkpoint 1 included, and dispatches seats in the foreground.
- **Tier 2b, a Code Mode orchestrator.** The director launches the `task-orchestrator:orchestrator` agent with the call `launchProfile('2b', {scope})` returns (`scripts/coordinator-tiers.mjs`); its prompt is one scope line. SubagentStart hands it the RULES and SKILLS line and the run helper's path. It runs the loop through the step loop script of `skills/run-wave/references/code-mode.md` with executor kind `repl`, sends each `report` to `main` with `SendMessage`, and ends its turn at a `wait` until the director answers.
- **Tier 2, the same agent as a `background-agent`, with the `Workflow` call handed up.** A subagent cannot call `Workflow`, so after planning `step` returns a `workflow` action with `handoff: director` and a `wait` for `launched` or `stop`. The director makes the call and answers `launched`; when the workflow finishes it sends the agent the result, and the agent goes on into post-run (`skills/_shared/coordinator-tiers.md`, "Tier 2").
- **Re-entry after a restart or compaction.** The executor calls `step --run <folder>` with no result, and `step` answers the next pending actions from `state.json` and the saved answers.

The snapshot step also resumes each blocked item whose decision has been answered (run-wave Step 2); an answer never resumes the item itself. The server refuses a `resume` while the item's blocking decision is pending (`DECISION_PENDING`, `current/src/main/kotlin/io/github/jpicklyk/mcptask/current/lifecycle/TransitionPolicy.kt`).

## Open, assign and dispatch

The run's orchestrator opens the run (`runs_write` `open`), which returns the run token, then assigns a seat token per member seat. The run token may send any trigger on any member and write orchestrator notes; a seat token acts only on its own item ([current/docs/workflow-guide.md](../current/docs/workflow-guide.md) chapter 12, "Tokens" and "Seats in a run"). **Target** (boundary decision 10): `open` leaves the director profile; the director hands work to an orchestrator.

Dispatch runs as Method A (the `implement-wave` Workflow) or Method B (direct Agent dispatch). Every Task Orchestrator dispatch names a model and an effort and carries a label in the grammar `classifyAgentLabel` parses (`<seat>:<short>`, `<seat>.<lane>:<short>`, and the class labels). A seat's `agent`, `model` and `effort` come from its seat entry, overridden field by field by a trait's `dispatch`, and the run planner refuses a seat that resolves no model or effort; a class from `dispatch-policy.json` serves only work that is not a seat and the inserted extractor ([0024](decisions/0024-seats-are-explicit.md), #870). **Target**:

- The dispatch lists the seat's effective `transitions` (plus `start` when it enters), and every protocol rule says the seat sends only the triggers its dispatch lists.
- Prompts carry the note keys the planner resolved by purpose, never literal keys, and the commit form only for a writing seat.
- The dispatch-model guard checks only Task Orchestrator dispatches ([enforcement-map.md](enforcement-map.md)).

## Verify

`run-exec` verify checks each item's commits after its seats finish. Checks that stay as mechanics: every commit carries the item tag and the `Seat:` trailer, touches only its seat's owned paths, and has valid text encoding.

| Check | Today | Target |
|---|---|---|
| Seat order | Every pair of writing stages compared in the plan's stage order (`claude-plugins/task-orchestrator/scripts/run-exec-lib.mjs`, #812) | Unchanged |
| Planner sweep and test-plan scenario coverage | Always, on any item with planner output (`run-exec-lib.mjs:1466-1495`), even when the project dropped the rule that asks for the sweep | Only when the stage's resolved rules include the rule that asks for that output |
| A rule's declared output (a red-proof shape, a hold list) | One fixed envelope field, `redProofShape`, required of every planner (`claude-plugins/task-orchestrator/workflows/implement-wave.js:203`) | `ruleOutputs` (next section) |

## Rule outputs (`ruleOutputs`)

**Target** (boundary decision 25, with `hold` folded in after pass 9). A seat's envelope, and the orchestrator's own report for its rules, carry `ruleOutputs: { <rule key>: value }`. A key is required only when a rule bound to that stage (or to the orchestrator) declares an output; the plugin carries the value forward and reads it only where a mechanism needs it. One release reads `redProofShape` as `ruleOutputs['red-proofs']`.

**`hold`** is the one output a mechanism reads: a list of item ids the orchestrator holds out of the Step 4 batched advance, as its rules require. **Today** the plugin implements this repository's `live-checks` rule itself: `step` writes and reads a `**Live-owed**:` line in each item's `session-tracking` note, else the spec note's State matrix, and holds an item with an open entry out of the Step 4 advance (`liveOwedOpen`, `claude-plugins/task-orchestrator/scripts/lib/run-step.mjs`, and the Code Mode copy in `code-mode.md`). On any other project those reads find nothing. **Target**: the project's rule declares the output `hold`, the orchestrator fills `ruleOutputs.hold`, and post-run holds exactly those items. The plugin parses no note for it.

## Review hand-off

`run-profile.json` `review` is `{mode, skill, onFail}`: `generic` uses the plugin's review, `handoff` passes control to the named project skill, and `onFail` (`stop` or `fix-cycle`) says what a failing review does. **Today** it also carries `step`, the heading in the project's skill prose where the hand-off lands (`"wave.md Step 5"` here), and the hand paths outside a run do not read `onFail`. **Target**: `review.step` is removed and the skill declares its own hand-off entry; `onFail` is read on every path. With `onFail: stop`, a Fail goes to the user and no fix cycle starts on its own. A ruling-needed Fail is ruled by the item's declared planner seat, else by the orchestrator, and the run records each Fail's class, reason and ruler as a `review-fail=` line in the item's dispatch provenance ([0025](decisions/0025-feature-review-and-self-reviewed-stories.md), #872; grammar in `claude-plugins/task-orchestrator/scripts/provenance-lib.mjs`).

## Post-run steps

Post-run runs after the seats return. **Today** `step` owns its order, its phase and the helper calls it makes; each `## Step` heading of `claude-plugins/task-orchestrator/skills/run-wave/references/post-run.md` names a stage of the sequence `step` runs and describes what it does, and each judgement in it is a method file a `decide` action names. The steps and what changes:

| Step | Mechanics that stay | Today's leak | Target |
|---|---|---|---|
| 0, 0b Load the result, end the seats | All | | |
| 1 Verify | All | Fixed checks (above) | Checks from stage rules and `after` |
| 2 Notes audit | All | | |
| 3 Orchestrator notes | Writing the orchestrator's notes from the run | Writes `session-tracking` by key with its line shape restated | Notes found by `closure-record` and `dispatch-provenance`; the shape lives in the note's guidance (server config `session-tracked`); a type that declares no such note gets none |
| 4 Batched advance | The advance call | Live-owed parsing (above) | `ruleOutputs.hold` |
| 5 Review hand-off | Lanes, assignment | `review.step` | Declared skill entry |
| 7 Close and loop | All | | |
| 7a Declared post-merge steps | Selecting steps by `when` and `appliesTo`, the background runner, metering | Each step must name a `rule`, and the step fetches only that rule and follows its body, so a procedure has to be written as a rule (`run-planner-lib.mjs:367`; `post-run.md`, Step 7a item 2) | `postRun[].skill` names the step's procedure and `rule` its must-dos, at least one of the two; these steps and the `when: accept` steps become the Ship stage ([0026](decisions/0026-ship-is-a-composable-stage.md)) |
| 7b Feature closure | The parent's type's declared reviewer seat, the merged range, explicit `complete`; the server holds a parent with a review phase in review (#867) | | Done: the policy is the bound rule `feature-closure` on the orchestrator binding, and Step 7b points at it ([0025](decisions/0025-feature-review-and-self-reviewed-stories.md)) |

A red-proof budget stated in post-run Step 1 is a project's policy; **target** it lives in the project's rules, and the skill keeps only "run what the stage rules and their outputs name".

## Label classes and meters

Token cost is read from Claude Code transcripts after a run by label ([0001](decisions/0001-two-session-layers.md), "Cost is measured, not self-reported"). `classifyAgentLabel` sorts a label into a seat, a lane or a class.

- **Today** the classes are a fixed list, `RESERVED_CLASSES` (`run-exec-lib.mjs:2781`, mirrored in `claude-plugins/task-orchestrator/scripts/lib/retro-metrics.mjs:17`): `red-proofs`, `retrospective`, `coordinator`, `research`. Another project's post-merge runner is metered as a seat.
- **Target**: the plugin's own classes (`retrospective`, `research`, `orchestrator`) plus the run profile's `postRun[].step` names. Readers accept `coordinator` permanently, since stored notes keep the old word.

## Retrospective

**Trigger.** `retro-trigger.mjs` (PostToolUse on `runs_write`) records each `open` and `close`; on a `close` it evaluates what is owed by boundary (`scope` or `run`, `extensions.claude-code.retrospective`). `retro-backstop.mjs` (Stop) nudges or issues the dispatch directive. The server's `retro` run mark makes the dispatch first-write-wins, so two sessions never both dispatch. Owed only to the session that opened or closed the run.

**Triage, and the false trigger it fixes.** A scope smaller than `minItems` is skipped only when every item's closure record reads clean. **Today** the triage reads the note `session-tracking` by key and counts a missing note as a signal (`claude-plugins/task-orchestrator/hooks/retro-lib.mjs:586-588`). A project on the server config alone has no such note, so every small scope owes a retrospective and `minItems` never skips one. **Target**: the triage reads the note with purpose `closure-record`. A type with no such note skips the triage and falls back to `minItems` alone, reported once as a gap.

**Dispatch.** The directive names the `research` class's model and effort and the label `retrospective:<run8>` (`retro-lib.mjs:844`, `:861`); its text names notes by purpose (target). **Today** the in-process retrospective of the mod plugin has drifted: it spawns with a fixed model, no effort and an unlabelled description (`claude-plugins/task-orchestrator-mod/src/retro/index.ts:175-176`), so it bypasses the dispatch policy and meters as unlabelled. **Target**: the mod takes model, effort, label and text from the plugin's libraries, generated in as the mod already does for its YAML reader.

## Sequence (target)

```mermaid
sequenceDiagram
  autonumber
  actor User
  participant Orch as Executor (user session, orchestrator agent or REPL)
  participant Planner as run helper step
  participant Server
  participant Exec as Workflow or direct dispatch
  participant Seat as Seat agents
  participant Verify
  participant Review as Project review skill
  participant Ship as Ship stage (0026)
  participant Retro as Retrospective hooks
  User->>Orch: approves the plan
  Note over Orch: approval routing read from extensions.claude-code
  Orch->>Server: store the plan document, create_tree
  Note over Orch,Planner: from here on the executor calls step, carries out each batch it returns and passes back the results. Every arrow from Orch to a participant other than the run helper is an action step emitted
  Orch->>Planner: step --start
  Planner-->>Orch: snapshot calls
  Orch->>Server: snapshot reads (schema with purposes, seats with writes, note owners)
  Orch->>Planner: step --run with the saved answers
  Planner-->>Orch: plan: stages from declared seats and after, protocol from enters and writes, orchestrator RULES line
  Orch->>Server: runs_write open (run token), then assign (seat tokens)
  Orch->>Exec: launch Method A or Method B
  Exec->>Seat: dispatch with model, effort, label, rules, effective transitions, resolved note keys
  Seat->>Server: notes and triggers under the seat token
  Seat-->>Exec: envelope with ruleOutputs
  Exec-->>Orch: run result
  Orch->>Verify: verify the commits
  Verify-->>Orch: findings from tag and Seat trailer, owned paths, order from after, stage-rule checks
  Orch->>Server: orchestrator notes found by purpose
  Orch->>Server: batched advance without the ruleOutputs.hold items
  Orch->>Review: hand-off to the entry review.skill declares
  Review-->>Orch: verdict, and onFail stop sends a Fail to the user
  Orch->>Server: runs_write close
  Server-->>Retro: close recorded by retro-trigger
  Retro->>Server: triage by closure-record purpose, claim the retro mark
  Retro-->>Orch: dispatch directive or nudge
  Note over Orch,Ship: Ship starts from the answered acceptance decision, or where the project's merge step arms the merge on an ungated type; found from server state, so it can run in a later session
  Orch->>Ship: when: accept steps (may change files in the PR), the merge, then when: post-merge steps (skill for the procedure, rule for the must-dos)
  Ship->>Server: ship record, where the type requires one
  Ship-->>Orch: meters under the postRun step label class; a step that fails after the merge is retried once, then raises a decision
```
