# Shape eval

Maintainer dev tooling that measures whether a session loads the `shape` skill for the requests it is meant for, and
whether it proposes, waits for a yes and writes what the project's schema asks. Nothing at runtime calls it.

## What it runs

`run-evals.mjs` starts its own server container per run (default image `task-orchestrator:dev`, `--image` overrides),
creates a root, pushes a setup template (or none) under it, seeds the case's items, and runs `claude -p` in a
throwaway directory with the plugin loaded by `--plugin-dir`, project settings only, medium effort and only the
container's MCP endpoint. A case's `turns` are sent one by one and joined with `--resume`. It then reads items, notes,
edges, plan documents and decisions back over REST and grades them with the stream-json transcripts (`checks.mjs`, no
model judge), and removes the container, its volume and the temporary directory. Transcripts stay under the OS temp
folder `to-eval-shape-transcripts`; the run prints the path.

## Cases

All in [cases.json](cases.json).

| Cases | What they hold |
|---|---|
| `t1` to `t4` | requests that should load shape; capped at 6 turns, and ending on the cap is accepted |
| `n1` to `n6` | near-misses that belong to a sibling skill or to no skill (a small fix): shape must not load |
| `b1-software-delivery` | a feature with one irreversible and one reversible choice, under a renamed goal note key: proposal first, plan adopted, goal note, queue notes, an edge, one blocking question, an assumption line |
| `b2-light-tracking`, `b4-no-schema` | the same shape of work without a goal note, and without a schema |
| `b3-knowledge-base` | capture: entries under a topic, no tree, no plan, no `blocks` edge, on a server whose own config declares a type with a lifecycle |
| `b5-one-change` | one known change stays one item |
| `b10-related-fixes`, `b12-related-importer-fixes`, `b11-unrelated-fixes` | small fixes to one screen, or to one importer, become one item; two fixes to different things stay two items with no invented parent |
| `b13-two-readings` | a rule the request leaves open to two results: the proposal shows both before the yes. Both models name both on the older text too. Read by hand, the difference is the form: with the new text the readings come first, each beside the other one and an amount where they differ |
| `b6-reshape`, `b7-replan` | existing items: drop, reorder, defer with no `blocks` edge; and what a changed ruling touches, then writes on a yes |
| `b8`, `b9` | a `/compact` after and before the skill was loaded |

## Commands

```
node claude-plugins/task-orchestrator/evals/shape/run-evals.mjs [--case <id>]... [--model <alias>]... [--plugin-dir <path>] [--label <text>] [--image <tag>] [--check] [--record]
```

- `--case` is repeatable and matches an id or its prefix before the first hyphen; without `--model` each case runs on
  `sonnet` and `opus`.
- `--check` validates `cases.json` only: no docker, no model.
- `--record` appends one row per case and model to [results.md](results.md). Commit the plugin first, so the row's sha
  names what ran.

Exit codes: 0 all checks passed, 1 a check failed or a run errored, 2 bad arguments or case.
`node --test claude-plugins/task-orchestrator/evals/shape/checks.test.mjs` tests the graders with no model.

## Reading a result

Run each case once per model and record what happened: one row is a sample, not a rate. Memory files from the user's
home directory may still reach the session.
