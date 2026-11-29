### Plugin

- **Breaking: the plugin no longer ships a changelog merge resolver.** `scripts/resolve-changelog.mjs` and its library are removed, and run-wave no longer tells an orchestrator to resolve a Keep a Changelog `[Unreleased]` conflict with it: a merge conflict on an `appendOnlyFiles` file is resolved by the project's own workflow, else by keeping both sides' added lines. The `appendOnlyFiles` overlap exemption is unchanged.
