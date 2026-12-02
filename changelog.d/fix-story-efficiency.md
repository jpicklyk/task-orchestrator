### Plugin

- **A seat-aware item without a test-author seat owns its new test files.** Run-wave no longer stops an item whose planner names new test files when no test-author seat runs: the implementer is told the files are its own and writes, runs and commits them with the change. A planner that judges the change needs tests written blind to the implementation still returns `needsTestAuthor: true`, which stops the item until a trait that declares a test-author seat is applied.
