# 0029 Open children hold every trigger that finishes a gated item

**Status:** Accepted | **Date:** 2026-12-22 | **Source:** item `548fd64a`, owner ruling 2026-12-22. Supersedes one clause of [0012](0012-acceptance-gate-note-form.md), which named only `complete`.

## Decision

On a gated type, any user trigger except `cancel` that takes an item to `terminal` is refused while a child is not `terminal`. `start` still closes an item from its last phase.

## Context

`start` moves an item to its next phase, so from the last one it closes the item. The accept skill and Ship both close with `start`, so a check on `complete` alone never ran on the normal route and an accepted parent could close over unfinished children.

## Alternatives rejected

- **Only `complete` may close an item.** Clearer to read, but it breaks the API and every skill, document and client that finishes with `start`.
- **A check in the accept skill and Ship.** A direct `advance` would still pass; acceptance is a server gate ([0008](0008-acceptance-is-a-server-gate.md)).

## Consequences

- `items_read` `context` previews `start`, so it can now answer `blockedBy: open_children`.
- An ungated parent still closes over open children, by either trigger.
