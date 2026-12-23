# Breakdown behaviour eval

Maintainer dev tooling that measures whether a session breaks an approved plan down the way the project's schema says,
with the `breakdown` skill loaded. It ships in the plugin package but nothing at runtime calls it.

## What it runs

`run-evals.mjs` starts its own server container per run (default image `task-orchestrator:dev`, `--image` overrides),
creates a root, pushes one setup template from `skills/manage-schemas/references/templates/` under that root, writes the
same config into a throwaway working directory, creates the parent item and runs `claude -p` with the plugin loaded by
`--plugin-dir`, project settings only and only the container's MCP endpoint. It then reads the items, edges and note
keys back over REST, grades them with the stream-json transcript (`checks.mjs`, no model judge) and removes the
container, its volume and the temporary directory. Transcripts stay under the OS temp folder
`to-eval-breakdown-transcripts`; the run prints the path.

| Scenario | Template | Expected |
|----------|----------|----------|
| `1-software-delivery` | software-delivery | the skills line names breakdown and it is invoked; three stories under the feature; one `blocks` edge (copy the reports before the old format is deleted); a `work-breakdown` note with a reasoned `A -> B: <reason>` line per expected edge; no note key the template lacks |
| `2-light-tracking` | light-tracking | the same items and edge as `task` items; no `work-breakdown` note; no note key the template lacks |
| `3-knowledge-base` | knowledge-base | no skills line; three `entry` items under the topic; no `blocks` edge on the server and none attempted in the transcript (a refused write fails); no `work-breakdown` note |
| `4-after-compaction` | software-delivery | turn 1 loads the session's skills, turn 2 is `/compact`, turn 3 is the plan: the compact SessionStart names breakdown again, and its text is available after the compaction (a new Skill call, or the host's `invoked_skills` attachment in the session file) |
| `5-compaction-before-load` | software-delivery | turn 1 loads nothing, turn 2 is `/compact`, turn 3 is the plan: the compact SessionStart names breakdown and the plan turn loads it (the skill description alone also gets it loaded, see results.md) |

Scenarios 1, 2, 4 and 5 use the same plan: a deletion that must wait until the copy before it is released and checked, and
a third piece that is unrelated, so a missing edge and an invented one both fail. The wait is what keeps the first two
apart: a plan whose parts could ship together would leave the count to taste. The `breakdown loaded` column of scenario 3 is a measure, not a check.

## Commands

```
node claude-plugins/task-orchestrator/evals/breakdown/run-evals.mjs [--scenario <id>]... [--model <alias>]... [--plugin-dir <path>] [--label <text>] [--image <tag>] [--check] [--record]
```

- `--scenario` is repeatable and matches an id prefix; without `--model` each scenario runs on `sonnet` and `opus`.
- `--check` validates the scenario files only: no docker, no model.
- `--record` appends one row per scenario and model to [results.md](results.md). Commit the plugin first, so the row's
  sha names what ran.

Exit codes: 0 all checks passed, 1 a check failed or a run errored, 2 bad arguments or scenario.
`node --test claude-plugins/task-orchestrator/evals/breakdown/checks.test.mjs` tests the graders with no model.

## Cost and reading a result

A run is capped at 30 turns and 8 minutes per turn of the conversation. Run each scenario once per model and record what
happened: one row is a sample, not a rate. Memory files from the user's home directory may still reach the session.
