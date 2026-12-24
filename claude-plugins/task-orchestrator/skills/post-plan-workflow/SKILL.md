---
name: post-plan-workflow
description: "Internal, hook-triggered when a plan is approved: materializes MCP items from the plan, then does what the project's plan_approval setting says: stop, build them in this session, or dispatch agents."
user-invocable: false
---

# Post-Plan Workflow - Materialize, then follow plan approval

What plan approval sets in motion is the project's setting, `plan_approval`, not this skill's choice. Take the value from the post-plan hook's directive (`plan_approval: <value>`); with no directive, from `extensions.claude-code.plan_approval` in the config file (the session context's `Config:` line, else `.taskorchestrator/config.yaml`). An absent or unknown value, or no config, is `dispatch`.

| `plan_approval` | After Phase 1 |
|---|---|
| `materialize` | Verify the items (step 4), report them and end the turn. No item is started, no agent is dispatched, no run is opened, and step 5 is skipped: nothing runs for a grant to cover. |
| `inline` | This session builds the items (Phase 2, Inline build), then Phase 3. |
| `dispatch` | Agents build them (Phase 2, Route and Hand-dispatch), then Phase 3. |

A plan with one result is one item with no children: under `inline` and `dispatch` alike this session builds it ([Inline build](#inline-build-plan_approval-inline)), with no implementer agent and no run.

Run the phases the value calls for without stopping. The other stops expected are the grant offer at the end of Phase 1, when it applies (step 5), and the turn that ends when a run-wave Method A launch hands control to its async notification (Phase 2, Route). Shapes are in [`_generated/call-shapes.md`](../_generated/call-shapes.md); ids below are 8-hex shorts.

## Phase 1: Materialize

Finish materialization **before** any implementation begins. When the plan has child items, invoke the `task-orchestrator:breakdown` skill first: it says what a child is, which edges to add and where to record them. The steps below say how to write them.

**Prefer the stashed plan.** The `plan-capture` hook stashes the approved plan as a plan document when ExitPlanMode fires and reports the slug in its context (`plan stashed as plan document '<slug>' (root <rootId>)`). Confirm it and read it:

```to-call
{"tool": "docs_read", "select": "list", "args": {"rootId": "9f3a1c22", "kind": "plan"}}
```

A plan with no `adoptedBy` is still pending. `docs_read` `get` with `kind: "plan"` and the `slug` returns the body. Quote or anchor its sections instead of retyping them; with no stashed document (stdio setups, hook failed open) use the plan text in context.

1. **Create the items** with one `create_tree` call per parent; each call is all-or-nothing, so one tree never leaves partial state. Materialize one `create_tree` per parent the plan names, in the plan's order; a plan naming one parent keeps a single tree. A plan names several parents when its scope holds several results that the schema delivers and judges each under a parent of its own. With more than one tree, the first parent's tree takes the plan document (`docRef`) and its `noteAnchors`; each later parent's tree writes its notes explicitly with `notes[]`, since a second `docRef` on an adopted document answers `duplicate`. The trees are separate calls: if a later tree fails, the earlier parents stand and only the failed tree is retried. When a later tree's items need the earlier parent's results, hold that tree behind the parent just before it with the cross-tree `blocks` edges described below the example, so its work does not read as ready too soon; otherwise add no cross-tree edge. Every item needs a declared `type` (read `config effective` `types`; see create-item Step 4); `traits` and `tags` are arrays, and `traits` holds each declared trait whose `appliesWhen` (`config` `effective` `traits`) fits the item. When the plan states an order among items that do not depend on each other and `items_read` `schema` (`type`: a child's declared type, `rootId`) lists `rank` in `features`, those `create_tree` children take `rank` in that order (10, 20, 30; `next` hands out a smaller rank first); a stated order is never a `blocks` edge, and a `create_tree` root takes no rank. A `schemaFree` answer or no `rank` listed writes no rank. Anchor the root under the project: set `parentId` to the project rootId (or a category container beneath it) when known. Dedup first, once per new root or feature (children inherit): one unscoped `items_read` `search` (`kinds: ["item"]`, `limit: 5`); unscoped on purpose so legacy depth-0 and other-root items show. Show close matches as one FYI line and keep going; never auto-link, auto-skip or auto-cancel.

```to-call
{"tool": "items_write", "op": "create_tree", "args": {"root": {"title": "Add retry layer", "type": "feature-implementation"}, "parentId": "9f3a1c22", "docRef": {"slug": "retry-layer"}, "children": [{"ref": "t1", "title": "Backoff policy", "type": "feature-task", "noteAnchors": [{"noteKey": "acceptance-criteria", "role": "queue", "anchor": "backoff-policy"}]}, {"ref": "t2", "title": "Retry tests", "type": "feature-task"}], "deps": [{"from": "t1", "to": "t2"}]}}
```

   `docRef` plus `noteAnchors` cut plan sections into notes and the root adopts the document (the first tree only, when the plan names several parents); `notes[]` writes explicit bodies. The result is `{ok, id, version, items, deps, notes}` and carries no `expectedNotes`.

   **Holding a later tree.** A `blocks` edge into the later parent would not hold its children: an item's readiness counts only the `blocks` edges into that item itself, and an ancestor passes down claims only. So each earlier parent blocks every entry item of the next tree, the items with no blocker inside their own tree; items below the entry items are held by their in-tree edges. These edges join two trees: when the earlier parent's `items_read` `schema` `features` lists `createTreeExistingDeps`, put them in the later tree's `create_tree` `deps` as `{fromId: <earlier parent id>, to: <entry ref>}`; otherwise (not listed, or a `schemaFree` answer) wire them with `deps_write` `fan_out` once the later tree's `items[]` gives its ids. Either way leave a lifecycle-free entry item out (each call is all-or-nothing, and a `blocks` edge with a lifecycle-free endpoint is refused). Each cross-tree edge takes the `Depends on <short>: <reason>` line on its entry item's spec note, carrying the reason. Keep the default `unblockAt` (terminal), so the later tree waits until the earlier parent is complete.

   **Existing items.** An item the plan covers that already exists is moved under the new parent with `items_write` `update` (`id`, `parentId`, and `rank` when `features` lists `rank` and the stated order gives it one) and left out of the `create_tree` children, never recreated. A queue note it already holds is amended with `notes_write` `upsert` under `expectedVersion` (its version from `notes_read` `list`) and never overwritten; an unfilled required note is filled as in step 3. Its edges to the new tree's items take the same `features` check, read on the existing item: `create_tree` `deps` with its `fromId` or `toId`, else `deps_write` once `items[]` gives the ids.

```to-call
{"tool": "deps_write", "op": "fan_out", "args": {"from": "9f3a1c22", "toIds": ["4b7d0e19", "6e21c0aa"], "type": "blocks"}}
```

2. **Dependencies.** The breakdown says which edges exist; write them with the `deps` array, or `deps_write` later.
   - Give each edge a `Depends on <short>: <reason>` line on the dependent's spec note (write it once `items[]` gives the ids).
   - In a shared-worktree run the per-file lock is what serializes same-file edits, so items that only share files there get NO edge. The later writing seat's prompt names the sibling and the file on a `SHARED WITH <short>: <paths>.` line, so it does not change what the sibling wrote. Record each shared file as `Shared file, lock-serialized: <path> (with <short>)` in both items' scopes.
   - Qualifications: this holds in shared-worktree mode only; an edge that unblocks at review or terminal costs a separate run, because the dependent cannot enter the run until the blocker reaches that role; per-item worktree mode still defers on overlap.

3. **Fill queue notes.** Read the schema (a create returns no `expectedNotes`):

```to-call
{"tool": "items_read", "select": "schema", "args": {"itemId": "4b7d0e19", "fields": ["guidance"]}}
```

   `data` is `{schemaFree: true}` for a schema-free item. Otherwise fill each required queue note (`feature-summary`, `acceptance-criteria`, ...) from the plan, in one `notes_write` call with an `upsert` element per note. Keep pre-filling planner-stage notes: run-wave adopts them under the planner seat after assign (`run-ops --phase adopt-notes`), so a later run does not recreate them by hand.
   - **`feature-implementation` root:** fill each note per its own guidance (`items_read` `schema`, `fields: ["guidance"]`).
   - **Docs for a changed behaviour.** When a child changes what a script, hook, tool or command does, its spec note names the docs that describe it: either edit them in that item, or name the sibling that owns them.
   - **Test owner flag.** Detect seats from the `items_read` `schema` answer (`seats`). For each seat-aware item that lists no test-author seat and whose spec note names test files or test commands, show one FYI line: `test owner: <short> lists tests without a test-author seat - apply a trait that declares one (preferred) or drop the tests; run-wave stops a seat-aware item after its planner (a seat-less item is not stopped; its implementer gets a TESTS ARE YOURS line instead)`. Never add the trait automatically.

4. **Verify the graph.** Confirm every id in `items[]` exists:

```to-call
{"tool": "items_read", "select": "overview", "args": {"itemId": "4b7d0e19"}}
```

5. **Offer the conditional grant** (`inline` and `dispatch`). When a materialized item's schema serves non-empty `conditionalOptions` on its `satisfiedBy` entry and that decision class is not `human-only` (`decisions_read` `list` with the root's `rootId`, then `data.classes[<rootId>][<class>].answerers`, keyed there by the root's full UUID even when the call passed a short id), end Phase 1 with one plain choice, "yes" or "yes, and accept on green", naming those items, and end the turn; Phase 2 starts on the reply. Only the user's own words that grant it are recorded, per item, as [accept](../accept/SKILL.md#record-a-grant) describes, before any run opens. A plain yes grants nothing, and neither does the plan approval or a permission mode.

Do not dispatch implementation agents until materialization is complete; they need the item ids to report progress.

## Phase 2: Implement

### Inline build (`plan_approval: inline`)

This session does the work: dispatch no implementer agent and do not hand off to `/task-orchestrator:run-wave`, whatever the Route conditions below would say. Take the items one at a time in dependency order, never one whose blockers are open. For each, read its `items_read` `schema` (`fields: ["guidance"]`), enter work with one `advance` `start`, do the work, fill the notes each phase asks for (invoke a note's `skill` first) and move the item on through its gates. The builder's rules and traits: `task-orchestrator:orchestrate`, "One result, one builder".

One thing stays with another agent: a seat the schema declares as independent of the builder, which is a seat whose `phase` is `review` (a reviewer) or the seat that owns a note with `independentOf` (a test author). Dispatch it on its own when the item reaches its phase and holds a note that seat owns, because work judged or tested by the session that built it is not independent.

### Route: run-wave or hand-dispatch

This and Hand-dispatch are for `plan_approval: dispatch`.

Hand off to `/task-orchestrator:run-wave` only when ALL four conditions hold. Each is a concrete probe:

1. **Two or more unblocked leaf items.** At least two leaves (no children) were materialized and none appears in the blocked list:

```to-call
{"tool": "items_read", "select": "blocked", "args": {"ancestorId": "4b7d0e19"}}
```

2. **A rootId resolves** (project or personal), in run-wave Step 1's order: session context (`Active project:` or `Personal root:` line), then `project.rootId` from the file on that context's `Config:` line, then `.taskorchestrator/config.yaml`.
3. **Notes are filled.** Every leaf's notes are filled, per [notes-filled.md](../_shared/notes-filled.md); a leaf whose notes are not filled sends the hand-off to hand-dispatch (below).
4. **Protocol rules are served.** This lists `protocol.entry-seat`, `protocol.in-phase-seat` and `protocol.read-only-agent` (a seed made earlier this session by init or the run-wave repair shows up):

```to-call
{"tool": "config", "op": "rules", "args": {"rootId": "9f3a1c22"}}
```

If all four hold, invoke `/task-orchestrator:run-wave <materialized root id>` and follow it. Plan approval counts as run-wave's Checkpoint 1. When a degradation forces a human look (`meta.excluded` or `meta.degradations` non-empty, or an empty run), show the `explain` table and end the turn; never use `AskUserQuestion`. A Method A launch ending the turn is expected. run-wave's post-run replaces Phase 3, which then applies only to the hand-dispatch path.

If any condition fails, hand-dispatch and add one line naming the failed condition(s); for conditions 2 and 4 point at `/task-orchestrator:start` (for 4, asking it to seed the bundled rules).

### Hand-dispatch

- Each subagent **owns one item**: put the item id in the delegation prompt.
- Resolve each note's `guidance` and `skill` with `items_read` `schema` (`fields: ["guidance"]`) and embed the guidance as authoring instructions. When a note has a `skill`, add: "Before filling the `<key>` note, invoke `/<skill>` and follow its framework."
- **Agents own phase entry only.** Each agent calls `advance` `transition` with `trigger: "start"` once to enter work, fills the work-phase notes and returns:

```to-call
{"tool": "advance", "op": "transition", "args": {"itemId": "4b7d0e19", "trigger": "start"}}
```

- Respect dependency order: do not dispatch an agent for a blocked item until its blockers complete.
- **Between waves** run `items_read` `blocked` with the feature's `ancestorId` (it catches blockers anywhere in the subtree, not just direct children). An item still blocked means an upstream item never transitioned: investigate it.
- Do **not** transition delegated items to terminal yourself before their agents return; the orchestrator reviews and advances them afterwards.

Do not use `AskUserQuestion` between phases.

## Phase 3: Verify

After the items are built, or all agents return:

1. List items still in `queue` (agents that failed leave their items there; the `role: "work"` list is what you review and advance next) and diagnose them with `/status-progression`:

```to-call
{"tool": "items_read", "select": "list", "args": {"ancestorId": "4b7d0e19", "role": "queue"}}
```

2. Run the health check to see what completed, stalled or is blocked: `items_read` `context` with the same `ancestorId`.
3. For each stalled item, `items_read` `context` with its `itemId` shows `gateStatus.missing`.
4. Address blockers or incomplete work. An agent that returned `awaiting_decision` needs a decision raised per [decisions.md](../_shared/decisions.md) (when it had no seat token); do not re-dispatch it until the decision is answered and the item resumed.

## Workflow complete

Report the final status: what completed, what needs attention, what is still in progress.
