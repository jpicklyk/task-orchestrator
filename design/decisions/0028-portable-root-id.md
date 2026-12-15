# 0028 A project root's id is portable across databases

**Status:** Accepted | **Date:** 2026-12-15 | **Source:** branch `feat/portable-root-id`; a new server volume left a committed `project.rootId` with no root, on one of two machines that share the checkout.

## Decision

A root `create` may name its own `id`, a full UUID, so a database without the root recorded in a project's committed `project.rootId` recreates it under that id; init offers this when the recorded root is `not_found`. The server refuses an id an item holds (`duplicate`) and an id its event log shows an item was created or deleted under (`invalid_request`): an id names one item per database lifetime.

## Context

The config and its `project.rootId` are committed, so every checkout of a project names the same root, while each machine may run its own server and database. Before this, a new database could only get a new root with a new id, and writing that id into the committed config broke every other machine whose database still held the old one. Each database keeping its own items is intended; only the root's identity is shared.

## Alternatives rejected

- **A new anchor and a rewritten `project.rootId`.** It breaks the other checkouts as soon as the change is pulled.
- **A machine-local config through `AGENT_CONFIG_DIR`.** It works, but every machine carries its own copy of the schema, and the committed one goes stale.
- **Writing the root row into SQLite by hand.** It bypasses the create path: no pin, no `item.created` event, no validation.
- **Allowing a deleted root's id again.** The `events` table keeps a deleted item's rows (no foreign key), so the old root's history would join the new root's, and reports and `history` would mix them.
- **An `id` on any create, or on `create_tree`.** Only the root's identity is recorded outside the database; child ids stay generated.

## Consequences

- `items_write` `create` gains an optional `id`, root creates only; `duplicate` joins its errors.
- Init's already-initialized step reads the recorded root and offers to recreate it when it is missing; config-sync's "root not found" line names `/task-orchestrator:start`.
- An id whose events retention has pruned is no longer known as used, so a long-retired id could be accepted again.

## Reopen when

A team shares one root's items across several servers, which would need sync, not a shared id ([0011](0011-no-sync-with-outside-tools.md)).
