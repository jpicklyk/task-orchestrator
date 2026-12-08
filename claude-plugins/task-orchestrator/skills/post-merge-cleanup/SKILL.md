---
name: post-merge-cleanup
description: "Removes what a shipped run made (its worktrees, their local and remote branches, its recovery refs) once that work is in the merge. Used only as the skill a declared post-merge run step names; not for closing, cancelling or tidying work items."
user-invocable: false
---

# Post-merge cleanup

The procedure of a post-merge run step. The script decides what may go and deletes it; you give it the facts it cannot read and report what it did. Remove nothing yourself, and never delete what it left.

## 1. Check the inputs

The step's inputs carry `sha` (the merged commit) and `shipped` (what the run made). Without both there is no run record: answer `not-run` and say so in `reason`. Never work out what to remove from the repository instead.

## 2. Read the other runs

Another run may still be using a worktree or branch. With no token, list the runs of `shipped.rootId` that are `open`, then those that are `paused`, following `page.next` with `cursor`:

```to-call
{"tool": "runs_read", "select": "list", "args": {"rootId": "9c1e44a2", "status": "open"}}
```

For each run, read its members:

```to-call
{"tool": "runs_read", "select": "frontier", "args": {"runId": "5f0a7b13"}}
```

Write a runs file `{"runs": [{"runId", "worktree", "branch", "members"}]}`: `worktree` and `branch` from the run's `hints` (null when absent), `members` the item ids in the frontier's `ready`, `inFlight` and `waiting` lists.

When `shipped.mode` is `shared` and `shipped.scopeId` is set, add `"scopeRole"`, the `role` of that item:

```to-call
{"tool": "items_read", "select": "get", "args": {"itemId": "4b7d0e19"}}
```

A read that fails means the step failed: answer `failed`. Never write an empty list for runs you could not read.

## 3. Run the script

Write the step's inputs, as given, to an inputs file. Keep both files outside the repository. Resolve the plugin root from `${CLAUDE_PLUGIN_ROOT}` and confirm that literal did not survive into the command. Run from where you are, not from inside a worktree being removed:

```
node "<plugin root>/scripts/post-merge-cleanup.mjs" --inputs <inputs file> --runs <runs file>
```

It prints `{removed, left: [{thing, reason}], absent, deletedIgnored}`. It deletes a thing only when its work is in the merged commit, never with force. A worktree with an uncommitted or untracked change, an edited assume-unchanged or skip-worktree file included, is left, as is one holding another worktree, an ignored repository, or a link that leads to a directory outside it or fails to resolve for a reason other than a missing target. Ignored files are deleted with their worktree and listed in `deletedIgnored`. A shared worktree stays while its feature item (`shipped.scopeId`) is not terminal. Running it again is safe.

## 4. Answer

- Exit 0: `done`, also when things were left. Put every `left` entry in `reason` and in your report, so a person can finish them, and every `deletedIgnored` entry too, so a person knows what went.
- Exit 1 or 2: `failed`, with the script's message.

The step's meters line goes on the closure record (the note with `purpose: closure-record`) of `shipped.scopeId`, or of the first item `shipped.worktrees` lists when there is no scope item.
