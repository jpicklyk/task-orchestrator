---
name: writing-pull-requests
description: "Gives a pull request body one shape: the work item it delivers, a summary with the smallest view that makes the change clear, before and after evidence, and what merging it risks. Use whenever a pull request is about to be opened, edited or marked ready: before any gh pr create (also with --fill or --body, which still need a written body), gh pr edit or gh pr ready, on a request to push and open a PR, open a draft, or ship it, and whenever a description is written or rewritten. Load it even when the request only says to push and create the pull request, because the body is written at that moment."
user-invocable: false
---

# Writing Pull Requests

A reviewer decides from the body what to look at first and how careful to be. Write for that reader: no preamble, short prose, and nothing the diff or the commit list already shows.

Where the project documents its own pull request template or conventions, they take precedence: keep their sections and fill them by these rules.

## Template

```markdown
**Work item:** <id> <title>

## Summary

<what changed and why, in a few sentences, with a view where one helps>

## Evidence

- **Before:** <what failed, was missing or looked wrong>
- **After:** <what shows it works now>

## Merge danger

**Door:** <one-way or two-way> <why, when one-way>

**Blast radius:** <what the change can reach, and what could break there>
```

## Filling it in

- Leave the work item out for untracked work; never invent an id. A pull request carrying several items names the parent first, then each item on its own line.
- A one-line fix needs no view. Otherwise pick the smallest one that beats a sentence.
- Report only what was run. List a criterion with no evidence as unverified.
- A one-way door cannot be undone by reverting the merge: deleted data, a migration, a published interface.

## Waiting on it

To wait for checks or a merge, prefer `gh event listen --resource <pull request url> --event com.github.pull_request.<type>.v1 --timeout <duration>` (types `check_suite.status.changed`, `head.changed`, `merge_conflict`, `review.submitted`, `state.changed`) over polling. It exits after one event (status 8 is the timeout) and replays nothing: read the pull request once after `Listening for events.` appears, and again after every event. Commit statuses and comments send no event: poll for those, and when the command or the account does not support events.
