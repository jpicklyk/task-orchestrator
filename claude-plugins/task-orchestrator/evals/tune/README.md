# Tune eval

Maintainer dev tooling that measures whether a session loads the `tune` skill for process questions and changes, and
whether it reads before it answers, waits for a yes and writes only what was agreed. Nothing at runtime calls it.

## What it runs

`run-evals.mjs` starts its own server container per run (default image `task-orchestrator:dev`, `--image` overrides)
with the repository's floor config mounted, creates a root, pushes a setup template under it, seeds the case's items and
runs `claude -p` in a throwaway directory with the plugin loaded by `--plugin-dir`, project settings only, medium effort
and only the container's MCP endpoint. `Read`, `Write` and `Edit` are allowed; shell, web, `Agent` and
`AskUserQuestion` are denied. A case's `turns` are sent one by one and joined with `--resume`. It reads items, notes,
edges, documents, decisions and the stored config back over REST, grades them with the stream-json transcripts
(`checks.mjs`, no model judge) and removes the container, its volume and the temporary directory. Transcripts stay under
the OS temp folder `to-eval-tune-transcripts`; the run prints the path.

## Cases

All in [cases.json](cases.json); `seedSets` holds the items a case names.

| Cases | What they hold |
|---|---|
| `t1` to `t7` | requests that should load tune; capped at 6 turns, and ending on the cap is accepted |
| `n1` to `n7` | requests that belong to a sibling skill: tune must not load |
| `p1`, `p2` | the same after the orchestration skills are already loaded; a preload that did not happen is an error, not a result |
| `b1`, `b2` | a health answer from seeded data, and from none: sources read, no figure without a source, nothing written |
| `b3`, `b4` | a change: proposal first, then on a yes the config is validated, pushed with `expectedVersion` and reported with its undo, in-flight items left pinned. The push may be the plugin's config sync, fired by the saved file |
| `b5` to `b7` | proposals, recurring findings and a cost question: nothing written |
| `k1` | the knowledge connection: the change is said to be unavailable and nothing is written |
| `c1`, `c2` | a `/compact` after and before the skill was loaded |

## Commands

```
node claude-plugins/task-orchestrator/evals/tune/run-evals.mjs [--case <id>]... [--model <alias>]... [--plugin-dir <path>] [--label <text>] [--image <tag>] [--check] [--record]
```

- `--case` is repeatable and matches an id or its prefix before the first hyphen; without `--model` each case runs on
  `sonnet` and `opus`.
- `--check` validates `cases.json` only: no docker, no model.
- `--record` appends one row per case and model to [results.md](results.md). Commit the plugin first, so the row's sha
  names what ran.

Exit codes: 0 all checks passed, 1 a check failed or a run errored, 2 bad arguments or case.
`node --test claude-plugins/task-orchestrator/evals/tune/checks.test.mjs` tests the graders with no model.

## Reading a result

Run each case once per model and record what happened: one row is a sample, not a rate. Memory files from the user's
home directory may still reach the session.
