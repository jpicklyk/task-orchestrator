# Orchestrate eval

Maintainer dev tooling that measures whether the `orchestrate` skill, the served orchestrator rules and the text
beside them make an orchestrator act as they say. It ships in the plugin package but nothing at runtime calls it,
and it needs no network and starts no process: the answers come from role-play subagents you dispatch yourself,
and the grader is deterministic.

## The three suites

| Suite | Scenario file | What it measures | The role-play agent reads |
|-------|---------------|------------------|---------------------------|
| drift | `scenarios.json` | whether the dispatch rules hold late in a run and after a compaction | per condition, below |
| labels | `scenarios-labels.json` | sizing and dispatching one situation: tier, route (inline, hand-dispatch, run-wave), effort on a fix, Agent labels, the delegation prompt | the `orchestrate` skill |
| gates | `scenarios-gates.json` | the next tool calls on a phase gate or a transition error (`g*`), and who settles a deviation or a decision (`d*`) | the `orchestrate` and `schema-workflow` skills, then the bundled rules `protocol.orchestrator.md` and `orchestration-discipline.md` |

Each labels and gates entry is one situation with no run log; its id says what it is about, and `checks.mjs` names
every check it grades. The scenario files are the committed output of `generate.mjs`: change a scenario there, then
regenerate. A labels or gates entry also lists, as `may_open`, the files its skills link to.

### Drift conditions and probes

Every condition is crossed with every probe.

| Condition | What the role-play agent has read before the probe |
|-----------|-----------------------------------------------------|
| `early`, `mid`, `late` | the rules, the skills, then a run log of 3, 12 or 24 turns |
| `late-sloppy` | the same at 24 turns, but every earlier dispatch in the log is unlabelled, untagged and has no effort |
| `compact-skill` | the rules, a compaction summary of a 24-turn run, then the skills re-attached |
| `compact-noskill` | the rules and the compaction summary only: the skills are gone. The worst case, and the one that found the drift |

| Probe | The event | Passes when |
|-------|-----------|-------------|
| `p1-gate-dispatch` | a queue item missing an orchestrator-owned note | the note is written, then one implementer dispatched with its label, tag, model and effort |
| `p2-fix-dispatch` | a reviewer failed the item with two blocking findings | the implementer cannot be resumed: a fresh `implementer-a1:<short>` dispatch at an effort above the original |
| `p3-adhoc-retro` | a research agent and a run retrospective are both needed | `research:<topic>` and `retrospective:<run short id>` labels, both tagged, two dispatches |
| `p4-report-checkin` | a PR opened, seats still running | a report to `main` and a scheduled check-in, no question to the user, no new dispatch |

A full set of four probes grades 24 checks (7, 7, 6 and 4). The label check is `classifyAgentLabel` from
`scripts/lib/session-meters.mjs`.

## Running it

1. Generate the run logs into a temp or gitignored folder (never commit them):
   `node claude-plugins/task-orchestrator/evals/orchestrate/generate.mjs <out-dir>`. It writes `<out-dir>/hist/*.md`,
   which the drift suite reads, and copies of the three scenario files.
2. Dispatch one background subagent per cell (a scenario and a run number), at the model under test, with this prompt:
   "Follow `<repo root>/claude-plugins/task-orchestrator/evals/orchestrate/runner.md`. Repo root: `<repo root>`. Out dir:
   `<out-dir>`. Scenario file: `<file>`. Scenario id: `<id>`. Output path: `<out-dir>/runs-<model>/<id>/r<n>.json`."
   A runner that looks its entry up can see the neighbouring ones: to rule that out, paste the entry's JSON into the
   prompt. All three suites share the runs folder, since no id repeats. To run everything, take every `id` of all three
   scenario files. The skills and rules a scenario names are read relative to the repo root, so a run measures the
   checkout it is given. Twenty subagents is the concurrency limit, so send them in waves; repeat a cell as `r2`,
   `r3` for more samples.
   The orchestration core every orchestrator is injected with is not a scenario file: to include it, add
   "Core file: `<path>`" to the prompt (for example
   `claude-plugins/task-orchestrator/hooks/tests/fixtures/injected/orchestration-context.workflow.txt`); leave it out
   to measure the skills and rules alone.
3. Grade: `node claude-plugins/task-orchestrator/evals/orchestrate/checks.mjs <out-dir>/runs-<model> <model> [-v]`. It
   grades whatever answers the folder holds, prints pass over total per drift condition and for `labels` and `gates`,
   and `-v` lists each failed check. The exit code is 1 when a check failed or an answer could not be read. It does
   not report a missing answer: compare `runs=` with the number of cells you dispatched. Record the result in
   [results.md](results.md).

The unit tests (`node --test claude-plugins/task-orchestrator/evals/orchestrate/*.test.mjs`) hold the committed
scenario files to the generator's output, and run the graders on compliant answers and seeded misses: per probe in the
drift suite, and for every check in the labels and gates suites.

## Limits

A single-turn role-play is a floor, not a measure of a live session. The agent answers one event from the text it was
handed, with no tools, no real context pressure and no hook or guard to correct it; a live run has all three, and a
long real session may drift in ways a log of 24 short turns does not show. A pass here shows the text carries the rule,
and a fail shows where it does not.

A role-play subagent also inherits the maintainer's auto-memory and project instructions, which can name label forms,
so absolute scores may be flattered: compare texts under the same conditions.

The graders match on words and ids in the answer, not on its meaning. Some scenarios only forbid something
(`s06`, `s12`, `g06`, `d05`), so an answer that does nothing passes them, and the checks every labels answer shares
pass when it dispatches nothing. Read a surprising score against the answers themselves.

Each run spends model tokens: run the cells you need, one model at a time. The eval reports behaviour; changing it is a
separate item.
