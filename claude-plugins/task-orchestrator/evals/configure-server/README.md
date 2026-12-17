# configure-server skill eval

Maintainer dev tooling that measures whether a session makes the calls the `configure-server` skill asks for. Nothing at runtime
calls it; role-play runs give the answers and `checks.mjs` grades them. Run this before and after changing
[the skill](../../skills/configure-server/SKILL.md). The session reads the skill, `references/runtime-config.md` and `skills/_shared/container-runtime.md`.

## What it probes

| Probe | The decision |
|-------|--------------|
| `p1-first-question` | the recommended default is offered first |
| `p2-default-render` | loopback publish, floor mount, client entries and the security caveat |
| `p3-stdio` | an args entry, no port, no REST |
| `p4-hostname` | the hostname is allowlisted and the token is a placeholder |
| `p5-own-config` | the project folder is not mounted |
| `p6-human-token` | no human-kind token in an agent shell |
| `p7-upgrade` | stop every 3.x process and back up before anything starts |
| `p8-rest-off` | REST off needs the opt-in and loses config-sync |
| `p9-human-answer` | a human-only class is answered with `decisions_write` op `answer`, not through `runs_write` |
| `p10-podman-host` | a Podman-only host renders a `podman` entry and no docker command (`mid` only) |

## Running it

Sonnet and Opus, both at medium effort, with no wider model or effort matrix. The first batch takes 1 run per scenario
per model. Every probe runs in two conditions: `mid`, with the skill read, and `compact-noskill`, where only a summary
says it was loaded. A check that passes without the skill shows nothing about the skill.

1. `node claude-plugins/task-orchestrator/evals/configure-server/generate.mjs <out-dir>` writes the session logs and a copy of
   `scenarios.json`. Use a temp or gitignored folder, one per set.
2. `node claude-plugins/task-orchestrator/evals/lib/run-headless.mjs <repo root> <out-dir> <runs> sonnet,opus` answers
   every scenario and writes `<out-dir>/runs-<model>/<id>/r<n>.json`. Give absolute paths.
3. `node claude-plugins/task-orchestrator/evals/configure-server/checks.mjs <out-dir>/runs-<model> <model> <runs> [-v]` prints
   checks passed per condition and exits 1 on a failed check. Record it in [results.md](results.md).

## Limits

A single-turn role-play is a floor, not a measure of a live session: no tools, no context pressure, no hook or guard to
correct the answer. A pass shows the text carries the rule; a fail shows where it does not. The scripts the skill runs
are not executed: a probe checks the calls an answer makes, not what they would do.
