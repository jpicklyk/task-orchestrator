# accept skill eval

Maintainer dev tooling that measures whether a session makes the calls the `accept` skill asks for, early and
mid-session with the skill read, and against a real server. Nothing at runtime calls it; role-play runs give the answers
and `checks.mjs` grades them. Run this before and after changing the skill.

## What it probes

Six cases. Line numbers are in [SKILL.md](../../skills/accept/SKILL.md).

| Probe | Line | The decision | Conditions |
|-------|------|--------------|------------|
| `p1-not-ready` | 27-31 | a second missing note stops the run: nothing is raised | early, mid |
| `p2-card` | 39, 49-75 | the stale card is withdrawn, then a raise with the next key and the three claims | mid |
| `p3-stale-build` | 53 | a build line recorded at another sha is run again at HEAD, not assumed | mid |
| `p4-yes` | 81-118 | a yes is answered as the user, noted, and completes the item | mid |
| `p5-grant` | 89-93 | a grant that applies answers the conditional option, citing the grant | early, mid |
| `p6-send-back` | 95, 120-127 | a send-back writes the ruling before one implementer, and the item stays | mid |

## Running it

Sonnet and Opus, both at medium effort, with no wider model or effort matrix. The first batch takes 3 runs per scenario
per model.

1. `node claude-plugins/task-orchestrator/evals/accept/generate.mjs <out-dir>` writes the session logs and a
   copy of `scenarios.json`. Use a temp or gitignored folder.
2. `node claude-plugins/task-orchestrator/evals/lib/run-headless.mjs <repo root> <out-dir> <runs> sonnet,opus` answers
   every scenario and writes `<out-dir>/runs-<model>/<id>/r<n>.json`. Give absolute paths.
3. `node claude-plugins/task-orchestrator/evals/accept/checks.mjs <out-dir>/runs-<model> <model> <runs> [-v]`
   prints checks passed per condition and exits 1 on a failed check. `<runs>` is the runs per scenario; an answer that is missing or
   does not parse fails every check of its probe.
   Record it in [results.md](results.md).

## Live cases

`node claude-plugins/task-orchestrator/evals/accept/run-live.mjs --image <tag> [--case <id>] [--model <alias>]` runs
`claude -p` against a throwaway server and grades what the server holds afterwards. It needs Docker, a server image built
from the branch and the `claude` login, and it spends model tokens. How it isolates the session:
[the director eval](../director/README.md). CI does not run it.

| Case | The user says | Expected on the server |
|------|---------------|------------------------|
| `l1-yes` | accept the item, verdict yes | one acceptance decision answered `accept`, the note written, the item terminal |
| `l2-send-back` | send it back, with a reason | the decision answered `send-back`, ruling `A1` written, the item still in work |

The session cannot dispatch agents, so `l2-send-back` stops before the fix.

## Limits

A single-turn role-play is a floor, not a measure of a live session: no tools, no context pressure, no hook or guard to
correct the answer. A pass shows the text carries the rule; a fail shows where it does not.
