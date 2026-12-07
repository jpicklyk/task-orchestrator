### Plugin

- **Added:** the run helper's `step` runs the Ship stage on a closed run. A `ship` event runs the declared `accept` steps over the items that are ready and verifies their commits before it reports that the merge may be armed. A `merged` event runs the post-merge steps, writes each declared ship record and completes the shipped items. A post-merge step that fails twice raises a decision (`retry` or `skip`) and leaves the items unshipped.
