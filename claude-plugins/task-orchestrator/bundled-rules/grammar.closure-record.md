# grammar.closure-record

The format of the note whose purpose is closure-record: one labelled line per label, each at the start of its line.

1. **Labels, in this order.** `Outcome:`, `Commits:`, `Verified:`, `Deviations:`, `Friction:`, `Observations:` (only when there is one), `Follow-ups:`. Each label is written once.
2. **Outcome.** `success`, `partial` or `failure`; `implemented, review pending` on an item that has a review phase; `stopped: <reason>` when the run stopped the item.
3. **Commits.** `Commits: <sha>` or `Commits: <sha>..<sha>`.
4. **Verified.** `Verified: <command> green at <sha>`, `Verified: <command> red at <sha>` or `Verified: not run (<why>)`.
5. **A clean record.** `Outcome:` starts with `success` or `implemented`, and `Deviations:` and `Friction:` are each `none` (any case, one trailing period allowed). A missing line is not clean.
6. **A defect in Friction.** `defect: <tool>, <op>, <code>, <message>`. Entries are separated by `; `. An entry with fewer than four parts is not read as a defect.
7. **A review-phase item** ends the record with `Review: pending - verdict in <findings register key>`.

## Examples

A clean record of an item awaiting review:

```text
Outcome: implemented, review pending
Commits: 1a2b3c4d
Verified: node --test hooks/tests/*.test.mjs green at 1a2b3c4d
Deviations: none
Friction: none
Follow-ups: none
Review: pending - verdict in review-findings
```

A record whose Friction holds one defect entry and one plain entry:

```text
Outcome: partial
Commits: 1a2b3c4d..5e6f7a8b
Verified: not run (no build tool on the host)
Deviations: none
Friction: defect: notes_write, upsert, version_conflict, the note changed under the write; the first dispatch was retried
Follow-ups: none
```
