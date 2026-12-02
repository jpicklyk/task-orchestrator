# Method B — direct Agent dispatch over the same run plan

Method B executes the **same** run plan (`<scratchpad>/run-wave/<runId>/plan.json`, bound to the
same server run, the same per-item seat stages) as
Method A, but drives it with direct `Agent` calls from this session instead of handing it to the
`Workflow` tool. It exists for two reasons: `Workflow` may be unavailable (Step 0 F1), or the
server may not yet expose enough capability data for Method A to plan seat-aware dispatch (Step 0
F2/F3). Method B reuses Method A's core prompt-rendering and envelope-handling bytes
(`seatPrompt`, `handoff`, `mapEntry`, `mapStageResult`, `envelopeSchema`, `lockKeysFor`,
`normalizeArgs`, `preflight`) via `scripts/lib/wave-core.mjs`, so a Method B seat prompt is
the Method A bytes plus a Method-B-only RETURN addendum (the envelope schema block step 1 documents):
parity holds for the core-rendered part by construction, and the addendum is the only difference.

All scheduling and bookkeeping below is driven by `node "<helper>" <cmd>` calls
(`scripts/run-exec-lib.mjs` under the hood); this reference describes the orchestration loop
around those calls, not the calls' internals.

---

## The loop

The run helper's `step` does each numbered step below as actions and writes `state.json` itself (`SKILL.md`, The loop); the text here is the form a Code Mode session runs by hand (`code-mode.md`).

0. **Record `launched` on the first round.** When `state.json` `phase` is not yet `launched` (Step 5a recorded `planned`), run `node "<helper>" run-ops --plan <plan> --phase update --run-phase launched`, send the rendered `update` under the run token (the hints replace), and set `state.json` `phase` to `launched`. Later rounds find the phase recorded and skip this step. A tier-2b run that waits for the director's `approved` does not start the loop, so it stays `planned` until then.
1. **Schedule.** `node "<helper>" next --plan <scratchpad>/run-wave/<runId>/plan.json --state <scratchpad>/run-wave/<runId>/state.json` returns `{dispatch:[{item, seat, model, effort, agentType, lockKeys}], waiting:[{item, seat, on}], settled:[{item, status, reason}], complete}`. `waiting` entries name what they're blocked on (`on`, e.g. `'planner <short>'` or a lock key); `settled` entries are items `next` has already resolved for this call (deferred, refused, or complete) — there is nothing left to dispatch for them.
   **Assign the batch first.** For each `dispatch` entry whose seat is a schema seat (not an inserted stage such as `declarations-extractor`, which runs token-less and read-only), `node "<helper>" run-ops --plan <plan> --phase assign --item <short> --seat <seat>`; combine the rendered `assign` elements into ONE `runs_write` call under the run token and write each `data.results[i].seatToken` to its `tokenFiles` path. An element answered `run_at_capacity` holds that entry back to a later batch (a seat must end first); `run_paused` stops the loop and sends a `paused` report (see Reporting in `SKILL.md`). Never dispatch a schema seat whose token file was not written. Right after a planner seat's assign, adopt the item's pre-filled planner notes (post-plan-workflow pre-fills them token-less, so the planner seat is otherwise refused `note_owned_by_other`): `notes_read` `get` each of that stage's note keys token-less (an absent key is skipped), render `run-ops --phase adopt-notes --item <short> --notes <observed.json>` with that item's notes only, and send each op as its own `notes_write` call under its `tokenFiles` entry (none when null), reading each element. A version_conflict on a delete means the note changed since the get: skip that note and report it, never re-create it; a failed upsert after a good delete: re-upsert the held body token-less and report it. A failed adoption holds that planner seat back.
   Then dispatch **every** assigned entry in **one message** — a single batch of parallel `Agent` tool calls, not one call per turn. For each entry:
   - `prompt`: the exact text from `node "<helper>" prompt --plan <plan> --state <state> --item <short> --seat <seat>` — for a Method B plan (`meta.method === "B"`) it ends with a METHOD B RETURN addendum stating that no StructuredOutput tool exists, that the envelope is the last JSON object of the final message, and the exact envelope schema inlined (planner prompts also carry a line superseding the core StructuredOutput sentence); pass it verbatim
   - `model`: the entry's own `model` field (already resolved by the planner's dispatch precedence — never re-derive it here)
   - `effort`: the entry's own `effort` field, on the Agent tool's `effort` parameter (resolved the same way; the planner always sets it, and `dispatch-model-guard` denies a dispatch without it)
   - `description`: `<seat>:<short> [<model>/<effort>]`, the same tag Method A puts on its workflow labels, so the background-task list shows what each seat was assigned
   - `subagent_type`: the entry's own `agentType ?? "general-purpose"`. A `test-author` seat whose dispatch names no agent defaults to `task-orchestrator:test-author` (the blind test author) under Method B, so `agentType` is already set for it
   - **never** pass `isolation` — each item's worktree already comes from the run plan's `args.items[].worktree`; a Method B agent works inside that existing tree, it does not get its own fresh one
2. **Respect ordering.** `next` already honors `waitsFor` milestones and the same `lockKeysFor` overlap rule the script core uses (two stages that would write overlapping lock keys — equal files, or a directory/glob and a path under it — are never in the same dispatch batch; when they'd overlap, the higher-priority item's stage is returned and the other is held back for a later `next` call). Do not second-guess this — if a stage you expected is missing from `dispatch`, it's in `waiting` for a reason `next` already computed.
3. **Collect results.** For each dispatched Agent's return value, save the final text to a file and run `node "<helper>" stage-result --plan <plan> --state <state> --item <short> --seat <seat> --envelope <file> [--agent-type <t>] [--agent-type-fallback]`. This extracts the last balanced JSON blob from the text, validates it against the envelope schema, and maps it through the same `mapEntry`/`mapStageResult` logic Method A's core uses, printing `{status, reason, state}`. **The orchestrator MUST overwrite `<scratchpad>/run-wave/<runId>/state.json` with the printed `state` before running the next `stage-result` or `next` call** — the command returns the new state as JSON, it does not write the file itself. Because each call reads the state the *previous* call wrote, **run `stage-result` calls one at a time, never in parallel** — two calls issued together would both read the same pre-update state, and the second write would silently discard the first.
   - **Token stripping.** `stage-result` removes `seatToken`/`orchestratorToken`/`coordinatorToken` keys from the envelope and redacts every value in `<scratchDir>/tokens/*.token` (replaced by `[redacted-token]`) before it writes state or prints it. Method A strips by key only; the run token's file (`tokens/coordinator.token`) is redacted by value here too.
   - **Decisions.** A stage-result stopped `awaiting_decision` (or `run_paused`) keeps the envelope's `decisionId` in its state entry and in the result. Send the `decision` report at once (`run_paused`: the `paused` report); do not wait for post-run.
   - **No parseable envelope found:** send exactly one `SendMessage` back to that agent asking it to re-emit only the envelope JSON, nothing else. If the second attempt still fails to parse, record that stage as `stopped: "invalid envelope"` and move on — do not retry a third time.
   - **Schema-invalid envelope:** treat it the same way. For an entering stage the schema requires `entry`, so an envelope that omits the entry report is invalid and gets the same single re-emit request, then `stopped: "invalid envelope"`.
   - **Unknown `subagent_type`:** if the Agent dispatch itself fails because the requested `subagent_type` doesn't exist, retry once with `subagent_type: "general-purpose"`, then pass `--agent-type <the originally requested type>` and `--agent-type-fallback` to that stage's `stage-result` call so the recorded state carries `agentTypeFallback: true` (parity with how Method A's core handles the same failure).
4. **Scan declarations.** Whenever a batch includes a `declarations-extractor` stage immediately followed by the independent-author stage it was inserted for (the `independent-author-v1` seat), run `node "<helper>" scan-declarations --in <the extractor's saved output file>` after collecting that stage's result. This is a **report only** — `seatPrompt` (in the shared `wave-core.mjs` core, the same one Method A's `Workflow` run uses) already runs the same `scanDeclarations` pass when it renders the test-author's prompt, so `outs` keeps the extractor's **unredacted** output; Method B must not diverge from Method A by stripping words here that Method A's core did not strip. The scan's purpose in this loop is purely to surface drift as a signal: the hit count, the flagged words, and the `redacted` field (the redacted TEXT, never written back into `outs`) go into the run's eventual `session-tracking` Friction section — evidence the extractor leaked behaviour language, not something to silently launder before the test author reads it.
4a. **A `missingDeclaration:` stop.** When `next` settles an item as `stopped` with a reason beginning `missingDeclaration:`, the declarations extractor's `modules` output did not cover every planner `declarationModules` entry, and the test author was never dispatched. Re-run the extractor for that item (its prompt lists the full `extractFrom` union), record its new output in the state, and resume; there is no automatic re-run.
5. **Persist.** After each dispatch batch completes (all its `stage-result` calls done), the local `<scratchpad>/run-wave/<runId>/state.json` already holds the run's progress; there is no server state document. The server's own view of the run (seats assigned, ended, stalled; members ready, in flight, waiting) is `runs_read` `get`/`frontier`/`seats`, which a resume reads. A seat whose envelope reports `seatEnded` absent or false is ended later by the post-run sweep (`references/post-run.md` Step 0b); before re-dispatching a stopped seat in a later batch, re-`assign` it (this supersedes the old token).
5a. **Resume after an interruption.** Before re-dispatching an in-flight stage after a session restart, check each run worktree for uncommitted changes with no seat commit (no `[<short>]` commit with a `Seat:` trailer in `<baseSha>..HEAD`). If there are any, snapshot them to `refs/wip/<short>` without touching the index or the tree (temporary `GIT_INDEX_FILE`: `read-tree HEAD`, `add -A`, `write-tree`, `commit-tree -p HEAD`, `update-ref refs/wip/<short>`) and leave the tree as is. The re-dispatched writing seat carries an INTERRUPTED-ATTEMPT CHECK in its prompt and continues from those changes; an envelope reporting `interruptedAttempt: true` (with `wipRef`) is a normal `done`, not a failure.
6. **Repeat** from step 1 until `next` reports `complete: true`. At that point, run post-run through `step` (`SKILL.md` Step 7).

---

## Seat identity

A Method B seat is identified by its seat token, exactly as a Method A seat: the prompt names the
token file, and the seat passes the token as the top-level `seatToken` of every call. There is no
attribution field to fill — the server records each write's principal and, under a token, its seat.
A call that carries a `seatToken` is what makes `phase-guard-record.mjs` treat it as a run seat and
keeps the SubagentStop guard from blocking the entry seat on other seats' notes. A seat's token reaches it only by its file (rule `protocol.orchestrator`); never dispatch a schema seat token-less on a bound run: its writes
to seat-owned keys would be refused (`note_owned_by_other`).

---

## Declared degradations vs Method A

Record these in `meta.degradations` (or the run's Friction notes) whenever Method B is chosen —
they are known, accepted gaps relative to Method A, not bugs to silently work around:

1. **No prompt-cache staggering.** Method A's `Workflow` runtime can stagger dispatch to make
   better use of prompt caching across agents; a hand-driven batch of `Agent` calls in this
   session cannot replicate that scheduling.
2. **One orchestrator turn per dispatch batch.** Each `next` → assign → dispatch → collect cycle
   consumes one turn of this session, rather than the async notification pattern Method A uses.
   This inflates `orchestrator-turns` in the eventual provenance line relative to an equivalent
   Method A run — that's expected, not a defect. (Method B assigns per batch, so the run view's
   `stalledSeats` and `maxActiveSeats` are exact here, unlike Method A's launch-time assignment.)
3. **No gap on the declarations scan — parity confirmed, not a degradation.** Method A's core
   (`seatPrompt` in the shared `wave-core.mjs`) already runs `scanDeclarations` before it renders
   the test-author's prompt; Step 4 above's `scan-declarations` call is Method B reporting on the
   same pass, not doing extra work Method A skips. Listed here only so a reader scanning this
   section for gaps sees this one was checked and closed, not left open.

---

## Single-item exception

A **Delegated-tier single item** (not part of a multi-item wave) dispatched through the project's own workflow
stays on that workflow's Delegated path rather than going through Method B — this run
plan machinery is for multi-item waves. If you find yourself about to run Method B over exactly
one item outside an explicit `/task-orchestrator:run-wave` invocation, stop and use the Delegated
path instead.
