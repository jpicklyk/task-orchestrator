# Upgrade Workflow

Bring a config that a setup template wrote up to the shipped template. Change only what the user chooses, and never remove a type, trait, note or key they added.

## 1. Find the hunks

Read `extensions.claude-code.template` (`name`, `version`, `variant`). The shipped template is the file in [templates/](templates/) for that `name` and `variant`: `software-delivery.yaml` (variant `base`), `software-delivery-engineering.yaml` (`engineering-skills`), `light-tracking.yaml` or `knowledge-base.yaml`.

**Dead skill names**, in every `skill`, `skills` and seat `skills` value: a `<plugin>:<skill>` name whose plugin has other skills available in this session while this one is not. A served rule key, or a name from a plugin that is not installed, is not dead. Offer to remove those names only, wherever they appear. A note left with no skill loses its `skill` key and any `skill_mode`; a seat's list may become `[]`.

**Template changes**, when the recorded version is lower than the shipped one and [the lists below](#what-each-version-changed) cover it: for each listed value, compare the file's decoded value.

| The file's value | Hunk |
|---|---|
| equals the old value | replace it with the shipped template's value |
| equals the shipped value, or its note or seat is absent | none |
| anything else | the user's own: keep it unless they choose the shipped value, shown beside it |

With no recorded template, or a version the list does not cover, show how the file differs from the shipped template and ask which differences to take; with no recorded template, ask which template first. Replace nothing unasked.

## 2. Ask and apply

Show the exact hunks and ask with `AskUserQuestion` which to apply. Apply only those, splicing into the existing text (see Write Back in [edit-workflow.md](edit-workflow.md#write-back)). When at least one is applied and a template is recorded with a lower version, also set `extensions.claude-code.template.version` to the shipped one: the only change to `extensions`, made even if other hunks were declined. When all are declined, write nothing. With no hunks at all and a lower recorded version, offer to raise the version alone.

Then run the SKILL.md Step 4 validate and push. Do not take the `repin` list from `affectedInFlight`: it compares note keys, roles, required flags and lifecycle, never seat skills or guidance. Offer to `repin` every item under the project root that is not terminal, leaving out the root itself (`items_read` `list` with `ancestorId`, one call for each of the roles `queue`, `work`, `review` and `blocked`, following `page.next`).

## What each version changed

Each list holds the values of the version before it; a file value equal to any of them is an old value. The new values are in the shipped template.

### Version 4

Old values of `software-delivery` version 3, both variants:

```yaml
feature.default_traits: [delegated, session-tracked, reviewed]
feature.feature-summary.guidance: "Start with the user's request in their own words, or a pointer to where it is kept: the review judges the result against it. Then the goal in two or three sentences, and what is out of scope. Each story's acceptance criteria are in its own acceptance-criteria note, not here."
feature.work-breakdown.guidance: "`Items:` one line per child: a label, its type and its scope in one line. `Edges:` one line per dependency, `A -> B: <reason>`, or `none`."
traits.reviewed.description: "Adds the review record: the findings register, the finding dispositions and the fix-cycle rulings."
traits.reviewed.applies_when: "name it in a type's default_traits."
traits.reviewed.notes.amendments.seat: planner
```

The reviewer seat moved from the `feature` type to the shipped `feature-review` trait with the same values: removing `feature.seats`, changing `feature.default_traits` and adding the trait are one hunk, applied whole or not at all. A `feature.seats` or `traits.reviewed` value the user changed is theirs: carry it to the new trait. `traits.reviewed` goes when nothing else names it. Before a `repin`, add `feature-review` to each open feature it applies to, or that feature loses its review.

### Version 3

Old values of `software-delivery` version 2.

```yaml
# variants base and engineering-skills
feature.feature-summary.guidance: "The goal in two or three sentences, and what is out of scope. Each story's acceptance criteria are in its own acceptance-criteria note, not here."
story.acceptance-criteria.guidance: "One numbered line per criterion, `AC n: <criterion>`, each an observable result that a test or a named command can show."
story.implementation-notes.description: "Tests per acceptance criterion, the self-review and what the diff does not show."
story.implementation-notes.guidance: "Open with three lines: `Tests:` one entry per acceptance criterion, `AC n -> <test>` or `AC n -> not tested: <why>`; `Self-review: <what it covered>`; `Verified: <command> green at <sha>`. Then only what the diff, git log and CI do not show: deviations, decisions the criteria left open, work not done, traps for the next reader."
bug.implementation-notes.guidance: "Open with `Red-first: <command> red at <sha>, <the failing test>`, run before the fix, then `Self-review: <what it covered>`. Then only what the diff, git log and CI do not show: where the fix departs from the diagnosis, decisions it left open, work not done."
# variant engineering-skills only
story.seats.implementer.skills: [task-orchestrator-engineering:implementation-standards, task-orchestrator-engineering:self-review]
bug.seats.implementer.skills: [task-orchestrator-engineering:implementation-standards, task-orchestrator-engineering:self-review]
```
