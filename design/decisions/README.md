# Decision records

One short record per architectural decision, so a later reader does not undo a choice without its reasoning. The format and the test for when a decision earns a record come from the plugin's [decision-records reference](../../claude-plugins/task-orchestrator-engineering/skills/defining-project-terms/references/decision-records.md): record a choice when a reader without the reasoning would likely undo it.

## Rules

- A record is edited in place until a release ships it, so each decision reads in one place; an in-place change adds a dated "Amended" line under the record's header saying what changed and why. After a release ships it, a later decision supersedes it: the old record is marked `Superseded by NNNN` and both link to each other.
- Work that would conflict with an accepted record is raised with the owner first, not decided silently.
- A pure term decision belongs in a [GLOSSARY.md](../../GLOSSARY.md) entry. A record is needed only when the reason does not fit there.
- Design documents in [design/](../README.md) describe current intent and link here for the why. They do not restate a decision.
- Each record names its source: the PR, item or design document where it was decided. Where the server holds a decision record for the same choice, cite its id.

## Format

File `NNNN-short-title.md`, numbered in order. Fields: **Status** (Accepted, Superseded by NNNN, Withdrawn by NNNN for a record withdrawn before any release shipped it, or Proposed), **Date**, **Source**, then **Decision** (one or two sentences), **Context** (the force behind it), **Alternatives rejected**, **Consequences**, and **Reopen when** if there is a known trigger.

## Index

| # | Decision | Status | Date |
|---|---|---|---|
| [0001](0001-two-session-layers.md) | Two session layers: the orchestrator drives, the director decides; "coordinator" is retired; the rules across the layers | Accepted, amended 2026-12-09 | 2026-11-23 |
| [0002](0002-director-on-orchestrator-tools.md) | The director uses the orchestrator's tools, with decision ops on a second connection until 0003 lands; the guard hook alone enforces altitude | Accepted, amended 2026-12-09 | 2026-11-23 |
| [0003](0003-role-neutral-decisions-surface.md) | Decisions get a role-neutral tool surface; authority comes from class and credential | Accepted | 2026-11-23 |
| [0004](0004-next-means-startable.md) | `next` returns an item a build seat can start now | Accepted, amended 2026-11-26 | 2026-11-23 |
| [0005](0005-renames-with-deprecated-aliases.md) | Renames use canonical names now, with deprecated aliases removed in 5.0 | Accepted, amended 2026-12-09 | 2026-11-23 |
| [0006](0006-method-words-are-schema-vocabulary.md) | Method words (epic, story, charter, increment) are schema vocabulary, not tool concepts | Accepted | 2026-11-24 |
| [0007](0007-certainty-is-judgement.md) | The certainty dial is judgement held in conversation, not config | Accepted | 2026-11-24 |
| [0008](0008-acceptance-is-a-server-gate.md) | Acceptance becomes a server gate; plan approval is a conditional grant | Accepted, amended 2026-11-26 | 2026-11-24 |
| [0009](0009-setup-applies-tested-templates.md) | Setup applies one pre-built, tested template from a reference library | Accepted, amended 2026-12-08 | 2026-11-24 |
| [0010](0010-two-domains.md) | Two domains: software development and keeping a knowledge base | Accepted | 2026-11-24 |
| [0011](0011-no-sync-with-outside-tools.md) | No synchronisation with outside tools | Accepted | 2026-11-24 |
| [0012](0012-acceptance-gate-note-form.md) | The acceptance gate is a note satisfied by an answered decision | Accepted, amended 2026-11-26 | 2026-11-24 |
| [0013](0013-sibling-rank.md) | Sibling rank orders `next` among items of equal priority | Accepted, amended 2026-11-26 | 2026-11-24 |
| [0014](0014-director-reads-skills-runs-plugin-scripts.md) | The director reads skill and plugin files and runs a plugin's scripts (amends 0002) | Accepted, amended 2026-11-26 | 2026-11-26 |
| [0015](0015-note-purpose.md) | The note purpose field and its values; acceptance evidence lives on the decision | Accepted | 2026-11-26 |
| [0016](0016-seat-capability-and-orchestrator-notes.md) | Seats declare `writes`; the protocol rule is chosen from `enters` and `writes`; `kind` retired by 0024; the orchestrator is never a seat (orchestrator notes) | Accepted, amended 2026-12-01 | 2026-11-26 |
| [0017](0017-orchestrator-binding.md) | The orchestrator binding at config root and trait level | Accepted, amended 2026-11-30, 2026-12-01, 2026-12-11 | 2026-11-26 |
| [0018](0018-content-placement.md) | Content placement: the layers and concepts, binding, and the two rule classes | Accepted, amended 2026-11-30, 2026-12-01, 2026-12-02 | 2026-11-26 |
| [0019](0019-learn-reads-upstream-sources.md) | Learn reads Task Orchestrator's docs, glossary and design from GitHub at the installed version, plus the user's served schema and config; nothing is bundled | Accepted | 2026-11-26 |
| [0020](0020-one-owner-per-orchestration-concern.md) | One owner per orchestration concern: the run helper's `step` owns the run sequence, `protocol.orchestrator` the must-dos, the `orchestrator` agent type the background role; the R0-R3 measurement was dropped | Accepted, amended 2026-12-11 | 2026-11-30 |
| [0021](0021-parsed-formats.md) | Every format Task Orchestrator parses lives in a protocol rule (chosen by capability, by note purpose or by role in the run) or in a mechanics skill; a bound skill or rule never carries one | Accepted, amended 2026-12-01, 2026-12-02 | 2026-11-30 |
| [0022](0022-additive-binding-lists.md) | A seat's `skills:` and `rules:` lists and the orchestrator binding may add to the defaults instead of replacing them | Withdrawn by 0024 | 2026-11-30 |
| [0023](0023-test-ownership-follows-the-trait.md) | Test ownership follows the trait: blind where `needs-test-author` applies, the implementer's elsewhere; a planned new test file decides nothing by itself | Accepted, amended 2026-12-02 | 2026-12-01 |
| [0024](0024-seats-are-explicit.md) | Seats are explicit: each seat's lists and its agent, model and effort are declared on it; no defaults by seat name, no add form, no seat-name lists in the hooks, the independent author recognised by its note's `independent_of`, not by the name `test-author`; core skills preloaded by the agent type, method skills bound by the seat and held by the skill gate; every type that runs agents in a run declares its seats; fields inherit whole across the server and root layers (amends 0016, 0017, 0018, 0021; withdraws 0022) | Accepted, amended 2026-12-02 | 2026-12-01 |
| [0025](0025-feature-review-and-self-reviewed-stories.md) | One independent review per feature, by the feature type's declared reviewer seat and held by the review phase; stories are built, tested and self-reviewed by their implementer, with `story-review`, `planned` and `needs-test-author` as opt-in traits (a review trait brings `story-review`, `needs-test-author` also `planned`); each Fail's ruling class is recorded; bug fixes and plugin changes take the story's shape, and a standalone one carries `story-review`, as does a `feature-task` with no parent feature sized above Direct | Accepted, amended 2026-12-02, 2026-12-08, 2026-12-13, 2026-12-23; superseded in part by 0030 | 2026-12-01 |
| [0026](0026-ship-is-a-composable-stage.md) | Ship is a fifth, composable stage of the loop (IDEAS): a run-level stage after acceptance or an armed merge, with declared steps before and after the merge, an opt-in ship record held by the note gate, and one retry then a decision on failure | Accepted | 2026-12-06 |
| [0027](0027-pull-request-lifecycle-rides-the-item-gates.md) | The pull request lifecycle rides the item gates: the implementer's skill-gated note holds the body for the draft, the orchestrator owns ready and merge, one pull request per story, opt-in per type, no server state | Accepted | 2026-12-10 |
| [0028](0028-portable-root-id.md) | A root `create` may name its own id, so a new database recreates the root a committed `project.rootId` records; an id an item holds or once held on that server is refused | Accepted | 2026-12-15 |
| [0029](0029-open-children-hold-every-finish.md) | On a gated type, open children hold every trigger that finishes the item, `start` as well as `complete`; `start` keeps closing items from the last phase (supersedes one clause of 0012) | Accepted | 2026-12-22 |
| [0030](0030-one-story-work-is-built-by-the-planning-session.md) | One-story work is built by the planning session on the feature; its independent review runs only when the change is risky, the builder fixes the findings in one pass and nothing is re-checked (supersedes parts of 0025) | Accepted | 2026-12-23 |
