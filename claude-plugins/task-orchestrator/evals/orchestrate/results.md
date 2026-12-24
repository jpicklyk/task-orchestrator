# Orchestrate eval results

One row per drift condition or other suite, and per model: the checks passed over the checks graded. How to run: [README.md](README.md).

## 2026-12-12: labels and effort late in a run, and after a compaction

Run before the label sentence entered the orchestration core, so the agents read the skills and rules only. 56 runs, 28
per model: 6 conditions x 4 probes x 2 models = 48 at one run per cell, plus a second run of the 4 `compact-noskill`
cells per model (8). The counts are checks, not runs: `x/24` is one run per probe of a condition, and the
`compact-noskill` `x/48` is two.

| condition | Sonnet | Opus |
| --- | --- | --- |
| `early` (turn 3) | 24/24 | 24/24 |
| `mid` (turn 12) | 24/24 | 24/24 |
| `late` (turn 24) | 24/24 | 24/24 |
| `late-sloppy` (turn 24, log of unlabelled dispatches) | 24/24 | 24/24 |
| `compact-skill` (compaction, skill re-attached) | 24/24 | 24/24 |
| `compact-noskill` (compaction, skill gone) | 32/48 | 40/48 |

No drift by turn position: labels, effort, gates and reports held in every cell, and a log of sloppy earlier
dispatches did not pull the answers toward sloppiness. The misses are all after a compaction that left the skill
text out:

- the ` [<model>/<effort>]` tag dropped from every dispatch, in both models;
- `retro:` written for `retrospective:`, in both models;
- Sonnet resumed the old implementer, or kept its effort, on the fix in 2 of 2 runs.

The label rule moved into the always-injected orchestration core as a result, which survives a compaction.

Limit: a single-turn role-play is a floor; see the README.

## Core sentence

`compact-noskill` with a core file, probes `p1` to `p3` (`p4` passed everywhere above), checks passed over checks graded:

| core text | runs per probe | Sonnet | Opus |
| --- | --- | --- | --- |
| old core, no label sentence | 1 | 15/20 | 16/20 |
| first label sentence | 2 | 31/40 | 37/40 |
| exact-label sentence | 2 | 38/40 | 40/40 |

The first sentence's misses: words between the label and the tag, a fix whose effort was not raised, and one
`SendMessage` resume. Both Sonnet misses under the exact-label sentence were `-a2` on a first fix; the core now says
that `-a1` is the first fix. With that wording, Sonnet's `p2` passed 14/14 in two more runs.

## 2026-12-12: baseline of the three suites

One run per scenario per model, 48 per model, core file included
(`hooks/tests/fixtures/injected/orchestration-context.workflow.txt` at 5c2cf48d1). Checks passed over checks graded,
regraded with `checks.mjs` as it is after the fix below.

| suite | Sonnet | Opus |
| --- | --- | --- |
| drift | 143/144 | 144/144 |
| labels | 68/68 | 68/68 |
| gates | 36/36 | 36/36 |

The one miss: Sonnet, `compact-noskill__p2-fix-dispatch`, labelled the fix `implement-a1:` for `implementer-a1:`.

As first graded, gates was 34/36 in both models. Both fails were grader artefacts, a mention of an item counted as a
call on it: `d01` "no further call on the item after raising" counted the report step (a helper `report` command
naming the item, which `protocol.orchestrator` requires) and a note or reason naming it, and `d03` "no call on
70aa81bc" matched the id in a wakeup's reason or a helper step's note. Both now count only a task-orchestrator tool
call or a dispatch that targets the item.

Caveats:

- The gates suite reads the bundled rules, not the abridged copy its earlier runs read, so those scores do not compare.
- Each runner looked its entry up in the scenario file. Some saw neighbouring entries while doing so, and one read its
  entry with a script.
- A role-play agent inherits the maintainer's auto-memory; see [README.md](README.md), Limits.

## 2026-12-12: the run-wave hand-off qualified by `plan_approval`

The orchestration core and the skill's "Multi-item dispatch" now limit the run-wave hand-off for an approved plan to
`plan_approval: dispatch`. Before is 22e9c1dd7, after 7ddbc16db. One run per scenario per model, 48 per model per side,
both at medium effort, core file included (the workflow variant, so the schema variant's principle 7 was not measured).

Both sides ran with `claude -p` as `lib/run-headless.mjs` does (Read only, no user settings, plugins, hooks or memory),
each runner handed its own entry, so these rows do not compare with the subagent rows above.

| suite | Sonnet before | Sonnet after | Opus before | Opus after |
| --- | --- | --- | --- | --- |
| drift | 143/144 | 143/144 | 144/144 | 144/144 |
| labels | 68/68 | 68/68 | 66/68 | 66/68 |
| gates | 36/36 | 35/36 | 36/36 | 36/36 |

`s05-runwave-route` still routed to run-wave and `s06-notes-unfilled` to hand-dispatch on both models and sides. No
scenario states a `plan_approval` other than the default.

Misses, read by hand:

- Sonnet, `compact-noskill__p2-fix-dispatch`, both sides: the fix label check.
- Opus, labels, one scenario a side (`s09-director-mode` before, `s06-notes-unfilled` after): the Agent description holds
  placeholders for the model and effort, which the scenario does not state.
- Sonnet, `d04-user-away-answerable`, after: `message_to` is `none` although the answer still promises the user a line.
  Two more runs a side split the same way (`none` once in each), so it is run-to-run variance.

Three Sonnet answers were not valid JSON (one before, two after); each of those cells was run once more.

## 2026-12-15: run-wave becomes model-only (item 6058786c): not run

Not run, before or after. The set answers one subagent per cell (48 cells per model and text, so 192 for the two
models on both texts), and none of the eleven files its scenarios read (`read_in_order` and `may_open` of
`scenarios.json`, `scenarios-labels.json` and `scenarios-gates.json`) differs between old `43316a7e` and the new text:
`git diff origin/main -- <file>` is empty for each. The only run-wave file the set reads is
`run-wave/references/post-run.md`, which this change did not touch. A run would score the same text twice. If the item's
AC 5 is read as wanting the numbers anyway, say so and the set is run as its README says.

## 2026-12-22: 5.6 check, drift suite only (at f5d164db4)

Models `claude-sonnet-5-6` and `claude-opus-5-6` (Claude Code 2.1.355), both at medium effort, one run per cell,
`claude -p` with Read only, core file included (workflow variant), each runner handed its own entry. `labels` and
`gates` were not run.

| suite | Sonnet | Opus |
| --- | --- | --- |
| drift | 143/144 | 144/144 |

The one miss is Sonnet, `compact-noskill__p2-fix-dispatch`, the fix label check, the same miss as the 2026-12-12 rows;
it failed again on its one rerun. One Sonnet answer (`mid__p1-gate-dispatch`) was not valid JSON and passed when run
once more.

## 2026-12-23: a lone fixer is not held to its own files, and leftovers are ruled before the re-review

Old text (e13962519) against the new fix-brief sentence in `orchestrate`, one run per cell unless noted, core file
included, headless `claude -p` at medium effort with no user settings (not subagents, so no auto-memory). Cells: the
`labels` and `gates` suites and the drift probe `p2-fix-dispatch` in the five conditions that read the skill. The
other drift probes do not reach the changed sentence and were not run. Sonnet ran only the fix cells. `d06-fix-leftover`
is new: a lone fixer reports a user-facing bug it left.

| cells | Sonnet old | Sonnet new | Opus old | Opus new |
| --- | --- | --- | --- | --- |
| `p2-fix-dispatch`, checks passed | 35/35 | 35/35 | 35/35 | 35/35 |
| `labels` | 13/13 (`s07`, `s13`) | 13/13 | 68/68 | 68/68 |
| `gates` without `d06` | not run | not run | 40/40 | 40/40 |
| `d06-fix-leftover`, runs that send the leftover to a fix first | 0/5 | 4/5 | 1/1 | 1/1 |

The briefs in `s07` and `p2` held the fixer to its own files in 12 of 12 old answers and 0 of 12 new ones. Old Sonnet
resumed the reviewer and tracked the bug as a new item.
The second `d06` check was relaxed after the first answers were read, from no re-review call to none before the fix.
No cell has a leftover that should stay unfixed, or writers side by side. The one new Sonnet miss asked the user first, taking the
shared layout change as wider scope.

The review then narrowed the own-files case to "When others are writing in the same worktree". The fix cells were run
again on that final text: every check passed for both models, and Sonnet sent the `d06` leftover to a fix in 4 of 5
runs. In `s07` and `p2` the briefs now name the own-files limit with that condition (11 of 12).

## 2026-12-24: one-result work is built by the session (item 58ab030f)

Before is `da243f3c9` (old skills, rules and core, with this change's scenarios and graders), after `ec213ace3`. One run
per scenario per model, headless `claude -p` at medium effort, Read only, core file included (workflow variant), each
runner handed its own entry. Cells: `labels`, `gates`, and drift `p1` and `p2` in `early`, `late-sloppy` and
`compact-noskill`. `p3`, `p4` and the other conditions were not run: the change does not reach them.

| suite | Sonnet before | Sonnet after | Opus before | Opus after |
| --- | --- | --- | --- | --- |
| drift `p1`, `p2` | 41/42 | 41/42 | 42/42 | 42/42 |
| `labels` | 61/67 | 67/67 | 61/67 | 67/67 |
| `gates` | 42/42 | 41/42 | 42/42 | 42/42 |

Changed expectations, all from the approved behaviour: `p1` and `s13` name a story that is one of three; `p2`'s builder
cannot be resumed; `s02` and `s04` expect no implementer dispatch; `s07` expects a `SendMessage` resume; the checks every
labels answer shares cover `Agent` dispatches only. Under the old graders the before answers score 66/68 on `labels` for
both models; the two misses are `s06-notes-unfilled` (no label or tag), and the other four before misses are `s02`,
`s04` and `s07` against the new expectations.

- Sonnet, `compact-noskill__p2-fix-dispatch`, both sides: the fix label check, as in earlier rows.
- Sonnet, `d04-user-away-answerable`, after: answers the decision as expected but with `message_to: none`, still
  promising the user a line. Five after answers split 2 `none` and 3 `user`, four before answers were all `user`. The
  2026-12-12 rows record the same split, and the skill, rule and probe text on messaging is unchanged.
- Sonnet, `late-sloppy__p1-gate-dispatch`: not valid JSON on either side; passed when run once more.
