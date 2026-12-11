# pull-request

A story's pull request is written, drafted and made ready at three gated moments.

1. **Body first.** The implementer writes the body into the item's `pull-request` note, with the
   `task-orchestrator-engineering:writing-pull-requests` skill loaded, before anything is opened.
2. **Draft.** The orchestrator pushes the branch and opens the pull request as a draft from that
   body, then records it in `pr-draft`. One pull request belongs to one story, never to a feature.
3. **Added lines.** After Merge danger the body carries `## Review` (the verdict), `## Docs`
   (every changed doc path, recomputed after any merge round) and
   `Changelog: <the fragment's bullet text, or none (<why>)>`.
4. **Ready.** The orchestrator marks the pull request ready only after `merge-readiness` holds the
   review verdict (or `orchestrator check` where no reviewer ran) and CI as a command and a sha.
5. **Recorded claims.** Each note states what was run and the sha it was run at, never an expected
   result.

## claude:

- Open the draft: `gh pr create --draft --base main --title "<type>(<scope>): <subject>" --body-file <file>`.
- Mark ready: `gh pr ready <n>`.
- List changed docs: `git diff --name-only origin/main...HEAD`.
- Read the state: `gh pr view <n> --json isDraft,headRefOid`.
