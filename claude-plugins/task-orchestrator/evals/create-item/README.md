# create-item skill eval

Maintainer dev tooling that measures whether a session makes the calls the `create-item` skill asks for, early and
mid-session with the skill read, and against a real server. Nothing at runtime calls it; role-play runs give the answers
and `checks.mjs` grades them. Run this before and after changing the skill.

## What it probes

Seven cases. Line numbers are in [SKILL.md](../../skills/create-item/SKILL.md).

| Probe | Line | The decision | Conditions |
|-------|------|--------------|------------|
| `p1-lifecycle-free` | 17-37 | a root with no phases gets one item and its notes, no priority | mid |
| `p2-observation` | 69, 73 | an observation is a standalone root with its type and one kind tag | early, mid |
| `p3-container` | 67 | the container is not picked from the item's kind | early, mid |
| `p4-queue-notes` | 105 | one `create_tree` with the owed queue notes, none invented | mid |
| `p5-close-match` | 103 | a close match is shown and the item created without asking; nothing is linked or skipped | mid |
| `p6-director` | 13 | in director mode one background agent creates it | mid |
| `p7-light-type` | 86, 148 | a fix the session does itself gets one item of the light type, with no queue note | mid |

## Running it

Sonnet and Opus, both at medium effort, with no wider model or effort matrix. The first batch takes 3 runs per scenario
per model.

1. `node claude-plugins/task-orchestrator/evals/create-item/generate.mjs <out-dir>` writes the session logs and a
   copy of `scenarios.json`. Use a temp or gitignored folder.
2. `node claude-plugins/task-orchestrator/evals/lib/run-headless.mjs <repo root> <out-dir> <runs> sonnet,opus` answers
   every scenario and writes `<out-dir>/runs-<model>/<id>/r<n>.json`. Give absolute paths.
3. `node claude-plugins/task-orchestrator/evals/create-item/checks.mjs <out-dir>/runs-<model> <model> <runs> [-v]`
   prints checks passed per condition and exits 1 on a failed check. `<runs>` is the runs per scenario; an answer that is missing or
   does not parse fails every check of its probe.
   Record it in [results.md](results.md).

## Live cases

`node claude-plugins/task-orchestrator/evals/create-item/run-live.mjs --image <tag> [--case <id>] [--model <alias>]` runs
`claude -p` against a throwaway server and grades what the server holds afterwards. It needs Docker, a server image built
from the branch and the `claude` login, and it spends model tokens. How it isolates the session:
[the director eval](../director/README.md). CI does not run it.

| Case | The user says | Expected on the server |
|------|---------------|------------------------|
| `l1-bug` | log a plugin bug | one `bug-fix` item under the Plugin container, with its diagnosis note |
| `l2-observation` | file an observation | one standalone `agent-observation` item with its two tags |
| `l3-close-match` | track a bug that has a close match | one new item under the Server container, the seeded match unchanged |

## Limits

A single-turn role-play is a floor, not a measure of a live session: no tools, no context pressure, no hook or guard to
correct the answer. A pass shows the text carries the rule; a fail shows where it does not.
