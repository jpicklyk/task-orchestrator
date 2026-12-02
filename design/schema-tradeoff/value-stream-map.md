# Value stream map

What one item costs as it moves through the seats the schema declares: working time per seat, the waits between seats, and tokens, measured from run records. It is the evidence for the cost scenarios B1, B2 and B4 of [analysis.md](analysis.md). Token figures are counts by model, never prices.

## Sample and method

- **Runs:** the 14 most recent closed runs on the project root, 2026-11-30 to 2026-12-01 (a 15th, cancelled with no seats, is skipped). 28 items, all of type `feature-task`, under five parents. One further item from a fix run is listed in the data but kept out of the figures.
- **Not in the sample:** no `bug-fix` or `plugin-change` item, only two items with `needs-docs-accuracy-review`, and no feature-level review (see B4 below). Two days of runs is a small window; read medians as indications.
- **Time:** a run issues a batch of seats at once and records no start time (item `ef7c04ab`), so a seat's working time is inferred: its end minus the end of the previous seat on the same item, or minus its own issue time when it was issued later. A **hand-off wait** is the time between one seat's end and the next seat's issue on the same item.
- **Tokens:** from each item's `delegation-metadata` seat meters, as input + cache-write + output; cache reads are shown apart because they are an order of magnitude larger. Seven of the 14 runs recorded no meters for reviewer or fix seats, so item totals there are lower bounds.
- **Models in the sample:** planner opus at high effort; implementer and test author sonnet at medium; reviewer opus (effort not recorded); fix seats sonnet at high or xhigh.

## The feature-task stream

```
            batch issued at run open                         batch issued after the LAST implementer in the run ends
 queue      |------- work -------------------------------|   |---------- review ----------------------------------|
 Planner -> Implementer -> [Test author + extractor]  ..wait..  Reviewer -> Pass (74%)
                            only with needs-test-author          \-> Fail (26%) -> fix seat -> re-review -> ...
```

| Step | Working min, median (max) | Tokens, median (max) | Cache read, typical | Items |
|---|---|---|---|---|
| Planner | 12.0 (51.0) | 302k (1,168k) | 1.5-23M | 28 |
| Implementer | 12.9 (29.6) | 188k (548k) | 1-16M | 28 |
| Declarations extractor | not recorded | 60-135k | - | 17 |
| Test author | 5.0 (27.9) | 174k (670k) | 1-13M | 17 |
| Reviewer, first review | 4.4 (12.7) | 185k for one review (602k for three) | 2-8M | 27 |
| Fix seat | 2-21 | 94-253k | 1-2M | 13 items had one or more |
| Re-review | 0.5-2.5 (one 9.4) | in the reviewer total | - | 9 |
| **Hand-off waits per item** | **35.8 total (156.3)** | - | - | 28 |

Per item: median 4 seats (3 to 8 with fix seats), and a median of about 1.3M tokens on the 11 items with full meters (771k lower bound over all 28; largest 2.34M).

## What the map shows

1. **Waiting is longer than working, and it is a batch effect.** Median hand-off waits per item (36 min) exceed the median of any seat's working time, and the long waits all sit before the first review: a run issues reviewers only once every implementer in the run has ended. Two small items in one run did 3.6 and 5.5 minutes of planner and implementer work, then waited 154 and 156 minutes for their reviewer. After a Fail the waits are short (fix seats start 0.2-4.5 min later, re-reviews 0.3-9.9 min later). This is run scheduling, owned by run execution, not the schema; it is noted here because the schema's seat count is what the batch multiplies.
2. **The planner is the most expensive seat.** It has the highest median tokens (302k) and the largest cache reads (up to 23M), and it runs on the strongest model at high effort. Its cold reading is the largest too: about 29 KB of bound skills before the task itself ([coupling-matrix.md](coupling-matrix.md) "Cold reading per seat"), plus the item's notes and the code it reads to plan.
3. **The orchestrator adds a quarter to four fifths of a run's seat tokens.** On parent `1f7c67b2` the orchestrator's own meters per run were about 0.55M, 2.0M and 3.5M tokens (input + cache-write + output), against about 2.2M, 4.9M and 4.3M for all seats of those runs: 25%, 41% and 82% on top. Divided by the run's seat dispatches (11, 17 and 20), that is roughly 50k, 120k and 175k orchestrator tokens per hand-off. This is a rough figure from three runs on one parent, and it assumes the orchestrator's cost scales with dispatches; part of it is verify, wave-build and sweep work that does not. Each seat the schema declares therefore costs its own tokens plus a share of this.
4. **`needs-test-author` adds about 0.4-0.5M tokens and one seat per item, and its items failed first review less.** With the trait, the planner is larger (median 328k and 15.1 min, against 228k and 9.4 min without, since it also writes `test-plan`), and the test author (174k) and extractor (60-135k) are added. First reviews failed on 3 of 16 items with the trait (19%) and 4 of 11 without (36%). The sample is small and the items differ, so this is a lead for the walkthrough, not a measured effect.
5. **A failed review is cheap per seat and costly per cycle.** Fix seats and re-reviews are short (minutes), but each adds a hand-off and an orchestrator turn. 13 of 28 items had at least one fix seat; two items failed review twice.

## Scenario evidence

| Scenario | What the map adds |
|---|---|
| B1 (small child, at most two dispatches) | The smallest items in the sample (planner 2.8-4.3 min, implementer 0.8-1.2 min, reviewer 2.0-2.3 min, about 250-280k tokens of seats) still ran three seats and waited about 2.5 hours for review. Under the B1 target the planner seat (the costliest) and one hand-off go, and the orchestrator share with them |
| B2 (cold-start budget) | Planner cache reads of 1.5-23M and the 29-43 KB of bound skills and rules per seat are the measurable side of cold start; the planner, not the reviewer, is where a reading budget saves most |
| B4 (each kind of review once) | Child reviews cost a median 185k tokens and 4.4 min each; parent `1f7c67b2` had 9 children, so about 1.7M tokens of child review before its feature review. The feature review itself is not in the records: its reviewer ran outside a run and left no meters (the parent's `review-checklist` reached version 4). Its cost is a data gap the walkthrough has to estimate or measure |
| Seat count in general | Every seat costs its own tokens, a share of 50-175k orchestrator tokens, and a hand-off wait; so each seat the schema binds by default is a sensitivity point for cost |

## Data gaps

- No `bug-fix` or `plugin-change` items; one `bug-fix` from another project ran planner, implementer, extractor and test author for about 681k tokens before review, which suggests the same shape.
- Reviewer and fix-seat meters missing in 7 of 14 runs; multi-review items have one combined reviewer meter.
- No meters for feature-level reviews, which run outside a run.
- The extractor has no seat row, so its time is not recorded.
- All times are inferred (no seat start time, item `ef7c04ab`).
