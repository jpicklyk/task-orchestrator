# Post-run protocol

The run helper's `step` subcommand owns the order of these steps, the run phase and the helper calls they make: call `node "<helper>" step --run <scratchpad>/run-wave/<runId> --executor <scratchpad>/run-wave/executor.json` and carry out each batch it returns until `done`. Each `## Step` heading below is a step id that `step` reports, not a sequence to follow; the text under it describes what that step does. A `decide` action names, in `method`, the method file that holds its judgement. A message `wait` is answered `{"text": "<answer>"}`, first word lowercased one of its `accept` words; any other is asked again as a new `wait` (`<name>.r<n>`) with a `reason`. A retried item's post-run passes `--prior-result <scratchpad>/run-wave/<retried runId>/result.json` on the first `step` call: `step` stores the path and gives it to verify, the review prompts and the review-wave args (Step 1); a different path later exits 2.

**Carrying out a batch.** `step --start <request> --executor <file>` begins a run and `step --run <folder> --executor <file>` goes on; each prints `{contract, run, actions}`, and the next call takes `--run <run>` (the pre folder until the plan exists, then the run folder). Each action has an `id` of the form `<seq>.<i>`. Carry the actions out in order; a `decide`, `wait` or `done` is always the last of its batch. A `call` names a `tool` and its `args` (else `{ops}`); when it names a `tokenFile`, send that file's content, trimmed, as the top-level `seatToken`; when it carries `afterMs`, wait that long first; `profile` `director` sends it on the director profile (the run-token reissue, which runs only when the executor file says `reissue` true). A `tokenOut` list of `{path, field}` is applied to the answer before it is saved: write the value at the dotted `field` to `path`, delete that field from the answer, then save; a field the answer lacks is skipped (the `open` names `orchestratorToken`), so a file is never overwritten with nothing. A `git` action runs git with `argv`, with the variables of `env` set when it has one, and is answered `{"status": <exit>, "stdout": "<text>"}`. A `helper` action runs `node <script> ...argv` and is answered `{"exit": <code>, "stdout": "<text>", "stderr": "<text>"}`. A `report` sends its `text` to `to`, where `user` is the person; event `checkpoint` is Checkpoint 1's table, shown to the user. A `dispatch` starts an Agent with the fields of its `agent`, in the background unless the executor is the user session (a Code Mode step loop still starts it in the background and holds it pending until its notification, whatever its `background` flag; see code-mode.md); with `redactTokenFiles`, replace every value read from those files in the seat's text with `[redacted-token]` before saving; a `dispatch` with `sendTo` instead sends its `message` to that agent (`SendMessage`) and saves the reply. A `dispatch` answer is `{"ok": true, "text": "<the seat's final message>", "agentId": "<id>"}` (`agentId` when the host names the agent), or `{"ok": false, "error": {"code": "unknown_agent_type"}}` when the host has no such `subagent_type`. A background `dispatch` is answered only once its finish notification arrives: save its answer then, and send the batch's `--result` only when every dispatch in it has a saved answer, because an `ok` true entry for a dispatch with no saved answer makes `step` start that seat again. A `workflow` starts the named workflow with its `args` and is answered `{"ok": true, "taskId", "runId", "scriptPath"}` from the call's result; with `handoff` `director` it is not called here but handed to the director with the planned report (answered `{"ok": true}`); with `resume` `{scriptPath, resumeFromRunId}` it first stops the task `stopTask` names, then relaunches `Workflow({scriptPath, resumeFromRunId})`. A `wait` for `notification` is answered with the result-v1 or `{"outputFile": "<path>"}`. A `decide` is judged from its `method` file and its `inputs`, and answered with JSON that fits its `outputSchema`; a `reason` on it means the last answer failed that check, so judge again. After `done`, stop and send no `--result`. Save every answer as JSON at its `saveAs`, an error answer too, with no token key at any depth (`step` exits 3 on one). Then call `step` again with `--result <file>`, a JSON array holding one `{id, ok, error?}` per action of the batch in order, the closing `decide` or `wait` included; `ok` false records its `error`.

**Wait words.** A `decision` report names a decision to answer, a wait, or a run action the director should take (a reissue, a close by hand). The orchestrator's own steps and every report that waits on nobody (Ship's reports, a planning stop, a Ship folder not rebuilt) are `notice` reports. What the orchestrator does itself is not reported to the director first: for a background orchestrator or a Code Mode loop `step` emits a `decide` of kind `orchestrator-step` (`methods/orchestrator-step.md`) saved under the wait's own name, and tells the outcome in a `notice` report (`<step> <items>: <word> by the orchestrator`, `needs: nothing`). In the user's session a `decision` report and a wait still stand for an orchestrator step, its text saying the orchestrator does the step.

| Wait | The orchestrator does | Words | Who answers |
|---|---|---|---|
| `live-owed-wait` | runs or defers each open entry | `resolved`, `hold` | the orchestrator |
| `orchestrator-notes-wait` | writes the missing orchestrator-owned work notes | `written`, `stop` | the orchestrator |
| `routes-wait` | applies the routes | `routed`, `stop` | the orchestrator |
| `<short>/amended-<k>` | writes the amendment of a ruling-needed Fail (no planner seat) | `amended`, `stop` | the orchestrator |
| `unraised-ruling` | raises the decision of a stopped item that has none | `ruled` | the orchestrator |
| `close-retry` | clears the cause of a refused close | `retry`, `abandon` | the orchestrator |
| `<short>/fail-answered-<k>-<r>` | nothing: `step` raised a deviation decision for a review Fail under `onFail` `stop` | the item id, its short or `answered` | the director or the user answers the decision, then sends the item id, its short or `answered` |

An answer invalid twice takes the step's stop word: `live-owed-wait` `hold`, `orchestrator-notes-wait` `stop`, `routes-wait` `stop`, `<short>/amended-<k>` `stop`, `close-retry` `abandon`; `unraised-ruling` has none, so the closed report names the gap `decision for <shorts> not raised`. After `ruled` a `decision` report names the item shorts the decision was raised for and asks the director to answer it.

---

## Step 0 — Load the result

`step` saves `<scratchpad>/run-wave/<runId>/result.json`: under Method A from the notification `wait`'s answer, under Method B from state. Any item with no envelope
recorded at all — neither a successful `stage-result` nor a `stopped` marker — is treated as
`stopped: "agent returned null"`. A result with `started: false` (or a launch that threw) means
nothing ran: close the run `failed`. A paused run answers the phase update `run_paused`: `step` saves the first `run_paused` answer verbatim as `paused.json` and sends one `paused` report. Orchestrator post-run scripts write new, run-scoped file names and never write over a seat's artifact; run-planner's `--out <path>` refuses a launched run's existing files unless `--force`; a shell redirect (`> plan.json`) bypasses that guard, so write over a launched run's files only through `--out`.

When the notification's result is cut short, answer the `wait` with `{"outputFile": "<path>"}` naming the task output file it points to: `step` reads that file's `result` member and checks its contract `implement-wave/result-v1`.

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
derived for that item (`null` when the item had no planner-v1 output to derive one from), with
`items[].redProof.orchestratorTurn` saying whether that shape leaves the orchestrator work, and `items[].redProof.commands`,
the `orchestrator`-seat verify entries whose `appliesTo` (when declared) matches a file of the item's tagged commits
(`methods/red-proof.md`). An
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
the file, or no single match leaves the output unchanged (the item still fails closed). Without the flag
`step` looks in the other run folders beside this one (each `result.json` and `state.json`) and takes
the planner output only when every earlier answer for the item is the same.

**A type with no planner seat.** Nothing declares files for its items (`noPlannerSeat` on the plan item), so
verify reports none of their writes unowned and warns `<short> no planner seat: file ownership not checked`.
A write to a file another item declares exactly is still a finding.

On an item with planner output, verify also checks the planner's sweep and the test author's scenario
coverage. Two findings fail the item: `planner sweep <kind> "<grep>" disposed <d> of <h>` (a `sweep`
entry with fewer disposed than hits; the grep is cut to 60 characters) and `test-manifest misses plan
scenario <id>` (an id in the planner's `testPlanScenarios` that the test author's `manifestScenarios`
lacks, reported once per id). Two warnings do not: `<short> planner sweep not reported` (the planner
returned no `sweep` list) and `<short> docs sweep unowned <file>` (one per file in an entry's
`unowned`); each carries the item's `<short> ` prefix. Step 5 routes the unowned files.

**`appliesTo` and `knownRed`.** Method: `methods/red-proof.md`.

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

`step` does not stop an item whose only findings are `<seat> wrote unowned <file>`: it asks one `decide` of kind `unowned-writes` (`methods/unowned-writes.md`) whether a planning note declared each file. A declared item stays live and its `Deviations:` line gains `wrote <files> outside its declared files: <reason>`; an undeclared one stops `verify: <finding>`. Where a seat owns the closure record, `step` cannot write the line and the closed report names the gap `<short> ownership declared, Deviations not written`.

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

**Red-proofs themselves are run by you, the orchestrator.** Method: `methods/red-proof.md`.

**The red-proof policy.** Method: `methods/red-proof.md`.

The decision-point **budget mutations** are not run here: they run after the PR that holds the wave's work merges (per-item mode: each item's PR; shared mode: the feature PR),
batched across the wave, at the merged SHA, by the project's declared post-merge step (Step 7a below).
Carry each item's `redProof.shape` forward to that step unchanged.

A `verify` failure (`items[].ok: false`, non-empty `findings`) on any item
means that item **fails this run** — do not advance it in Step 4 below, and surface the specific
failure (missing SHA, foreign file, missing trailer, failed red-proof, an undisposed sweep hit, a plan
scenario the manifest misses) rather than a generic
"verify failed".

**Applying a mutation or a narrowest revert in the scratch copy.** Method: `methods/red-proof.md`.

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

Every note named below is found by its purpose (0015): the plan's `notePurposes` gives the item's key for each purpose and `meta.scopeNotePurposes` the scope parent's. The names below are the fallback keys, read when the schema marks no note with that purpose.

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
If one of the item's plan stages lists `session-tracking` in `stages[].notes` (that stage's seat owns
it), skip `session-tracking` for that item and record its outcome in the
run report instead.

1. **`session-tracking`** (the closure record) - its lines, their order and their forms are rule
   `grammar.closure-record`'s (fetch it with `config` `rules` when the dispatch did not give it); what
   they hold is the bundled `closure-notes` rule's. `Deviations:`, `Friction:` and `Observations:` as
   `methods/closure-lines.md` gives them; `Follow-ups: see orchestrator-confirmation`. Write this
   **after** verify and the notes audit have run, in confirmed past tense - not as a speculative
   "pending verification" draft you intend to edit later. When the item's schema has a review phase (a
   review-role note, or a review trait such as `needs-docs-accuracy-review`), the confirmed state
   is "implemented, review pending", and the record's closing review line also carries, on that line,
   `; fix cycles are recorded in the item's amendments note or its planning note's Amendment A<n> sections`.
   `Outcome: success` is reserved for items whose schema has no review phase.
   Method: `methods/closure-lines.md`.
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
   do not hand-write it, and do not reorder its fields. An item whose resolved schema declares no `delegation-metadata` key gets its line only in the Step 7 report, never in an undeclared key. `step` writes provenance.json as `{items: {<short>: line}, layerMeters?}`. The block format is unchanged.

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
   schema declares no `delegation-metadata` key, the line goes only in the Step 7 report. `step` meters the coordinator layer under the executor's optional `coordinatorLabel` (non-empty; the exact dispatch label, `coordinator:<target-short>` for tiers 2 and 2b), the session layer from dispatch-meta transcripts since `openedAt`.

---

## Step 4 — Batched advance

**Live-owed hold first.** For each item that passed Steps 1–2, read its `session-tracking` note
(`notes_read(select:"get", itemId, key:"session-tracking")`): a `**Live-owed**:` line naming an
open entry holds that item in work — leave it out of the call below and report it. When the line
is absent, read the item's spec note's State matrix the same way; no line and no open matrix
entry means no hold. An entry that needs a refreshed plugin cache runs in the Step 7b post-merge
steps once the PR merges; until then it is deferred, as "A held item waits with the run open" below
says.

**One** `advance` call, under the run token, with one `transition` element per item that
passed Steps 1–2 and is not held: `trigger: "start"` for an item whose schema has a review phase,
`trigger: "complete"` for one that doesn't ("final for this run" means "no review phase to enter",
not "this is the item's last ever transition"). Before this call, `step` asks for each required work-phase note that the orchestrator owns and the helper does not write (the helper writes the closure record, the dispatch provenance and the run pointer): it reads the item's notes, and for any still missing it sends the `orchestrator-notes` step, which you answer `written` once you have written each named note under the run token, or `stop`. An item still missing a note after `written` is stopped, not advanced. An item that failed Step 1 or Step 2 is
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
  leaves review only by an explicit advance (Step 5 "Feature review", Step 7b). Informational.
  A parent in work whose schema has a review phase is not listed: the cascade moves it into review
  itself (an applied entry with `targetRole: review`).
- An element error is per element (`data.results[i].error`): `run_paused` stops this step and is
  surfaced; anything else is reported for that item.

**A held item waits with the run open.** Then the orchestrator's step `live-owed` (see Wait words) names each held item, and
waits for `resolved` or `hold`. Before answering `resolved`, run each open entry, or defer it to a
tracked item (an entry that can only run after the merge is deferred this way, since the Step 7b
holder does not exist yet). On `resolved`, read each held item's `session-tracking` again: an item
with no open entry left goes into one more `advance` call of the same shape, so a review-phase item
reaches Step 5 before the close. An item still open is reported and waited on again. On `hold` the
held items stay in work and are not advanced, and the Step 7 closed report's needs names them.

---

## Step 5 — Review hand-off

**Route every unowned docs hit.** Method: `methods/route-unowned.md`.

`step` applies an `amendment:<T>` route itself when T is a plan item in review with a planner stage (`planner-v1`) and a seat that enters work: it writes one carry-in note `carry-in-route-<hit>` per hit item on T (created, never overwritten; the body names the files and amendment A<n>), then reseats the planner stage's seat (`<planner>-a<n>`) with `--carry-in` for those keys and the entering seat (`<seat>-a<n>`), whatever their names, before any reviewer. T's review cycles number after A<n>. An `amendment:` owner `step` cannot apply (T not a run member, not in review, or without a planner or implementer stage, or the note write failed; owner `amendment:<T>`), one whose target stopped while `step` applied it (owner `amendment:<T> stopped`), a `follow-up:` item that does not exist (`follow-up:<id8> not found`) or cannot be read (`follow-up:<id8> error <code>`) makes `step` send one `decision` report with a `routes:` line (`<file> -> <owner>`) listing only those routes and wait for `routed` or `stop` before any reviewer: apply them, then answer `routed`; `stop` stops the hit items of those files.

**Under `meta.review.mode` `handoff`.** Method: `methods/project-step.md`.

**Otherwise**, per advanced item that entered a review phase: on a bound run, first assign its
review lane like any schema seat (`<lane>` is the plan item's `reviewSeats[0]`, `reviewer` when the item has none; an item whose review notes are all orchestrator-owned has no lane: `step` assigns none and settles it reviewed, reason `no review lane`) — `node "<helper>" run-ops --plan <plan> --phase assign --item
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
`Workflow({name: "task-orchestrator:review-wave", args: <that object, as a real object>})`. On the notification, take the item verdict from the verdict lanes (a findings lane's findings are in `lanes[]` with output `findings-v1` and never set it), run Step 0b's sweep, and continue. Without
`Workflow`, keep the generic `review-prompt` path above.

**Feature review.** Before any reviewer for the wave parent itself is dispatched or handed off
(a feature-level review; its reviewer's `description` is `reviewer:<parent-short>`, Label rule), `items_read(select:"context",
itemId:<parent>)` and branch on its role. No review-role entry in its schema → do not advance it:
`start` from work with no review phase lands terminal. Role `work` and `gateStatus.canAdvance` →
`advance` `transition` `start` (work→review) under the run token first, then dispatch. Role
`work`, not `canAdvance` → fill the orchestrator's own missing work notes or surface the seat-owned
ones; never dispatch a reviewer at a work-role parent. Role `queue` → run the `SKILL.md` Step 5
parent check first. Already `review` → dispatch. On 4.0 a review-role parent is never moved by a
child's terminal cascade (it is suppressed with reason `review-pending`), so the parent can enter
review as soon as its work notes are filled. When its last child finishes, the cascade moves a
work-role parent with a review phase into review itself, so it is usually already in review here.

**Worktree items.** The review-prompt helper does not know where an item was built. For an item
built in a worktree, append the worktree path beside the diff command in the generated review
prompt; each review note's guidance says how its pointed skill applies to that diff.

**Fix cycle after a Fail.** Method: `methods/review-outcome.md`.

**Who rules, and the record.** A ruling-needed Fail is ruled by the planner seat the item's type
declares (its served schema's first queue seat), dispatched as `<planner>-a<n>` even when the plan has
no planner stage (an item resumed in work), and by the orchestrator only when the type declares none:
on such an item `step` hands the orchestrator the amended step (see Wait words) and waits for `amended`, and no `planner-a<n>` seat
is dispatched for a planner the item does not declare. The orchestrator then writes amendment `A<n>` itself (step 1
below, by the orchestrator instead of the planner) and the cycle goes on from step 2. A mechanical
Fail needs no ruling beyond its class. Each Fail is recorded in the item's dispatch provenance (its
`delegation-metadata`) as one `review-fail=` line: the class, its one-line reason, who ruled
(`ruled-by=<planner seat>` or `ruled-by=orchestrator`) and the fix seats dispatched for that cycle
(grammar: "Provenance grammar" in the session-retrospective skill's `references/metrics.md`). `step`
writes it under the run token once the item's review settles whenever a fix seat ran or a Fail was recorded (the `extra-seats` rows hold every fix seat and every in-run re-review, then the `review-fail=` lines), keeping any prose lines; by hand, the
`provenance --item` output carries it from the result's `reviewFails` (see "Recording out-of-run
seats").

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
   the shared tree (same rule as Step 1), applying it as `methods/red-proof.md`
   describes. The amendment's named budget mutations carry forward to the declared
   post-merge steps (Step 7a) with the rest of the item's budget.
4. **Original reviewer, by name**, scoped to `git diff <prevReviewedSha>..HEAD -- <owned files>`
   plus the blocking findings, as "Re-review after fixes" below describes. A mechanical fix keeps this
   re-review too: it reads only that diff against the cited ids.

**Late carry-ins and orchestrator-originated fixes.** A carry-in that arrives after planning, or a
fix the orchestrator originates, is applied through an amendment: seat `planner-a<n>` with the
helper's `reseat` command (`--cause carry-in --carry-in <key,...>` naming the carry-in notes written after the plan, see Fallback below); it reads the carry-in and the
cited source, writes the `A<n>` amendment with the exact text, and `implementer-a<n>` applies it
(also `--cause carry-in`: not a failure, so the effort stays at the base seat's). On an item with no
planner seat, the orchestrator writes amendment `A<n>` itself and then reseats only the implementer:
no amendment planner is dispatched for a seat the item does not declare. The orchestrator states the obligation and its source, never the replacement prose. A seat
applies orchestrator text verbatim only for a mechanical edit: a path, an id or a version string. A
pre-launch late carry-in on an item with no planner stage (the `lateCarryIns` of SKILL.md Step 3)
keeps its orchestrator disposition line, which states the obligation and source only.

A sibling hit found after the amendment is written goes through a planner amendment (`reseat
--cause carry-in`) or a follow-up item; it is never added to a fix seat's brief. A mechanical or
observation fix seat returns any other occurrence of the claim it fixed as `file:line`, and the
orchestrator gives each one an owner before the next dispatch.

**Dispositions at child close.** Method: `methods/dispositions.md`.

**Observation triage.** Method: `methods/review-outcome.md`.

**Re-review after an observation fix.** Method: `methods/observation-fix.md`.

**Fallback.** Resume-by-name works in Method B or when seats are dispatched by hand, and is kept
for the amending planner and the re-review; an escalated implementer or test-author cycle is always
a fresh seat (step 2 above). Method A seats run inside the implement-wave Workflow and generally
cannot be resumed after it ends; there, and for any seat that cannot be resumed, dispatch a fresh
seat with id `<seat>-a<n>` (e.g. `planner-a1`, valid only when the item declares a planner seat) and the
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
   `orchestratorToken` as one line to its own token file beside the run's (for example
   `tokens/coordinator-a<n>.token`, never over `tokens/coordinator.token`) (rule `protocol.orchestrator`).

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
  [--findings <id,...>] [--carry-in <key,...>] [--declarations <file>] [--model <m>] [--tokens <n>] [--pre <sha>] [--assignment <uuid>]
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
`--carry-in <key,...>` (cause `carry-in` on a planner base only; anything else, a key not starting `carry-in-`, `carry-in-dispositions` or an empty key exits 2) names carry-in notes written after the plan: CARRY-INS lists the plan's keys then these, the FIX CYCLE line names them (`write ruling A<n> in the item's amendments note for carry-in notes <keys>, and work only that ruling`, or the `## Amendment A<n>` section form), the row records them, and a replay without the flag renders the recorded keys. A replay whose `--carry-in` list differs from the recorded one (ordered, after trimming and de-duplicating) exits 2: a different list is a different amendment and takes the next cycle seat.
`--findings <id,...>` (cause `review` only; any other cause is refused) is the mechanical class: it records the ids on the ledger row and names them in the FIX CYCLE line. Dispatch the seat
with the Agent `effort` parameter set to that `effort`. At the escalation ceiling the prompt also tells the seat to
stop and report once the checks pass. The prompt is the base stage's prompt, with the base seat's VERIFY entries, under the `<seat>-a<n>`
commit trailer, with no ENTRY block, the base seat's token file and END SEAT on a bound plan
(`tokenFile` in the output), and a `FIX CYCLE A<n>` line. Its ruling clause follows the flags and the schema: with `--findings`, `work only findings <ids> in the item's review register`; with `--cause breach` and neither flag, `redo the <base seat> seat's work from the item's notes; this seat replaces one that breached`; with `--carry-in`, the carry-in form stated above; with neither, on a schema with an `amendments` note, `work only ruling A<n> in the item's amendments note and the blocking findings it cites`; otherwise `work only section "## Amendment A<n>" of the item's planning note and the blocking findings it cites`. The line then ends with a rewrite-in-full instruction for each of `implementation-notes` and `test-manifest` the base stage owns (replace superseded text, no per-cycle section, history only as a final `Amendments:` list; a base owning neither gets none), and with one sentence `<key> is limited to <n> characters; rewrite it in full within that limit.` for each note the line names (`amendments`, `implementation-notes`, `test-manifest`) that the base stage's `noteLimits` carries. A test-author base on an item with a
declarations stage needs declarations from the result or `--declarations <file>` (plain text;
`none` or empty counts as absent), else the command exits 3 with `missingDeclaration:`. The output
JSON carries a `result` copy with the seat appended to `items[].reseats`
(`{seat, baseSeat, cycle, step, model, tokens, effort, cause, findings?, carryIns?, pre, assignment?}`; `pre` defaults to the item worktree's
`HEAD`, is recorded once and never moves, and so are `step`, `effort`, `cause`, `findings` and `carryIns`; a replay whose `--findings` list differs from the recorded one exits 2; `assignment` is the `assignmentId` the base seat's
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
`orchestrator-confirmation` (role review, optional; where a schema declares it, its seat is
`orchestrator`).

**Recording out-of-run seats.** Every seat dispatched outside the run for an item (re-review,
fix-cycle `<seat>-a<n>`, amendment planner) is recorded by re-running `dispatch-meta` (so the new transcripts are
in the file) and then
`node "<helper>" provenance ... --item <short> --meta <dispatch-meta.json> [--extra-seats <seat>:<model>[:unknown:<effort>:<cause>],...]` - with the
same flags as Step 3 — and
re-upserting that item's `delegation-metadata` (orchestrator-owned) under the run token of
the run holding the item (the still-open run, or the fix-cycle run before it closes; with no open run the
write is refused, so report it) with the output (grammar line, then `extra-seats=...`, then one `review-fail=` line per
recorded Fail, which `provenance --item` renders from the result's `reviewFails`), keeping any prose line of the
current body below them. The list is cumulative: each re-run passes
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
so `--extra-seats` is only needed for seats `reseat` never saw (a re-review); a seat
named in both takes the flag's model, and keeps the ledger's effort and cause when the
flag row has none. `--item` alone restricts the output to that
item; `--extra-seats` requires `--item`.

---

## Step 6 — Human checkpoints

These are not automatable from inside this skill; surface them and wait as the project's own
process requires:

- Ruling on a red test authored by an independent test-author seat is a **human or a
  separately-dispatched agent's** call, not this skill's.
- Under `meta.review.onFail` `stop`, a review Fail waits here for a ruling on its class: `step` raises a `deviation` decision (options `mechanical-<seat>` per work seat, `ruling-needed`, `stop`; not blocking) under the run token, sends a `decision` report and waits for the item id, its short or `answered`, then reads the decision. An open one is waited on again, a withdrawn one raised anew. The fix-cycle recipe of Step 5 runs only after it.
- A decision a seat raised (`awaiting_decision`, with its `decisionId`) or a pause decision of the
  run is answered by a human or a director, never by an orchestrator another session or a director
  started (the one exception, for the user's own session, is rule `protocol.orchestrator` rule 2). Each one is reported with a
  `decision` report (a decision the orchestrator raises itself is reported the same way). A report about follow-ups or feature review that waits on nobody is a `notice`.
  For each item stopped `awaiting_decision`, read `items_read(select:"get")`. With no `decisionId`
  (a token-less seat could not raise), the orchestrator raises under the run token with
  `block: true`, building the question and options from the seat's `## Deviations requested`
  (see _shared/decisions.md). When it is `resumable` before the run closes,
  resume it under the run token and carry the ruling; Step 9's re-snapshot re-dispatches it.
- Opening a PR and merging it are the checkpoints that carry an item from review to terminal in
  most projects — this skill does not open PRs itself; that's the project workflow's job.
- A merge round that conflicts on an `appendOnlyFiles` file is resolved by the project's own
  workflow; where it gives none, keep both sides' added lines.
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
`node "<helper>" post-run-steps --plan <plan.json> --when post-run --files-from <that file>`; each returned step
is run as `methods/project-step.md` describes ("Per step, in order"). Then close the run: `node "<helper>" run-ops --plan <plan> --phase close --result <result.json>` renders
`{op: "close", runId, reason}` — `completed` when the result says `started: true`, `failed` when it
says `started: false` or the launch threw (no result); pass `--reason cancelled` for an explicit user
stop or `--reason abandoned` for a Resume re-plan of an unrecoverable run (any other `--reason` exits
2). Send it under the run token. Close through the `runs_write` tool, not REST: the retrospective trigger watches the tool call. `invalid_run_state` on a `completed` close means a seat is
still active: run Step 0b's sweep, then close again. The answer's `snapshot` carries `openDecisions`,
the number of decisions still open (a close withdraws none): save the close answer as `close.json`, then send the `closed` report
(`report --event closed --result <result.json> --close <close.json>`). The `closed` report `step` builds carries a `settled:` line (between `friction:` and `needs:`: `findings fixed F, follow-up U, accepted A; carry-ins rejected R; ownership declared D`, counted from the saved answers) and a `friction:` line (between `close:` and `needs:`, absent when none) with the judged `runFriction` (methods/closure-lines.md), joined with the planning friction when planning left any; the `report` command prints neither `friction:` nor `routes:`. `step` appends that friction text, the same joined text, to the target parent's `session-tracking` `Friction:` as `run <run8>: <text>`, once per run.

Report, in one place, every item that was **deferred** (cross-run edge, resource contention,
run-size cap — with reasons), every item that was **stopped** (invalid envelope, verify/notes-audit
failure, `awaiting_decision`, `run_paused`, `seat-token-rejected`, `seat-token-missing`), every item **held** live-owed,
and every item that was **excluded** at planning time (unowned required note, unavailable schema
config) — each with its specific reason, not a bare count. With the hook boundary
`scope` (the default) suggest no retrospective: the hooks fire one at the scope boundary, covering every run of the scope.
With boundary `run`, suggest `/session-retrospective --run <serverRunId> --session-dir "<folder>"` for this run. Then return to `SKILL.md` Step 9: re-run Step 2
(a fresh snapshot), letting the items surfaced in Step 4's `unblocked` join the new frontier.

Cleanup: `step` deletes the recovery snapshots of every item not stopped, `refs/wip/<short>` and `refs/wip/<short>-<seat>`, listed by `git for-each-ref` and each deleted by a `git update-ref -d` action; a stopped item keeps its snapshot. Once the run is closed, `step` removes `<scratchpad>/run-wave/<runId>/tokens/`; an abandoned close keeps both the snapshots and `tokens/`.

A closed run stays readable (`runs_read` `get`) and its pointer line (in `run-pointers`, or the `session-tracking` fallback) stays in place — Step 0 F7
reads only open and paused runs, so a finished run is never mistaken for an open one.

---

## Ship

Ship takes accepted work to done, on a closed run (Ship follows the close, and the retrospective with it). `step --run <run> --result <file>` takes one event:

- `[{"event": "ship", "items"?: ["<short>"]}]`, before the merge: send it where the project's merge step arms the merge. On a type with an acceptance gate it follows the yes that `/task-orchestrator:accept` takes; for a yes given while the run is open, send it after the close.
- `[{"event": "merged", "sha": "<merged sha>", "items"?: ["<short>"]}]`, once the merge has happened.

`items` narrows the event to those plan items; without it every plan item is meant. In per-item mode pass the `items` of the merged PR on `merged`, so an item whose PR has not merged is not shipped. Either event on a run that is not closed, an unknown short or an empty list exits 2. No Ship call carries a token.

**Ready.** An item ships when it is in work or review, `start` reaches terminal, every note a decision fills is filled, and nothing but its ship record (the note with `purpose: ship-record`) is missing. `step` reads this from the server on every entry and names why an item is not ready.

**Before the merge.** Over the ready items `step` runs the declared `accept` steps (`methods/project-step.md`), then verifies each step's commits: the subject ends with `[<short>]` of a shipping item in that worktree and the message has the step's `Seat:` line. A step that is not done, or a finding, leaves the items accepted: fix it and send `ship` again. A finding on a commit is fixed by rewriting that commit first, because a `ship` sent again records a new HEAD and no longer checks the old commit. When every step is clean the items are merge-ready and `step` reports that the merge may be armed. `step` never arms or merges.

**After the merge.** The shipping items are the merge-ready ones, plus any other whose type declares a ship record that is still missing while the item is otherwise ready, so a later session resumes Ship with `merged` once the PR has merged (else with `ship`) from the same run folder. The post-merge steps (Step 7a) run first. Then, per shipping item, `step` writes the declared ship record (the merge, the run, how each post-merge step ended), sends one `start` over those items (the server closes an auto parent), and goes on to Step 7b. An item with no ship record and no `ship` event is left to the project's own complete. In shared mode a type with a ship record completes its children only after the merge, so its feature review runs on `merged`, not on `closure`.

**A failed post-merge step** (`not-run` or `failed`) is asked once more. A second failure raises a `deviation` decision (`retry` or `skip`, nothing blocked): the shipping items get no record and no `start`, and Step 7b waits. Once it is answered, send `merged` again with the same sha: `retry` asks the step again (a failure raises the next decision), `skip` ships and records the step as skipped.

**Without the run folder.** For a closed run whose folder is gone, or for work done without a run, `node "<helper>" step --ship <request.json> --executor <executor.json>` rebuilds a folder from the server and git; carry out its batches as any other. The request is `{"contract": "run-wave/ship-request-v1", "scratchpad": "<absolute path>", "items": ["<item id>"], "base": "<sha the work started from>", "run"?: "<server run id>", "worktree"?: "<absolute path>"}`. `worktree` defaults to the run's shared worktree; name it with no run, and in per-item mode, which takes one item per request. After the `done`, send `ship` or `merged` with `--run` to the folder that output names as `run`: a run folder that still exists is named instead of a new one. A notice report means nothing was built, and a folder rebuilt earlier is unchanged: clear its cause and send `--ship` again. With no `run`, an item an open or paused run holds is refused. When the shared worktree is gone, run `--ship` from the repository. Accept steps commit into the pull request, so each `ship` reads the folder's worktree and is refused while it is gone, detached or on the default branch, or is a main checkout its run does not name; `merged` runs either way. Check out the pull request's branch there, or send `--ship` with a `worktree` that has it.

A rebuilt folder does not know which worktrees the run created, so every `created` is false and a cleanup step leaves each worktree and branch. It names no scope item, so Step 7b does not run; review the feature by its usual means. It holds no earlier merge-ready mark: an item with no ship record whose folder was lost between `ship` and `merged` is reported by `merged` and left to the project's own complete. Do not send it `ship` after the merge, which would run the accept steps on merged work.

---

## Step 7a — Declared post-merge steps

Step 7a is Ship's after-merge half: a step that is not done is retried once, then left to a decision (see Ship).

Runs once the PR that holds the wave's work has merged (per-item mode: each item's PR; shared mode: the feature
PR, so for a shared wave this step follows the project's finalization) - never before a merge,
and never as a gate on one. The steps are the project's: `plan.json` `meta.postRun` holds the entries declared when
the run was planned (`references/snapshot.md`, `runSteps`), and this step runs those whose `when` is `post-merge`. Launch each
in the background and go on to `SKILL.md` Step 9; the next wave's planners do not wait for it.

1. **Select.** Write `git diff --name-only <merged SHA>^1..<merged SHA>` (the PR's own change, for a merge or a squash commit; per-item mode with several PRs writes the union over each PR's merged SHA) to
   `<scratchpad>/run-wave/<runId>/changed-files.txt` (one path per line), then run
   `node "<helper>" post-run-steps --plan <plan.json> --when post-merge --files-from <that file>`. It prints
   `{when, review, steps, skipped}`: `steps` are the declared steps that apply, in declared order, and
   `skipped` lists each step its `appliesTo` dropped with the reason `appliesTo matched no changed file`.
   Exit 2 is an argument error (a missing flag, a `--when` outside `post-run`, `post-merge` and `accept`, an
   unreadable file): fix the call, do not retry it unchanged.
2. **Per step, in order.** Method: `methods/project-step.md`.
3. **The runner.** A step's background runner is one Agent with `description` `<step>:<parent-short>` (Label
   rule) and an explicit `model` and `effort` (the dispatch-model guard requires both). Once it returns, find
   the runner's own session folder: this step runs after the merge, so it can be a later session than the
   run's, and the run's session folder is not the one to use. Look under `~/.claude/projects` for the
   `agent-*.meta.json` whose `description`, display tag stripped, is `<step>:<parent-short>`; the folder is the
   part of its path before `/subagents/` (as in Step 3's layer meters). Run
   `node "<helper>" session-meters --session-dir <that folder> --label <step>:<parent-short>` and record the
   `agent-meters=` entry of `lines` that command prints for that label, followed by ` run=<runId>` (the plan
   run id), on the note the step's rule or skill names. On `agent-meters=<step>:<parent-short>:unknown`, run the command
   once more on that folder; if the entry is still `unknown`, record it as it is, with ` run=<runId>` (a gap,
   never zero) and name the gap in the Step 7 report.

A carry-in note is a requirement, not a hand-off dump: the source (item and finding id, or
the red-proof survivor), what the receiving item must do in at most five lines, how it is
verified (one command), and the acceptance criterion it should become. Anything that enumerates
files or lines goes in a `page` document the note names by slug. Target under 1200 characters.

---

## Step 7b - Feature closure

The policy is the rule `feature-closure`; this step is how run-wave carries it out.

Applies to a parent whose resolved schema has a review phase (for example a
`feature-implementation` type), with one child or many, once EVERY child is terminal (a child a declared post-merge step moves out, such as a live
check that needs a refreshed plugin cache or a user opt-in, is the exception: see "Post-merge steps"
below). Shared mode: before the feature PR is pushed, so before Step 7a. Per-item mode: after the last
child's PR has merged; it does not wait on Step 7a. Not covered here: a
parent whose schema has no review phase (it cascades to terminal when its last child completes and
its required notes are filled).

On 4.0 the old hazard is gone: a terminal cascade into a parent in `review` is always
suppressed (`blocked: gate`, reason `review-pending`), so finishing a child never closes a
review-role parent, and the parent leaves review only by the explicit advance in item 4. The
server also keeps the parent in review: the cascade from the last child moves a work-role parent
into review, never to terminal, and `complete` from work is refused for it.

1. **Dispatch one feature reviewer.** The parent is in review (Step 5 "Feature review").
   Dispatch the reviewer seat the parent's type declares, with `description` `reviewer:<parent-short>` (Label rule) and an explicit `model` and `effort`: its
   seat entry's values, then the parent's review dispatch profile, then its per-seat override, field by field; a seat that resolves no model or effort is a config gap, reported as a decision. Range: the merged diff of the feature's owned files,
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
2. **On Fail**, the orchestrator rules it: a parent declares no planner seat. `step` records the Fail as a
   `review-fail=` line (`ruled-by=orchestrator`, `fix-seats=none`) in the parent's `delegation-metadata` and sends a
   `notice` report; nothing in the helper waits on that notice. First read `meta.review.onFail` (Step 5): under `stop` the
   orchestrator raises a deviation decision for the director to rule the class (in the user's session, it tells the user in its own message) before it runs the path below. A parent declares no work seat, so no fix seat is ever
   dispatched against the parent itself (never an `implementer-a<n>` on the parent): each finding is fixed by a seat
   the child it belongs to declares, the child whose files the finding names (one fix per child when it spans
   several). Either `reopen` that child and let its own seats fix it and complete it again (the parent stays in
   review: a review-role parent never cascades to terminal), or dispatch that child's work seat as a fresh
   `<seat>-a<n>` (`description` `<seat>-a<n>:<child-short>`, Label rule), scoped to the finding's file, at the
   escalated effort (the step is 1 plus the seat's earlier review or test fixes, as Step 5 states), as a NON-ENTRY
   seat that never transitions the child or the parent. In shared mode it commits on the feature branch; in
   per-item mode there is no feature branch, so the fix lands as its own small PR against the base branch and the
   re-check reads that PR's diff. Either way the commit carries a `Seat: <seat>-a<n>` trailer and the
   `[<child-short>]` tag; the orchestrator records the seat in the child's `delegation-metadata` and rewrites the
   parent's `review-fail=` line for this run so `fix-seats=` lists every fix seat it dispatched, each as
   `<child-short>:<seat>-a<n>` (still `none` when the children's own seats fixed it after a `reopen`). Then resume
   the feature reviewer on the fix diff with the fixed finding ids.
3. **Dispose every finding.** Method: `methods/dispositions.md`.
4. **Complete.** The orchestrator's explicit `advance` `transition` `complete` on the parent, once
   the rule `feature-closure` allows it.

**Post-merge steps.** After the feature PR has merged, run Step 7a's declared post-merge steps before item 4's
complete. A step that moves children out of the feature (the rule it names says whether it does) runs before
that complete, because a terminal parent takes no new children. Under `meta.review.mode` `handoff` the
project's finalization carries the same steps. No server gate enforces them: it is discipline, like the
dispositions below.

**Honest limit.** No server gate and no helper checks dispositions: `orchestrator-confirmation`
is a declared optional note, so this is discipline, not enforcement. Under `meta.review.mode` `handoff` the
project's finalization applies the same rules.
