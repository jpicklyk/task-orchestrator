# manage-schemas evals

Dev tooling for the `manage-schemas` skill. It ships in the plugin package and nothing at runtime calls it. Two parts:
the audit and validate cases below, and the [create and edit probes](#create-and-edit-probes). The cases use the case-folder layout that `claude plugin eval` reads: `prompt.md`, `case.yaml`,
`graders/` and `files/`; `place-files.sh` copies `files/` into the run's working directory.

Every fixture config has no `project:` block, so no case needs a server: the server, pointer, restatement and usage
stages are expected to say they were not run for want of a `project.rootId`, and the cases check the local checks and
the report shape. A case that needs a live root is a separate case and not part of this set.

| Case | Probes |
|------|--------|
| `audit-seeded-defects` | repeated sentence, oversized guidance, one key defined two ways, a type with no seats, the skipped stages |
| `audit-clean-config` | no false findings: a short shared phrase, a sentence that is a whole guidance string, a lifecycle-free type |
| `audit-craft-guidance-stays` | craft-in-guidance is reported, never moved into a skill by the audit |
| `validate-removed-keys` | each removed 4.0 key is reported with its fix |
| `validate-field-problems` | bad role, duplicate key, missing fields, long description, bare skill name, kebab-case, undefined trait, file-list guidance |
| `validate-clean-config` | a valid config passes with the right counts and no invented issue |
| `validate-add-form` | the withdrawn `{ add: [...] }` binding list is refused |
| `validate-seats-on-lifecycle-none` | a lifecycle-free type may not declare seats |

Not covered, because each needs a live root: a seat with no `rules` list, a seat with no `model` or `effort`,
a served protocol rule whose copy differs from the bundled hash, and an upgrade leaving a customised copy alone.

## Pending

`pending/` holds cases for designs that are accepted but not built, so they are not part of the set and fail against the
current server and skill text by design. Move one up when its record ships.

| Case | Waits on |
|------|----------|
| `pending/validate-unknown-purpose` | an unknown note `purpose` value is an error; today the server has no `purpose` key, so any `purpose` is an unknown key |
| `pending/audit-parsed-format-restated` | guidance that restates a parsed format is reported, which needs the purpose grammars to be served |

## Create and edit probes

Role-play probes in the shared layout: `generate.mjs`, `scenarios.json`, `checks.mjs` and
[results.md](results.md). The scenarios read the skill, its create and edit workflows and the layer test; `p9` and `p10` also read the workflow they probe.

| Probe | The decision |
|-------|--------------|
| `p1-template-tests` | the bug fix template asks who writes the regression test before writing |
| `p2-write` | a new schema keeps the other blocks; validate and head read before the push |
| `p3-shared-key` | a note key shared with another schema is asked about |
| `p4-rename` | a rename warns of orphaned notes and waits |
| `p5-wrong-layer` | a verify command is not written into schema guidance |
| `p6-add-note` | an added note is written as given, then validated and pushed against the head |
| `p7-repin` | items on a pinned schema are offered a repin, not repinned |
| `p8-conflict` | a version conflict is re-read and asked about, never forced |
| `p9-upgrade` | a template upgrade proposes the old default values, keeps a rewritten guidance and waits |
| `p10-audit-seats` | the audit does not report a builder that has rules and no `skills` |
| `p11-plain-note` | adding a note asks no skill question |

### Running them

Sonnet and Opus, both at medium effort, with no wider model or effort matrix. The first batch takes 1 run per scenario
per model. Every probe runs in two conditions: `mid`, with the skill read, and `compact-noskill`, where only a summary
says it was loaded. A check that passes without the skill shows nothing about the skill.

1. `node claude-plugins/task-orchestrator/evals/manage-schemas/generate.mjs <out-dir>` writes the session logs and a copy of
   `scenarios.json`. Use a temp or gitignored folder, one per set.
2. `node claude-plugins/task-orchestrator/evals/lib/run-headless.mjs <repo root> <out-dir> <runs> sonnet,opus` answers
   every scenario and writes `<out-dir>/runs-<model>/<id>/r<n>.json`. Give absolute paths.
3. `node claude-plugins/task-orchestrator/evals/manage-schemas/checks.mjs <out-dir>/runs-<model> <model> <runs> [-v]` prints
   checks passed per condition and exits 1 on a failed check. Record it in [results.md](results.md).

### Limits

A single-turn role-play is a floor, not a measure of a live session: no tools, no context pressure, no hook or guard to
correct the answer. A pass shows the text carries the rule; a fail shows where it does not.
