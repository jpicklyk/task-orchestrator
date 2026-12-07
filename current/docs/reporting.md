# Reporting

The `report` tool turns the server's own telemetry into aggregates: how the tools are used, where gates reject work,
where claims and leases contend, where calls are wasted, and what one subtree or one run cost. It is read-only and
answers with counts and ids, never a title, note body or call argument. The request and answer fields are in the
[API reference](api-reference.md#report).

`report` is served on the orchestration and director profiles and over REST (`POST /api/v1/ops/report`). A caller sees
only its own scope; `rootId` narrows an answer to one project root.

## Which select answers which question

| Question | Select |
|---|---|
| Which tools, hosts or principals make the calls, how often do they fail, how big are the answers? | `usage` |
| Which missing notes, types or traits make transitions fail? | `gates` |
| How many bytes of notes are written, by role, seat, key or type? | `notes` |
| Which items or resources are fought over by claims and leases? | `contention` |
| Are agents fetching more than they use, or hitting empty queues? | `waste` |
| How big is this subtree, how much is blocked, what did it cost? | `rollup` with `anchorId` |
| How did this run go: members, decisions, seats, attempts, cost? | `rollup` with `runId` |
| What needs attention now: waiting decisions, silent or paused runs, resumable and blocked items? | `board` |

```json
{ "select": "usage", "groupBy": "tool" }
```

```json
{ "select": "gates", "groupBy": "noteKey" }
```

```json
{ "select": "rollup", "runId": "7c0f3a91" }
```

Windows are half-open `[since, until)`; `describe` gives each select's default window and cap.

## Reading the numbers

- **Token figures are estimates**: response bytes divided by four, for comparing tools and hosts, not a tokenizer count.
- **Costs are lower bounds.** A rollup counts the calls it can attribute: calls naming the subtree, or calls made with
  the run's tokens. Work done without them is missed.
- **Types and traits are as of now.** `gates` and `notes` group by an item's current type and traits, not those it had
  at the time.
- **`waste` session signals are MCP-only**: REST calls carry no session.
- **Old windows may be partial.** Pruned data shows as `window.truncatedByRetention: true`, except on `rollup`, where
  a pruned source just reads low. A closed run's rollup is the snapshot taken at close, so it survives pruning. The
  retention settings are in [Data Retention](fleet-deployment.md#data-retention).
- **No time series.** `report` answers one window on demand; keep your own history to see a trend.
