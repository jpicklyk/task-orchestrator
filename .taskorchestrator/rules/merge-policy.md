# merge-policy

This project arms the merge once the item's own gates are met.

1. **Arm after review.** Once review has passed (or the orchestrator's own check, where no reviewer
   ran) and CI is recorded in `merge-readiness`, arm auto-merge and enable auto-fix on the pull
   request.
2. **Nothing early.** Arm nothing on a draft or before review.
3. **Disarm on a new review.** When a new review starts, disarm auto-merge first.
4. **Ask once.** When auto mode blocks the auto-fix call, ask the user once and record the answer.

## claude:

- Arm: `gh pr merge <n> --squash --auto`, or `--merge --auto` for a branch whose commits all carry
  an item tag.
- Disarm: `gh pr merge <n> --disable-auto`.
- Auto-fix: the host's `mcp__ccd_pr__set_monitor` with `auto_fix` true and the pull request's url
  (bind the pull request first with `mcp__ccd_pr__bind_pr`); no `gh` command enables it.
