# review-outcome

`step` asks for this judgement (a `decide` action with `decideKind` `review-outcome`) once for each reviewed item, after its reviewer returns (and again after each fix cycle), and once for the wave parent's feature review. `inputs` holds `short`, `cycle` and `review`, the path of the file that holds the reviewer's saved answer.

## Reading the review

Read the verdict and the finding ids from the findings register: the item's `review-checklist`, or the first review-role note its reviewer filled when the schema declares none. Blocking findings and observations are listed by id.

## Fix cycle after a Fail

**Fix cycle after a Fail.** When a review returns Fail, classify each blocking finding.

- **Mechanical.** Every blocking finding states the exact fix and changes no scope, no oracle and no
  design decision (a path, a wording, an off-by-one the finding already pins to `file:line`).
- **Ruling-needed.** A scope, an oracle or a design decision changes, or the finding does not state
  the fix. When unsure which class a Fail is, it is ruling-needed.

## Observation triage

**Observation triage.** `fixed` is the exception, not the default. An observation is fixed before
merge only when it names a concrete failure in behaviour this item added or changed: a race, a lost
write, a wrong result on a stated input, a gate that lets the wrong thing through. A hardening,
wording, test-depth or style observation is `follow-up` or `accepted`. `class` is for blocking findings only. `fixSeat` also names the seat of an observation fix: `test-author` when the fixed observations are about the tests, else `implementer`; one seat fixes a cycle's `fixObservations`, so an observation that needs the other seat is `follow-up`. Why: a wave whose two items both passed with observations spent about 80% of its own
seat tokens on full A1 cycles (trend `b1b8e194`).

## Output

Answer with `outputSchema`: `{verdict, blocking, observations, fixObservations, class?, fixSeat?}`. `verdict` is `pass`, `pass-with-observations` or `fail`; `blocking` and `observations` are finding ids; on `fail`, `class` (`mechanical` or `ruling-needed`) is required and `blocking` is not empty; `fixSeat` (`implementer` or `test-author`) names the seat of a mechanical fix or of an observation fix; each of `fixObservations` must be in `observations`.
