# Implement: wave path

Read by the orchestrator on a Parallel-tier feature or a Delegated batch of 2+ ready items, and by a coordinator handed a run-wave review, once front door Step 1 is done; this file is the whole wave path.

A wave runs through `/task-orchestrator:run-wave` (Step 3b), which generates every seat prompt.
Every story is its own worktree, branch and PR (per-item mode). Front-door sections are cited by name ("Envelope", "Base freshness", "Verification
command", "CHANGELOG bullet", "Live-owed check", "Planning rules", "Arbitration — Red Author-Authored Tests", "Merge gate", "After
merge", "Retrospective"). A dispatch run-wave does not generate (no run-wave, a one-off fix agent,
an arbitration re-dispatch) follows the front door Route table's hand-dispatch row.

---

## Step 2 — Prepare the Branch and Worktree

Run front door "Base freshness" first.

**Plan file as dispatch contract (every wave).** Before the first dispatch, instantiate
[`references/dispatch-contract-template.md`](references/dispatch-contract-template.md) at
`<main-checkout>\plans\<slug>.md` and fill every slot (the template's `n/a` form for one that does not apply).
`plans/` is gitignored and absent from the worktree, so always hand out the absolute path recorded
in the Header's Contract path line. Prompts point at a slot and never paraphrase it: agents read
only their prompt and their schema guidance, so a rule left in skill prose never reaches them.
Under run-wave, seat prompts are generated and do not read the file; it then serves the
orchestrator (fallback dispatches, the commit map) and the reviewers. The contract makes execution
free of deviation, not the plan correct: front door "Planning rules" covers that.

Run-wave creates one worktree and branch per story (`run-profile.json` `branchPrefix.perItem`,
`fix/`); on resume it reuses an existing branch or worktree.

---

## Step 3 — Queue Phase: Planning

Full planning pipeline. The two interaction modes (front door Step 1) differ only in who enters
plan mode:

1. **Collaborative:** ask the user to enter plan mode; the `pre-plan-workflow` and
   `post-plan-workflow` hooks fire on plan mode entry and exit (context gathering,
   materialization). **Autonomous:** read and follow the `pre-plan-workflow` skill yourself
   (existing MCP state, schema requirements, the definition floor), then research the codebase.
2. Fill every queue-phase note following its guidance text (`items_read` `schema`,
   `fields: ["guidance"]`) and its `skillPointer`, in either mode: a pointer that is a served rule
   key is fetched as a rule, any other pointer is invoked as a skill (`schema-workflow`).
   Front door "Planning rules" applies in full.
3. After plan approval, materialize child items if the plan calls for them (`post-plan-workflow`:
   the exit hook in collaborative mode, by hand in autonomous mode).
4. Advance the item: `advance` `transition` with `trigger: "start"`.

**Planning seat (one agent per stream whose items declare a planner seat, after materialization
and before any implementer).** An item whose resolved schema declares no planner seat is not
planned by an agent: the orchestrator's notes from this step are its plan (decision 0025). Under
run-wave this is the `planner-v1` stage; by hand, dispatch it as [hand-dispatch.md](hand-dispatch.md)
says, with the model and effort the planner seat declares.

---

## Step 3b - Run the wave

Run `/task-orchestrator:run-wave` over the parent or the batch's item ids, one run per topological
layer, always with `--mode per-item`: the mode `auto` picks `shared` when every candidate has one
parent, which is a feature's stories.

The run plan dispatches the planner-v1, implementer, declarations-extractor and test-author seats
(Steps 3-4b describe what they do), then runs post-run: verify (ownership, SHAs), the notes audit and the batched advance. This repo's `run-profile.json` sets `review` to
`{mode: "handoff", skill: "implement", step: "wave.md Step 5", onFail: "fix-cycle"}` (`onFail` `fix-cycle`: a review
Fail gets a fix pass without asking, as Step 5 below says): the run stays open, a reviewer seat is assigned per item that has a review lane, and control comes
back to Step 5 here. The run closes after Step 5's verdicts (`post-run.md` Step 5, then Step 7).
A run already open on the root is resumed instead (`--resume <runId>`, run-wave preflight F7).

---

## Step 4 — Work Phase: Implementation

Who runs gradle, and when: rule `test-author` section 5 point 1; the table keeps this repo's mechanics.

| Check | When | Who |
|---|---|---|
| Pinned self-check (compile only; lint runs once in the orchestrator's `wave-build`), once before committing | every writer seat | seat, through the helper |
| Own test classes, red then green (`-TestFiles`) | while writing them | test author |
| Changed packages' test classes (`-TestFiles`), at most once (a bug fix adds its red-first runs) | before committing | implementer |
| Orchestrator `verify` entries (front door "Verification command"), incremental | once per wave, after the last writer commits, before any PR | orchestrator |
| `--rerun-tasks` | only the run after a dependency or Gradle upgrade | orchestrator |
| Bug-fix regression test, red then green (test first, per `task-orchestrator-engineering:implementation-standards`) | before the fix, then after it | implementer |
| Reviewer | reads the recorded build state; runs nothing (a doubted red-first result is a finding, `review-quality` "Bug-fix test order") | — |

A seat prompt never carries a suite command: it points at the contract's Compile self-check slot.

**Dispatch.** Under run-wave both cases below are executed by the run plan (Method A via
`Workflow`, Method B via `next`-scheduling), reading each stage's `dispatchBySeat` entry for model,
effort and agent. By hand:

- **Independent stories:** dispatch parallel subagents, each into its own worktree. Each agent
  receives its worktree path and branch name. Do **not** use `isolation: "worktree"` on the Agent
  tool - that would spawn a separate worktree per dispatch.
- **Dependent stories** (a semantic dependency; sharing a file alone is not one): start in the next
  run layer, after the predecessor's PR is `MERGED`. Every worktree branches from `origin/main`, so
  stacked branches are not supported. A predecessor with no review phase completes at `post-run.md`
  Step 4, before its PR merges, and run-wave Step 9 then puts the unblocked items into the next
  frontier on its own, so the orchestrator must not launch the dependent until the PR shows `MERGED`.
- **Shared code first.** When a story modifies shared code (domain models, enums, database
  schema, test infrastructure), that story merges first; the stories that build on it start in the
  next run layer.

**File-edit overlap discipline:** Scope each agent to its row in the dispatch contract's File
ownership slot (filled at Step 2 from the dispatch contract template). When inherent overlap exists, a
run-wave plan defers one story or the stories conflict at merge time; a hand-dispatch dispatches
sequentially, without an edge.

**Test-file ownership boundary.** Rule `test-file-ownership`.

**Contract-change sweep discipline (orchestrator-owned, after the implementers return and before
build verification).** Follow rule `contract-change-sweep` with the `contract-change-sweep` skill, and declare each repair SHA in the
review handoff (the Review scoping commit map). When a fix changes shipped behaviour after docs were written, grep the changed docs for claims
about the old behaviour and fix or route each hit (dispositions as rule `planning-sweeps` point 3).

**Model and effort.** Follow `task-orchestrator:orchestrate` "Dispatching an item's phase owner".

**Ownership.** Under run-wave, `post-run.md` Step 1 matches each item's commits to its owned files.
By hand, capture each agent's pre/post SHAs and run the disjointness check (front door Route
table, hand-dispatch row).

---

### Step 4b — Test Authoring

Applies only to items carrying `needs-test-author`: one test-author agent **per child**, run as a
dedicated wave between the implementation wave and Step 4c, so each author compiles against the
real implemented surface. The planning seat already froze `test-plan`; the author writes test code
and fills `test-manifest`. Under run-wave the `declarations-extractor` and test-author seats are
run-plan stages, and the orchestrator's scan of the declarations block for implementation prose is
the `scan-declarations` step (Method B) or the run script's `scanDeclarations` call (Method A). A
red test the author wrote goes to front door "Arbitration — Red Author-Authored Tests".

---

### Step 4c — Build Verification and Wrap-Up

**Build verification (orchestrator-owned, serialized).** After the last writer seat of a
parallel batch commits (or between sequential children), confirm a clean tree
(`git -C <item-worktree> status`) and run front door "Verification command" with `<wt>` each
item's worktree. This is the wave's ONE full-suite run:
incremental, before any PR opens; under run-wave, before `post-run.md` Step 4's batched advance.
Do not re-run it per seat return, and do not let a seat run it for you.

A failure means a recently-committed child broke something. Dispatch a fix agent
(same worktree) before continuing. Do **not** advance any child to review
until the build is green, and never retry until green: a retry hides a real bug. A red
author-authored test is not a build failure (front door "Arbitration — Red Author-Authored Tests").

**Post-implementation steps** (in each item's worktree):

1. **Log findings as work items** — any issue surfaced during implementation and
   not addressed here is logged via `/task-orchestrator:create-item` before moving on.
2. **CHANGELOG bullet** - front door "CHANGELOG bullet"; written here, in the work phase, so the
   reviewer sees it, by the orchestrator or the docs seat after the implementation wave and
   before review (one fragment per item) - never an implementer (the dispatch contract's **Docs** slot).
3. Fill all work-phase notes the orchestrator owns, following their guidance text
   (`items_read` `schema`, `fields: ["guidance"]`).
4. **Live-owed check** - front door "Live-owed check".
5. Advance each child out of work: `trigger: "start"` when its schema has a review phase, or
   `trigger: "complete"` when it has none (under run-wave this is `post-run.md` Step 4's batched
   advance). Step 5 reads `newRole`.

---

## Step 5 — Review Phase

A coordinator handed the review by run-wave (`review: "handoff"`) starts here, with the run open
and a reviewer seat assigned per item that has a review lane (`post-run.md` Step 5).

- **`newRole` is `terminal`:** the schema has no review phase (its resolved schema has no
  review-role note). Go to Step 6.
- **`newRole` is `review`:** dispatch a **separate** review agent; the agent that implemented the
  code must not review its own work.

**Reviewer scoping.** Only a child whose resolved schema has a review phase gets a reviewer here
(a story carrying `story-review`, or a type that declares a reviewer seat); every other child is
checked by the feature review (decision 0025). Coherence across the children's files is that
review's job, not a per-child reviewer's. The parent feature's `review-checklist` is never filled
here: the parent is reviewed once, in Step 6, "When every child is terminal", item 2, after
every child is terminal.

A per-child reviewer reads **that child's owned files** in the item's worktree, per rule
`review-scoping` point 1 and the contract's **Review scoping** slot.

**Review agent template (copy verbatim, fill placeholders):**

```
You are reviewing one child task in its own worktree.

- Worktree: <ITEM_WORKTREE_PATH>
- Branch: <ITEM_BRANCH>
- Dispatch contract: <ABSOLUTE path from its Header "Contract path" line, e.g.
  D:\Projects\task-orchestrator\plans\<slug>.md> — read it first; it wins on conflict
  with this prompt. It lives in the main checkout, not in the worktree above.
- This child's owned files (its row in the contract's File ownership slot):
  <FILE LIST>
- Your review scope is the diff of exactly those files:
  git -C <ITEM_WORKTREE_PATH> diff <BASE_SHA>..HEAD -- <FILE LIST>
  (<BASE_SHA> is the run snapshot's origin/main.)
- Later fix-up, formatter or fixture-repair commits may touch these files. Review the owned-file
  diff above as it stands now; do NOT review another item's files, and do NOT bound your review by
  a commit range.

Run ALL commands from within the item's worktree.
Read ALL files from that directory. Do NOT read from the main working directory.

The orchestrator's wave-build passed after the most recent commit batch, and the PR's
CI runs the full suite on the same SHA. Run no gradle — the contract's Compile self-check slot states who runs
it, and the Review scoping slot records the build state you rely on.

Before your first review-note write, load the reviewer seat's skills as `items_read`
`schema` gives them (`seats[]`); a seat that declares none binds none.
Fetch rule `protocol.read-only-agent`, plus the reviewer seat's `rules` from `items_read`
`schema` (`seats[]`), with `config` op `rules`, and follow them. For each
review-phase note the item's schema requires, read its `skillPointer` (`items_read`
`schema`, `itemId`): a pointer that is a served rule key is fetched as a rule (`config`
op `rules`), any other pointer is invoked as a skill. Follow it, then fill those notes.

Report every finding at every severity — do not self-filter to a high-severity-only
bar. Mark each finding blocking or observation and state your confidence; the
orchestrator's verdict handling is the downstream filter, not your own judgment.
```

**Label and seat parts.** Dispatch every reviewer with the Agent `description` `reviewer:<short>` (the label
table is the "Label rule" of run-wave `post-run.md`; do not restate it). On a run-wave run, which is open under
`review: "handoff"` with a reviewer seat assigned per item (`post-run.md` Step 5), append to the template the SEAT
TOKEN and END SEAT parts that `node "<helper>" review-prompt --plan <plan> --item <short> --result <result>` renders for
a bound run: copy those two paragraphs from its output and never write the token rules by hand.

**Handling the verdict:**

| Verdict | Action |
|---------|--------|
| **Pass** | Proceed to Step 6 |
| **Pass with observations** | Proceed to Step 6; dispose observations per Dispositions at child close (`fixed` only under run-wave `post-run.md` Step 5 "Observation triage") |
| **Fail — blocking issues** | Run the fix pass without asking: a fix seat scoped to the blocking findings (run-wave `post-run.md` Step 5 "Fix cycle after a Fail"), then the original reviewer re-checks the fix diff. Report to the user with the full findings only when the attempt cap stops the cycle or a fix needs a scope or design ruling. |

A child's review failure does not stop its siblings' own PRs: continue them and report every
failure together. Each failed child then blocks parent
finalization (fix and re-review), is descoped (cancelled), or has its commits reverted.

A fix cycle on a run-wave item under `review: "handoff"` takes the still-open-run branch of run-wave `post-run.md` Step 5 "Fallback" (re-assign the base seat, reseat with the run's own `plan.json`, and after the re-review rewrite `session-tracking` and re-upsert `delegation-metadata` as that Fallback's step 5 says, under the run's coordinator token); it opens no `<runId>-a<n>` run, and the numbered steps 1-6 apply only once the run has closed.

**Dispositions at child close.** When a child's review returns Pass or Pass with observations,
write the child's `orchestrator-confirmation` before advancing it, per its guidance and run-wave
`post-run.md` Step 5 "Observation triage"; a `fixed` finding goes to one `implementer-a<n>` (or
`test-author-a<n>`) seat rendered with `reseat --cause review --findings <ids>` and scoped to the
finding ids.

Review failures surface issues that may indicate systemic problems worth learning
from. Automatically retrying hides these signals.

---

## Step 6 — Finalize and PR

### Each story - one PR

For each item, once its review passes, or once `post-run.md` Step 4 has completed it (a
review-less item): its own PR from its own branch, per front door "Merge gate" (Commit form,
CHANGELOG check and Docs line, PR body, the gate). While the run is open, the item's
`orchestrator-confirmation` goes under the coordinator token. A reviewed item's advance to
terminal (`trigger: "complete"`) follows its PR's `MERGED` (front door "Merge gate", Final
`complete`); a review-less item is already terminal and takes no further advance. That advance runs
under the coordinator token while the run is open; a token-less write to an orchestrator-seat key of a run member is refused
(`post-run.md` Step 3). When every item has its verdict, close the run with `post-run.md` Step 7. A
parent with a review phase, with one child or many, gets `post-run.md` Step 7b's feature closure once its
last child's PR has merged. Then front door "Retrospective".

### When every child is terminal

The parent feature is ready to finalize (a child that is only a live check needing a refreshed
plugin cache or a user opt-in counts as done here; it is split off after the merge, step 3):

1. Fill the parent's `implementation-notes` and `session-tracking` per each note's guidance and
   rule `closure-notes` point 5 - under the coordinator token while the parent is a member of an
   open run; the only re-edits are the ones run-wave `references/post-run.md` Step 3 sanctions, and
   the step 3 post-merge live acceptance line is written as rule `live-checks` "Post-merge holder" (d) says.
2. Advance the parent to review. The orchestrator never authors the parent's `review-checklist`,
   whatever the child count. Run the feature review (rule `feature-closure`, `run-wave`
   `post-run.md` Step 7b), with one child or many: one independent agent dispatched as the
   feature type's reviewer seat declares (its `agent`, `model` and `effort`; Agent `description`
   `reviewer:<parent-short>`; it runs under an assigned reviewer seat only when the parent is a
   member of the open run, otherwise token-less) over the union of the children's merged PRs
   (`post-run.md` Step 7b), handed each child's verdict and
   disposition count lines (a child with no review phase is listed as such). It follows the
   skills its seat binds, records findings on a child without a review of its own on the parent,
   never re-lists a reviewed child's disposed observation, and fills the parent's
   `review-checklist`. The orchestrator records one line per finding in the parent's
   `orchestrator-confirmation`, in the line and count forms of rule `grammar.finding-dispositions`
   (fetch it with `config` `rules` when the dispatch did not give it), and rules a ruling-needed
   Fail itself, since the parent has no planner seat. See Step 5's reviewer scoping, which never fills the parent note.
3. **Post-merge live acceptance** - front door "After merge", BEFORE step 4: a terminal parent
   takes no new children.
4. Advance the parent feature to terminal (only after the count line of its
   dispositions is written) with `trigger: "complete"`;
   when step 3 applies this is its (e), run once after (a)-(d).
5. **Retrospective** - front door "Retrospective".

### Hand-off

A hand-off to a later wave or session is a `docs_write` `page` document: merged PRs, what is
unblocked, owed cells, and any file or line inventories. No note key holds it.
