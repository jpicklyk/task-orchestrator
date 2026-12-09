### Plugin

- **The `commit-discipline` bundled rule is retired.** Its body file is gone, so the session-start rule sync no longer pushes it; the key keeps its manifest entry, so an existing server copy at a shipped hash is still archived on a lifecycle-free root. A project whose config still names `commit-discipline` should name `protocol.commit` and `commit-message` instead.
