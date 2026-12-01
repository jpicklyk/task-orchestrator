# protocol.commit

A shared feature worktree has ONE index shared by every agent working the wave. Staging into that
index and committing broadly commits whatever anyone else has staged in flight, not just your own
work. This rule is how a writing seat commits.

1. **Stage only your own paths.** Add only the files your dispatch assigns you -- never a blanket
   stage of everything changed in the worktree.
2. **Commit by path, never bare.** Commit restricted to exactly the paths you staged. A bare,
   unscoped commit is never safe in a shared worktree -- it is the one commit form to avoid
   entirely. The message parts (subject, rationale, attribution trailer) come from the commit
   message rule; the subject carries the item's `[<short-id>]` tag, and the message carries the
   seat trailer below in its trailer block.
3. **Verify immediately after committing** that the commit's file list is exactly your owned files
   and nothing else. If it is not, undo the commit (keeping the changes), re-stage only your paths,
   and re-commit scoped to them.
4. **A path-scoped commit still includes everything currently in an owned file**, not just the
   hunks you changed -- if a formatter ran across the file, review the file's full diff before
   committing so you don't carry someone else's edit into your commit.
5. **There is no equivalent safety net for staging itself.** Scoping by path at every step is the
   entire mechanism that keeps a shared worktree safe -- there is nothing else protecting you from
   committing another agent's in-flight work.
6. **Commit promptly, revert narrowly.** Commit each owned path as soon as its edit is done, with the
   path-scoped form. Revert only your own paths; never a whole-tree checkout, reset, stash, or a
   formatter or revert pass over files another seat may be editing.
7. **Stay inside the task's limits.** A delegated seat makes no version bump, no edit to shared
   configuration and no edit to CI files unless its task names that file. Commit before returning;
   the orchestrator merges the branch.

## Seat trailer

Verification reads one line of the commit message that names your seat, alone on its line, in the
message's trailer block (the last paragraph, beside any other trailer). Use the first form; a fix-cycle seat uses the second,
with its attempt number:

```
Seat: <seat>
Seat: <seat>-a<n>
```

## claude:

- `git -C <worktree> add <owned paths>`, then
  `git -C <worktree> commit --only -m "<subject> [<short-uuid>]" <the remaining message parts your style rules give, each a separate -m> --trailer "Seat: <seat>" -- <owned paths>`.
  `--trailer` (git 2.32 or later) puts the `Seat:` line into the message's trailer block, beside any other trailer.
  `--only` is the safe form; never a bare `git commit`.
- Verify with `git -C <worktree> show --stat HEAD` -- it must list exactly your owned files.
- On mismatch: `git -C <worktree> reset --soft HEAD~1`, re-stage your paths, re-commit with
  `--only`.
- Read `git -C <worktree> diff -- <owned paths>` before committing if a formatter (e.g. a lint
  auto-fix task) has run, since `--only` scopes by path, not by hunk.
- `git -C <worktree> checkout -- <owned paths>` is the only revert form; never a whole-tree
  checkout, reset or stash.
