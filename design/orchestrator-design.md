# Orchestrator design: one owner for every part of orchestration

**Status:** Every decision D1-D9 ruled by the owner on 2026-11-28 (see "Decisions"), and built on main by 2026-12-03: the `step` contract, `protocol.orchestrator`, the orchestrator agent and the first cut of the duplicated prose (Migration step 6: the Code Mode recipes, the Steps table prose and the SessionStart clauses, done by item `7fe1ba71`; copies the register still lists, such as those in `post-run.md`, remain). The parts that are built are described in [run-execution.md](run-execution.md), [seat-model.md](seat-model.md), [seams.md](seams.md) (S45, S76, S77) and [enforcement-map.md](enforcement-map.md); this file keeps the reasons. The decision is recorded in [0020](decisions/0020-one-owner-per-orchestration-concern.md); the measurement planned before it was dropped (D7, amended 2026-11-30). Item `a2d8f6bd`, deliverable 2. [0017](decisions/0017-orchestrator-binding.md) is amended for the delivery to the agent type. It describes `28dd84ff3` as **today**, and its evidence is [evidence/orchestrator-agent-interaction-map.md](evidence/orchestrator-agent-interaction-map.md) (cited as "map A1", "map E9" and so on). Terms follow [GLOSSARY.md](../GLOSSARY.md); the name left to decide is under "Vocabulary".

## The problem

Orchestration is a program written mostly in prose, and that program has no module boundaries:

- **The run sequence had three owners.** At `28dd84ff3` the Steps table in `skills/run-wave/SKILL.md:193-209`, the turn-boundary protocol and Resume matrix in the same file (`:229-282`), and the Code Mode recipes in `skills/run-wave/references/code-mode.md` (R1-R11, Coverage table at `:1236-1299`) each stated the order of the run. `post-run.md` stated the post-run order a fourth time.
- **The orchestrator's conduct has no owner.** Five rules are each stated 3 to 6 times across the files one orchestrator loads (map section D): report only through the helper, wait after `decision` or `paused`, never ask the user, the tier-2b launch gate, token handling. The SessionStart core restates part of the bundled rule `orchestration-discipline` (its rule 3, the original reviewer re-checks, in `hooks/orchestration-context.mjs:46, 48`). Decision [0017](decisions/0017-orchestrator-binding.md) found the same gap from the config side: the orchestrator is the one actor whose rules no config binds.
- **`state.json` has two writers.** `stage-result` prints a new state and the model must overwrite the file with it (map E9); the model also increments `turns` and records the phase by hand (map E20). A missed write is a run that resume cannot recover (`SKILL.md:233-237`).
- **About 20 decision points are prose** (map E1-E21), so the model rereads the method for each one on every run. A tier-2b orchestrator loads up to about 236 KB of skill text (map D1-D5).
- **One reference serves two audiences.** `skills/_shared/coordinator-tiers.md` is the director's placement guide and also the orchestrator's brief, so each reads the other's half.

This is the module-design failure "a change to that format would touch three files" (designing-modules check 1), applied to control flow. The fix is the same as in code: give each decision likely to change one module that keeps it secret, and let the others call it through a small surface.

## Forces

Each module below is justified by one of these, and nothing is added without one (check 3).

| # | Force | Evidence |
|---|---|---|
| F-seq | The run order changes (new post-run steps, `ruleOutputs`, `purpose`) and today each change touches three or four files | map E, D; [run-execution.md](run-execution.md) targets |
| F-resume | A run spans turns, compactions and restarts; only state written by one owner survives reliably | `SKILL.md:229-250`; map E9, E20 |
| F-conduct | The same conduct must reach three hosts of the orchestrator: the user's own session, a background agent, and another platform | [0001](decisions/0001-two-session-layers.md), [0017](decisions/0017-orchestrator-binding.md), [0018](decisions/0018-content-placement.md) |
| F-override | A project's orchestrator binding states the whole binding ([0024](decisions/0024-seats-are-explicit.md)); the plugin's mechanics may not be replaced | [0018](decisions/0018-content-placement.md) binding and rule classes |
| F-tokens | Every rule and every prose step an orchestrator loads costs context on every run | map D; the user's aim for this item |
| F-identity | Hooks and meters need to know an orchestrator from any other subagent | map B, A4; [0001](decisions/0001-two-session-layers.md) "Identity is declared" |

## The modules

Every module names its secret (the decision it keeps from the others), its surface, its owner and what it depends on. The pattern is the one seats already use: an agent definition for the host, a served protocol rule for conduct, a resolved RULES and SKILLS line for the project's binding, and scripts for the mechanics. The orchestrator gets the same four pieces.

| # | Module | Zone, channel | Secret | Surface | Depends on | Force |
|---|---|---|---|---|---|---|
| M1 | Server | Z1, C8 | Run state, tokens, gates, decisions | The tools; the run view (`runs_read` `get`, `frontier`, `seats`) | nothing | (exists) |
| M2 | Run helper (`scripts/run-planner.mjs`, `run-planner-lib.mjs`, `run-exec-lib.mjs`) | Z2, script | The run sequence, every file format in the run folder, the exact MCP call bodies, the report format, retry classes | Existing subcommands, plus one new one: `step` (below) | M1's served facts only, through files the executor saves | F-seq, F-resume |
| M3 | Placement helper (`scripts/coordinator-tiers.mjs`) | Z2, script | Which tier hosts the orchestrator and the exact launch call for each tier | `launchProfile(tier, {scope})` returns the full launch for every tier, tier 2 included | M10 | F-seq |
| M4 | Orchestrator protocol rule (`bundled-rules/protocol.orchestrator.md`, new) and the rule table's `orchestrator` row | Z2 text served through C9 | What every orchestrator must and must never do, on any host; its `## claude:` section holds the Claude Code form of each must-do (`SendMessage` to `main`, the token file), as every protocol rule already does (`bundled-rules/protocol.entry-seat.md:27`) | A served rule; the resolved RULES line names it first | M1 serves it | F-conduct |
| M5 | Orchestrator binding (`orchestrator:` block, [0017](decisions/0017-orchestrator-binding.md)) | Z4 declared, C9 | The project's own conduct and skills for the orchestrator | One resolved RULES and SKILLS line (seam S45) | M4 (always first) | F-override |
| M6 | Orchestrator agent definition (`agents/orchestrator.md`, new) | Z2, C6 | Only what is particular to the background role: the tool list, "fetch every rule in your RULES line" and the step loop. No must-do: those are M4's | The agent type `task-orchestrator:orchestrator` | M2's `step`, M4, M5 | F-identity, F-tokens |
| M7 | run-wave skill | Z2, C3 | How to do each judgement the helper hands out (the methods), and the front door for a user's own session | A thin `SKILL.md` front door, plus one reference file per judgement kind that the executor opens by path when a `decide` action names it | M2 | F-tokens |
| M8 | Director placement reference (`skills/_shared/coordinator-tiers.md`) | Z2, C3 | How a director picks a tier and talks to the orchestrator it launched | Read by the director only | M3 | F-tokens |
| M9 | Hooks | Z2, C4 and C5 | When context is delivered and what is refused | SubagentStart delivers the RULES and SKILLS line to the orchestrator type; the guards are unchanged | M5 | F-identity |
| M10 | Dispatch policy (`dispatch-policy.json`) | Z3 | Model and effort per class of work that is not a seat ([0024](decisions/0024-seats-are-explicit.md)) | The `orchestrator` class (`coordinator` an alias for one release) | nothing | (exists) |
| M11 | Workflows (`implement-wave`, `review-wave`) | Z2, C7 | Method A's parallel seat execution | `result-v1` | M2's plan | (exists) |

### Dependency direction

```mermaid
graph LR
  M6[M6 agent definition] --> M2[M2 run helper]
  M7[M7 run-wave skill] --> M2
  M6 -. reads at start .-> M4[M4 protocol.orchestrator]
  M6 -. reads at start .-> M5[M5 binding line]
  M9[M9 hooks] --> M5
  M5 --> M4
  M2 --> F[(run folder files)]
  M2 -. served facts in files .-> M1[M1 server]
  M3[M3 placement helper] --> M10[M10 dispatch policy]
  M8[M8 director reference] --> M3
  M11[M11 workflows] --> M2
```

Host-specific modules (M6, M7, M8, M9) sit at the edge and depend inward. M2 performs no side effect and calls no host tool: it returns actions that an executor carries out. That keeps the existing boundary at `SKILL.md:17-23` true ("side effects stay in this prose, never in the helper"): the helper decides what happens next and the executor does it. Two things about the host still reach M2, and both come in as declared input, never as a guess: the executor's capabilities (below), and the `dispatch` payload, whose fields follow the Agent call today, as the plan's dispatch entries already do. A second host (another platform, the Code Mode REPL, a headless loop) is a new executor plus, at most, a new capability value, not an edit to M2's sequence.

## The `step` contract

The one new surface. It turns the run sequence into a state machine owned by M2.

```
node run-planner.mjs step --run <run folder> --executor <capabilities file> [--result <file>]
```

- **In:** the run folder (plan, state, saved server answers), the executor's capabilities, and, after the first call, the result of the last action.
- **Executor capabilities** (`run-wave/executor-v1`, written once by the executor at the start): `{kind: "user-session" | "background-agent" | "repl", workflow: bool, reissue: bool, reportTo: "user" | "<session name>" | "main", skills: [...]}`. They answer the questions that depend on the host today: whether Checkpoint 1 shows the user or goes up as a `needs:` line, whether Method A is possible (F1), whether a lost run token is reissued or reported (a subagent is denied `reissue`, `hooks/decision-guard.mjs:14`), whether tier 2 hands the `Workflow` call to the director, and the F8 skill match.
- **Tokens never enter the helper.** A `call` whose answer carries a token (`open`, `assign`, `reissue`) names `tokenOut: [{path, field}]`. The executor writes each token value, alone, to its file and removes the field before it saves the answer to `saveAs`. This is the rule at `SKILL.md:52` ("never ... a helper input"); `step` refuses a saved answer that still holds a token field.
- **Out:** a batch of actions, as JSON (`run-wave/step-v1`, `{actions: [...]}`). The helper writes `state.json` itself before it prints; it is the only writer of that file. Phase recording and the `turns` count move inside it.
- **Batches (ruled with D1).** A batch holds only actions whose results no other action in the same batch needs, so the executor may carry them out in any order or in parallel. A batch ends at the first `decide`, `wait` or `done`, which is always its last action, so a judgement is never skipped past. The executor answers with one result per action, in batch order (`--result` names a file holding the array). A failed action in a batch does not stop the others; `step` reads every result before it chooses the next batch. Most of post-run (end the seats, verify, the notes audit, the orchestrator notes that need no judgement, the batched advance) fits in a few batches, which keeps the round trips near today's count.
- **Exit codes** as the other subcommands: 0, 2 invalid input, 3 refused.

| Action `kind` | Payload | The executor |
|---|---|---|
| `call` | `{tool, ops, tokenFile?, tokenOut?, saveAs}` | sends the MCP call as rendered (the run token read from `tokenFile`), writes any `tokenOut` values to their files, strips them, saves the answer to `saveAs` |
| `dispatch` | `{agent: {subagent_type, model, effort, description, prompt}, background, saveAs}` | makes the `Agent` call; saves the seat's final text |
| `workflow` | `{name, args, saveAs}` or `{handoff: "director", args}` | calls `Workflow`, or at tier 2 returns the args to the director and waits |
| `git` | `{argv, saveAs}` | runs the git command (worktrees, `refs/wip` snapshots) |
| `report` | `{event, text, to}` | sends `text` with `SendMessage` to `to` (or shows the user in a user's session); `text` is the existing report block |
| `wait` | `{for: "message" \| "notification", accept: [...]}` | ends the turn; the next message or notification is the result |
| `decide` | `{decideKind, inputs, method, outputSchema, saveAs}` | opens the M7 reference file at the path `method` names (a `Read`, not the `Skill` tool, which would load the whole skill), does the judgement, writes the output in the schema |
| `done` | `{report}` | returns `report` as its final message |

`step` validates every `decide` output against its schema and answers a bad one with the same action and a reason, once; a second bad answer stops the item, as an invalid seat envelope does today (map F3).

**What becomes `decide`, and what does not.** From the map's backlog: E3 scopes, E6 late carry-in dispositions, E15 owner routing of unowned hits, E16 Fail classification, E17 `orchestrator-confirmation` dispositions, E13's Deviations and Friction lines, and E11's mutation edit. Everything else in E1-E21 is mechanics and moves into `step` or an existing subcommand: scope and root resolution (E1), resuming answered decisions (E2), the Checkpoint 1 gate (E4), the F8 skill match (E5, with the session's skill list as input), the pointer line (E7), retry classes (E8), the Method B loop (E9), the resume matrix (E10), reading verify and notes-audit (E12), the fixed closure lines (E13), the transcript path (E14), the amend dispatch sequence (E16), the raise body (E18), cleanup and the loop (E19), phases and turns (E20) and the tier-2 messages (E21).

Code Mode keeps working: its recipes collapsed into one loop over `step`, so `code-mode.md` no longer owns a sequence (done by `7fe1ba71`: the one step loop starts the run and carries out every action kind in a REPL, each host working at every step).

## Ownership register

One owner per concern. "Copies to remove" are the places that stated it at `28dd84ff3` and that became pointers or were cut; `7fe1ba71` removed three of them (the `code-mode.md` Coverage table and R1-R11, the restated prose of Steps table rows 1-7, and the SessionStart clauses `orchestration-discipline` owns), so those locations (`SKILL.md:193-209`, the Coverage table, R1-R11) are where the copy was, not where it is. Other copies in that column, such as the live-owed hold and the step-order headings of `post-run.md`, are still there.

| Concern | Owner | Copies to remove or turn into a pointer |
|---|---|---|
| Run sequence: planning half, execution half, post-run order | M2 `step` | `SKILL.md:193-209`; `code-mode.md` sequence and Coverage table; `post-run.md` step order |
| Turn boundaries, phase recording, `turns` | M2 `step` | `SKILL.md:229-250` |
| Resume after restart or compaction (F7, Resume matrix) | M2 `step` | `SKILL.md:150` (F7 row), `:254-282` |
| `state.json` | M2, sole writer | `method-b.md` step 3 ("overwrite state.json") |
| Retry classes | M2 (classifier inside `step`) | `SKILL.md:76-84` |
| MCP call bodies | M2 (`run-ops`, `step` `call`) | already single-owned |
| Report format | M2 (`coordinator-report.mjs`) | already single-owned |
| When to report, to whom | M2 `step` `report` action | `SKILL.md:95-101`; `coordinator-tiers.md:154-173`; `code-mode.md:302-326` |
| Wait after `decision` or `paused`; never answer a decision | M4 `protocol.orchestrator` (the must-do); M2 emits the `wait` (the mechanism) | `coordinator-tiers.md:129, 172-174`; `SKILL.md:100-101`; `code-mode.md:1174`; `method-b.md:35` |
| Never address the user from a subagent; needs go on the `needs:` line | M4 | `coordinator-tiers.md:131, 187`; `SKILL.md:101` |
| Token handling (never in prose, file only) | M4 for the must-do; M2 for the file paths, `tokenOut` and redaction; the executor for writing and stripping the value | `SKILL.md:47-63, 202`; `code-mode.md:227, 870`; `post-run.md` |
| Host-dependent branches (Checkpoint 1 audience, F1, reissue or report, tier-2 hand-off, F8) | M2, from the declared executor capabilities | `SKILL.md:61, 101, 144, 151, 178-189` |
| Seat prompt core | `workflows/implement-wave.js` `seatPrompt`; `run-exec-lib.mjs` loads that core (`loadCore`, `:2460`) for Method B and reseats | already single-owned. Hand-kept copies remain: the behaviour-word list (`run-exec-lib.mjs:31`), `normalizePath` (`:35`), `relativizePath` (`:70`); candidates for a generated region like `@generated:seat-rules` (`implement-wave.js:27-249`) |
| Review mode, `onFail`, declared steps | Z4 `run-profile.json` (`review`) and config `run_steps`; M2 reads them into the plan (`meta.review`, `meta.postRun`) | `post-run.md` Step 5 and 7a text that restates them ([run-execution.md](run-execution.md) targets) |
| Which notes the orchestrator writes | Z4 schema, found by `purpose` ([0015](decisions/0015-note-purpose.md)); the server serves the owner (S64) | literal keys in `post-run.md` Step 3 and `SKILL.md:199, 201` |
| Holding an item out of the batched advance | Z4 rule output `ruleOutputs.hold` ([run-execution.md](run-execution.md) "Rule outputs"); M2 applies it | the live-owed parsing in `post-run.md:295-301` and its Code Mode copy |
| Tier-2b launch gate | M2 (`step` returns `wait` for `approved` or `stop`) | `coordinator-tiers.md:111-117, 132, 174-175`; `SKILL.md:189, 202`; `code-mode.md:1174` |
| Tier choice and launch call | M3 | `coordinator-tiers.md:64-93` prose dispatch for tier 2; `SKILL.md:178-189` |
| The orchestrator brief | M3 (`launchProfile` prompt: the scope line only) | `coordinator-tiers.md:119-135, 176-190` |
| Orchestration habits (`orchestration-discipline`: no verification subagent, batch writes, original reviewer re-checks, raise with evidence) | the bundled rule `orchestration-discipline`, reaching the orchestrator through M5 | `hooks/orchestration-context.mjs:46, 48` (SessionStart core restates it; seam S52, leaky) |
| Feature closure policy | the bound rule `feature-closure` through M5 (P12 in [architecture-breakdown.md](architecture-breakdown.md)) | `post-run.md` Step 7b policy sentences; `orchestration-context.mjs:48` |
| Project conduct for the orchestrator | M5 | project skill prose (0017 Consequences) |
| How to do each judgement | M7, one reference file per `decide` kind | the judgement prose now spread in `SKILL.md:198-199`, `post-run.md` Steps 3, 5, 6 |
| Claude Code form of each must-do (`SendMessage` to `main`, token file paths) | M4's `## claude:` section | the agent body never restates it |
| Host loop for a background agent (call `step`, carry out the action, feed the result back) | M6 | the orchestrator half of `coordinator-tiers.md` |
| Host loop for a user's session | M7's front door | `SKILL.md` Steps table |
| Tool list of the background orchestrator | M6 (frontmatter `tools`) | none |
| Identity for hooks | M6's agent type | none |
| Delivery of the RULES and SKILLS line | M9 SubagentStart for the agent type; SessionStart for a user's session; the plan's `args.orchestratorLine` | S45 (built) |
| Model and effort | M10; the dispatch always names both (guard) | agent frontmatter stays `model: inherit` with no `effort`, as the seat agents do |
| Description label (`coordinator:<short>`, later `orchestrator:<short>`) | M2's label grammar (S40, S43) | `coordinator-tiers.md:105`, `coordinator-tiers.mjs:79, 128` |
| Output verbosity inside the orchestrator | M6 body: the final message is the `done` report only | none (no output style reaches a subagent, map I1) |
| Output verbosity of the user's own session | the user's output style (Z6) | not the plugin's |
| Sizing tiers (Direct, Delegated, Parallel) | `orchestrate` skill and `tier-policy.mjs` | out of scope: the background orchestrator never sizes (map D8) |

## How the four hosts use it

The same `step` loop runs in every host. Only the executor differs.

**The user's own session (orchestration mode).** Conduct arrives in the SessionStart RULES line (M4 first, then M5). The user invokes run-wave; M7's front door runs the loop inline and shows the user the `report` text, Checkpoint 1 and the gate keys.

```mermaid
sequenceDiagram
  actor User
  participant S as User session (M7 front door)
  participant H as run helper step (M2)
  participant TO as Server (M1)
  User->>S: run-wave <scope>
  loop until done
    S->>H: step --run dir [--result r]
    H-->>S: action
    alt call
      S->>TO: the rendered call
    else decide
      S->>S: method section of M7, output in the schema
    else report or wait
      S->>User: report text, or end the turn
    end
  end
```

**Tier 2b, a background orchestrator that drives the run.** The director takes the launch from M3 (`subagent_type: task-orchestrator:orchestrator`, prompt is the scope line). SubagentStart hands the agent the RULES and SKILLS line. The agent runs the loop; `report` actions go to `main` with `SendMessage`; `wait` ends its turn until the director's message.

```mermaid
sequenceDiagram
  participant D as Director
  participant P as Placement helper (M3)
  participant O as Orchestrator agent (M6)
  participant HK as SubagentStart (M9)
  participant H as step (M2)
  participant Seat as Seats
  D->>P: launchProfile 2b, scope
  P-->>D: Agent call
  D->>O: Agent (background)
  HK-->>O: RULES and SKILLS line
  loop until done
    O->>H: step
    H-->>O: action
    O->>Seat: dispatch (when the action says so)
    O->>D: SendMessage report (planned, decision, paused, closed)
  end
  O-->>D: final message: the closed report
```

**Tier 2, a planner and post-runner resumed by message.** The same agent and loop. The difference is one action: at launch `step` returns `workflow` with `handoff: director` and then `wait`. The director makes the `Workflow` call (as today, `coordinator-tiers.md:78-89`) and sends the result back; the agent passes it to `step` as the result of the wait and the loop goes on into post-run. Whether tier 2 needs this shape at all is decision D5.

**Re-entry after compaction or restart.** Nothing to remember: the executor calls `step --run <dir>` with no result, and `step` reads the run view and `state.json` and answers the next action. This replaces the F7 row and the Resume matrix as the model's job.

## Token targets

Targets, not results. Deliverable 3 was to measure them by meter (input, cache write, cache read, output) and by model, with the build going ahead only where they held. The measurement was dropped (see "Measurement plan"), so they were never measured.

| Load | Today, upper bound from file sizes | Target |
|---|---|---|
| Always-loaded text for a tier-2b orchestrator | about 236 KB (map D1-D5) | the agent body plus the RULES line and the `protocol.orchestrator` text, a few KB |
| Text per judgement | the whole skill, already loaded | one M7 section per `decide` action, loaded when that action comes up |
| Model output between tool calls | unbounded narration | minimal: the body asks for no narration and the only final message is the `done` report; an instruction cannot guarantee it, so deliverable 3 was to measure it (dropped) |
| Return to the director | the report block (already small) | unchanged |

## Measurement plan

**Dropped 2026-11-30 by the user** (D7, amended): the runs took too long and wasted tokens, and the user followed Anthropic's recommendations and built the orchestrator agent directly. The baselines were started on a fixture (R0 and R0b) and stopped. R1-R3 never ran, and no threshold was set. The plan below is kept as the record of what was planned. Nothing in it gates the build any more.

Deliverable 3. It answers one question per part of the build: does the part cost less than today, or at least no more, with the same run outcome? Bounded on purpose: a small fixed scope, one run per configuration, a low cap.

**What the meters already give.** The orchestrator's own spend is measurable today without new code. `provenance --coordinator <label>` reads the transcript whose Agent description equals the label exactly and returns `layer-meters=coordinator:<input>/<cacheWrite>/<cacheRead>/<output>` (`scripts/run-exec-lib.mjs:3036-3054`, meters from `scripts/lib/meters.mjs`). With no match it reports `coordinator:unknown` and a gap, never zero (`:2994`). Seat meters come from `dispatch-meta` the same way. That is why the label stays (map A4).

**What the meters do not give,** read once per run from the orchestrator's transcript by a throwaway script in the scratchpad (a measurement, not a product feature):
- tool calls and assistant turns, the round-trip count `step` batching must not inflate;
- skill text loaded: the bytes of each `Skill` and `Read` result whose path is under the plugin's `skills/`, and the cache-write jump on the message after each one;
- output tokens spent between tool calls, the narration the agent body asks to drop.

**Fixture.** A throwaway project root with three small items under one parent: two docs-class `feature-task` items with no edge between them and one `bug-fix` with a one-line fix and a test, so the run has a test-author, an implementer and a reviewer path, a parallel pair and a fix that can fail review. The same fixture, reset to the same commit, for every run. Model and effort from the `coordinator` class for the orchestrator and from `dispatch-policy.json` for the seats, unchanged across runs.

**Runs.** One per row, in this order. Each later row runs only when the build step it measures exists.

| Run | Configuration | Measures | Needs |
|---|---|---|---|
| R0 | Today: tier 2b, `general-purpose`, current skills | The baseline for every row below | nothing (needs a Code Mode session) |
| R0b | Today: tier 2 (director plus `Workflow`), `general-purpose` | The tier-2 baseline: planning and post-run only | a director-mode session |
| R1 | Migration step 1: `step` owns post-run | Post-run spend and round trips against R0's post-run window | step 1 built |
| R2 | Steps 1 and 2: `step` owns the whole sequence | Whole-run spend and round trips against R0 | step 2 built |
| R3 | R2 plus the agent definition and the RULES line (steps 3 to 5) | What the agent body and an empty `skills:` list change against R2 | D3 check passed, steps 3 to 5 built |

**Read each run by meter, never as one total.** Cache reads are cheap and grow with every round trip, while input and cache writes carry the skill text: a change that cuts cache writes and raises cache reads can still be the better one. Report the four meters side by side, by model, with no prices (the project records meters only).

**What justifies each part.** Proposed thresholds, for the owner to set before R1 runs. Every row also requires the same run outcome as R0: the same items done, verify and the notes audit clean, the same review verdicts.

| Part | Goes ahead when |
|---|---|
| `step` for post-run (step 1) | R1's post-run input plus cache write is clearly below R0's, and its tool calls are no more than R0's post-run count plus one batch per judgement |
| `step` for planning (step 2) | R2 against R0 shows the same for the whole run, and the skill text loaded drops to the front door plus the method files a `decide` named |
| Agent definition (step 5) | R3 costs no more than R2 on every meter. It is justified by identity (F-identity) even at equal cost; a rise is what stops it |
| Cutting the duplicated prose (step 6) | Follows from R2 and R3: the cut text is no longer loaded |

**Noise.** One run per configuration can mislead when two results are close. A difference smaller than about a tenth of the meter (proposed, the owner sets it with the thresholds) is read as no difference, and a row that lands there is run once more before it decides anything.

**D3 precondition.** Before R3, a live check in a Code Mode session: dispatch a custom agent type whose `tools:` list names the Task Orchestrator tools, `Agent`, `SendMessage` and `REPL`, and confirm it starts, sees `REPL` and can call a Task Orchestrator tool from a script. If it cannot, the agent ships with `tools` unrestricted (D3).

**Where the results go.** The `delegation-metadata` provenance line on the fixture's parent for each run, and one short table in this file. Decision record 0020 is written from that table (D7; superseded: 0020 was written from the built design).

## Migration

Parallel change throughout (check 7): add the new owner beside the old, move the callers, then cut the old prose. Each step is one PR and leaves every host working.

1. **`step` for post-run** (Steps 0 to 7b, the largest prose, map E11-E19). Add `step` with post-run only, behind the existing subcommands; the user session and tier 2b call it for post-run; then cut the post-run order from `post-run.md`, keeping the judgement sections.
2. **`step` for the planning half** (Steps 0 to 5a and the Resume matrix, E1-E10), the same way.
3. **`protocol.orchestrator` and the `orchestrator` row.** (The `orchestrator` defaults row was removed under [0024](decisions/0024-seats-are-explicit.md) in #870: the binding's list names the bound rules, and a binding that declares no list is bound to nothing.) This is part of P12 in [architecture-breakdown.md](architecture-breakdown.md) (the two-class rule table, with `protocol.orchestrator` and `feature-closure` as new bundled rules). Move the five duplicated rules into it; turn each copy into a pointer. It does not need the server.
4. **Delivery of the RULES and SKILLS line** (S45) at SessionStart, SubagentStart for the agent type, and the plan. The line shipped from the plugin's `orchestrator` defaults row with step 3, removed under [0024](decisions/0024-seats-are-explicit.md) in #870; the project's `orchestrator:` block joined it with the 0017 package (the server serves it, feature `orchestratorBinding`).
5. **The agent definition** and `launchProfile` returning it for tiers 2 and 2b; `coordinator-tiers.md` loses its orchestrator half.
6. **Cut** what is left: the Code Mode sequence, the Steps table rows `step` now owns, the SessionStart copies of `orchestration-discipline`. `7fe1ba71` did the three of these named there; the `post-run.md` copies the register lists remain.

Risks to plan for:
- `SKILL.md` text is pinned by many node tests; every cut runs the full node suite, not one file.
- The domain-boundary test scans the whole plugin tree, the new agent file included: it may not name a host or project skill.
- Steps 1 and 2 are a large script change in a fixture-tested module; each `decide` kind needs fixtures for a good and a bad answer.
- A user session that loaded the old skill text keeps it until a reload; the plugin cache refresh applies to agents too.

## Decisions

| # | Decision | Ruling |
|---|---|---|
| D1 | The run helper owns the run sequence and is the only writer of `state.json`, through a new `step` subcommand | **Ruled 2026-11-28 by the owner: accepted, batched.** `step` returns a batch of independent actions ending at the first judgement, wait or done; post-run migrates first. Rejected: one action per call (about double the round trips), the helper owning state while the sequence stays in prose (keeps most of the token cost), one script performing the side effects (breaks the helper boundary and works only in Code Mode) |
| D2 | `protocol.orchestrator` is the single owner of the orchestrator's must-dos on every host; the agent body and the skills only point at it | **Ruled 2026-11-28 by the owner: accepted.** Rejected: splitting the Claude Code forms into the agent body (two owners, and a user's session misses them); the agent owning all of it (against 0018) |
| D3 | One agent definition for tiers 2 and 2b | **Ruled 2026-11-28 by the owner: accepted, verify first.** One agent; before it is built, a live check that a custom agent type with a `tools:` allowlist runs in Code Mode (tier 2b needs `REPL`), else `tools` stays unrestricted. Rejected: two agents (no force beyond the tool lists) |
| D4 | The agent's skills come only from the RULES and SKILLS line; its frontmatter `skills:` stays empty | **Ruled 2026-11-28 by the owner: accepted, empty.** Rejected: preloading run-wave (about 47 KB on every launch, and a binding the project cannot override) |
| D5 | Tier 2 keeps its resumed planner and post-runner shape | **Ruled 2026-11-28 by the owner: kept.** `step`'s `workflow` action with a director hand-off hides the difference. Reopen when a subagent can call `Workflow`. Rejected: the orchestrator calling `Workflow` (needs host support), dropping tier 2 |
| D6 | `coordinator-tiers.md` serves the director only | **Ruled 2026-11-28 by the owner: accepted.** The orchestrator's part moves to the placement helper's launch prompt, the agent and `step` |
| D7 | When the design becomes a decision record (0020) | **Ruled 2026-11-28 by the owner: after the measurement. Amended 2026-11-30 by the user: the measurement is dropped for good, and 0020 is written from the built design.** The runs took too long and wasted tokens, and the user followed Anthropic's recommendations and built the orchestrator agent directly. The token targets stay unmeasured |
| D8 | `step` takes the executor's capabilities as a declared input, so host-dependent branches are decided in one place | **Ruled 2026-11-28 by the owner: accepted.** Rejected: each executor branching in prose (today's duplication) |
| D9 | Claude Code must-dos live in `protocol.orchestrator`'s `## claude:` section, and the agent body holds only the tool list, the RULES pointer and the loop | **Ruled 2026-11-28 by the owner: accepted, with D2.** |

None of these conflicts with an accepted record. D2 and the delivery step carry out [0017](decisions/0017-orchestrator-binding.md) and [0018](decisions/0018-content-placement.md); D5 keeps [0002](decisions/0002-director-on-orchestrator-tools.md)'s director, which never calls the orchestrator's writes.

## Edits other documents get after acceptance

- [run-execution.md](run-execution.md): the `step` contract under "Plan and stages", and the four flows replacing the target sequence's single orchestrator lane.
- [seat-model.md](seat-model.md) "The orchestrator binding": the delivery to the agent type.
- [seams.md](seams.md): S45 gains SubagentStart; new rows for the `step` contract (Z2 client contract) and the orchestrator agent type.
- [enforcement-map.md](enforcement-map.md): the agent type as the identity hooks can read.
- [GLOSSARY.md](../GLOSSARY.md): the vocabulary below, if accepted.

## Vocabulary

One name is not in the glossary.

- **Executor**: whatever carries out step actions on a host (the user's session, the orchestrator agent, a REPL script). Nearest neighbour: orchestrator, which is the layer; the executor is how one host plays it. It may be a plain word that earns no entry.
