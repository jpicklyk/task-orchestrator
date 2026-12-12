# test-file-ownership

On an item carrying `needs-test-author`, the test-author seat owns every test file, new or existing
(decision 0023); keeping the trees apart is what makes its tests an independent check.

1. **The implementer touches no test file.** It never creates or modifies a file under
   `src/test/**`.
2. **A needed test update is reported, never made.** The implementer names the test and the reason
   in its return or in `implementation-notes`; the test author makes the edit.
3. **Boundary proof.** Capture HEAD before and after each seat's dispatch and diff the ranges by
   name: the implementer's range shares no path with `src/test/**`, and the test author's range
   shares no path with `src/main/**` and is not empty. A crossing is a scope breach even when the
   edit is reasonable, unless it is a declared exception (rule `review-scoping`).
