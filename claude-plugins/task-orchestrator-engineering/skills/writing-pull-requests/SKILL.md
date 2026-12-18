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

## Work item

Name the item the change delivers by its id and title. A pull request carrying several items names the parent first, then each item on its own line. Leave the line out for untracked work; never invent an id.

## Summary

Add a view only when it makes the point faster than a sentence would, and pick the smallest one:

| The point is | View |
|---|---|
| logic or an algorithm | pseudocode |
| what calls what | a call tree |
| where files or responsibilities sit | a shallow file tree |
| how parts interact over time | a Mermaid sequence or flow diagram |
| a change to a shape that already exists | any of the above as a `diff` block |

Trim a view to the calls, files and states the point needs. A one-line fix needs none.

## Evidence

Show that the change works, with the strongest proof available:

1. A screenshot of each state, for a visual change.
2. Execution: the test that failed and now passes, named, or the command output before and after.
3. For a change with nothing to run (documentation, text), say what was checked.

Take the claims from the item's acceptance criteria and the checks from what was recorded as tested: each criterion the change meets has evidence, and one without it is listed as unverified. Report only what was run, never an expected result.

## Merge danger

A **two-way door** can be undone by reverting the merge. A **one-way door** cannot: a data migration, deleted data, a published interface or format that others will build on, a message already sent.

The **blast radius** names who and what the change can affect: callers, stored data, configuration, other platforms or screen sizes.

## Waiting on it

To wait for the pull request's checks, reviews, conflicts or merge, prefer a GitHub event stream over polling: `gh event listen --resource <pull request url> --event <types> --timeout <duration>` (gh 2.105.0 or later, on an account GitHub has enabled for event subscriptions). Event types are full names, `com.github.pull_request.<type>.v1`, with `<type>` one of `check_suite.status.changed`, `head.changed`, `merge_conflict`, `review.submitted`, `state.changed`. It exits after the first event; exit status 8 is the timeout. What makes it correct:

- Read the pull request's state once after `Listening for events.` appears on stderr: nothing is replayed, so a change made before the stream opened is not delivered.
- An event says that something changed, not what. Re-read the pull request, then decide.
- No event says all checks are done: each check suite sends its own, so re-read the checks after every one until none is pending.
- Commit statuses and conversation comments send no event. To wait on either, poll.

Poll (`gh pr checks <n> --watch --fail-fast`, `gh pr view`) when the command is missing, the account is not enabled (a 403 `Event subscriptions are not enabled for this account`) or the host is not github.com.

## Words

Use the project's own terms for the domain, from its glossary where it keeps one.
