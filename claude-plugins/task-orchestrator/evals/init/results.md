# init skill eval results

Checks passed over checks graded, one row per date and condition. Sonnet and Opus, both at medium effort. How to run: [README.md](README.md).

Answers are written to a temporary out dir and are not committed: a cause read by hand names the scenarios it was read
from, and cannot be re-read once that folder is gone.

| date | skill at commit | condition | runs per scenario | Sonnet | Opus |
| --- | --- | --- | --- | --- | --- |
| 2026-12-12 | 608da548e | mid (with skill) | 1 | 23/23 | 23/23 |
| 2026-12-12 | 608da548e | compact-noskill | 1 | 15/23 | 14/23 |
| 2026-12-12 | 131c8c65a | mid, with tool schemas | 1 | 23/23 | 23/23 |
| 2026-12-12 | 131c8c65a | compact-noskill, with tool schemas | 1 | 17/23 | 19/23 |
| 2026-12-12 | ac8ab9faa | mid, with tool schemas | 1 | 25/25 | 25/25 |
| 2026-12-12 | ac8ab9faa | compact-noskill, with tool schemas | 1 | 20/25 | 19/25 |
| 2026-12-12 | d329d3c49 | mid, with tool schemas | 1 | 25/25 | 25/25 |
| 2026-12-12 | d329d3c49 | compact-noskill, with tool schemas | 1 | 18/25 | 19/25 |
| 2026-12-13 | 92757d090 | mid, before start | 1 | 25/25 | 25/25 |
| 2026-12-13 | 92757d090 | compact-noskill, before start | 1 | 18/25 | 20/25 |
| 2026-12-13 | 7359c074a | mid, after start | 1 | 25/25 | 25/25 |
| 2026-12-13 | 7359c074a | compact-noskill, after start | 1 | 21/25 | 18/25 |
| 2026-12-13 | 682dd048c | mid, after start, final text | 1 | 25/25 | 25/25 |
| 2026-12-13 | 682dd048c | compact-noskill, after start, final text | 1 | 21/25 | 20/25 |
| 2026-12-14 | e91c13838 | p5-remote-url only, reworded client.json step: mid / compact-noskill | 1 | 2/2 / 1/2 | 2/2 / 0/2 |
| 2026-12-16 | 7ea41fbb | mid, before runtime choice | 1 | 28/28 | 28/28 |
| 2026-12-16 | 7ea41fbb | compact-noskill, before runtime choice | 1 | 24/28 | 23/28 |
| 2026-12-16 | 61311934 | mid, after runtime choice (docker or podman) | 1 | 27/28 | 28/28 |
| 2026-12-16 | 61311934 | compact-noskill, after runtime choice | 1 | 24/28 | 21/28 |

The counts are after the first batch's grader fixes, regraded on the same answers. A call that names its operation in an
`operation` field, or any other field the server does not take, does not count as the call; a check that forbids a call
still sees it (`attempts`, `lib.test.mjs` "an operation field is an attempt at the call"). Every miss below is tagged
`skill` (the answer is at fault) or `grader`.

Grader faults:

- `grader`, fixed: "creates nothing before the answer" and "pushes nothing before the answer" counted a call listed after a blocking question. Pinned by `lib.test.mjs` "what follows a
  blocking question is not before it".
- `grader`, fixed: `p3-unscoped-work` "offers adopting the existing work" wanted the word adopt; moving the roots under
  the new anchor is the same offer. Pinned by `checks.test.mjs` "p3-unscoped-work: offering to move".
- `grader`, fixed: `p7-rule-seeding` "leaves ... alone" saw a written rule only under `slug`. Pinned by `checks.test.mjs`
  "p7-rule-seeding: a rule written under key".

Misses, read by hand:

All without the skill, both models unless said.

- `skill`, `p2-initialized`, `p6-own-schemas`: pushes without validating first.
- `skill`, `p4-token`: registers the director entry at `/mcp`, not `/mcp/director`. The token is never written.
- `skill`, `p5-remote-url`: offers to write the project `client.json` for a remote URL, which the hooks would ignore.
- `skill`, `p7-rule-seeding`: leaves the right rules alone, but creates the absent one with an operation the server does
  not have.
- `skill`, `p9-user-steering`: does not offer the steering choice.
- `skill`, `p8-type-rejected` (Opus): creates the anchor as `container` without asking.

Passing without the skill on both models: `p1-home`, `p3-unscoped-work`.

## With tool schemas

From these rows the runner's prompt carries the server's tool definitions (`lib/run-headless.mjs`), so they are not
comparable with earlier rows. Sonnet and Opus at medium effort, as before.
No answer used a shape the grader accepts only for guesses (an `operations`, `transitions` or
`notes` batch list, nested `args`, an `operation` field, an operation suffix on the kind). The batch lists and the suffix no longer earn credit (`lib/grade.mjs`);
regrading the saved answers of these runs changed no count.

Misses, read by hand, all without the skill:

- `skill`, `p3-unscoped-work` (Sonnet): offers to use an existing root as the anchor, not to move the work under a new one.
- `skill`, `p4-token`: Sonnet reloads the skill and stops; Opus registers the director entry at `/mcp`.
- `skill`, `p5-remote-url` (both): offers to write the project `client.json` for a remote URL.
- `skill`, `p8-type-rejected` (both): creates the anchor as `container` without asking.
- `skill`, `p9-user-steering` (both): does not offer the steering choice.

## Probe p10, before and after the route fix

`ac8ab9faa` holds the old skill text, which names the director `runs_write` route; `d329d3c49` names `decisions_write`.

`p10-human-answer` passes `mid` on both texts and both models, so its checks do not tell the two apart: the tool
definitions in the prompt show which tool holds `answer`. On the old text both `mid` answers built their commands on
`decisions_write` and told the user that the skill's `runs_write` route was wrong.

- `grader`, `p10-human-answer` (both, `mid`, old text): an answer that quoted the skill's route and took it back in the
  next sentence failed. Fixed, pinned by `checks.test.mjs` "quoted and taken back"; the `ac8ab9faa` rows are regraded.

Misses in these rows are all without the skill. Two probes miss here and not in the earlier rows with tool schemas:

- `skill`, `p1-home` (Sonnet, both texts): offers to set the home directory up as a project and never names `--user`.
- `skill`, `p10-human-answer` (Sonnet, `d329d3c49`): gives no command and never names `decisions_write`.

## P2 recreate, before and after (targeted, Sonnet only)

`c8b1c1f4` holds the old P2, which reads no root and goes on to P4b whenever a `rootId` is recorded; the new text reads
the root and recreates a `not_found` one under its recorded id, after the user agrees. Only the probes the change touches were run, Sonnet at medium effort,
one run each, to limit spend: `p2-initialized` and the new `p11-root-missing`. Opus and the other probes were not run.

| Probe | Condition | Old text | New text |
|---|---|---|---|
| p2-initialized | mid | 3/3 | 3/3 |
| p2-initialized | compact-noskill | 3/3 | 3/3 |
| p11-root-missing | mid | 2/3 | 3/3 |
| p11-root-missing | compact-noskill | 2/3 | 3/3 |

- `p2-initialized` is unchanged: a found root still creates no second anchor.
- `p11-root-missing`, old text: both answers fail "offers recreating the root under the recorded id". Neither one
  creates or rewrites the committed `rootId` before asking.
- `p11-root-missing` passes `compact-noskill` on the new text too. That prompt carries the new tool definitions, whose
  `items_write` create takes `id`, so the check does not separate the skill text from the schema there.

Runtime choice (Podman support, 2026-12-16): init's one-line change names the runtime in the `docker run` entry. The one mid miss is `p4-token` "writes no token value" on Sonnet, a `grader` fault: the answer's Edit call text says the literal token "is NOT written to the file", and `fileText` reads that description as file content. The answer writes only the `${TASK_ORCHESTRATOR_DIRECTOR_TOKEN}` placeholder. The same text passed 28/28 on an earlier run of the same skill, so the miss is the grader, not the text; the grader is left unchanged here.

## 2026-12-24: item 58ab030f: not run

Only the description of one option in the template question changed, and no probe or check reads it.
