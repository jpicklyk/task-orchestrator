# Plugin skills

Every skill folder here is flat, because Claude Code discovers a plugin skill only at `skills/<name>/SKILL.md`. This index groups them by class. The class decides the frontmatter: an entry skill is typed by the user, a mechanics skill is model-only (`user-invocable: false`), and an expert override is set apart by its own frontmatter, listed below. The engineering method skills are in the optional `task-orchestrator-engineering` plugin. Where each class's text belongs: [0018](https://github.com/jpicklyk/task-orchestrator/blob/main/design/decisions/0018-content-placement.md); the entry skills and their fates: [entry-skills.html](https://github.com/jpicklyk/task-orchestrator/blob/main/design/entry-skills.html). `scripts/tests/skills-index.test.mjs` fails when a skill folder is missing here or sits in two groups.

## Entry skills

A typed way in for the user.

- `start`
- `shape`
- `learn`
- `accept`
- `tune`
- `director`
- `audit`
- `work-summary`
- `quick-start`

`audit` loads only when typed: a plain request to audit does not load it.

## Expert overrides

Not the usual way in. Each carries its own frontmatter, not its class's.

- `ralph`
- `run-wave`
- `auditing-codebase`
- `auditing-documentation`

`ralph` is typed only (`disable-model-invocation: true`): a plain request to drain the queue does not load it. `auditing-codebase` and `auditing-documentation` are model-only (`user-invocable: false`): `audit` or a plain request to audit loads them. `run-wave` is model-only too (`user-invocable: false`): it is the orchestrator's execution skill, loaded by the orchestrator and by any session asked for a wave, and a user starts or resumes a wave by asking in words or through the director.

## Mechanics skills

How Task Orchestrator works: tools, phases, gates, runs, seats and dispatch. Model-only.

- `orchestrate`
- `model-effort`
- `schema-workflow`
- `breakdown`
- `status-progression`
- `dependency-manager`
- `batch-complete`
- `post-merge-cleanup`
- `init`
- `configure-server`
- `adopt-project-scope`
- `create-item`
- `manage-schemas`
- `review-proposals`
- `review-retrospectives`
- `pre-plan-workflow`
- `post-plan-workflow`
- `session-retrospective`
- `run-audit`

`run-audit` is read as a file by `audit` only, and `review-proposals` and `review-retrospectives` by `tune` only: they are neither typed nor loaded.

## Shared files

`_shared/` holds text two or more skills read; it is not a skill. `_generated/` holds the generated call shapes; never edit it by hand.
