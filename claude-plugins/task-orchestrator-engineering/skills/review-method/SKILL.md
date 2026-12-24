---
name: review-method
description: "Method for reviewing a code change, its findings and verdict. Use when reviewing a diff, branch or pull request someone else wrote, or when writing up review findings and a verdict."
user-invocable: false
---

# Review Method

Review what the diff does, not what its description says. Report; change no code and no tests.

- **Evidence.** A test or build result counts only for the exact revision under review. Before you say something is missing or broken, open it, search for it or reproduce it.
- **Judge the work against what was asked for** and what was learned while building it. A plan or a criterion can be wrong or overtaken: work that follows it into the wrong result is a finding, and a sound departure from it is not.
- **Look for** each stated criterion and what it implies; then what the criteria never mention: errors, repeats, overlaps, edges, untrusted input, tests or documents the change leaves wrong, and code that repeats what exists or that nobody asked for.
- **A check covers only the situations you pick.** Set things up in unusual orders, and while something is still saving, act again, leave, or make it fail.
- **Report everything you find**, at every severity, low-confidence ones included. Withhold nothing as too minor.
- **A blocking bug is rarely alone.** Before the verdict, look for the same kind of bug elsewhere in the change and report every place.
- **Each finding:** axis (spec: does the right thing; standards: built well), `file:line`, what was expected and where that comes from, what was found, blocking or observation, and your confidence with what you did to check it.
- **Blocking:** what was asked for not delivered, a criterion not met or a non-goal crossed without a good reason, wrong behaviour someone can reach, a hidden failure, or a breach of a mandatory project standard. Anything else is an observation.

## Verdict

Per axis, `Fail` with a blocking finding, `Pass with observations`, or `Pass`. The overall verdict is the worse of the two, in the form the review record asks for.

## Security baseline

Check these on any change. This is a floor, not a security audit.

- **Untrusted input reaching a sink.** A value from outside reaches a query, shell command, file path, fetched URL, markup, template or deserializer without being passed as data, encoded for that sink or checked against what is allowed.
- **Authorization.** Each new or changed entry point checks, where the caller cannot bypass it, that this caller may do this action on this object.
- **Secrets.** No real credential in code, configuration or test data. None, and no personal data, in a log, error message or response.
- **Unsafe defaults.** With nothing configured, nothing is open, and a check that fails refuses.
- **New dependencies.** Needed, the intended package from a maintained source, and pinned the way the project pins versions.
