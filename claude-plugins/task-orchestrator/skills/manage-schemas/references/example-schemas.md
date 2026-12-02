# Example Schemas

Examples adapted from a real project config - use them as a reference when designing new schemas. The schemas below show notes only; a type whose items run agents in a run also declares its seats, each with its whole binding and dispatch, since the plugin binds nothing by seat name ([0024](../../../../../design/decisions/0024-seats-are-explicit.md)). "Seats: the recommended lists" shows them, and "Bring your own skill" how a project binds its own. Keep a note's `skill:` only for a skill your workspace has.

## `feature-implementation` (queue + work + review)

Full lifecycle with design gates, implementation evidence, and review verification. `session-tracking` and `delegation-metadata` are not listed as base notes below — they arrive via `default_traits: [delegated, session-tracked]` (see Traits Example below); trait notes append after the base notes shown here.

```yaml
work_item_schemas:
  feature-implementation:
    lifecycle: auto
    default_traits: [delegated, session-tracked]
    notes:
      - key: feature-summary
        role: queue
        required: true
        description: "Lean feature-level summary — goal, findings-to-tasks mapping, dependency edges, non-goals pointer."
        guidance: "Keep this lean - target under 2k chars. Cover: goal (2-3 sentences), a findings->tasks table mapping research/brainstorm findings to child task-scope items, dependency edges between those tasks, and a pointer to non-goals. Full planning depth (alternatives, blast radius, risk flags, test strategy) belongs in each child's task-scope note, not here."
      - key: implementation-notes
        role: work
        required: true
        description: "Cross-child record - decisions, merges, carry-ins and deferrals no child's notes hold."
        guidance: "Cross-child record only: what no child's notes can hold. `Decisions:` ordering or interface choices made between children; `Merges:` a shared-worktree merge that changed a child's behaviour after its review (what, which child, sha); `Carry-ins:` findings routed between children (from -> to, child ids); `Deferred:` scope deliberately left to a follow-up feature (item id). Never re-list the children's commits, files, test counts or findings; each child's notes and `orchestrator-confirmation` hold them. When nothing crossed child boundaries, the whole body is the one line `No cross-child decisions; each child's notes stand alone.` and that satisfies the gate. Target ~300-1200 characters; the 3000 maxLength is a backstop, not a goal."
      - key: review-checklist
        role: review
        required: true
        description: "Quality gate — plan alignment, test quality, simplification."
        guidance: "Verify: (1) what was built aligns with the feature-summary and each child's task-scope, (2) tests cover the test strategy, (3) no unnecessary complexity. Tag each finding spec or standards, then close with one verdict line per axis: `Spec: Pass | Pass with observations | Fail` and `Standards: Pass | Pass with observations | Fail`."
```

## `feature-task` (queue + work, lighter than feature-implementation)

Schema for child work items under a feature container. Lighter queue gate (task scope instead of full specification). Review is opt-in here, not a base note — apply the `needs-task-review` trait per-item when a task needs task-scoped review (see Traits Example below). `session-tracking` and `delegation-metadata` come from `default_traits: [delegated, session-tracked]`, not an inline base note.

```yaml
  feature-task:
    lifecycle: auto
    default_traits: [delegated, session-tracked]
    notes:
      - key: task-scope
        role: queue
        required: true
        description: "What to build — target files, acceptance criteria, constraints."
        guidance: "Define the narrow scope. Include: what to build, target files, acceptance criteria, constraints."
      - key: implementation-notes
        role: work
        required: true
        description: "Context handoff — deviations, surprises, decisions affecting dependent work."
        guidance: "A delta record for the next reader, not a change log: the diff, git log and CI already hold what changed, where, and whether tests pass. Sections, each omitted when empty: `Deviations:` where the code departs from task-scope and why (a conflict handed to a decision goes under `## Deviations requested`); `Decisions:` choices the plan did not make, each with the rejected option in one clause; `Not done:` scope left out or verification not run, each with the reason; `Gotchas:` what a reader of the diff would misread (an ordering constraint, a seam added for tests, a shared helper the change now leans on). Never: per-file narration of the change, commit lists beyond one `Commits: <sha or range>` line, acceptance criteria restated as met, test counts. When nothing applies, the whole body is the one line `No deviations; nothing a reader of the diff would miss.` and that satisfies the gate. In a fix cycle (-a<n> seat), rewrite this note in full to describe the current state; replace superseded text rather than appending an amendment section, and keep history to a final 'Amendments:' list with one line per A<n> (what changed, commit SHA). Target ~300-1200 characters; the 3000 maxLength is a backstop, not a goal."
```

## `bug-fix` (queue + work + review)

Root cause analysis before code, verification after.

```yaml
  bug-fix:
    lifecycle: auto
    default_traits: [delegated, session-tracked, needs-test-author]
    notes:
      - key: diagnosis
        role: queue
        required: true
        description: "Reproduction, root cause, and fix approach."
        guidance: "This note must cover: reproduction steps, root cause, fix approach with alternatives, blast radius, and test strategy."
      - key: implementation-notes
        role: work
        required: true
        description: "Delta record - deviations from the diagnosis, root-cause match, defect-class sites left."
        guidance: "A delta record for the next reader, not a change log: the diff, git log and CI already hold what changed, where, and whether tests pass. Sections, each omitted when empty: `Deviations:` where the code departs from the diagnosis and why (a conflict handed to a decision goes under `## Deviations requested`); `Decisions:` choices the plan did not make, each with the rejected option in one clause, and whether the root cause matched the diagnosis (if not, what it was); `Not done:` scope left out or verification not run, each with the reason, and every defect-class site from the diagnosis that was left, with why; `Gotchas:` what a reader of the diff would misread (an ordering constraint, a seam added for tests, a shared helper the change now leans on). Never: per-file narration of the change, commit lists beyond one `Commits: <sha or range>` line, acceptance criteria restated as met, test counts. When nothing applies, the whole body is the one line `No deviations; nothing a reader of the diff would miss.` and that satisfies the gate. In a fix cycle (-a<n> seat), rewrite this note in full to describe the current state; replace superseded text rather than appending an amendment section, and keep history to a final 'Amendments:' list with one line per A<n> (what changed, commit SHA). Target ~300-1200 characters; the 3000 maxLength is a backstop, not a goal."
      - key: review-checklist
        role: review
        required: true
        description: "Quality gate — fix alignment, regression coverage."
        guidance: "Verify: (1) fix addresses root cause, (2) regression test exists, (3) edge cases covered. Tag each finding spec or standards, then close with one verdict line per axis: `Spec: Pass | Pass with observations | Fail` and `Standards: Pass | Pass with observations | Fail`."
```

`session-tracking` comes from the `session-tracked` default trait, not an inline base note (same pattern as `feature-implementation` and `feature-task` above).

**Who writes the regression test.** Two choices. A separate test author: `needs-test-author` adds a `test-plan` before work starts, a `test-manifest` at work and a `test-independence-audit` at review (see the Traits Example below), and a seat of its own only when the trait declares a `test-author` seat (`config-format.md`, Seats, Declaration form). That seat makes the schema seat-aware, so declare its planner, implementer and reviewer seats too and give every note a `seat`, as that Declaration form does. With the seat, the trait buys tests written apart from the fix, at the cost of a seat and three notes per bug; without it, the implementer fills all three notes. Or the implementer, test first: drop the trait from `default_traits`, and the implementer writes the failing test before the fix (`task-orchestrator:implementation-standards`, "On a bug fix, reproduce it in a test first"). Without a test-author seat the implementer owns the test files its planner names, new or existing, in a seat-aware schema as in a seat-less one. To record the red and green runs, or have review check them, add that to the `implementation-notes` and `review-checklist` guidance.

## Seats: the recommended lists

A seat's `skills` and `rules` lists and its `model` and `effort` state everything the seat is bound to and runs at; a seat that declares no list is bound to nothing, and the run planner refuses a run seat without a model or an effort. These are the plugin's recommended lists, to copy into a seat-aware schema such as `bug-fix` (the setup templates write the same lists). Fill each `<class model>` and `<class effort>` with the values of that class in `task-orchestrator:model-effort`; nothing fills them in for you:

```yaml
  bug-fix:
    seats:
      - { name: planner,     phase: queue, model: <planning model>, effort: <planning effort>,
          skills: [task-orchestrator:planning-standards, task-orchestrator:designing-modules],
          rules: [planning-sweeps, review-cited-claims, seat-conduct] }
      - { name: implementer, phase: work, enters: true, model: <implementation model>, effort: <implementation effort>,
          skills: [task-orchestrator:implementation-standards],
          rules: [closure-notes, commit-message, seat-conduct] }
      - { name: reviewer,    phase: review, model: <review model>, effort: <review effort>,
          skills: [task-orchestrator:review-method],
          rules: [review-scoping, review-cited-claims, seat-conduct] }

  feature-implementation:
    seats:
      - { name: reviewer,    phase: review, model: <review model>, effort: <review effort>,
          skills: [task-orchestrator:review-method, task-orchestrator:feature-review],
          rules: [review-scoping, review-cited-claims, seat-conduct] }

  feature-task:
    seats:
      - { name: implementer, phase: work, enters: true, model: <implementation model>, effort: <implementation effort>,
          skills: [task-orchestrator:implementation-standards, task-orchestrator:self-review],
          rules: [closure-notes, commit-message, seat-conduct] }

traits:
  needs-test-author:
    seats:
      - { name: test-author, phase: work, after: [implementer], reads_exclude: [implementation-notes],
          model: <test-authoring model>, effort: <test-authoring effort>,
          skills: [task-orchestrator:test-authoring], rules: [commit-message, seat-conduct] }

orchestrator:
  rules: [orchestration-discipline, closure-notes, feature-closure]
```

A story that one agent builds, tests and checks binds `task-orchestrator:self-review` on its implementer, as `feature-task` does here; its parent's reviewer binds `task-orchestrator:feature-review` beside the review method, for the one review of the stories' merged result. A type with a reviewer of its own, such as `bug-fix`, leaves self-review out of its recommended list; a project may add it.

Declaring seats makes the schema seat-aware: give every required note a `seat` (the base notes and the trait notes alike, `seat: orchestrator` for the orchestrator's records), or the run planner excludes the item for an unowned required note. A type that declares no seats is worked by the orchestrator inline and never planned into a run (`no declared seats`). The test author is an independent author because the trait's `test-manifest` note declares `independent_of: [implementer]` with `seat: test-author`, not because of its name.

## `container` (manual lifecycle, gate-free)

Schema for root-level category containers (Features, Bugs, Tech Debt). No required notes — containers advance freely. The `manual` lifecycle prevents auto-cascade from terminating containers when children complete.

```yaml
  container:
    lifecycle: manual
    notes:
      - key: container-summary
        role: queue
        required: false
        description: "Optional high-level description of what this container organizes."
        guidance: "Brief description of the container's purpose and scope."
```

Set `type: container` on root containers so they match this schema instead of `default`.

## `agent-observation` — process-global schema (global floor, not per-project)

Unlike the schemas above, this one is **not** defined in a project's own `.taskorchestrator/config.yaml`. It's delivered by the shared server's **global** config (`deploy/global-config/.taskorchestrator/config.yaml`), which carries only process/self-improvement schemas — `agent-observation`, `session-retrospective`, `improvement-proposal`, `retrospective-trend`, and `container` — plus `project`, the type `/task-orchestrator:init` creates anchor roots with, so every project sharing the server gets them for free without redeclaring them. See "Global vs Per-Project Config" in `config-format.md`. `agent-observation` items are always standalone depth-0 roots, never children of a container.

```yaml
  agent-observation:
    lifecycle: auto
    notes:
      - key: observation-detail
        role: queue
        required: true
        description: "Expected vs actual behavior and suggested improvement."
        guidance: "Describe what you observed. State what you expected instead. Suggest a concrete improvement. Tag the observation type: optimization, friction, bug, or missing-capability."
      - key: resolution
        role: work
        required: false
        description: "Outcome when the observation is addressed — what was done, or why it was rejected."
        guidance: "Record the disposition: fixed, rejected, or superseded. Optional — lets retrospectives calibrate which observation types convert to real fixes."
```

## Traits Example

Traits add composable note requirements per-item. Define them under the `traits:` top-level key:

```yaml
traits:
  needs-migration-review:
    notes:
      - key: migration-assessment
        role: queue
        required: true
        description: "SQLite migration strategy — table recreation, data migration, rollback."
        guidance: "Document schema changes, SQLite constraints, data migration strategy, Flyway migration details."

  needs-api-compat-review:
    notes:
      - key: api-compatibility
        role: review
        required: true
        description: "Compatibility assessment for API changes — the MCP tool surface (dynamically re-discovered) and the REST surface (hardcoded clients) have different compatibility models."
        guidance: "Assess by surface. **MCP tools:** clients re-read the tools/list schema each session, so parameter renames/additions are NOT breaking - verify instead that each changed param's schema key and its read site stay in sync, and that all first-party callers (skills, hooks and their injected context, memory, api-reference.md) update in lockstep; a pure rename needn't keep the old name working. **REST API:** clients hardcode field/param names, so compatibility matters - keep response shapes additive, and renames/removals need a migration path or version bump."

  needs-plugin-update:
    notes:
      - key: plugin-impact
        role: review
        required: true
        description: "Assessment of plugin skill and hook changes needed after a behavior change."
        guidance: "Identify which skills reference the changed behavior, which hooks inject affected context, and whether config-format docs, the orchestration-context hook text or the orchestrate skill need updating. List specific files/sections. Plugin content is cached — note the cache refresh and session restart the change needs."

  needs-security-review:
    notes:
      - key: security-assessment
        role: review
        required: true
        description: "Security review of auth, data handling, and access control."
        skill: "security-review"
        skill_mode: method-on-diff
        guidance: "Record the findings and verdict in this note. Evaluate input validation, injection risks, access control, data handling. Flag OWASP Top 10 concerns."

  needs-perf-review:
    notes:
      - key: performance-baseline
        role: queue
        required: false
        description: "Performance impact assessment and measurement plan."
        guidance: "Document affected hot paths, expected impact (new queries, parsing, file I/O), any O(n) risk where n could be large, and a measurement plan. Optional — use when the change touches known hot paths."

  delegated:
    notes:
      - key: delegation-metadata
        role: work
        required: false
        seat: orchestrator
        description: "Model, isolation, rationale, and outcome for a delegated dispatch (orchestrator-filled)."
        guidance: "Filled by the orchestrator AFTER a subagent returns (the subagent doesn't know which model it ran on). Record model (haiku/sonnet/opus), isolation (inline or worktree:<path>), a one-line rationale, and a one-line outcome. Optional — feeds /session-retrospective delegation-alignment scoring; absent is tolerated."

  session-tracked:
    notes:
      - key: session-tracking
        role: work
        required: true
        description: "Session context — what was done, how it went, and anything the retrospective should know."
        guidance: "Closure record for the retrospective: only what the diff, git log and CI do not already hold. Lines, in this order: `Outcome: success | partial | failure` (on an item with a review phase write `Outcome: implemented, review pending` and end the body with `Review: pending - verdict in <review-note key>`; `success` is reserved for items with no review phase); `Commits: <sha or range>` (one line; never a file list, the commits name their files); `Verified: <command> green at <sha> | not run (<why>)` (one line; never test counts, CI holds them); `Deviations: <what differed from the plan and why> | none`; `Friction: <type: description>, ... | none` (tool errors, round-trips, workarounds, API confusion; a server or plugin defect as `defect: <tool>, <op>, <code>, <message>`); `Observations: <process signal worth a trend>` (omit when none); `Follow-ups: see orchestrator-confirmation` (never per-finding dispositions here). Lines the run tooling adds (`run-wave:` pointer fallback, `**Live-owed**:`) stay as they are. A clean item is five short lines. Target ~300-800 characters; the 2000 maxLength is a backstop, not a goal."

  needs-task-review:
    notes:
      - key: review-checklist
        role: review
        required: true
        description: "Task-level quality gate — scope alignment and test coverage."
        guidance: "Verify: (1) what was built matches the task-scope note - flag scope creep or missed acceptance criteria, (2) tests cover the stated acceptance criteria and aren't strawman tests, (3) no unintended side effects on files outside the task scope. Tag each finding spec or standards, then close with one verdict line per axis: `Spec: Pass | Pass with observations | Fail` and `Standards: Pass | Pass with observations | Fail`."

  needs-test-author:
    notes:
      - key: test-plan
        role: queue
        required: true
        description: "Numbered scenarios with frozen oracles, written before implementation starts."
        skill: "task-orchestrator:test-authoring"
        maxLength: 3000
        guidance: "Numbered scenarios (S1...) derived from acceptance criteria, each with input, expected result, and oracle source (spec clause / algorithm / external reference — never 'what the code returns'). Include an adversarial probe list, the public signature contract tests will compile against, and a separation declaration. Queue placement freezes the oracle by gate before implementation exists."
      - key: test-manifest
        role: work
        required: true
        description: "Test-author's record of files, SHA range, and scenario coverage."
        maxLength: 3000
        guidance: "Filled by the test author: actor id, test file paths, commit SHA range; S-id-to-test coverage mapping; probes executed with results; forbidden-pattern declaration (assumeTrue/@Disabled/escapes with justification); arbitration record; any implementer edits to test files with rationale."
      - key: test-independence-audit
        role: review
        required: true
        description: "Reviewer attestation that test authorship was independent of implementation."
        maxLength: 1500
        guidance: "Attest that separation held (test files first appear in the author's SHA range; the author's and the implementer's principals or seats differ, or temporal-only is declared), spot-check the coverage mapping, trace one oracle to its source, confirm probes were run. Verdict: independent | independent-degraded (temporal-only) | not-independent (blocking)."
```

Apply traits at item creation, with a `traits` array on the create:

```to-call
{"tool": "items_write", "op": "create", "args": {"title": "<title>", "type": "feature-task", "traits": ["needs-migration-review"]}}
```

or via schema-level `default_traits`. Most schemas in this project apply `session-tracked` (and often `delegated`) via `default_traits` rather than per-item, since nearly every item needs session tracking for `/session-retrospective`; `needs-task-review` is the opt-in trait that layers a review phase onto `feature-task`.

## Bring your own skill

A project can bind an engineering skill of its own, beside or instead of the plugin's recommended ones. The skill is an ordinary project skill: a `.claude/skills/<name>/SKILL.md` file that holds craft only. This example uses a hypothetical `ledger-standards` skill, from a project that handles money:

```markdown
---
name: ledger-standards
description: "How to write code that handles money: amounts, rounding and audit entries."
---

# Ledger Standards

- Hold an amount as an integer count of the currency's minor unit, never as a floating-point number.
- Round once, where an amount is shown or stored, and name the rounding mode.
- Every change to a balance writes an entry that says what changed, by how much and why.
```

**On a seat.** A seat entry's `skills` list names the skills that seat invokes:

```yaml
work_item_schemas:
  feature-task:
    seats:
      - { name: planner,     phase: queue, model: <planning model>, effort: <planning effort>,
          skills: [task-orchestrator:planning-standards, task-orchestrator:designing-modules] }
      - { name: implementer, phase: work, enters: true, model: <implementation model>, effort: <implementation effort>,
          skills: [task-orchestrator:implementation-standards, ledger-standards] }
      - { name: reviewer,    phase: review, model: <review model>, effort: <review effort>,
          skills: [task-orchestrator:review-method] }
```

The list is the seat's whole binding: a recommended skill stays only by being listed, as the implementer entry keeps `task-orchestrator:implementation-standards` beside `ledger-standards`, and a seat with no `skills` list invokes none. The plugin reads the list only when the server lists the `seatSkills` feature. Declaring `seats:` also makes the server enforce seats for run members (see "Seats" in `config-format.md`).

**On a note.** A note's `skill:` binds the skill to whoever fills that note, here a review note added by a trait:

```yaml
traits:
  needs-ledger-review:
    notes:
      - key: ledger-review
        role: review
        required: true
        description: "Review of the change's money handling."
        skill: "ledger-standards"
```

A project skill is named bare; a plugin skill is qualified with the plugin's name, as `task-orchestrator:test-authoring` is on the `test-plan` note above (see "`skill` - exact-name rule" in `config-format.md`).

## Resources Example — trait `resources:` + registry

Traits can also declare shared-resource requirements enforced as a gate at WORK entry (see
"Resources (Trait Dimension)" in `config-format.md` for the full merge/precedence rules). This
example locks a shared staging database for the duration of a deploy task's work phase, while
recording (but not locking) a deploy credential for audit purposes:

```yaml
traits:
  needs-staging-deploy:
    notes:
      - key: deploy-plan
        role: queue
        required: true
        description: "What gets deployed and the rollback plan."
        guidance: "State the target environment, the change being deployed, and how to roll back if it fails."
    resources:
      - key: staging-db           # exclusive (default) — only one deploy task holds this at a time
        mode: exclusive
      - key: deploy-credential    # advisory — recorded in consumedCredentials, never locks
        mode: advisory

```

The `resources:` registry lives in the server file, not in the project config; register every
trait resource key there, advisory ones included:

```yaml
# server file
resources:
  staging-db:
    description: "Shared staging database — exclusive during deploy verification"
    defaultTtlSeconds: 3600
    maxHolders: 1
  deploy-credential:
    description: "Deploy credential; advisory, audit trail only"
```

Apply `needs-staging-deploy` on a **leaf task type** (e.g. `deploy-task`), never on a feature
container — a container commonly sits in WORK for the whole duration of its child tree, which would
lock `staging-db` far longer than any single deploy actually needs it (see the leaf-task-types-only
rule in `config-format.md`). A second item entering WORK while `staging-db` is held gets a transient
`resource_unavailable` rejection with a retry hint — not a gate-style "write more notes" error.
