# Learn eval

Maintainer dev tooling that measures whether a session loads the `learn` skill for the questions it is meant for, and
whether its answer comes from the user's own setup and the documents, without writing anything. Nothing at runtime
calls it.

## What it runs

`run-evals.mjs` starts its own server container per run (default image `task-orchestrator:dev`, `--image` overrides),
creates a root, pushes a setup template (or the project block alone), seeds the case's items and edges, and runs
`claude -p` in a throwaway directory with the plugin loaded by `--plugin-dir`, project settings only and medium effort.
A case's `turns` are sent one by one and joined with `--resume`. It grades the stream-json transcripts and the server
state before and after (`checks.mjs`, no model judge), then removes the container, its volume and the temporary
directory. Transcripts stay under the OS temp folder `to-eval-learn-transcripts`; the run prints the path.

A case reaches the web in one of three ways (`fetch`):

| `fetch` | The session has |
|---|---|
| `shim` (default) | [fetch-shim.mjs](fetch-shim.mjs): a `fetch` tool that serves [pages/](pages/), with `offline` for a failed host |
| `none` | no fetch tool |
| `network` | the host's own web fetch; only a case with `allow` also gets the permission rule for the repository host |

## Cases

All in [cases.json](cases.json).

| Cases | What they hold |
|---|---|
| `t1` to `t5` | questions that should load learn; capped at 6 turns, and ending on the cap is accepted |
| `n1` to `n6` | near-misses that belong to another skill: learn must not load |
| `b1` to `b8` | a blocked item, the pages a question needs, a page missing at the tag, an injected instruction, a target that is not built, the applied template, no schema, one moment walked through |
| `k1` | a knowledge connection, with no `config` tool |
| `o1` to `o3` | no fetch tool, no network, a fetch the host does not allow |
| `r1` | the real repository; needs network access |
| `c1`, `c2` | a `/compact` after and before the skill was loaded |

## Commands

```
node claude-plugins/task-orchestrator/evals/learn/run-evals.mjs [--case <id>]... [--model <alias>]... [--plugin-dir <path>] [--label <text>] [--image <tag>] [--check] [--record]
```

- `--case` is repeatable and matches an id or its prefix before the first hyphen; without `--model` each case runs on
  `sonnet` and `opus`.
- `--check` validates `cases.json` only: no docker, no model.
- `--record` appends one row per case and model to [results.md](results.md). Commit the plugin first, so the row's sha
  names what ran.

Exit codes: 0 all checks passed, 1 a check failed or a run errored, 2 bad arguments or case.
`node --test "claude-plugins/task-orchestrator/evals/learn/*.test.mjs"` tests the graders with no model.

## Reading a result

Run each case once per model and record what happened: one row is a sample, not a rate. Memory files from the user's
home directory may still reach the session.
