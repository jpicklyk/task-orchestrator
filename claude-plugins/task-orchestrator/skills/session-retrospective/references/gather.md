# Gathering scope and numbers

The detail behind Step 1 of the skill.

**Items.** Per `--run`: `runs_read` `get` (`rootId`, `scopeId`, `marks`), `seats` (`ended: true`) and `frontier`. Members are the distinct seat `itemId`s plus the frontier's `waiting` and `inFlight` ids, deduplicated on 8 hex characters; with none, the `scopeId` overview. A root UUID is the whole scope (`items_read` `list`, `ancestorId`, `limit: 200`, following `page.next` while a page is full). With neither, list `role: terminal` items modified in the last 24h under the project root (`## Project Scope` or `project.rootId`), else unscoped.

**Run marks.** `Run marks: <run8> <keys>` goes in `session-metrics`; `retro-retry` or `retro-failed` is a friction finding, `retro-skipped` reads "triaged low-signal". A run is **stale** only when the dispatch directive says its scope never completed or, for a manual run, when its `scopeId` item is not terminal, `runs_read` `list` (`rootId`) shows no open or paused run with that `scopeId` and its newest run closed over 7 days ago; a scope merely not terminal yet is not stale. A stale run's title is `[stale] Retrospective - ...`, its header `Stale: scope <8hex> never completed - not a delivery review`; 3d reads its unfinished items as abandoned.

**Numbers.** Run once, before the notes (helper: run-wave SKILL.md, Step 0); every figure comes from this JSON:

```
node "<helper>" retro-metrics --root <rootId> --run <runId> [--run <runId>]... [--session-dir "<dir>"]
```

**Notes.** Per item (20 at most) `get` only its closure-record note (`notePurposes` key; unmarked: `session-tracking`). Defect inputs:

- **Observations:** `list` `type: agent-observation`, `createdAfter` the earliest run `openedAt` (no `--run`: earliest in-scope `createdAt`, else now minus 24h), `fields: ["summary"]`, `limit: 200`, following `page.next` while a page is full; keep only rows whose title or summary names an in-scope id (8 hex compared; run labels of 8 or more characters count); skip `retro-reported`; `get` `observation-detail` (20 at most).
- **Review record:** only items with a fix cycle (`after A<n>`, or listed in `fixCycle.cycles`) or Deviations or Friction not `none` (at most 10): `get` the finding-dispositions note (unmarked: `orchestrator-confirmation`); for its `follow-up` and `accepted:` lines read the findings-register note once (unmarked: `review-checklist`, else the first review note).

A `measured: false` document or section is a gap: say so. No items in scope, or no closure-record note: exit with `No implementation run data found. Nothing to retrospect.`
