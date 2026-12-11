# 0020 One owner per orchestration concern: the run helper's `step`, `protocol.orchestrator` and the orchestrator agent

**Status:** Accepted | **Date:** 2026-11-30 | **Source:** [orchestrator-design.md](../orchestrator-design.md) (item `a2d8f6bd`), rulings D1-D9 by the owner on 2026-11-28; built under feature `d1488cc8` (items `003298a6`, `ffb4fb7d`, `4d338a11`, `ec1143e7`, `c820f5af`, `2f3c0002`; PRs #832 and #836-#838); the measurement dropped by the user on 2026-11-30

**Amended 2026-12-11:** the agent body also carries a one-line-per-rule core of `protocol.orchestrator`, so the must-dos survive the agent's own compaction, when no hook fires. The rule stays the owner and its text governs when both are in context; a test holds the number of core lines equal to the rule's numbered rules.

## Decision

Each part of orchestration has one owner: the run helper's `step` subcommand owns the run sequence, the rule `protocol.orchestrator` owns the orchestrator's must-dos, and the agent type `task-orchestrator:orchestrator` is the background orchestrator at tiers 2 and 2b (detail under "What was built"). The R0-R3 measurement the design planned before this record was dropped.

## Context

Orchestration was a program written mostly in prose, with no module boundaries. Three places in two files stated the run order (the run-wave Steps table, and the turn-boundary protocol and Resume matrix, both in run-wave's `SKILL.md`, and the Code Mode recipes), and `post-run.md` stated the post-run order a fourth time. Five conduct rules were each stated three to six times across the files one orchestrator loads. `state.json` had two writers, the helper and the model. About twenty decision points were prose the model reread on every run. No hook could tell an orchestrator from any other subagent. The forces and the evidence are in [orchestrator-design.md](../orchestrator-design.md), "The problem" and "Forces".

The design planned a measurement before this record (ruling D7): baselines R0 and R0b on a fixture, then R1-R3 after each build step, read by token meter. The baselines were started and stopped. The user dropped the measurement for good on 2026-11-30: the runs took too long and wasted tokens, and the user followed Anthropic's recommendations and built the orchestrator agent directly. So this record rests on the design's reasoning and the owner's rulings, not on measured token savings.

## What was built

- **`step`** (D1, D8). `run-planner.mjs step` owns planning, launch, post-run and resume, and is the only writer of `state.json`. It takes the executor's declared capabilities (`run-wave/executor-v1`) and answers batches of actions (`run-wave/step-v1`) that end at the first judgement, wait or done. It performs no side effect and calls no host tool. A token never enters it. Each judgement is a `decide` action naming one method file under run-wave's `references/methods/`. The contract is in [run-execution.md](../run-execution.md), "The `step` contract", and seam S76 in [seams.md](../seams.md).
- **`protocol.orchestrator`** (D2, D9). It is a bundled protocol rule, the orchestrator row's protocol key, given first on the resolved RULES line. Its `## claude:` section holds the Claude Code form of each must-do.
- **The orchestrator agent** (D3, D4, D6). One agent type serves tiers 2 and 2b. Its body holds the start of the loop, what is particular to the background role, and the core of the protocol (see the amendment above). The frontmatter has no `skills:` list, and its skills come from the SKILLS line. It has no `tools` line: the D3 probe showed a custom agent type with an allowlist runs in Code Mode, but not that the allowlist restricts what a REPL script calls, so the list is not narrowed. `launchProfile` returns its launch with a one-line scope prompt. SubagentStart delivers the bound rules' text, the SKILLS line and the run helper's path to this type (seam S45). Hooks know it by its `agent_type` (seam S77, [enforcement-map.md](../enforcement-map.md)).
- **Tier 2 keeps its shape** (D5). The agent plans and runs post-run. `step` hands the `Workflow` call to the director through a `workflow` action with `handoff: director`.

## Alternatives rejected

- **One action per `step` call.** It would roughly double the round trips. Batches end at the first judgement instead (D1).
- **The helper owns state while the sequence stays in prose.** That keeps most of the token cost and the three copies of the order (D1).
- **One script that performs the side effects.** It breaks the helper boundary and works only in Code Mode (D1).
- **The Claude Code forms of the must-dos in the agent body.** That makes two owners, and a user's own session would miss them (D2, D9).
- **Two agent definitions, one for tier 2 and one for 2b.** No force separates them beyond the tool lists (D3).
- **Preloading run-wave in the agent's `skills:`.** That loads about 47 KB on every launch, a binding the project cannot override (D4).
- **Dropping tier 2, or the orchestrator calling `Workflow`.** The second needs host support (D5).
- **Measuring R0-R3 before accepting.** It was planned as the gate for each build step (D7, as first ruled) and dropped for the cost given above.

## Consequences

- A change to the run order is a change to `step` and its fixtures, not to skill prose. The skills keep the judgement methods and the front door. A second host is a new executor, plus at most a new capability value.
- Resume after a restart or compaction is a `step --run` with no result. The model no longer remembers the run.
- The orchestrator's conduct is overridden only through the orchestrator binding ([0017](0017-orchestrator-binding.md)). The plugin's mechanics in `step` are not overridable.
- No token figure backs the design's targets (a few KB always loaded instead of about 236 KB). Its token targets stay unverified unless a later run happens to meter them.
- The remaining duplicated prose is cut by its own item (`7fe1ba71`). Until then some skill prose still restates what `step` owns.
- The design's measurement plan is kept as a record of what was dropped; [orchestrator-design.md](../orchestrator-design.md) keeps the reasons and rulings, and the design documents above describe what was built.

## Reopen when

A project reports token cost or run outcomes worse than before this change, with meters to show it; or a host lets a subagent call `Workflow`, which would let tier 2 drop its hand-off (D5); or a probe shows that a `tools` allowlist is enforced in Code Mode, which would let the agent's tool list be narrowed (D3).
