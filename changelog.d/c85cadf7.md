### Plugin

- **Work the session does itself now runs in one light item.** A quick fix or chore no longer skips the process: the injected orchestration core says it gets one item of the lightest declared type, created before the first edit, even when the user dictates the steps. After a `/compact` the core leads with a line that points at the board for what is in progress. The two software-delivery templates declare a `default` type for it (template version 2), and `create-item`, `orchestrate`, `start` and `init` describe the path.
