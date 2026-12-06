# review-outcome

`step` asks for this judgement (a `decide` action with `decideKind` `review-outcome`) once for each reviewed item, after its reviewer returns (and again after each fix cycle), and once for the wave parent's feature review. `inputs` holds `short`, `cycle` and `review`, the path of the file that holds the reviewer's saved answer, and for an item `fixSeats`, the item's work seats a fix may go to (its declared seats, in stage order).

## Reading the review

Read the verdict and the finding ids from the findings register: the note of purpose findings-register (legacy default key `review-checklist`), or the first review-role note its reviewer filled when the schema declares none. Blocking findings and observations are listed by id. The register's form is rule `grammar.findings-register`'s (fetch it with `config` `rules` when the dispatch did not give it): it ends in one `Verdict:` line. A register with no `Verdict:` line but `Spec:` and `Standards:` lines reads as the worse of the two; that older pair is accepted for one release.

## Fix cycle after a Fail

**Fix cycle after a Fail.** When a review returns Fail, classify each blocking finding.

- **Mechanical.** Every blocking finding states the exact fix and changes no scope, no oracle and no
  design decision (a path, a wording, an off-by-one the finding already pins to `file:line`).
- **Ruling-needed.** A scope, an oracle or a design decision changes, or the finding does not state
  the fix. When unsure which class a Fail is, it is ruling-needed.

State the class's reason in one line (`reason`): which finding makes it ruling-needed, or that every
blocking finding pins its fix. `step` records the class, the reason, who rules (the planner seat the
item's type declares, else the orchestrator) and the fix seats it dispatches in the item's dispatch
provenance.

## Observation triage

**Observation triage.** `fixed` is the exception, not the default. An observation is fixed before
merge only when it names a concrete failure in behaviour this item added or changed: a race, a lost
write, a wrong result on a stated input, a gate that lets the wrong thing through. A hardening,
wording, test-depth or style observation is `follow-up` or `accepted`. Why: a wave whose two items
both passed with observations spent about 80% of its own seat tokens on full A1 cycles (trend
`b1b8e194`).
`class` is for blocking findings only.
`fixSeat` also names the seat of an observation fix, one of `inputs.fixSeats`: the seat that
owns the fixed observations' files (the independent test author's for observations about its
tests), else the first; one seat fixes a cycle's `fixObservations`, so an observation that
needs another seat is `follow-up`.

## Output

Answer with `outputSchema`: `{verdict, blocking, observations, fixObservations, class?, reason?, fixSeat?}`. `verdict` is `pass`, `pass-with-observations` or `fail`; `blocking` and `observations` are finding ids; on `fail`, `class` (`mechanical` or `ruling-needed`) and a non-empty `reason` (recorded on one line, its whitespace collapsed) are required and `blocking` is not empty; `fixSeat`, one of `inputs.fixSeats`, names the seat of a mechanical fix or of an observation fix and is checked only there (absent: the seat that enters work); each of `fixObservations` must be in `observations`.
