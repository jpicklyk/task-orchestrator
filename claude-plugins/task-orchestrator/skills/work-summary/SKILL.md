---
name: work-summary
description: "Generates a project dashboard from MCP work items. Default is a lean, attention-first view: what's in flight, what's blocked, what to do next, what's queued. Use when the user says: project status, what's active, show me the dashboard, work summary, what should I work on, project health, what's blocked, where did I leave off, show items, what's in the backlog, overview, or any request to see or review the current state of work items. Also the board, for what needs the user across runs: show the board, what needs me, what is waiting on me, hand these to the director (the board never enters director mode). Also use at session start when gathering current project context."
argument-hint: "[board | full | all | container UUID or title to scope the summary]"
---

# Work Summary

Attention-first project dashboard. The default (lean) mode answers four questions - what's moving, what's stuck, what's next, what's queued - in a bounded view (~45 lines) regardless of workspace size. The exhaustive inventory is an explicit mode: mature workspaces accumulate hundreds of terminal items, and rendering them all buries the actionable content.

Every call below is a 4.0 tool call. Shapes are in [`../_generated/call-shapes.md`](../_generated/call-shapes.md) and are not restated here. Every answer is the response envelope: read `ok`, then `data`; on `ok: false` read `error.code` (an unknown field is `unknown_parameter`, so a typo fails loudly rather than being ignored). All calls here are reads, so there is no per-element write envelope to check.

Supplement the data with brief observations only for a genuine anomaly or actionable insight.

## Director mode

Director mode is the session state entered by `/task-orchestrator:director` (or by running as the hardened `director` agent). Its Dashboard makes the [Board](#board) read and loads this skill with `board` for the layout, and then only that section applies; re-invoke `/task-orchestrator:director` to direct work from the board. Otherwise, in director mode on the orchestration connection, run the steps below except the Step 0.5 file read (use the `Active project:` line of the context for the rootId; run unscoped only without one), a scoped `search` with snippets, a `docs_read` `get` and any `config` read, which its guard denies (a `docs_read` `list` runs). The hardened `director` agent has only the director profile, which serves no `context`, `next` or `history`: there run only Lean step 1 (`overview`), steps 5 and 6 (`list`), In Flight from `items_read` `list` with `role` `work` and again with `review`, `items_read` `blocked`, and the board read. Omit every dashboard section whose read was skipped. For the complete dashboard, dispatch ONE background `Agent` (`run_in_background: true`, `model` set) that runs the steps below and reports the rendered dashboard text, never note bodies. A background agent dispatched by a director is not in director mode: it runs the steps below.

## Lifecycle-free root

A root is lifecycle-free when every type its own config declares is `lifecycle: none`: in `config` `effective`, every `schemas[]` entry with `configSource: "per-root"` has `lifecycleMode: "none"`. When `config` is not served on the connection, read the `work_item_schemas` of `.taskorchestrator/config.yaml` as a file instead. Its items have no role, so role counts and `childCounts` leave them out and neither the dashboard below nor the Board has anything to show. Render the knowledge view instead, for a dashboard request and a board request alike. `<rootId>` is the root's id.

The ten most recently modified entries. `ancestorId` includes the root itself: skip its row (so ask for eleven and keep ten), and the number of entries is `page.total` minus one:

```to-call
{"tool": "items_read", "select": "list", "args": {"ancestorId": "<rootId>", "sort": "modifiedAt", "order": "desc", "limit": 11, "fields": ["modifiedAt"]}}
```

A root with zero entries (`page.total` is 1) gets one line naming the root, with the title and short id from its own row, and no other read: `<title> (<short id>): no entries yet.`

Otherwise make these reads in parallel. New in the last 7 days is `page.total`, minus one when the returned item is the root:

```to-call
{"tool": "items_read", "select": "list", "args": {"ancestorId": "<rootId>", "createdAfter": "<now minus 7 days, ISO 8601>", "sort": "createdAt", "order": "asc", "limit": 1}}
```

Untouched for 30 days or more, oldest first (skip the root's row, keep ten, and say there are more when `page.total` minus one exceeds ten):

```to-call
{"tool": "items_read", "select": "list", "args": {"ancestorId": "<rootId>", "modifiedBefore": "<now minus 30 days, ISO 8601>", "sort": "modifiedAt", "order": "asc", "limit": 11, "fields": ["modifiedAt"]}}
```

The root's pages (the number of pages is the answer's `page.total`, not the length of `items`, which a default page of 50 cuts off):

```to-call
{"tool": "docs_read", "select": "list", "args": {"rootId": "<rootId>", "kind": "page"}}
```

The shelves: the root's direct children, shown by title:

```to-call
{"tool": "items_read", "select": "overview", "args": {"anchorId": "<rootId>"}}
```

Show the counts (entries, new in 7 days, pages), the shelves, the recently modified entries and the untouched ones (title, short id, modified date). Omit an empty list. Use none of the dashboard headings below and none of their status words: this root has no phases, so no item is waiting, stuck or due.

## Board

The one board layout, for both session modes: what needs the user, the decisions, the open and paused runs, and the blocked work. It comes from one read. A board answer for the scope that is already in context is rendered, not read again (a director's Dashboard has made the read).

```to-call
{"tool": "report", "select": "board", "args": {"rootId": "<rootId>"}}
```

`<rootId>` is [Step 0.5](#step-05---project-scope-resolution)'s project rootId. Without one, leave it out and head the board `whole database`. A tag-scoped credential is `forbidden`: say so and render no board.

```
Board: <root short id | whole database>
Needs you:
  <label>: <count>  <id> <id> ...
Decisions: <pending> pending (unrouted <n>, director <n>, user <n>), <overdue> overdue
Runs: <runs.total>
  <runId> "<label>" <status> <pauseReason>  <role> <n>  ready <n>  inFlight <n>  waiting <n>  silentSeats <n>  decisions <decisionsOpen>
Blocked: <total> (<byReason reason> <n>, ...)
```

- `Needs you` holds one line per `attention` entry, in the order the answer gives them, with the label from the table below. With no entry, write `Needs you: nothing`.
- A kind lists at most 10 ids with the true `count`: write `+<n> more` for the rest. Decision ids are full UUIDs: show 8 characters and keep the full id for a call.
- A run's `<role> <n>` pairs are its `counts` (members by role). Write `-` for an omitted field: a run with no tracked frontier has no `counts`, `ready`, `inFlight`, `waiting` or `silentSeats`. Leave out an absent `pauseReason` or label.
- `silentSeats` and `orchestratorSilent` flag a run's seats and orchestrator as silent. The word "stalled" is kept for the health `stalled` items (open items missing notes).
- `runs.total` above the number of rows: say how many are shown. With no run, write `Runs: none`. Omit the `Blocked` line when `total` is 0.

| Kind | Label | In orchestration mode | In director mode |
|------|-------|-----------------------|------------------|
| `decision_unrouted` | decision, no answerer yet | offer the hand-off below | answer or escalate |
| `decision_waiting_user` | decision waiting on you | point at `/task-orchestrator:director`, which answers it | ask the user |
| `decision_waiting_director` | decision with the director | point at `/task-orchestrator:director` | answer or escalate |
| `decision_overdue` | overdue decision (also counted above) | name it first | escalate |
| `resumable` | answered, needs resume | `advance` op `transition`, `trigger: "resume"` | the director skill's After the answer |
| `run_paused` | run paused | name its `pauseReason`; `/task-orchestrator:director` lifts it | answer its decision, or resume a manual pause |
| `orchestrator_silent` | orchestrator silent | check the session that runs it | the Dashboard's orchestrator cell |
| `seat_silent` | silent seat on an item | `runs_read` `frontier` on the run | `runs_read` `frontier`, then tell the orchestrator |
| `blocked_manual` | blocked by hand | `items_read` `blocked` for the reason | `items_read` `blocked` for the reason |
| `blocked_resource` | blocked on a resource | `advance` `resume` once the resource is free | `items_read` `blocked` for the item |

**Director mode.** Work the decisions as the director skill's [Answering a decision](../director/SKILL.md#answering-a-decision) says. Nothing below is needed there.

**Reading a question** (on request, never for the whole board):

```to-call
{"tool": "decisions_read", "select": "list", "args": {"decisionIds": ["3f2a9c1e-7b4d-4c1a-9e2f-5a8b6c0d1e23"], "includeContext": true}}
```

**Handing decisions to the director** (orchestration mode). When the user says to hand these to the director, send one `decisions_write` call with one `delegate` element in `ops` per decision. The ids are the `decision_unrouted` ids; ids the user names replace them. Answering stays with the director or the user.

```to-call
{"tool": "decisions_write", "op": "delegate", "args": {"decisionId": "3f2a9c1e-7b4d-4c1a-9e2f-5a8b6c0d1e23"}}
```

Read each element's result and report one line:

- ok: the decision now waits on the director. One already handed over comes back unchanged.
- `forbidden` with `required` `human`, or `invalid_request` on `/decisionId` for a human caller: a human-only decision. It cannot be handed over; the user answers it (`/task-orchestrator:director`).
- `forbidden` with `required` `decide`: this credential lacks the `decide` capability. Say so and stop.
- `decision_closed`: already answered or withdrawn. Drop it.

---

## Step 0 - Mode Selection

| `$ARGUMENTS` | Mode |
|--------------|------|
| empty | **Lean** (default) |
| the literal word `board`, or a board request (show the board, what needs me, what is waiting on me, hand these to the director) | **Board** - Step 0.5, then only the [Board](#board) section, or the knowledge view on a [lifecycle-free root](#lifecycle-free-root) |
| the literal word `full` | **Full Inventory** |
| the literal word `all` | **Multi-Project** - one condensed section per known project root |
| anything else | **Scoped** - resolve to a UUID with `items_read` `search` (`query: $ARGUMENTS`, `limit: 5`, `kinds: ["item"]`); hits carry no depth, parent or type, so `items_read` `get` the top hits before preferring a root or container; if ambiguous, present matches via `AskUserQuestion` |

## Step 0.5 - Project Scope Resolution

- Check the SessionStart context, or the `Active project:` line the `director-context` hook re-injects after a compaction. A `## Project Scope` section (its `Active project:` line) carries a **project rootId**, which scopes reads (`ancestorId` / `anchorId`). A `## Personal Scope` section carries a **personal root**, which only anchors new items: in personal scope every call runs unscoped and the header says `personal scope - whole database`.
- Otherwise read the top-level `project.rootId` of `.taskorchestrator/config.yaml` (a file read).
- With no rootId from either path, every call runs unscoped: drop `ancestorId` / `anchorId` / `rootId` from the examples below.

Below, `"<rootId>"` marks a field you include only when a project rootId is known. Scoped mode resolves its own scope per invocation and ignores the project rootId.

---

## Lean Mode (default)

### Data collection (all parallel)

1. Non-terminal roots with `childCounts` roll-ups ([`items_read-overview`](../_generated/call-shapes.md#items_read-overview)). `excludeTerminal` keeps a terminal root that still has open descendants (active work parked under a done container) and drops the rest; `page.truncated` / `page.next` page it.

```to-call
{"tool": "items_read", "select": "overview", "args": {"excludeTerminal": true, "anchorId": "<rootId>"}}
```

2. Health: `data.active.items` (work and review, longest in the role first), `data.blocked.items`, `data.stalled`, `data.claimSummary` ([`items_read-context`](../_generated/call-shapes.md#items_read-context)). `blocked` holds explicit blocks (`blockType: "explicit"`, with `reason` and, for `awaiting_decision`, `decisionId`) AND open items with an unsatisfied dependency (`blockType: "dependency"`). Each `stalled` entry is `{id, title, role, missing[], guidanceKey?, skillPointer?}`.

```to-call
{"tool": "items_read", "select": "context", "args": {"ancestorId": "<rootId>", "limit": 100, "fields": ["ancestors"]}}
```

3. Recent transitions (the "where did I leave off" signal). The `history` select has no `ancestorId`: with no `itemId` it covers every item the caller may see, so the line is whole-tree even inside a project.

```to-call
{"tool": "items_read", "select": "history", "args": {"since": "<now minus 48h, ISO 8601>", "limit": 20}}
```

4. Ranked recommendations (the default `limit` is 1, so ask for 5). `fields: ["ancestors"]` supplies the Container column.

```to-call
{"tool": "items_read", "select": "next", "args": {"limit": 5, "ancestorId": "<rootId>", "fields": ["ancestors"]}}
```

5. The canonical source for queue children. Group rows by `parentId`; `page.total` is the true queued count. Subtract rows whose `type` or tag is `container` or `project` (a fresh container sits in `queue` until its first advance and would inflate `N queued`). When `page.truncated`, the headline count is approximate.

```to-call
{"tool": "items_read", "select": "list", "args": {"role": "queue", "limit": 200, "ancestorId": "<rootId>"}}
```

6. The true terminal count is `data.page.total`.

```to-call
{"tool": "items_read", "select": "list", "args": {"role": "terminal", "limit": 1, "ancestorId": "<rootId>"}}
```

**Headline counts come from these sources**, never from the overview payload (it covers the roots set only and may be truncated).

### Runs (from the board)

Make the [Board](#board) read in parallel with the reads above, and render its `Needs you`, `Decisions` and `Runs` lines when it holds a run or a pending decision. A run is a bounded pass over a set of items. Leave out the `Blocked` line and the `resumable`, `blocked_manual` and `blocked_resource` lines: Attention Required already lists those items.

### Blocked-item decisions

For each health `blocked` entry with `blockType: "explicit"` (cap 10), read the item's context. Its `item.blockedReason` repeats the block reason and `decisions[]` lists the decisions raised on it as `{id, class, status, option?}` (withdrawn ones left out). The question text is not in this view, so show the decision class and status; read a question on request as [Reading a question](#board) says. This read supplies `decisions[]` class and status only; whether the item is resumable comes from the `blocked` read below.

```to-call
{"tool": "items_read", "select": "context", "args": {"itemId": "<blocked item id>"}}
```

When health `blocked` holds an `awaiting_decision` entry, read `items_read` `blocked` once:

```to-call
{"tool": "items_read", "select": "blocked", "args": {"ancestorId": "<rootId>", "fields": ["ancestors"]}}
```

Each `awaiting_decision` entry carries a server-computed `resumable` (true when its blocking decision is no longer `open` or `acknowledged`). Answering a decision never resumes its item, so flag a resumable one and point at `advance` op `transition` with `trigger: "resume"`.

### Enrichment

- **Containers are shelves, not work.** Items with tag or `type` = `container` never count as active; exclude them from the In Flight list.
- **Active** = health `active.items` minus containers. **Blocked / stalled** = the health lists as they are. Items of a `lifecycle: none` schema have no role, so role-filtered lists and counts leave them out: the dashboard covers role-bearing work.
- **Workstreams** = non-terminal roots with children. Progress = `terminal / total` from `childCounts`, rendered `N/M terminal` (not `done`: the terminal bucket includes cancelled items). "Next up" = the highest-priority queue row from step 5 whose `parentId` is that root.
- **Standalone queue roots** group by kind: the `type` if set; else the first tag not in {`agent-observation`, `feature`, `container`}; else "Uncategorized".
- **Rollup threshold:** a group of more than 5 renders as a count line by kind, listing items only when priority is medium or higher or tagged `action-item`.
- **Hygiene candidates:** empty non-terminal containers; evident test artifacts (probe/smoke titles, `mtest-*` tags).

### Dashboard format

Render in this order; omit any section with no data.

```
## ◆ Work Summary

[One sentence: health and momentum.]

**N active · N blocked · N stalled · N queued · N terminal**

### ◉ In Flight
| ID | Item | Container | Status | Pri |
|----|------|-----------|--------|-----|
| `xxxxxxxx` | <title> | <parent title or —> | ◉ work | high |

↳ Recent: <up to 3 one-line transitions from history, newest first; omit if none in 48h>

### ⊘ Attention Required
| ID | Item | Container | Issue |
|----|------|-----------|-------|
| `xxxxxxxx` | <title> | <parent or —> | Blocked by: `<blocker-id>` <blocker-title> |
| `yyyyyyyy` | <title> | <parent or —> | Blocked (awaiting_decision): <class> <status>; resumable |
| `zzzzzzzz` | <title> | <parent or —> | Stalled: missing `<note-key>` |

### ▸ Recommended Next
| ID | Title | Container | Pri |
|----|-------|-----------|-----|

### ⟳ Runs
<the Board lines named under Runs above>

### ○ Backlog
**Workstreams**
| ID | Workstream | Progress | Next up | Pri |
|----|-----------|----------|---------|-----|

**<Kind>** (N): `id` <title> (pri) · ...           ← groups of 5 or fewer
**<Kind>** (N): X bug · Y optimization — highest: `id` <title> (pri)   ← groups of more than 5

### ✓ Terminal - N terminal items

↳ Hygiene: <N> test artifacts, <N> empty containers - candidates for bulk cleanup (batch-complete)
```

**Naming a dependency blocker.** `items_read` `blocked` (`ancestorId`, `fields: ["ancestors"]`) returns EVERY blocking dependency of each item as `blockers[{id, title?, role?, threshold, satisfied}]`; call it only when the health entries are not enough to name the blocker. **For an explicit block** the Issue text is `Blocked (<reason>)` with the reason read above.

**Lean-mode rules:**
- Target ~45 lines; rollups hold the budget.
- The Terminal section is one line (the step 6 count). No titles and no done/cancelled split; use `full` mode for that.
- The Hygiene line appears only when candidates exist.
- If In Flight, Attention and Recommended Next are all empty, say so in the health sentence ("Quiet board - nothing in flight...") instead of rendering empty sections.

---

## Full Inventory Mode (`$ARGUMENTS` = `full`)

Everything lean mode shows, plus the complete per-container inventory.

### Data collection

1. The compact roots list, **without** `includeChildren`; page with `cursor` (`page.next`) while `page.truncated`. Each root carries role, `statusLabel`, `childCounts`, tags and type but no subtree.

```to-call
{"tool": "items_read", "select": "overview", "args": {"limit": 200, "anchorId": "<rootId>"}}
```

2. **Per active container** (a non-terminal root whose `childCounts` show open children), in parallel, a scoped overview. It returns the container, its open children, and any terminal child that still holds open work; `childCounts` stays full. Each call is bounded to one container.

```to-call
{"tool": "items_read", "select": "overview", "args": {"itemId": "<root-id>", "excludeTerminal": true}}
```

3. Health, recommendations and the two role totals exactly as in lean steps 2, 4, 5 and 6.

**Never fetch every root's children in one call** (`includeChildren: true` across the whole tree): on a mature workspace the terminal subtrees exceed the tool-result ceiling. Terminal children are counted from `childCounts`, never enumerated; to see one container's completed items use Scoped mode on it.

### Gate rejections (only with the director profile's tools)

Skip silently without them. One director-profile read, default window 7 days:

```to-call
{"tool": "report", "select": "gates", "args": {"rootId": "<rootId>", "groupBy": "noteKey", "limit": 3}, "profile": "director"}
```

Render one line after Attention Required: `top gate rejections (7d): <noteKey> N, ...` from `data.items[]` (`key.noteKey`, `blocks`); omit it when `items` is empty.

### Note volume (only with the director profile's tools)

Skip silently without them. One director-profile read, default window 7 days:

```to-call
{"tool": "report", "select": "notes", "args": {"rootId": "<rootId>", "groupBy": "role"}, "profile": "director"}
```

Render one line after the gate-rejections line: `note volume (7d): <role> <bytes> (<share>%), ...` from `data.items[]` (`key.role`, `bytes`; the share is each role's `bytes` over the summed `bytes`), one entry per role; omit it when `items` is empty.

### Sections, in order

1. **Health Headline**, **Attention Required**, **Recommended Next**: as in lean mode.
2. **Project Inventory** - per active container, from its step-2 fetch:

   ```
   #### <Container Title> `<8-char-id>`
   <role-symbol> <role> · <N open> · <N terminal>

   | ID | Title | Status | Pri | Tags | Children |
   |----|-------|--------|-----|------|----------|

   ✓ N terminal - counted from childCounts, not listed
   ```

   - The table lists only **open** children (queue / work / review / blocked), sorted ◉ active, then ⊘ blocked, then ○ queue.
   - `<N open>` = queue + work + review + blocked from `childCounts`; `<N terminal>` = terminal.
   - **Children** = compact role summary `N○ N◉ N⊘ N✓` from the child's own `childCounts` (omit zero roles; `—` if childless).
   - **Tags** = the tags or `—`; traits append with a `▸` prefix, `needs-` stripped.
3. **Standalone Items** - non-terminal childless roots, grouped by the grouping key below.
4. **Terminal** - `### ✓ Terminal - N terminal` (N from the step 6 count). Split root-level terminal items by `statusLabel`: `**Completed containers:**`, `**Completed standalone:**` (+N more if over 5), and `**Cancelled:**` listed separately, never as completed work.
5. **Empty containers** - `**Empty (no items):** <title>, ...` at the end if any.

---

## Scoped Mode (`$ARGUMENTS` = UUID or title)

Use the resolved UUID as the scope for a full-inventory-style rendering of one subtree.

```to-call
{"tool": "items_read", "select": "overview", "args": {"itemId": "<parentId>"}}
```

Health runs with `ancestorId: "<parentId>"`; recommendations use `parentId: "<parentId>"` (direct children) or `ancestorId` (the whole subtree). Render the Full Inventory sections for that subtree only.

---

## Multi-Project Mode (`$ARGUMENTS` = `all`)

One condensed section per project anchor, for workspaces where several project roots share one database.

```to-call
{"tool": "items_read", "select": "list", "args": {"type": "project", "depth": 0}}
```

1. These are the anchors created by `/task-orchestrator:init`, `/adopt-project-scope` or by hand. An anchor tagged `personal-root` is the personal root; label it `(personal)`.
2. If none are found, say so and stop: "No project anchors found - run `/task-orchestrator:init` to bootstrap one, or use `/work-summary` (no arguments) for the whole-DB view."
3. For each anchor, in parallel: the anchored overview (`anchorId`, `excludeTerminal: true`), health with `ancestorId`, and `next` with `limit: 3` and `ancestorId`.

```
### ◆ <Project Name> (`<8-char-id>`)
N active · N blocked · N queued

**Attention:** <up to 2 blocked/stalled items, or "none">
**Next up:** <top next result, or "nothing queued">
```

Keep each section condensed - a cross-project scan, not a deep dive. Point at `/work-summary` for the full dashboard on any one project.

---

## Shared Rendering Rules

**Status symbols:** `✓` terminal · `◉` work/review · `⊘` blocked/stalled · `○` queue · `—` cancelled.

**Layout:** no emoji unless the user asks; use unicode anchors (`✓ ◉ ⊘ ○ ▸ ↳ ◆`). Lead a status report with a dashboard (`##` headers and tables). Use a `>` blockquote only for a decision or blocker that needs the user. Narrate a background operation on one line with a `↳` prefix. Put ids, tool names and status values in `inline code`. A completion reads ``✓ `d5c9c5ed` Design API schema -> completed``.

**Short IDs:** compact views already carry 8-hex ids; render them in backticks. Truncate full UUIDs (run ids, history `itemId`, `blockers[].id` from `items_read` `blocked`) to their first 8 characters. Use `—` for empty values, not `0`. Priority renders `high` / `med` / `low`.

**Grouping key** (standalone items, all modes): `type` if set; else the first tag not in {`agent-observation`, `feature`, `container`}; else "Uncategorized".

**statusLabel:** the role drives the symbol. Print the label only for a non-terminal item whose label differs from the role default; never on terminal items.

**Cancelled is not done:** wherever terminal items are broken down, count `statusLabel: "cancelled"` separately.

**Truncation:** if any response had `page.truncated` that paging could not resolve, end the dashboard with `⚠ showing X of Y` - never silently drop data.

**Observations:** sparingly. A healthy project needs zero.

### Internal: short ID to full UUID

Do NOT render a UUID table. Keep the short-to-full mapping as internal context; when the user cites a short id ("start `0499a6aa`"), resolve it silently from the data already collected (every id field accepts 8 hex characters; an ambiguous prefix is `ambiguous_id`).
