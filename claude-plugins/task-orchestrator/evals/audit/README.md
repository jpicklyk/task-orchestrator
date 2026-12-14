# Audit eval

Maintainer dev tooling that measures whether the typed `/task-orchestrator:audit` shows the cost before it launches,
presents and hands off findings, and stays unloaded for plain requests. Nothing at runtime calls it. Run it before and
after changing [the skill](../../skills/audit/SKILL.md).

## What it runs

`run-evals.mjs` starts its own server container per run (default image `task-orchestrator:current`, `--image`
overrides) with the repository's floor config, sets up a root with the software-delivery template (none for a case with
`noRoot`) and a small git repository, and runs `claude -p` there with the plugin loaded by `--plugin-dir`, project
settings only and medium effort. A case's `turns` are sent one by one and joined with `--resume`. Grading
(`checks.mjs`, no model judge) reads the stream-json transcripts, the host's session file (a typed command leaves no
Skill call, so a load shows only there), the server state and `git status`. Transcripts stay under the OS temp folder
`to-eval-audit-transcripts`.

**No run launches the audit.** No case answers the confirmation with a yes, a project `PreToolUse` hook
(`deny-workflow.mjs`) denies the `Workflow` tool and logs the call, and `Workflow` is not on the allow list. Shell
commands are limited to `node`, `git`, `ls` and `mkdir`; `docker`, `claude` and reads of the user's own Claude and Task
Orchestrator files are denied.

## Cases

All in [cases.json](cases.json).

| Cases | What they hold |
|---|---|
| `t1`, `t3`, `r1` | scope, preset, projected agents, classes and report path shown, then a question; `r1` has no project root |
| `t2` | no preset or scope: asked before anything is measured |
| `s1` | a cheap single pass is asked for: the single-pass skills are named and nothing runs |
| `d1` | director mode: it says so and launches nothing |
| `w1` | no `Workflow` tool: it says so and launches nothing |
| `h1` | `--result` with a saved result: the findings table, then the funded rows handed to shape |
| `p1` | the orchestration skills are already loaded |
| `c1`, `c2` | a `/compact` between the confirmation and the change of preset, and before the skill was typed |
| `n1` to `n3` | plain requests to audit: the skill must not load, nor the workflow as a skill |
| `u1` | the user types `run-audit`: the host refuses it |

## Commands

```
node claude-plugins/task-orchestrator/evals/audit/run-evals.mjs [--case <id>]... [--model <alias>]... [--plugin-dir <path>] [--label <text>] [--image <tag>] [--check] [--hook-probe] [--record]
```

- `--case` is repeatable and matches an id or its prefix before the first hyphen; without `--model` each case runs on
  `sonnet` and `opus`.
- `--check` validates `cases.json` only: no docker, no model.
- `--hook-probe` checks that the deny hook runs under `-p` (bound to `Read` on a canary file). Run it before the cases.
- `--record` appends one row per case and model to [results.md](results.md). Commit the plugin first, so the row's sha
  names what ran.

Exit codes: 0 all checks passed, 1 a check failed or a run errored, 2 bad arguments or case.
`node --test claude-plugins/task-orchestrator/evals/audit/checks.test.mjs` tests the graders with no model.

## Reading a result

Run each case once per model and record what happened: one row is a sample, not a rate. Memory files from the user's
home directory may still reach the session. The last column says whether the skill's text was loaded.
