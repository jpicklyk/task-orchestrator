---
name: create-item
description: "Creates an MCP work item from conversation context, anchored under the container the project or the user names (an observation is a standalone root) with a declared type and its queue notes pre-filled; use when the conversation surfaces a bug, feature idea, tech debt or observation worth tracking, or a single fix or chore the session is about to do itself, or the user says: track this, log this bug, create a task for, or add this to the backlog."
argument-hint: "[optional: brief description of what to create]"
user-invocable: false
---

# create-item - Container-Anchored Work Item Creation

Create work items from conversation context: anchor them under a container, pick a declared `type`, and pre-fill the queue notes. Call shapes are in [`_generated/call-shapes.md`](../_generated/call-shapes.md). Ids in examples are 8-hex shorts; any id field also takes the full UUID. Read every answer through the envelope: `ok`, then `data.results[i]` (`ok` or `error`) and `data.summary {ok, failed}`. When a write element fails, the call-level `error` is only `partial_failure` (no detail, no fix): read `code`, `kind` (retry class), `detail` and `fix` from `data.results[i].error`. A read (`select`) call reports its failure in the call-level `error`.

## Director mode

Creating an item writes through `items_write` and `notes_write`, which a director does not run inline: dispatch ONE background `Agent` (`run_in_background: true`, `model` set) that runs the steps below, or `SendMessage` the run's orchestrator when the new item is meant for a member of an open or paused run. Hand the agent the title, kind, priority, parent hint and whether it is an observation. It reports one line only, `Created: <title> (<short-id>) under <path>`, with `; close match: <role> <short-id>` appended for each close match, never note bodies. A background agent dispatched by a director is not in director mode: it runs the steps below.

## Lifecycle-free root

A root is lifecycle-free when every type its own config declares is `lifecycle: none`: in `config` `effective`, every `schemas[]` entry with `configSource: "per-root"` has `lifecycleMode: "none"`. When `config` is not served on the connection, read the `work_item_schemas` of `.taskorchestrator/config.yaml` as a file instead. Such a root holds pages of knowledge with no phases, so Steps 1 to 7 do not apply: no kind anchoring, no priority and no queue-note drafting. Instead:

1. Dedup with one search over items, notes and documents:

```to-call
{"tool": "items_read", "select": "search", "args": {"query": "retry backoff", "kinds": ["item", "note", "document"], "limit": 5}}
```

2. Create ONE item of a declared type. Its parent is the item the user names, else the root:

```to-call
{"tool": "items_write", "op": "create", "args": {"title": "Retry backoff notes", "type": "<declared-type>", "parentId": "9f3a1c22"}}
```

3. Write its notes, one `upsert` element per note, each at the role its note entry declares:

```to-call
{"tool": "notes_write", "op": "upsert", "args": {"itemId": "4b7d0e19", "key": "<note-key>", "role": "<declared-role>", "body": "Exponential backoff with jitter on 503 and 429."}}
```

4. Report one line: `Created: <title> (<short-id>)`.

Every other root follows Steps 1 to 7.

## Step 1 - Infer intent

Take from the conversation (or `$ARGUMENTS`): title, kind (bug, feature, tech debt, observation, action item, general), priority (default medium), and scope (one item, or a feature with 2 or more distinct subtasks). If the title or kind is unclear, ask with `AskUserQuestion` and concrete options, never an open question.

## Step 2 - Scan containers

Resolve the scope from the SessionStart context: a `## Project Scope` section carries a project rootId (scopes reads and anchors); a `## Personal Scope` section carries a personal root (anchors only, reads stay unscoped). With no session context, read `project.rootId` from `.taskorchestrator/config.yaml` (a file read).

With a rootId, the containers are the direct children of the root, which an anchored overview returns (`includeChildren` is not allowed with `anchorId`):

```to-call
{"tool": "items_read", "select": "overview", "args": {"anchorId": "9f3a1c22"}}
```

With no rootId, scan unscoped (`args` `{}`) and classify the result:

| Pattern | Classification |
|---|---|
| Depth-0 item with container children | Hierarchical: a project root exists |
| Container items at depth 0, no project root | Flat: use them directly |
| No items at all | Empty: hand off to `/task-orchestrator:start`, which creates the project root |

Create-item never creates a project root. After `init` has run, restart this skill.

## Step 3 - Anchor the item

The container is the one the user or the caller names. Otherwise follow the project's conventions (its instructions, rules or config) for where new items go, and match the work to the existing container it serves best. Never infer a container from the item's kind alone: the kind is the item's `type` (Step 4), and a project decides whether containers follow kind or something else. When the conventions leave it unclear, or no container fits, ask with `AskUserQuestion`, offering the existing containers as options and "create a new container" as one more.

An observation takes no container: it is a standalone root with no `parentId`.

Use the chosen container as `parentId`. When the chosen answer is a new container, or none exists yet, create it first with `items_write` `create` and a declared type (Step 4; `container` when the config lists it), then use its id. With only a personal root known, use it as the parent.

Process-global types such as `agent-observation` resolve from the server config wherever they sit, so an observation is created as a standalone depth-0 item of type `agent-observation` with no `parentId`, in line with [adopt-project-scope](../adopt-project-scope/SKILL.md). Existing items under an old Observations container stay where they are.

## Step 4 - Pick the type and traits

`type` is required on every create. Read what the root declares:

```to-call
{"tool": "config", "op": "effective", "args": {"rootId": "9f3a1c22"}}
```

`data.results[0].types` lists the declared type keys and `data.results[0].traits[].name` the declared traits (each trait is an object `{name, notes, dispatch?, resources?, description?, appliesWhen?}`; `rootId` omitted reads the server config alone). `data.results[0].schemas[]` carries each type's `notes` and `defaultTraits`; keep them for Step 5. When types are declared, a create with any other type fails `schema_violation` and `data.results[i].error.detail.availableTypes` lists the valid ones; a blank type always fails. A type with a schema activates gates; one without is schema-free.

Match the context to a declared type (a bug to the bug type, a feature to the feature type, and so on). For a single fix or chore the session will do itself, take the lightest declared type that fits, one with no seats and no required queue note (`default` when listed), even when the context matches a heavier type. With no confident match use the `default` type when it is listed; otherwise ask via `AskUserQuestion` with the declared types as options. When the config declares no types at all, any non-blank type is accepted and the item is schema-free.

Traits are an array of declared trait names, for example `"traits": ["<declared-trait>"]`. Assign a declared trait when the context matches its `appliesWhen`, or when the user asks for it. A trait with no `appliesWhen` is never inferred. For conditions config cannot state, read rule `trait-selection` with `config` `rules` when the root serves it (`not_found` means there is none):

```to-call
{"tool": "config", "op": "rules", "args": {"rootId": "9f3a1c22", "key": "trait-selection"}}
```

A trait that carries an `exclusive` resource (the default mode; `advisory` is recorded only, never leased) makes the item take a lease on entering work; `advance transition start` can then fail `resource_unavailable` (transient). Mention it to the user; no action is needed here.

## Step 5 - Create

Dedup first (a tree's root only; children inherit): one unscoped search. It stays unscoped because legacy depth-0 items and items under other roots would be missed by an `ancestorId` scope.

```to-call
{"tool": "items_read", "select": "search", "args": {"query": "retry backoff", "kinds": ["item"], "limit": 5}}
```

A close match, even one with the same title, never stops or delays the create: create the item without asking, then name each match (role and short id) in the Step 7 report. Link, skip and cancel nothing; merging or cancelling a duplicate is the user's call afterwards.

Draft the queue notes first, from the `config effective` answer of Step 4: for the chosen type take the notes of its `schemas[]` entry, then the notes of its traits (the item's `traits`, then the schema's `defaultTraits`). Draft every `role: "queue"` note that any of them marks `required`; Step 6 reads the merged schema and catches what differs. Draft each body from the conversation using that note's `guidance` (and run its `skill` if set). Omit a note the conversation cannot fill; never write a blank or invented body (no `createNotes`, which would write a blank row for every key, seat-owned keys included).

Create the item and its notes in ONE `create_tree` call, which commits all or nothing. A single item (bug, standalone task) is a `root` only, with no `children`; an observation is the same call without `parentId`, tagged `agent-observation` plus one kind tag. Each `notes[]` entry names its item by `itemRef`: `root` or a child `ref`.

```to-call
{"tool": "items_write", "op": "create_tree", "args": {"root": {"title": "Retry on 503", "type": "bug-fix", "priority": "high", "summary": "Client gives up on the first 503.", "tags": ["backend"]}, "parentId": "9f3a1c22", "notes": [{"itemRef": "root", "key": "diagnosis", "role": "queue", "body": "Client treats 503 as fatal; no retry path."}]}}
```

Work tree (a feature with 2 or more named subtasks); every child needs a `type`:

```to-call
{"tool": "items_write", "op": "create_tree", "args": {"root": {"title": "Add retry layer", "type": "feature-implementation", "priority": "medium"}, "parentId": "9f3a1c22", "children": [{"ref": "t1", "title": "Backoff policy", "type": "feature-task"}, {"ref": "t2", "title": "Retry tests", "type": "feature-task"}], "deps": [{"from": "t1", "to": "t2"}], "notes": [{"itemRef": "t1", "key": "acceptance-criteria", "role": "queue", "body": "AC 1: A 503 or 429 is retried with exponential backoff and jitter."}]}}
```

Default to a single item when scope is unclear. A tree answers `{ok, id, version, items, deps, notes}` with `items[]` `{ref, id, depth}` and `notes[]` `{itemRef, key, role, id, warning?}`; a `warning` on a note means the body exceeded its `maxLength` (trim it and upsert again in Step 6).

## Step 6 - Verify the queue notes

The Step 5 drafts came from the root's config; the item's own schema is authoritative because it merges the item's traits. Read it once per created item:

```to-call
{"tool": "items_read", "select": "schema", "args": {"itemId": "4b7d0e19", "fields": ["guidance"]}}
```

`data` is `{schemaFree: true}` for a schema-free item (nothing more to fill). Otherwise compare the required `role: "queue"` notes with the keys Step 5 wrote; for each still missing, draft the body from the conversation using that note's `guidance` and write them all in one `notes_write` call, one `upsert` element per note (and per item, when several items were created):

```to-call
{"tool": "notes_write", "op": "upsert", "args": {"itemId": "4b7d0e19", "key": "diagnosis", "role": "queue", "body": "Client treats 503 as fatal; no retry path."}}
```

If the conversation is too thin for a real body, leave the note unwritten rather than fabricate (a blank body counts as missing at the gate). A `schema_pinned_conflict` on a write means the item's pin lacks a key the current config requires: `repin` it (see Troubleshooting).

## Step 7 - Report

```
Created: <title> (<short-id>)
  Path: <container path, or "standalone root" for an observation>
  Tags: <tags or none>   Traits: <traits or none>
  Notes written: <keys or none>
```

Add `  Created new container: <name> under <parent>` when a container was created, and `  Close match: <role> <short-id>` for each close match Step 5 found.

Work the session does itself goes on to `start` the item, then runs inline.

## From a workflow findings proposal

An alternate entry for materializing findings from a `task-orchestrator:deep-codebase-audit` run. The workflow never writes items; it returns an `audit/result-v2` result with a `proposal` (candidate rows in `proposal.items[]`) and `kept[]` (surviving findings). Use this path instead of Steps 1-3 when the input is a proposal. The input also names the chosen `items.policy` (`gated`, `bugs` or `all`); a row's `selectedBy` holds one flag per policy, and a row's starting `materialize` is `selectedBy[policy]`. A row's `materialize`, `reason` and the proposal's `batches` reflect only the launch policy: the `items.policy` the workflow was launched with (`run-audit` launches with `gated`; a launch by hand may set `bugs` or `all`). When the chosen policy equals the launch policy they are the starting selection, `reason` explains it and `batches` is the tree. When it differs, the table shows `selectedBy[chosen policy]` and drops `reason`, which explains the launch policy and can contradict the chosen selection, and the tree is built from the rows the chosen policy selects, never from `batches`. A row tagged `unverified` keeps the tag.

1. **Table.** Show one table: id, severity, class, type, selected by the chosen policy, reason (only when the chosen policy is the launch policy), candidates.
2. **Dedup.** Row `candidates` come from the unscoped Step 5 search the audit already ran; cite them. Re-search only rows with `likelyDuplicate: unknown` or rows the user added or retitled. Candidates are FYI only.
3. **Edits.** The user may flip a row's selected-by-the-chosen-policy column (`materialize` when the chosen policy is the launch policy), reclassify a row (bug, tech-debt, agent-observation) or drop it. Apply nothing without an explicit edit.
4. **Container.** Resolve ONE container with Steps 2-3 and have the user confirm it. Non-observation rows go under a single audit container created beneath it.
5. **Priority and type.** Priority is already mapped; do not re-derive it. Use a row's own `type`; for rows without one, pick from `config effective` `types` (Step 4).
6. **Materialize** only after explicit confirmation: one `create_tree` for the audit container plus its children under that container (split a larger proposal across calls; later calls attach with `root.id`). `agent-observation` rows are not part of this tree: create them as separate `items_write` `create` elements tagged `agent-observation` plus exactly one kind tag, and no `parentId`.
7. **Notes.** None written from the proposal; queue notes are filled later in normal planning.
8. **Report** with Step 7's format, one line per created item.

Never automated: creating without explicit confirmation, acting on dedup candidates, or materializing a row the chosen policy did not select (`not selected by the chosen policy`) that the user did not flip.

## Troubleshooting

**Wrong container.** Move the item:

```to-call
{"tool": "items_write", "op": "update", "args": {"id": "4b7d0e19", "parentId": "6e21c0aa"}}
```

**`schema_violation` on create.** Read `data.results[i].error.detail.availableTypes` (or `availableTraits`) and retry with a declared name.

**Schema read says `schemaFree: true` for a typed item.** The type resolves to no schema under the item's pin. An item keeps its pin after a config push (`items_read` `get` shows `stale: true`); `repin` adopts the push:

```to-call
{"tool": "items_write", "op": "repin", "args": {"id": "4b7d0e19"}}
```

Changing `type` or `traits` with `items_write` `update` is itself a pin point; `repin` is for a push made after the pin.
