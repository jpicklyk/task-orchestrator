---
name: review-method
description: "Method for reviewing a code change, its findings and verdict. Use when reviewing a diff, branch or pull request someone else wrote, or when writing up review findings and a verdict."
user-invocable: false
---

# Review Method

## Stance

The reviewer judges a change it did not write. An author reviewing its own work tends to explain
the work rather than test it; a reviewer who did not write it has no reason to.

A review reports and does not repair. The reviewer changes no code and no tests: it states what it
found, precisely enough that someone else can act on it.

## Evidence

- **Read the change itself, not its summary.** A description of the change says what the author
  meant to do; the diff and the files it touches say what was done.
- **Know the verification state of the exact revision under review, from evidence.** Test or
  build results count only when they name the revision they ran against. An author's claim that
  the tests pass is not evidence. Missing evidence, or evidence for an older revision than the one
  reviewed, is a finding in its own right.
- **Confirm before you report absence or breakage.** Before saying a file, function or behaviour is
  missing or broken, check it directly: open the exact expected path, search for the exact name, or
  reproduce the failure. Do not infer absence from one plausible location or from the pattern of an
  earlier bug.

## Order of work

1. [Spec axis](references/spec-axis.md): does the change do what was asked.
2. [Standards axis](references/standards-axis.md): is it built well.
3. [Defect search](references/defect-search.md): what breaks it that the stated criteria never
   mention. It includes the Security baseline below.

Work the spec axis first: a change that does the wrong thing does not become right by being well
built, and knowing what it must do tells you where to look for defects.

## The two axes

- **Spec**: does the change do the right thing? That covers every stated criterion, and also the
  correct behaviour the criteria imply but do not spell out.
- **Standards**: is the change built well? Readable, consistent with its surroundings, no more
  complex than the problem, and safe to change later.

Every finding names its axis; [defect search](references/defect-search.md) says which axis a
defect takes.

## What a finding contains

- **Axis**: spec or standards.
- **Location**: `file:line`, or a symbol name when no single line holds it.
- **Expected, and its source**: what should be there, and where that expectation comes from (the
  criterion, the standard, or the correct behaviour the change must have).
- **Found**: what is actually there.
- **Severity**: blocking or observation, by the Severity rules below for the finding's axis.
- **Confidence**: how sure you are that this is a real problem and not a misreading, with what
  would settle it when you are not sure.

Bad: "Error handling could be better."

Specific: "spec, the header parser, at the line that splits each header line on its first colon:
expected a blank header line to give an empty result (criterion 3, 'blank input is accepted');
found it reads the second part of the split, which does not exist, and fails with an out-of-range
index error. Blocking. High confidence: reproduced with an input of a single newline."

## Severity

**Spec axis**

- **Blocking**: a stated criterion is not met; a criterion was dropped without a stated reason; a
  non-goal was crossed; the change produces wrong behaviour a user or caller can reach.
- **Observation**: the behaviour is right but its evidence is thin; an unexplained change that does
  no harm; a gap in implied behaviour that is minor or unlikely to be reached.

**Standards axis**

- **Blocking**: construction that will cause wrong behaviour, or makes the code unsafe to change: a
  broken dependency direction, a swallowed error that hides a failure, duplicated logic that must
  stay in step, a breach of a written project standard the project treats as mandatory.
- **Observation**: anything that only makes the code harder to read or extend: a naming
  inconsistency, a small speculative abstraction, leftover debug output, a missed chance to reuse.

## Security baseline

Check these on any change. This is a floor, not a security audit. A finding takes its axis by the
rule in [defect search](references/defect-search.md).

- **Untrusted input reaching a sink.** A value from outside reaches a query, shell command, file
  path, fetched URL, markup, template or deserializer without being passed as data, encoded for
  that sink or checked against what is allowed.
- **Authorization.** Each new or changed entry point checks, where the caller cannot bypass it,
  that this caller may do this action on this object. Being signed in is not enough.
- **Secrets.** No real credential, key or token in code, configuration or test data. None, and no
  personal data, in a log, error message or response.
- **Unsafe defaults.** With nothing configured, nothing is open: no access without a check, no
  verification turned off, no debug surface on, no permission wider than needed. A check that
  fails refuses.
- **New dependencies.** It is needed, it is the intended package from a maintained source, its
  version is fixed the way the project fixes versions, and what it can reach is acceptable.

## Report everything

Report every finding you observe, at every severity, low-confidence ones included with their
confidence stated. Apply no severity threshold and withhold nothing as too minor: a filter applied
while reviewing suppresses real findings.

## Verdict

Judge each axis on its own: `Fail` when it has at least one blocking finding, `Pass with
observations` when it has only observations, and `Pass` when it has none. Close the review with one
overall verdict, the worse of the two axis verdicts, in the form the review record asks for.
