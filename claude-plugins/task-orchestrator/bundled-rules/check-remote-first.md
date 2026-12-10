# check-remote-first

Before sizing or planning work, find out whether the remote already has it.

1. **Check the remote first.** Fetch the remote, then search its default branch (its log and tree,
   by the item's subject) for work that already does what was asked. When it is there, stop and
   report the commit. When it is not, make your first line `remote head <sha>: work not merged`, in
   your note or your report. When the fetch fails, say so and compare against the remote-tracking
   ref you hold, naming its sha; with no remote, say so and skip the check.

## claude:

- A director has a background agent run the fetch and the search and return the fetched head and
  the result.
