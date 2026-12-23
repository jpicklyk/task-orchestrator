---
name: shape
description: "Turns an intention of any size into work that can start: items shaped by the project's schema with their queue notes filled, children and their order, all agreed with the user before anything is written. Also reorders, defers or drops existing work and re-plans what a ruling changed. Use when the user wants to build, add or improve something in the product, hands over several bugs to fix at once, or says break this down (whether it is work to do or knowledge to file), plan this feature, what should we build next, or reprioritise, even without asking for a plan when the work is bigger than one change. Load it first, before reading or editing any code and before writing any item. Not for: project status (work-summary), logging a single item to track, or one small fix the session does itself (create-item), a verdict on finished work (accept), process or gate changes (manage-schemas), code or document audits (auditing-codebase, auditing-documentation)."
argument-hint: "[what to build or change, or an item id]"
---

# Shape

Turn an intention into items that can start. You propose, the user agrees, then you write. Call shapes are in [`_generated/call-shapes.md`](../_generated/call-shapes.md); ids below are 8-hex shorts.

Nothing is written before the user's yes: no item, note, edge or plan document. Only capture ([step 6](#6-lifecycle-free-roots-capture)) needs no proposal, because the request to file is the yes. Shaping ends with the items written; it starts no work, opens no run and dispatches no one.

## Director mode

In director mode the director reads no schema and writes no item: dispatch ONE background `Agent` (`run_in_background: true`, `model` and `effort` set) that runs the steps below as far as the proposal and returns it, then after the user's yes a second one that writes it. A background agent dispatched by a director is not in director mode: it runs the steps below.

## 1. Read what the project declares

The rootId comes from the session context. Read the declared types and their lifecycle:

```to-call
{"tool": "items_read", "select": "schema", "args": {"rootId": "9f3a1c22"}}
```

- Types are listed and all are lifecycle-free: capture, [step 6](#6-lifecycle-free-roots-capture), and nothing else here applies.
- Only some are: the list also holds the server's own types, so judge by the root's own. The root is lifecycle-free too, and captured the same way, when at least one `schemas[]` entry has `configSource: per-root` and every such entry has `lifecycleMode: "none"`. Without `config` on the connection, read `work_item_schemas` in `.taskorchestrator/config.yaml` instead.

```to-call
{"tool": "config", "op": "effective", "args": {"rootId": "9f3a1c22"}}
```

- No types listed, or a `schemaFree` answer: plain items of any non-blank type, with no notes.
- The request is about items that already exist (reorder, defer, drop, re-plan after a ruling): read [references/reshape.md](references/reshape.md).

Search before drafting (`items_read` `search`), so work that exists is reshaped rather than created twice.

## 2. Size it

One known change stays one item, with no child and no building agent: the session that takes it up builds it on that item, of the declared type that fits it standing alone, never a child type. So do several small related changes, such as fixes to one screen, that can be checked together; one risky enough to need its own check stays apart. Work with several results is divided: invoke `task-orchestrator:breakdown` with the Skill tool and follow it for what a child is, which `blocks` edges to add and where to record them. Related changes too large for one item are children of one parent; any review the parent holds covers them all. Unrelated changes are separate items, not children of an invented parent.

## 3. Fill the notes the schema asks for

Read each type you will create:

```to-call
{"tool": "items_read", "select": "schema", "args": {"rootId": "9f3a1c22", "type": "<declared-type>", "fields": ["guidance"]}}
```

- The top item's goal note is the note whose `purpose` is `goal`, whatever its key. Write what will be true when the work is done, what is out of scope and how done is checked, in the form its guidance asks. When you speak to the user, name the note by its key.
- A type with no such note gets its required queue notes, with the same content in them.
- Every item gets its required queue notes. Write no key the schema does not declare, and no blank or invented body.
- Every item gets in `traits` each declared trait whose `appliesWhen` (`config` `effective` `traits`) fits it; show them in the proposal.

## 4. Settle the choices by judgement

Ask only what stops you from drafting at all. For every other choice the request leaves open:

- **Shared or irreversible** (undoing it costs real work: a data format, a public contract, data moved or deleted, an outside commitment; or more than one item cannot start until it is made): an open question. It becomes a decision in step 5 and blocks what depends on it.
- **Changes what the users get** (the request's words allow another reading, and it would give a different result): plan on the reading that fits the words best, record it as the `Assumption:` line below, and show both readings to the user in step 5.
- **Reversible** (a default lets the work start and changing it later is cheap, even where several items touch it): pick the default and record one `Assumption: <text>` line in that item's goal note or required queue note, else in its `description`.

One decision is one question. What would be settled together about one thing, such as every property of one format or interface and whatever else changes what it holds, is a single question that names its parts.

No setting decides this. A question the user answers in the reply is settled: record the answer in the item and raise nothing for it.

## 5. Agree, then write

**Plan mode:** put the items, edges, note bodies, assumptions (split as in a below) and open questions (with what each blocks) in the plan and create nothing; approval runs `post-plan-workflow`, which writes the items. Raise the open questions (5d) once the items exist.

**Otherwise:**

a. Show the proposal: each item with its type and scope, each edge with its reason, each open question with what waits on it, each assumption. Put every assumption that changes what the users get first and apart from the rest: the reading you planned on, the other one, and a small example where the two differ. None stays only in a note. End the turn with a plain question whether to create it, not `AskUserQuestion`.

b. On yes, store the agreed plan first. When the session context reported a stashed plan for this request, use that slug ([post-plan-workflow](../post-plan-workflow/SKILL.md)); otherwise write one under a new slug:

```to-call
{"tool": "docs_write", "op": "upsert", "args": {"rootId": "9f3a1c22", "kind": "plan", "slug": "retry-layer", "body": "# Retry layer\n\n...", "expectedVersion": 0}}
```

c. Write the tree in ONE `create_tree` call with `docRef` (the root adopts the plan) and explicit `notes[]`. `parentId` is the container the user or the project's conventions name, else the rootId. To add under an item that exists, give `root.id` instead. When the schema answer's `features` lists `rank` and an order was agreed, children take `rank` 10, 20, 30; a preference is a rank, never an edge. Several unrelated items are one call each, and only the first takes `docRef`.

```to-call
{"tool": "items_write", "op": "create_tree", "args": {"root": {"title": "Add retry layer", "type": "<declared-type>"}, "parentId": "9f3a1c22", "docRef": {"slug": "retry-layer"}, "children": [{"ref": "c1", "title": "Backoff policy", "type": "<child-type>", "rank": 10}, {"ref": "c2", "title": "Retry client", "type": "<child-type>", "rank": 20}], "deps": [{"from": "c1", "to": "c2"}], "notes": [{"itemRef": "root", "key": "<note-key>", "role": "queue", "body": "..."}]}}
```

d. Raise each open question, with `block: true`, on every item that cannot start without the answer. Skip an item already held by an in-tree `blocks` edge from one that carries the question, and an item that can start on a default. On a second item it is the same question, word for word, never a narrower one for that item. The `dedupeKey` is `<item short id>:orchestrator:question-<n>`; `context` says what the choice is, why it is shared or irreversible and what else waits.

```to-call
{"tool": "decisions_write", "op": "raise", "args": {"class": "question", "block": true, "dedupeKey": "4b7d0e19:orchestrator:question-1", "question": "Store retry state in the database or in memory?", "options": [{"key": "database", "label": "Database", "consequence": "Survives restarts; needs a migration"}, {"key": "memory", "label": "Memory", "consequence": "No migration; state is lost on restart"}], "recommended": "database", "context": "Irreversible once rows exist. The retry client waits on it too.", "links": [{"kind": "item", "ref": "6e21c0aa"}], "itemId": "4b7d0e19"}}
```

`itemId` is the blocked item; the link names the top item.

e. Report the items with their ids, what can start and what waits, then stop.

## 6. Lifecycle-free roots: capture

This root keeps knowledge, not work: no bug or feature framing, no plan document, no `create_tree`, no `blocks` edge. Create one item of a declared type per idea with `items_write` `create`, under the item the user names, then write its notes by their guidance. Link related items inline as `[[item:<id>]]`.

```to-call
{"tool": "items_write", "op": "create", "args": {"title": "Retries need a budget", "type": "<declared-type>", "parentId": "9f3a1c22"}}
```
