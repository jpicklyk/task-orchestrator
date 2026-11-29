# review-outcome

`step` asks for this judgement (a `decide` action with `decideKind` `review-outcome`) once for each reviewed item, after its reviewer returns (and again after each fix cycle), and once for the wave parent's feature review. `inputs` holds `short`, `cycle` and `review`, the path of the file that holds the reviewer's saved answer.

## Reading the review

Read the verdict and the finding ids from the findings register: the item's `review-checklist`, or the first review-role note its reviewer filled when the schema declares none. Blocking findings and observations are listed by id.

## Fix cycle after a Fail

**Fix cycle after a Fail.** First read `meta.review.onFail` (`plan.json`): `stop` makes a Fail a Step 6
human checkpoint, and the recipe runs only after the human rules the class; `fix-cycle` (the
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
  the fix. Run the four seats of the ruling-needed recipe in `post-run.md` Step 5. When unsure which class a Fail is, it is ruling-needed.

## Observation triage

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

## Output

Answer with `outputSchema`: `{verdict, blocking, observations, fixObservations, class?, fixSeat?}`. `verdict` is `pass`, `pass-with-observations` or `fail`; `blocking` and `observations` are finding ids; on `fail`, `class` (`mechanical` or `ruling-needed`) is required and `blocking` is not empty; `fixSeat` (`implementer` or `test-author`) names the seat of a mechanical fix; each of `fixObservations` must be in `observations`.
