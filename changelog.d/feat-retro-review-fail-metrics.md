### Plugin

- **Added:** the session retrospective's metrics read the `review-fail=` lines of a run's `delegation-metadata` notes. `retro-metrics` gains a `reviewFails` section: Fails by class (`mechanical`, `ruling-needed`) and by ruler, the fix seats dispatched and the fix rounds, per run and per item, with one row per failed review cycle. The retrospective reports them beside the fix-cycle figures and in the `session-metrics` note.
- **Fixed:** a `delegation-metadata` note holding only `review-fail=` or `layer-meters=` lines (a parent's) no longer reads as form `legacy`; it reads `none`, and a review-fail line is never taken for the note's grammar line or an `extra-seats` row.
