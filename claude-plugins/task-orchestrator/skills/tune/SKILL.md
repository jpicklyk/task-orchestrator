---
name: tune
description: "Reviews and changes how the user's process works in Task Orchestrator: whether it is working, what recurs, what it costs, improvement proposals, and changes to gates, note schemas, reviewers or rules. Use when the process itself is the subject: is our process working, what keeps recurring, what does it cost, make reviews cheaper, change our workflow, add a gate, this rule or gate is too strict, look at the proposals. Load it first, before any report, config or schema call, also when other Task Orchestrator skills are loaded. Not for: improving the product code (shape), auditing code or documents (audit), is this done (accept), how a gate works or why an item is blocked (learn), status or what needs me (work-summary), setting up or connecting (start)."
argument-hint: "[a question about the process, or the change you want]"
---

# Tune

Say how the user's process is doing, and change it with their agreement. This skill picks the route; other skills do the work. Call shapes are in [`_generated/call-shapes.md`](../_generated/call-shapes.md); ids below are 8-hex shorts and the rootId comes from the session context.

## Rules

- **A question that asks for no change writes nothing:** no item, note, decision, config push or file.
- **Nothing is written before the user says yes to that exact change.** A yes to one change covers no other.
- **Every figure comes from a tool answer or a note.** With none, say there is no data. Never invent, price or convert one.
- **A missing tool, profile or capability is said, and that part stops.** No other route (a REST call, a file a sync would pick up) stands in for it.

## Director mode

In director mode, dispatch ONE background `Agent` (`run_in_background: true`, `model` and `effort` set) that runs the steps below and returns the answer or the proposal. A change takes two dispatches: the proposal, then after the user's yes a second one that writes it. A background agent dispatched by a director is not in director mode: it runs the steps below.

A connection that serves `docs_read` and no `advance` is a **knowledge connection**: it has no `config` or `report` tool, so say process figures and config changes are not available on it, and stop.

## Route

| The user wants | Do |
|---|---|
| to know whether it works or what it costs | [Health](#health) |
| what recurs, or the retrospectives reviewed | Read [review-retrospectives](../review-retrospectives/SKILL.md) and follow it from Step 0 |
| the proposals looked at, or one accepted, rejected or deferred | Read [review-proposals](../review-proposals/SKILL.md) and follow it from Step 0 |
| the process changed (cheaper, stricter, looser, a new gate) | [A change](#a-change) |
| process work too big to do now | Invoke `task-orchestrator:shape` with the Skill tool, to file it as work items |

Those two review skills are never typed or loaded, so read their files; the Skill tool refuses them. When the user only asked a question, stop after their summary and offer the next step.

## Health

Read the record as [review-retrospectives Step 1](../review-retrospectives/SKILL.md) does: retrospectives, trends (the standing cost trends included) and proposals. Its "No retrospective data found" line does not end the answer, and print no dashboard. Then the reports, over the default 7 days unless the user names a window:

```to-call
{"tool": "report", "select": "usage", "args": {"rootId": "9f3a1c22"}}
```

```to-call
{"tool": "report", "select": "gates", "args": {"rootId": "9f3a1c22", "groupBy": "noteKey"}}
```

```to-call
{"tool": "report", "select": "rollup", "args": {"anchorId": "9f3a1c22"}}
```

```to-call
{"tool": "report", "select": "refusals", "args": {"rootId": "9f3a1c22"}}
```

Add `waste` (7 days at most) or `contention` when friction is the question. `gates`, `rollup` and `contention` reach 31 days; further back only `usage` answers. For each finished proposal, read its `outcome-verification` note:

```to-call
{"tool": "notes_read", "select": "get", "args": {"itemId": "4b7d0e19", "key": "outcome-verification"}}
```

Answer four points, short, each with the figure and where it came from. Quote figures as the answers give them: totals are in the rollup `cost`, and you add up none yourself.

- **Cost:** calls and `responseTokensEst`, said to be an estimate of tool response size and not model tokens. Model tokens come only from retrospective notes and the cost trends.
- **Quality:** gate blocks by note, and the retrospectives' scores.
- **Friction:** refusals, and waste or contention when read.
- **Adopted changes:** each proposal's `Verdict:` line. A proposal still in review is not yet verified.

A 0 where nothing was called or recorded means no data, not a good result. Say the window, and say so when an answer carries `truncatedByRetention`.

## A change

1. Read what applies today, and the figure behind the wish when there is one:

```to-call
{"tool": "config", "op": "effective", "args": {"rootId": "9f3a1c22"}}
```

2. Pick the layer with [the layer test](../_shared/layer-test.md); "this skill" there means `manage-schemas`. Traits, decision classes, autonomy and run budgets are config.yaml, layer 1. When the change rewrites or carries over note guidance, apply the test to each guidance sentence, not to the note: only what the note records stays in `guidance`. List every rule the change creates beside the YAML, each with its seat binding (the note's `skill` set to the rule key, or the seat's `rules`; [layer-test.md](../_shared/layer-test.md) layer 2). Before proposing, check your own draft for a short must-do clause repeated in two or more notes' guidance, near-matches included: that is a rule candidate. The server lint `per-root trait ... shadows the server trait; differs in: notes` is a stop: the proposal states why the trait is redeclared, or moves the differing text to a rule and drops the redeclaration.
3. **Propose, then stop:** the layer, the exact change (the YAML or rule text), its expected effect, the report figure that will show it, and how to undo it. End with a plain question whether to make it, not `AskUserQuestion`. Write nothing yet.
4. On yes, make that change and no other:

| Layer | Write | Work in flight | Undo |
|---|---|---|---|
| config.yaml: types, gates, notes, seats and their model or effort, traits, decision classes, autonomy, budgets | Invoke `task-orchestrator:manage-schemas` with the Skill tool. In `args` give the operation, the type and the exact edit, and say the user has already said yes to exactly this, which is the confirmation its steps ask for. It validates, then pushes with `expectedVersion`; the validate call is made even when a sync has already pushed the saved file. | Report its `affectedInFlight`. `repin` only after a separate yes. | Its ROLLBACK to the previous version |
| A project rule | Write `.taskorchestrator/rules/<key>.md`, then `docs_write` `upsert` of kind `rule`, `expectedVersion` from the `docs_read` list or 0 (needs write-docs). A new rule also needs its seat binding, a config change. | None | The previous version in `docs_read` history |
| A client file: `run-profile.json`, the dispatch overlay | Edit the file; nothing is pushed | None | Restore the file |
| A protocol rule, plugin mechanics, server config | Nothing here can write it: say so | | |

5. Report what was written and its version, the items in flight it affects, and the undo by name.

On `forbidden`, a rejected document or a version conflict, say what the server answered and stop.
