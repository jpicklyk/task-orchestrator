# test-file-ownership

The implementer never creates or modifies a file under `src/test/**`, on any item, with one
exception: a bug-fix implementer edits the existing test file its planner names for the regression
test (rule `red-first`), and no other.
Test code has one owner per case: the test-author seat when the item carries `needs-test-author`,
otherwise the orchestrator; the orchestrator's contract-change sweep owns construction repairs.
Keeping the trees apart is what makes the tests an independent check on the implementation.

**In a run.** A seat-aware run member whose planner lists new test files needs a test-author
seat, from a trait that declares one (`needs-test-author` here). Without one, run-wave stops the
member after its planner (`no-test-owner`), before any implementer runs; the orchestrator does not
take those files over. A seat-less member (its implementer stage is `implicitOwner`, as on a
schema that declares no seats) is not stopped: its implementer is given the planner's test files
to write and commit, against the first sentence of this rule. Whether that exemption stays is an
open design question, tracked in item 21b8064f.

1. **Dispatch.** Every implementation dispatch excludes `src/test/**` from scope, apart from a
   bug fix's named regression-test file, and says so: "Do NOT
   create or modify any file under src/test/**; if the change surfaces a needed test update, report
   it in your return or in `implementation-notes`."
2. **A needed test update is reported, never made.** The implementer names the test and the reason in
   its notes; the test author or the orchestrator owns the edit.
3. **Boundary proof (items carrying `needs-test-author`).** Capture HEAD before and after each seat's dispatch and diff the ranges by name:
   the implementer's range shares no path with `src/test/**`, and the test author's range shares no
   path with `src/main/**` and is not empty. An implementer commit touching `src/test/**`, or a
   test-author commit touching `src/main/**`, is a scope breach even when the edit is reasonable,
   unless it is a declared exception (rule `review-scoping`).
4. **Contract-change repairs.** When a change tightens a contract, the orchestrator repairs test
   construction only (rule `contract-change-sweep`), never an assertion, and declares each repair
   sha. A repair that would touch an expectation goes to the test author.
