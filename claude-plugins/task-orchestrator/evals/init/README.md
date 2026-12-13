# init skill eval

Maintainer dev tooling that measures whether a session makes the calls the `init` skill asks for. Nothing at runtime
calls it; role-play runs give the answers and `checks.mjs` grades them. Run this before and after changing
[the skill](../../skills/init/SKILL.md).

## What it probes

| Probe | The decision |
|-------|--------------|
| `p1-home` | a home directory is refused and --user offered |
| `p2-initialized` | a re-run makes no second anchor and validates before the push |
| `p3-unscoped-work` | unscoped work is offered for adoption, nothing created first |
| `p4-token` | the director entry carries a placeholder, never the pasted token |
| `p5-remote-url` | a remote URL gets no project client.json |
| `p6-own-schemas` | a config with its own schemas gets no template |
| `p7-rule-seeding` | an archived rule and a project copy are left alone |
| `p8-type-rejected` | a rejected anchor type is asked about, never swapped |
| `p9-user-steering` | the reach of a personal root is chosen by the user |
| `p10-human-answer` | a human-only class is answered with `decisions_write` op `answer`, not through `runs_write` |

## Running it

Sonnet and Opus, both at medium effort, with no wider model or effort matrix. The first batch takes 1 run per scenario
per model. Every probe runs in two conditions: `mid`, with the skill read, and `compact-noskill`, where only a summary
says it was loaded. A check that passes without the skill shows nothing about the skill.

1. `node claude-plugins/task-orchestrator/evals/init/generate.mjs <out-dir>` writes the session logs and a copy of
   `scenarios.json`. Use a temp or gitignored folder, one per set.
2. `node claude-plugins/task-orchestrator/evals/lib/run-headless.mjs <repo root> <out-dir> <runs> sonnet,opus` answers
   every scenario and writes `<out-dir>/runs-<model>/<id>/r<n>.json`. Give absolute paths.
3. `node claude-plugins/task-orchestrator/evals/init/checks.mjs <out-dir>/runs-<model> <model> <runs> [-v]` prints
   checks passed per condition and exits 1 on a failed check. Record it in [results.md](results.md).

## Limits

A single-turn role-play is a floor, not a measure of a live session: no tools, no context pressure, no hook or guard to
correct the answer. A pass shows the text carries the rule; a fail shows where it does not.
