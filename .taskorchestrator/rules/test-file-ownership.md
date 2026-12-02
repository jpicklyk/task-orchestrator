# test-file-ownership

Who owns an item's test files follows the `needs-test-author` trait (decision 0023).

- **An item carrying `needs-test-author`:** the test-author seat owns every test file, new or
  existing, and the implementer never creates or modifies a file under `src/test/**`. Keeping the
  trees apart is what makes those tests an independent check on the implementation.
- **Any other item:** the implementer owns the test files its planner names, new or existing, and
  writes, runs and commits them with the change; the item's review reads them as part of the
  change, or the feature review for a story without one (decision 0025). A
  bug fix's regression test is written first, before the fix.

The orchestrator's contract-change sweep owns construction repairs on every item.

1. **Dispatch (items carrying `needs-test-author`).** The implementation dispatch excludes
   `src/test/**` from scope and says so: "Do NOT create or modify any file under src/test/**; if
   the change surfaces a needed test update, report it in your return or in `implementation-notes`."
2. **A needed test update on such an item is reported, never made.** The implementer names the test
   and the reason in its notes; the test author owns the edit.
3. **Boundary proof (items carrying `needs-test-author`).** Capture HEAD before and after each seat's dispatch and diff the ranges by name:
   the implementer's range shares no path with `src/test/**`, and the test author's range shares no
   path with `src/main/**` and is not empty. An implementer commit touching `src/test/**`, or a
   test-author commit touching `src/main/**`, is a scope breach even when the edit is reasonable,
   unless it is a declared exception (rule `review-scoping`).
4. **Contract-change repairs.** When a change tightens a contract, the orchestrator repairs test
   construction only (rule `contract-change-sweep`), never an assertion, and declares each repair
   sha. A repair that would touch an expectation goes to the item's test owner.
