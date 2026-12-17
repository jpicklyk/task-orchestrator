### Plugin

- **The run helper exits 1 on an internal error.** `run-planner` keeps exit 2 for bad arguments (including an unreadable `--in` path, an unknown item or seat, and `provenance --extra-seats` without `--item`); a crash, such as a failed `--out` write, now exits 1 with `internal error` instead of telling the orchestrator to fix its arguments.
