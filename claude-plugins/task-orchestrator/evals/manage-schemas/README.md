# manage-schemas scenario evals

Dev tooling for the `manage-schemas` skill's audit and validate paths. It ships in the plugin package and nothing at
runtime calls it. The cases use the case-folder layout that `claude plugin eval` reads: `prompt.md`, `case.yaml`,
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
| `validate-add-form` | the withdrawn `{ add: [...] }` binding list is refused ([0022](../../../../design/decisions/0022-additive-binding-lists.md), [0024](../../../../design/decisions/0024-seats-are-explicit.md)) |
| `validate-seats-on-lifecycle-none` | a lifecycle-free type may not declare seats |

Not covered, because each needs a live root: a seat with no `skills` or `rules` list, a seat with no `model` or `effort`,
a served protocol rule whose copy differs from the bundled hash, and an upgrade leaving a customised copy alone.

## Pending

`pending/` holds cases for designs that are accepted but not built, so they are not part of the set and fail against the
current server and skill text by design. Move one up when its record ships.

| Case | Waits on |
|------|----------|
| `pending/validate-unknown-purpose` | an unknown note `purpose` value is an error ([0015](../../../../design/decisions/0015-note-purpose.md)); today the server has no `purpose` key, so any `purpose` is an unknown key |
| `pending/audit-parsed-format-restated` | guidance that restates a parsed format is reported ([0021](../../../../design/decisions/0021-parsed-formats.md)), which needs the purpose grammars to be served |
