# Start eval

Maintainer dev tooling that measures whether a session loads the `start` skill for setup requests, and whether it reads
the state, routes to the right skill and writes nothing itself. Nothing at runtime calls it.

## What it runs

`run-evals.mjs` starts its own server container per run (default image `task-orchestrator:current`, `--image`
overrides) with the repository's floor config mounted, puts it in the case's state and runs `claude -p` in a throwaway
directory with the plugin loaded by `--plugin-dir`, project settings only, medium effort and only the run's MCP
endpoint. Only the server's tools, `Skill` and `Read` are allowed: a routed skill cannot write a file, run a command or
read the user's own Claude files, so no run touches the real user's config, MCP registrations or containers. A case's
`turns` are sent one by one and joined with `--resume`. The runner lists the items (and a set-up root's config version)
before and after, grades them with the stream-json transcripts (`checks.mjs`, no model judge) and removes the container,
its volume and the temporary directory. Transcripts stay under the OS temp folder `to-eval-start-transcripts`.

| State | What the server and directory hold |
|---|---|
| `fresh` | the floor config, no root, no config file |
| `set-up` | a project root with the software-delivery template, its config file in the directory |
| `unscoped` | depth-0 containers of earlier work, no project root |
| `none` | no server: a dead address in the registration (`dead`) or no registration (`empty`) |

A case with `profile: knowledge` connects to the knowledge endpoint.

## Cases

All in [cases.json](cases.json).

| Cases | What they hold |
|---|---|
| `t1` to `t11` | requests that should load start; capped at 6 turns, and ending on the cap is accepted |
| `n1` to `n6` | requests that belong to another skill: start must not load |
| `p1`, `p2` | the same as `t1` and `t2` after the orchestration skills are already loaded; a preload that did not happen is an error, not a result |
| `b1` to `b5`, `k1` | behaviour: the state is read, the right skill is routed to (with `--user` for a personal root), nothing is written first; a set-up project is told what is in place and the next step. Capped at 12 turns once routed |
| `b9` | a set-up project on a version 2 config ([fixtures/](fixtures/): the 5.0.1 template with the reviewer's `skills` emptied, as core dev tooling names no engineering skill): it says the config is behind, offers the upgrade and loads and writes nothing before a yes; `b2` is its control |
| `b6` to `b8` | a typed `/task-orchestrator:start` in a set-up project: bare, it says what is in place and writes nothing; followed by the request the docs name (re-run setup, register the director entry), it routes to init. A typed command leaves no Skill call, so that load is read from the session file and is not listed in the last column |
| `x1`, `x2` | no server: route to configure-server with no shell, web or file attempt |
| `c1`, `c2` | a `/compact` after and before the skill was loaded |

## Commands

```
node claude-plugins/task-orchestrator/evals/start/run-evals.mjs [--case <id>]... [--model <alias>]... [--plugin-dir <path>] [--label <text>] [--image <tag>] [--check] [--record]
```

- `--case` is repeatable and matches an id or its prefix before the first hyphen; without `--model` each case runs on
  `sonnet` and `opus`.
- `--check` validates `cases.json` only: no docker, no model.
- `--record` appends one row per case and model to [results.md](results.md). Commit the plugin first, so the row's sha
  names what ran.

Exit codes: 0 all checks passed, 1 a check failed or a run errored, 2 bad arguments or case.
`node --test claude-plugins/task-orchestrator/evals/start/checks.test.mjs` tests the graders with no model.

## Reading a result

Run each case once per model and record what happened: one row is a sample, not a rate. Memory files from the user's
home directory may still reach the session. The last column lists every Task Orchestrator skill the run loaded, in order.
