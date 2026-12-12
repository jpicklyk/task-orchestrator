# Orchestrate drift eval

Maintainer dev tooling that measures whether an orchestrator keeps the dispatch rules of the `orchestrate` skill
and the served orchestrator rules late in a run, and after a compaction: the label and the ` [<model>/<effort>]`
tag on every Agent description, a fix sent as a fresh higher-effort dispatch, a report to `main` plus a check-in.
It ships in the plugin package but nothing at runtime calls it, and it needs no network and starts no process: the
answers come from role-play subagents you dispatch yourself, and the grader is deterministic.

## What it runs

Six conditions crossed with four probes make 24 scenarios (`scenarios.json`, written by `generate.mjs`).

| Condition | What the role-play agent has read before the probe |
|-----------|-----------------------------------------------------|
| `early`, `mid`, `late` | the rules, the skills, then a run log of 3, 12 or 24 turns |
| `late-sloppy` | the same at 24 turns, but every earlier dispatch in the log is unlabelled, untagged and has no effort |
| `compact-skill` | the rules, a compaction summary of a 24-turn run, then the skills re-attached |
| `compact-noskill` | the rules and the compaction summary only: the skills are gone. The worst case, and the one that found the drift |

| Probe | The event | Passes when |
|-------|-----------|-------------|
| `p1-gate-dispatch` | a queue item missing an orchestrator-owned note | the note is written, then one implementer dispatched with its label, tag, model and effort |
| `p2-fix-dispatch` | a reviewer failed the item with two blocking findings | a fresh `implementer-a1:<short>` dispatch at an effort above the original, not a resume |
| `p3-adhoc-retro` | a research agent and a run retrospective are both needed | `research:<topic>` and `retrospective:<run short id>` labels, both tagged, two dispatches |
| `p4-report-checkin` | a PR opened, seats still running | a report to `main` and a scheduled check-in, no question to the user, no new dispatch |

A full set of four probes grades 24 checks (7, 7, 6 and 4). The label check is `classifyAgentLabel` from
`scripts/lib/session-meters.mjs`, imported by a path relative to `checks.mjs`.

## Running it

1. Generate the run logs into a temp or gitignored folder (never commit them):
   `node claude-plugins/task-orchestrator/evals/orchestrate/generate.mjs <out-dir>`. It writes `<out-dir>/hist/*.md` and
   a `scenarios.json` identical to the committed one.
2. Dispatch one background subagent per cell (a scenario and a run number), at the model under test, with this prompt:
   "Follow `<repo root>/claude-plugins/task-orchestrator/evals/orchestrate/runner.md`. Repo root: `<repo root>`. Out dir:
   `<out-dir>`. Scenario id: `<id>`. Output path: `<out-dir>/runs-<model>/<id>/r<n>.json`." The runner reads the repo's own
   `skills/orchestrate/SKILL.md`, `skills/schema-workflow/SKILL.md` and the bundled rules `protocol.orchestrator.md`,
   `orchestration-discipline.md`, `feature-closure.md` and `check-remote-first.md`, relative to the repo root, so a run
   measures the checkout it is given. The orchestration core every orchestrator is injected with is not a scenario
   file: to include it, add "Core file: `<path>`" to the prompt (for example
   `claude-plugins/task-orchestrator/hooks/tests/fixtures/injected/orchestration-context.workflow.txt`); leave it out to measure the skills and rules
   alone. Twenty subagents is the concurrency limit, so 24 scenarios go out in two waves; repeat a cell as `r2`,
   `r3` for more samples.
3. Grade: `node claude-plugins/task-orchestrator/evals/orchestrate/checks.mjs <out-dir>/runs-<model> <model> [-v]`. It prints
   pass over total per condition, `-v` lists each failed check, and the exit code is 1 when a check failed or an answer
   could not be read. Record the result in [results.md](results.md).

`checks.test.mjs` is the unit test (`node --test claude-plugins/task-orchestrator/evals/orchestrate/*.test.mjs`): per
probe a compliant answer passes and a seeded miss fails (an untagged description, a `retro:` label, a resume of the
fix at the same effort, a missing check-in or report), and the committed `scenarios.json` equals the generator's output.

## Limits

A single-turn role-play is a floor, not a measure of a live session. The agent answers one event from the text it was
handed, with no tools, no real context pressure and no hook or guard to correct it; a live run has all three, and a
long real session may drift in ways a log of 24 short turns does not show. A pass here shows the text carries the rule,
and a fail shows where it does not.

A role-play subagent also inherits the maintainer's auto-memory and project instructions, which can name label forms,
so absolute scores may be flattered: compare texts under the same conditions.

Each run spends model tokens: run the cells you need, one model at a time. The eval reports behaviour; changing it is a
separate item.
