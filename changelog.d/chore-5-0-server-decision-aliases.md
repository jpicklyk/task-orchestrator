### Removed

- **The `runs_read` and `runs_write` decision members are gone.** `runs_read` `decisions` and `decision` and `runs_write` `raise`, `ack`, `answer` and `withdraw`, deprecated since 4.0, now fail as an unknown select or op on MCP and REST alike. Use `decisions_read` `list` and `decisions_write`, which give the same results; `decisions_read` `list` returns each decision in full, so the short summary rows of the old `decisions` select are gone too.
- **The `coordinator*` run keys are gone.** `runs_write` `open` and `reissue` return the run token only as `orchestratorToken`, and the run view carries only `orchestratorSeenAt` and `orchestratorStalled`. A keyed replay of a result stored before the upgrade returns it as it was stored. The stored seat value `coordinator` and the `forbidden` `required` values keep their names.
- **`DATABASE_SHOW_SQL` is no longer read.** It never changed what the server logged; use `LOG_LEVEL=DEBUG` for debug logging.
