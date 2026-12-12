# Retrospective metrics reference

What `run-planner.mjs retro-metrics` reads and how its figures are defined. The skill's Step 1 runs the command once and reads its numbers from the one JSON document (`run-wave/retro-metrics-v1`); nothing here is computed by hand. This file is the grammar and the thresholds behind that document.

Contents: [The command](#the-command) | [Provenance grammar](#provenance-grammar) | [Legacy forms](#legacy-forms) | [Layer meters](#layer-meters) | [Fix-cycle cost](#fix-cycle-cost) | [Failed reviews](#failed-reviews) | [Session coverage](#session-coverage) | [Note volume](#note-volume) | [Defects](#defects) | [The retrospective's own cost](#the-retrospectives-own-cost) | [Troubleshooting](#troubleshooting)

## The command

```
node "<helper>" retro-metrics --root <rootId> [--run <runId>]... [--item <itemId>]... [--session-dir <dir>] [--config <path>] [--since <ISO>] [--self-only]
```

`<helper>` is resolved as in the run-wave SKILL.md, Step 0. The command exits 0 with one JSON document and exits 2 only for a bad argument. Without a REST API the document is `{contract, measured: false, reason}`. A read that fails marks its own section `{measured: false, reason: <code>}` (or lands in `gaps`) and the other sections continue. `--self-only` answers `{contract, self}` alone (Step 8b).

| Member | Content |
|---|---|
| `delegations[]` | per item: `form` (`structured`, `legacy`, `none`), `seats` (`seat`, `type` with the `-a<n>` suffix stripped, `model`, `effort` or null), `isolation`, `extraSeats` |
| `perRun[]` | per run: `adapter`, `agents`, `tokens`, `cacheRead` (`known` sum, `unknown` count), `duration`, `orchestratorTurns` |
| `perLayer[]` | per run with a layer line: rows `seats`, `coordinator`, `session` with the four meters, `tokens`, `unknown` |
| `fixCycle` | `cycles`, `loopTokens`, `runTokens`, `loopShare`, `unknownTokenSeats`, `findings` |
| `reviewFails` | the failed reviews read from `review-fail=` lines: `fails`, `byClass`, `byRuler`, `fixSeats`, `fixRounds`, `fixSeatsPerFail`, then `perRun[]`, `perItem[]` and `rows[]` (see [Failed reviews](#failed-reviews)) |
| `sessionCoverage` | one row per agent class, `main`, `recorded`, `total`, `pct`, `unlabelledAgents` |
| `noteVolume` | `window`, `reviewShare`, `reviewChecklistAvgBytes`, `largest`, `workAvgBytes`, `overruns`, `rewrites`, `baselines` |
| `refusals` | guard refusals over the window (see [Refusals](#refusals)): `window`, `rootId`, `refusals`, `ruleDigests`, `rejections`, `overflow`, `byCheck`, `byCheckPartial`, or `{measured: false, reason}` |
| `defects[]` | `item`, `component`, `tool`, `op`, `code`, `message`, `fingerprint` |
| `notePurposes[]` | per item: `item`, `keys` (the note key of each purpose) |
| `purposeFallbacks[]` | one line per item type read under a legacy key |
| `self` | the retrospective's own cost, or `{measured: false, reason}` |

Every token figure is the non-cached measure (input + cacheWrite + output) with cacheRead kept apart. `unknown` is a gap, never zero.

Notes are found by the `purpose` their schema entry declares. For one release an unmarked purpose is read under its old key: closure-record `session-tracking`, dispatch-provenance `delegation-metadata`, findings-register `review-checklist`, finding-dispositions `orchestrator-confirmation`, fix-cycle-rulings `amendments`.

## Provenance grammar

A dispatch-provenance note whose first line matches `^adapter=\S+( [a-z-]+=\S+)+$` is a structured provenance line, not legacy prose: split on spaces, then each token on `key=value`. Each `seat:model` pair inside `seats=` is one delegation, typed by seat rather than guessed from prose: planner is architecture on opus; implementer and test-author run on sonnet; declarations-extractor is code reading on sonnet; reviewer runs on opus; any other seat is recorded but not scored. `isolation=` gives the isolation. `model=` is ignored whenever `seats=` is present. Field order is fixed: `adapter= run= seats= model= isolation= agents= tokens= duration= deferred= in-run-edges= orchestrator-turns=`. Example:

```
adapter=claude-workflow run=r-20260928-b2d seats=planner:opus,implementer:sonnet,declarations-extractor:sonnet,test-author:sonnet,reviewer:opus model=sonnet isolation=worktree:.claude/worktrees/feat-b2-front-door agents=5 tokens=384010 duration=unknown deferred=0 in-run-edges=1 orchestrator-turns=3 meters=10/280000/3500000/104000 seat-meters=planner:2/30000/200000/9000,implementer:3/90000/1500000/40000,declarations-extractor:1/20000/100000/5000,test-author:2/80000/900000/30000,reviewer:2/60000/800000/20000
```

Optional tails:

- `efforts=<seat>:<effort>,...` (`low`, `medium`, `high`, `xhigh`, `max`; a seat absent from it had none recorded), `effort-source=transcript|assigned|mixed` (`transcript`: read from the seat's own transcript, the effort it ran at; `assigned`: the plan's dispatch effort only, which proves nothing about the run), `effort-substituted=<seat>:<requested>,...` (seats whose observed effort differs from the assigned one).
- `tokens=` is the non-cached transcript total of the line's seats and `unknown` when any seat lacks meters. `duration=` reads `unknown` (there is no per-seat source).
- `meters=<input>/<cacheWrite>/<cacheRead>/<output>` (the item's sum, or `unknown`) and `seat-meters=<seat>:<i>/<cw>/<cr>/<o>,...` (in `seats=` order; a seat with no meters is `<seat>:unknown`) carry the four transcript meters, so cache read is reported on its own and never added to `tokens`.
- `substituted=` is an allowlist substitution, not a misalignment. `model-source=self-report` is noted apart from the misalignment count.

An optional second line `extra-seats=<seat>:<model>:<tokens>:<effort>:<cause>:<input>/<cacheWrite>/<cacheRead>/<output>,...` lists seats dispatched outside the run. A six-field row carries its four meters, which belong to the item's seats layer. A five-field row (an older note) has none, and a three-field `<seat>:<model>:<tokens>` row has no effort or cause: both read `legacyBasis` and stay out of the sums. A seat is typed after stripping a trailing fix-cycle suffix `-a<n>` (`reviewer-a1` is a reviewer). `cause` is `review`, `test`, `carry-in` or `breach`; `tokens` is the non-cached sum of the seat transcript's meters (never the Agent-reported figure).

Then one line per failed review cycle, `review-fail=A<n> class=<mechanical|ruling-needed> ruled-by=<seat|orchestrator> fix-seats=<seat>,...|none run=<runId> reason=<text>` (record 0025): the class the run's `review-outcome` judgement gave the Fail, who ruled it (the item's planner seat where it declares one, else `orchestrator`; a mechanical Fail reads `orchestrator`), the fix seats dispatched for cycle `A<n>` (`none` when none was dispatched; on a parent's line each is `<child-short>:<seat>-a<n>`, the child's seat that fixed a feature-review finding) and the one-line reason, escaped like every value (spaces as `%20`) and always last. A parent's note may hold such a line without a grammar line above it; `retro-metrics` reads the lines of every item it gathers, whichever line they sit on, and they are never read as an `extra-seats` row. Example:

```
review-fail=A1 class=ruling-needed ruled-by=planner fix-seats=planner-a1,implementer-a1 run=r-20260928-b2d reason=B2%20changes%20the%20oracle%20of%20AC%203
```

## Legacy forms

- **Prose.** Free-form text naming model and isolation reads `form: legacy`. A run that mixes both forms scores both.
- **`see:<short>`.** A pre-4.0.1 note may read `tokens=` or `duration=` as `see:<short>`: the run total lives on that item, so it counts once per run and is never summed per item. From 4.0.1 on `see:` is never written.
- **Five- and three-field `extra-seats` rows**, as above.
- **No note.** An item without a dispatch-provenance note reads `form: none`; the delegation score is skipped for it. A note holding only `review-fail=` and `layer-meters=` lines (a parent's, with no grammar line and no prose) records no delegation and reads `form: none` too. These two kinds of line are set aside before the form is read: the first other line decides `structured` or `legacy`, so prose beside them is still `legacy`.

## Layer meters

A line `layer-meters=<layer>:<i>/<cw>/<cr>/<o>,... run=<runId>[ session-window=run|whole-session]` (on the run's target parent's dispatch-provenance note, one per run id, or in the run report) is the cost of the two layers above the seats: `coordinator` (the tier-2 or tier-2b orchestrator's own transcript) and `session` (the launching session's transcript; `session-window=run` when limited to the run window, `whole-session` when no window flag was given or no usage line carried a timestamp). It is layer cost, not a delegation, and is not scored. `<layer>:unknown` is a gap. The `seats` row of `perLayer` is the sum of the run's item `meters=` tails plus the six-field `extra-seats` meters; a run with no layer line has no `perLayer` rows.

## Fix-cycle cost

A failed review or test sends the fix to a fresh seat at a raised effort (base effort plus a step of 1 plus the seat's earlier review or test cycles, capped at the ceiling), so the failure loop is measured. The loop is every `-a<n>` extra-seats row with cause `review` or `test`: the amending planner, the implementer, the test author and the re-review of each cycle `A<n>`. Carry-in and breach rows are reported apart and are not in the loop. For a fix-cycle run (`<runId>-a<n>`) the figures cover the base run's whole loop, every cycle so far.

`fixCycle` carries: per cycle the item, cycle number, cause, seats, model, effort, tokens and verdict (the word of the `Review: <verdict> after A<n>` line of the item's closure-record note, else, for a `Review: pending - verdict in <key>` line, the last verdict of the note it names, read by the `retro-metrics` command and applied to the item's last cycle; the `after A<n>` word is kept as written, and the pending path takes the register's parsed verdict, a `REVIEW_VERDICTS` value, so `Verdict: Pass` arrives as `pass`); `loopTokens`; `runTokens` (the run's `tokens=` plus every `extra-seats` row); `loopShare` (loop over run, a fraction); `unknownTokenSeats` (rows reading `unknown`).

Raise a finding when any of these holds. They are starting thresholds to revisit after a few runs; the lever is `escalation.ceiling` in the plugin's dispatch policy (one level lower cuts the most expensive step):

- Loop tokens exceed 25% of the run's tokens (`fixCycle.findings` carries `loop-share-over-25pct`).
- The loop's share rose across the last three retrospectives (read from the `fix-cycle-cost` trend's evidence notes).
- Cycles at the escalation ceiling pass no more often than cycles one level below it.

Rows from before effort and cause were recorded have three fields and count toward tokens but not toward by-effort pass rates; say so beside the figures.

## Failed reviews

`reviewFails` is read from the `review-fail=A<n>` lines of every gathered item's dispatch-provenance note (the grammar above): one row per item, run and cycle (a repeated line counts once; the line's `run=` wins over the item's run, `unknown` when neither is known). A row carries `item`, `run`, `cycle`, `class`, `ruledBy`, `fixSeats` (the list; `none` reads `[]`) and `reason`; a line missing a field reads `unknown` for it.

- `fails`: the number of rows. `byClass`: Fails per class (`mechanical` and `ruling-needed` always present, any other value added as read). `byRuler`: Fails per `ruled-by` value.
- `fixSeats`: the fix seats dispatched for them, summed over rows. `fixRounds`: the Fails that dispatched at least one fix seat. `fixSeatsPerFail`: `fixSeats` over `fails` (null with no Fail).
- `perRun[]` and `perItem[]` hold the same five figures per run and per item (`run` or `item` first). A parent's feature-review Fail counts under the parent item, its fix seats named `<child-short>:<seat>-a<n>`.

The counts say how often a review failed and who had to rule; the loop's token cost stays in `fixCycle`. A cycle in `fixCycle.cycles` and a row here share the item and the cycle number.

## Session coverage

`sessionCoverage` is the session sweep (`session-meters`) summarised: one row each for `seat`, `lane`, `red-proofs`, `retrospective`, `coordinator`, `research` and `unlabelled` (a class absent from the sweep reads 0), then `main` (null reads unknown). `recorded` is the summed `tokens` of the agent rows whose label `<name>:<short>` is recorded: `<short>` is a run member (the target parent for `reviewer:`) whose dispatch-provenance note names `<name>` in `seats=` or as an `extra-seats` row seat. `total` is the summed `tokens` of all agent rows (`main` is in neither), `pct` is `recorded` over `total` (null when `total` is 0). `unlabelledAgents` lists each unlabelled agent by label, `(no description)` for a null label. Figures are token volume by meter and model. The red-proof `agent-meters=` lines on the wave parent are listed beside the table; they are not in the recorded set.

## Note volume

Read over REST at `POST /api/v1/ops/report`, select `notes`, grouped by `role` and by `noteKey`, following `page.next`. The window starts at `--since`, else at the `createdAt` of the newest `session-retrospective` item whose title holds the project name or root id, else 7 days ago, moved back to the earliest analysed run's `openedAt` when `--run` is given and that is earlier, and is never longer than 31 days. `maxLength` per note key comes from the resolved schema of each member type. `reviewShare` is the review role's share of all bytes; `reviewChecklistAvgBytes` is the average write of the findings-register note (rows pooled, bytes over writes, when types name it differently); `overruns` lists the note keys whose largest write exceeds the smallest `maxLength` among the member types that declare the key (the report groups by one dimension, so a write carries no type), with `capsByType` added when those caps differ (advisory under the default `warn` mode; `reject` refuses the write). The report counts every `note.upserted` write, so a rewrite counts again and `avgBytes` is per write; say so beside the figures when `rewrites` is not small. `baselines` echoes the project's dated figures from `extensions.claude-code.retrospective.baselines` in its `.taskorchestrator/config.yaml` (null when absent); compare against them and say what moved.

## Refusals

With `--root` and a server that lists `refusalLog`, one `report` `refusals` read over the same window as `noteVolume`. Hook refusals carry no run stamp, so the window counts every session on the root, not only the analysed run: say so beside the figures. `refusals`, `ruleDigests` and `rejections` are the served groups (`{total, items}`, at most 50 groups each). `byCheck` sums `refusals.items` over seat by `(point, check)`, largest first. `byCheckPartial` is true when `refusals.total` exceeds the rows served, and `overflow` true when a session or root reached its refusal cap: in both, counts are lower bounds. Reasons for an unmeasured section: `no --root`, `server without refusalLog`, or the error code of the read; none of them is a `gaps` entry.

## Defects

A closure-record entry `defect: <tool>, <op>, <code>, <message>` records one server or plugin defect; the message ends at the next `defect: `, at `; ` or at the end of the line. `component` is `server` when `<tool>` is one of the server's tools, else `plugin`. The fingerprint is `to-bug-` plus the first 8 hex characters of the sha256 of `component|tool|op|code|<normalised message>` (lowercased): the message is lowercased, a token holding a slash or backslash becomes `<path>`, a UUID or a hex run of 8 or more characters becomes `<id>`, a digit run becomes `<n>`, whitespace collapses.

## The retrospective's own cost

`self` is the retrospective agent's own transcript, found by its label `retrospective:<first 8 characters of the first run id>` in the `--session-dir` sweep: `tokens`, the four meters, `wallMs` (last minus first usage-line timestamp), and `analysedShare` (its tokens over `fixCycle.runTokens`). It is partial, because the transcript is still being written when the number is read; Step 8b re-reads it with `--self-only` after the last write. Without a label or a session folder it reads `{measured: false, reason}`.

## Troubleshooting

No closure-record notes: the items' schema does not require one. A run dispatched again: its `retro` mark is missing (REST-only), so run `retro-ack.mjs --run <runId>` by hand. Another project's items: set `project.rootId`, pass the root UUID or `--run`.
