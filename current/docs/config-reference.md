# Config reference

What a Task Orchestrator config document means: who owns each key, what the server does with it, and how it reports a
rejection. The structure itself (every key, type and allowed value) is the JSON Schema
[`config.schema.json`](https://github.com/jpicklyk/task-orchestrator/blob/main/current/src/main/resources/config/config.schema.json), also served by `GET /api/v1/config/schema`.
How to write schemas, key by key, is the plugin's
[config-format.md](https://github.com/jpicklyk/task-orchestrator/blob/main/claude-plugins/task-orchestrator/skills/manage-schemas/references/config-format.md).

A config document is YAML and reaches the server two ways: the server-wide file `.taskorchestrator/config.yaml`,
imported at every boot from `AGENT_CONFIG_DIR`, and a per-root document pushed with the `config` tool's `push` op,
which layers over the server file for that root's items and applies without a restart.

## Key ownership

Every top-level key has one owner. The server validates what it owns and stores the rest without reading it. Where
each key may appear (server file, per-root push or both) is reported by `config` `validate`; `resources` is server-file
only.

### `extensions`

Settings for a client or plugin go under `extensions.<tool>`. The server stores that block and never reads it. The
Claude Code plugin uses `extensions.claude-code`:

```yaml
extensions:
  claude-code:
    steering: workflow
    retrospective:
      mode: dispatch
```

A top-level `orchestration:`, `retrospective:` or `actor_attribution:` block is rejected on push: move the first two
under `extensions.claude-code` (`orchestration.mode` becomes `steering`) and delete the third.

### Note entry `shared`

A note is owned by the (principal, seat) pair that created it, and a write by any other pair is
`note_owned_by_other`. `shared: true` on a note entry exempts that key, for notes several seats co-author.

### Seat transitions

A seat may list `transitions:`, the triggers other than `start` its token may send (`complete`, `block`, `hold`,
`resume`, `cancel`, `reopen`). With no list it may send `block` and `hold`. A seat token may `start` an item only into
the phase of a seat with `enters: true`, and an entering seat may not list `complete` or `cancel`, so the seat that
opens a phase cannot also close the item.

Seats are enforced only on a member of a run that is not closed, whose pinned schema declares seats; elsewhere they
are a signal. A refusal is `seat_forbidden`. A note labelled `seat: orchestrator` can be written inside such a run only
with the run's own token or a human credential. `unowned` and `director` are not allowed as seat names.

```yaml
work_item_schemas:
  feature-task:
    seats:
      - { name: implementer, phase: work, enters: true, transitions: [block, hold, resume] }
```

### Seat dispatch precedence

For each (phase, seat) the first per-seat dispatch override in trait order wins whole, with no field merge (item
`traits` first, then `default_traits`). One exception: an override that sets `model` and leaves `agent` alone (`effort` may be set), from a trait with no
phase-level dispatch, outranks the others whatever their order. `config` `validate` warns when a `default_traits` list
puts such a trait after another override for the same seat.

### Seat dispatch

A seat may declare `agent`, `model` and `effort`, its own dispatch profile ([0024](https://github.com/jpicklyk/task-orchestrator/blob/main/design/decisions/0024-seats-are-explicit.md)).
A trait's dispatch overrides it for the items that carry the trait. The server serves these and enforces nothing;
`config` `validate` warns about a seat whose dispatch resolves without a `model` or `effort`, which the run planner
refuses.

### Note entry `purpose`

`purpose` names the job a note does for the tool's code, so a plugin finds the note by its job and never by its key
([0015](https://github.com/jpicklyk/task-orchestrator/blob/main/design/decisions/0015-note-purpose.md)). The server parses, validates and serves it and never acts on it.
The values:

- `closure-record`: the note that records what the work leaves for the retrospective.
- `dispatch-provenance`: the note that records which model, isolation and rationale a dispatch used.
- `findings-register`: the review's register of findings.
- `finding-dispositions`: the orchestrator's one line per finding.
- `fix-cycle-rulings`: the rulings that steer a fix cycle.
- `test-plan`: the plan whose scenario ids a count is checked against.
- `carry-in-dispositions`: the record of carried-in items; once per owning seat.
- `run-pointer`: the note that points an item at its run.
- `ship-record`: the note that records what shipping the work did ([0026](https://github.com/jpicklyk/task-orchestrator/blob/main/design/decisions/0026-ship-is-a-composable-stage.md)).
- `goal`, `finding`, `ruling`: the note an entry skill reads as the goal, a finding or a ruling.

An unknown or non-string value is an error when a config is pushed or imported and a warning when it is migrated; the
entry is kept without a purpose. When traits merge, a key's purpose comes from its first declaration. Two notes with the
same purpose and the same owning seat in one resolved schema draw a `config` `validate` warning and a WARN each time the
schema resolves, and both are kept. `items_read` `schema` and `config` `effective` serve `purpose` on a note that
declares one, and the `notePurpose` feature advertises it.

### Note entry `satisfied_by`

`satisfied_by` names the answered decision that satisfies a note entry, so that signing off work is an answer rather
than a note body ([0012](https://github.com/jpicklyk/task-orchestrator/blob/main/design/decisions/0012-acceptance-gate-note-form.md)).

```yaml
work_item_schemas:
  feature:
    notes:
      - key: acceptance
        role: review
        required: true
        seat: orchestrator
        satisfied_by:
          decision_class: acceptance
          options: [accept]
          conditional_options: [accept-on-green]
decision_classes:
  acceptance:
    answerers: director-or-human
```

`decision_class` is a [decision class](#decision-classes-decision_classes) name. `options` lists the option keys that
satisfy the entry; the optional `conditional_options` lists those that satisfy it only on a condition. Both follow the
decision's option-key form, are non-empty when present and share no key, and the entry must be `required: true`. An
entry that breaks one of these is an error when pushed and a warning when migrated, and is kept without `satisfied_by`.

The entry is checked only on a transition into `terminal` (`start`, `complete` or a parent cascade), whatever its own
`role`; every other phase gate skips it. The item's own `cancel` skips it, while a cascade that descends from a `cancel`
still checks it (and no other note) before the parent reaches `terminal`. A note body never fills it. It is filled only
when the latest answered decision of `decision_class` on the item:

- chose one of `options`, or one of `conditional_options` while no decision about the item or a descendant is open or
  acknowledged (a free-text answer never counts);
- was answered after the item last left `terminal`;
- was raised with its claims: a `commit` link, and a `context` holding a line that starts `Verify:` and one that starts
  `Findings:`, each with text after the colon (on a type with no review phase, `Findings: no review phase`). The server
  checks that they are there, not what they say.

When the item last left `terminal` is read from its transition events and from the `item.pinned` events of lifecycle
flips (a flip recorded by an earlier server version carries no roles and is not seen), so with
`RETENTION_AUDIT_EVENTS_DAYS` above 0 a pruned reopen or flip can let an answer given before it count again.

An item whose type has such an entry is also held to these rules (the `acceptanceGate` feature):

- its own `cancel` withdraws its open and acknowledged decisions of the entries' classes; `reopen` withdraws nothing;
- a `start` or `complete` that would take it to `terminal` is refused while a child is not `terminal` (`gate_blocked`,
  violation `open-children`); `cancel` is not.

A raise that would return an answer given before its item last left `terminal` is refused on any type
([`decisions_write`](api-reference.md#decisions_write)).

When the same key is declared more than once (a schema and its traits), the merged entry takes `satisfied_by` from the
first declaration that has one and is required, so a plain declaration never drops it.

A type may hold one such entry: `config` `validate` refuses a second in the pushed document's own schemas (each merged
with its default traits) or in one of its own traits. A second one reached only through another config layer, or added by
an item's own traits, is not refused. A class that is `human-only`, or neither declared nor built in, draws a warning.
`items_read` `schema` and `config` `effective` serve `satisfiedBy` as `{decisionClass, options, conditionalOptions?}`.

### Default seats

A schema with no seats, and a schema-free item, get the server's default seats: `planner` (queue), `implementer`
(enters work) and, when the schema has a review note, `reviewer`. A run's `assign` accepts them, but they carry no
rules, skills or dispatch, so a type whose items run agents in a run should declare its seats.

### Note entry `skill` and `skill_mode`

`skill` is one skill name or a list, in invocation order. `skill_mode: method-on-diff` marks the skill as a method the
reviewer applies to the item's own diff; the default is `invoke`.

### Review note `lane`

A review note may declare `lane: {output, after}`. `output: findings` lanes report findings and never set the item's
verdict (`verdict` is the default). `after` names notes whose lanes run first; it only orders, never skips.

### Trait `description` and `applies_when`

Prose that says what a trait is for and when it applies. The server serves both and never evaluates them.

### Schema and trait `builds`

`builds: false` on a schema or trait marks items that are not building work, such as a plan or a design
([0004](https://github.com/jpicklyk/task-orchestrator/blob/main/design/decisions/0004-next-means-startable.md)). `next` and a selector `claim` skip them in `queue`; a claim by `itemId`
still works. Any `false` in the schema or the item's traits wins. The value is part of the item's
[pin](#schema-pins).

### Seat writes

`writes` on a seat says whether the seat changes and commits files in the item's worktree. The default is in
[config-format.md](https://github.com/jpicklyk/task-orchestrator/blob/main/claude-plugins/task-orchestrator/skills/manage-schemas/references/config-format.md#seat-entry-fields-seats-schema-level-or-trait-level).

### Seat rules

A seat's `rules` is its own rule binding: no list means no rules ([0024](https://github.com/jpicklyk/task-orchestrator/blob/main/design/decisions/0024-seats-are-explicit.md)),
and `[]` declares none. A trait's `seat_rules` (a seat name to rule keys) appends keys to that seat on an item that carries the
trait, after its own list, and a name that is no seat of the item is skipped. A reserved seat name is a finding. The server only serves the list; it does not check that the rules exist.

The plugin gives each seat two classes of rule key, from one table
(`claude-plugins/task-orchestrator/hooks/lib/seat-rules.json`): the seat's protocol rule (`protocol.entry-seat`,
`protocol.in-phase-seat` or `protocol.read-only-agent`, chosen from its `enters` and `writes`), plus `protocol.commit`
for a seat that writes; and the seat's declared `rules`. There are no defaults by seat name. A declared list never
removes the protocol rule. A project may serve its own copy of a protocol rule under the same key, but that copy stops
receiving plugin updates. The owner of a note whose `purpose` has a parsed format is also given `grammar.<purpose>`,
after the protocol keys; grammar text is not replaceable, and config sync overwrites a customised copy.

### Seat skills

A seat's `skills` is its whole skill binding, served as written; no list means no skills. Plugin skills carry their
`plugin:` prefix. `config` `validate` warns about a seat that does not declare `skills` (declare `[]` to bind none on
purpose).

### Orchestrator binding

An `orchestrator:` block, at the config root or under a trait, binds the orchestrator with `rules` and `skills`, each a
whole list. A per-root document that is silent on a list inherits the server's. The server serves it and enforces
nothing.

## Runs (`runs:`)

The `runs:` block sets when a quiet seat counts as stalled and, optionally, ceilings on a run's caps. Each field
resolves per-root, then server, then default.

| Key | Meaning |
|-----|---------|
| `stall_after` | Seconds of silence after which a seat or the orchestrator reads as stalled. Pinned on the run at open. |
| `budgets.attempts_per_seat` | Ceiling on the attempts one seat may make on one item. Absent: unlimited. |
| `budgets.max_active_seats` | Ceiling on the seats active at once. Absent: unlimited. |

A ceiling is not a default: a run's own budget may only lower it. How runs use these is in the
[workflow guide](workflow-guide.md#runs-seats-and-decisions).

```yaml
runs:
  stall_after: 900
  budgets:
    attempts_per_seat: 3
    max_active_seats: 4
```

## Run steps (`run_steps:`)

The `run_steps:` list names the steps a client runs around a run's end. The server validates and serves it
(`config` `effective`, member `runSteps`) and never runs a step or checks that the named skill or rule exists. A
per-root list replaces the server's whole, an empty one included; a per-root document without the key inherits it.

| Key | Meaning |
|-----|---------|
| `step` | The step's name, unique in the list. |
| `when` | `post-run` (the run's end), `post-merge` (after the merge) or `accept` (on acceptance, before the merge). |
| `skill`, `rule` | The step's procedure (a skill) and its must-dos (a rule key); at least one. |
| `applies_to` | Optional repo-relative file patterns that select the step. Served as `appliesTo`. |

An entry has no `command`: the document is shared by every client of the root, so a command stays in each checkout, in
what the skill or rule names. Settings of a checkout, such as its verify commands and worktree root, stay in
`.taskorchestrator/run-profile.json` ([fields](https://github.com/jpicklyk/task-orchestrator/blob/main/claude-plugins/task-orchestrator/skills/run-wave/references/snapshot.md#fields-not-spelled-out-by-name-above)).
Nothing creates that file: write it by hand if the defaults do not fit.

The `accept` and `post-merge` steps are what ships a run's work. Steps with the same `when` run in listed order, so put
a cleanup after any step that still needs a worktree.

```yaml
run_steps:
  - step: spec-fold-back
    when: accept          # before the merge, so its commits are in the pull request
    rule: spec-fold-back
  - step: cleanup
    when: post-merge
    skill: task-orchestrator:post-merge-cleanup
```

`task-orchestrator:post-merge-cleanup` comes with the plugin. It removes what the run made (worktrees, their local and
remote branches, recovery refs) once that work is in the merge, and reports what it leaves and why. A worktree with an
uncommitted or untracked change, an edited assume-unchanged or skip-worktree file included, is left, as is one holding
another worktree, an ignored repository, or a link that leads to a directory outside it or fails to resolve for a reason
other than a missing target; other ignored files are deleted with their worktree and listed. A shared worktree stays
while its feature item is not terminal.

`spec-fold-back` is a rule the project writes ([rule text](https://github.com/jpicklyk/task-orchestrator/blob/main/claude-plugins/task-orchestrator/skills/manage-schemas/references/config-format.md#rule-text));
no spec framework is required or built in. For example, `.taskorchestrator/rules/spec-fold-back.md`:

```markdown
# spec-fold-back

Update the project's spec for what the accepted items changed, wherever it lives: a document in the repository, or a
spec framework's own archive step (OpenSpec's, for example). Commit the change. With no spec to update, change nothing
and answer done.
```

## Decision classes (`decision_classes:`)

A decision is raised under a class, which sets who may answer it, its default severity and when it becomes overdue.

| Key | Meaning |
|-----|---------|
| `answerers` | `human-only`, `director-or-human` (the default for a new class) or `any-actor` |
| `severity` | Severity of a decision raised without one |
| `expires_after` | Seconds after which an unanswered decision reads one step more urgent. The server does nothing else. |
| `freeform` | `true` lets an answer be free text instead of an option |
| `autonomy` | `ask` tells a director to ask the user instead of answering itself (recorded, not enforced for the director); an answer claiming `decidedBy` `orchestrator` is refused unless the class is `answer` |

Built-in classes:

| Class | Answerers | Severity | Expires after | Notes |
|-------|-----------|----------|---------------|-------|
| `attempt-cap` | `director-or-human` | `high` | never | Raised only by the server, at an attempt cap |
| `deviation` | `director-or-human` | `normal` | 14400 | |
| `question` | `any-actor` | `low` | never | `freeform: true` |

An entry for a built-in class overrides it field by field. The answerers of the two limit classes can be raised to
`human-only` but not lowered to `any-actor`.

```yaml
decision_classes:
  deviation:
    expires_after: 3600
  release-gate:
    answerers: human-only
    severity: high
    expires_after: 86400
```

A stdio server has only the `local` principal, whose kind is `agent`, so a `human-only` class cannot be answered there.

## Strict validation

A pushed document is validated before it is stored, and nothing is stored if any error is found: an unknown key, an
invalid or wrongly-cased value, or a structural error in the seat declarations. The result is
`{errors: [{path, reason}], warnings: [{path, reason}]}`, where `path` is a JSON Pointer into the document you sent
(`/work_item_schemas/feature-task/notes/0/role`). Warnings never reject a push.

Run `config` `validate` before a `push`: it checks the document without writing it and shows what would change. A
failed push is `config_invalid` with the same list in `detail.errors`.

## Parse modes

A new push is parsed strictly. Config the server already holds (stored versions, a rollback, data copied from 3.x) is
read leniently, so an old root keeps working; only a new push has to be clean. The server file is held to the push
rules at every boot, except that the legacy 3.x top-level plugin keys become stored warnings (served as
`configWarnings` by `GET /api/v1/info`) instead of failing startup.

## Schema pins

Each item is **pinned** to the config versions that were current when the pin was taken, so a later push, rollback
or reset never changes the schema, gates, seats, traits or dispatch of work already under way. Settings that are not
about one item (status labels, note limits, the resource registry, the declared types) always follow the current
config.

A pin is taken when an item is created, changes type, moves to another root, changes traits or is reopened, and when
`items_write` `repin` is called. `items_read` `get` shows the pin as `schemaVersion` and adds `stale: true` when a newer
config exists; `repin` moves the item to it. A note the pinned schema lacks but the newer one requires cannot be
written until the item is repinned (`schema_pinned_conflict`).

## Lifecycle-free items

`lifecycle` is `auto` (the default), `manual`, `permanent` or `none`. A `lifecycle: none` schema makes its items
**lifecycle-free**: knowledge or reference pages with no role. They take no transitions or claims, never appear in
`next` or `blocked`, cannot be an endpoint of a `blocks` edge, and their schema may declare only optional notes and no
seats. An item crosses between lifecycle-free and role-bearing only through a type change or `repin`, from `queue` or
`terminal`, with no `blocks` edges.
