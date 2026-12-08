# Plugin skills

Every skill folder here is flat, because Claude Code discovers a plugin skill only at `skills/<name>/SKILL.md`. This index groups them by class. The class decides the frontmatter: an entry skill or expert override is typed by the user, a mechanics or engineering skill is model-only (`user-invocable: false`). Where each class's text belongs: [0018](https://github.com/jpicklyk/task-orchestrator/blob/main/design/decisions/0018-content-placement.md); the entry skills and their fates: [entry-skills.html](https://github.com/jpicklyk/task-orchestrator/blob/main/design/entry-skills.html). `scripts/tests/skills-index.test.mjs` fails when a skill folder is missing here or sits in two groups.

## Entry skills

A typed way in for the user.

- `accept`
- `director`
- `run-audit`
- `work-summary`
- `quick-start`
- `init`
- `manage-schemas`
- `review-proposals`
- `review-retrospectives`

## Expert overrides

Callable by the user or the model, but not the usual way in.

- `run-wave`
- `ralph`
- `configure-server`
- `adopt-project-scope`
- `auditing-codebase`
- `auditing-documentation`

## Mechanics skills

How Task Orchestrator works: tools, phases, gates, runs, seats and dispatch. Model-only.

- `orchestrate`
- `model-effort`
- `schema-workflow`
- `status-progression`
- `dependency-manager`
- `batch-complete`
- `post-merge-cleanup`
- `create-item`
- `pre-plan-workflow`
- `post-plan-workflow`
- `session-retrospective`

## Engineering skills

Generic engineering method a seat or note binds; a project may replace it. Model-only.

- `planning-standards`
- `decomposing-work`
- `designing-modules`
- `implementation-standards`
- `self-review`
- `test-authoring`
- `review-method`
- `feature-review`
- `writing-documentation`
- `defining-project-terms`

## Shared files

`_shared/` holds text two or more skills read; it is not a skill. `_generated/` holds the generated call shapes; never edit it by hand.
