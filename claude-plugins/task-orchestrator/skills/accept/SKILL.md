---
name: accept
description: "Takes the user's verdict on a finished item: shows one card (review, findings, build, open decisions), records a yes as the acceptance decision or sends the item back through a fix cycle, and hands an accepted item on to Ship. Use when the user says: accept, accept this item, sign off, is this done, send it back, or when a finished item is waiting for acceptance."
argument-hint: "[item id or title]"
---

# Accept

One item, one card, one verdict: a yes or a send-back. On a type with an acceptance gate (a served note entry with `satisfiedBy`) the verdict is an answered decision, and that decision's shape is this skill's: the class and option keys from the served `satisfiedBy` (`decisionClass`, `options`, `conditionalOptions`), the dedupe keys and the claims format. Shapes are in [`_generated/call-shapes.md`](../_generated/call-shapes.md); ids below are 8-hex shorts.

## Director mode

In director mode the director does not read notes, run the build or write items: send the card, the raise and everything after the answer to the run's orchestrator, or to ONE background `Agent` (`run_in_background: true`, `model` and `effort` set) that runs the steps below and returns the card text and the decision id, never note bodies. The director gives the answer (Step 4) on its own connection. A background agent dispatched by a director is not in director mode: it runs the steps below.

## Step 1 - Ready

Resolve the argument to one item (`items_read` `search`; ask when several match). Read its schema and its gate:

```to-call
{"tool": "items_read", "select": "schema", "args": {"itemId": "4b7d0e19"}}
```

```to-call
{"tool": "items_read", "select": "context", "args": {"itemId": "4b7d0e19"}}
```

The item is ready when all of these hold. Otherwise name the one that does not and stop.

- Its role is `work` or `review`.
- `transitions.start` is `terminal`.
- `gateStatus.missing` holds nothing but the key of the entry with `satisfiedBy` and the key of the note with `purpose: ship-record`.

A type with no `satisfiedBy` entry has no acceptance gate. The card and the send-back work the same; a yes records nothing, so skip Steps 3 and 4 and go to Step 5.

For an item that is a member of an open run, read [Open run](#open-run) before any write.

## Step 2 - The card

First withdraw any decision of the class keyed `<short>:orchestrator:accept-*` that is still `open` or `acknowledged`: it is a card nobody answered, and while it is pending the last line fails and a conditional option cannot count.

```to-call
{"tool": "decisions_read", "select": "list", "args": {"itemId": "4b7d0e19", "class": "acceptance"}}
```

```to-call
{"tool": "decisions_write", "op": "withdraw", "args": {"decisionId": "5c2e9a40"}}
```

The card is four lines, each pass or fail. A note is found by its `purpose` in the served schema; a type that marks none is read under the key `review-checklist` (findings-register), `orchestrator-confirmation` (finding-dispositions), `session-tracking` (closure-record) or `amendments` (fix-cycle-rulings). The three formats are the rules `grammar.findings-register`, `grammar.finding-dispositions` and `grammar.closure-record` (`config` `rules`).

1. **Review.** The findings register's verdict is `Pass` or `Pass with observations`, or `Fail` on work no re-check applies to (rule `orchestration-discipline` point 2) with every `B<n>` `fixed` in the dispositions note. A type with no review-phase note besides the `satisfiedBy` entry has no review phase, and the line passes. A review phase with no register fails.
2. **Findings.** The dispositions note ends `<N> of <N> disposed`, where N covers every finding id of the register. With no finding ids there is nothing to dispose, and the line passes.
3. **Build.** HEAD is the HEAD of the item's worktree as the run folder's `plan.json` names it, else of the checkout. The closure record's `Verified: <command> green at <sha>` passes when `<sha>` is HEAD. When it is not, run that recorded command once at HEAD and take its result. With no recorded command the line fails; run nothing else.
4. **Decisions.** Nothing about the item or below it waits for an answer:

```to-call
{"tool": "decisions_read", "select": "list", "args": {"ancestorId": "4b7d0e19", "status": ["open", "acknowledged"]}}
```

Show the item's title and id, HEAD, the four lines (a failing one with its reason) and what a yes does (Step 5).

## Step 3 - Raise

Raise as the card is shown, with a new dedupe key on every pass: `<short>:orchestrator:accept-<n>`, where n is 1 plus the number of the item's decisions of the class already keyed `accept-*`, in any status (follow `page.next`). The options are the served `options`, then the served `conditionalOptions`, then `send-back`. `block` is false: a blocked item is not ready.

```to-call
{"tool": "decisions_write", "op": "raise", "args": {"class": "acceptance", "itemId": "4b7d0e19", "dedupeKey": "4b7d0e19:orchestrator:accept-1", "block": false, "question": "Accept 4b7d0e19 (Backoff policy)?", "options": [{"key": "accept", "label": "Accept", "consequence": "The item is accepted and moves on to Ship"}, {"key": "accept-on-green", "label": "Accept on green", "consequence": "Counts only with nothing pending under the item"}, {"key": "send-back", "label": "Send it back", "consequence": "A fix cycle addresses the reason"}], "context": "Verify: <command> green at 1a2b3c4\nFindings: 3 of 3 disposed, verdict Pass with observations\nDecisions open: none", "links": [{"kind": "commit", "ref": "1a2b3c4d5e6f7a8b"}, {"kind": "note", "ref": "item:4b7d0e19#review-checklist"}, {"kind": "note", "ref": "item:4b7d0e19#orchestrator-confirmation"}, {"kind": "note", "ref": "item:4b7d0e19#session-tracking"}]}}
```

The server counts an acceptance only when the request holds these claims, so every raise fills them:

- `Verify: <command> green at <sha7>` or `Verify: <command> red at <sha7>`; `Verify: not run at <sha7>` with no recorded command.
- One `Findings:` line: `Findings: <disposed> of <ids> disposed, verdict <verdict>`, or `Findings: no review phase`, or `Findings: no findings register`.
- `Decisions open: none`, or the open ids.
- `links`: the `commit` link to HEAD, then the register, dispositions and closure-record notes that exist.

## Step 4 - Answer

The verdict is the user's. Answer in the main session on the director profile's connection, with no token. With no director connection, say so and leave the decision open.

**A yes** takes the first of the served `options`, with `decidedBy` `user` and the user's words, verbatim, as `rationale`:

```to-call
{"tool": "decisions_write", "op": "answer", "args": {"decisionId": "7d31c8f2", "option": "accept", "decidedBy": "user", "rationale": "yes, ship it"}, "profile": "director"}
```

**A grant** that applies ([Record a grant](#record-a-grant)) and four passing lines answer the first conditional option without asking, with the rationale `Grant <id8>: "<words>"`:

```to-call
{"tool": "decisions_write", "op": "answer", "args": {"decisionId": "7d31c8f2", "option": "accept-on-green", "decidedBy": "user", "rationale": "Grant 2f8a61bc: \"yes, and accept on green\""}, "profile": "director"}
```

With a failing line, show the card; a yes then takes an unconditional option. Never answer a conditional option without a grant. `forbidden` means the class wants a human credential: leave the decision open and say the user answers it.

**A send-back** answers `send-back` with the user's words, then follow [Send back](#send-back).

After a yes, write the acceptance note, under the served key and role of the `satisfiedBy` entry. The decision fills the gate; the note is the record a reader sees.

```to-call
{"tool": "notes_write", "op": "upsert", "args": {"itemId": "4b7d0e19", "key": "acceptance", "role": "work", "body": "Decision: 7d31c8f2, option accept\nWords: \"yes, ship it\""}}
```

## Step 5 - Hand to Ship

A yes flows on with no separate entry. Find which of these the item is, from the run folder or, with none, from the server ([Open run](#open-run) says how):

| The item | What to do |
|---|---|
| A plan item of a closed run | Send the `ship` event, `{"event": "ship", "items": ["<short>"]}`, as [Ship](../run-wave/references/post-run.md#ship) describes, to the run folder or, when it is gone, to one `step --ship` rebuilds. Ship completes it after the merge, ship record or not. |
| A member of an open run | The run's orchestrator sends `ship` after the close. Tell it. |
| Not a plan item of any run (a run's parent is not), and the type has a note with `purpose: ship-record` | Rebuild a folder with `step --ship` and no `run`, then send `ship` to it, as [Ship](../run-wave/references/post-run.md#ship) describes. |
| The same with no ship-record note | Complete it with the call below. |

```to-call
{"tool": "advance", "op": "transition", "args": {"itemId": "4b7d0e19", "trigger": "start"}}
```

Never send `start` for an item Ship will ship: a terminal item gets no accept steps. The server closes an auto parent by itself. A gated parent held by its gate is named to the user next; its own acceptance sends its own `start`.

## Send back

The item stays in its role. The orchestrator writes the reason as ruling `A<n>` in the note with `purpose: fix-cycle-rulings` (with none, as a `## Amendment A<n>` section of the item's planning note), token-less, before a fix run opens. Then:

- A run item follows the **Fallback** recipe of [post-run](../run-wave/references/post-run.md), steps 1-6, reseating the implementer base with `reseat --cause carry-in`, whose prompt cites ruling `A<n>`.
- Any other item goes back to its builder with the ruling, as `task-orchestrator:orchestrate` says for a fix.

When the fix has landed, run this skill again: the next pass raises under the next `accept-<n>`.

## Open run

The run folder is `<scratchpad>/run-wave/<runId>`. Its id comes from the pointer line `run-wave: <runId> run=<server id> parent=<role>` on the parent's note with `purpose: run-pointer` (else the `run-pointers` or closure-record note). The item is a member when its short id is in that folder's `plan.json`, and `runs_read` `get` on the server id says whether the run is open:

```to-call
{"tool": "runs_read", "select": "get", "args": {"runId": "8e0b7a11"}}
```

With no folder here, the item is a plan item of the run when `runs_read` `seats` with `ended: true` lists a seat on it, and a write refused `note_owned_by_other` names an open run.

For a member of an open run, a readable `tokens/coordinator.token` in the run folder is the `seatToken` of the withdraw, the raise, the note and the `advance`. With no readable token, hand those steps to the run's orchestrator. The answer is still given here, token-less. Never print the token.

## Record a grant

A conditional grant is the user's acceptance given ahead, in their own words (for example "yes, and accept on green"), usually with the plan. Approving a plan, a plain yes or a permission mode is not one. Only words that grant it are recorded, once per item, and only on a type that serves `conditionalOptions`. n is 1 plus the item's earlier `grant-*` decisions:

```to-call
{"tool": "decisions_write", "op": "raise", "args": {"class": "acceptance", "itemId": "4b7d0e19", "dedupeKey": "4b7d0e19:orchestrator:grant-1", "block": false, "question": "Accept 4b7d0e19 ahead, if its card passes?", "options": [{"key": "accept-on-green", "label": "Accept on green", "consequence": "Accepted without asking when all four card lines pass"}, {"key": "ask", "label": "Ask when it is done", "consequence": "The card is shown and a verdict asked"}], "context": "Offered with the approved plan. Applies only if the review passed, the findings are disposed, the build is green at HEAD and no decision is open.", "links": [{"kind": "item", "ref": "4b7d0e19"}]}}
```

```to-call
{"tool": "decisions_write", "op": "answer", "args": {"decisionId": "2f8a61bc", "option": "accept-on-green", "decidedBy": "user", "rationale": "yes, and accept on green"}, "profile": "director"}
```

If the answer cannot be given, withdraw the raise and tell the user no grant is recorded.

The record is provenance only: it carries no claims, so it never fills the gate, and the answer of Step 4 supersedes it. A grant applies when it was answered after the item last left terminal (`items_read` `history`) and no `send-back` answer of the class is newer.
