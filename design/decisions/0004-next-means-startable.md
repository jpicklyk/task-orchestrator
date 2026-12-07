# 0004 `next` returns an item a build seat can start now

**Status:** Accepted | **Date:** 2026-11-23, amended 2026-11-26 | **Source:** Entry Skills Design, call 7; [GLOSSARY.md](../../GLOSSARY.md) "Building item". Amendment: Boundary analysis 2026-11-26, pass 10 decisions (plans/boundaries/README.md, not tracked), decision G11, and pass 11 (plans/boundaries/11-next-ordering.md, not tracked), owner decision options A and E.

**Amended 2026-11-26:** "Reopen when" is reworded to a trigger anyone can observe; the hold on ordering and traversal stays. Why: "the owner reopens" gave no one a sign to look for. Also amended 2026-11-26 (pass 11, owner decision): the hold narrows to traversal. An item's `rank` is a sort key within the default order, not a new kind of `next` ([0013](0013-sibling-rank.md)), so eligibility and the one meaning of `next` are unchanged. Why: a stated order among items of equal priority had no home but a `blocks` edge, and rank orders the startable set without holding anything back.

## Decision

By default `items_read next` returns only items a build seat can start now: a leaf, a building item, in queue, unblocked and unclaimed. The opt-outs are `includeParents` and `builds: false`. `claim` by selector shares the same eligibility; claim by item id is unchanged. It ships in 4.x as a fix. A server-side notes-filled condition and its filter (formerly `refined`) were planned as a second phase and are parked, see below.

## Context

`next` returned containers, parents and items with unfilled queue notes, so ralph, the run-wave frontier and the post-plan route each had to filter after the fact, and each did it differently. The fix belongs in the one service every caller already uses, not in each caller.

## Alternatives rejected

- **Filter in each caller (ralph, run-wave, post-plan).** That is what leaked: three copies of one rule.
- **Several kinds of `next` (graph order, breadth or depth).** Raised later and held by the owner until evidence asks for it. This record covers only eligibility. Rank is not one of these kinds: it orders the items `next` may return and never changes which ones it may return ([0013](0013-sibling-rank.md)).

## Consequences

- Fixes ralph, the run-wave frontier and post-plan route 3 together.
- An item that builds nothing (a question to be ruled, a container) is never handed to a build seat.

## Parked: server-computed notes-filled state (2026-12-05)

The owner renamed the "refined" state "notes filled" (every required queue-phase note has a body that is not blank; a schema-free item counts) and removed the glossary entry, since a plain phrase needs none. The owner parked the server half of it: the storage and a notes-filled filter on `next` and `list`, which this record's decision text still calls the `refined` filter. The phase gate already refuses a seat on an item with missing notes, no recorded failure shows a seat dispatched on an unready item, and whether a note is good is judgement the server cannot make. The plugin instead holds one shared notes-filled definition that ralph, the run-wave frontier and post-plan route 3 read. Reopen the server half when an `agent-observation` records a seat dispatched on an unready item.

## Reopen when

For traversal: an `agent-observation` or an improvement proposal records that the user had to name the next item across parents, because priority, rank and dependency edges could not say "finish this parent first".
