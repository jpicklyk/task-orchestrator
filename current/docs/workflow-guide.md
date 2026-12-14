# Workflow Guide

How the tool calls fit together: roles, notes, dependencies, finding work, and runs with their seats and decisions.
The fields, defaults and error codes of every call are in the [API Reference](api-reference.md), and any tool answers
`{"describe": true}` with its live contract.

## Calling the tools

Each tool is named for the kind of work it does: `items_read` and `items_write`, `notes_read` and `notes_write`,
`deps_read` and `deps_write`, `docs_read` and `docs_write`, `advance` (transitions and claims), `config`, `report`,
`runs_read` and `runs_write`, `decisions_read` and `decisions_write`. A read tool takes a `select`; a write tool takes an
`ops` array whose elements each name an `op`:

```json
{ "select": "get", "itemId": "9f3a1c22" }
```

```json
{ "ops": [ { "op": "create", "title": "Add retry", "type": "feature-task", "parentId": "9f3a1c22" } ] }
```

- **Profiles.** A client sees only the selects and ops of the profile it connected with; a hidden one looks absent.
  The examples here use the orchestration profile. The profiles are in the [API Reference](api-reference.md#tool-profiles).
- **Short ids.** Any id field takes a full UUID or 8 to 32 hex characters of one. A prefix that matches several items
  is `ambiguous_id`.
- **Writes are batches.** A write answers one result per `ops[]` element. Elements commit independently unless the call
  sets `"atomic": true`; an element may carry an `idempotencyKey` so a retry replays the stored result.
- **One envelope.** Every answer is `{ok, data | error, meta}`. An error's `kind` (`transient`, `permanent`,
  `shedding`) says whether a retry can help, and `fix` says what to change. A list answer carries
  `page: {total, truncated, next?}`: follow `page.next` as `cursor` until it is absent.
- **No `actor`.** The caller is the principal the transport established (a credential, or the one `local` principal
  over stdio). A body `actor` is `unknown_parameter`.

## Roles

Every item is in one role: `queue` (not started), `work`, `review`, `terminal` (done or cancelled) or `blocked`. Roles
change only through `advance` triggers:

```
queue  -->  work  -->  review  -->  terminal
              |                         ^
              +--------- (no review) ---+
```

`start` moves an item one phase forward; when its schema has no review notes, `start` from `work` goes straight to
`terminal`. `block` and `hold` park an item in `blocked` and `resume` returns it to the role it left. `items_read`
`context` with an `itemId` names the triggers available now. The full trigger table is under
[`advance`](api-reference.md#advance).

A transition can move the item's parent too (a cascade): starting a child starts a queued parent, and finishing the
last child finishes an `auto` parent or moves it into `review`. Only `auto` parents cascade; complete a `manual` or
`permanent` parent yourself. The cascade rules are under [`advance`](api-reference.md#advance).

## Filling notes

When an item's type has a [note schema](integration-guides/note-schemas.md), each phase requires notes before the item
can leave it. The loop for every phase:

1. Read the gate:

   ```json
   { "select": "context", "itemId": "3d7e91ab" }
   ```

   `gateStatus.missing` lists the notes the phase still needs, and `guidanceKey` names the first one.

2. Read the schema's instructions for those notes, once per item. Responses carry only keys; the text comes from the
   `schema` select:

   ```json
   { "select": "schema", "itemId": "3d7e91ab", "fields": ["guidance"] }
   ```

3. Write the note (`notes_write`). Writing an existing `(itemId, key)` replaces it; `expectedVersion` guards against a
   concurrent writer (`0` means it must not exist yet).

   ```json
   { "ops": [ { "op": "upsert", "itemId": "3d7e91ab", "key": "feature-summary", "role": "queue",
                "body": "Goal: let users reset passwords by email. ..." } ] }
   ```

4. When `gateStatus.canAdvance` is `true`, advance. The result's `newRole`, `expectedNotes` and `guidanceKey` describe
   the phase just entered, so the loop starts again.

   ```json
   { "ops": [ { "op": "transition", "itemId": "3d7e91ab", "trigger": "start" } ] }
   ```

A transition with notes missing fails `gate_blocked`, and `detail.missing[]` names them. `notes_read` `list` shows an
item's notes without bodies; `get` returns one body. To create a whole tree with blank notes for every key its schemas
declare, use `items_write` `create_tree` with `createNotes: true`.

## Dependencies

A `blocks` edge from A to B means B cannot start until A reaches `terminal`; a `relates_to` edge gates nothing.

```json
{ "ops": [ { "op": "create", "from": "3d7e91ab", "to": "8a4c2e10", "type": "blocks" } ] }
```

`unblockAt` lets B start earlier, once A reaches `work` or `review`. `deps_write` also has `linear`, `fan_out` and
`fan_in` ops that create a whole shape in one element:

```json
{ "ops": [ { "op": "linear", "ids": ["a1b2c3d4", "b2c3d4e5", "c3d4e5f6"] } ] }
```

Starting a blocked item fails `dependency_unmet` and lists its blockers. A transition that finishes a blocker lists the
items it freed under `unblocked`. `items_read` `blocked` lists what is waiting and why; `deps_read` `list` (with
`direction`) and `graph` show the edges around one item.

## Finding work

| Question | Call |
|---|---|
| What is active, blocked or stalled? | `items_read` `{"select": "context"}` (no `itemId`) |
| What should I pick up next? | `items_read` `{"select": "next"}`, scoped with `parentId` or `ancestorId` |
| How big is each subtree? | `items_read` `{"select": "overview"}` |
| Where is X mentioned? | `items_read` `{"select": "search", "query": "...", "kinds": ["note"]}` |
| What else relates to this item? | `items_read` `{"select": "related", "itemId": "..."}` |

`search` returns snippets, not bodies: fetch a hit's body with `notes_read` `get` and the hit's `itemId` and `noteKey`.
Add `"fields": ["ancestors"]` to `context`, `next`, `blocked`, `get` or `list` to get each item's ancestor chain in the
same call.

## Runs, seats and decisions

Everything above works without a run. A **run** is a bounded pass over a set of items of one root, for when an
orchestrator hands several items to several agents at once and wants the server, not the prompt, to hold the
boundaries: which agent may touch which item, how many attempts it gets, and when a person must weigh in.

```json
{"ops": [{"op": "open", "rootId": "1be2db5e", "items": ["a1b2c3d4", "e5f6a7b8"], "title": "Docs wave",
          "budget": {"attemptsPerSeat": 3, "maxActiveSeats": 4}}]}
```

- **Tokens.** `open` returns an orchestrator token, shown once and never recoverable. Whoever presents it, as the
  top-level `seatToken` of a call, is the run's orchestrator. `assign` hands out a seat token for one member item and
  one seat, also shown once.
- **Seats.** A seat is one agent on one phase of one item (planner, implementer, test author, reviewer). Seats come
  from the schema; inside an open run the server enforces them, so a seat token may only start its own phase and write
  its own notes (`seat_forbidden`, `note_owned_by_other`). Outside a run, seats are only a signal. A seat ends its
  assignment with `end_seat`.
- **Liveness.** `runs_read` `frontier` is the one read that tells the orchestrator what to do next, including which
  seats have gone quiet.
- **Decisions.** A seat or orchestrator that needs a person raises a decision: a question with 1 to 8 options, the
  evidence (`context`, `links`) and a recommendation, optionally blocking the item. Its class sets who may answer.
  An answer never resumes the item: the orchestrator reads it and sends `resume`.

```json
{"seatToken": "<seatToken>",
 "ops": [{"op": "raise", "class": "deviation", "dedupeKey": "api-shape-1", "block": true,
          "question": "The spec says X but the code does Y. Which wins?",
          "options": [{"key": "spec", "label": "Follow the spec"}, {"key": "code", "label": "Keep the code"}],
          "recommended": "spec"}]}
```

Decisions are answered, and runs paused or resumed, on the **director** profile (`/mcp/director`, or a stdio entry with
`MCP_TOOL_PROFILE=director`), which setup registers next to the orchestration entry (run `/task-orchestrator:start`;
in a project already set up, ask it to register the director entry). On a
single-developer stdio setup without it, a run paused for a limit can only be closed. A run ends with `close`;
`report` `rollup` with its `runId` ([Reporting](reporting.md)) summarizes it afterwards.

The fields and token rules are in the Runs and Decisions categories of the [API Reference](api-reference.md#category-runs),
the `runs:` and `decision_classes:` keys in the [config reference](config-reference.md), and claims and resource
leases for multi-agent fleets in [Fleet Deployment](fleet-deployment.md#rolling-out-claim-mode).
