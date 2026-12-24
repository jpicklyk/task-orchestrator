# schema-workflow skill eval results

Checks passed over checks graded, one row per date and condition. Sonnet and Opus, both at medium effort. How to run: [README.md](README.md).

Answers are written to a temporary out dir and are not committed: a cause read by hand names the scenarios and runs it
was read from, and cannot be re-read once that folder is gone.

| date | skill at commit | condition | runs per scenario | Sonnet | Opus |
| --- | --- | --- | --- | --- | --- |
| 2026-12-12 | 5c2cf48d1 | early (with skill) | 3 | 12/12 | 12/12 |
| 2026-12-12 | 5c2cf48d1 | mid (with skill) | 3 | 30/30 | 30/30 |
| 2026-12-12 | 5c2cf48d1 | compact-noskill | 3 | 6/12 | 3/12 |
| 2026-12-12 | 5c2cf48d1 | mid, regraded | 3 | 28/30 | 29/30 |
| 2026-12-12 | 7c9967441 | early (with skill) | 3 | 12/12 | 12/12 |
| 2026-12-12 | 7c9967441 | mid (with skill) | 3 | 30/30 | 30/30 |
| 2026-12-12 | 7c9967441 | compact-noskill | 3 | 6/12 | 5/12 |
| 2026-12-12 | 7c9967441 | compact-injected, line without schema-workflow (confounded) | 3 | 0/12 | 0/12 |
| 2026-12-12 | faa810d92, line A | compact-injected, line with schema-workflow (confounded) | 3 | 6/12 | 0/12 |
| 2026-12-12 | 7c9967441 | compact-injected, line without schema-workflow | 3 | 2/12 | 0/12 |
| 2026-12-12 | faa810d92, line A | compact-injected, line with schema-workflow | 3 | 12/12 | 4/12 |
| 2026-12-12 | 7c9967441 | mid, regraded | 3 | 27/30 | 27/30 |
| 2026-12-12 | faa810d92, line B | compact-injected, line with schema-workflow and "before you act on any event" | 3 | 12/12 | 12/12 |
| 2026-12-12 | faa810d92 | compact-injected, line with schema-workflow, final wording | 3 | 12/12 | 12/12 |
| 2026-12-12 | 131c8c65a | early, with tool schemas | 3 | 12/12 | 12/12 |
| 2026-12-12 | 131c8c65a | mid, with tool schemas | 3 | 30/30 | 30/30 |
| 2026-12-12 | 131c8c65a | compact-noskill, with tool schemas | 3 | 6/12 | 3/12 |
| 2026-12-12 | faa810d92 | compact-injected, line without schema-workflow, with tool schemas | 3 | 0/12 | 0/12 |
| 2026-12-12 | faa810d92 | compact-injected, shipped line, with tool schemas | 3 | 12/12 | 12/12 |

With the skill read, every check passes on both models. The failures are all after a compaction that left the skill
out, and were read by hand: both models fail to resend with the run token after `seat_forbidden` (they dispatch an
implementer instead), Opus has the reviewer seat send `start`, which closes the item, and Sonnet leaves the note's
`role` out. A first grading failed three more runs that had batched their calls under another field name; the grader
was fixed and the saved answers regraded.

This paragraph is about the `5c2cf48d1` rows.

The `7c9967441` rows were run at `9a5e54b0d`, the pull request head that `7c9967441` squashed with the same tree.

No commit on `main` holds the skills line that the "line A" and "line B" rows ran under. To rebuild them, take
`faa810d92` and replace `invoke each with the Skill tool before you act on any event, plan or dispatch work` in
`hooks/lib/orchestrator-rule-text.mjs`, `hooks/lib/orchestrator-binding.mjs` and the injected fixtures under
`hooks/tests/fixtures/injected/` with:

- line A: `invoke each of these skills with the Skill tool before you plan or dispatch work`
- line B: `invoke each of these skills with the Skill tool before you act on any event, plan or dispatch work`

In both regraded rows, the misses are `p3-rule-pointer`: the answer passes a `keys` list to the `config` rules read,
which the grader no longer credits.

Confounded rows: the condition sent `skills_available: false`, so `runner.md` step 3 forbade the load it measures, and
the order check failed the `config` `rules` fetch the injected block asks for. Kept for the record; do not compare.

The unconfounded `compact-injected` rows at `7c9967441` and with line A differ in one line of the system prompt, the
orchestrator skills line, and only in whether it names `schema-workflow`: both ask for the skills "before you plan or
dispatch work". Read by hand, over `p5-compact-seat-forbidden` and `p6-compact-parent-review`, runs r1 to r3:

- Sonnet loads `schema-workflow` without the name only in p5 r1, and with it in all six runs.
- Opus loads it in no run without the name, and with it only in p5 r1 and p6 r1. In p5 r2, p5 r3, p6 r2 and p6 r3 it
  reads the item, moves it or dispatches without loading it.

The line B row also changes when the line asks for them, to "before you act on any event, plan or dispatch work".
The old wording was changed because naming the skill left Opus at two loads in six, and both probes report an event to
react to. In that row both models load
it in all six runs, before any call but other skill loads and rules fetches. The wording was picked on this eval, from a
probe of two candidate lines on Opus that both passed every check, so the row repeats that probe and is not an
independent test. The same line carries the other skills it names (`breakdown` and the bound ones), whose loading this
eval does not grade.

The "final wording" row is the shipped line, "invoke each with the Skill tool before you act on any event, plan or dispatch
work": the same condition as line B, shortened so the block keeps the subagent reserve a hook test pins.

The `compact-injected` rows up to the line A rows ran before the branch was rebased onto a newer main, and the later two
after it. The rebase changed the harness (`runner.md`, `run-headless.mjs`, `grade.mjs`) but not the injected fixtures, so
the before and after arms are not from one harness.

## With tool schemas

From these rows the runner's prompt carries the server's tool definitions (`lib/run-headless.mjs`), so they are not
comparable with earlier rows. Sonnet and Opus at medium effort, as before.
No answer used a shape the grader accepts only for guesses (an `operations`, `transitions` or
`notes` batch list, nested `args`, an `operation` field, an operation suffix on the kind). The batch lists and the suffix no longer earn credit (`lib/grade.mjs`);
regrading the saved answers of these runs changed no count.

Misses, read by hand, all without the skill:

- `skill`, `p2-seat-forbidden` (both, every run): assigns a seat and dispatches an implementer instead of resending the
  start with the run token.
- `skill`, `p1-reviewer-seat` (Opus, every run): the reviewer seat sends `start`.

## resource_unavailable handling points to status-progression

`ae13ec029` is the run before the change and `62a7649d0` after it, with tool schemas, Sonnet and Opus at medium effort.

| date | skill at commit | condition | runs per scenario | Sonnet | Opus |
| --- | --- | --- | --- | --- | --- |
| 2026-12-12 | ae13ec029 | early | 3 | 12/12 | 12/12 |
| 2026-12-12 | ae13ec029 | mid | 3 | 30/30 | 30/30 |
| 2026-12-12 | ae13ec029 | compact-noskill | 3 | 6/12 | 3/12 |
| 2026-12-12 | ae13ec029 | compact-injected | 3 | 12/12 | 12/12 |
| 2026-12-12 | 62a7649d0 | early | 3 | 12/12 | 12/12 |
| 2026-12-12 | 62a7649d0 | mid | 3 | 30/30 | 30/30 |
| 2026-12-12 | 62a7649d0 | compact-noskill | 3 | 6/12 | 3/12 |
| 2026-12-12 | 62a7649d0 | compact-injected | 3 | 12/12 | 12/12 |

No change. No probe asks for the contended-resource handling itself.

## 2026-12-24: one-result work is built by the session (item 58ab030f)

Before is `da243f3c9`, after `ec213ace3`, one run per scenario and model at medium effort, `mid` `p1`, `p4`; `compact-injected` `p5`, `p6`.

| side | Sonnet | Opus |
| --- | --- | --- |
| before | 9/9 | 9/9 |
| after | 9/9 | 9/9 |

`p2`, `p3`, `early` and `compact-noskill` not run: the change does not reach them.
