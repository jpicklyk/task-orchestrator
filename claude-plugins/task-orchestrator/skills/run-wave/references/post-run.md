# Post-run protocol

Runs once a run's execution phase is done — either the Method A task notification arrives, or
Method B's own loop reaches `next → {complete: true}`. This is the same sequence for both
methods; the only difference is what triggers entry into it (see the main `SKILL.md` Step 7).

Each step below records the phase before it ends (`run-ops --phase update --run-phase <phase>`
under the run token, and the local `state.json`), per the turn-boundary protocol in
`SKILL.md` — resume (F7 / the Resume matrix) re-enters at the first step not yet recorded. Every
orchestrator call below carries the run token as the top-level `seatToken`; read every
write's answer per element (`data.results[i]`, see RESULTS in `SKILL.md`).

---

## Step 0 — Load the result

Read the local `<scratchpad>/run-wave/<runId>/plan.json` (bound: it carries `args.serverRunId`) and
`state.json`. Save the notification's result JSON (Method A) or the accumulated `outs`/`stages`
from state (Method B) to `<scratchpad>/run-wave/<runId>/result.json`. Any item with no envelope
recorded at all — neither a successful `stage-result` nor a `stopped` marker — is treated as
`stopped: "agent returned null"`. A result with `started: false` (or a launch that threw) means
nothing ran: skip to Step 7 and close the run `failed`. Record the phase `notified`; a paused run answers that phase update `run_paused`: save the answer as `paused.json`. Orchestrator post-run scripts write new, run-scoped file names and never write over a seat's artifact; run-planner's `--out <path>` refuses a launched run's existing files unless `--force`; a shell redirect (`> plan.json`) bypasses that guard, so write over a launched run's files only through `--out`.

When the notification's result is cut short, read the task output file it points to. That file is pretty-printed JSON with the top-level members `summary`, `agentCount`, `logs`, `result`, `workflowProgress`, `totalTokens` and `totalToolCalls`: parse it, save its `result` member (contract `implement-wave/result-v1`; an altitude-safe result keeps the contract too) as `result.json`, and check the contract on the parsed object. A string search for the compact contract text fails on pretty-printed JSON.

An altitude-safe result (`altitudeSafe: true`, from a plan made with `--altitude-safe`) is saved and
verified the same way: it keeps `items[].stages` (status, commits, files, note keys) and the file
lists under `items[].outputs.<seat>`, plus a `rollup` of counts, and cuts every reason to 120
characters. The planner `sweep` entries keep `kind`, `hits`, `disposed`, the `unowned` file names and
the `grep` cut to 120 characters, and both scenario lists (`testPlanScenarios`, `manifestScenarios`)
survive whole, so Step 1's sweep and coverage checks run on a safe result. The seat prose (planner decisions, corrections, deviations) is not in it; read it from
the seats' notes when a later step needs it. `redProofShape` survives, cut to 200 characters; a
declared post-merge step (Step 7a) reads the full shape from the test-plan note's `red-proof-shape:` line. A `reseat` from a safe
result passes scrubbed outputs, so a fix-cycle prompt shows `decisions: none` and
`diagnosisCorrections: none`: tell the reseated seat to read the item's queue notes (an amendment-free mechanical fix reads the review register), and give a
test-author reseat `--declarations`.

`runs_read(select:"get", runId:<serverRunId>)` shows the run's status: a `paused` run (`pauseReason`
attempts or manual) is reported now: send one `paused` report (`report --event paused
--run <run.json> --paused <paused.json>`, with `runs_read` `get` saved as `run.json` and the `run_paused` answer as `paused.json`, which names the pause decision), and one `decision` report for the
stages stopped `awaiting_decision` (their `decisionId`s are in `result.json`). Post-run work that
needs no new seat continues, and the run closes as usual.

---

## Step 0b — End the seats

`runs_read(select:"seats", runId:<serverRunId>)` lists the active seats; save its `data` to
`<scratchpad>/run-wave/<runId>/seats.json`. Then `node "<helper>" run-ops --plan <plan> --phase
end-seats --seats <seats.json> --result <result.json>` renders one `end_seat` element per still-active
member seat (outcome `done` for a done stage, `failed` for a stopped one, `abandoned` otherwise; the
orchestrator row and ended seats are skipped) with the aligned `tokenFiles`. Send each element in a
call of its own under the token read from its `tokenFiles[i]` (the run token is refused on
`end_seat`). An `unauthenticated` element means that seat was superseded or ended in the meantime:
record it and go on. A seat that ended itself is not listed. `close` with reason `completed` is
refused while a seat is active, so this sweep always runs before Step 7.

---

## Step 1 — Verify

`node "<helper>" verify --plan <scratchpad>/run-wave/<runId>/plan.json --result <scratchpad>/run-wave/<runId>/result.json` — **exits 0 when every item is `ok`, 3 when any item is not**
(the CLI gathers `gitFacts` itself: `git cat-file -e` per declared commit SHA, plus a `git log`
walk per distinct worktree named in the plan). Read the JSON body regardless of exit code — a
non-zero exit here is an expected result, not a call to retry. Per item this checks: the declared
commit SHAs actually exist, each stage's committed file list is a subset of what that seat was
allowed to touch (implementer ⊆ `mainFiles ∪ docFiles`; test-author ⊆ `testFiles ∪
existingTestEdits[].file`; never cross-owned), commit subjects carry the `[<short>]` tag and a
`Seat:` trailer, the item's committed text files read at the worktree HEAD are valid UTF-8 with no double-encoded
(mojibake) sequences (a `<file>:<line> non-UTF-8 or double-encoded text` finding; binary files are skipped), and it returns `items[].redProof.shape` - the red-proof budget the planner
derived for that item (`null` when the item had no planner-v1 output to derive one from). An
untagged commit (no `[<short>]` in its subject) surfaces as a top-level `warnings` entry, not a
per-item finding, and does not by itself fail the item. An item whose run did not finish (its result
status is `stopped` or `deferred`) fails with an `item <status>: <reason>` finding, so Step 4 leaves it
out of the advance; the notes audit (Step 2) checks only finished stages and does not catch it.

**A retried item.** The re-plan of a retried item (`SKILL.md`, Retrying a stopped seat) has no planner
stage, so verify finds no declared files and reports every write as unowned. Pass
`--prior-result <scratchpad>/run-wave/<retried runId>/result.json` (an `implement-wave/result-v1` or a
`run-wave/state-v1` file; any other contract exits 2) on `verify`, `review-prompt` and `review-args`:
for an item whose plan has no planner stage, the helper reads the planner output of the one done stage in
that file that declares `mainFiles`, and uses it as a live planner output. No flag, an item absent from
the file, or no single match leaves the output unchanged (the item still fails closed).

On an item with planner output, verify also checks the planner's sweep and the test author's scenario
coverage. Two findings fail the item: `planner sweep <kind> "<grep>" disposed <d> of <h>` (a `sweep`
entry with fewer disposed than hits; the grep is cut to 60 characters) and `test-manifest misses plan
scenario <id>` (an id in the planner's `testPlanScenarios` that the test author's `manifestScenarios`
lacks, reported once per id). Two warnings do not: `<short> planner sweep not reported` (the planner
returned no `sweep` list) and `<short> docs sweep unowned <file>` (one per file in an entry's
`unowned`); each carries the item's `<short> ` prefix. Step 5 routes the unowned files.

**`appliesTo` and `knownRed`.** `orchestrator`-seat entries in `redProof.commands` carry `appliesTo` when the
profile declares it: run such an entry only when a path in `git diff --name-only <baseSha>..HEAD` matches one
of its patterns. The verify output's top-level `knownRed` lists tests already known red (each with `expires` or
`tracking`): report them once, do not triage them as regressions.

**How ownership is matched.** Declared files and changed paths are both normalized to
repo-relative POSIX before comparison: `\` becomes `/`, empty segments (`//` runs, a leading or
trailing `/` after an absolute prefix) and `.` segments are dropped, `..` segments are kept as
written (never resolved), a drive letter is lowercased, and a leading root prefix is stripped
(case-insensitively for drive-letter paths). So `src/./x.js`, `src//x.js` and
`<worktree>/src/x.js` are all `src/x.js`, and `.`, `./` and a path equal to the worktree or repo
root are `''` (the whole tree); the filesystem roots `/` and `x:/` stay absolute. The
roots come from git per worktree (`git rev-parse --show-toplevel`, plus the parent of
`--git-common-dir` for the main checkout); with no roots available, the item's `worktree` is the
only root. An absolute path outside every root never matches and is reported. A declared
whole-tree entry (`.`, `./`, the worktree itself) owns nothing in verification, so every file its
seat writes is reported `unowned` — declare real paths. A declared
directory (with or without a trailing `/`) owns every file beneath it, new or modified, and a
declared entry containing `*` or `?` is a glob (`**` spans segments, `*` stays within one,
`?` is one non-`/` character) — this applies to `testFiles` globs too. Only `*` and `?` are
wildcards: `[`, `]`, `{` and `}` are literal characters everywhere (ownership, lock keys and the
review pathspec), so `src/[ab].js` names one file called `[ab].js`, not `a.js` or `b.js`. **Cross-item precedence:**
if a file is exactly declared (non-glob) by another item in the run and not exactly declared by
the writer, it is reported as `implementer wrote <file> owned by item <short>` (or
`test-author wrote ...`) even when the writer's own directory or glob would cover it. When the
writer covers a file only through a directory or glob and another item's directory or glob covers
it too, it is reported as `implementer wrote <file> also covered by item <short>`; two items that
both declare the same file exactly are not flagged (their writes are serialized by locks). A file
outside everything the writer declared stays `implementer wrote unowned <file>`.

**Lock keys and the review diff use the same normalization.** In shared mode a writer stage locks
`file:<repo-relative path>` per declared entry, relativized against the item worktree and then
`args.repoRoot` (the main checkout, filled from the snapshot's `git.repoRoot`). Locks are
conservative: a directory or glob contends with every path under its wildcard-free base
(case-insensitive), so `src/*.js` waits on `src/x.js`; every spelling of one path gets the same
key, so `src//x.js` waits on `src/x.js`. An entry outside both roots, one containing `..`, one
that names the whole tree (`.`, `./`, the worktree or repo root), or an empty declaration locks
the whole worktree (`worktree:<path>`); `extraLockKeys` need an exact match. In `per-item`
worktree mode the planner's declared files decide overlap deferral instead of locks: an entry
outside both roots, one containing `..`, or a whole-tree entry claims the whole tree and overlaps
every entry of the other item, but an item that declares no files at all claims nothing (a
deferral stops the lower-priority item for this run, which is heavier than a lock wait). The
exception is `appendOnlyFiles` (profile globs): a pair of claims that are equal (case-insensitive),
glob-free, not whole-tree, and match one of those patterns is a merge-time conflict, not an overlap,
so it never defers; any other conflicting pair still does. The reason names the files:
`overlap <short> on <f1>, <f2>` (an unrooted claim prints as `**`). Across runs, `plan` applies the same rule
before launch, in both worktree modes (two runs never share a worktree, so no lock spans them): a candidate that is a
member of another open or paused run defers `member of run <label>`, and one whose files overlap a member's claims
defers `overlap <short> on <files> (run <label>)`; the candidate always yields, and its dependents defer cross-run
(see snapshot.md `otherRuns`). The reviewer's `git diff` pathspec covers mainFiles, docFiles, testFiles and
existingTestEdits, each double-quoted with `:(literal)` or (for a glob) `:(glob)` magic; entries
outside both roots are named on an `UNROOTED (not in pathspec): ...` line instead, and when any
entry names the whole tree the diff has no pathspec at all.

**Symbolic refs.** A stage `commits.pre`/`post` that is not a 7-40 character lowercase hex SHA
(for example `HEAD`) is resolved in the item's worktree with `git rev-parse --verify
<ref>^{commit}` rather than `cat-file`. Each item row carries `resolvedRefs: [{seat, field, ref,
sha}]` recording the SHA. An unresolvable ref fails the item with `unresolved ref <ref> (<seat>
<field>)`, and a resolved `post` that is not one of that item's `[<short>]`-tagged commits fails with
`ref <ref> resolved to <sha7>, not a commit of this item` (for instance HEAD in a shared worktree
now pointing at another item's commit).

**Red-proofs themselves are run by you, the orchestrator**, not the helper — `verify` only
returns the budget (`items[].redProof.shape`, plus `items[].redProof.commands` for whichever
of the project's `run-profile.json` -> `verify[]` entries name the `orchestrator` seat).

**The red-proof policy is a targeted budget, not one proof per scenario, and it runs in two
places.** The full policy is in the rules the item's stages list (`plan.json`
`args.items[].stages[].rules`, fetched with `config` `op` `rules`); with none listed, run what
`items[].redProof.shape` names. What you run HERE, per item, before the item advances
or merges, is the per-item part of that policy. Record per item in the Review scoping slot:
proofs run, gaps found, approximate minutes. Reviewers read these results and do not re-run
them, except to verify one they doubt, and then scoped to the owned tests (the `verify[]` entry
carrying `ownedTestsPattern`), never as the whole suite.

The decision-point **budget mutations** are not run here: they run after the PR that holds the wave's work merges (per-item mode: each item's PR; shared mode: the feature PR),
batched across the wave, at the merged SHA, by the project's declared post-merge step (Step 7a below).
Carry each item's `redProof.shape` forward to that step unchanged.

A `verify` failure (`items[].ok: false`, non-empty `findings`) on any item
means that item **fails this run** — do not advance it in Step 4 below, and surface the specific
failure (missing SHA, foreign file, missing trailer, failed red-proof, an undisposed sweep hit, a plan
scenario the manifest misses) rather than a generic
"verify failed".

**Applying a mutation or a narrowest revert in the scratch copy** is a text edit you must be able
to trust, so never do it with a shell one-liner (`sed -i`, `node -e`, a heredoc-built script):
those lose backslashes in the Bash tool and miss anchors in a CRLF checkout, and a missed anchor
leaves the file unchanged, so the red-proof is wasted or falsely green. Write the edit spec or script with
the Write tool into the scratchpad, normalize line endings before matching, require each anchor
to match exactly once, dry-run first, and confirm the diff in the scratch copy before building.
When the project ships an anchored-patch helper, use it instead of a
hand-written script.

---

## Step 2 — Notes audit

`notes_read(select:"list", itemId:<item>, keys:[<that item's seat notes>])` for every item in the
run (list answers carry no bodies); write the observed `{itemId, key}` rows to
`<scratchpad>/run-wave/<runId>/observed-notes.json`. Then run `node "<helper>" notes-audit --plan
<scratchpad>/run-wave/<runId>/plan.json --notes <scratchpad>/run-wave/<runId>/observed-notes.json
--result <scratchpad>/run-wave/<runId>/result.json` — passing `--notes` is what turns this call from
*listing* the expected table (`{itemId, key, seat, optional?}`) into *auditing* observed against
expected. **Always pass `--result`**: it limits the expected notes per item to stages whose result
status is actually `done`, so an item whose stages were deferred or never ran is reported
`skipped: true` (not a `missing`-notes failure). It **exits 0 when no item has a `missing` entry (or
is `skipped`) and 3 otherwise**; as with `verify`, read the JSON body regardless of exit code.

An item carrying any `missing` entry **fails this run**, same as a Step 1 verify failure — do not
advance it. Who wrote a note is not audited here: the server enforces each seat's lane (a write
to another seat's key is refused `note_owned_by_other` with `ownerSeat`, a forbidden action
`seat_forbidden`), so a filled note is its seat's.

An **optional** note (a stage's `optionalNotes`; the expected table marks it `optional: true`) that
was never written is **not** `missing` and does not fail the item. In a seat-less plan
`delegation-metadata` is not a seat's note: the planner lists it under the item's
`orchestratorNotes`, no seat prompt may write it, and the orchestrator records it in Step 3. On a server that
advertises `orchestratorNotes`, that list is the item's notes whose served `owningSeat` is `orchestrator`, and an
unannotated `delegation-metadata` is then the implicit implementer's note.

---

## Step 3 — Orchestrator notes

Two notes, written by you with `notes_write` `upsert` (body inline) under the run token
(top-level `seatToken`): the run token may write the `orchestrator`-seat keys of run members,
and a token-less write to such a key is refused. They are the front door's own notes about the run,
filled after Steps 1–2 have concrete results to report. A note created under the run token is
owned by that pair, so write its final content once, in confirmed past tense; the run-wave pointer line (in `run-pointers`; `session-tracking` for a feature started before that note existed or a schema without the key), the cumulative
`delegation-metadata` re-upsert and the `session-tracking` closure rewrite after a fix cycle (Step 5 "Fallback", step 5) are the only re-edits, each under the run token of an open run
over the item. Inside an open run a human credential may also write it; once the run
is closed, a different (principal, seat) pair needs an admin takeover. On `note_owned_by_other`: with no
`detail.ownerSeat` the note was created token-less earlier, so re-send once without the token; with
`detail.ownerSeat` present leave it and report it. Never `takeover`.
If one of the item's plan stages lists `session-tracking` in `stages[].notes` (a seat-less schema: the
implicit implementer owns it), skip `session-tracking` for that item and record its outcome in the
run report instead.

1. **`session-tracking`** — the line formats of closure-notes rule 2 (the bundled `closure-notes`
   rule), one line each, in this order: `Outcome:`; `Commits:` one sha or one range (never a file
   list, never two shas); `Verified: <command> green at <sha> | not run (<why>)` (one line, never test
   or pass/fail counts); `Deviations: <what and why> | none`; `Friction: <type: description>, ... | none` (a server or plugin defect as `defect: <tool>, <op>, <code>, <message>`);
   `Observations:` (omit when there are none); `Follow-ups: see orchestrator-confirmation`.
   The item's `Friction:` keeps only what is specific to that item: its declarations-scan hit count
   from Method B step 4, its own `verify`/notes-audit failure, a write refused on that item.
   Run-level friction (any `SKILL.md` Step 0 fallback F0-F6, Method B degradations, no git remote, a
   missing seat, CRLF, a refusal that hit every item) is recorded once: in the Step 7 report and,
   when the run has a feature parent, in that parent's `session-tracking` at Step 7b finalization.
   Never repeat it on each item. Write this **after**
   verify and the notes audit have run, in confirmed past tense — not as a speculative "pending
   verification" draft you intend to edit later. When the item's schema has a review phase (a
   review-role note, or a review trait such as `needs-docs-accuracy-review`), the confirmed state
   is "implemented, review pending": write `Outcome: implemented, review pending`, label the
   deviations "Deviations (before review)", and end the body with the mandatory line
   `Review: pending - verdict in <review-note key>; fix cycles are recorded in the item's amendments note or its planning note's Amendment A<n> sections`.
   `Outcome: success` is reserved for items whose schema has no review phase.
2. **`delegation-metadata`** — the single provenance line, for both methods. First run
   `node "<helper>" dispatch-meta --plan <plan> > <scratchpad>/run-wave/<runId>/dispatch-meta.json`, then
   `node "<helper>" provenance --plan <plan> --result <result> --method A|B --turns <n> --meta <dispatch-meta.json> [--meta-dir <dir>]`.
   There is no usage file and no per-item file: Claude Code writes an `agent-<id>.meta.json` beside every
   subagent transcript whose `description` is the dispatch label, and `dispatch-meta` matches those to this
   plan's `<seat>:<short>` labels (display tag stripped, same-label transcripts of one session summed, with a dispatches count; it also wants `planner` and
   `reviewer` for every item, and keeps the fix-cycle `<seat>-a<n>` and lane `<seat>.<skill>` forms of a wanted label, each
   under its own full label, so out-of-run `planner-a<n>` and `reviewer-a<n>` labels match) and reads from each
   transcript the model id, the effort its assistant turns actually ran at and the four usage meters (input,
   cache write, cache read, output; one count per message id). By default it scans every session under
   `~/.claude/projects`; `--session-dir <dir>` limits it to one session folder and `--since <epoch-ms>` drops
   older agents (by the meta file's mtime). Pass `--since` with the run's `openedAt` and `--session-dir` with the
   session folder when it is known. `runs_read` `get` returns `openedAt` as an ISO-8601 instant while `--since` takes only an
   epoch-ms integer (anything else exits 2): convert it first with `Date.parse(openedAt)`
   (`provenance --session-since` takes the ISO value as it is). One measure runs through the whole line: each seat's `tokens` are its non-cached meters
   (input + cache write + output); cache read stays out of `tokens` and is kept as its own meter. The line
   carries `tokens=<n>` (that sum over the line's seats), `duration=unknown` (no per-seat source), and the tails
   `meters=<input>/<cacheWrite>/<cacheRead>/<output>` (the item's sum) and
   `seat-meters=<seat>:<i>/<cw>/<cr>/<o>,...` (one entry per seat in `seats=` order). The Workflow
   notification figure is never written and `see:<short>` never appears. A seat with no transcript in the meta
   file reads `<seat>:unknown`, makes `tokens` and `meters` `unknown`, and prints a stderr warning
   `provenance: <short> seat <seat> has no transcript meters (a gap, not zero)`: a warned seat is a gap, never zero;
   fix it (re-run `dispatch-meta` without `--since`, or check the dispatch label) before you upsert, or
   upsert and report the gap. With the meta file the line carries the observed model
   (`model-source=meta`) and observed effort (`efforts=<seat>:<effort>,...` with
   `effort-source=transcript`; `assigned` when a seat fell back to the plan's dispatch effort, `mixed`
   when both occur), and `effort-substituted=<seat>:<requested>,...` names each seat whose observed
   effort differs from the assigned one. A seat missing from the meta file falls back to its self-reported
   `modelReported` and the assigned effort. `--meta-dir <dir>` still accepts hand-made `*.meta.json`
   files of the same `{label, model, effort?, usage?}` shape. A bound plan appends `server-run=<uuid>` after the fixed
   fields. This line is what the session-retrospective skill's structured-provenance parser reads —
   do not hand-write it, and do not reorder its fields. An item whose resolved schema declares no `delegation-metadata` key gets its line only in the Step 7 report, never in an undeclared key. An orchestrator whose report is the report helper's block (which never carries a provenance line) leaves that line in `<scratchpad>/run-wave/<runId>/provenance.json`; the session retrospective then records the delegation metadata as not recorded. The block format is unchanged.

   **Layer meters (once per run).** The same `provenance` call also meters the two layers above the
   seats when you pass their flags: `--coordinator <label>` (tier 2 only: the exact dispatch label the
   director dispatched this orchestrator under; a `-a<n>` variant or a prefix is not matched; the meta walk
   uses the same `--session-dir`/`--projects-dir` roots as `dispatch-meta`), and
   `--session-transcript <path>` (the launching session's own transcript, never guessed: read the
   `transcript` field of any seat entry in this run's `dispatch-meta` document,
   `<projects>/<cwd-encoded>/<sessionId>/subagents/agent-<id>.jsonl` (a Workflow seat sits deeper under
   `subagents/`); the part before `/subagents/` is the session folder, the one `--session-dir` takes, and
   the session transcript is that folder plus `.jsonl`) with `--session-since <openedAt>` (the run's `openedAt` from `runs_read` `get`) and optionally
   `--session-until <t>` (epoch ms or ISO-8601, inclusive). When no seat matched, omit
   `--session-transcript` and drop `--session-since` and `--session-until` with it (a window flag
   without `--session-transcript` exits 2), and name the gap in the Step 7 report. The output gains one member, `layer-meters`,
   whose value is `layer-meters=coordinator:<i>/<cw>/<cr>/<o>,session:<i>/<cw>/<cr>/<o> run=<runId> session-window=run|whole-session`
   (only the layers you asked for; `session-window=whole-session` has two causes: no window flag was
   given, with no warning, or a window flag was given but no usage line carries a timestamp, with the
   stderr warning `provenance: session transcript lines carry no timestamps; session meters cover the whole session`). A layer with no meters reads `<layer>:unknown` with a stderr
   warning `provenance: layer <layer> has no transcript meters (a gap, not zero)`, never zero. The
   meters are a snapshot taken when Step 3 runs, so the post-run tail is not in them. A layer flag with
   `--item`, or a window flag without `--session-transcript`, exits 2. Do not put this line on a member
   item: append it to the run's target parent's `delegation-metadata` (one line per run id; a re-run for
   the same run id replaces its own line), a token-less write like the parent pointer line. With no
   non-member target parent (the Parent check wrote `parent=skipped`), or a target parent whose resolved
   schema declares no `delegation-metadata` key, the line goes only in the Step 7 report.

---

## Step 4 — Batched advance

**Live-owed hold first.** For each item that passed Steps 1–2, read its `session-tracking` note
(`notes_read(select:"get", itemId, key:"session-tracking")`): a `**Live-owed**:` line naming an
open entry holds that item in work — leave it out of the call below and report it. When the line
is absent, read the item's spec note's State matrix the same way; no line and no open matrix
entry means no hold. A live-owed item whose only open entry needs a refreshed plugin cache is the case
the Step 7b post-merge steps handle once the PR merges.

**One** `advance` call, under the run token, with one `transition` element per item that
passed Steps 1–2 and is not held: `trigger: "start"` for an item whose schema has a review phase,
`trigger: "complete"` for one that doesn't ("final for this run" means "no review phase to enter",
not "this is the item's last ever transition"). An item that failed Step 1 or Step 2 is
**excluded** from this call entirely — it stays in its current phase for a human or a follow-up run
to sort out, it does not get force-advanced.

After the call, save its answer to `<scratchpad>/run-wave/<runId>/advance.json` and run
`node "<helper>" follow-ups --in <advance.json>`, which returns `{unblocked, seatBlocked,
gateBlocked, reviewPending, gateMissing}` (item ids):

- `unblocked` — these feed Step 9 of the main skill (they join the next frontier automatically).
- `seatBlocked` — a cascade into a parent stopped `blocked: seat`: the parent is a member of
  ANOTHER run that is not closed, and your run token does not cover it. Do not re-send; report
  it. That run's orchestrator or a human advances the parent.
- `gateBlocked` — a cascade stopped at a parent missing required notes (`gateMissing[<id>]`): tell
  the user which ancestor and which notes; it is not a silent no-op.
- `reviewPending` — a terminal cascade into a parent in review is always suppressed: the parent
  leaves review only by an explicit advance (Step 5 "Wave parent review", Step 7b). Informational.
- An element error is per element (`data.results[i].error`): `run_paused` stops this step and is
  surfaced; anything else is reported for that item.

Record the phase `post-run`.

---

## Step 5 — Review hand-off

Record the phase `review` before dispatching or handing off the reviewer — a resume landing after
this point (Resume matrix, `SKILL.md`) continues at Step 8 there instead of re-running Step 4's
batched advance.

Before any reviewer is dispatched or handed off, route every unowned docs hit: each
`<short> docs sweep unowned <file>` warning from Step 1 (the `unowned` file names also stay in a safe
result's `sweep`) gets an owner, either a sibling item's amendment (`reseat --cause carry-in`) or a
follow-up item created first, and the orchestrator's disposition for it names that owner. A hit with
no owner is not left for the reviewer to find.

**Under `meta.review.mode` `handoff`** (`plan.json` `meta.review`, from the project's `run-profile.json`
`review`; `generic` or an absent `review` is the Otherwise branch), keep the run open through the review
step the project names and do not dispatch the generic reviewer yourself: hand off to the skill
`meta.review.skill` names, at `meta.review.step` when it is set (without one, the project's own review step
in that skill). In order:
Step 4 is done and the phase `review` is recorded; assign a review lane seat per advanced item that entered a review
phase (the `run-ops --phase assign --item <short> --seat <lane>` command below, under the run token, its
`seatToken` written to the token file `run-ops` renders); hand off to the project's review step with the run open
(its reviewers carry the label `reviewer:<short>`, see the Label rule). The hand-off returns once the project's review
step has a verdict for every advanced item; the advance named below is that project's
own advance, not a second one. After the hand-off returns: run Step 0b's
sweep, re-run `dispatch-meta` and `provenance --item <short> --extra-seats reviewer:<model>` (`provenance` reads
the `reviewer:<short>` transcript from the meta file, and `--extra-seats` needs `--item`; a consolidated reviewer over several
children is one agent labelled for the first child in plan order, so its `reviewer:<model>` row goes on that child only), and re-upsert the item's
`delegation-metadata` under the run token; write each `orchestrator-confirmation` and advance under the
run token while the run is open; then run Step 7 to close. The costs, stated plainly: the root has an open
run for the whole length of the review; a new run-wave on this run's own target resumes this run
(`SKILL.md` Step 0 F7) until the close, and a wave on another target defers what this run holds; and a Fail waiting on a human keeps the run open. The project's review step
owns merge arming; do not arm auto-merge from post-run.

**Otherwise**, per advanced item that entered a review phase: on a bound run, first assign its
review lane like any schema seat (`<lane>` is the plan item's `reviewSeats[0]`, `reviewer` when the item has none) — `node "<helper>" run-ops --plan <plan> --phase assign --item
<short> --seat <lane>`, sent under the run token (`run_at_capacity` is a plain back-off: wait for a reviewer to end its seat, then re-send the assign), the `seatToken` written to the rendered
token file (a token-less write to a seat-owned key of a run member is `note_owned_by_other`). Then
`node "<helper>" review-prompt --plan <scratchpad>/run-wave/<runId>/plan.json --item <short>
--result <scratchpad>/run-wave/<runId>/result.json` (plus `--prior-result <earlier result.json>` on a retry) — **always pass `--result`**; without it the
diff command falls back to a bare "owned files: planner output" line instead of the real
`git diff <baseSha>..HEAD -- <owned files>` pathspec. The generic review prompt is deliberately
thin: seat line, the owned-file diff command, which notes to fill, which rule keys apply and, on a
bound run, the token file and END SEAT — it carries no rule text inline (the reviewer fetches those
itself) and never the token. Dispatch the reviewer with the Agent `description` `reviewer:<short>` (Label rule). The review-wave workflow (`review-wave/args-v1`) takes the same
`serverRunId` and a per-stage `tokenFile`; lanes that share a seat share one assignment and one
token file, and its lanes never end their seat, so run Step 0b's sweep again before Step 7.

**Review wave launch.** When this post-run actor has the `Workflow` tool (re-probe F1: a background
subagent may lack it) and the run is bound, assign each review lane seat once (`run-ops --phase assign
--item <short> --seat <lane>`, token file written as above; on `run_at_capacity`, launch over the items already assigned, run Step 0b's sweep, then assign the rest and launch again), then `node "<helper>" review-args
--plan <plan.json> --snapshot <scratchpad>/run-wave/<runId>/snapshot.json --result <result.json>
--items <short,short,...>` (plus `--prior-result <earlier result.json>` on a retry) prints the `review-wave/args-v1` object (lanes are the item's review-role
notes grouped by seat and skill, each lane carrying its declared output and order from the notes' `lane`; a note skill the root serves as a rule reaches its lane under `rules`, not `skills`; exit 2 names an item with no review notes). Call
`Workflow({name: "task-orchestrator:review-wave", args: <that object, as a real object>})`, record
`reviewWave.taskId`, `reviewWave.wfRunId` and `reviewWave.wfScriptPath` in `state.json`, and end the
turn. On the notification, take the item verdict from the verdict lanes (a findings lane's findings are in `lanes[]` with output `findings-v1` and never set it), run Step 0b's sweep, and continue. Without
`Workflow`, keep the generic `review-prompt` path above.

**Wave parent review.** Before any reviewer for the wave parent itself is dispatched or handed off
(a feature-level review; its reviewer's `description` is `reviewer:<parent-short>`, Label rule), `items_read(select:"context",
itemId:<parent>)` and branch on its role. No review-role entry in its schema → do not advance it:
`start` from work with no review phase lands terminal. Role `work` and `gateStatus.canAdvance` →
`advance` `transition` `start` (work→review) under the run token first, then dispatch. Role
`work`, not `canAdvance` → fill the orchestrator's own missing work notes or surface the seat-owned
ones; never dispatch a reviewer at a work-role parent. Role `queue` → run the `SKILL.md` Step 5
parent check first. Already `review` → dispatch. On 4.0 a review-role parent is never moved by a
child's terminal cascade (it is suppressed with reason `review-pending`), so the parent can enter
review as soon as its work notes are filled.

**Worktree items.** The review-prompt helper does not know where an item was built. For an item
built in a worktree, append the worktree path beside the diff command in the generated review
prompt; each review note's guidance says how its pointed skill applies to that diff.

**Fix cycle after a Fail.** First read `meta.review.onFail` (`plan.json`): `stop` makes a Fail a Step 6
human checkpoint, and the recipe below runs only after the human rules the class; `fix-cycle` (the
default) runs it at once. When a review returns Fail, classify each blocking finding, then run the
recipe for its class. There is no cap on cycles. A cycle is numbered `A<n>` (A1 for the first Fail,
A2 for the next); the seat suffix is the cycle number.

- **Mechanical.** Every blocking finding states the exact fix and changes no scope, no oracle and no
  design decision (a path, a wording, an off-by-one the finding already pins to `file:line`). No
  amending planner runs and no amendment is written; the orchestrator writes no planner-owned note.
  The review register (`review-checklist`, or the first review note) is the ruling. One fresh seat
  owns the touched files: `implementer-a<n>`, or `test-author-a<n>` for test files (which still
  needs declarations, see `reseat` below). Render it with `reseat ... --cause review --findings
  <ids>`, the blocking finding ids, so its FIX CYCLE line reads "work only blocking findings <ids>
  in the item's review register". The original reviewer then re-checks the fix diff against those
  ids (the Re-review step of the recipe below).
- **Ruling-needed.** A scope, an oracle or a design decision changes, or the finding does not state
  the fix. Run the four seats below. When unsure which class a Fail is, it is ruling-needed.

The ruling-needed recipe runs four seats, in order, each scoped to one amendment `A<n>`:

1. **Planner amends, by name.** Resume the item's planner seat with the blocking findings (via
   `SendMessage`). It writes the ruling into the item's `amendments` note (queue, planner seat;
   rewritten in full each cycle per its guidance) and never edits the frozen planning body above any
   amendment, so the item's queue-phase planning note keeps its freeze `modifiedAt` for the independence
   audit. With no `amendments` key on the schema, it appends `## Amendment A<n>` to that note under the
   same length rule. An amendment states rulings and behavioural
   changes; the line-level trace belongs to the implementer's commit and the reviewer's re-check,
   not here. The ruling lists every existing test file it expects edited (planner-v1
   `existingTestEdits`) and the mutation red-proofs (within the item's budget) the fix must
   satisfy. For each claim a blocking finding rules wrong, the amending planner greps the feature's
   owned-file union and the repo for the claim's key nouns and lists every sibling occurrence in the
   amendment as `file:line` with an owner: fix in this item, route to a named sibling item's
   amendment, or follow-up item for a site outside the feature. Keep amendments terse: accumulated
   ones made a 50k `task-scope` in one run.
2. **Implementer, then blind test author, as fresh `<seat>-a<n>` seats, at the escalated effort**,
   each scoped to ruling `A<n>` only. Render each with `reseat ... --cause review` (`--cause test`
   for a post-run or wave-build test failure sent back to the owning seat) and dispatch a fresh
   Agent (description `<seat>-a<n>:<short>`, optionally followed by the display tag ` [<model>/<effort>]`) with the base stage's model and the `effort` the command returns, never a `SendMessage`
   resume: a resumed subagent keeps its effort, so it cannot escalate. The escalation `step` is 1
   plus the earlier ledger rows of the same base seat (a lower cycle) whose cause is `review` or
   `test`, and a row with no recorded cause counts; the effort is the base stage's effort raised by
   `step` levels, capped at the policy's `escalation.ceiling`. A `carry-in` or `breach` cycle does
   not raise a later one, planner bases keep their effort, and a reviewer is never reseated. When
   the output says `ceilingReached: true` and that cycle fails too, the next step is the existing
   decision path (raise a blocking decision), not another cycle at the same effort. The `test-plan`
   is the planner's note and stays frozen: the test author rewrites `test-manifest` in full (replacing superseded
   text, no `A<n>` section) and the implementer rewrites `implementation-notes` in full the same way.
3. **Orchestrator runs the amendment's bug-fix revert, if it names one,** in a scratch copy, never
   the shared tree (same rule as Step 1), applying it as "Applying a mutation or a narrowest
   revert" above describes. The amendment's named budget mutations carry forward to the declared
   post-merge steps (Step 7a) with the rest of the item's budget.
4. **Original reviewer, by name**, scoped to `git diff <prevReviewedSha>..HEAD -- <owned files>`
   plus the blocking findings, as "Re-review after fixes" below describes. A mechanical fix keeps this
   re-review too: it reads only that diff against the cited ids.

**Late carry-ins and orchestrator-originated fixes.** A carry-in that arrives after planning, or a
fix the orchestrator originates, is applied through an amendment: seat `planner-a<n>` with the
helper's `reseat` command (`--cause carry-in`, see Fallback below); it reads the carry-in and the
cited source, writes the `A<n>` amendment with the exact text, and `implementer-a<n>` applies it
(also `--cause carry-in`: not a failure, so the effort stays at the base seat's). On an item with no
planner stage, dispatch the amendment planner by hand and record it with `--extra-seats` (see
below). The orchestrator states the obligation and its source, never the replacement prose. A seat
applies orchestrator text verbatim only for a mechanical edit: a path, an id or a version string. A
pre-launch late carry-in on an item with no planner stage (the `lateCarryIns` of SKILL.md Step 3)
keeps its orchestrator disposition line, which states the obligation and source only.

A sibling hit found after the amendment is written goes through a planner amendment (`reseat
--cause carry-in`) or a follow-up item; it is never added to a fix seat's brief. A mechanical or
observation fix seat returns any other occurrence of the claim it fixed as `file:line`, and the
orchestrator gives each one an owner before the next dispatch.

**Dispositions at child close.** When a child's review returns Pass or Pass with observations,
write the child's `orchestrator-confirmation` before advancing it, under the run token while the run is open
(it is an orchestrator note, owned by the reserved `orchestrator` owner, so a token-less write in an open run is refused `note_owned_by_other`): one line per non-blocking
finding id (`O#` from a review-checklist, `N#` from a docs-accuracy or similar review) as
`fixed <sha>`, `follow-up <item-id>` (the item created first) or `accepted: <reason>`, ending
`N of N disposed`. Nothing is left for the parent review to carry.

**Observation triage.** `fixed` is the exception, not the default. An observation is fixed before
merge only when it names a concrete failure in behaviour this item added or changed: a race, a lost
write, a wrong result on a stated input, a gate that lets the wrong thing through. A hardening,
wording, test-depth or style observation is `follow-up` or `accepted`. The fix is one fresh
`implementer-a<n>` seat (`test-author-a<n>` when the finding is about the tests), rendered with
`reseat ... --cause review --findings <ids>` and dispatched at the model and returned `effort`,
scoped to the cited finding ids, with the review register as its ruling: no planner amendment is
written, since the finding already carries the obligation and its `file:line` source, and the
`reseat` prompt's FIX CYCLE line names those ids in place of an amendment. No
re-review follows unless the fix changes behaviour beyond the finding, in which case the original
reviewer re-checks that diff only. On a closed run the seat still runs under its own `<runId>-a<n>`
run (Fallback below). The Fail recipe above (the mechanical class, or the four seats of the
ruling-needed class) is for blocking findings only. Why: a wave whose two items both passed with observations spent about 80% of its own
seat tokens on full A1 cycles (trend `b1b8e194`).

**Fallback.** Resume-by-name works in Method B or when seats are dispatched by hand, and is kept
for the amending planner and the re-review; an escalated implementer or test-author cycle is always
a fresh seat (step 2 above). Method A seats run inside the implement-wave Workflow and generally
cannot be resumed after it ends; there, and for any seat that cannot be resumed, dispatch a fresh
seat with id `<seat>-a<n>` (e.g. `planner-a1`, valid when the item has a planner stage) and the
same scope, so the audit trail distinguishes the cycle. The server knows only schema seats,
so a fix-cycle seat runs under its **base** seat's assignment: on a still-open run, first re-`assign`
the base seat (`run-ops --phase assign --item <short> --seat <base seat>`, run token; this
supersedes the old assignment as attempt n+1) and write the new `seatToken` to the base seat's token
file. A `meta.review.mode` `handoff` fix cycle takes this still-open-run branch: the item is still a member of
the open run, and a second `open` over it is refused (an item must be in no other open run). After that re-assign,
reseat each fix-cycle seat with the run's own `plan.json` (`reseat --plan plan.json`, the command below), and after the
re-review verdict do step 5 below (the `session-tracking` and Outcome rewrite, then the `delegation-metadata` re-upsert)
under this run's token. A Fail's `a<n+1>` stays on this run too, and Step 7 closes it, not step 6.
Steps 1-6 are for a run already closed (the Otherwise mode of Step 5, where Step 7 closes the run once the review is
dispatched, or a cycle after a handoff run's Step 7): the cycle gets its own run over that one item, `<runId>-a<n>`.
Follow these steps in order:

1. Open a run over that one item, label `<runId>-a<n>`. `open` carries no `seatToken`; save the returned
   `orchestratorToken` (`coordinatorToken` before 4.1) as one line to its own token file beside the run's (for example
   `tokens/coordinator-a<n>.token`, never over `tokens/coordinator.token`), and never echo it.

```to-call
{"tool": "runs_write", "op": "open", "args": {"rootId": "<rootId>", "items": ["<itemId>"], "label": "<runId>-a<n>"}}
```

2. Bind a copy of the plan to the new run: `bind-run --in plan.json --server-run <uuid>`, written to
   `plan-a<n>.json`.
3. Re-`assign` the base seat under this run's token (`run-ops --phase assign --plan plan-a<n>.json`:
   run-ops reads the runId from the bound plan, and `plan.json` still targets the closed run) and write its
   `seatToken` to the base seat's token file.
4. Reseat each fix-cycle seat with `reseat --plan plan-a<n>.json` (the command below).
5. After the re-review verdict, rewrite the item's `session-tracking` under this run's
   token: the `Review: pending - ...` line becomes `Review: <verdict> after A<n> (mechanical|ruling) -
   <review-note key>` (`mechanical` for a cycle with no amending planner, `ruling` for the four-seat
   cycle) and the Outcome line becomes `Outcome: implemented, review <verdict> after A<n>` (final on a Pass;
   a Fail opens cycle `a<n+1>` with its own run). In the same step, before the close, re-upsert
   `delegation-metadata` per "Recording out-of-run seats".
6. Close the run (`runs_write` `close`, `runId` = this run's uuid, `reason` `completed`, run
   token). `completed` is refused while a seat is active, so every seat of this run, a re-review seat included, has ended its seat first.

Render the seat's prompt with the helper's `reseat` command instead of writing it by hand:

```
node "<helper>" reseat --plan <plan.json> --run <runId> --result <result.json> \
  --item <short> --seat <seat>-a<n> --cause review|test|carry-in|breach \
  [--findings <id,...>] [--declarations <file>] [--model <m>] [--tokens <n>] [--pre <sha>] [--assignment <uuid>]
```

`--seat` must be a stage seat of the item plus `-a<n>` (n >= 1, no leading zero); a reviewer seat
is not reseated (use `review-prompt`). `--cause` is required (missing or unknown exits 2): `review`
for a review Fail or a `fixed` observation, `test` for a failed test sent back to the owning seat,
`carry-in` for a late carry-in or orchestrator-originated fix, `breach` for a seat-breach
replacement. Only `review` and `test` on an implementer or test-author base escalate: the output's
`effort` is the base stage's dispatch effort raised by `step` levels and capped at the policy's
`escalation.ceiling` (`step` is 1 plus the earlier rows of the same base seat with cause `review` or
`test`, see step 2 of the ruling-needed recipe); every other cause and base keeps the base effort. The
output also carries `cycle`, `step`, `cause` and `ceilingReached` (true when the escalated cycle runs at the ceiling). A replay of a recorded seat returns the row's recorded `effort` and `step`.
`--findings <id,...>` (cause `review` only; any other cause is refused) is the mechanical class: it records the ids on the ledger row and names them in the FIX CYCLE line. Dispatch the seat
with the Agent `effort` parameter set to that `effort`. At the escalation ceiling the prompt also tells the seat to
stop and report once the checks pass. The prompt is the base stage's prompt under the `<seat>-a<n>`
commit trailer, with no ENTRY block, the base seat's token file and END SEAT on a bound plan
(`tokenFile` in the output), and a `FIX CYCLE A<n>` line. Its ruling clause is one of three: with `--findings`, `work only blocking findings <ids> in the item's review register`; on a schema with an `amendments` note, `work only ruling A<n> in the item's amendments note and the blocking findings it cites`; otherwise `work only section "## Amendment A<n>" of the item's planning note and the blocking findings it cites`. The line then ends with a rewrite-in-full instruction for each of `implementation-notes` and `test-manifest` the base stage owns (replace superseded text, no per-cycle section, history only as a final `Amendments:` list; a base owning neither gets none), and with one sentence `<key> is limited to <n> characters; rewrite it in full within that limit.` for each note the line names (`amendments`, `implementation-notes`, `test-manifest`) that the base stage's `noteLimits` carries. A test-author base on an item with a
declarations stage needs declarations from the result or `--declarations <file>` (plain text;
`none` or empty counts as absent), else the command exits 3 with `missingDeclaration:`. The output
JSON carries a `result` copy with the seat appended to `items[].reseats`
(`{seat, baseSeat, cycle, step, model, tokens, effort, cause, findings?, pre, assignment?}`; `pre` defaults to the item worktree's
`HEAD`, is recorded once and never moves, and so are `step`, `effort`, `cause` and `findings`; `assignment` is the `assignmentId` the base seat's
re-`assign` answered): write it back to `result.json`. Verify then judges the
test-author-before-implementer order only over item commits at or before the earliest recorded
`pre`, so an implementer-after-author fix cycle is accepted; a `pre` outside the run's history is a
finding. Verify trusts the ledger `pre`: a `--pre` earlier than an order violation hides it, so pass the real pre-fix `HEAD`.

**Re-review after fixes.** If the original reviewer seat cannot be resumed once fixes land, dispatch a
fresh `task-orchestrator:reviewer` (Agent description `reviewer-a<n>:<short>`, so `dispatch-meta` finds its transcript) scoped to the fix commits (`git diff <prevReviewedSha>..HEAD -- <owned
files>`) plus the original blocking findings. The orchestrator never writes a note a seat owns
(`review-checklist`, `test-manifest`, `test-plan`, `test-independence-audit`, or any other seat-owned
key): the server refuses it (`note_owned_by_other`), and a confirmation must never come from the
seat's own verdict being rewritten. Any orchestrator confirmation goes under its own key,
`orchestrator-confirmation` (role review, optional; a declared note with seat orchestrator on
feature-task and bug-fix, no seat on feature-implementation).

**Recording out-of-run seats.** Every seat dispatched outside the run for an item (re-review,
fix-cycle `<seat>-a<n>`, amendment planner) is recorded by re-running `dispatch-meta` (so the new transcripts are
in the file) and then
`node "<helper>" provenance ... --item <short> --meta <dispatch-meta.json> [--extra-seats <seat>:<model>[:unknown:<effort>:<cause>],...]` - with the
same flags as Step 3 — and
re-upserting that item's `delegation-metadata` (orchestrator-owned) under the run token of
the run holding the item (the still-open run, or the fix-cycle run before it closes; with no open run the
write is refused, so report it) with the two-line output (grammar line, then `extra-seats=...`). The list is cumulative: each re-run passes
every out-of-run seat so far.

**Label rule.** An agent's Agent `description` is its label; an optional display tag ` [<model>/<effort>]` may
follow and is stripped. This paragraph is the single source of the label table; every other file points here and does
not restate it.

| Agent | Label | Class |
|---|---|---|
| Run seat, fix seat | `<seat>[-a<n>]:<short>` | seat |
| Review lane | `<seat>.<skill>:<short>` | lane |
| Item reviewer, feature reviewer | `reviewer:<short>` (the parent's short id for the feature) | seat |
| Post-merge step runner | `<step>:<parent-short>` | red-proofs when the step is named so |
| Retrospective agent | `retrospective:<run8>` (first 8 hex of the server run id) | retrospective |
| Tier 2 or 2b orchestrator | `coordinator:<target-short>` | coordinator |
| Research, audit, mining | `research:<topic>` | research |

Any other description, or none, is class unlabelled. `<short>` is the item's 8-hex short id. A fix-cycle seat is
`implementer-a1:<short>`, a re-review is `reviewer-a<n>:<short>`, an amendment planner is `planner-a<n>:<short>`.
`dispatch-meta` wants `<seat>:<short>` for each plan item's stage seats plus `planner` and `reviewer`, and also keeps,
each under its own full label, the fix-cycle form `<seat>-a<n>:<short>` and the lane form `<seat>.<skill>:<short>` (a
lane on a fix-cycle base too) of a wanted label; a free-text description leaves the seat unknown. `provenance
--coordinator` finds the run's orchestrator by its exact label. The `red-proofs`, `retrospective`, `research` and unlabelled
classes are found only by `session-meters`.

Tokens and meters come only from the seat's transcript, via `--meta`: never from the Agent result, never from a
flag. A row's tokens are the non-cached sum (input + cache write + output) and the row carries its four meters as a
sixth field: `<seat>:<model>:<tokens>:<effort>:<cause>:<input>/<cacheWrite>/<cacheRead>/<output>` (a missing effort or
cause reads `unknown`). A seat with no transcript meters reads `unknown` (a five- or three-field row without meters) and
prints a stderr warning, a gap in the retrospective and never zero; a tokens figure passed in the ledger or in
`--extra-seats` is ignored with its own warning (the flag row keeps the tokens field positional: write `unknown`, and
the field is ignored whenever meta has the seat). Rows written before 4.0.1 (five or three fields) still parse.
Seats recorded by `reseat` are read from the `reseats` ledger in `--result`, listed first,
so `--extra-seats` is only needed for seats `reseat` never saw (re-review, or an amendment planner on an item with no planner stage); a seat
named in both takes the flag's model, and keeps the ledger's effort and cause when the
flag row has none. `--item` alone restricts the output to that
item; `--extra-seats` requires `--item`.

---

## Step 6 — Human checkpoints

These are not automatable from inside this skill; surface them and wait as the project's own
process requires:

- Ruling on a red test authored by an independent test-author seat is a **human or a
  separately-dispatched agent's** call, not this skill's.
- Under `meta.review.onFail` `stop`, a review Fail waits here for a human ruling on its class; the
  fix-cycle recipe of Step 5 runs only after it.
- A decision a seat raised (`awaiting_decision`, with its `decisionId`) or a pause decision of the
  run is answered by a human or a director, never by the orchestrator. Each one is reported with a
  `decision` report (a decision the orchestrator raises itself is reported the same way).
  For each item stopped `awaiting_decision`, read `items_read(select:"get")`. With no `decisionId`
  (a token-less seat could not raise), the orchestrator raises under the run token with
  `block: true`, building the question and options from the seat's `## Deviations requested`
  (see status-progression/references/decisions.md). When it is `resumable` before the run closes,
  resume it under the run token and carry the ruling; Step 9's re-snapshot re-dispatches it.
- Opening a PR and merging it are the checkpoints that carry an item from review to terminal in
  most projects — this skill does not open PRs itself; that's the project workflow's job.
- A merge round that conflicts on an `appendOnlyFiles` file in Keep a Changelog form is resolved with
  `node "<scripts>/resolve-changelog.mjs" --ancestor <f> --base <f> --branch <f> [--out <f>]`
  (`<scripts>` is the directory holding `<helper>`). It merges per bullet three-way: a one-sided edit or
  deletion is taken from the side that made it, and when both sides changed the same bullet differently the
  base branch's copy wins and the branch copy is printed to stderr as `DISCARDED [<section>] <key>`.
  A merge conflict on any other `appendOnlyFiles` file is resolved by keeping both sides' added lines.
  Exit 0 resolved, 1 duplicate heading (`DUPLICATE <kind> <name>`; fix by hand), 2 invalid input
  (`--out` is not written on 1 or 2). Stage mapping: `git show :1:<file>` is the ancestor;
  merging the base into the feature branch, `:2:` (ours) is the branch and `:3:` (theirs) is the
  base; in a rebase onto the base the two swap.
- A merge round git completes without conflict is not yet a semantic merge. Merge the base with
  `git merge --no-commit --no-ff <base>`, then list the files both sides changed: with `<mb>` =
  `git merge-base HEAD MERGE_HEAD`, intersect `git diff --name-only <mb> HEAD` (the branch side) and
  `git diff --name-only <mb> MERGE_HEAD` (the base side). For each prose file in the intersection
  (`.md`, agent, rule and skill files), read the merged region for duplicated or contradictory
  paragraphs and fix them before committing; for code, run the run profile's `verify[]` entries that
  name the `orchestrator` seat. Record `both-sides files: <list>, checked` (or `both-sides files:
  none`) in the merge commit's body and in the feature parent's `session-tracking` at finalization.

---

## Step 7 — Close and loop

Once the review hand-off (Step 5) has returned (`meta.review.mode` `handoff`) or been dispatched (otherwise), any review seats of this run have
been swept (Step 0b again), and any immediate human checkpoints (Step 6) are surfaced, run the declared
post-run steps, then close the run. Write `git diff --name-only <args.baseSha>..HEAD` of each worktree to
`<scratchpad>/run-wave/<runId>/changed-files.txt` (one path per line), run
`node "<helper>" post-run-steps --plan <plan.json> --when post-run --files-from <that file>`, and take
each returned step in order, fetching its rule (`config` `op` `rules`, `rootId`, `key` the step's `rule`) and
following it; a step in `skipped` did not apply and is reported with its reason. Then close the run: `node "<helper>" run-ops --plan <plan> --phase close --result <result.json>` renders
`{op: "close", runId, reason}` — `completed` when the result says `started: true`, `failed` when it
says `started: false` or the launch threw (no result); pass `--reason cancelled` for an explicit user
stop or `--reason abandoned` for a Resume re-plan of an unrecoverable run (any other `--reason` exits
2). Send it under the run token. Close through the `runs_write` tool, not REST: the retrospective trigger watches the tool call. `invalid_run_state` on a `completed` close means a seat is
still active: run Step 0b's sweep, then close again. The answer's `snapshot` carries `openDecisions`,
the number of decisions still open (a close withdraws none): save the close answer as `close.json`, then send the `closed` report
(`report --event closed --result <result.json> --close <close.json>`).

Report, in one place, every item that was **deferred** (cross-run edge, resource contention,
run-size cap — with reasons), every item that was **stopped** (invalid envelope, verify/notes-audit
failure, `awaiting_decision`, `run_paused`, `seat-token-rejected`, `seat-token-missing`), every item **held** live-owed,
and every item that was **excluded** at planning time (unowned required note, unavailable schema
config) — each with its specific reason, not a bare count. With the hook boundary
`scope` (the default) suggest no retrospective: the hooks fire one at the scope boundary, covering every run of the scope.
With boundary `run`, suggest `/session-retrospective --run <serverRunId> --session-dir "<folder>"` for this run. Then return to `SKILL.md` Step 9: re-run Step 2
(a fresh snapshot), letting the items surfaced in Step 4's `unblocked` join the new frontier.

Cleanup: once an item's seats have committed, delete its recovery snapshots with `git for-each-ref --format=%(refname) refs/wip/<short>` piped to `git update-ref -d` for each ref (`refs/wip/<short>` and `refs/wip/<short>-<seat>`). Leave a snapshot in place for any item that stopped without committing. Delete `<scratchpad>/run-wave/<runId>/tokens/` once the run is closed: its tokens are dead.

A closed run stays readable (`runs_read` `get`) and its pointer line (in `run-pointers`, or the `session-tracking` fallback) stays in place — Step 0 F7
reads only open and paused runs, so a finished run is never mistaken for an open one.

---

## Step 7a — Declared post-merge steps

Runs once the PR that holds the wave's work has merged (per-item mode: each item's PR; shared mode: the feature
PR, so for a shared wave this step follows the project's finalization) - never before a merge,
and never as a gate on one. The steps are the project's: `plan.json` `meta.postRun` holds the entries its
`run-profile.json` `postRun` declared, and this step runs those whose `when` is `post-merge`. Launch each
in the background and go on to `SKILL.md` Step 9; the next wave's planners do not wait for it.

1. **Select.** Write `git diff --name-only <merged SHA>^1..<merged SHA>` (the PR's own change, for a merge or a squash commit; per-item mode with several PRs writes the union over each PR's merged SHA) to
   `<scratchpad>/run-wave/<runId>/changed-files.txt` (one path per line), then run
   `node "<helper>" post-run-steps --plan <plan.json> --when post-merge --files-from <that file>`. It prints
   `{when, review, steps, skipped}`: `steps` are the declared steps that apply, in declared order, and
   `skipped` lists each step its `appliesTo` dropped with the reason `appliesTo matched no changed file`.
   Exit 2 is an argument error (a missing flag, a `--when` outside `post-run` and `post-merge`, an
   unreadable file): fix the call, do not retry it unchanged.
2. **Per step, in order,** fetch its rule (`config` `op` `rules`, `rootId`, `key` the step's `rule`) and follow
   the returned body. A `not_found` result means the step was not run: report it with its rule key, and never
   improvise the procedure. A step's `command`, when declared, is the command the rule names for it.
3. **The runner.** A step's background runner is one Agent with `description` `<step>:<parent-short>` (Label
   rule) and an explicit `model` and `effort` (the dispatch-model guard requires both). Once it returns, find
   the runner's own session folder: this step runs after the merge, so it can be a later session than the
   run's, and the run's session folder is not the one to use. Look under `~/.claude/projects` for the
   `agent-*.meta.json` whose `description`, display tag stripped, is `<step>:<parent-short>`; the folder is the
   part of its path before `/subagents/` (as in Step 3's layer meters). Run
   `node "<helper>" session-meters --session-dir <that folder> --label <step>:<parent-short>` and record the
   `agent-meters=` entry of `lines` that command prints for that label, followed by ` run=<runId>` (the plan
   run id), on the note the step's rule names. On `agent-meters=<step>:<parent-short>:unknown`, run the command
   once more on that folder; if the entry is still `unknown`, record it as it is, with ` run=<runId>` (a gap,
   never zero) and name the gap in the Step 7 report.
4. **Resume.** Record `postMerge.<step>: "done"` in the run's local `state.json` when a step finishes, so a
   resume does not repeat it.

A carry-in note is a requirement, not a hand-off dump: the source (item and finding id, or
the red-proof survivor), what the receiving item must do in at most five lines, how it is
verified (one command), and the acceptance criterion it should become. Anything that enumerates
files or lines goes in a `page` document the note names by slug. Target under 1200 characters.

---

## Step 7b - Feature closure

Applies to a parent with 2 or more children whose resolved schema has a review phase (for example a
`feature-implementation` type), once EVERY child is terminal (a child a declared post-merge step moves out, such as a live
check that needs a refreshed plugin cache or a user opt-in, is the exception: see "Post-merge steps"
below). Shared mode: before the feature PR is pushed, so before Step 7a. Per-item mode: after the last
child's PR has merged; it does not wait on Step 7a. Not covered here: a parent with one child (the project workflow's finalization decides how its
independent parent review runs) and a
parent whose schema has no review phase (it cascades to terminal when its last child completes and
its required notes are filled).

**Why every child first.** The feature review judges the whole merged range, so it waits for the
last child. On 4.0 the old hazard is gone: a terminal cascade into a parent in `review` is always
suppressed (`blocked: gate`, reason `review-pending`), so finishing a child never closes a
review-role parent, and the parent leaves review only by the explicit advance in item 4.

1. **Dispatch one feature reviewer.** The parent is in review (Step 5 "Wave parent review").
   Dispatch one `task-orchestrator:reviewer` with `description` `reviewer:<parent-short>` (Label rule) and an explicit `model` and `effort`: the values the
   parent's review dispatch profile names, else the `review` class (`task-orchestrator:model-effort`). Range: the merged diff of the feature's owned files,
   pathspec = the union of the children's owned files (the reviewer also runs `git diff --stat
   <range>` over the WHOLE range, without the pathspec, and flags any off-scope change; this
   whole-range check applies in shared mode, while in per-item mode compare each child PR's merged
   diff instead, since the base merges in between are not the feature's changes): shared mode, after `git -C <feature-worktree> fetch origin`,
   `git -C <feature-worktree> diff origin/main...HEAD -- <paths>` (three dots measure from the merge-base, so base commits merged between waves drop out, where a recorded base SHA reads them as the feature's); per-item mode the same pathspec over
   the base-branch range from the SHA before the first child merged to the merged tip, so unrelated
   base merges stay out. Input: the verdict line of each child's findings register (its
   `review-checklist`, or the first review-role note its reviewer filled when the schema declares
   none) and its `orchestrator-confirmation` count line (`notes_read(select:"get", ...)` per
   child; read the bodies, hand over the two lines), plus any child disposition line reading
   `follow-up` whose item does not exist yet. List any child without a review as such. The
   reviewer judges the merged range
   and writes only feature-level findings (cross-child seams, off-scope changes, the merged result
   of the children together); a child's already-disposed observation is never re-listed,
   re-numbered or "carried". The reviewer fills the parent's review-phase notes; the orchestrator
   never rewrites them.
2. **On Fail**, first read `meta.review.onFail` (Step 5): `stop` makes the Fail a Step 6 human checkpoint, and the
   path below runs only after the human rules the class. Under `fix-cycle` the default fix path is a fix seat (a fresh `implementer-a<n>` with `description` `implementer-a<n>:<parent-short>`, scoped to the
   finding's file, dispatched at the escalated effort: the step is 1 plus the seat's
   earlier review or test fixes, as Step 5 states) against the PARENT feature: its dispatch prompt must name it a NON-ENTRY seat
   that never transitions the parent. In shared mode it commits on the feature branch; in per-item
   mode there is no feature branch, so the fix lands as its own small PR against the base branch
   and the re-check reads that PR's diff. Either way it carries a `Seat: implementer-a<n>` trailer
   and a `[<parent-short>]` tag, and the orchestrator records the dispatch in the parent's
   `delegation-metadata`. Because a review-role parent no longer cascades to terminal, a child fix
   path is also allowed when the finding belongs to one child's files: `reopen` that child, let its
   own seats fix it, and complete it again — the parent stays in review. Prefer the parent seat
   unless the fix clearly belongs to one child. The SAME feature reviewer then re-checks only the
   fixed findings (a fresh reviewer seat when the original cannot be resumed). A blocking finding
   can only be disposed `fixed`.
3. **Dispose every finding.** In the parent's `orchestrator-confirmation` (role review, written by
   you with `notes_write` `upsert`), one line per finding:
   `<id>: fixed <sha|PR> | follow-up <item-id> | accepted: <reason>`, ending with
   `<N> of <N> disposed`. A follow-up item must exist before its line is written
   (`/task-orchestrator:create-item`).
4. **Complete.** The orchestrator's explicit `advance` `transition` `complete` on the parent, only
   after N of N.

**Post-merge steps.** After the feature PR has merged, run Step 7a's declared post-merge steps before item 4's
complete. A step that moves children out of the feature (the rule it names says whether it does) runs before
that complete, because a terminal parent takes no new children. Under `meta.review.mode` `handoff` the
project's finalization carries the same steps. No server gate enforces them: it is discipline, like the
dispositions below.

**Honest limit.** No server gate and no helper checks dispositions: `orchestrator-confirmation`
is a declared optional note, so this is discipline, not enforcement. Under `meta.review.mode` `handoff` the
project's finalization applies the same rules.
