# Orchestrator agent: interaction map

Working file for item `a2d8f6bd` (deliverable 1 of 3). It maps every point where a background orchestrator touches the plugin, the host and the server today, as input to a design for a predefined `task-orchestrator:orchestrator` agent. Line numbers are as of `28dd84ff3` and go stale as the code moves. Paths are relative to `claude-plugins/task-orchestrator/` unless they start with `design/` or `current/`.

**Superseded in part (2026-12-02):** under [0024](../decisions/0024-seats-are-explicit.md) (#870) B7 no longer names a seat from a fixed list of seat names: the seat is `callerSeat`, else the declared seat whose name is the agent type's last segment, else in the main session the seat that enters the phase; and G2's plugin defaults for the orchestrator are gone, so the root `skills` list is the orchestrator's whole binding.

"Background orchestrator" means the subagent a director launches for a run (tiers 2 and 2b in `skills/director/references/coordinator-tiers.md`), or one a user session hands a run to. The two tiers give it different jobs:
- **Tier 2 (Method A).** The orchestrator runs run-wave Steps 0-5a and returns `planned` with `{runId, serverRunId, args}`. The director then calls `Workflow` itself and forwards the altitude-safe result to the orchestrator by `SendMessage`, and the orchestrator runs post-run (`coordinator-tiers.md:64-90`). It is a planner and post-runner that is resumed by message, not the driver of the seats.
- **Tier 2b (Method B, Code Mode).** The orchestrator drives the whole run itself: it dispatches every seat and receives every seat result (`coordinator-tiers.md:95-117`).

Tier 1 (a desktop session) and tier 3 (`claude -p`) are not subagents and are out of scope, except where a fact is shared. Tier 4 (a background orchestrator agent running Method B without Code Mode, since 2026-12-03) is the tier-2b subagent minus Code Mode.

## What the map shows

1. **The output side is already scripted; the input side is not.** The orchestrator's return is a fixed block (C9 below). What it loads is prose: a tier-2b orchestrator reads `run-wave/SKILL.md`, `code-mode.md`, `method-b.md`, `post-run.md` and `coordinator-tiers.md`, about 236 KB in all (D1-D5). That figure is an upper bound on context occupancy computed from file sizes, not a measurement. After the first load most of it is billed as cache reads, not fresh input, so deliverable 3 must report the meters by type (input, cache write, cache read, output) before any saving is claimed.
2. **No hook can tell an orchestrator apart from any other subagent.** Hooks key on `agent_id` (present means subagent) and on the last segment of `agent_type`; none reads `description` (B). The `coordinator:<short>` description is still load-bearing for scripts: `dispatch-meta` finds a dispatch's transcript by its Agent description (`scripts/run-exec-lib.mjs:2733-2771`), so the label stays even when the agent type changes (A4).
3. **The orchestrator binding (decision 0017) has no delivery path today.** The plugin's rule table has no `orchestrator` row, and the resolved rules and skills line that 0017 says the background orchestrator's brief carries does not exist yet (G). An agent's `skills:` list is a fixed Z2 binding, so it must not take over what 0017 gives the project to override.
4. **Most mechanics are scripted. Judgement and composition are not.** `run-planner.mjs` has more than 25 subcommands with fixed JSON or text output (C). Roughly 20 decision points still live in skill prose (section E), and they are the determinism backlog.
5. **Tier 2 and tier 2b launch differently.** `launchProfile('2b')` returns a full Agent call with `subagent_type: general-purpose`. Tier 2 returns no agent block at all, and the director composes the dispatch from the skill text (A1, A2).
6. **The host gives the orchestrator no output style and no session context.** A non-fork subagent inherits no output style. SessionStart does not fire for subagents, and `subagent-start.mjs` injects nothing for a `general-purpose` type (B1, B2, I1). The agent body would be the only always-on channel the plugin controls inside the orchestrator.

## A. Launch and identity

| # | Touchpoint | Today | Owner / channel | Deterministic? | What a defined agent type changes |
|---|---|---|---|---|---|
| A1 | Tier 2 dispatch | Director composes `Agent` from prose: description `coordinator:<target-short>`, `run_in_background`, prompt `Run /task-orchestrator:run-wave <scope> --altitude-safe --method A` (`skills/director/references/coordinator-tiers.md:64-93`, brief at `:182-188`). The orchestrator plans (Steps 0-5a), returns, and is resumed twice by `SendMessage`: `launched`, then the Workflow result (`:78-89`). `launchProfile` returns only `{tier:2, workflow, args:{altitudeSafe:true}}`, with no agent, model or effort (`scripts/coordinator-tiers.mjs:115-116`). | Z2 / C3 prose | No | `launchProfile('2')` can return the full Agent call (agent type, model, effort, prompt), as 2b already does |
| A2 | Tier 2b dispatch | `launchProfile('2b', {scope})` returns `{agent:{description:'coordinator:<target>', subagent_type:'general-purpose', model, effort, prompt}, method:'B', reportTo:'main'}` (`scripts/coordinator-tiers.mjs:117-137`). The prompt is the 11-line `tier2bPrompt` (`:67-81`). | Z2 / script | Yes | `subagent_type` becomes the defined type. The prompt can shrink to the scope line, because the role text moves to the agent body |
| A3 | Model and effort | Class `coordinator`: opus, medium (`dispatch-policy.json:8`). Applied by `forClass('coordinator')` for tiers 1, 2b and 3 only (`scripts/coordinator-tiers.mjs:97`). `dispatch-model-guard.mjs` denies any `Agent` call that lacks either one. | Z3 / script, C5 | Yes | Frontmatter `model` and `effort` could set them, but the guard still requires them on every call. The design must pick one source; dispatch-policy stays the owner |
| A4 | Description label | `--coordinator coordinator:<target-short>` at post-run Step 3 (`scripts/coordinator-tiers.mjs:79`, `coordinator-tiers.md:131, 188`). `collectDispatchMeta` matches transcripts by Agent description (`scripts/run-exec-lib.mjs:2733-2771`); the layer meters report "layer coordinator has no transcript meters" as a gap (`:2994`). | Z2 / script | Yes | The label stays: meters depend on it. Renaming it off the retired word "coordinator" (decision 0001) is a separate choice from the agent type |
| A5 | Identity in the server | The orchestrator holds the run token (`tokens/coordinator.token`). The server stores the seat as `RunSeat.ORCHESTRATOR`, value `coordinator` (decision 0001, Consequences). | Z1 | Yes | No change. Identity for the server stays the run token; agent type is identity for hooks only |

## B. Hooks

Zone / channel: Z2 plugin mechanics, through C4 (context) and C5 (enforcement). Registered in `hooks/hooks-config.json` (`.claude-plugin/plugin.json:6`). Plugin agents ignore the `hooks:` frontmatter field, so every check stays here.

| # | Hook | Event, matcher | How it identifies the actor | Effect on a background orchestrator today | With a defined type |
|---|---|---|---|---|---|
| B1 | `session-start.mjs`, `orchestration-context.mjs`, `config-sync.mjs` | SessionStart | none | None: SessionStart does not fire for subagents | Same. The orchestration core never reaches the orchestrator |
| B2 | `subagent-start.mjs` | SubagentStart `*` | `agent_type` (`:41, :45`) | Nothing. It injects the about 1.5 KB `Agent-Owned-Phase Protocol` only for implementer and reviewer types | The one hook that could give an orchestrator a fixed startup block (run-token path, report contract), if extended |
| B3 | `decision-guard.mjs` | PreToolUse `runs_write\|decisions_write` | `agent_id` (`:30`) | Denies `answer`, `ack`, `pause`, `resume`, `reissue` and decision `ack`, `answer`, `delegate`, `escalate` (`:14-15`). `open`, `assign`, `close` and `raise` pass | Same (keys on `agent_id`). Consistent with 0001 |
| B4 | `dispatch-model-guard.mjs` | PreToolUse `Agent` | none | Applies to the orchestrator's own seat dispatches too | Same |
| B5 | `director-guard.mjs` | PreToolUse, wide | `agent_id` (`:420, :510, :524`) | Exempt: a call that carries `agent_id` is never altitude-checked | Same. The orchestrator is not under director altitude |
| B6 | `skill-enforcement.mjs` | PreToolUse `notes_write` | `agent_id` (`:224`); `preloadedSkills(agent_type)` (`:280`) | Denies a note upsert whose schema skill was not loaded (max 2 denials) | `preloadedSkills` reads `agents/<name>.md` frontmatter `skills:` (`hooks/lib/seat-skill-state.mjs:225-235`), so skills preloaded by the agent count as loaded |
| B7 | `seat-skill-gate.mjs`, `seat-skill-hint.mjs` | PreToolUse `notes_write`, edits; PostToolUse `advance\|items_read` | `agent_id`; seat from server `callerSeat` or the `agent_type` last segment in planner, implementer, reviewer, test-author (`hooks/lib/seat-skills.mjs:10`) | None for `general-purpose`, unless the server returns a `callerSeat` | None unless `orchestrator` is added to the known seats, which 0016 forbids (the orchestrator is never a seat) |
| B8 | `phase-guard-record.mjs`, `phase-guard.mjs` | PostToolUse `advance\|items_read`; SubagentStop | the seat is named from served facts: `contextSeatOf` matches the agent type's last segment against the context view's `seats` of the item's current phase (`hooks/phase-guard-record.mjs`; it replaced `phaseOwnerSeat` under decision 0024); `seatToken` calls excluded | No record, so nothing blocks its stop | Same, unless a stop check is wanted (see F2) |
| B9 | `dispatch-hint.mjs` | PostToolUse `advance` | `agent_id` (`:46`) | Silent for subagents | Same |
| B10 | `retro-trigger.mjs`, `retro-subagent-stop.mjs`, `retro-backstop.mjs` | PostToolUse `runs_write`; SubagentStop; Stop | `agent_id` (`retro-trigger.mjs:113`); transcript content (`retro-subagent-stop.mjs:97`) | Records the orchestrator's run open and close in the parent session's state; dispatches nothing from a subagent | Could match agent type instead of transcript content |
| B11 | `skill-record.mjs` | PostToolUse `Skill` | `agent_id` (`:18`) | Records the skills it loads | Same |
| B12 | `pre-plan.mjs`, `post-plan.mjs`, `plan-capture.mjs`, `director-context.mjs`, `director-watch.mjs` | Plan mode, compact, board reads | suppressed for subagents | None | Same |

## C. Scripts: what is already structured

Zone / channel: Z2 scripts and C7 workflow prompts. All from `scripts/run-planner.mjs` (dispatch table `:831-856`) and `scripts/run-exec-lib.mjs` unless noted. Exit 0 ok, 2 invalid input, 3 refused (body still on stdout).

| # | Step | Script output | Shape |
|---|---|---|---|
| C1 | Preflight | `probe` | JSON: plugin version, hook markers, allow rules, server compatibility |
| C2 | Frontier | `snapshot` | `run-wave/snapshot-v1`; `needs.scopes` lists ids still to be scoped by hand |
| C3 | Plan | `plan`, `explain`, `validate`, `bind-run` | `run-wave/plan-doc-v1`; `explain` is a fixed text block |
| C4 | Method B scheduling | `next`, `prompt`, `stage-result` | `next` returns `{dispatch, waiting, settled, complete}`; `stage-result` returns a new state the model must write back |
| C5 | Method A execution | `workflows/implement-wave.js`, called by the director at tier 2, which forwards the result to the orchestrator verbatim | `implement-wave/result-v1`; with `altitudeSafe` all seat prose is dropped and notes keep `{key, actor, chars}` only (`:2216-2249`). The workflow has no MCP access: assigning seats, advancing and note writes stay with the orchestrator |
| C6 | Server calls | `run-ops --phase open\|assign\|update\|end-seats\|adopt-notes\|close` | the exact MCP call body, no tokens |
| C7 | Post-run checks | `verify`, `notes-audit`, `follow-ups`, `post-run-steps` | JSON verdicts per item |
| C8 | Meters | `dispatch-meta`, `provenance`, `session-meters` | `dispatch-meta-v1`; the provenance line has a fixed field order (`scripts/provenance-lib.mjs:10-16`) |
| C9 | Report to the director | `report --event planned\|decision\|paused\|closed` | fixed 8-line block, ids cut to 8 hex, reasons to 120 characters, lists to 10 (`scripts/lib/coordinator-report.mjs:8-90`) |
| C10 | Review and fix cycles | `review-prompt`, `review-args`, `reseat`; `workflows/review-wave.js` | `review-wave/args-v1` and `result-v1`; the verdict is aggregated by script (`review-wave.js:839`), but lane findings come back in full |
| C11 | Code Mode | `scripts/lib/code-mode-helpers.mjs`; recipes R1-R11 in `skills/run-wave/references/code-mode.md:1236-1299` | inlined REPL helpers; tier 2b only |

## D. Text the orchestrator loads

Zone / channel: Z2 mechanics through C3 skills; D9 is C1. Sizes from `wc -lc` at `28dd84ff3`.

| # | File | Lines | Bytes | Loaded by a background orchestrator |
|---|---|---|---|---|
| D1 | `skills/run-wave/SKILL.md` | 302 | 47,665 | Always: the brief's first line invokes run-wave |
| D2 | `skills/run-wave/references/code-mode.md` | 1,299 | 87,829 | Always at 2b (`SKILL.md:30`); a branch at tier 2 |
| D3 | `skills/run-wave/references/method-b.md` | 86 | 13,217 | Always at 2b (`SKILL.md:204`); never at tier 2 |
| D4 | `skills/run-wave/references/post-run.md` | 805 | 70,099 | Always, from Step 7 (`SKILL.md:205`) |
| D5 | `skills/director/references/coordinator-tiers.md` | 225 | 17,337 | Always at 2b ("read this brief first", `SKILL.md:189`) |
| D6 | `skills/run-wave/references/snapshot.md` | 229 | 28,031 | A branch: the by-hand scopes fallback |
| D7 | `skills/status-progression/references/decisions.md` | 86 | 5,476 | A branch: resuming answered decisions |
| D8 | `orchestrate`, `model-effort`, `schema-workflow`, `status-progression` SKILL.md | - | about 43 KB | Never on the run-wave path |
| D9 | `CLAUDE.md` (project and user) | - | - | Loaded by every non-fork subagent unless the agent sets `omitClaudeMd` |

A preload (`skills:` frontmatter) injects the full skill body at startup. It saves the `Skill` call but not the bytes. Preloading D1 alone saves one turn; preloading references is not possible (only skills preload).

**Duplicated rules an orchestrator reads several times.** Each is stated in 3 to 6 places across D1-D5:
- report to `main` only through the report helper (`coordinator-tiers.md:124, 154-173, 184-185`; `SKILL.md:96-101, 189`; `code-mode.md:302, 1174`)
- after `decision` or `paused`, wait and never answer (`coordinator-tiers.md:129, 172-174`; `SKILL.md:100-101`; `code-mode.md:1174`; `method-b.md:35`)
- never ask the user, use the `needs:` line (`coordinator-tiers.md:131, 187`; `SKILL.md:101`)
- the 2b launch gate (`coordinator-tiers.md:111-117, 132, 174-175`; `SKILL.md:189, 202`; `code-mode.md:1174`)
- token handling (`SKILL.md:47-63, 202`; `code-mode.md:227, 870`; `post-run.md`)

These are role conduct, which the target places in an agent definition (C6 in `design/target-architecture.md`). Moving them there once is the clearest text cut.

## E. Decision points still in prose (the determinism backlog)

Zone / channel: Z2 mechanics in C3 skills. Each row is a place where the orchestrator model reads prose and decides. A candidate is a direction for deliverable 2, not a decision.

| # | Decision point | Source | Candidate |
|---|---|---|---|
| E1 | Scope and root resolution | `skills/run-wave/SKILL.md:197` | script: resolve from args plus config |
| E2 | Resume `awaiting_decision` items before the snapshot; `fix-decisions-<n>` note | `SKILL.md:198` | script: a `resume-plan` that lists the calls |
| E3 | Scopes JSON by hand when `snapshot` returns `needs.scopes` | `SKILL.md:198`; `references/snapshot.md` | keep prose (needs reading note bodies); bound the output by schema |
| E4 | Checkpoint 1: proceed or wait, by mode | `SKILL.md:199` | script: a gate verdict from `meta.excluded` and `meta.degradations` |
| E5 | F8 seat-skill match against the session's skill list | `SKILL.md:151` | script, given the skill list as input |
| E6 | Late carry-in dispositions | `SKILL.md:199` | keep prose (judgement); fixed line format already |
| E7 | Parent check and run-pointer line | `SKILL.md:201`; code-mode R2 | script at tier 2 too (R2 covers 2b only) |
| E8 | Retry classes (`run_at_capacity`, `unavailable`, permanent errors) | `SKILL.md:76-84` | script: a classifier over the error envelope |
| E9 | Method B loop control: re-emit, agent-type fallback, state write-back, `missingDeclaration` | `references/method-b.md:19-60` | script: `stage-result` writes state itself and returns the next action |
| E10 | Stalled seats and the resume matrix | `SKILL.md:216-282` | script: a per-phase resume action table |
| E11 | Red-proofs | `references/post-run.md:145` (Step 1) | partly script (`redProof.shape` exists); applying the mutation stays prose |
| E12 | Reading `verify`, `notes-audit` and live-owed | `post-run.md:60-205` (Steps 1-2), `:301` (Step 4) | script: one post-run verdict with the excluded items and their reasons |
| E13 | The `session-tracking` closure note | `post-run.md:206-239` (Step 3) | script the fixed lines (Outcome, Commits, Verified); prose only for Deviations and Friction |
| E14 | Layer-meter flags need the session transcript path | `post-run.md:277-291` | script: derive the path from the seat records |
| E15 | Review routing: unowned sweep hits, review-wave launch, handoff mode | `post-run.md:334-410` (Step 5) | mostly script; owner routing stays judgement |
| E16 | Fail classification (mechanical or ruling-needed) and the four-seat amend recipe | `post-run.md:422-460` | keep prose ("when unsure it is ruling-needed"); script the amend dispatch sequence |
| E17 | `orchestrator-confirmation` dispositions | `post-run.md` | keep prose; fixed line format already |
| E18 | Human checkpoints: raise under the run token, `appendOnlyFiles` merge | `post-run.md:628-667` (Step 6) | script the raise body from `## Deviations requested` |
| E19 | Step 7 cleanup, report and feature closure; Step 9 re-plan loop | `post-run.md:668-805` (Steps 7, 7a, 7b) | script: `post-run-steps` already lists the steps; add cleanup |
| E20 | Phase recording and `turns` increment each turn | `SKILL.md:233-239` | script: fold into `stage-result` and `run-ops` |
| E21 | Tier-2 message protocol (`launched`, `approved`, `stop`) | `coordinator-tiers.md:64-93, 111-117` | agent body: a fixed message table |

The gap the scripts survey named: there is no single "next action" state machine for a whole run. `next` schedules seats under Method B only. Phase order and post-run order live in `SKILL.md:193-209` and `post-run.md`. Tier 2 (Method A, no Code Mode) has no script equivalent of the R1-R11 recipes, so its orchestrator runs every helper call by hand from the skill.

## F. Return channels

Zone / channel: Z2; the report body is a script (C9), the instruction to send it is C3 prose.

| # | Channel | Today | Deterministic? |
|---|---|---|---|
| F1 | `SendMessage to:"main"` during the run | Only the `report` block (C9); never note text, diffs or tokens | Yes (scripted body); the decision to send is prose |
| F2 | Final return | The report block for the event that ends the turn; tier 2's return is `planned` (`SKILL.md:96, 202`); a skill-load failure returns the stop and missing names (`SKILL.md:151`) | Body yes; nothing checks the shape at SubagentStop |
| F3 | Seat envelopes in | Method B parses the seat's final text; one re-emit, then `stopped: invalid envelope` (`code-mode.md:870, 881`; `method-b.md:26, 36`) | Yes |
| F4 | Notes written | `session-tracking`, `delegation-metadata` (provenance line verbatim), `orchestrator-confirmation`, carry-in dispositions, run pointers | Mixed (see E6, E13, E17) |

## G. Orchestrator binding (decision 0017)

Zone / channel: Z4 project process and Z3 shipped defaults, delivered by C4 hooks, C9 served rules and the brief.

| # | Touchpoint | Today | Target (0017) | Constraint on an agent definition |
|---|---|---|---|---|
| G1 | Rules for the orchestrator | No config binds them. The plugin's role function returns nothing for `orchestrator` (`hooks/lib/seat-rules.mjs:61`, per 0017 Context); `hooks/lib/seat-rules.json` has no orchestrator row. Conduct reaches the orchestrator as prose in the brief and in the run-wave and implement skills | An `orchestrator:` block (`rules`, `skills`) at config root and on traits; `protocol.orchestrator` always first; the plugin delivers one resolved line at SessionStart, in the background orchestrator's brief and in the run plan | The agent body may not carry the project's conduct. It can point to the resolved line, which reaches the orchestrator through the brief or a SubagentStart block (open question 3) |
| G2 | Skills for the orchestrator | None bound; run-wave is loaded by the brief's first line | The root `skills` list replaces the plugin defaults; a trait adds to it | A frontmatter `skills:` list is a fixed Z2 binding the project cannot override, so it may hold only plugin mechanics (run-wave), never the skills 0017 lets the project choose |
| G3 | Seat status | The orchestrator is not a seat (0016); `orchestrator` is a reserved note owner | Unchanged | No seat hooks (B7, B8) are extended to it |

## H. Server

Zone / channel: Z1, reached through C8 (MCP instructions, `describe`) and the tool calls.

| # | Touchpoint | Today | Deterministic? |
|---|---|---|---|
| H1 | Resume state | The run view (`runs_read` `get`, `frontier`, `seats`) is the run's state; the run files (`plan.json`, `state.json`, `result.json`) hold what the helpers read (`skills/run-wave/SKILL.md:43-45`). `--resume <runId>` routes to the Resume matrix (`:170`) | Reads yes; acting on the matrix is prose (E10) |
| H2 | Run token | Written to `tokens/coordinator.token` by `run-ops --phase open`; passed as `seatToken` on every call; never in a prompt, note or log (`SKILL.md:47-63`) | Yes |
| H3 | MCP calls it composes | Every `runs_write`, `runs_read` and orchestrator `advance` is the orchestrator's (`SKILL.md:23`). `run-ops` returns the call bodies for open, assign, update, end-seats, adopt-notes and close (C6). Item resumes, batched advances and note writes are composed from prose (`post-run.md` Steps 3, 4 and 6) | Partly |
| H4 | MCP instructions | Received on connect like any client; the orchestration profile's instructions are generic, not orchestrator-specific | Yes |

## I. Host

Zone / channel: Z7 host, with C6 agent definitions and C2 output style.

| # | Touchpoint | Fact | Source |
|---|---|---|---|
| I1 | Output style | A non-fork subagent does not inherit the parent's output style. The plugin ships none (`output-styles/` absent). Tier 1 sets one with `set_session_output_style` (`coordinator-tiers.md:48`) | code.claude.com/docs/en/sub-agents, "What loads at startup" |
| I2 | System prompt | The agent body replaces the Claude Code system prompt for that subagent | same page |
| I3 | Ignored fields | Plugin agents ignore `hooks`, `mcpServers` and `permissionMode` | same page, "Choose the subagent scope" |
| I4 | `skills:` | Full skill content injected at start, up to 32 names | same page, "Preload skills into subagents" |
| I5 | MCP tools | Whether MCP tools are deferred inside a subagent is not confirmed; background subagents keep `ToolSearch` | not verified |
| I6 | Other fields | `tools`, `disallowedTools`, `effort`, `maxTurns`, `background`, `omitClaudeMd`, `memory`, `initialPrompt` | same page |

## Open questions for the design proposal

1. One agent for tiers 2 and 2b, or one per method? D1-D5 differ by method (Method A reads no `method-b.md`; 2b reads `code-mode.md`).
2. Which rules leave the skills for the agent body (section D's duplicates), and how the domain-boundary test and decision 0018 classify them.
3. Should `subagent-start.mjs` inject a fixed orchestrator block (B2), or should the agent body carry it? One of them, never both (target-architecture section 5, duplication test).
4. Should E9, E12, E13 and E20 become one run-level `next-action` script, so the orchestrator loads far less of D1-D4?
5. Where model and effort come from (A3) when frontmatter can set them but the guard requires them on each call.
6. Whether a SubagentStop check of the final report's shape is wanted. Not until a malformed return is observed (no enforcement without data).
7. `omitClaudeMd` (D9): what of CLAUDE.md does an orchestrator actually use?
8. Tier 2's orchestrator is resumed twice by message (A1). Is a defined agent for a planner and post-runner worth the same design as one for the tier-2b driver, or should tier 2 change shape first?
9. How the resolved orchestrator binding (G1) reaches the agent once 0017 lands, without the agent body restating it.

Line citations in section E were spot-checked against `post-run.md` section headings at `28dd84ff3`. Section B, C and D citations come from read-only surveys; the claims in the "What the map shows" list were checked against source (`decision-guard.mjs:14-15`, `seat-skill-state.mjs:225-235`, `execution-mode.mjs:38-39`, `coordinator-tiers.mjs:97, 128-129`, `run-exec-lib.mjs:2733-2771`, file sizes by `wc -lc`).
