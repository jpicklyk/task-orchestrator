### Plugin

- **Added:** the run helper's `step` runs the Ship stage on a closed run. A `ship` event runs the declared `accept` steps over the items that are ready and verifies their commits before it reports that the merge may be armed. A `merged` event runs the post-merge steps, writes each declared ship record and completes the shipped items. A post-merge step that did not run, or failed, is retried once and then raises a decision (`retry` or `skip`), on every `merged` event, even one that ships no item; the items stay unshipped and feature closure waits.
